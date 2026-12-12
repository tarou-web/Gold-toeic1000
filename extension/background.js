importScripts("lookup.js", "meemory.js");

async function ensureOffscreen() {
  try {
    if (chrome.offscreen.hasDocument && await chrome.offscreen.hasDocument()) return;
  } catch {}
  try {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA"],
      justification: "字幕の単語を話す速さに合わせるため、タブの音声の大きさを測る"
    });
  } catch (e) {
    if (!/single offscreen|already/i.test(String(e))) throw e;
  }
}

// v3.3.0: 音声認識モデルを GPU（WebGPU）で動かすか（popup の設定。初期値は「使う」。使えなければ offscreen.js が自動で CPU に戻る）
async function gpuFlag() {
  try { const { syncGpu = true } = await chrome.storage.sync.get({ syncGpu: true }); return syncGpu !== false; } catch { return true; }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "lookup") {
    subdictLookup(msg.word)
      .then(sendResponse)
      .catch((e) => sendResponse({ error: String(e) }));
    return true; // 非同期で返す
  }
  if (msg && msg.type === "translate") {
    subdictTranslate(msg.text)
      .then((ja) => sendResponse({ ja }))
      .catch((e) => sendResponse({ error: String(e) }));
    return true;
  }
  // ---- 音声を使っている間の全画面（ウィンドウごと全画面にする） ----
  if (msg && msg.type === "winFullscreen" && _sender.tab) {
    const wid = _sender.tab.windowId;
    (async () => {
      const key = "prevWinState_" + wid;
      if (msg.on) {
        const w = await chrome.windows.get(wid);
        if (w.state !== "fullscreen") {
          await chrome.storage.session.set({ [key]: w.state });
          await chrome.windows.update(wid, { state: "fullscreen" });
        }
      } else {
        const r = await chrome.storage.session.get(key);
        if (r[key]) {
          await chrome.storage.session.remove(key);
          await chrome.windows.update(wid, { state: r[key] === "minimized" ? "normal" : r[key] });
        }
      }
    })().catch(() => {});
    return;
  }
  // ---- 音声を使っている間の全画面（ウィンドウごと全画面にする） ----
  if (msg && msg.type === "winFullscreen" && _sender.tab) {
    const wid = _sender.tab.windowId;
    (async () => {
      const key = "winPrev_" + wid;
      if (msg.on) {
        const w = await chrome.windows.get(wid);
        if (w.state !== "fullscreen") { await chrome.storage.session.set({ [key]: w.state }); await chrome.windows.update(wid, { state: "fullscreen" }); }
      } else {
        const r = await chrome.storage.session.get(key);
        if (r[key]) { await chrome.windows.update(wid, { state: r[key] === "fullscreen" ? "normal" : r[key] }); await chrome.storage.session.remove(key); }
      }
    })().catch(() => {});
    return;
  }
  // ---- 音声で単語のタイミングを合わせる ----
  if (msg && msg.type === "startAudio") {
    (async () => {
      await ensureOffscreen();
      const r = await chrome.runtime.sendMessage({ target: "offscreen", type: "start", streamId: msg.streamId, tabId: msg.tabId, useModel: msg.useModel, useGpu: await gpuFlag() });
      if (r && r.error) throw new Error(r.error);
      await chrome.storage.session.set({ audioTab: msg.tabId });
      if (msg.notifyTab) chrome.tabs.sendMessage(msg.tabId, { type: "audioStarted" }).catch(() => {});
      return { ok: true };
    })().then(sendResponse, (e) => {
      if (msg.notifyTab) chrome.tabs.sendMessage(msg.tabId, { type: "audioError", error: String(e && e.message || e) }).catch(() => {});
      sendResponse({ error: String(e && e.message || e) });
    });
    return true;
  }
  if (msg && msg.type === "stopAudio") {
    (async () => {
      try { await chrome.runtime.sendMessage({ target: "offscreen", type: "stop" }); } catch {}
      try { await chrome.offscreen.closeDocument(); } catch {}
      await chrome.storage.session.remove("audioTab");
      return { ok: true };
    })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }
  if (msg && msg.type === "modelStatus") chrome.storage.session.set({ modelStatus: msg.status });
  if (msg && (msg.type === "vad" || msg.type === "vadp" || msg.type === "audioEnded" || msg.type === "align" || msg.type === "modelStatus") && msg.tabId >= 0) {
    if (msg.type === "audioEnded") chrome.storage.session.remove("audioTab");
    chrome.tabs.sendMessage(msg.tabId, msg).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener(async (id) => {
  const s = await chrome.storage.session.get("audioTab");
  if (s.audioTab === id) { await chrome.storage.session.remove("audioTab"); try { await chrome.offscreen.closeDocument(); } catch {} }
});

// ---- ショートカットキー（Option/Alt + Shift + S）で、このタブの音声を使い始める ----
async function startAudioFor(tabId, useModel) {
  await ensureOffscreen();
  let streamId;
  try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }); }
  catch (e) {
    // v3.8.2: v3.8.1 ではここで今の取り込みを止めてやり直していたが、見えないポップアップの道で正しく始まった取り込みまで止めていた
    // （ショートカットのとき、ポップアップの道と、この予備の道が両方動くことがある。最初の字幕のあと音が届かなくなった）。止めずにそのまま失敗を返す
    throw new Error("[ID] " + (e && e.message || e));
  }
  const r = await chrome.runtime.sendMessage({ target: "offscreen", type: "start", streamId, tabId, useModel, useGpu: await gpuFlag() });
  if (r && r.error) throw new Error("[取り込み] " + r.error);
  await chrome.storage.session.set({ audioTab: tabId });
}
let quickAt = 0;
chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd !== "start-audio" || !tab || !tab.id) return;
  // 音声の取り込みは、拡張機能の画面（ポップアップ）から始めたときだけうまくいくので、
  // 見えないポップアップを一瞬だけ開いて、そこで始める
  quickAt = Date.now();
  chrome.action.openPopup().catch(async (e) => {
    quickAt = 0;
    const { syncModel = true } = await chrome.storage.sync.get({ syncModel: true });
    try { await startAudioFor(tab.id, syncModel); chrome.tabs.sendMessage(tab.id, { type: "audioStarted" }).catch(() => {}); }
    catch (e2) {
      let msg = String(e2 && e2.message || e2);
      // v3.8.2: 「すでに取り込み中」のときは、ポップアップの道で始まったのかもしれない。1.5秒待って、このタブで始まっていればエラーにしない
      if (/active stream/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 1500));
        const st = await chrome.storage.session.get("audioTab");
        if (st.audioTab === tab.id) { chrome.tabs.sendMessage(tab.id, { type: "audioStarted" }).catch(() => {}); return; }
        msg += "（前の取り込みが残っています。このタブを閉じて Disney+ を開き直してから、もう一度押してください）";
      }
      chrome.tabs.sendMessage(tab.id, { type: "audioError", error: msg }).catch(() => {});
    }
  });
});
chrome.runtime.onMessage.addListener((msg, _s, send) => {
  if (msg && msg.type === "consumeQuick") { const q = Date.now() - quickAt < 3000; quickAt = 0; send({ quick: q }); }
});

// ---- 画面の中のボタンから（画面共有のしくみで）音声を使うとき ----
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg && msg.type === "externalAudioStart" && sender.tab) {
    (async () => {
      await ensureOffscreen();
      await chrome.runtime.sendMessage({ target: "offscreen", type: "startExternal", tabId: sender.tab.id, useModel: msg.useModel, useGpu: await gpuFlag() });
      await chrome.storage.session.set({ audioTab: sender.tab.id });
      return { ok: true };
    })().then(send, (e) => send({ error: String(e && e.message || e) }));
    return true;
  }
});

// v3.10.0: 動画の画面の単語帳から「大きい画面で開く」を押したとき
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "openWordbook") chrome.tabs.create({ url: chrome.runtime.getURL("wordbook.html") });
});
