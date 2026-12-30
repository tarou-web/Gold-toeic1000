// v3.24.0: ショートカット用に隠して開いたまま止まっても、2.5秒で必ず画面を出し、止まった理由を見せる
const popupBorn = Date.now();
let quickStep = "";
const showPopupNow = (why) => {
  const q = document.getElementById("quickHide");
  if (!q) return;
  q.remove();
  const m = document.getElementById("audioMsg");
  if (m && why) m.textContent = why;
};
setTimeout(() => showPopupNow(quickStep ? "ショートカットで始める途中（" + quickStep + "）で止まりました。もう一度「このタブの音声を使う」を押してください" : ""), 2500);
window.addEventListener("error", (e) => showPopupNow("ポップアップでエラー：" + (e && e.message || e)));
window.addEventListener("unhandledrejection", (e) => showPopupNow("ポップアップでエラー：" + (e && e.reason && e.reason.message || e && e.reason || e)));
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
    const tab = tabs.find((t) => /disneyplus\.com|youtube\.com|netflix\.com|primevideo\.com|amazon\.(co\.jp|com)\//.test(t.url || "")) || tabs[0];
    const res = await chrome.tabs.sendMessage(tab.id, { type: "getLog" });
    // v3.13.0: ずれの自動記録（大きくずれた単語の例）も付ける
    const { syncEval = {} } = await chrome.storage.local.get({ syncEval: {} });
    const ev = {}; for (const k in syncEval) { const S = syncEval[k]; ev[k] = { n: S.errs.length, cues: S.cues, skipped: S.skipped, dropped: S.dropped, refMs: S.refMs, errs: S.errs.slice(-300), worst: S.worst,
      // v3.25.0: 待ちの理由で測らなかった字幕の数と、モデルの返事が遅かった字幕の記録
      wait: S.wait || null, slow: S.slow ? { n: S.slow.errs.length, cues: S.slow.cues, errs: S.slow.errs.slice(-300), worst: S.slow.worst } : null }; }
    const text = "SubBleat v" + chrome.runtime.getManifest().version + "\n" + JSON.stringify(res, null, 1) + "\nsyncEval " + JSON.stringify(ev);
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
    const tab = tabs.find((t) => /disneyplus\.com|netflix\.com|primevideo\.com|amazon\.(co\.jp|com)\//.test(t.url || "")) || tabs[0];
    const res = await chrome.tabs.sendMessage(tab.id, { type: "getReplay" }, { frameId: 0 });
    const n = res && res.cues ? res.cues.length : 0;
    if (!n) { msg.textContent = "まだ記録がありません。音声を使って（Option+Shift+S）字幕をいくつか見てから押してください。"; return; }
    const text = "SubBleat 再現用の記録 v" + chrome.runtime.getManifest().version + "\n" + JSON.stringify(res);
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
  return tabs.find((t) => /disneyplus\.com|youtube\.com|netflix\.com|primevideo\.com|amazon\.(co\.jp|com)\//.test(t.url || "")) || tabs[0];
}
// ショートカットキーで開かれたとき（quick）は、何も見せずに音声を使い始めて、すぐ閉じる
// v3.23.3: ボタンを押したあと、どの段階で止まったか分かるようにする（何も起きないように見えるのを防ぐ）
const withStep = (label, p, ms = 10000) => {
  audioMsg.textContent = label + "…";
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("「" + label + "」で " + ms / 1000 + " 秒たっても返事がありません")), ms))]);
};
const audioMsgDefault = audioMsg.textContent;
(async () => {
  let quick = false;
  quickStep = "ショートカットかどうかの確認";
  try { const q = await withStep("準備しています", chrome.runtime.sendMessage({ type: "consumeQuick" }), 2000); quick = !!(q && q.quick); } catch {}
  if (quick) {
    try {
      quickStep = "タブの確認";
      const tab = await activeTab();
      let streamId;
      quickStep = "タブの音声の許可";
      try { streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }); }
      catch (e) {
        quickStep = "前の取り込みを止める（" + (e && e.message || e) + "）";
        await chrome.runtime.sendMessage({ type: "stopAudio" });
        await new Promise((r) => setTimeout(r, 400));
        quickStep = "もう一度タブの音声の許可";
        streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      }
      quickStep = "取り込みの開始";
      // 続きは裏で進める（この画面はすぐ閉じる）
      // 音声を使い始めるので、「しない」なら「薄く出して話した単語から白く」にする
      const { wordSync = "color" } = await chrome.storage.sync.get({ wordSync: "color" });
      if (wordSync === "off") await chrome.storage.sync.set({ wordSync: "color" });
      chrome.runtime.sendMessage({ type: "startAudio", streamId, tabId: tab.id, useModel: (await chrome.storage.sync.get({ syncModel: true })).syncModel, notifyTab: true });
      setTimeout(() => window.close(), 60);
      return;
    } catch (e) {
      // うまくいかなければ、ふつうの画面を出してエラーを見せる
      showPopupNow("音声を使えませんでした（" + quickStep + "）：" + (e && e.message || e));
      return;
    }
  }
  quickStep = "";
  showPopupNow("");
  if (/^準備しています/.test(audioMsg.textContent)) audioMsg.textContent = audioMsgDefault;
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
    audioMsg.textContent = "押されました。始めています…";
    const tab = await withStep("タブを確かめています", activeTab());
    if (!tab || (tab.url && !/disneyplus\.com|youtube\.com|netflix\.com|primevideo\.com|amazon\.(co\.jp|com)\//.test(tab.url))) { audioMsg.textContent = "ディズニープラス・Netflix・Prime Video・YouTubeの動画の画面を開いた状態で押してください。"; return; }
    let streamId;
    try { streamId = await withStep("タブの音声の許可をもらっています", chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id })); }
    catch (e) {
      // 前の取り込みが残っているときは、いったん止めてからやり直す
      await withStep("前の取り込みを止めています（" + (e && e.message || e) + "）", chrome.runtime.sendMessage({ type: "stopAudio" }));
      await new Promise((r) => setTimeout(r, 300));
      streamId = await withStep("もう一度、タブの音声の許可をもらっています", chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }));
    }
    const r = await withStep("音声の取り込みを始めています", chrome.runtime.sendMessage({ type: "startAudio", streamId, tabId: tab.id, useModel: document.getElementById("syncModel").checked }), 20000);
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
  if (!st) { el.innerHTML = `<span style="color:#9aa4b5">まだ音声を使っていません。Disney+ でショートカットを押すと、ここにモデルの状態が出ます</span>`; return; }
  // v3.13.0: いま動いているモデルの名前と、準備ができたかを、はっきり出す
  const NM = { base: "ふつう（wav2vec2）", large: "大きい（HuBERT Large）" };
  const nm = NM[st.state === "ready" ? st.model : (st.want || st.model)] || "モデル";
  const wait = (t) => `<span style="color:#b9e86a;font-weight:700">${t}</span><br>準備ができるまで、白くなるのはおおよその速さです（ずれの記録には入りません）`;
  let h = st.state === "downloading" ? wait(`${nm}をダウンロード中… ${st.pct || 0}%`)
    : st.state === "loading" ? wait(`${nm}を読み込み中…`)
    : st.state === "ready" ? `<span style="color:#b9e86a;font-weight:700">${nm}で動いています</span>（${st.backend === "webgpu" ? "GPU" : "CPU"}${st.gpuMs ? "・" + st.gpuMs + "ms" : ""}）` + (st.gpuNote ? "<br>" + st.gpuNote : "")
    : st.state === "error" ? "高精度モードを使えません：" + st.error : "";
  if (st.kindNote) h += "<br>" + st.kindNote;
  // v3.21.0: 声らしさ その2（TEN VAD）が使えないときだけ出す
  if (st.ten && st.ten !== "ready") h += "<br>声らしさ（TEN VAD）を使えません：" + st.ten;
  // v3.20.0: 声の抜き出しの状態
  if (st.dnWant) h += "<br>" + (st.dn ? `声を抜き出しています（0.1秒の音に ${st.dnMs ?? "-"}ms・遅れ ${st.dnDelay ?? "-"}ms${st.dnLag != null ? "・測った" : ""}）` : st.dnNote && st.dnNote !== "ready" && st.dnNote !== "準備中" ? "声の抜き出しを使えません：" + st.dnNote : "声の抜き出しを準備中…");
  if (st.state === "ready" && st.evalOn) h += "<br>" + (st.refState === "ready" ? "ずれを測る準備もできています" : st.refState === "loading" ? "" + (st.refNote || "ずれを測るモデルを準備中…") : st.refState === "error" ? "ずれを測れません：" + (st.refNote || "") : (st.refNote || ""));
  el.innerHTML = h;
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

// ---- v3.12.0: AIに聞く（Gemini のキー・モデル・1日の上限）----
// キーは chrome.storage.local の aiKey だけに置く（sync には置かない・ページには渡さない）。答えは background（ai.js）が作る
(() => {
  const $ = (id) => document.getElementById(id);
  const hm = (t) => { const d = new Date(t); return d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0"); };
  // v3.18.0: Gemini と Claude（Haiku）を切り替えられる。キーは別々に保存（aiKey / aiKeyClaude）
  let prov = "gemini";
  const keyName = () => (prov === "claude" ? "aiKeyClaude" : "aiKey");
  async function draw() {
    const s = await chrome.storage.local.get({ aiKey: "", aiKeyClaude: "", aiProvider: "gemini", aiModel: "gemini-3.6-flash", aiDayCap: 100 });
    prov = s.aiProvider === "claude" ? "claude" : "gemini";
    const key = prov === "claude" ? s.aiKeyClaude : s.aiKey;
    $("aiProv").value = prov;
    $("aiModelRow").style.display = prov === "claude" ? "none" : "";
    $("aiHow").textContent = prov === "claude"
      ? "Claude Console（platform.claude.com）の「API Keys」で作ったキーを入れてください。キーはこのパソコンの拡張機能の中だけに保存します。"
      : "Google AI Studio のプロジェクト「Meemory Subtitle AI」のキー「Subtitle Dict」を入れてください。キーはこのパソコンの拡張機能の中だけに保存します。";
    $("aiOut").hidden = !!key; $("aiIn").hidden = !key;
    $("aiWho").textContent = key ? (prov === "claude" ? "Claude" : "Gemini") + " のキーを保存しています（…" + key.slice(-4) + "）。動画を止めて「AIに聞く」から使えます。" : "";
    $("aiModel").value = s.aiModel; $("aiDayCap").value = String(s.aiDayCap);
    let st = null; try { st = await chrome.runtime.sendMessage({ type: "aiStatus" }); } catch {}
    if (st && !st.error) {
      const c = st.cap && st.cap[st.model];
      $("aiUse").textContent = `今日 ${st.used} / ${st.dayCap} 回（${hm(st.resetAt)} に 0 に戻ります）` +
        (c ? `。いまは上限のため ${hm(c.until)} まで使えません` : "") +
        (prov === "claude" ? "。Claude は前払いの残高から引かれます（1回 約0.06円。自動リロードがオフなら、残高を使い切ると止まるだけ）。" : "。お金はかかりません（支払い設定のない無料の枠だけ）。");
    }
  }
  $("aiSave").addEventListener("click", async () => {
    const key = $("aiKey").value.trim();
    if (!key) { $("aiMsg").textContent = "キーを入れてください"; return; }
    $("aiMsg").textContent = "確かめています…";
    const r = await chrome.runtime.sendMessage({ type: "aiCheckKey", key, model: $("aiModel").value, provider: prov }).catch((e) => ({ error: String(e) }));
    if (!r || r.error) { $("aiMsg").textContent = "保存しませんでした：" + ((r && r.error) || "確かめられませんでした"); return; }
    await chrome.storage.local.set({ [keyName()]: key });
    $("aiKey").value = ""; $("aiMsg").textContent = "保存しました";
    draw();
  });
  // ⌘V で貼れないとき用：コピー中の文字を読み込んで入れる（clipboardRead の権限）
  $("aiPaste").addEventListener("click", async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (!t) { $("aiMsg").textContent = "コピーされた文字がありません。キーをコピーし直してください"; return; }
      $("aiKey").value = t;
      $("aiMsg").textContent = "貼り付けました（" + t.length + "文字・最後が「…" + t.slice(-4) + "」）。「確かめて保存する」を押してください";
    } catch (e) { $("aiMsg").textContent = "読み込めませんでした（" + (e && e.message || e) + "）"; }
  });
  $("aiKey").addEventListener("keydown", (e) => { if (e.key === "Enter") $("aiSave").click(); });
  $("aiOff").addEventListener("click", async () => { await chrome.storage.local.remove(keyName()); $("aiMsg").textContent = "キーを消しました"; draw(); });
  $("aiProv").addEventListener("change", async () => { await chrome.storage.local.set({ aiProvider: $("aiProv").value }); $("aiMsg").textContent = ""; draw(); });
  $("aiModel").addEventListener("change", async () => { await chrome.storage.local.set({ aiModel: $("aiModel").value }); draw(); });
  $("aiDayCap").addEventListener("change", async () => {
    // 上限を変えたら、拡張機能の中の上限で止めていたぶん（kind: local）は外す（Google の上限で止まっているぶんはそのまま）
    const { aiCap = {} } = await chrome.storage.local.get({ aiCap: {} });
    for (const k of Object.keys(aiCap)) if (aiCap[k] && aiCap[k].kind === "local") delete aiCap[k];
    await chrome.storage.local.set({ aiDayCap: Number($("aiDayCap").value), aiCap });
    draw();
  });
  draw();
})();

// ---- v3.13.0: 時刻合わせのモデルと、ずれの自動記録 ----
(() => {
  const $ = (id) => document.getElementById(id);
  chrome.storage.sync.get({ alignModel: "base", syncEval: true, syncDenoise: false }, (r) => {
    $("alignModel").value = r.alignModel; $("syncEval").checked = r.syncEval !== false; $("syncDenoise").checked = r.syncDenoise === true;
  });
  $("syncDenoise").addEventListener("change", () => chrome.storage.sync.set({ syncDenoise: $("syncDenoise").checked }));
  $("alignModel").addEventListener("change", () => chrome.storage.sync.set({ alignModel: $("alignModel").value }));
  $("syncEval").addEventListener("change", () => chrome.storage.sync.set({ syncEval: $("syncEval").checked }));
  const NAME = { base: "ふつう（wav2vec2）", large: "大きい（HuBERT Large）", "base+dn": "ふつう＋声の抜き出し", "large+dn": "大きい＋声の抜き出し" };
  const med = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
  const pct = (n, d) => d ? Math.round(n / d * 100) + "%" : "-";
  const sec = (x) => (x == null ? "-" : (x > 0 ? "+" : "") + x.toFixed(2) + "秒");
  function line(S) {
    const all = S.errs.map((e) => e[0]), fst = S.errs.filter((e) => e[1]).map((e) => e[0]);
    const n = all.length;
    const ok = all.filter((e) => Math.abs(e) <= 0.15).length, early = all.filter((e) => e < -0.15).length, late = all.filter((e) => e > 0.15).length;
    return `${n}語（${S.cues}字幕）：<b style="color:#b9e86a">±0.15秒以内 ${pct(ok, n)}</b>、早い ${pct(early, n)}、遅い ${pct(late, n)}<br>` +
      `ずれの真ん中 ${sec(med(all))}（大きさの真ん中 ${sec(med(all.map(Math.abs)))?.replace("+", "")}）。字幕の最初の単語だけ：真ん中 ${sec(med(fst))}、±0.15秒以内 ${pct(fst.filter((e) => Math.abs(e) <= 0.15).length, fst.length)}`;
  }
  async function draw() {
    const { syncEval = {} } = await chrome.storage.local.get({ syncEval: {} });
    const ks = Object.keys(syncEval).filter((k) => syncEval[k] && ((syncEval[k].errs && syncEval[k].errs.length) || syncEval[k].wait || syncEval[k].slow));
    // v3.25.0: 待ち（読み込み中・モデルの準備中）で測らなかった字幕の数と、モデルの返事が遅かった字幕を別に出す
    const waitLine = (S) => {
      const w = S.wait || {}, parts = [];
      if (w.stall) parts.push(`読み込み中 ${w.stall}`);
      if (w.notReady) parts.push(`モデルの準備中 ${w.notReady}`);
      if (S.slow && S.slow.errs.length) parts.push(`モデルの返事が遅い ${S.slow.cues}（別に数えています）`);
      return parts.length ? `<br><span style="color:#8f98a8">待ちで外した字幕：${parts.join("、")}</span>` : "";
    };
    $("evalBox").innerHTML = ks.length
      ? ks.map((k) => { const [m, ver] = k.split(" "); const S = syncEval[k]; return `<div style="margin-top:4px"><b>${NAME[m] || m}・v${ver || "3.13.0"}</b><br>${S.errs && S.errs.length ? line(S) : "まだずれの記録はありません"}${waitLine(S)}</div>`; }).join("") + `<div style="color:#8f98a8;margin-top:4px">早い＝声より先に白くなった、遅い＝声のあとに白くなった。100語くらいたまると比べやすくなります</div>`
      : `<span style="color:#8f98a8">まだ記録がありません。ショートカットで音声を使って、しばらく見ると、ここにずれが出ます</span>`;
  }
  $("evalClear").addEventListener("click", async () => { await chrome.storage.local.set({ syncEval: {} }); draw(); });
  draw();
})();

// ---- v3.15.0: 判定器の学習用の記録（storage.local の trainLog）をファイルに保存 ----
(() => {
  const $ = (id) => document.getElementById(id);
  // v3.26.0: 前の版の trainLog と、小分けの入れ物（trainIdx の順）を合わせて読む
  async function loadAll() {
    const { trainLog = [], trainIdx = [] } = await chrome.storage.local.get({ trainLog: [], trainIdx: [] });
    const parts = trainIdx.length ? await chrome.storage.local.get(trainIdx.map((x) => x.k)) : {};
    return { all: trainLog.concat(...trainIdx.map((x) => parts[x.k] || [])), trainIdx };
  }
  async function count() {
    const { all: trainLog } = await loadAll();
    const mins = trainLog.reduce((s, d) => s + (d.sec || 0), 0) / 60;
    const works = new Set(trainLog.map((d) => (d.title || "").split(/[：:]/)[0]).filter(Boolean)).size;
    $("trainCount").textContent = trainLog.length ? `（${works ? works + "作品・" : ""}${trainLog.length}字幕・セリフ約${Math.round(mins)}分）` : "（まだありません）";
    return trainLog;
  }
  $("saveTrain").addEventListener("click", async () => {
    const trainLog = await count();
    if (!trainLog.length) { $("trainMsg").textContent = "まだ記録がありません。ショートカットで音声を使って、しばらく見てから押してください"; return; }
    const d = new Date(), pad = (x) => String(x).padStart(2, "0");
    const name = `subtitle-train-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
    const blob = new Blob([JSON.stringify({ kind: "SubBleat 学習用の記録", ver: chrome.runtime.getManifest().version, cues: trainLog })], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
    $("trainMsg").textContent = `「${name}」をダウンロードしました（${(blob.size / 1e6).toFixed(1)}MB）。Claude とのチャットに添付して送ってください。送ったら「消す」を押すと、次の作品の記録が入りやすくなります`;
  });
  $("clearTrain").addEventListener("click", async () => { const { trainIdx } = await loadAll(); await chrome.storage.local.remove(["trainLog", "trainIdx", ...trainIdx.map((x) => x.k)]); $("trainMsg").textContent = "消しました"; count(); });
  count();
})();

// ---- v3.16.0: 白くするタイミング（判定器のしきい値）----
(() => {
  const el = document.getElementById("syncML");
  chrome.storage.sync.get({ syncML: "normal" }, (r) => { el.value = r.syncML; });
  el.addEventListener("change", () => chrome.storage.sync.set({ syncML: el.value }));
})();

// v3.43.0: 日本語の翻訳に使う Chrome 内蔵の AI の状態
trAvailability().then(async (a) => {
  if (a === "unavailable") return; // 使えないパソコンでは何も出さない
  document.getElementById("tr").hidden = false;
  const msg = document.getElementById("trMsg"), go = document.getElementById("trGo");
  if (a === "available") {
    const { trLast } = await chrome.storage.local.get({ trLast: null });
    msg.textContent = trLast && !trLast.ok ? "前回は使えなかったので、今までの翻訳にしました（" + trLast.error + "）" : "使っています。日本語の動画の英語を AI で訳します。";
    return;
  }
  msg.textContent = a === "downloading" ? "ダウンロード中です。" : "日本語の動画の英語が、もっと自然になります。約4GB・無料。";
  go.textContent = a === "downloading" ? "進み具合を見る" : "ダウンロードする";
  go.hidden = false;
  go.addEventListener("click", () => { chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") }); window.close(); });
});
