importScripts("lookup.js", "meemory.js", "ai.js");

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

// v3.13.0: 単語に合わせるモデル（base / large）と、ずれを自動で測るか（popup の設定）
// v3.20.0: 声の抜き出し（syncDenoise）も一緒に渡す
async function alignFlags() {
  try { const { alignModel = "base", syncEval = true, syncDenoise = false } = await chrome.storage.sync.get({ alignModel: "base", syncEval: true, syncDenoise: false }); return { alignModel, evalOn: syncEval !== false, denoise: syncDenoise === true }; }
  catch { return { alignModel: "base", evalOn: true, denoise: false }; }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "lookup") {
    subdictLookup(msg.word)
      .then(sendResponse)
      .catch((e) => sendResponse({ error: String(e) }));
    return true; // 非同期で返す
  }
  if (msg && msg.type === "translate") {
    // v3.43.0: 日本語の動画の先の行は、Chrome 内蔵の AI で訳す。使えない・失敗したときは Google 翻訳
    (async () => {
      if (msg.ai) {
        const en = await aiLines(msg);
        if (en) return { ja: en.join("\n"), ai: true };
      }
      return { ja: await subdictTranslate(msg.text, msg.sl, msg.tl), ai: false };
    })()
      .then(sendResponse)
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
      const r = await chrome.runtime.sendMessage({ target: "offscreen", type: "start", streamId: msg.streamId, tabId: msg.tabId, useModel: msg.useModel, useGpu: await gpuFlag(), ...(await alignFlags()) });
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
  if (msg && (msg.type === "vad" || msg.type === "vadp" || msg.type === "tvadp" || msg.type === "audioEnded" || msg.type === "align" || msg.type === "alignRef" || msg.type === "modelStatus") && msg.tabId >= 0) {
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
  const r = await chrome.runtime.sendMessage({ target: "offscreen", type: "start", streamId, tabId, useModel, useGpu: await gpuFlag(), ...(await alignFlags()) });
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

// 画面の中の案内に出すための、いま設定されているショートカットキー
chrome.runtime.onMessage.addListener((msg, _s, send) => {
  if (msg && msg.type === "getShortcut") {
    chrome.commands.getAll().then((list) => send({ key: (list.find((c) => c.name === "start-audio") || {}).shortcut || "" }), () => send({ key: "" }));
    return true;
  }
});

// ---- 画面の中のボタンから（画面共有のしくみで）音声を使うとき ----
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg && msg.type === "externalAudioStart" && sender.tab) {
    (async () => {
      await ensureOffscreen();
      await chrome.runtime.sendMessage({ target: "offscreen", type: "startExternal", tabId: sender.tab.id, useModel: msg.useModel, useGpu: await gpuFlag(), ...(await alignFlags()) });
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

// v3.12.0: 「AIに聞く」（中身は ai.js の SubdictAI。キーは storage.local の aiKey。ページには渡さない）
chrome.runtime.onMessage.addListener((msg, _s, send) => {
  if (!msg) return;
  if (msg.type === "aiStatus") { SubdictAI.status().then(send, (e) => send({ error: String(e) })); return true; }
  if (msg.type === "aiSuggest") { SubdictAI.suggest(msg).then(send, (e) => send({ msg: String(e && e.message || e) })); return true; }
  if (msg.type === "aiCheckKey") { SubdictAI.checkKey(msg.key, msg.model, msg.provider).then(() => send({ ok: true }), (e) => send({ error: String(e && e.message || e) })); return true; }
});
// 答えは少しずつ返すので、ポート（chrome.runtime.connect）でやりとりする。ページ側が切ったら（止めるボタン）通信も止める
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "ai") return;
  const ac = new AbortController();
  let gone = false;
  port.onDisconnect.addListener(() => { gone = true; ac.abort(); });
  const post = (m) => { if (!gone) try { port.postMessage(m); } catch {} };
  port.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "ask") return;
    SubdictAI.ask(msg, ac.signal, {
      onText: (t) => post({ t: "chunk", text: t }),
      onDone: (all) => post({ t: "done", text: all }),
      onError: (e) => post({ t: "error", ...e })
    }).catch((e) => post({ t: "error", msg: String(e && e.message || e) }));
  });
});

// ---------- v3.43.0: Chrome 内蔵の AI（中身は tr-offscreen.js） ----------
async function askTr(m) {
  await ensureOffscreen();
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r({ error: "timeout" }), 25000); });
  try { return await Promise.race([chrome.runtime.sendMessage({ target: "trans", ...m }), late]); } finally { clearTimeout(timer); }
}
async function aiLines(msg) {
  try {
    const lines = msg.text.split("\n");
    const r = await askTr({ type: "translate", lines, prev: msg.prev, title: msg.title });
    const ok = !!(r && r.lines && r.lines.length === lines.length);
    // 設定画面に出すために、最後の結果を覚えておく
    if (ok || (r && r.error)) chrome.storage.local.set({ trLast: { ok, error: ok ? "" : r.error, at: Date.now() } });
    return ok ? r.lines : null;
  } catch { return null; }
}
// 入れた直後だけ、内蔵 AI が使えるのにモデルがまだ無いパソコンでは案内ページを開く
chrome.runtime.onInstalled.addListener(async (d) => {
  if (d.reason !== "install") return;
  try {
    const r = await askTr({ type: "status" });
    if (r && (r.status === "downloadable" || r.status === "downloading")) chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
  } catch {}
});
