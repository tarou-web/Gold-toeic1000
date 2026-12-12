const defaults = { enabled: true, pauseOnHover: true, requireShift: false, arrowNav: true, hideCursor: true, hideDupSubs: true, showJaSub: true, jaMachine: false, jaBoth: false, syncModel: true, syncGpu: true };
chrome.storage.sync.get(defaults, (s) => {
  for (const k of Object.keys(defaults)) {
    const el = document.getElementById(k);
    el.checked = s[k];
    el.addEventListener("change", () => chrome.storage.sync.set({ [k]: el.checked }));
  }
});

document.getElementById("openBook").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("wordbook.html") });
  window.close();
});
chrome.storage.local.get({ wordbook: {} }, (r) => {
  const n = Object.keys(r.wordbook || {}).length;
  document.getElementById("bookCount").textContent = n ? `（${n}語）` : "";
});

document.getElementById("copyLog").addEventListener("click", async () => {
  const msg = document.getElementById("logMsg");
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs.find((t) => /disneyplus\.com|youtube\.com/.test(t.url || "")) || tabs[0];
    const res = await chrome.tabs.sendMessage(tab.id, { type: "getLog" });
    const text = "字幕ホバー辞書 v" + chrome.runtime.getManifest().version + "\n" + JSON.stringify(res, null, 1);
    await navigator.clipboard.writeText(text);
    msg.textContent = "コピーしました。Claudeとのチャットに貼り付けて送ってください。";
  } catch (e) {
    msg.textContent = "ディズニープラスの画面を開いた状態で押してください（" + e.message + "）";
  }
});

// v3.7.0: 再現用の記録（字幕ごとの音の大きさ・モデルの結果・白くした時刻）をコピー
document.getElementById("copyReplay").addEventListener("click", async () => {
  const msg = document.getElementById("replayMsg");
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs.find((t) => /disneyplus\.com/.test(t.url || "")) || tabs[0];
    const res = await chrome.tabs.sendMessage(tab.id, { type: "getReplay" }, { frameId: 0 });
    const n = res && res.cues ? res.cues.length : 0;
    if (!n) { msg.textContent = "まだ記録がありません。音声を使って（Option+Shift+S）字幕をいくつか見てから押してください。"; return; }
    const text = "字幕ホバー辞書 再現用の記録 v" + chrome.runtime.getManifest().version + "\n" + JSON.stringify(res);
    await navigator.clipboard.writeText(text);
    msg.textContent = "コピーしました（" + n + "個の字幕）。テキストファイルにしてClaudeとのチャットに送ってください。";
  } catch (e) {
    msg.textContent = "ディズニープラスの画面を開いた状態で押してください（" + e.message + "）";
  }
});

// ---- 英語を話す速さに合わせる ----
const ws = document.getElementById("wordSync");
chrome.storage.sync.get({ wordSync: "color" }, (s) => { ws.value = s.wordSync; });
ws.addEventListener("change", () => chrome.storage.sync.set({ wordSync: ws.value }));
const audioBtn = document.getElementById("audioBtn");
const audioMsg = document.getElementById("audioMsg");
let audioOn = false;
async function activeTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs.find((t) => /disneyplus\.com|youtube\.com/.test(t.url || "")) || tabs[0];
}
// ショートカットキーで開かれたとき（quick）は、何も見せずに音声を使い始めて、すぐ閉じる
(async () => {
  let quick = false;
  try { const q = await chrome.runtime.sendMessage({ type: "consumeQuick" }); quick = !!(q && q.quick); } catch {}
  if (quick) {
    try {
      const tab = await activeTab();
      let streamId;
      try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }); }
      catch (e) {
        await chrome.runtime.sendMessage({ type: "stopAudio" });
        await new Promise((r) => setTimeout(r, 400));
        streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      }
      // 続きは裏で進める（この画面はすぐ閉じる）
      // 音声を使い始めるので、「しない」なら「薄く出して話した単語から白く」にする
      const { wordSync = "color" } = await chrome.storage.sync.get({ wordSync: "color" });
      if (wordSync === "off") await chrome.storage.sync.set({ wordSync: "color" });
      chrome.runtime.sendMessage({ type: "startAudio", streamId, tabId: tab.id, useModel: (await chrome.storage.sync.get({ syncModel: true })).syncModel, notifyTab: true });
      setTimeout(() => window.close(), 60);
      return;
    } catch (e) {
      // うまくいかなければ、ふつうの画面を出してエラーを見せる
      document.getElementById("quickHide").remove();
      audioMsg.textContent = "音声を使えませんでした：" + (e && e.message || e);
      return;
    }
  }
  document.getElementById("quickHide").remove();
  try {
    const [tab, s] = await Promise.all([activeTab(), chrome.storage.session.get("audioTab")]);
    audioOn = tab && s.audioTab === tab.id;
    let flowing = false;
    try { const a = await chrome.runtime.sendMessage({ target: "offscreen", type: "active" }); flowing = !!(a && a.active && a.tabId === (tab && tab.id) && a.flowing); } catch {}
    if (audioOn && flowing) { audioBtn.textContent = "音声の使用をやめる"; audioMsg.textContent = "このタブの音声を使っています。"; }
    else audioOn = false;
  } catch {}
})();
let autoStarted = false;
audioBtn.addEventListener("click", async () => {
  try {
    if (audioOn) {
      await chrome.runtime.sendMessage({ type: "stopAudio" });
      audioOn = false; audioBtn.textContent = "このタブの音声を使う"; audioMsg.textContent = "音声の使用をやめました。";
      return;
    }
    const tab = await activeTab();
    if (!tab || (tab.url && !/disneyplus\.com|youtube\.com/.test(tab.url))) { audioMsg.textContent = "ディズニープラスかYouTubeの動画の画面を開いた状態で押してください。"; return; }
    let streamId;
    try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }); }
    catch (e) {
      // 前の取り込みが残っているときは、いったん止めてからやり直す
      await chrome.runtime.sendMessage({ type: "stopAudio" });
      await new Promise((r) => setTimeout(r, 300));
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    }
    const r = await chrome.runtime.sendMessage({ type: "startAudio", streamId, tabId: tab.id, useModel: document.getElementById("syncModel").checked });
    if (r && r.error) throw new Error("[取り込み] " + r.error);
    audioOn = true; audioBtn.textContent = "音声の使用をやめる";
    audioMsg.textContent = "このタブの音声を使っています。";
    try { chrome.tabs.sendMessage(tab.id, { type: "audioStarted" }); } catch {}
    if (autoStarted) { audioMsg.textContent = "音声を使い始めました。この画面は自動で閉じます。"; setTimeout(() => window.close(), 1200); }
    if (ws.value === "off") { ws.value = "color"; chrome.storage.sync.set({ wordSync: "color" }); }
  } catch (e) {
    audioMsg.textContent = "音声を使えませんでした：" + (e && e.message || e);
  }
});

// 高精度モードの準備状況
function showModel(st) {
  const el = document.getElementById("modelMsg");
  if (!st) { el.textContent = ""; return; }
  el.textContent = st.state === "downloading" ? `モデルをダウンロード中… ${st.pct || 0}%`
    : st.state === "loading" ? "モデルを準備中…"
    : st.state === "ready" ? "高精度モード：準備完了（" + (st.backend === "webgpu" ? "GPU" : "CPU") + (st.gpuMs ? "・" + st.gpuMs + "ms" : "") + "）" + (st.gpuNote ? " " + st.gpuNote : "")
    : st.state === "error" ? "高精度モードを使えません：" + st.error : "";
}
chrome.storage.session.get("modelStatus", (r) => showModel(r.modelStatus));
chrome.storage.onChanged.addListener((ch, area) => { if (area === "session" && ch.modelStatus) showModel(ch.modelStatus.newValue); });

// ---- Meemory と連携 ----
const mm = (id) => document.getElementById(id);
async function mmRender() {
  const { meemoryAuth, meemoryError, meemoryLastSent, meemoryLastWords = [], meemoryQueue = [] } = await chrome.storage.local.get(["meemoryAuth", "meemoryError", "meemoryLastSent", "meemoryLastWords", "meemoryQueue"]);
  mm("mmOut").hidden = !!meemoryAuth; mm("mmIn").hidden = !meemoryAuth;
  // まだ送っていない単語の数をボタンに出す
  const { wordbook = {}, meemorySent = [] } = await chrome.storage.local.get(["wordbook", "meemorySent"]);
  const sentSet = new Set(meemorySent);
  const unsent = Object.keys(wordbook).filter((k) => !sentSet.has(k)).length;
  mm("mmAll").textContent = unsent ? "まだ送っていない単語を送る（" + unsent + "個）" : "まだ送っていない単語はありません";
  mm("mmAll").disabled = !unsent; mm("mmAll").style.opacity = unsent ? 1 : 0.55;
  if (meemoryAuth) {
    mm("mmWho").textContent = meemoryAuth.email + " と連携中。" + (meemoryLastSent ? "最後に送った時刻：" + new Date(meemoryLastSent).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) + (meemoryLastWords.length ? "（" + meemoryLastWords.join(", ") + "）" : "") : "まだ1つも送っていません。");
    if (meemoryQueue.length) mm("mmMsg").textContent = "まだ送れていない単語が" + meemoryQueue.length + "個あります" + (meemoryError ? "：" + meemoryError : "");
    else if (meemoryError) mm("mmMsg").textContent = "前回の送信でエラー：" + meemoryError;
  }
}
mmRender();
mm("mmLogin").addEventListener("click", async () => {
  const email = mm("mmEmail").value.trim(), password = mm("mmPass").value;
  if (!email || !password) { mm("mmMsg").textContent = "メールアドレスとパスワードを入れてください。"; return; }
  mm("mmLogin").disabled = true; mm("mmMsg").textContent = "ログインしています…";
  const r = await chrome.runtime.sendMessage({ type: "meemoryLogin", email, password });
  mm("mmLogin").disabled = false; mm("mmPass").value = "";
  mm("mmMsg").textContent = r && r.error ? r.error : "連携しました。これから保存する単語は Meemory に送られます。";
  mmRender();
});
mm("mmPass").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) mm("mmLogin").click(); });
mm("mmAll").addEventListener("click", async () => {
  mm("mmAll").disabled = true; mm("mmMsg").textContent = "送っています…";
  const r = await chrome.runtime.sendMessage({ type: "meemorySendAll" });
  mm("mmAll").disabled = false;
  mm("mmMsg").textContent = r && r.error ? r.error : (r && r.sent ? r.sent + "個の単語を送りました。Meemory を開いていれば、すぐ「映画の単語帳」に入ります。" : r && r.already ? "まだ送っていない単語はありません。" : "送る単語がありませんでした。");
  mmRender();
});
mm("mmOff").addEventListener("click", async () => { await chrome.runtime.sendMessage({ type: "meemoryLogout" }); mm("mmMsg").textContent = "連携をやめました。"; mmRender(); });

mm("mmCheck").addEventListener("click", async () => {
  mm("mmMsg").textContent = "確認しています…";
  const r = await chrome.runtime.sendMessage({ type: "meemoryCheck" });
  mm("mmMsg").textContent = r && r.error ? r.error
    : r.waiting ? "受け取り箱に " + r.waiting + " 個の単語が入っています（" + r.sample.join(", ") + " など）。Meemory を開くと取り込まれて、受け取り箱は空になります。すでに単語帳にある単語は、重ならないように飛ばされます。"
    : "受け取り箱は空です。送った単語は、Meemory に取り込まれたあとです。単語が Meemory に入っていないときは、上の「最後に送った時刻」が、単語を保存した時刻になっているか見てください。";
});
