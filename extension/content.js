(() => {
  if (window.__subtitleHoverDict) return;
  window.__subtitleHoverDict = true;

  const WORD_RE = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;
  const TEXT_CHARS = /[A-Za-z぀-ヿ㐀-鿿]/;
  // YouTube では、ページのほかの文字（タイトルやコメント）を拾わないよう、プレーヤーの字幕の中だけを調べる
  const IS_YT = /(^|\.)youtube\.com$/.test(location.hostname);
  const IS_DP = /(^|\.)disneyplus\.com$/.test(location.hostname);
  const IS_NF = /(^|\.)netflix\.com$/.test(location.hostname);
  const IS_PV = /(^|\.)(primevideo\.com|amazon\.co\.jp|amazon\.com)$/.test(location.hostname);
  const YT_PLAYERS = "#movie_player, #shorts-player, #c4-player";
  function scanRoots() {
    // Prime Video は字幕の文字の部品の中だけを調べる（作品紹介や買い物の画面の英語を拾わない）
    if (IS_PV) return [...document.querySelectorAll(".atvwebplayersdk-captions-text")];
    // Netflix は字幕の枠の中だけを調べる（作品名やメニューの英語を拾わない）
    if (IS_NF) return [...document.querySelectorAll(".player-timedtext")];
    if (!IS_YT) return [document.body || document.documentElement];
    if (ytOverlayOn()) return [ytOv]; // v3.28.0: 自動字幕を拡張機能が出しているときは、それだけを調べる
    return [...document.querySelectorAll(".ytp-caption-window-container")].filter((e) => e.closest(YT_PLAYERS));
  }
  // v3.40.2: YouTube で相手にするプレイヤー（ふつうの動画と埋め込み・ショート・チャンネル上部の紹介動画）。
  // 一覧でサムネイルに乗せると再生されるプレビュー（#inline-preview-player）は入れない
  function ytPlayer() {
    const all = [...document.querySelectorAll(YT_PLAYERS)];
    return all.find((p) => p.getBoundingClientRect().width > 0) || all[0] || null;
  }

  // ---------- v3.28.0: YouTube の自動字幕を、拡張機能が1行ずつ出す ----------
  // YouTube の自動字幕は、単語が次々に流れてきて古い単語から消える出し方。字幕データの「単語ごとの時刻」だけを使い、
  // 今までどおり「1行を薄く出して、話した単語から白くする」出し方にする。YouTube の字幕は見えなくする
  // （字幕データを受け取るため、YouTube の字幕はオンのまま）。人が付けた字幕（単語の時刻がない）は今までどおり YouTube の字幕を使う
  let ytOv = null, ytOvKey = "", ytHide = null;
  let sbYtLift = 0; // v3.33.0: YouTube の自前字幕を、ふだんより上げている量（px）
  const YT_LEAD = 0.05; // 単語の時刻のこれだけ前に白くする（秒）
  function ytOverlayOn() { return !!(IS_YT && ytOv && ytOv.isConnected && ytOv.firstChild); }
  function ytRender() {
    let want = false, line = null, player = null, v = null;
    try {
      player = ytPlayer();
      v = player && player.querySelector("video");
      want = !!(settings.enabled && player && v && window.__subdictYtHasWords && window.__subdictYtHasWords());
      if (want) line = window.__subdictYtLine(v.currentTime);
      // v3.28.1: [music]・[applause] などの角かっこの言葉は出さない（自動字幕が行の途中に入れる）
      if (line) { line = { ...line, words: line.words.filter(([, w]) => !/^\[[^\]]*\]$/.test(w)) }; if (!line.words.length) line = null; }
    } catch { want = false; }
    if (want && !ytHide) {
      ytHide = document.createElement("style");
      ytHide.textContent = YT_PLAYERS.split(",").map((p) => p.trim() + " .ytp-caption-window-container .caption-window").join(",") + "{opacity:0!important}";
      (document.head || document.documentElement).appendChild(ytHide);
    }
    if (!want && ytHide) { ytHide.remove(); ytHide = null; }
    if (!want) { if (ytOv) { ytOv.remove(); ytOv = null; ytOvKey = ""; } return; }
    if (!ytOv || ytOv.parentElement !== player) {
      if (ytOv) ytOv.remove();
      ytOv = document.createElement("div");
      ytOv.id = "__subdict_ytcap";
      ytOv.style.cssText = "position:absolute;left:0;right:0;text-align:center;pointer-events:none;z-index:40;";
      player.appendChild(ytOv);
      ytOvKey = "";
    }
    const r = player.getBoundingClientRect();
    const fs = Math.round(Math.max(13, Math.round(r.height * 0.034)) * sbK("subEn") * 100) / 100; // v3.28.2: 少し小さく（0.042→0.034）。まとまりを2行で出すため
    const tkey = line ? line.start + "|" + line.words.map((x) => x[1]).join(" ") : "";
    const key = tkey + "|" + fs + "|" + Math.round(r.height);
    if (key === ytOvKey) { sbYtPlace(r); return; }
    // v3.39.0: 大きさや再生バーが変わっただけなら作り直さない（作り直すと、大きさを変える間ちらつく）
    const same = tkey && ytOvKey.startsWith(tkey + "|") && ytOv.firstChild;
    ytOvKey = key;
    if (same) { ytOv.firstChild.style.fontSize = fs + "px"; sbYtPlace(r); return; }
    // v3.28.2: 次のまとまりの日本語訳を先に頼んでおく（出たときにすぐ訳が出るように）
    if (line && settings.showJaSub && !(window.__subdictYtFromJa && window.__subdictYtFromJa())) for (const nx of [line.text, line.next, line.next2]) if (nx) { try { getSentence(nx).catch(() => {}); } catch {} }
    sbYtPlace(r);
    if (!line) { ytOv.textContent = ""; ytOv.__times = null; return; }
    // 1行を1つの文字のかたまりにする（1文字の単語 I・a も字幕として数えられるように）。単語の時刻は文字の位置で覚える
    let text = "";
    const times = [];
    for (const [t, w] of line.words) { if (text) text += " "; times.push({ a: text.length, t }); text += w; }
    const sp = document.createElement("span");
    sp.style.cssText = `display:inline-block;max-width:80%;background:rgba(8,8,8,.75);color:#fff;padding:.08em .4em;border-radius:2px;font:${fs}px/1.35 "YouTube Noto",Roboto,Arial,Helvetica,sans-serif;white-space:pre-wrap;`;
    sp.textContent = text;
    ytOv.textContent = "";
    ytOv.appendChild(sp);
    ytOv.__times = times;
    sbYtPlace(r);
  }
  // その単語（文字の位置 start）の、字幕データ上の話し始めの時刻
  function ytTimeAt(node, start) {
    const T = ytOv && ytOv.__times;
    if (!T || !ytOv.contains(node)) return null;
    let t = null;
    for (const e of T) { if (e.a <= start) t = e.t; else break; }
    return t;
  }
  if (IS_YT) setInterval(() => { try { ytRender(); } catch {} }, 50);

  // ---------- v3.29.0: YouTube の再生バーのオン・オフボタン（見本 https://claude.ai/artifact/BBmBmR2bqmKoWYMUnxmgfP） ----------
  // 時間表示の右に「字 ON/OFF」。オフのときは YouTube でだけこの拡張機能を休ませる。
  // ほかの拡張機能（Language Reactor など）の ON/OFF ボタンと、どちらか一方だけがオンになるようにする：
  // こちらをオンにしたら相手のボタンを代わりに押してオフに、相手がオンになったらこちらをオフにする。開いたとき両方オンなら、最後にオンにした方（ytWinner）を残す
  let ytBtn = null, lrLastOn = null, lrOnTicks = 0, lrClickedAt = 0;
  function sdToast(msg, ms = 2400) {
    try {
      ensureUI(); attachHost();
      const d = document.createElement("div");
      d.textContent = msg;
      d.style.cssText = "position:fixed;left:50%;top:12%;transform:translateX(-50%);z-index:2147483647;background:rgba(20,22,28,.88);color:#fff;font:600 15px/1.4 system-ui,sans-serif;padding:8px 16px;border:1px solid #8cc63f;border-radius:999px;pointer-events:none;transition:opacity .3s";
      shadow.appendChild(d);
      setTimeout(() => { d.style.opacity = "0"; }, ms);
      setTimeout(() => d.remove(), ms + 400);
    } catch {}
  }
  // 再生バーの中の、YouTube のものではない「ON」「OFF」と書かれた部品（ほかの拡張機能のボタン）
  function lrToggle() {
    if (IS_NF) return nfLrToggle();
    const bar = document.querySelector(".ytp-chrome-bottom");
    if (!bar) return null;
    // v3.29.1: 実際に見えている文字だけ（LR のボタンには「ON」「OFF」の両方が入っていて、見える方だけを切り替えている）
    const shown = (x) => {
      if (!x.getClientRects().length) return false;
      for (let p = x; p && p !== bar; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0 && p !== bar) return false; }
      return true;
    };
    for (const el of bar.querySelectorAll("*")) {
      if (el.children.length || (ytBtn && ytBtn.contains(el))) continue;
      const t = (el.textContent || "").trim().toUpperCase();
      if (t !== "ON" && t !== "OFF") continue;
      if (!shown(el)) continue;
      const own = (x) => x && typeof x.className === "string" && /(^|\s)ytp-/.test(x.className);
      if (own(el) || own(el.parentElement)) continue;
      const btn = el.closest("button,[role=button],a") || el.parentElement;
      if (!btn || !bar.contains(btn) || (ytBtn && ytBtn.contains(btn))) continue;
      return { el: btn, on: t === "ON" };
    }
    return null;
  }
  // Netflix 版：再生画面にある、Netflix のものではない「ON」「OFF」の部品（Netflix の画面には ON/OFF の文字がないので、ほかの拡張機能のもの）
  let nfLr = null, nfLrAt = 0;
  function nfLrToggle() {
    if (!/^\/watch\//.test(location.pathname)) return null;
    const shown = (x) => {
      if (!x.getClientRects().length) return false;
      for (let p = x; p; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false; }
      return true;
    };
    const isToggleText = (el) => !el.children.length && /^(ON|OFF)$/i.test((el.textContent || "").trim());
    // ページ全体を調べるのは重いので、見つけた部品は覚えておく
    if (nfLr && (!nfLr.isConnected || !isToggleText(nfLr) || !shown(nfLr))) nfLr = null;
    if (!nfLr && Date.now() - nfLrAt > 900) {
      nfLrAt = Date.now();
      for (const el of document.querySelectorAll("body *")) {
        if (el === host || el === dpBtn || (dpBtn && dpBtn.contains(el)) || el.closest(".player-timedtext")) continue;
        if (isToggleText(el) && shown(el)) { nfLr = el; break; }
      }
    }
    if (!nfLr) return null;
    return { el: nfLr.closest("button,[role=button],[role=switch],label,a") || nfLr.parentElement, on: nfLr.textContent.trim().toUpperCase() === "ON" };
  }
  // いまのサービス（YouTube / Netflix）の ON/OFF と、「最後にオンにした方」の記録の名前
  const sbOnNow = () => IS_NF ? dpOnNow() : ytOnNow();
  const sbSetOn = (on) => IS_NF ? dpSetOn(on) : ytSetOn(on);
  const winKey = IS_NF ? "nfWinner" : "ytWinner";
  const setWinner = (w) => { try { chrome.storage.sync.set({ [winKey]: w }); settings[winKey] = w; } catch {} };
  function ytOnNow() { return userEnabled && settings.ytEnabled !== false; }
  function ytSetOn(on) {
    settings.ytEnabled = on;
    if (on) { userEnabled = true; }
    applyEnabled();
    if (!settings.enabled) { try { press = null; clearPhrase(); hideNow(); resumeVideo(); } catch {} }
    try { chrome.storage.sync.set(on ? { ytEnabled: true, enabled: true } : { ytEnabled: false }); } catch {}
    ytBtnPaint();
  }
  // ON/OFF ボタンのアイコン（見本 304：深緑の地に黄緑で光るカラオケ字幕と、白いSのツノ）。状態が変わったときだけ描き直す
  // icons/ の PNG も同じ絵（OFF は黒地で、光る帯を消してツノをグレーにする）
  const SB_ROWS = [[5,30,[[-2.7,30.9],[32.3,29.3],[65.5,19.1],[88.6,23.9]]],[19,53,[[-19.1,33.0],[17.8,15.1],[37.0,15.7],[56.7,30.7],[91.4,28.7]]],[33,76,[[-4.8,24.9],[24.1,21.4],[49.5,26.1],[79.6,26.5]]],[47,44,[[-4.7,16.1],[15.3,21.9],[41.3,17.1],[62.4,15.3],[81.7,22.0]]],[61,67,[[-12.5,28.8],[20.4,29.9],[54.3,32.8],[91.1,28.8]]],[75,35,[[-15.9,30.4],[18.6,23.7],[46.3,19.2],[69.5,14.0],[87.5,27.3]]],[89,58,[[-6.5,17.0],[14.5,27.0],[45.6,15.4],[65.0,24.7],[93.7,21.3]]]]; // [帯の高さの位置, 光っている幅, [[左端, 長さ], …]]
  const SB_HORN = "15.7,83.7 16.6,84.6 17.7,85.8 18.9,86.8 20.1,87.8 21.4,88.8 22.6,89.6 23.9,90.4 25.2,91.2 26.6,91.8 27.9,92.4 29.2,93.0 30.6,93.5 32.0,94.0 33.4,94.4 34.7,94.7 36.1,95.0 37.5,95.3 38.9,95.5 40.3,95.7 41.7,95.8 43.0,95.9 44.4,95.9 45.8,96.0 47.2,95.9 48.5,95.8 49.9,95.7 51.3,95.5 52.6,95.3 54.0,95.1 55.3,94.8 56.6,94.5 57.9,94.1 59.2,93.7 60.5,93.2 61.8,92.8 63.0,92.2 64.2,91.6 65.4,91.0 66.6,90.3 67.8,89.5 68.9,88.7 70.0,87.9 71.1,87.0 72.1,86.0 73.1,85.0 74.0,83.9 74.9,82.7 75.7,81.5 76.5,80.3 77.2,79.0 77.8,77.6 78.3,76.2 78.8,74.8 79.2,73.3 79.4,71.8 79.6,70.3 79.7,68.8 79.7,67.2 79.6,65.7 79.5,64.0 79.1,62.4 78.7,60.9 78.2,59.5 77.6,58.1 76.9,56.9 76.1,55.7 75.3,54.5 74.4,53.5 73.5,52.6 72.5,51.7 71.6,50.9 70.6,50.1 69.5,49.5 68.5,48.8 67.5,48.3 66.5,47.7 65.4,47.2 64.4,46.8 63.4,46.4 62.4,46.0 61.3,45.6 60.3,45.2 59.3,44.9 58.2,44.5 57.2,44.2 56.2,43.9 55.2,43.6 54.2,43.4 53.2,43.1 52.3,42.8 51.3,42.5 50.4,42.3 49.5,42.0 48.5,41.7 47.7,41.5 46.8,41.2 46.0,40.9 45.2,40.7 44.4,40.4 43.7,40.1 43.0,39.8 42.3,39.6 41.6,39.3 41.1,39.0 40.5,38.7 40.0,38.4 39.5,38.1 39.1,37.9 38.7,37.6 38.4,37.3 38.1,37.0 37.8,36.8 37.6,36.5 37.4,36.2 37.2,36.0 37.0,35.6 36.8,35.3 36.7,34.9 36.6,34.5 36.5,34.0 36.5,33.3 36.4,32.6 36.5,32.0 36.5,31.4 36.6,30.8 36.7,30.2 36.9,29.6 37.0,29.1 37.2,28.5 37.5,28.0 37.7,27.5 38.0,27.0 38.4,26.5 38.7,26.0 39.1,25.5 39.6,25.1 40.1,24.6 40.6,24.2 41.1,23.7 41.7,23.3 42.4,22.9 43.0,22.5 43.7,22.2 44.4,21.8 45.2,21.5 46.0,21.2 46.8,20.9 47.6,20.7 48.5,20.4 49.4,20.2 50.3,20.0 51.2,19.9 52.2,19.7 53.1,19.6 54.1,19.5 55.1,19.5 56.1,19.4 57.2,19.4 58.2,19.4 59.2,19.5 60.3,19.6 61.4,19.6 62.4,19.8 63.5,19.9 64.6,20.1 65.7,20.3 66.7,20.6 67.8,20.8 68.9,21.1 69.9,21.4 71.0,21.8 72.0,22.2 73.1,22.6 74.1,23.0 75.2,23.5 76.2,24.0 77.2,24.5 78.2,25.0 79.2,25.6 80.1,26.2 81.9,23.8 80.9,23.0 80.0,22.3 79.0,21.6 77.9,20.9 76.9,20.2 75.8,19.6 74.8,19.0 73.7,18.4 72.6,17.9 71.5,17.4 70.3,16.9 69.2,16.4 68.1,16.0 66.9,15.6 65.8,15.3 64.6,14.9 63.4,14.6 62.3,14.3 61.1,14.1 59.9,13.8 58.8,13.7 57.6,13.5 56.4,13.4 55.2,13.3 54.1,13.2 52.9,13.2 51.8,13.1 50.6,13.2 49.5,13.2 48.4,13.3 47.2,13.4 46.1,13.6 45.0,13.7 44.0,13.9 42.9,14.2 41.8,14.5 40.8,14.8 39.8,15.2 38.7,15.6 37.8,16.0 36.8,16.5 35.8,17.0 34.9,17.6 34.0,18.2 33.1,18.8 32.3,19.5 31.5,20.3 30.7,21.1 30.0,21.9 29.3,22.8 28.7,23.8 28.1,24.7 27.6,25.8 27.1,26.8 26.6,27.9 26.3,29.1 26.0,30.3 25.8,31.5 25.6,32.7 25.5,34.0 25.5,35.3 25.5,36.5 25.7,37.8 25.9,39.0 26.3,40.2 26.7,41.3 27.2,42.4 27.8,43.5 28.4,44.5 29.1,45.4 29.8,46.3 30.6,47.1 31.4,47.9 32.2,48.7 33.1,49.4 34.0,50.1 34.9,50.7 35.8,51.3 36.7,51.9 37.7,52.4 38.6,52.9 39.6,53.4 40.5,53.9 41.5,54.4 42.5,54.8 43.4,55.3 44.4,55.7 45.3,56.1 46.3,56.5 47.2,56.9 48.2,57.3 49.1,57.7 50.0,58.1 50.9,58.5 51.7,58.9 52.6,59.3 53.4,59.7 54.2,60.1 54.9,60.5 55.6,60.9 56.3,61.2 57.0,61.6 57.6,62.0 58.1,62.4 58.6,62.8 59.1,63.1 59.5,63.5 59.8,63.8 60.1,64.1 60.3,64.4 60.5,64.7 60.6,64.9 60.7,65.1 60.7,65.3 60.7,65.5 60.7,65.6 60.7,65.7 60.6,65.8 60.6,66.0 60.5,66.0 60.5,66.4 60.5,66.9 60.4,67.3 60.3,67.7 60.1,68.0 60.0,68.3 59.9,68.5 59.7,68.8 59.5,69.0 59.4,69.2 59.2,69.4 59.0,69.6 58.7,69.7 58.5,69.9 58.2,70.1 57.9,70.3 57.6,70.5 57.3,70.7 56.9,70.8 56.5,71.0 56.1,71.2 55.6,71.3 55.2,71.5 54.7,71.6 54.1,71.8 53.6,71.9 53.0,72.0 52.4,72.1 51.8,72.1 51.2,72.2 50.6,72.2 49.9,72.2 49.3,72.2 48.6,72.2 48.0,72.2 47.3,72.1 46.7,72.0 46.0,71.9 45.4,71.8 44.7,71.7 44.1,71.5 43.5,71.3 42.9,71.2 42.3,70.9 41.7,70.7 41.2,70.5 40.6,70.2 40.1,70.0 39.7,69.7 39.2,69.4 38.8,69.1 38.4,68.8 38.1,68.5 37.8,68.2 37.5,68.0 37.2,67.7 37.0,67.4 36.8,67.1 36.7,66.8 36.3,66.3";
  let sbIconSeq = 0;
  // v3.40.0: 絵文字の代わりの線アイコン（発音・保存）
  const SPK_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#8cc63f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;pointer-events:none"><path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7"/></svg>';
  const starSvg = (on) => `<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="${on ? "#8cc63f" : "none"}" stroke="#8cc63f" stroke-width="2" stroke-linejoin="round" style="vertical-align:-2px;pointer-events:none"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/></svg>`;
  function sbIconSvg(on, px) {
    const id = "__sbic" + (++sbIconSeq) + (on ? "a" : "b");
    const bar = (y, list, c) => list.map(([x, w]) => `<rect x="${x}" y="${y}" width="${w}" height="8" rx="4" style="fill:${c}"/>`).join("");
    const bars = SB_ROWS.map(([y, lit, list]) => bar(y, list, on ? "#1f5a38" : "#2c2c2c") + (on ? `<svg x="0" y="0" width="${lit}" height="100" viewBox="0 0 ${lit} 100" style="overflow:hidden">${bar(y, list, "#8cc63f")}</svg>` : "")).join("");
    const horn = on ? "#ffffff" : "#777777";
    const tf = "translate(50 51.8) scale(0.93) translate(-50 -51.8) translate(0 -2.74)";
    const cut = `<path d="M35.7 96.6 Q44.0 84.2 42.7 69.4M58.3 95.7 Q60.0 81.9 52.1 70.5M77.0 82.5 Q70.2 71.5 57.7 68.6" transform="${tf}" style="fill:none;stroke:#000;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round"/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 100 100" aria-hidden="true" style="display:block;width:${px}px;height:${px}px">` +
      `<defs><clipPath id="${id}k"><rect width="100" height="100" rx="22"/></clipPath><mask id="${id}m" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" style="fill:#fff"/>${cut}</mask></defs>` +
      `<rect width="100" height="100" rx="22" style="fill:${on ? "#0f3d24" : "#171717"}"/><g clip-path="url(#${id}k)">${bars}</g>` +
      `<g mask="url(#${id}m)"><g transform="${tf}"><polygon points="${SB_HORN}" style="fill:${horn};stroke:${horn};stroke-width:1.6;stroke-linejoin:round"/><circle cx="81" cy="25" r="2.3" style="fill:${horn}"/></g></g></svg>`;
  }
  function sbIconPaint(box, on) {
    if (box.dataset.on === String(on)) return;
    box.dataset.on = String(on);
    box.innerHTML = sbIconSvg(on, 26);
  }

  function ytBtnPaint() {
    if (!ytBtn) return;
    const on = ytOnNow();
    const [ic, tx] = ytBtn.children;
    sbIconPaint(ic, on);
    tx.textContent = on ? "ON" : "OFF";
    tx.style.color = on ? "#ffffff" : "#9e9e9e";
    ytBtn.style.boxShadow = on ? "inset 0 0 0 1.5px #8cc63f" : "none";
    const label = on ? "SubBleat：オン（押すと休む）" : "SubBleat：オフ（押すと使う）";
    ytBtn.title = label; ytBtn.setAttribute("aria-label", label); ytBtn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  function ytBtnEnsure() {
    const left = ytPlayer()?.querySelector(".ytp-left-controls");
    if (!left) return;
    if (!ytBtn) {
      ytBtn = document.createElement("button");
      ytBtn.id = "__subdict_ytbtn";
      ytBtn.style.cssText = "height:36px;align-self:center;border:0;border-radius:18px;background:rgba(0,0,0,.35);display:inline-flex;align-items:center;gap:7px;padding:0 12px 0 5px;margin:0 6px;cursor:pointer;transition:background .15s ease,transform .1s ease;flex:none;";
      ytBtn.innerHTML = '<span style="width:26px;height:26px;border-radius:7px;overflow:hidden;display:block;flex:none"></span><span style="font:700 13px/1 Roboto,Arial,sans-serif;letter-spacing:.04em"></span>';
      ytBtn.addEventListener("mouseenter", () => { ytBtn.style.background = "rgba(255,255,255,.12)"; });
      ytBtn.addEventListener("mouseleave", () => { ytBtn.style.background = "rgba(0,0,0,.35)"; ytBtn.style.transform = ""; });
      ytBtn.addEventListener("mousedown", (e) => { e.stopPropagation(); ytBtn.style.transform = "scale(.94)"; });
      ytBtn.addEventListener("mouseup", () => { ytBtn.style.transform = ""; });
      ytBtn.addEventListener("click", (e) => {
        e.preventDefault(); e.stopPropagation();
        const on = !ytOnNow();
        ytSetOn(on);
        if (on) {
          setWinner("us");
          const lr = lrToggle();
          if (lr && lr.on) { lr.el.click(); lrLastOn = false; lrClickedAt = Date.now(); sdToast("ほかの拡張機能（LR）をオフにして、SubBleatをオンにしました"); }
          else sdToast("SubBleatをオンにしました");
        } else sdToast("SubBleatをオフにしました（YouTube の字幕に戻ります）");
      });
    }
    if (ytBtn.parentElement !== left) {
      const td = left.querySelector(".ytp-time-display");
      if (td && td.nextSibling) left.insertBefore(ytBtn, td.nextSibling); else left.appendChild(ytBtn);
    }
    ytBtnPaint();
  }
  function ytWatchLr() {
    if (!settingsLoaded) return;
    if (Date.now() - lrClickedAt < 1500) return; // v3.29.1: 相手のボタンを押した直後は、相手の表示が変わり終わるまで待つ
    const lr = lrToggle();
    const lrOn = lr ? lr.on : null;
    lrOnTicks = lrOn === true ? lrOnTicks + 1 : 0;
    if (lrOn === true && lrOnTicks < 2) return; // v3.29.1: 2回続けて（約1秒）オンに見えたときだけ「オンになった」とみなす
    if (lrOn === true && sbOnNow()) {
      if (lrLastOn === false) { // 相手がオンにされた → こちらを休ませる
        sbSetOn(false); setWinner("lr");
        sdToast("ほかの拡張機能（LR）がオンになったので、SubBleatをオフにしました");
      } else if (lrLastOn === null) { // 開いたときに両方オン → 最後にオンにした方を残す
        if (settings[winKey] === "lr") { sbSetOn(false); sdToast("LR を使っているので、SubBleatはオフにしています"); }
        else { lr.el.click(); lrClickedAt = Date.now(); sdToast("ほかの拡張機能（LR）をオフにしました（SubBleatを使います）"); lrLastOn = false; return; }
      }
    }
    lrLastOn = lrOn;
  }
  if (IS_YT) setInterval(() => { try { ytBtnEnsure(); ytWatchLr(); } catch {} }, 500);
  // ---------- v3.30.0: Disney+ の音量ボタンの左の「字 ON/OFF」（見本 https://claude.ai/artifact/HYWuNjjcwPZPDHa28C4xsM） ----------
  // Disney+ の操作バーの中には入れず、音量ボタンの左に重ねて置き、音量ボタンの見え方（消える・出る・薄さ）をそのまま写す。
  // 音量ボタンが見つからないときは、右下に、マウスを動かした直後と一時停止中だけ出す
  let dpBtn = null, dpVol = null, dpVolAt = 0, dpOver = false, dpMoveAt = 0, dpSeen = false;
  const DP_VOL_RE = /volume|mute|audio-?toggle|音量|ミュート/i;
  const dpUp = (e) => e.parentElement || (e.getRootNode && e.getRootNode().host) || null;
  const dpName = (e) => [e.tagName, typeof e.className === "string" ? e.className : "", e.getAttribute("aria-label") || "", e.getAttribute("data-testid") || "", e.getAttribute("title") || ""].join(" ");
  function dpFindVolume() {
    // Netflix は右側のボタン（次の話・エピソード・字幕・速度・全画面）のうち、いちばん左の左に置く（音量の右は LR のボタンと重なる）
    if (IS_NF) {
      const right = [...document.querySelectorAll('[data-uia="control-next"],[data-uia="control-episodes"],[data-uia="control-audio-subtitle"],[data-uia="control-speed"],[data-uia^="control-fullscreen"]')]
        .filter((e) => e.getBoundingClientRect().width);
      right.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      return right[0] || null;
    }
    if (IS_PV) {
      const p = document.querySelector("#dv-web-player") || document;
      for (const el of p.querySelectorAll('[class*="volume" i]')) {
        const b = el.closest("button,[role=button]") || el.querySelector("button,[role=button]"), r = b && b.getBoundingClientRect();
        if (r && r.width >= 16 && r.width <= 90 && r.height >= 16 && r.height <= 90) return b;
      }
      return null;
    }
    const found = [], stack = [document.documentElement];
    while (stack.length) {
      const el = stack.pop();
      if (el === host) continue;
      if (el.shadowRoot) for (const c of el.shadowRoot.children) stack.push(c);
      for (const c of el.children) stack.push(c);
      if (!DP_VOL_RE.test(dpName(el))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 16 || r.width > 90 || r.height < 16 || r.height > 90) continue;
      if (r.top < window.innerHeight * 0.6 || r.left < window.innerWidth * 0.4) continue;
      found.push({ el, r, btn: /button/i.test(el.tagName) || el.getAttribute("role") === "button" });
    }
    found.sort((a, b) => (b.btn - a.btn) || (a.r.left - b.r.left));
    return found[0] ? found[0].el : null;
  }
  // 見えている濃さ（0 なら見えない）。親（shadow の外側も）の薄さを掛け合わせる
  function dpShownness(el) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.top >= window.innerHeight || r.bottom <= 0) return 0;
    if (getComputedStyle(el).visibility === "hidden") return 0;
    let o = 1;
    for (let e = el; e; e = dpUp(e)) {
      const cs = getComputedStyle(e);
      if (cs.display === "none") return 0;
      o *= parseFloat(cs.opacity);
    }
    return o < 0.05 ? 0 : o;
  }
  const dpKey = () => IS_NF ? "nfEnabled" : IS_PV ? "pvEnabled" : "dpEnabled";
  function dpOnNow() { return userEnabled && settings[dpKey()] !== false; }
  function dpSetOn(on) {
    const k = dpKey();
    settings[k] = on;
    if (on) userEnabled = true;
    applyEnabled();
    if (!settings.enabled) { try { press = null; clearPhrase(); hideNow(); resumeVideo(); } catch {} }
    try { chrome.storage.sync.set(on ? { [k]: true, enabled: true } : { [k]: false }); } catch {}
    dpPaint();
  }
  function dpPaint() {
    if (!dpBtn) return;
    const on = dpOnNow();
    const [ic, tx] = dpBtn.children;
    sbIconPaint(ic, on);
    tx.textContent = on ? "ON" : "OFF";
    tx.style.color = on ? "#ffffff" : "#9e9e9e";
    dpBtn.style.boxShadow = on ? "inset 0 0 0 1.5px #8cc63f" : "none";
    const label = on ? "SubBleat：オン（押すと休む）" : "SubBleat：オフ（押すと使う）";
    if (dpBtn.title !== label) { dpBtn.title = label; dpBtn.setAttribute("aria-label", label); dpBtn.setAttribute("aria-pressed", on ? "true" : "false"); }
  }
  function dpMake() {
    ensureUI();
    dpBtn = document.createElement("button");
    dpBtn.id = "__subdict_dpbtn";
    dpBtn.style.cssText = "position:fixed;z-index:2147483645;box-sizing:border-box;width:84px;height:36px;border:0;border-radius:18px;background:rgba(0,0,0,.35);display:flex;align-items:center;gap:7px;padding:0 0 0 5px;margin:0;cursor:pointer;opacity:0;pointer-events:none;transition:opacity .12s linear,transform .1s ease;";
    dpBtn.innerHTML = '<span style="width:26px;height:26px;border-radius:7px;overflow:hidden;display:block;flex:none"></span><span style="font:700 13px/1 system-ui,sans-serif;letter-spacing:.04em"></span>';
    dpBtn.addEventListener("mouseenter", () => { dpOver = true; dpBtn.style.background = "rgba(255,255,255,.12)"; });
    dpBtn.addEventListener("mouseleave", () => { dpOver = false; dpMoveAt = Date.now(); dpBtn.style.background = "rgba(0,0,0,.35)"; dpBtn.style.transform = ""; });
    // Disney+ 側に押したことが届くと、再生／一時停止してしまうので止める
    for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick"]) dpBtn.addEventListener(t, (e) => {
      e.stopPropagation();
      if (t === "mousedown") { e.preventDefault(); dpBtn.style.transform = "scale(.94)"; }
      if (t === "mouseup") dpBtn.style.transform = "";
    });
    dpBtn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      const on = !dpOnNow();
      dpSetOn(on);
      const lr = IS_NF && on ? lrToggle() : null;
      if (IS_NF && on) setWinner("us");
      if (lr && lr.on) { lr.el.click(); lrLastOn = false; lrClickedAt = Date.now(); sdToast("ほかの拡張機能（LR）をオフにして、SubBleatをオンにしました"); }
      else sdToast(on ? "SubBleatをオンにしました" : "SubBleatをオフにしました（" + (IS_NF ? "Netflix" : IS_PV ? "Prime Video" : "Disney+") + " の字幕に戻ります）");
    });
  }
  function dpTick() {
    if (!settingsLoaded) return;
    const v = wbMainVideo();
    if (!v || v.ended) { if (dpBtn) { dpBtn.style.opacity = "0"; dpBtn.style.pointerEvents = "none"; } dpOver = false; return; }
    if ((!dpVol || !dpVol.isConnected) && Date.now() - dpVolAt > (IS_NF ? 0 : 1000)) { dpVolAt = Date.now(); dpVol = dpFindVolume(); if (dpVol) dpSeen = true; }
    if (!dpBtn) dpMake();
    if (!shadow) return;
    if (dpBtn.parentNode !== shadow) shadow.appendChild(dpBtn);
    attachHost();
    dpPaint();
    let o = 0;
    if (dpVol && dpVol.isConnected) {
      o = dpShownness(dpVol);
      if (o) {
        const r = dpVol.getBoundingClientRect();
        dpBtn.style.left = Math.round(r.left - 84 - 16) + "px";
        dpBtn.style.top = Math.round(r.top + r.height / 2 - 18) + "px";
        dpBtn.style.right = dpBtn.style.bottom = "auto";
      }
    } else if (!dpSeen && (v.paused ? v.currentTime > 0 : Date.now() - dpMoveAt < IDLE_MS)) {
      o = 1;
      dpBtn.style.left = dpBtn.style.top = "auto";
      dpBtn.style.right = "230px"; dpBtn.style.bottom = "28px";
      if (IS_PV) { dpBtn.style.right = "auto"; dpBtn.style.left = "24px"; dpBtn.style.bottom = "110px"; } // Prime Video は左下（右上や下の操作ボタンに重ねない）
    }
    if (dpOver) o = 1; // ボタンの上にいるあいだは消さない（Disney+ の操作バーが先に消えても押せるように）
    dpBtn.style.opacity = String(o);
    dpBtn.style.pointerEvents = o ? "auto" : "none";
  }
  if (IS_DP || IS_NF || IS_PV) {
    document.addEventListener("mousemove", (e) => { if (e.movementX || e.movementY) dpMoveAt = Date.now(); }, true);
    setInterval(() => { try { dpTick(); } catch {} }, 100);
  }
  if (IS_NF) {
    setInterval(() => { try { ytWatchLr(); } catch {} }, 500);
    // v3.35.0: Netflix の字幕は太い等幅の字なので、Disney+ / YouTube と同じふつうの太さの字にする（オフのあいだは Netflix のまま）
    let nfStyle = null;
    setInterval(() => {
      if (settings.enabled && settingsLoaded && !nfStyle) {
        nfStyle = document.createElement("style");
        nfStyle.textContent = '.player-timedtext-text-container{left:0!important;right:0!important;text-align:center!important}'
          + '.player-timedtext span{font-family:Roboto,"Helvetica Neue",Helvetica,Arial,sans-serif!important;font-weight:400!important;letter-spacing:normal!important;-webkit-text-stroke:0!important;text-shadow:0 0 4px rgba(0,0,0,.9),0 1px 2px rgba(0,0,0,.9)!important}';
        (document.head || document.documentElement).appendChild(nfStyle);
      } else if (!settings.enabled && nfStyle) { nfStyle.remove(); nfStyle = null; }
    }, 200);
  }
  if (IS_PV) {
    // v3.37.1: Prime Video の字幕は太い字なので、ほかのサービスと同じふつうの太さの字にする（オフのあいだは Prime Video のまま）
    let pvStyle = null;
    setInterval(() => {
      if (settings.enabled && settingsLoaded && !pvStyle) {
        pvStyle = document.createElement("style");
        pvStyle.textContent = '.atvwebplayersdk-captions-text,.atvwebplayersdk-captions-text *{font-family:Roboto,"Helvetica Neue",Helvetica,Arial,sans-serif!important;font-weight:400!important;letter-spacing:normal!important;-webkit-text-stroke:0!important;text-shadow:0 0 4px rgba(0,0,0,.9),0 1px 2px rgba(0,0,0,.9)!important}';
        (document.head || document.documentElement).appendChild(pvStyle);
      } else if (!settings.enabled && pvStyle) { pvStyle.remove(); pvStyle = null; }
    }, 200);
  }
  if (IS_YT) {
    // v3.40.1: YouTube の字幕は再生バーが出ると上がるので、ずっと同じ高さ（バーに重ならない高さ）にする（オフのあいだは YouTube のまま）
    let capStyle = null;
    // v3.41.0: 日本語の動画の切り替え（ページ側の hook.js）に、オン・オフを伝える
    window.addEventListener("message", (e) => { if (e.source === window && e.data && e.data.__subdict === "jafail" && settings.enabled) sdToast("英語の字幕を取れませんでした（少し待って、字幕をオフ→オンしてください）", 4000); });
    setInterval(() => {
      document.documentElement.dataset.subdictOn = settings.enabled && settingsLoaded ? "1" : "0";
      if (settings.enabled && settingsLoaded && !capStyle) {
        capStyle = document.createElement("style");
        capStyle.textContent = "#movie_player:not(.ytp-player-minimized) .caption-window.ytp-caption-window-bottom{bottom:max(60px,10%)!important;margin-bottom:0!important}";
        (document.head || document.documentElement).appendChild(capStyle);
      } else if (!settings.enabled && capStyle) { capStyle.remove(); capStyle = null; }
    }, 200);
    // v3.40.1: 単語の上の枠や説明は YouTube のプレイヤーの外にあるので、乗るたびに「マウスが外に出た」と扱われて
    // 再生バーが出たり消えたりしていた。SubBleat の部品へ移っただけのときは、YouTube に知らせない
    for (const t of ["mouseout", "mouseleave", "pointerout", "pointerleave"]) window.addEventListener(t, (e) => {
      if (!settings.enabled || !host || e.relatedTarget !== host) return;
      const el = e.target;
      if (!el || !el.closest || !el.closest("#movie_player") || el.closest(".ytp-chrome-bottom")) return;
      e.stopPropagation();
    }, true);
  }
  // 日本語字幕などを出してよい下の端（YouTube は動画の枠の中）
  function bottomLimit() {
    if (!IS_YT) return window.innerHeight;
    const p = ytPlayer();
    const r = p && p.getBoundingClientRect();
    return r && r.height ? Math.min(window.innerHeight, r.bottom) : window.innerHeight;
  }

  let settings = { pauseOnHover: true, requireShift: false, enabled: true, hideCursor: true, hideDupSubs: true, showJaSub: true, jaMachine: false, jaBoth: false, wordSync: "color", syncModel: true, syncML: "normal", subPos: 0, subEn: 100, subJa: 100, ytEnabled: true, ytWinner: "us", dpEnabled: true, pvEnabled: true, nfEnabled: true, nfWinner: "us" };
  // v3.29.0: YouTube の再生バーのボタンで YouTube だけ休ませる（ytEnabled）。settings.enabled は「ポップアップでオン」かつ「YouTube ならボタンもオン」
  let userEnabled = true, settingsLoaded = false;
  // v3.42.1: YouTube ショート（/shorts/）では何もしない
  const onShorts = () => IS_YT && location.pathname.startsWith("/shorts");
  const applyEnabled = () => { settings.enabled = userEnabled && !onShorts() && !(IS_YT && settings.ytEnabled === false) && !(IS_DP && settings.dpEnabled === false) && !(IS_NF && settings.nfEnabled === false) && !(IS_PV && settings.pvEnabled === false); };
  try {
    chrome.storage.sync.get(settings, (s) => { settings = { ...settings, ...s }; userEnabled = settings.enabled !== false; applyEnabled(); settingsLoaded = true; });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== "sync") return;
      for (const k in ch) settings[k] = ch[k].newValue;
      if ("enabled" in ch) userEnabled = ch.enabled.newValue !== false;
      applyEnabled();
      if (!settings.enabled) { press = null; clearPhrase(); hideNow(); resumeVideo(); }
    });
  } catch {}

  // YouTube はページを読み直さずに移動するので、ショートに出入りしたかを見ておく
  if (IS_YT) {
    let wasShorts = onShorts();
    const check = () => {
      if (onShorts() === wasShorts) return;
      wasShorts = onShorts(); applyEnabled();
      if (wasShorts) { press = null; clearPhrase(); hideNow(); resumeVideo(); wbHide(); if (aiOpen) aiHide(); wbCheck(); }
    };
    setInterval(check, 200);
    document.addEventListener("yt-navigate-finish", check);
  }

  let host, shadow, box, mark;
  const log = (m) => { try { window.__subdictLog && window.__subdictLog(m); } catch {} };
  let current = null; // 表示中の単語 { word, rect }
  let lastX = -1, lastY = -1, shiftDown = false, rafPending = false;

  // ---------- UI ----------
  function ensureUI() {
    if (host) return;
    host = document.createElement("div");
    host.id = "__subdict_host";
    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .mark { position: fixed; pointer-events: auto; cursor: pointer; background: rgba(140,198,63,.30);
          box-shadow: 0 0 0 2px rgba(140,198,63,.9); border-radius: 3px; z-index: 2147483646; display: none; }
        .saved { position: fixed; pointer-events: none; color: #b9e86a; white-space: pre; margin: 0; padding: 0;
          transform-origin: 0 0; z-index: 2147483644; display: none; }
        .save { margin-top: 6px; font-size: 12px; color: #9aa4b5; }
        .save.on { color: #b9e86a; font-weight: 600; }
        .savebtn { margin-left: auto; cursor: pointer; background: #2d3340; color: #ddd; border: 0; border-radius: 6px; padding: 2px 8px; font-size: 13px; }
        .savebtn.on { box-shadow: inset 0 0 0 1px #8cc63f; }
        .savebtn:hover { filter: brightness(1.2); }
        .micnote { position: fixed; left: 16px; bottom: 16px; z-index: 2147483644; display: none; pointer-events: auto; box-sizing: border-box; width: max-content; max-width: calc(100vw - 32px);
          background: rgba(17,17,17,.92); color: #fff; font: 13px/1.5 -apple-system, "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif; padding: 9px 10px; border: 2px solid #8cc63f; border-radius: 12px; box-shadow: 0 6px 18px rgba(0,0,0,.45); }
        .micnote .microw { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
        .micnote .micico { width: 30px; height: 30px; border-radius: 8px; overflow: hidden; display: block; flex: none; }
        .micnote .micico svg { width: 30px !important; height: 30px !important; }
        .micnote kbd { display: inline-block; min-width: 12px; text-align: center; padding: 1px 6px; margin-right: 3px; background: #2a2a2a; border: 1px solid #555; border-bottom-width: 3px; border-radius: 6px; color: #fff; font: 700 13px/1.5 -apple-system, "Hiragino Sans", sans-serif; }
        .micnote .micx { all: unset; cursor: pointer; color: #aaa; font-size: 14px; padding: 0 4px; }
        .micnote .micx:hover { color: #fff; }
        .micnote .micerr { display: block; color: #ff9b8a; margin-top: 4px; }
        .micnote .micerr:empty { display: none; }
        .jasub { position: fixed; z-index: 2147483643; display: none; pointer-events: none; text-align: center;
          transform: translateX(-50%); max-width: 90vw; line-height: 1.45; }
        .jasub .m { color: #c9d3e3; font-size: .8em; margin-top: 2px; display: inline-block; }
        .jasub span { color: #fff; background: rgba(0,0,0,.55); padding: 2px 10px; white-space: pre-line;
          -webkit-box-decoration-break: clone; box-decoration-break: clone; font-weight: 400;
          font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", Meiryo, sans-serif; }
        .box { position: fixed; z-index: 2147483647; display: none; width: 380px; max-height: 55vh;
          overflow-y: auto; background: #1c1f26; color: #eee; border: 1px solid #3a3f4b;
          border-radius: 10px; box-shadow: 0 8px 28px rgba(0,0,0,.55); padding: 12px 14px;
          font: 14px/1.55 -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif; }
        .head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
        .w { font-size: 20px; font-weight: 700; color: #fff; }
        .ph { color: #9aa4b5; }
        .spk { margin-left: auto; cursor: pointer; background: #2d3340; color: #ddd; border: 0;
          border-radius: 6px; padding: 2px 8px; font-size: 13px; }
        .spk:hover { background: #3b4352; }
        .ja { font-size: 16px; color: #b9e86a; margin: 4px 0 6px; font-weight: 600; }
        .jpos { margin: 2px 0; color: #ddd; }
        .tag { display: inline-block; font-size: 11px; color: #a9d86a; border: 1px solid #4a5163;
          border-radius: 4px; padding: 0 5px; margin-right: 6px; }
        hr { border: 0; border-top: 1px solid #333a46; margin: 8px 0; }
        .pos { margin-top: 6px; }
        ol { margin: 2px 0 0; padding-left: 20px; }
        li { margin: 2px 0; }
        .ex { color: #9aa4b5; font-style: italic; }
        .muted { color: #8a93a3; }
        .lemma { color: #8a93a3; font-size: 12px; }
        .label { color: #a9d86a; font-size: 12px; font-weight: 600; margin-bottom: 4px; }
        .en-s { color: #fff; margin-bottom: 4px; }
        .ja-s { color: #ddd; }
        .hl { background: rgba(140,198,63,.34); color: #cdf58a; border-radius: 3px; padding: 0 2px; }
        .term.on { background: rgba(140,198,63,.34); color: #cdf58a; border-radius: 3px; padding: 0 2px; }
        .pick { margin-top: 6px; color: #fff; }
        .pick:empty { display: none; }
        .pick b { color: #b9e86a; }
        /* v3.17.0 なぞって選んだフレーズの帯 */
        .pband { position: fixed; z-index: 2147483645; pointer-events: none; border-radius: 8px; background: rgba(140,198,63,.26);
          box-shadow: 0 0 0 2px rgba(140,198,63,.9), 0 0 18px rgba(140,198,63,.35);
          transition: left .22s cubic-bezier(.34,1.56,.64,1), width .22s cubic-bezier(.34,1.56,.64,1), top .22s, height .22s;
          animation: pbIn .25s cubic-bezier(.22,1,.36,1) both; }
        @keyframes pbIn { from { opacity: 0; transform: scaleY(.6); } }
        .pband.out { animation: pbOut .22s ease-in forwards; }
        @keyframes pbOut { to { opacity: 0; transform: scale(.96); } }
        .ptag { font-size: 11px; font-weight: 700; color: #0f3d24; background: #8cc63f; border-radius: 4px; padding: 0 6px; line-height: 18px; align-self: center; }
        .parts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
        .parts span { font-size: 12px; background: #262a33; border: 1px solid #3a3f4b; border-radius: 6px; padding: 1px 7px; color: #dfe2e7; }
        .parts span b { color: #b9e86a; font-weight: 600; margin-left: 4px; }
        @media (prefers-reduced-motion: reduce) { .pband { animation: none; transition: none; } }
      </style>
      <div class="savedlayer"></div>
      <div class="pbands"></div>
      <div class="mark"></div>
      <div class="jasub"><span></span><br><span class="m"></span></div>
      <div class="micnote"><div class="microw"><span class="micico"></span><span class="mictip"></span><button class="micx" title="閉じる">✕</button></div><span class="micerr"></span></div>
      <div class="box"></div>`;
    mark = shadow.querySelector(".mark");
    box = shadow.querySelector(".box");
    // 単語の上に置いた透明な「クリック受け」。ここで受けたクリックは Disney+ や
    // 他の拡張機能（字幕のドラッグなど）には届かない（ページ全体のクリックには一切触れない）
    for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick"]) {
      mark.addEventListener(t, (e) => {
        e.stopPropagation();
        if (t === "mousedown") e.preventDefault();
      });
    }
    attachHost();
  }

  // 全画面時は全画面要素の中に置かないと表示されない
  function attachHost() {
    if (!host) return;
    let fs = document.fullscreenElement;
    while (fs && fs.shadowRoot && fs.shadowRoot.fullscreenElement) fs = fs.shadowRoot.fullscreenElement;
    let target = document.body || document.documentElement;
    if (fs && fs.tagName !== "VIDEO") target = fs.shadowRoot || fs;
    if (host.parentNode !== target) target.appendChild(host);
  }
  document.addEventListener("fullscreenchange", () => setTimeout(attachHost, 50));

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function position(rect) {
    const W = window.innerWidth, H = window.innerHeight;
    const bw = box.offsetWidth, bh = box.offsetHeight;
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - bw / 2), W - bw - 8);
    let top = rect.top - bh - 8; // 字幕は画面下なので基本は上に出す
    if (top < 8) top = Math.min(rect.bottom + 8, H - bh - 8);
    box.style.left = left + "px";
    box.style.top = Math.max(8, top) + "px";
  }

  function showMark(rect) {
    Object.assign(mark.style, {
      display: "block",
      left: rect.left - 2 + "px", top: rect.top - 1 + "px",
      width: rect.width + 4 + "px", height: rect.height + 2 + "px"
    });
  }

  function render(data, hit) {
    const word = hit.word;
    if (!data || data.error || (!data.ja && !data.en)) {
      const errs = [].concat(data && data.error ? [data.error] : [], (data && data.errors) || []);
      box.innerHTML = `<div class="w">${esc(word)}</div><div class="muted">取得できませんでした</div>` +
        (errs.length ? `<div class="lemma">詳細: ${esc(errs.join(" / "))}</div>` : "");
      return;
    }
    const { ja, en } = data;
    const ctx = contextOf(hit);
    const cands = candidates(ja);
    // 日本語字幕の中に出てくる訳語があれば先に分かる
    const jsubHit = ctx.jaSub ? cands.find((c) => ctx.jaSub.includes(c)) : null;

    let h = `<div class="head"><span class="w">${esc(word)}</span>`;
    if (en && en.phonetic) h += `<span class="ph">${esc(en.phonetic)}</span>`;
    const isSaved = isSavedWord(word, en && en.headword);
    h += `<button class="savebtn${isSaved ? " on" : ""}" title="単語帳に保存">${starSvg(isSaved)}</button>`;
    h += `<button class="spk" style="margin-left:0" title="発音">${SPK_SVG}</button></div>`;
    h += `<div class="save${isSaved ? " on" : ""}">${isSaved ? "単語帳に保存済み（単語をクリックで削除）" : "単語をクリックすると単語帳に保存します"}</div>`;
    if (en && en.headword && en.headword.toLowerCase() !== word.toLowerCase())
      h += `<div class="lemma">原形: ${esc(en.headword)}</div>`;
    if (ja) {
      if (ja.main) h += `<div class="ja">${esc(ja.main)}</div>`;
      for (const p of ja.byPos || [])
        h += `<div class="jpos"><span class="tag">${esc(p.pos)}</span>${p.terms.map((t) => `<span class="term" data-t="${esc(t)}">${esc(t)}</span>`).join("、")}</div>`;
    }
    if (ctx.sentence) {
      h += `<hr><div class="label">この字幕では</div>`;
      h += `<div class="en-s">${esc(ctx.sentence.slice(0, ctx.offset))}<span class="hl">${esc(ctx.sentence.slice(ctx.offset, ctx.offset + word.length))}</span>${esc(ctx.sentence.slice(ctx.offset + word.length))}</div>`;
      h += `<div class="ja-s"><span class="muted">文の訳を調べています…</span></div>`;
      h += `<div class="pick"></div>`;
    }
    box.innerHTML = h;
    const spk = box.querySelector(".spk");
    if (spk) spk.onclick = (e) => { e.stopPropagation(); speak(en?.headword || word); };
    const sb = box.querySelector(".savebtn");
    if (sb) sb.onclick = (e) => { e.stopPropagation(); toggleSave(hit); };
    if (jsubHit) markPick(jsubHit, "日本語字幕");
    if (ctx.sentence) fillSentence(hit, ctx, cands, jsubHit);
  }

  // 訳語の候補（長いものから順に照合する）
  function candidates(ja) {
    const set = new Set();
    if (ja) {
      if (ja.main) set.add(ja.main.trim());
      for (const p of ja.byPos || []) for (const t of p.terms) set.add(t.trim());
    }
    // 「走っている」→「走っ」のように語尾を少し削った形でも照合できるように
    for (const t of [...set]) {
      const stem = t.replace(/(する|した|して|される|された|っている|ている|ていた|った|い|う|る|た|な|な人|の)$/, "");
      if (stem.length >= 2 && stem !== t) set.add(stem);
    }
    // 1文字の訳語（「人」など）は他の言葉の一部に誤って当たりやすいので照合に使わない
    return [...set].filter((t) => t && t.length >= 2).sort((a, b) => b.length - a.length);
  }

  function markPick(term, where) {
    box.querySelectorAll(`.term`).forEach((el) => {
      const t = el.dataset.t;
      if (t === term || t.startsWith(term) || term.startsWith(t)) el.classList.add("on");
    });
    const pick = box.querySelector(".pick");
    if (pick && !pick.dataset.done) {
      pick.dataset.done = "1";
      pick.innerHTML = `→ この文では <b>「${esc(term)}」</b> の意味で使われています<span class="muted">（${esc(where)}より）</span>`;
    }
  }

  async function fillSentence(hit, ctx, cands, jsubHit) {
    let ja = "";
    try {
      ja = await getSentence(ctx.sentence);
    } catch (e) {
      ja = "";
    }
    if (current !== hit) return;
    const el = box.querySelector(".ja-s");
    if (!el) return;
    if (!ja) { el.innerHTML = `<span class="muted">文の訳を取得できませんでした</span>`; return; }
    const m = cands.find((c) => ja.includes(c));
    if (m) {
      const i = ja.indexOf(m);
      el.innerHTML = `訳: ${esc(ja.slice(0, i))}<span class="hl">${esc(m)}</span>${esc(ja.slice(i + m.length))}`;
      if (!jsubHit) markPick(m, "文の訳");
    } else {
      el.innerHTML = `訳: ${esc(ja)}`;
    }
    position(hit.rect);
  }

  // 単語が含まれる字幕の文と、近くにある日本語字幕を取り出す
  const JA_RE = /[぀-ヿ㐀-鿿]/;
  function contextOf(hit) {
    const node = hit.node;
    let el = node.parentElement;
    if (!el) return {};
    // Prime Video は字幕の文字の部品だけをつなげる（外側をたどると作品名などが混ざる。行の区切りは <br> なので空白を足す）
    if (IS_PV) {
      let all = "", offset = 0;
      for (const root of scanRoots()) {
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (w.nextNode()) {
          const t = w.currentNode.nodeValue.replace(/\s+/g, " ").trim();
          if (w.currentNode === node) offset = (all ? all.length + 1 : 0) + w.currentNode.nodeValue.slice(0, hit.start).replace(/\s+/g, " ").replace(/^ /, "").length;
          if (t) all += (all ? " " : "") + t;
        }
      }
      return { sentence: all, offset, jaSub: japaneseNear(hit.rect) };
    }
    while (el.parentElement && el.parentElement !== document.body) {
      const t = el.parentElement.textContent || "";
      if (t.length > 300 || JA_RE.test(t)) break;
      el = el.parentElement;
    }
    let offset = 0;
    try {
      const r = document.createRange();
      r.setStart(el, 0);
      r.setEnd(node, hit.start);
      offset = r.toString().length;
    } catch {}
    const raw = el.textContent || "";
    // 改行・連続スペースを1つにまとめる（オフセットもずらす）
    const before = raw.slice(0, offset).replace(/\s+/g, " ").replace(/^ /, "");
    const sentence = raw.replace(/\s+/g, " ").trim();
    return { sentence, offset: before.length, jaSub: japaneseNear(hit.rect) };
  }

  // 英語字幕の近く（上下150px以内）に表示されている日本語の文字を集める
  function japaneseNear(rect) {
    const out = [];
    const cy = rect.top + rect.height / 2;
    const range = document.createRange();
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.nodeValue;
        if (!t || !JA_RE.test(t) || !node.parentElement) return;
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (!r.width || Math.abs(r.top + r.height / 2 - cy) > 150) return;
        if (!isVisibleText(node.parentElement, r)) return;
        out.push(t);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
      if (node === host) return;
      const tag = node.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "VIDEO" || tag === "svg") return;
      if (node.shadowRoot) visit(node.shadowRoot);
      for (let c = node.firstChild; c; c = c.nextSibling) visit(c);
    };
    for (const r of scanRoots()) visit(r);
    return out.join(" ");
  }

  const sentenceMemo = new Map();
  function getSentence(text) {
    if (!sentenceMemo.has(text)) {
      const p = (async () => {
        try {
          const d = await withTimeout(chrome.runtime.sendMessage({ type: "translate", text }), 6000);
          if (d && d.ja) return d.ja;
        } catch {}
        return await subdictTranslate(text); // 直接取得
      })();
      p.catch(() => sentenceMemo.delete(text));
      sentenceMemo.set(text, p);
      if (sentenceMemo.size > 200) sentenceMemo.delete(sentenceMemo.keys().next().value);
    }
    return sentenceMemo.get(text);
  }

  function speak(text) {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-US";
      speechSynthesis.speak(u);
    } catch {}
  }


  // ---------- 動画の一時停止 ----------
  let pausedByUs = []; // こちらで止めた動画
  let lastUserAction = 0; // ユーザーが自分で操作した時刻

  function findVideos(root = document, out = []) {
    root.querySelectorAll("video").forEach((v) => out.push(v));
    root.querySelectorAll("*").forEach((el) => el.shadowRoot && findVideos(el.shadowRoot, out));
    // v3.40.2: YouTube は本編のプレイヤーの動画だけ（一覧のプレビューは止めない・ボタンも出さない）
    if (IS_YT && root === document) return out.filter((v) => v.closest(YT_PLAYERS));
    // Prime Video は、プレーヤーの中の動画だけを使う（商品ページの宣伝の動画などは使わない）
    if (IS_PV && root === document) return out.filter((v) => v.closest('#dv-web-player, .webPlayerSDKContainer, [class*="atvwebplayersdk"]') || (/primevideo\.com$/.test(location.hostname) && v.clientWidth > 400));
    return out;
  }

  function pauseVideo() {
    if (!settings.pauseOnHover) return;
    // Disney+ はページ内に動画要素が複数あることがあるので、再生中のものを全部止める
    for (const v of findVideos()) {
      if (!v.paused) {
        log("hover-pause");
        v.pause();
        if (!pausedByUs.includes(v)) pausedByUs.push(v);
      }
    }
  }

  // nav.js（同じ拡張機能のスクリプト）から「字幕ホバーで止めたのか」を確認できるようにする
  window.__subdictHoverPaused = (v) => pausedByUs.includes(v);

  function resumeVideo() {
    const list = pausedByUs;
    pausedByUs = [];
    for (const v of list) if (v.isConnected && v.paused) {
      log("hover-resume");
      v.play().catch((e) => log("hover-resume failed: " + (e && e.name)));
    }
  }

  // 字幕の上にいる間に動画が勝手に再生され始めたら止め直す（自分で再生した場合は除く）
  document.addEventListener("play", (e) => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || !pausedByUs.includes(v)) return;
    if (Date.now() - lastUserAction < 800) {
      pausedByUs = pausedByUs.filter((x) => x !== v); // ユーザーが再生した
      return;
    }
    setTimeout(() => { if (pausedByUs.includes(v) && !v.paused) v.pause(); }, 0);
  }, true);
  ["keydown", "mousedown", "touchstart"].forEach((t) =>
    document.addEventListener(t, (e) => {
      if (host && e.composedPath && e.composedPath().includes(host)) return; // ポップアップ内の操作は除く
      if (t === "keydown" && e.key === "Shift") return;
      lastUserAction = Date.now();
    }, true)
  );

  // ---------- カーソル下の字幕・単語を探す ----------
  // 字幕要素は pointer-events:none のことが多く caretRangeFromPoint が効かないので、
  // テキストノードを走査して文字の矩形とカーソル位置を比較する
  const inRect = (r, x, y, pad) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;

  // 透明・非表示・枠の外に隠された文字かどうか
  // （デュアル字幕拡張機能は元の字幕を見えなくして残していることがある）
  function isVisibleText(parent, lineRect) {
    const pcs = getComputedStyle(parent);
    if (pcs.visibility !== "visible") return false;
    // YouTube はプレーヤーの字幕の中だけを調べているので、簡単な確認だけにする
    // （プレーヤーの角丸などの指定で、見えている字幕まで「隠れている」と判定してしまうため）
    if (IS_YT) return !!(lineRect && lineRect.width && lineRect.height) && parseFloat(pcs.opacity) > 0.05;
    const alpha = (c) => {
      const m = c && c.match(/rgba?\(([^)]+)\)/);
      if (!m) return c === "transparent" ? 0 : 1;
      const p = m[1].split(/[ ,\/]+/).filter(Boolean);
      return p.length >= 4 ? parseFloat(p[3]) : 1;
    };
    const fill = pcs.webkitTextFillColor || pcs.color;
    if (alpha(fill) === 0 && alpha(pcs.color) === 0) return false;
    if (parseFloat(pcs.fontSize) < 4) return false;
    let opacity = 1;
    let el = parent;
    while (el) {
      const cs = el === parent ? pcs : getComputedStyle(el);
      if (cs.display === "none") return false;
      opacity *= parseFloat(cs.opacity);
      if (opacity < 0.05) return false;
      if (cs.clip && cs.clip !== "auto") return false;
      if (cs.clipPath && cs.clipPath !== "none" && /inset\(\s*50%|circle\(\s*0/.test(cs.clipPath)) return false;
      if (el !== parent && (cs.overflowX !== "visible" || cs.overflowY !== "visible")) {
        const r = el.getBoundingClientRect();
        const cx = lineRect.left + lineRect.width / 2, cy = lineRect.top + lineRect.height / 2;
        if (!inRect(r, cx, cy, 0)) return false; // はみ出して隠れている
      }
      el = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
    }
    return true;
  }

  // v3.23.2: 字幕の文字だけに反応する（設定画面・メニュー・作品名などの英語には反応しない）
  const UI_ANCESTOR = "button,a,label,input,textarea,select,[role=button],[role=link],[role=menu],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=radio],[role=radiogroup],[role=option],[role=listbox],[role=checkbox],[role=switch],[role=tab],[role=tablist],[role=dialog],[role=slider]";
  function isSubtitleNode(node, text, lineRect) {
    if (IS_YT || IS_NF || IS_PV) return true; // YouTube・Netflix・Prime Video はもともと字幕の枠の中だけを調べている
    const parent = node.parentElement;
    if (parent && parent.closest(UI_ANCESTOR)) return false;
    let r = null;
    try { r = window.__subdictIsCueText ? window.__subdictIsCueText(text) : null; } catch {}
    if (r !== null) return r; // 字幕データと照らし合わせられたら、それで決める
    // 字幕データがまだないとき：覚えている字幕の入れ物の中か、画面の下の方の文字だけ
    if (subRegion && subRegion.isConnected) return subRegion.contains(node);
    return lineRect.top + lineRect.height / 2 >= window.innerHeight * 0.35;
  }

  function scanAt(x, y) {
    let hit = null, overText = false, lineText = "";
    const range = document.createRange();
    const visit = (node) => {
      if (hit) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.nodeValue;
        if (!text || !TEXT_CHARS.test(text)) return;
        const parent = node.parentElement;
        if (!parent || !inRect(parent.getBoundingClientRect(), x, y, 6)) return;
        range.selectNodeContents(node);
        let onLine = null;
        for (const r of range.getClientRects()) if (inRect(r, x, y, 4)) { onLine = r; break; }
        if (!onLine) return;
        if (!isVisibleText(parent, onLine)) return; // 見えない字幕は無視
        if (!isSubtitleNode(node, text, onLine)) return; // 字幕以外の英語（設定画面など）は無視
        overText = true;
        if (/[A-Za-z]/.test(text)) lineText = text;
        WORD_RE.lastIndex = 0;
        let m;
        while ((m = WORD_RE.exec(text))) {
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          for (const r of range.getClientRects()) {
            if (inRect(r, x, y, 1)) {
              hit = { word: m[0].replace(/[’]/g, "'"), rect: r, node, start: m.index, end: m.index + m[0].length };
              return;
            }
          }
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
      if (node === host) return;
      const tag = node.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "VIDEO" || tag === "svg") return;
      if (node.shadowRoot) visit(node.shadowRoot);
      for (let c = node.firstChild; c; c = c.nextSibling) visit(c);
    };
    for (const r of scanRoots()) visit(r);
    return { hit, overText, lineText };
  }

  // ---------- 意味の取得（先読み・キャッシュ付き） ----------
  const memo = new Map(); // word -> Promise
  const done = new Map(); // word -> 取得済みデータ
  const ok = (d) => d && !d.error && (d.ja || d.en);
  const withTimeout = (p, ms) =>
    Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

  async function fetchData(word) {
    const errors = [];
    for (let i = 0; i < 2; i++) {
      try {
        const d = await withTimeout(chrome.runtime.sendMessage({ type: "lookup", word }), 6000);
        if (ok(d)) return d;
        errors.push("BG: " + (d ? d.error || (d.errors || []).join(", ") || "結果なし" : "応答なし"));
      } catch (e) {
        errors.push("BG: " + (e && e.message ? e.message : e));
      }
    }
    try {
      const d = await subdictLookup(word);
      if (ok(d)) return d;
      errors.push("直接: " + ((d.errors || []).join(", ") || "結果なし"));
    } catch (e) {
      errors.push("直接: " + e);
    }
    return { errors };
  }

  function getData(word) {
    const key = word.toLowerCase();
    if (!memo.has(key)) {
      const p = fetchData(word).then((d) => {
        if (ok(d)) done.set(key, d); else memo.delete(key);
        return d;
      });
      memo.set(key, p);
      if (memo.size > 800) { const k = memo.keys().next().value; memo.delete(k); done.delete(k); }
    }
    return memo.get(key);
  }

  // 字幕に乗った時点で、その行の単語をまとめて先に調べておく（次の単語がすぐ出るように）
  let lastPrefetched = "";
  function prefetchLine(text) {
    if (!text || text === lastPrefetched) return;
    lastPrefetched = text;
    const words = [...new Set((text.match(WORD_RE) || []).map((w) => w.replace(/[’]/g, "'")))];
    words.slice(0, 20).forEach((w) => getData(w));
  }

  // ---------- 表示 ----------
  async function show(hit) {
    ensureUI();
    attachHost();
    current = hit;
    showMark(hit.rect);
    startFollow();
    const key = hit.word.toLowerCase();
    box.style.display = "block";
    if (done.has(key)) { // 先読み済みなら待たずに表示
      render(done.get(key), hit);
      position(hit.rect);
      return;
    }
    box.innerHTML = `<div class="w">${esc(hit.word)}</div><div class="muted">調べています…</div>`;
    position(hit.rect);
    const data = await getData(hit.word);
    if (current !== hit) return; // もう別の単語に移った
    render(data, hit);
    position(hit.rect);
  }

  // 操作バーの表示/非表示などで字幕が動いても、枠とポップアップがついていくようにする
  let followId = 0;
  function startFollow() {
    cancelAnimationFrame(followId);
    const tick = () => {
      const c = current;
      if (!c) return;
      const n = c.node;
      if (!n.isConnected || !n.nodeValue || n.nodeValue.slice(c.start, c.end).replace(/[’]/g, "'") !== c.word) {
        hideNow(); // 字幕が切り替わった
        return;
      }
      const range = document.createRange();
      range.setStart(n, c.start);
      range.setEnd(n, c.end);
      const r = range.getClientRects()[0];
      if (r && (Math.abs(r.left - c.rect.left) > 0.5 || Math.abs(r.top - c.rect.top) > 0.5 || Math.abs(r.width - c.rect.width) > 0.5)) {
        c.rect = r;
        showMark(r);
        position(r);
      }
      followId = requestAnimationFrame(tick);
    };
    followId = requestAnimationFrame(tick);
  }

  function hideNow() {
    cancelAnimationFrame(followId);
    current = null;
    if (box) box.style.display = "none";
    if (mark) mark.style.display = "none";
  }

  // ポップアップの上、または単語とポップアップの間のすき間にいるか（ポップアップへ移動中）
  function inPopupZone(x, y) {
    if (!current || !box || box.style.display === "none") return false;
    const b = box.getBoundingClientRect();
    if (inRect(b, x, y, 0)) return true;
    const w = current.rect;
    const top = Math.min(b.bottom, w.top), bottom = Math.max(b.top, w.bottom);
    return x >= Math.min(b.left, w.left) && x <= Math.max(b.right, w.right) && y >= top && y <= bottom &&
      x >= w.left - 4 && x <= w.right + 4;
  }

  // ---------- メインの判定（マウスが動くたびに1フレーム1回） ----------
  function update() {
    rafPending = false;
    if (!settings.enabled) return;
    if (press) return; // 字幕をなぞっている間は、ほかの判定をしない
    if (phrase) { // フレーズを開いている間：帯（と吹き出し）から出たらすぐ閉じる
      if (inPhraseZone(lastX, lastY, false)) return;
      clearPhrase();
    }
    if (inPopupZone(lastX, lastY)) return; // ポップアップを見ている間はそのまま

    let { hit, overText, lineText } = scanAt(lastX, lastY);
    if (overText && underYtUI(lastX, lastY)) { hit = null; overText = false; }
    // v3.39.0: カーソルが消えている間は、字幕が重なっても止めない・説明を出さない（マウスを動かして出てきたら反応する）
    const gone = overText && pointerGone();

    if (overText && !gone) {
      if (!hoverSuspended) pauseVideo();
      prefetchLine(lineText);
    }

    let target = settings.requireShift && !shiftDown ? null : hit;
    // 消える前に開いた説明はそのまま。新しい単語には反応しない
    if (gone && target && (!current || current.node !== target.node || current.start !== target.start)) target = null;
    if (target) {
      if (!current || current.node !== target.node || current.start !== target.start) {
        show(target);
      }
    } else if (current) {
      hideNow();
    }

    if (!overText && !current) resumeVideo();
  }

  // v3.39.0: マウスカーソルがいま見えていないか（この拡張機能が消した／サービス側が cursor:none にしている）
  function pointerGone() {
    if (cursorHidden) return true;
    let el = document.elementFromPoint(lastX, lastY);
    while (el && el.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(lastX, lastY); if (!inner || inner === el) break; el = inner; }
    return !!el && getComputedStyle(el).cursor === "none";
  }

  const schedule = () => {
    if (!rafPending) { rafPending = true; requestAnimationFrame(update); }
  };

  let mouseInside = false;
  let hoverSuspended = null; // 矢印キーで移動した直後は、マウスを動かすまで字幕ホバーで止めない
  document.addEventListener("mousemove", (e) => {
    if (e.clientX === lastX && e.clientY === lastY) return; // 動いていないのに届いたものは無視
    lastX = e.clientX; lastY = e.clientY;
    mouseInside = true;
    if (hoverSuspended && Math.hypot(lastX - hoverSuspended.x, lastY - hoverSuspended.y) > 6) hoverSuspended = null;
    schedule();
  }, true);

  // マウスが画面外に出たら閉じて再開
  const onLeave = () => { mouseInside = false; press = null; clearPhrase(); hideNow(); resumeVideo(); };
  document.documentElement.addEventListener("mouseleave", onLeave);
  window.addEventListener("blur", onLeave);

  // マウスを動かさなくても、字幕が変わったり移動したりしたら判定し直す
  // （カーソルの下から字幕が消えたのに止まったまま、を防ぐ）
  setInterval(() => { if (mouseInside && !document.hidden) schedule(); }, 400);

  // 単語の上で押されたか判定して保存する（nav.js がページ読み込み前に登録した window の
  // リスナーから呼ばれる。Disney+ より先に受け取るため）。単語の上なら true を返す。
  // v3.17.0 押したときは覚えておくだけ。離したときに、動かしていなければ今までどおり単語を保存、
  // なぞっていればその範囲をフレーズにする（nav.js がページ読み込み前に登録した window のリスナーから呼ばれる）
  window.__subdictWordPress = (e) => {
    if (!settings.enabled || underYtUI(e.clientX, e.clientY)) return false;
    const path = e.composedPath ? e.composedPath() : [];
    if (box && path.includes(box)) return false; // ポップアップ内のボタンなど
    const x = e.clientX, y = e.clientY;
    if (phrase && inPhraseZone(x, y, true)) { // フレーズの帯の上（単語のすき間も含む）
      press = { x, y, inPhrase: true, list: phrase.list, i: -1, moved: false };
      return true;
    }
    const hit = current && inRect(current.rect, x, y, 2) ? current : scanAt(x, y).hit;
    if (!hit) return false;
    log("press on word: " + hit.word + (path.includes(mark) ? " (mark)" : " (covered)"));
    if (phrase) clearPhrase();
    const list = subtitleWords(hit);
    const i = list.findIndex((w) => w.node === hit.node && w.start === hit.start);
    press = { x, y, hit, list, i, moved: false };
    return true;
  };

  // ---------- v3.17.0 字幕をなぞってフレーズにする ----------
  let press = null;  // 押している間 { x, y, hit, list, i, a, b, moved, inPhrase }
  let phrase = null; // 開いているフレーズ { list, a, b, words, key, display, ctx, rect }
  const normW = (t) => t.replace(/[’]/g, "'");
  const wordRect = (w) => {
    try { const r = document.createRange(); r.setStart(w.node, w.start); r.setEnd(w.node, w.end); return r.getClientRects()[0] || null; } catch { return null; }
  };
  const hitOf = (w) => ({ word: w.text, rect: wordRect(w) || w.rect, node: w.node, start: w.start, end: w.end });
  // その単語がある字幕（2行ならその両方）の単語を、読む順に並べる
  function subtitleWords(hit) {
    let el = hit.node.parentElement;
    if (!el) return [];
    while (el.parentElement && el.parentElement !== document.body) {
      const t = el.parentElement.textContent || "";
      if (t.length > 300 || JA_RE.test(t)) break;
      el = el.parentElement;
    }
    const out = [];
    const range = document.createRange();
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const text = n.nodeValue;
      if (!text || !/[A-Za-z]/.test(text) || !n.parentElement) continue;
      if (host && host.contains(n)) continue;
      range.selectNodeContents(n);
      const lr = range.getBoundingClientRect();
      if (!lr.width || !isVisibleText(n.parentElement, lr)) continue;
      WORD_RE.lastIndex = 0;
      let m;
      while ((m = WORD_RE.exec(text))) {
        const w = { text: normW(m[0]), node: n, start: m.index, end: m.index + m[0].length };
        w.rect = wordRect(w);
        if (w.rect && w.rect.width) out.push(w);
      }
    }
    if (!out.some((w) => w.node === hit.node && w.start === hit.start))
      out.push({ text: normW(hit.word), node: hit.node, start: hit.start, end: hit.end, rect: hit.rect });
    return out;
  }
  // カーソルに一番近い単語（単語のすき間や行の上下にいても選べるように）
  function nearestWord(list, x, y) {
    let best = -1, bd = 1e9;
    list.forEach((w, i) => {
      const r = wordRect(w) || w.rect;
      if (!r) return;
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const d = dy * 4 + dx;
      if (d < bd) { bd = d; best = i; }
    });
    return bd < 160 ? best : -1;
  }
  // 範囲の単語を行ごとにまとめた枠（帯）
  function lineRects(list, a, b) {
    const rows = [];
    for (let i = a; i <= b; i++) {
      const r = wordRect(list[i]);
      if (!r || !r.width) continue;
      let g = rows.find((q) => Math.abs((q.t + q.b) / 2 - (r.top + r.bottom) / 2) < r.height * 0.5);
      if (!g) rows.push((g = { l: r.left, r: r.right, t: r.top, b: r.bottom }));
      g.l = Math.min(g.l, r.left); g.r = Math.max(g.r, r.right); g.t = Math.min(g.t, r.top); g.b = Math.max(g.b, r.bottom);
    }
    const out = rows.sort((p, q) => p.t - q.t).map((g) => ({ left: g.l - 5, top: g.t - 2, right: g.r + 5, bottom: g.b + 2 }));
    // v3.35.4: Netflix は行の間隔が狭く、上下の箱が重なるので、重なるところは境目で分ける
    if (IS_NF) for (let k = 0; k + 1 < out.length; k++) {
      const u = out[k], d = out[k + 1];
      if (u.bottom > d.top - 2) { const m = (u.bottom + d.top) / 2; u.bottom = m - 1; d.top = m + 1; }
    }
    return out;
  }
  function drawBands(list, a, b) {
    ensureUI(); attachHost();
    const layer = shadow.querySelector(".pbands");
    const rows = lineRects(list, a, b);
    const els = [...layer.querySelectorAll(".pband:not(.out)")];
    rows.forEach((g, k) => {
      let el = els[k];
      if (!el) { el = document.createElement("div"); el.className = "pband"; layer.appendChild(el); }
      Object.assign(el.style, { left: g.left + "px", top: g.top + "px", width: g.right - g.left + "px", height: g.bottom - g.top + "px" });
    });
    for (let k = rows.length; k < els.length; k++) els[k].remove();
    return rows;
  }
  function clearBands(fade) {
    if (!shadow) return;
    for (const el of shadow.querySelectorAll(".pband")) {
      if (!fade) { el.remove(); continue; }
      el.classList.add("out"); setTimeout(() => el.remove(), 230);
    }
  }
  const bandRects = () => (shadow ? [...shadow.querySelectorAll(".pband:not(.out)")].map((el) => el.getBoundingClientRect()).sort((p, q) => p.top - q.top) : []);
  // 帯の上か（2行のときは行のつなぎ目のあたりも含む）。bandOnly でないときは吹き出しと、そこへ移る途中も含む
  function inPhraseZone(x, y, bandOnly) {
    const rs = bandRects();
    if (rs.some((r) => inRect(r, x, y, 0))) return true;
    for (let k = 0; k + 1 < rs.length; k++) {
      const u = rs[k], d = rs[k + 1], m = (u.bottom + d.top) / 2, h = Math.min(u.height, d.height) * 0.4;
      if (y >= m - h && y <= m + h && x >= Math.min(u.left, d.left) && x <= Math.max(u.right, d.right)) return true;
    }
    if (bandOnly || !box || box.style.display === "none" || !rs.length) return false;
    const b = box.getBoundingClientRect();
    if (inRect(b, x, y, 0)) return true;
    if (x < b.left || x > b.right) return false;
    const top = rs[0], bot = rs[rs.length - 1];
    return (y >= b.bottom - 1 && y <= top.top + 1) || (y >= bot.bottom - 1 && y <= b.top + 1);
  }
  function clearPhrase() {
    if (!phrase) { if (!press) clearBands(true); return; }
    phrase = null;
    cancelAnimationFrame(phraseFollowId);
    clearBands(true);
    if (box && !current) box.style.display = "none";
  }

  window.addEventListener("pointermove", (e) => {
    const p = press;
    if (!p) return;
    if (!(e.buttons & 1)) { endPress(); return; } // 画面の外で離した
    if (!p.moved) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
      if (p.inPhrase) p.i = nearestWord(p.list, p.x, p.y);
      if (p.i < 0) { press = null; return; }
      p.moved = true;
      if (phrase) { phrase = null; cancelAnimationFrame(phraseFollowId); clearBands(false); }
      hideNow();
      if (!hoverSuspended) pauseVideo();
    }
    const j = nearestWord(p.list, e.clientX, e.clientY);
    if (j < 0) return;
    p.a = Math.min(p.i, j); p.b = Math.max(p.i, j);
    drawBands(p.list, p.a, p.b);
  }, true);
  function endPress() {
    const p = press;
    press = null;
    if (!p) return;
    window.__subdictSwallowUntil = Date.now() + 500; // 離したあとの click を Disney+ に渡さない（nav.js）
    if (!p.moved) { // クリック＝保存（今までどおり）
      if (p.inPhrase) { if (phrase) togglePhraseSave(); return; }
      if (Date.now() - lastToggleAt >= 400) {
        if (!current || current.node !== p.hit.node || current.start !== p.hit.start) show(p.hit);
        toggleSave(p.hit);
      }
      return;
    }
    if (p.a == null || p.a === p.b) { // 1語だけになった：ふつうの説明
      clearBands(false);
      const w = p.list[p.a == null ? p.i : p.a];
      if (w) show(hitOf(w));
      return;
    }
    openPhrase(p.list, p.a, p.b);
  }
  window.addEventListener("pointerup", endPress, true);
  window.addEventListener("pointercancel", () => { if (press) { press = null; clearBands(false); } }, true);

  let phraseFollowId = 0, phraseToken = 0;
  function unionRect(rows) {
    const l = Math.min(...rows.map((g) => g.left)), r = Math.max(...rows.map((g) => g.right));
    const t = Math.min(...rows.map((g) => g.top)), b = Math.max(...rows.map((g) => g.bottom));
    return { left: l, right: r, top: t, bottom: b, width: r - l, height: b - t };
  }
  function openPhrase(list, a, b) {
    const words = list.slice(a, b + 1);
    const key = words.map((w) => w.text.toLowerCase()).join(" ");
    const first = hitOf(words[0]), last = hitOf(words[words.length - 1]);
    const ctx = contextOf(first), ctx2 = contextOf(last);
    // 見出し：同じ行の中は字幕の文字そのまま（"you, no" のカンマも残す）、行が変わるところは空白1つ
    let display = words[0].text;
    for (let k = 1; k < words.length; k++) {
      const pw = words[k - 1], w = words[k];
      const gap = pw.node === w.node ? w.node.nodeValue.slice(pw.end, w.start).replace(/\s+/g, " ") : "";
      const cross = pw.node.nodeValue.slice(pw.end) + " " + w.node.nodeValue.slice(0, w.start);
      display += (pw.node === w.node ? gap : cross.replace(/\s+/g, " ")) + w.text;
    }
    display = display.replace(/ +/g, " ").replace(/([,.;:!?])(?=\S)/g, "$1 ");
    // 「この字幕では」の文の中で黄色にする部分（文はつなげ方が違うことがあるので、文から切り出す）
    let hlText = "";
    if (ctx.sentence && ctx.sentence === ctx2.sentence && ctx2.offset + last.word.length > ctx.offset)
      hlText = ctx.sentence.slice(ctx.offset, ctx2.offset + last.word.length);
    const rows = drawBands(list, a, b);
    phrase = { list, a, b, words, key, display, hlText, ctx, rect: unionRect(rows), token: ++phraseToken };
    log("phrase: " + key);
    ensureUI(); attachHost();
    box.style.display = "block";
    const d0 = done.get(key);
    if (d0) renderPhrase(d0); else {
      box.innerHTML = `<div class="head"><span class="w">${esc(display)}</span><span class="ptag">フレーズ</span></div><div class="muted">調べています…</div>`;
      getData(key).then((d) => { if (phrase && phrase.key === key) { renderPhrase(d); position(phrase.rect); } });
    }
    position(phrase.rect);
    followPhrase();
  }
  // 字幕が動いたら帯と吹き出しもついていく。字幕が切り替わったら閉じる
  function followPhrase() {
    cancelAnimationFrame(phraseFollowId);
    const tick = () => {
      const ph = phrase;
      if (!ph) return;
      if (ph.words.some((w) => !w.node.isConnected || normW(w.node.nodeValue.slice(w.start, w.end)) !== w.text)) { clearPhrase(); return; }
      const rows = lineRects(ph.list, ph.a, ph.b);
      if (rows.length) {
        const u = unionRect(rows);
        if (Math.abs(u.left - ph.rect.left) > 0.5 || Math.abs(u.top - ph.rect.top) > 0.5 || Math.abs(u.width - ph.rect.width) > 0.5) {
          ph.rect = u; drawBands(ph.list, ph.a, ph.b); position(u);
        }
      }
      phraseFollowId = requestAnimationFrame(tick);
    };
    phraseFollowId = requestAnimationFrame(tick);
  }
  function renderPhrase(data) {
    const ph = phrase;
    if (!ph) return;
    const ja = data && !data.error ? data.ja : null;
    const isSaved = !!book[ph.key];
    let h = `<div class="head"><span class="w">${esc(ph.display)}</span><span class="ptag">フレーズ</span>`;
    h += `<button class="savebtn${isSaved ? " on" : ""}" title="フレーズを単語帳に保存">${starSvg(isSaved)}</button>`;
    h += `<button class="spk" style="margin-left:0" title="発音">${SPK_SVG}</button></div>`;
    h += `<div class="save${isSaved ? " on" : ""}">${isSaved ? "フレーズとして保存済み（帯をクリックで削除）" : "帯をクリックするとフレーズとして保存します"}</div>`;
    if (ja && ja.main) h += `<div class="ja">${esc(ja.main)}</div>`;
    else h += `<div class="muted">意味を取得できませんでした</div>`;
    for (const p of (ja && ja.byPos) || [])
      h += `<div class="jpos"><span class="tag">${esc(p.pos)}</span>${p.terms.map((t) => esc(t)).join("、")}</div>`;
    const c = ph.ctx;
    if (c.sentence) {
      const hs = ph.hlText;
      h += `<hr><div class="label">この字幕では</div>`;
      h += hs
        ? `<div class="en-s">${esc(c.sentence.slice(0, c.offset))}<span class="hl">${esc(hs)}</span>${esc(c.sentence.slice(c.offset + hs.length))}</div>`
        : `<div class="en-s">${esc(c.sentence)}</div>`;
      h += `<div class="ja-s"><span class="muted">文の訳を調べています…</span></div>`;
    }
    h += `<hr><div class="label">単語ごと</div><div class="parts">${ph.words.map((w, k) => `<span data-k="${k}">${esc(w.text.toLowerCase())}<b></b></span>`).join("")}</div>`;
    box.innerHTML = h;
    const spk = box.querySelector(".spk");
    if (spk) spk.onclick = (e) => { e.stopPropagation(); speak(ph.display); };
    const sb = box.querySelector(".savebtn");
    if (sb) sb.onclick = (e) => { e.stopPropagation(); togglePhraseSave(); };
    const token = ph.token;
    if (c.sentence) getSentence(c.sentence).then((t) => {
      if (!phrase || phrase.token !== token) return;
      const el = box.querySelector(".ja-s");
      if (el) el.innerHTML = t ? `訳: ${esc(t)}` : `<span class="muted">文の訳を取得できませんでした</span>`;
      position(phrase.rect);
    }).catch(() => {});
    ph.words.forEach((w, k) => getData(w.text).then((d) => {
      if (!phrase || phrase.token !== token) return;
      const el = box.querySelector(`.parts span[data-k="${k}"] b`);
      const m = d && d.ja && d.ja.main ? d.ja.main.split(/[、,]/)[0] : "";
      if (el) el.textContent = m;
    }).catch(() => {}));
  }
  async function togglePhraseSave() {
    const ph = phrase;
    if (!ph) return;
    if (Date.now() - lastToggleAt < 400) return;
    lastToggleAt = Date.now();
    const key = ph.key;
    if (book[key]) {
      delete book[key];
      rebuildForms(); persist(); afterPhraseToggle(false);
      return;
    }
    const d0 = done.get(key);
    book[key] = {
      word: ph.display,
      base: key,
      phrase: true,
      ja: d0 && d0.ja ? d0.ja.main || "" : "",
      terms: d0 && d0.ja ? (d0.ja.byPos || []).map((p) => ({ pos: p.pos, terms: p.terms.slice(0, 5) })) : [],
      phonetic: "",
      sentence: ph.ctx.sentence || "",
      offset: ph.ctx.offset || 0,
      sentenceJa: "",
      title: pageTitle(),
      platform: platformOf(),
      savedAt: Date.now()
    };
    rebuildForms(); persist(); afterPhraseToggle(true);
    try { chrome.runtime.sendMessage({ type: "meemoryNow", keys: [key] }).catch(() => {}); } catch {}
    try {
      if (!book[key].ja) {
        const d = await getData(key);
        if (book[key] && d && d.ja) {
          book[key].ja = d.ja.main || "";
          book[key].terms = (d.ja.byPos || []).map((p) => ({ pos: p.pos, terms: p.terms.slice(0, 5) }));
          persist();
        }
      }
      if (book[key] && book[key].sentence) {
        const sj = await getSentence(book[key].sentence);
        if (book[key] && sj) { book[key].sentenceJa = sj; persist(); }
      }
    } catch {}
  }
  function afterPhraseToggle(saved) {
    refreshSaved(true);
    if (!phrase || !box || box.style.display === "none") return;
    const sb = box.querySelector(".savebtn");
    const line = box.querySelector(".save");
    if (sb) { sb.classList.toggle("on", saved); sb.innerHTML = starSvg(saved); }
    if (line) {
      line.classList.toggle("on", saved);
      line.textContent = saved ? "フレーズとして保存しました（帯をもう一度クリックで削除）" : "単語帳から削除しました";
    }
  }
  window.__subdictDiag = () => ({
    wordbook: Object.keys(book).length,
    savedOnScreen: savedHits.length,
    hovering: current ? current.word : null,
    savedWordsOnScreen: savedHits.map((h) => h.node.nodeValue.slice(h.start, h.end)),
    highlightApi: canHighlight,
    jaShown: (() => { try { return jaText.slice(0, 40); } catch { return null; } })(),
    wordSync: (() => { try { return syncDiag(); } catch (e) { return String(e); } })(),
    dupSubs: (() => { try { return dupDiag; } catch { return null; } })(),
    hostParent: host && host.parentNode ? (host.parentNode.nodeName || "?") : null,
    settings: { enabled: settings.enabled, pauseOnHover: settings.pauseOnHover, hideCursor: settings.hideCursor, showJaSub: settings.showJaSub },
    nf: IS_NF ? (() => { try { const l = lrToggle(); return { on: dpOnNow(), vol: !!(dpVol && dpVol.isConnected), lr: l ? { on: l.on, html: l.el.outerHTML.slice(0, 200) } : null }; } catch (e) { return String(e); } })() : null,
    pv: IS_PV ? (() => { try { return { on: dpOnNow(), vol: !!(dpVol && dpVol.isConnected), videos: findVideos().length, captions: scanRoots().length, player: !!document.querySelector("#dv-web-player"), texts: scanRoots().slice(0, 3).map((e) => e.textContent.slice(0, 50)) }; } catch (e) { return String(e); } })() : null,
    yt: IS_YT ? (() => { try {
      const segs = [...document.querySelectorAll(".ytp-caption-segment")];
      return { containers: scanRoots().length, segments: segs.slice(0, 4).map((e) => e.textContent.slice(0, 50)), enNodes: nativeEnglishNodes().length,
        visible: segs.slice(0, 2).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height), e.firstChild ? isVisibleText(e, r) : null]; }),
        jaHost: !!(host && host.isConnected), jaBox: shadow ? (jaBoxEl() || {}).style?.display : null,
        // v3.29.0: 再生バーのボタンと、ほかの拡張機能の部品（LR などの見つけ方を直すため）
        dp: IS_DP ? { on: dpOnNow(), vol: dpVol && dpVol.isConnected ? dpName(dpVol).slice(0, 120) : null, shown: dpBtn ? dpBtn.style.opacity : null } : null,
        btn: { on: ytOnNow(), shown: !!(ytBtn && ytBtn.isConnected), lr: (() => { const l = lrToggle(); return l ? { on: l.on, tag: l.el.tagName, cls: String(l.el.className || "").slice(0, 60) } : null; })() },
        foreign: [...(document.querySelector(".ytp-chrome-bottom") || document.createElement("i")).querySelectorAll("*")].filter((e) => { const c = typeof e.className === "string" ? e.className : ""; return !/(^|\s)ytp-/.test(c) && e.id !== "__subdict_ytbtn" && !(ytBtn && ytBtn.contains(e)) && !e.closest("svg"); }).slice(0, 20).map((e) => [e.tagName, e.id || "", String(e.className || "").slice(0, 50), (e.children.length ? "" : (e.textContent || "").trim().slice(0, 20)), e.getClientRects().length ? getComputedStyle(e).display + "/" + getComputedStyle(e).visibility + "/" + getComputedStyle(e).opacity : "hidden"]) };
    } catch (e) { return String(e); } })() : undefined
  });

  // nav.js が矢印キーで移動したときに呼ぶ
  window.__subdictAfterSeek = () => {
    hoverSuspended = { x: lastX, y: lastY };
    hideNow();
    resumeVideo();
  };

  // ---------- マウスを止めたらカーソルを隠す ----------
  // ページに「カーソルを消す」CSSを入れたり外したりするだけ（画面に何もかぶせない）
  const IDLE_MS = 2500;
  let idleTimer = null, cursorHidden = false;
  const CSS_ID = "__subdict_nocursor";
  const hasPlayer = () => findVideos().some((v) => v.clientWidth > 200 && v.readyState > 0);

  function injectCursorCss(root) {
    if (root.querySelector("#" + CSS_ID)) return;
    const st = document.createElement("style");
    st.id = CSS_ID;
    st.textContent = root === document
      ? `html.__subdict-nocursor, html.__subdict-nocursor * { cursor: none !important; }`
      : `:host-context(html.__subdict-nocursor), :host-context(html.__subdict-nocursor) * { cursor: none !important; }`;
    (root === document ? document.head || document.documentElement : root).appendChild(st);
  }
  function hideCursor() {
    if (IS_YT || IS_NF || !settings.enabled || !settings.hideCursor || !mouseInside || !hasPlayer() || wbOpen || aiOpen) return; // YouTube は自分でカーソルを消す。単語帳・AIに聞くを開いているあいだは消さない
    injectCursorCss(document);
    document.querySelectorAll("*").forEach((el) => el.shadowRoot && injectCursorCss(el.shadowRoot));
    document.documentElement.classList.add("__subdict-nocursor");
    if (mark) mark.style.cursor = "none";
    cursorHidden = true;
  }
  function showCursor() {
    if (!cursorHidden) return;
    cursorHidden = false;
    document.documentElement.classList.remove("__subdict-nocursor");
    if (mark) mark.style.cursor = "pointer";
  }
  function armIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(hideCursor, IDLE_MS);
  }
  document.addEventListener("mousemove", () => { showCursor(); armIdle(); }, true);
  document.addEventListener("wheel", () => { showCursor(); armIdle(); }, true);
  document.addEventListener("mousedown", () => { showCursor(); armIdle(); }, true);
  armIdle();

  document.addEventListener("keydown", (e) => {
    if (e.key === "Shift") { shiftDown = true; schedule(); }
    if (e.key === "Escape" && current) hideNow();
    if (e.key === "Escape" && (phrase || press)) { press = null; clearPhrase(); }
  }, true);
  document.addEventListener("keyup", (e) => {
    if (e.key === "Shift") { shiftDown = false; schedule(); }
  }, true);

  // =====================================================================
  //  単語帳：クリックで保存し、保存した単語は字幕で黄色く表示する
  // =====================================================================
  let book = {}; // key(原形の小文字) -> 保存データ
  let savedForms = new Set(); // 照合用（原形・保存したときの形）
  function rebuildForms() {
    savedForms = new Set();
    for (const [k, v] of Object.entries(book)) {
      savedForms.add(k);
      if (v.word) savedForms.add(v.word.toLowerCase());
    }
  }
  try {
    chrome.storage.local.get({ wordbook: {} }, (r) => { book = r.wordbook || {}; rebuildForms(); refreshSaved(true); });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === "local" && ch.wordbook) { book = ch.wordbook.newValue || {}; rebuildForms(); refreshSaved(true); }
    });
  } catch {}

  const formsOf = (w) => {
    const lw = w.toLowerCase().replace(/[’]/g, "'");
    try { return lemmaCandidates(lw); } catch { return [lw]; }
  };
  // 保存済みの単語か（形が変わっていても原形で一致すればOK）
  function findSavedKey(word, headword) {
    if (headword && book[headword.toLowerCase()]) return headword.toLowerCase();
    for (const f of formsOf(word)) if (savedForms.has(f)) {
      if (book[f]) return f;
      for (const [k, v] of Object.entries(book)) if (v.word && v.word.toLowerCase() === f) return k;
    }
    return null;
  }
  const isSavedWord = (word, headword) => !!findSavedKey(word, headword);

  function persist() {
    try { chrome.storage.local.set({ wordbook: book }); } catch {}
  }
  // 単語帳に記録する作品名（ページのタイトルから、サービス名などを取り除く）
  // Netflix はページの題名が作品名ではないので、操作バーに出た作品名を覚えておく
  let nfMeta = { path: "", title: "", ep: "" };
  function nfReadTitle() {
    if (nfMeta.path !== location.pathname) nfMeta = { path: location.pathname, title: "", ep: "" };
    const el = document.querySelector('[data-uia="video-title"]');
    if (el) {
      const h = el.querySelector("h4");
      nfMeta.title = (h || el).textContent.trim();
      nfMeta.ep = h ? [...el.querySelectorAll("span")].map((s) => s.textContent.trim()).filter(Boolean).join(" ") : "";
    }
    return nfMeta;
  }
  if (IS_NF) setInterval(() => { try { nfReadTitle(); } catch {} }, 1000);
  // Prime Video の作品名と話数（プレーヤーの上に出る文字を覚えておく）
  let pvMeta = { path: "", title: "", ep: "" };
  function pvReadTitle() {
    if (pvMeta.path !== location.pathname) pvMeta = { path: location.pathname, title: "", ep: "" };
    const t = document.querySelector(".atvwebplayersdk-title-text"), s = document.querySelector(".atvwebplayersdk-subtitle-text");
    if (t && t.textContent.trim()) { pvMeta.title = t.textContent.trim(); pvMeta.ep = s ? s.textContent.trim() : ""; }
    return pvMeta;
  }
  if (IS_PV) setInterval(() => { try { pvReadTitle(); } catch {} }, 1000);
  const pageTitle = () => IS_PV ? (pvReadTitle().title || (document.title || "").replace(/^Amazon\.[a-z.]+[:：]\s*/i, "").replace(/\s*[|｜]\s*Prime Video.*$/i, "").trim()) : IS_NF ? nfReadTitle().title : (document.title || "").replace(/\s*\|\s*Disney\+.*$/i, "").replace(/\s*-\s*YouTube$/i, "").replace(/^\(\d+\)\s*/, "").trim();

  let lastToggleAt = 0;
  async function toggleSave(hit) {
    log("toggleSave " + hit.word);
    if (Date.now() - lastToggleAt < 400) return; // ダブルクリックで保存→即削除にならないように
    lastToggleAt = Date.now();
    const done0 = done.get(hit.word.toLowerCase());
    const head = done0 && done0.en && done0.en.headword;
    const existing = findSavedKey(hit.word, head);
    if (existing) {
      delete book[existing];
      rebuildForms();
      persist();
      afterToggle(hit, false);
      return;
    }
    const ctx = contextOf(hit);
    const key = (head || hit.word).toLowerCase();
    book[key] = {
      word: hit.word,
      base: head || hit.word,
      ja: done0 && done0.ja ? done0.ja.main || "" : "",
      terms: done0 && done0.ja ? (done0.ja.byPos || []).map((p) => ({ pos: p.pos, terms: p.terms.slice(0, 5) })) : [],
      phonetic: done0 && done0.en ? done0.en.phonetic || "" : "",
      sentence: ctx.sentence || "",
      offset: ctx.offset || 0,
      sentenceJa: "",
      title: pageTitle(),
      platform: platformOf(),
      savedAt: Date.now()
    };
    rebuildForms();
    persist();
    afterToggle(hit, true);
    // Meemory へは、単語帳が増えたこと（background の storage.onChanged）でも送るが、念のためここからも直接頼む（同じ単語を2回送っても Meemory 側は1つ）
    try {
      chrome.runtime.sendMessage({ type: "meemoryNow", keys: [key] }).then((r) => {
        if (r && r.noAuth) { const line = box && box.querySelector(".save"); if (line && line.classList.contains("on")) line.textContent = "保存しました。Meemory と連携していないので、Meemory には送られません（拡張機能のアイコンから連携できます）"; }
      }).catch(() => {});
    } catch {}
    // 意味・文の訳がまだなら取りに行って保存し直す
    try {
      if (!book[key].ja) {
        const d = await getData(hit.word);
        if (book[key] && d && d.ja) {
          book[key].ja = d.ja.main || "";
          book[key].terms = (d.ja.byPos || []).map((p) => ({ pos: p.pos, terms: p.terms.slice(0, 5) }));
          if (d.en && d.en.phonetic) book[key].phonetic = d.en.phonetic;
          persist();
        }
      }
      if (book[key] && book[key].sentence) {
        const sj = await getSentence(book[key].sentence);
        if (book[key] && sj) { book[key].sentenceJa = sj; persist(); }
      }
    } catch {}
  }

  function afterToggle(hit, saved) {
    refreshSaved(true);
    if (current && box && box.style.display !== "none") {
      const sb = box.querySelector(".savebtn");
      const line = box.querySelector(".save");
      if (sb) { sb.classList.toggle("on", saved); sb.innerHTML = starSvg(saved); }
      if (line) {
        line.classList.toggle("on", saved);
        line.textContent = saved ? "単語帳に保存しました（もう一度クリックで削除）" : "単語帳から削除しました";
      }
    }
  }

  // ---- 保存した単語を字幕の上で黄色く塗る ----
  let savedHits = []; // { node, start, end }
  let savedEls = [];
  let savedRaf = 0;
  // 入力欄の中の文字だけは除く（Disney+ では字幕が「クリックで再生/停止するボタン」扱いの
  // 部品の中にあるので、ボタンやリンクの中の文字は除外しない）
  const NO_UI = "input,select,textarea";

  function scanSaved() {
    const out = [];
    if (!savedForms.size) return out;
    const phr = Object.keys(book).filter((k) => k.includes(" ")).map((k) => k.split(" "));
    const seq = []; // 画面の単語を読む順に（フレーズの照合用）
    const range = document.createRange();
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.nodeValue;
        if (!text || !/[A-Za-z]/.test(text) || !node.parentElement) return;
        const el = node.parentElement;
        if (el.closest && el.closest(NO_UI)) return;
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (!r.width || !r.height) return;
        if (!isVisibleText(el, r)) return;
        WORD_RE.lastIndex = 0;
        let m;
        while ((m = WORD_RE.exec(text))) {
          if (formsOf(m[0]).some((f) => savedForms.has(f)))
            out.push({ node, start: m.index, end: m.index + m[0].length });
          if (phr.length) seq.push({ node, start: m.index, end: m.index + m[0].length, lw: m[0].toLowerCase().replace(/[’]/g, "'") });
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
      if (node === host) return;
      const tag = node.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "VIDEO" || tag === "svg") return;
      if (node.shadowRoot) visit(node.shadowRoot);
      for (let c = node.firstChild; c; c = c.nextSibling) visit(c);
    };
    for (const r of scanRoots()) visit(r);
    // 保存したフレーズ（"give up on" など）に一致する並びの単語も塗る
    for (const ws of phr)
      for (let i = 0; i + ws.length <= seq.length; i++)
        if (ws.every((w, j) => seq[i + j].lw === w))
          for (let j = 0; j < ws.length; j++) { const h = seq[i + j]; if (!out.some((o) => o.node === h.node && o.start === h.start)) out.push({ node: h.node, start: h.start, end: h.end }); }
    return out;
  }

  // 保存した単語の上に、同じフォント・同じ大きさの黄色い文字を重ねて「文字を黄色に」見せる
  function styleFor(node) {
    const cs = getComputedStyle(node.parentElement);
    return {
      fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle,
      fontStretch: cs.fontStretch, letterSpacing: cs.letterSpacing, textShadow: cs.textShadow,
      webkitTextStroke: cs.webkitTextStroke, fontKerning: cs.fontKerning, fontVariant: cs.fontVariant
    };
  }
  function drawSaved() {
    savedRaf = 0;
    if (!shadow) return;
    const layer = shadow.querySelector(".savedlayer");
    const range = document.createRange();
    let n = 0;
    for (const h of savedHits) {
      if (!h.node.isConnected) continue;
      try { range.setStart(h.node, h.start); range.setEnd(h.node, h.end); } catch { continue; }
      const r = range.getClientRects()[0];
      if (!r || !r.width) continue;
      const text = h.node.nodeValue.slice(h.start, h.end);
      if (!h.style) h.style = styleFor(h.node);
      let el = savedEls[n];
      if (!el) { el = document.createElement("div"); el.className = "saved"; layer.appendChild(el); savedEls[n] = el; }
      if (el.__text !== text || el.__style !== h.style) {
        el.__text = text; el.__style = h.style;
        el.textContent = text;
        Object.assign(el.style, h.style, { transform: "none", lineHeight: "normal", height: "auto" });
        el.style.display = "block";
        el.__w = el.getBoundingClientRect().width || r.width; // 拡大縮小なしでの幅
      }
      el.style.display = "block";
      // 字幕が拡大縮小されていても合うよう、実際の幅に合わせて倍率をかける
      const k = r.width / el.__w;
      el.style.left = r.left + "px";
      el.style.top = r.top + "px";
      el.style.lineHeight = r.height / k + "px";
      el.style.height = r.height / k + "px";
      el.style.transform = Math.abs(k - 1) > 0.01 ? `scale(${k})` : "none";
      n++;
    }
    for (let i = n; i < savedEls.length; i++) savedEls[i].style.display = "none";
    // 字幕が動いても追いかけられるよう、表示中は毎フレーム位置を更新
    if (n) savedRaf = requestAnimationFrame(drawSaved);
  }

  // 保存した単語の色を変える。ブラウザの「CSS Custom Highlight」機能で字幕の文字そのものを黄色にする
  // （上に何かを重ねる方式ではないので、字幕がどの重なり順にあっても確実に見える）。
  // この機能がないブラウザだけ、従来の「黄色い文字を重ねる」方式を使う。
  const HL_NAME = "subdict-saved";
  const canHighlight = typeof CSS !== "undefined" && CSS.highlights && typeof Highlight === "function";
  const HL_CSS = `::highlight(${HL_NAME}) { color: #b9e86a; -webkit-text-fill-color: #b9e86a; }`;
  const styledRoots = new WeakSet();
  function ensureHighlightCss(root) {
    if (styledRoots.has(root)) return;
    styledRoots.add(root);
    const st = document.createElement("style");
    st.textContent = HL_CSS;
    if (root === document) (document.head || document.documentElement).appendChild(st);
    else root.appendChild(st); // 字幕が shadow DOM の中にある場合はそこにも入れる
  }
  function applyHighlights(hits) {
    if (!hits.length) { CSS.highlights.delete(HL_NAME); return; }
    const ranges = [];
    for (const h of hits) {
      try {
        // StaticRange は字幕の要素が移動・再配置されても空にならない（普通の Range は空になる）
        const r = typeof StaticRange === "function"
          ? new StaticRange({ startContainer: h.node, startOffset: h.start, endContainer: h.node, endOffset: h.end })
          : (() => { const x = new Range(); x.setStart(h.node, h.start); x.setEnd(h.node, h.end); return x; })();
        ranges.push(r);
        ensureHighlightCss(h.node.getRootNode());
      } catch {}
    }
    ensureHighlightCss(document);
    const hl = new Highlight(...ranges);
    hl.priority = 10;
    CSS.highlights.set(HL_NAME, hl);
  }

  function refreshSaved(force) {
    if (!settings.enabled || (!savedForms.size && !savedHits.length)) {
      if (savedHits.length) {
        savedHits = [];
        if (canHighlight) applyHighlights([]); else if (!savedRaf) drawSaved();
      }
      return;
    }
    const hits = scanSaved();
    if (canHighlight) { savedHits = hits; applyHighlights(hits); return; } // 毎回かけ直す（確実に色が付くように）
    const sig = hits.map((h) => h.start + ":" + h.end + ":" + (h.node.nodeValue || "").length).join("|");
    if (!force && sig === refreshSaved.sig && hits.every((h, i) => savedHits[i] && savedHits[i].node === h.node)) return;
    refreshSaved.sig = sig;
    savedHits = hits;
    if (hits.length) ensureUI(), attachHost();
    if (!savedRaf) drawSaved();
  }
  setInterval(() => refreshSaved(false), 300);

  // =====================================================================
  //  同じ英語字幕が2つ出ているとき、日本語訳が付いていないほう（Disney+ の元の字幕）を隠す
  //  （デュアル字幕の拡張機能が元の字幕を隠せていない環境向け。例: Mac の Chrome）
  // =====================================================================
  const JA_CHARS = /[぀-ヿ㐀-鿿]/;
  const hiddenDup = new Set();
  const normLine = (t) => t.toLowerCase().replace(/\s+/g, " ").trim();

  const letters = (t) => (t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  let dupDiag = {};

  // 元の字幕の部品の「種類」（タグとクラス名、親2つ分）。作り直されても同じ種類なら同じ字幕とみなす
  const nativeSigs = new Set();
  let blockedSigs = new Set(); // デュアル字幕側にも出てくる種類（使ってはいけない）
  let failStreak = 0;
  let lastDualSeen = 0;
  // 仮に隠して外れた要素は、文が同じあいだはもう仮では隠さない（文が変わったらまた隠す）
  const noProvisional = new WeakMap();
  const DUAL_RECENT_MS = 30 * 60 * 1000; // この時間内にデュアル字幕を見ていれば、先回りして隠す
  function canProvisional(el, sig) {
    if (!(Date.now() - lastDualSeen < DUAL_RECENT_MS)) return false;
    if (!nativeSigs.has(sig) || blockedSigs.has(sig) || failStreak >= 5) return false;
    const was = noProvisional.get(el);
    return was === undefined || was !== letters(el.textContent);
  } // 種類だけで隠したのに、結局同じ文が出てこなかった回数
  const sigOf = (el) => {
    const part = (e) => e ? e.tagName.toLowerCase() + [...e.classList].filter((c) => !/^__subdict/.test(c)).map((c) => "." + c).join("") : "";
    return [part(el), part(el.parentElement), part(el.parentElement && el.parentElement.parentElement)].join(" < ");
  };
  const hiddenInfo = new Map(); // 隠した要素 -> { since: 文が合わなくなった時刻 }

  function hideEl(el, provisional) {
    el.style.setProperty("opacity", "0", "important");
    if (!hiddenInfo.has(el)) hiddenInfo.set(el, { since: provisional ? Date.now() : 0, provisional });
  }
  function restoreDup(el) {
    el.style.removeProperty("opacity");
    hiddenInfo.delete(el);
  }


  // ---- 前の作品などの字幕が残って重なって見えるとき、今の作品の字幕に無い英語を隠す ----
  const staleHidden = new Set();
  let matchTimes = [];
  let staleDiag = {};
  function staleCheck(enNodes) {
    const m = window.__subdictCueMatch;
    if (!m || !settings.enabled || !settings.hideDupSubs) { [...staleHidden].forEach(unstale); return; }
    const now = Date.now();
    const W = window.innerWidth, H = window.innerHeight;
    const range = document.createRange();
    const cand = [];
    for (const n of enNodes) {
      if (!n.isConnected) continue;
      const el = n.parentElement;
      if (!el || staleHidden.has(el)) continue;
      const res = m(n.nodeValue);
      if (res === null) return;
      if (res) { matchTimes.push(now); continue; }
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      const fs = sbBaseFs(el);
      // 字幕らしい場所（画面の下寄り・中央・大きめの文字）にあるものだけ
      if (r.top + sbDy(el) + r.height / 2 < H * 0.45 || Math.abs((r.left + r.right) / 2 - W / 2) > W * 0.25 || fs < H * 0.02) continue;
      cand.push(el);
    }
    matchTimes = matchTimes.filter((t) => now - t < 20000).slice(-50);
    // 最近、今の作品の字幕と合う文を何度か確認できているときだけ隠す（字幕データが古いときに本物を消さないため）
    const ok = matchTimes.length >= 3;
    if (ok) for (const el of cand) { el.style.setProperty("opacity", "0", "important"); staleHidden.add(el); }
    // 隠した要素に新しい（今の作品の）文が入ったら戻す
    for (const el of [...staleHidden]) {
      if (!el.isConnected) { staleHidden.delete(el); continue; }
      const t = el.textContent || "";
      if (!t.trim() || m(t) !== false) unstale(el);
    }
    staleDiag = { hidden: staleHidden.size, matches: matchTimes.length, cands: cand.length, cues: window.__subdictCueCount ? window.__subdictCueCount() : 0 };
  }
  function unstale(el) { el.style.removeProperty("opacity"); staleHidden.delete(el); }

  function hideDuplicateSubs() {
    if (IS_YT || IS_NF || IS_PV) return; // YouTube・Netflix・Prime Video には二重字幕の問題はない
    if (!settings.enabled || !settings.hideDupSubs) {
      [...hiddenInfo.keys()].forEach(restoreDup);
      return;
    }
    // 1) 見えている文字を「英語だけのもの」と「日本語を含むもの」に分けて集める
    const enNodes = [], jaNodes = [];
    const range = document.createRange();
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.nodeValue;
        if (!t || !t.trim() || !node.parentElement) return;
        const isJa = JA_CHARS.test(t);
        if (!isJa && !/[A-Za-z]/.test(t)) return;
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (!r.width || !r.height || !isVisibleText(node.parentElement, r)) return;
        (isJa ? jaNodes : enNodes).push(node);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
      if (node === host) return;
      const tag = node.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "VIDEO" || tag === "svg") return;
      if (node.shadowRoot) visit(node.shadowRoot);
      for (let c = node.firstChild; c; c = c.nextSibling) visit(c);
    };
    for (const r of scanRoots()) visit(r);
    observeShadowRoots();
    try { staleCheck(enNodes); } catch {}

    // 2) 日本語の行のすぐ近くにある英語 = デュアル字幕
    const blocks = [];
    for (const jn of jaNodes) {
      let el = jn.parentElement;
      for (let i = 0; el && i < 5; i++, el = el.parentElement) {
        if ((el.textContent || "").length > 600) break;
        const L = letters(el.textContent);
        // v3.21.2: 英語の文字（数字を除く）が4つ以上あるときだけ、デュアル字幕とみなす。
        // Disney+ の画面の上に出る作品名（「ワンダヴィジョン S1：第5話「…」」）の "S1" をデュアル字幕と間違えて、冒頭で日本語を止めていた
        if (L.length >= 3 && L.replace(/[0-9]/g, "").length >= 4) { if (!blocks.some((b) => b.el === el)) blocks.push({ el, L }); break; }
      }
    }
    if (blocks.length) lastDualSeen = Date.now(); // デュアル字幕が最後に出ていた時刻（セリフの合間は空になるため）
    const inBlock = (n) => blocks.some((b) => b.el.contains(n));
    // デュアル字幕側の英語の部品の種類は、元の字幕の種類として使わない
    for (const n of enNodes) if (inBlock(n)) blockedSigs.add(sigOf(n.parentElement));

    // 3) デュアル字幕の外の英語で、デュアル字幕と同じ文のもの = 元の字幕 → 隠す（種類も覚える）
    let hiddenNow = 0;
    const others = [];
    for (const n of enNodes) {
      if (inBlock(n)) continue;
      const el = n.parentElement;
      if (blocks.some((b) => el.contains(b.el))) continue;
      const L = letters(n.nodeValue);
      others.push(n.nodeValue.trim().slice(0, 60));
      const sig = sigOf(el);
      if (L.length >= 3 && blocks.some((b) => b.L.includes(L))) {
        hideEl(el, false);
        hiddenInfo.get(el).since = 0;
        noProvisional.delete(el);
        rememberContainer(el, blocks);
        if (!blockedSigs.has(sig)) nativeSigs.add(sig);
        failStreak = 0;
        hiddenNow++;
      } else if (canProvisional(el, sig)) {
        // 前に隠した元の字幕と同じ種類 → デュアル字幕が追いつく前でも先に隠しておく（仮）
        hideEl(el, true);
        hiddenNow++;
      }
    }

    // 4) 隠した字幕が、1.2秒以上デュアル字幕と違う文のままなら表示に戻す
    //    （切り替わりのわずかなズレでは戻さない＝ちらつかない）
    const now = Date.now();
    for (const [el, info] of [...hiddenInfo]) {
      if (!el.isConnected) { hiddenInfo.delete(el); continue; }
      const L = letters(el.textContent);
      const ok = !L || blocks.some((b) => b.L.includes(L));
      if (ok) { info.since = 0; if (L) info.provisional = false; continue; }
      if (!info.since) info.since = now;
      else if (now - info.since > 1200) {
        if (info.provisional) failStreak++;
        noProvisional.set(el, letters(el.textContent));
        restoreDup(el);
      }
    }
    dupDiag = {
      dualBlocks: blocks.map((b) => (b.el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80)),
      otherEnglish: others.slice(0, 8),
      hiddenNow, hiddenTotal: hiddenInfo.size, stale: staleDiag, nativeSigs: [...nativeSigs].slice(0, 4), failStreak
    };
  }

  // 元の字幕を出している場所（隠した要素の2つ上の親まで）を覚えておき、毎フレーム確認する
  const nativeContainers = new Set();
  function rememberContainer(el, blocks) {
    let c = el;
    for (let i = 0; i < 2; i++) {
      const p = c.parentElement;
      if (!p || p === document.body || blocks.some((b) => p.contains(b.el))) break;
      c = p;
    }
    nativeContainers.add(c);
  }
  // 画面が描かれる直前に毎回：元の字幕の場所に新しい文字が出ていたら先に隠す／
  // Disney+ が見た目を設定し直して隠す設定が消えていたら、隠し直す
  function frameCheck() {
    try {
      if (settings.enabled && settings.hideDupSubs) {
        for (const el of hiddenInfo.keys()) {
          if (el.isConnected && el.style.getPropertyValue("opacity") !== "0") el.style.setProperty("opacity", "0", "important");
        }
        for (const c of [...nativeContainers]) {
          if (!c.isConnected) { nativeContainers.delete(c); continue; }
          const tw = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
          for (let n = tw.nextNode(); n; n = tw.nextNode()) {
            const el = n.parentElement;
            if (!el || hiddenInfo.has(el) || !/[A-Za-z]/.test(n.nodeValue || "")) continue;
            if (canProvisional(el, sigOf(el))) hideEl(el, true);
          }
        }
      }
    } catch {}
    requestAnimationFrame(frameCheck);
  }
  requestAnimationFrame(frameCheck);

  // 字幕の文字が変わったら、その場で（画面に描かれる前に）判定する
  let moBusy = false;
  const mo = new MutationObserver((records) => {
    // カラオケ表示のときは、字幕が画面に描かれる前に まだ話していない単語を隠す
    if (settings.enabled && settings.wordSync === "reveal") { try { syncTick(); } catch {} }
    const relevant = records.some((r) => {
      if (r.type === "characterData") return /[A-Za-z぀-ヿ㐀-鿿]/.test(r.target.nodeValue || "");
      for (const n of r.addedNodes) if (/[A-Za-z぀-ヿ㐀-鿿]/.test(n.textContent || "")) return true;
      return false;
    });
    // v3.2.3: 薄く出す表示でも、文字が変わったときだけは画面に描かれる前に薄くする
    // （字幕が切り替わった瞬間に、一瞬白い字幕が見えないように）
    if (relevant && settings.enabled && settings.wordSync === "color") { try { syncTick(); } catch {} }
    if (moBusy || !settings.hideDupSubs) return;
    if (!relevant) return;
    moBusy = true;
    try { hideDuplicateSubs(); } finally { moBusy = false; }
  });
  const MO_OPTS = { subtree: true, childList: true, characterData: true };
  mo.observe(document.documentElement, MO_OPTS);
  // shadow DOM の中は document の見張りでは気づけないので、見つけた shadow root も見張る
  const observedRoots = new WeakSet();
  let lastShadowScan = 0;
  function observeShadowRoots() {
    if (Date.now() - lastShadowScan < 2000) return;
    lastShadowScan = Date.now();
    document.querySelectorAll("*").forEach((el) => {
      const sr = el.shadowRoot;
      if (sr && sr !== shadow && el !== jaLayer && !observedRoots.has(sr)) { observedRoots.add(sr); mo.observe(sr, MO_OPTS); }
    });
  }
  setInterval(hideDuplicateSubs, 300);

  // =====================================================================
  //  日本語字幕を自分で出す（デュアル字幕の拡張機能が字幕を出していないときだけ）
  //  Disney+ の英語字幕のすぐ下に、同じ時間の日本語字幕を表示する
  // =====================================================================
  let jaNodes = [];   // いま画面に出ている Disney+ の英語字幕の文字
  let shiftEl = null, enShift = 0; // ずらしている字幕の入れ物と、日本語を入れるために自動で上げている量
  let sbDyWant = 0;                // v3.33.0: 自分で上げた量（px）
  var wbCover = null, wbFitRaf = 0, sbDx = 0; // v3.42.0: 単語帳が動画に重なっている幅と、字幕を左に寄せた量
  let jaText = "";
  let jaLastPos = null;

  function nativeEnglishNodes(root) {
    const out = [];
    const H = window.innerHeight;
    const range = document.createRange();
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.nodeValue;
        if (!t || !/[A-Za-z]{2}/.test(t) || JA_CHARS.test(t) || !node.parentElement) return;
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (!r.width || !r.height || (!IS_YT && !IS_NF && !IS_PV && r.top + sbDy(node.parentElement) + r.height / 2 < H * 0.35)) return; // 画面の下の方だけ
        if (node.parentElement.closest("input,textarea,select")) return;
        if (!isVisibleText(node.parentElement, r)) return;
        out.push(node);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
      if (node === host) return;
      const tag = node.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "VIDEO" || tag === "svg") return;
      if (node.shadowRoot) visit(node.shadowRoot);
      for (let c = node.firstChild; c; c = c.nextSibling) visit(c);
    };
    if (root) visit(root); else for (const r of scanRoots()) visit(r);
    return out;
  }

  // 英語字幕が入っている入れ物（行が増えても全部入る、いちばん外側の小さな入れ物）を覚えておき、
  // 毎フレームその中だけを調べる（字幕が切り替わった瞬間の古い情報で位置を決めないため）
  let subRegion = null;
  function regionOf(nodes) {
    const els = nodes.filter((n) => n.isConnected && n.parentElement).map((n) => n.parentElement);
    if (!els.length) return null;
    let c = els[0];
    while (c && !els.every((e) => c.contains(e))) c = c.parentElement;
    if (!c) return null;
    const H = window.innerHeight;
    for (;;) {
      if (IS_YT && c.classList && c.classList.contains("caption-window")) break; // YouTube の字幕の枠まで
      const p = c.parentElement;
      if (!p || p === document.body || p === document.documentElement || p.contains(host)) break;
      const t = p.textContent || "";
      if (t.length > 400 || JA_CHARS.test(t)) break;
      if (p.getBoundingClientRect().height > H * 0.45) break;
      c = p;
    }
    return c;
  }
  function currentEnglishNodes() {
    // v3.28.0: YouTube の自動字幕を拡張機能が出しているときは、その中だけ
    // v3.38.1: せりふの切れ目（自前の字幕が空）でも、隠している YouTube の字幕は拾わない（カラオケ中に案内が出ていた）
    if (IS_YT && ytOv && ytOv.isConnected) return nativeEnglishNodes(ytOv);
    // Netflix は2人のせりふを別々の入れ物に出すので、覚えた入れ物だけでなく毎回ぜんぶ調べる（あとから出た行が白いままになる）
    if (IS_NF || IS_PV) { const nf = nativeEnglishNodes(); subRegion = regionOf(nf) || subRegion; return nf; }
    if (subRegion && subRegion.isConnected) {
      const got = nativeEnglishNodes(subRegion);
      if (got.length) return got;
    }
    const all = nativeEnglishNodes();
    const r = regionOf(all);
    if (r) subRegion = r;
    return all;
  }

  function jaVisibleWanted() {
    if (!settings.enabled || !settings.showJaSub) return false;
    // デュアル字幕の拡張機能が日本語を出しているあいだは出さない（日本語が2つにならないように）
    try { if (Date.now() - lastDualSeen < 2500) return false; } catch {}
    return true;
  }

  let machineSrc = "";
  let jaText2 = ""; // 機械翻訳（「両方出す」のとき、公式の日本語字幕の下に小さく出す）
  const machineMemo = new Set();
  function machineFor(src, apply) {
    if (src !== machineSrc) {
      machineSrc = src;
      getSentence(src).then((ja) => { if (machineSrc === src) apply(ja || ""); }).catch(() => {});
      if (!machineMemo.has(src)) apply("");
    }
    machineMemo.add(src);
  }
  let jaSrc = "", inUpdate = false;
  function updateJa() {
    inUpdate = true;
    try { updateJa2(); } finally { inUpdate = false; }
  }
  let jaHideLogAt = 0;
  function updateJa2() {
    // v3.21.1: デュアル字幕の拡張機能が出ていると思って日本語を出さないときは、診断ログに残す（10秒に1回まで）
    if (settings.enabled && settings.showJaSub && !jaVisibleWanted() && Date.now() - jaHideLogAt > 10000) {
      jaHideLogAt = Date.now(); try { window.__subdictLog && window.__subdictLog("ja hidden: dual subtitles seen " + Math.round(Date.now() - lastDualSeen) + "ms ago"); } catch {}
    }
    if (!jaVisibleWanted() || !window.__subdictJaNow) { jaText = ""; jaText2 = ""; jaSrc = ""; drawJa(); return; }
    jaNodes = currentEnglishNodes();
    jaSrc = jaNodes.map((n) => n.nodeValue.trim()).join(" ");
    const src = jaNodes.map((n) => n.nodeValue.trim()).filter(Boolean).join(" ");
    // v3.41.0: 日本語の動画は、下に元の日本語を出す（英語を訳し直さない）
    if (ytOverlayOn() && window.__subdictYtFromJa && window.__subdictYtFromJa()) {
      let yj = null;
      try { const v0 = sVid(); yj = v0 && window.__subdictYtJa(v0.currentTime); } catch {}
      jaText2 = ""; machineSrc = ""; jaText = src && yj ? yj.text : ""; drawJa(); return;
    }
    if (settings.jaMachine) {
      // 機械翻訳だけ：いま画面に出ている英語の文をそのまま日本語に訳す（かならず英語と同じ内容になる）
      jaText2 = "";
      if (!src) { machineSrc = ""; jaText = ""; drawJa(); return; }
      machineFor(src, (ja) => { if (settings.jaMachine) { jaText = ja; drawJa(); } });
      return;
    }
    // v3.28.1: YouTube の自動字幕を拡張機能が出しているときは、いまの行と同じ時刻の日本語を1つだけ出す。
    // [music] などが入った行（訳に「音楽」が混ざる）と、日本語が見つからない行は、角かっこの言葉を除いた英語を機械翻訳する
    // v3.28.2: まとまりで出すようにしたので、まとまり全体を機械翻訳する（行ごとの訳をつなげるより自然）。
    // 機械翻訳が取れないあいだは、YouTube の訳（行ごとに同じ時刻のものをつなげたもの。[music] が入った行は使わない）を出す
    if (ytOverlayOn()) {
      let yj = null;
      try { const v0 = sVid(); yj = v0 && window.__subdictYtJa ? window.__subdictYtJa(v0.currentTime) : null; } catch {}
      jaText2 = "";
      if (!src) { machineSrc = ""; jaText = ""; drawJa(); return; }
      const fb = yj && yj.text && !yj.noisy ? yj.text : "";
      machineFor(src, (ja) => { if (ytOverlayOn()) { jaText = ja || fb; drawJa(); } });
      return;
    }
    const norms = jaNodes.map((n) => n.nodeValue.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()).filter(Boolean);
    const r = window.__subdictJaNow(norms);
    jaText = r && r.text ? r.text : "";
    if (settings.jaBoth && src) {
      // 公式の日本語字幕に加えて、機械翻訳も下に小さく出す
      machineFor(src, (ja) => { if (settings.jaBoth) { jaText2 = ja; drawJa(); } });
    } else { jaText2 = ""; machineSrc = ""; }
    drawJa();
  }

  // 日本語を自分で出しているあいだは、Disney+ の英語字幕の後ろにも半透明の黒を敷く
  const bgEls = new Map(); // 要素 -> 最後に見た時刻
  function paintNativeBg(nodes) {
    const now = Date.now();
    for (const n of nodes) {
      const el = n.parentElement;
      if (!el) continue;
      bgEls.set(el, now);
      if (el.style.getPropertyValue("background-color") !== "rgba(0, 0, 0, 0.55)")
        el.style.setProperty("background-color", "rgba(0,0,0,.55)", "important");
    }
    // 少しのあいだ見えなくなっただけ（文の切り替わり）では外さない
    for (const [el, t] of [...bgEls]) {
      if (now - t > 800 || !nodes.length && !jaText && !jaText2) { el.style.removeProperty("background-color"); bgEls.delete(el); }
    }
  }
  // ---- 位置決め ----
  // 並びは常に 上=英語 / 真ん中=Disney+の日本語 / 下=機械翻訳。
  // 画面の下に入りきらないときは英語字幕の入れ物ごと上へずらす。
  // 位置は毎フレーム「実際に見えている英語字幕の下端」を測り直して決めるので、英語と重ならない。
  function appliedShift() {
    if (!shiftEl || !shiftEl.isConnected) return 0;
    const v = shiftEl.style.getPropertyValue("translate");
    const m = v && v.match(/-?([\d.]+)px\s*$/);
    return m ? Math.max(0, parseFloat(m[1]) - (shiftEl.__sbLift || 0)) : 0; // Disney+ が書き換えて消えていたら 0
  }
  function setShift(px) {
    enShift = px;
    applyShift();
  }
  function applyShift() { // 日本語のための自動の量と、自分で上げた量を足してずらす
    if (!shiftEl) return;
    const t = enShift + sbDyWant;
    const v = t > 0 || sbDx ? (sbDx ? "-" + sbDx + "px" : "0px") + " " + (t > 0 ? "-" + Math.round(t * 100) / 100 + "px" : "0px") : "";
    if (v) shiftEl.style.setProperty("translate", v, "important");
    else shiftEl.style.removeProperty("translate");
    shiftEl.__sbLift = sbDyWant;
  }
  function useRegion(region) {
    if (region === shiftEl) return;
    if (shiftEl) { if (shiftEl.isConnected) shiftEl.style.removeProperty("translate"); shiftEl.__sbLift = 0; }
    shiftEl = region; enShift = 0;
    applyShift();
  }
  function clearShift() { if (shiftEl) setShift(0); }
  function measure(nodes) {
    let left = Infinity, right = -Infinity, bottom = -Infinity, fs = 0;
    const range = document.createRange();
    for (const n of nodes) {
      if (!n.isConnected) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (!r.width || !r.height) continue;
        left = Math.min(left, r.left); right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
      }
      fs = Math.max(fs, sbBaseFs(n.parentElement)); // 大きさを変える前の値
    }
    return bottom > -Infinity ? { x: (left + right) / 2, bottom, fs } : null;
  }

  // ---------- v3.33.0: 字幕の位置と大きさの調整 ----------
  function sbClamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function sbK(key) { return settings.enabled ? sbClamp(Number(settings[key]) || 100, 60, 180) / 100 : 1; }
  function sbWantPos() { return settings.enabled ? Math.max(0, Number(settings.subPos) || 0) : 0; }
  function sbActive() { return sbWantPos() > 0 || sbK("subEn") !== 1; }
  function sbLiftNow() { return ytOverlayOn() ? sbYtLift : (shiftEl && shiftEl.isConnected && shiftEl.__sbLift) || 0; }
  // 上げた字幕の中の部品なら、上げた量を返す
  function sbDy(el) { return shiftEl && shiftEl.__sbLift && shiftEl.contains(el) ? shiftEl.__sbLift : 0; }
  function sbBaseFs(el) {
    if (el.__sbFs) return el.__sbFs.base;
    const f = parseFloat(getComputedStyle(el).fontSize) || 0;
    return ytOverlayOn() && ytOv.contains(el) ? f / sbK("subEn") : f;
  }
  // 字幕の文字だけを選ぶ（「イントロをスキップ」などのボタンの文字は大きくしない）
  function sbOnlySubs(nodes) {
    const range = document.createRange();
    return nodes.filter((n) => {
      if (!n.isConnected || !n.parentElement) return false;
      range.selectNodeContents(n);
      return isSubtitleNode(n, n.nodeValue, range.getBoundingClientRect());
    });
  }
  // ずらす入れ物。画面全体（ボタンやパネルまで含むもの）は選ばない（いっしょに動いてしまうので）
  function sbRegion(nodes) {
    const r = regionOf(nodes);
    if (!r || r === document.body || r === document.documentElement || (host && r.contains(host))) return nodes[0].parentElement;
    return r;
  }
  const sbSized = new Set(); // 大きさを変えた英語の部品
  function sbSizeEl(el, k) {
    let m = el.__sbFs;
    if (m && el.style.getPropertyValue("font-size") !== m.set) m = null; // Disney+ が書き換えた
    if (!m) {
      const cs = getComputedStyle(el);
      let base = parseFloat(cs.fontSize) || 0, lh = parseFloat(cs.lineHeight) || 0;
      // 親を大きくしたのを引き継いでいるだけのときは、親の元の大きさから計算する（2回大きくしない）
      for (let p = el.parentElement; p; p = p.parentElement) if (p.__sbFs) {
        if (Math.abs(parseFloat(p.__sbFs.set) - base) < 0.5) { base = p.__sbFs.base; lh = p.__sbFs.lh; }
        break;
      }
      if (!base) return;
      const st = el.style;
      m = el.__sbFs = { base, lh, set: "", fs: st.getPropertyValue("font-size"), fsP: st.getPropertyPriority("font-size"), h: st.getPropertyValue("line-height"), hP: st.getPropertyPriority("line-height") };
    }
    sbSized.add(el);
    const want = Math.round(m.base * k * 100) / 100 + "px";
    if (m.set === want) return;
    el.style.setProperty("font-size", want, "important");
    m.set = el.style.getPropertyValue("font-size");
    if (m.lh) el.style.setProperty("line-height", Math.round(m.lh * k * 100) / 100 + "px", "important");
  }
  function sbUnsize(el) {
    const m = el.__sbFs;
    if (m && el.style.getPropertyValue("font-size") === m.set) {
      if (m.fs) el.style.setProperty("font-size", m.fs, m.fsP); else el.style.removeProperty("font-size");
      if (m.h) el.style.setProperty("line-height", m.h, m.hP); else el.style.removeProperty("line-height");
    }
    delete el.__sbFs; sbSized.delete(el);
  }
  function sbTopOf(nodes) {
    let top = Infinity;
    const range = document.createRange();
    for (const n of nodes) { range.selectNodeContents(n); for (const r of range.getClientRects()) if (r.width && r.height) top = Math.min(top, r.top); }
    return top;
  }
  // 毎フレーム：選んだ大きさと位置を、英語字幕に当て直す（YouTube の自前字幕は ytRender が行う）
  function sbApply() {
    const k = sbK("subEn"), pos = sbWantPos();
    const dx = !IS_YT && wbCover ? Math.round(wbCover.px / 2) : 0; // v3.42.0: 単語帳をよけて左へ
    if (!dx && sbDx) { sbDx = 0; applyShift(); }
    if (k === 1 && !pos && !sbSized.size && !sbDyWant && !dx) return;
    for (const el of [...sbSized]) if (!el.isConnected || k === 1 || ytOverlayOn()) sbUnsize(el);
    if (ytOverlayOn() || !pos) { sbDyWant = 0; applyShift(); }
    if (ytOverlayOn()) return;
    const nodes = sbOnlySubs(currentEnglishNodes());
    if (!nodes.length) return;
    useRegion(sbRegion(nodes));
    if (k !== 1) for (const n of nodes) sbSizeEl(n.parentElement, k);
    if (pos) {
      const top = sbTopOf(nodes); // いま上げている分を含んだ位置
      sbDyWant = top < Infinity ? sbClamp(pos, 0, Math.max(0, top + (shiftEl.__sbLift || 0) - 12)) : pos;
    }
    sbDx = dx;
    applyShift();
  }
  function sbYtPlace(r) {
    if (!ytOv) return;
    const rt = (wbCover ? wbCover.px : 0) + "px"; // v3.42.0: 単語帳の分だけ幅を狭くして、空いた所の中央に出す
    if (ytOv.style.right !== rt) ytOv.style.right = rt;
    // v3.40.1: 再生バーが出ていても出ていなくても同じ高さ（バーに重ならない高さ）にして、字幕が上下しないようにする
    const base = Math.round(Math.max(60, r.height * 0.1));
    let lift = sbWantPos();
    const sp = ytOv.firstChild;
    if (lift && sp && sp.nodeType === 1) lift = sbClamp(lift, 0, Math.max(0, sp.getBoundingClientRect().top - r.top + sbYtLift - 12));
    sbYtLift = lift;
    const b = Math.round(base + lift) + "px";
    if (ytOv.style.bottom !== b) ytOv.style.bottom = b;
  }
  // いちばん上まで上げられる量
  function sbMaxPos() {
    if (ytOverlayOn()) {
      const sp = ytOv.firstChild, p = ytOv.parentElement;
      if (sp && sp.nodeType === 1 && p) return Math.max(0, sp.getBoundingClientRect().top - p.getBoundingClientRect().top + sbYtLift - 12);
    }
    const nodes = sbOnlySubs(currentEnglishNodes()), top = sbTopOf(nodes);
    if (top < Infinity) return Math.max(0, top + sbLiftNow() - 12);
    return Math.max(0, window.innerHeight - 220); // 字幕が出ていない間
  }

  // v3.40.3: YouTube では日本語字幕をプレイヤーの中の、再生バーやメニューより下の層に置く（重なったらバーが上になる）
  let jaNode = null, jaLayer = null;
  function jaBoxEl() {
    if (!shadow) return null;
    if (!jaNode) jaNode = shadow.querySelector(".jasub");
    if (!IS_YT || !jaNode) return jaNode;
    const p = ytPlayer();
    if (!p) { if (jaNode.getRootNode() !== shadow) shadow.appendChild(jaNode); return jaNode; }
    if (!jaLayer) {
      jaLayer = document.createElement("div");
      jaLayer.id = "__subdict_ytja";
      jaLayer.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;z-index:40;pointer-events:none;";
      const root = jaLayer.attachShadow({ mode: "open" });
      const st = document.createElement("style");
      const rules = [...shadow.querySelector("style").sheet.cssRules].filter((r) => r.selectorText && r.selectorText.startsWith(".jasub"));
      st.textContent = ":host{all:initial}" + rules.map((r) => r.cssText).join("") + ".jasub{position:absolute;width:max-content;max-width:90%}";
      root.appendChild(st);
    }
    if (jaLayer.parentElement !== p) p.appendChild(jaLayer);
    if (jaNode.getRootNode() !== jaLayer.shadowRoot) jaLayer.shadowRoot.appendChild(jaNode);
    return jaNode;
  }
  // 画面の座標から、日本語字幕を置く場所へ
  function jaPlace(box, x, y) {
    const o = IS_YT && jaLayer && box.getRootNode() === jaLayer.shadowRoot ? jaLayer.getBoundingClientRect() : { left: 0, top: 0 };
    box.style.left = x - o.left + "px";
    box.style.top = y - o.top + "px";
  }
  // v3.40.3: カーソルが YouTube の再生バーや設定メニューの上にあるときは、下の字幕には反応しない
  function underYtUI(x, y) {
    return IS_YT && document.elementsFromPoint(x, y).some((e) => e.closest && e.closest(".ytp-chrome-bottom, .ytp-settings-menu, .ytp-popup"));
  }

  function drawJa() {
    const el = jaBoxEl();
    if (!jaText && !jaText2) { clearShift(); paintNativeBg([]); if (el) el.style.display = "none"; return; }
    ensureUI();
    attachHost();
    const box = jaBoxEl();
    const span = box.firstElementChild;
    const m = box.querySelector(".m");
    // いま実際に出ている英語字幕（古い部品は使わない）
    const nodes = currentEnglishNodes();
    jaNodes = nodes;
    // 英語の文が変わっていたら、その場で日本語も選び直す（古い日本語を新しい英語の下に出さない）
    const srcNow = nodes.map((n) => n.nodeValue.trim()).join(" ");
    if (srcNow !== jaSrc && !inUpdate) { updateJa(); return; }
    if (!nodes.length) { clearShift(); paintNativeBg([]); box.style.display = "none"; return; } // 英語が消えたら日本語も消す

    // 文字
    span.style.display = jaText ? "inline-block" : "none";
    if (span.textContent !== jaText) span.textContent = jaText;
    const want2 = settings.jaBoth && jaText2 && jaText2 !== jaText ? jaText2 : "";
    m.style.display = want2 ? "inline-block" : "none";
    box.querySelector("br").style.display = jaText && want2 ? "" : "none";
    if (m.textContent !== want2) m.textContent = want2;
    const nf = getComputedStyle(nodes[0].parentElement);
    span.style.fontFamily = nf.fontFamily + ', "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", Meiryo, sans-serif';
    span.style.fontWeight = nf.fontWeight;
    span.style.textShadow = nf.textShadow === "none" ? "" : nf.textShadow;
    // 位置決めには字幕の文字だけを使う（画面の下の「イントロをスキップ」などの文字を混ぜない）
    const own = sbOnlySubs(nodes), subs = own.length ? own : nodes;
    paintNativeBg(subs);

    // ずらす入れ物（英語の行を全部含むもの）
    useRegion(sbRegion(subs));

    let pos = measure(subs);
    const jfs = Math.round(Math.max(14, Math.round((pos.fs || 28) * 0.78)) * sbK("subJa") * 100) / 100;
    span.style.fontSize = jfs + "px";
    m.style.fontSize = Math.max(12, Math.round(jfs * 80) / 100) + "px";
    m.style.fontFamily = span.style.fontFamily; m.style.textShadow = span.style.textShadow;
    const jmw = wbCover ? Math.round(wbCover.free * .94) + "px" : "";
    if (box.style.maxWidth !== jmw) box.style.maxWidth = jmw;
    jaPlace(box, pos.x, pos.bottom + 6);
    box.style.display = "block";

    const H = bottomLimit(), h = box.offsetHeight || 0;
    const cur = appliedShift();
    const overflow = pos.bottom + sbLiftNow() + 6 + h - (H - 8); // はみ出す量（マイナスなら余裕）
    let want = cur;
    if (overflow > 0) want = cur + Math.ceil(overflow);
    else if (cur > 0 && overflow < -4) want = Math.max(0, cur + Math.ceil(overflow) + 2);
    if (want !== cur || enShift !== cur) {
      setShift(want);
      pos = measure(subs) || pos; // ずらしたあとの実際の位置を測り直す
    }
    // 英語のすぐ下に置く（測った実際の位置なので、英語と重ならない）
    jaPlace(box, pos.x, pos.bottom + 6);
  }

  setInterval(updateJa, 200);
  // 英語字幕が動いても（操作バーの表示など）ついていく
  (function followJa() { try { sbApply(); if (jaText || jaText2) drawJa(); } catch {} requestAnimationFrame(followJa); })();

  // 音声を使っている（タブを取り込んでいる）間は、Chrome の決まりで全画面が「タブの中だけ」になる。
  // そこで Disney+ が全画面になったら、ブラウザのウィンドウごと全画面にしてもらう。
  if (window === window.top) {
    document.addEventListener("fullscreenchange", () => {
      const on = !!document.fullscreenElement;
      if (on && Date.now() - lastAudioAt > 5000) return; // 音声を使っていないときはふつうに全画面になる
      try { chrome.runtime.sendMessage({ type: "winFullscreen", on }).catch(() => {}); } catch {}
    }, true);
  }
  // v2.5: カラオケ風（隠す）を使っていた人は、「薄く出して話した単語から白く」に切り替える（1回だけ）
  try {
    chrome.storage.sync.get({ wordSync: "off", wsMigrated25: false }, (r) => {
      if (r.wsMigrated25) return;
      const upd = { wsMigrated25: true };
      if (r.wordSync === "reveal") { upd.wordSync = "color"; settings.wordSync = "color"; }
      chrome.storage.sync.set(upd);
    });
  } catch {}
  // =====================================================================
  //  英語を話す速さに合わせて単語を進める
  //  タブの音声（offscreen.js が10ミリ秒ごとの声の大きさを送ってくる）から
  //  音節の山を数え、字幕の単語に順に割り当てる。音声がないときはおおよその速さで進める。
  // =====================================================================
  const env = []; // { vt: 動画の時刻, db }
  let lastAudioAt = 0, lastSeekedAt = 0, audioFrames = 0;
  // v3.25.0: 動画の時刻が止まっていた時間（一時停止・読み込み中のくるくる）を覚えておき、
  // 音声の時刻（epoch）→ 動画の時刻 の換算で差し引く（今までは止まっていた時間も「進んだ」として換算していた）
  const frozenLog = []; // { a, b }（epoch ミリ秒。b = null は今も止まっている）
  let vtMovedAt = 0, vtLast = -1;
  function setFrozen(on, at) {
    const last = frozenLog[frozenLog.length - 1];
    if (on) { if (!last || last.b != null) frozenLog.push({ a: at || Date.now(), b: null }); }
    else if (last && last.b == null) last.b = Date.now();
    while (frozenLog.length > 1 && frozenLog[0].b != null && Date.now() - frozenLog[0].b > 60000) frozenLog.shift();
  }
  let lateStartAt = 0; // v3.27.0: 字幕の途中で音声が届いた時刻（その字幕を作り直す）
  // v3.27.0: いま止まっているか、止まっていたのが ms ミリ秒以内か
  function frozenRecent(ms) { const f = frozenLog[frozenLog.length - 1]; return !!f && (f.b == null || Date.now() - f.b < ms); }
  function frozenBetween(a, b) {
    let s = 0;
    for (const f of frozenLog) { const x = Math.max(f.a, a), y = Math.min(f.b == null ? b : f.b, b); if (y > x) s += y - x; }
    return s;
  }
  // 読み込み中（止めていないのに動画の時刻が進まない・まだ再生できるだけのデータがない）
  function vidStalled(v) {
    if (!v || v.paused || v.seeking || v.ended) return false;
    if (v.readyState < 3) return true;
    return vtMovedAt > 0 && Date.now() - vtMovedAt > 300;
  }
  function trackFrozen() {
    const v = sVid();
    if (!v) return false;
    if (v.currentTime !== vtLast) { vtLast = v.currentTime; vtMovedAt = Date.now(); }
    const st = vidStalled(v);
    setFrozen(v.paused || st, v.paused ? Date.now() : Math.min(Date.now(), vtMovedAt || Date.now()));
    return st;
  }
  setInterval(trackFrozen, 100);
  document.addEventListener("pause", (e) => { if (e.target instanceof HTMLVideoElement && e.target === sVid()) setFrozen(true); }, true);
  document.addEventListener("waiting", (e) => { if (e.target instanceof HTMLVideoElement && e.target === sVid() && !e.target.seeking) setFrozen(true); }, true);
  document.addEventListener("playing", (e) => { if (e.target instanceof HTMLVideoElement && e.target === sVid()) { vtMovedAt = Date.now(); vtLast = e.target.currentTime; setFrozen(false); } }, true);
  document.addEventListener("seeked", (e) => { if (e.target instanceof HTMLVideoElement) { lastSeekedAt = Date.now(); env.length = 0; } }, true);
  document.addEventListener("seeking", (e) => { if (e.target instanceof HTMLVideoElement) lastSeekedAt = Date.now(); }, true);
  function mainVid() {
    let best = null, ba = 0;
    for (const v of findVideos()) {
      const r = v.getBoundingClientRect(), a = r.width * r.height;
      if (v.readyState > 0 && a > ba) { ba = a; best = v; }
    }
    return best;
  }
  let syncVid = null, syncVidAt = 0;
  // v3.37.2: Prime Video はプレーヤーの中に動画が2つあり、時刻の数え方がちがうことがある（約335秒ずれていた）。
  // 字幕の時刻合わせ（nav.js）と同じ動画を使う
  const pvVid = () => { const v = window.__subdictMainVideo && window.__subdictMainVideo(); return v && v.readyState > 0 ? v : null; };
  function sVid() {
    if (!syncVid || !syncVid.isConnected || Date.now() - syncVidAt > 3000) {
      const next = (IS_PV && pvVid()) || mainVid();
      if (IS_PV && syncVid && next !== syncVid) env.length = 0; // 別の動画の時刻で覚えた音は使わない
      syncVid = next; syncVidAt = Date.now();
    }
    return syncVid;
  }
  // v3.37.2: Prime Video は音が小さく、声が「静か」と判定されて白くなるのが遅れていた。声の大きさの判定だけ持ち上げる（音は変わらない）
  const PV_GAIN_DB = 12;
  function feedAudio(t, frames) {
    const v = sVid();
    // v3.10.4: 止めているあいだ・飛ばしているあいだも音声は届いている（無音）。届いた時刻だけは覚える
    // （覚えないと、1.5秒以上止めたとき「音声がない」と判断して、その字幕を全部白くしていた。
    //  単語を保存しようとマウスを乗せて止まったときに、まだ話していない単語まで白くなっていた）
    if (v && (v.paused || v.seeking || vidStalled(v))) { lastAudioAt = Date.now(); return; } // v3.25.0: 読み込み中も同じ
    if (!v) return;
    const now = Date.now(), rate = v.playbackRate || 1;
    for (let k = 0; k < frames.length; k++) {
      const ep = t - (frames.length - 1 - k) * 10; // このフレームが聞こえる時刻
      env.push({ vt: v.currentTime + ((ep - now) / 1000) * rate, db: frames[k] + (IS_PV ? PV_GAIN_DB : 0) });
    }
    while (env.length > 3000) env.shift(); // 30秒分だけ残す
    lastAudioAt = now; audioFrames += frames.length;
  }
  // v3.8.0: 声かどうかを見分ける AI（Silero VAD）の結果。32ミリ秒ごとの「人の声らしさ」（0〜1）。いまは記録だけ
  const vpEnv = [];
  let vadMsLast = null;
  function feedVadP(t, step, ps) {
    const v = sVid();
    if (!v || v.paused || v.seeking || vidStalled(v)) return;
    const now = Date.now(), rate = v.playbackRate || 1;
    for (let k = 0; k < ps.length; k++) {
      const ep = t - (ps.length - 1 - k) * step; // このまとまりの終わりが聞こえる時刻
      vpEnv.push({ vt: v.currentTime + ((ep - now) / 1000) * rate, p: ps[k] });
    }
    while (vpEnv.length > 1000) vpEnv.shift(); // 32秒分
  }
  // v3.21.0: 声らしさ その2（TEN VAD）。10ミリ秒ごと。いまは記録だけ（判定器の学習用）
  const tvEnv = [];
  let tenMsLast = null;
  const tenLags = []; // v3.22.0: 最後の10ミリ秒が聞こえてから、ここに届くまでのミリ秒（最近50回）
  const tenLagMed = () => { if (!tenLags.length) return null; const b = [...tenLags].sort((x, y) => x - y); return b[b.length >> 1]; };
  function feedTenP(t, step, ps) {
    const v = sVid();
    if (!v || v.paused || v.seeking || vidStalled(v)) return;
    const now = Date.now(), rate = v.playbackRate || 1;
    tenLags.push(now - t); if (tenLags.length > 50) tenLags.shift();
    for (let k = 0; k < ps.length; k++) {
      const ep = t - (ps.length - 1 - k) * step; // その10ミリ秒の終わりが聞こえる時刻
      tvEnv.push({ vt: v.currentTime + ((ep - now) / 1000) * rate, p: ps[k] });
    }
    while (tvEnv.length > 3000) tvEnv.shift(); // 30秒分
  }
  try {
    chrome.runtime.onMessage.addListener((m) => {
      if (m && m.type === "vadp" && Array.isArray(m.ps)) { feedVadP(m.t, m.step || 32, m.ps); vadMsLast = m.ms; }
      if (m && m.type === "tvadp" && Array.isArray(m.ps)) { feedTenP(m.t, m.step || 10, m.ps); tenMsLast = m.ms; }
      if (m && m.type === "vad" && Array.isArray(m.frames)) feedAudio(m.t, m.frames);
      if (m && m.type === "audioEnded") lastAudioAt = 0;
    });
  } catch {}

  // v3.10.4: 飛ばした直後の字幕で、もう話し終えた先頭の単語を外す（外した単語はふつうの白のまま。残りの単語の音節は0から数え直す）
  const SYNC_SEEK_FRESH = 0.35; // 字幕が出てからこれ以内に飛んだときは、最初から声に合わせる
  const SYNC_SEEK_ALL = 0.85; // 字幕の長さのこれ以上たっていたら、全部出す
  const SYNC_LATE_FRESH = 1.0; // v3.27.0: 止まったあと（くるくる・一時停止）に出た字幕は、これ以上たっているときだけ途中からとみなす（字幕データの時刻の小さなずれで単語を外さないように）
  function skipWords(b, skip) {
    if (!skip) return b;
    const words = b.words.slice(skip);
    const base = words.length ? words[0].before : b.total;
    for (const w of words) w.before -= base;
    return { words, total: b.total - base };
  }

  // 単語の音節数のおおよそ
  function syllables(w) {
    w = w.toLowerCase().replace(/[’']/g, "");
    if (/^\d+$/.test(w)) return Math.max(1, w.length);
    let n = (w.match(/[aeiouy]+/g) || []).length;
    if (n > 1 && /[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w) && !/maybe$/.test(w)) n--; // maybe は2音節
    if (/[^aeiouy](ed)$/.test(w) && !/[td]ed$/.test(w) && n > 1) n--;
    return Math.max(1, n);
  }
  const SW_RE = /[A-Za-z0-9’']+(?:-[A-Za-z0-9’']+)*/g;
  // v3.27.0: 言いよどみ（uh・um など）。モデルは文字として聞き取りにくく、並び順どおりに合わせる処理がそこで止まって、
  // 後ろの単語を全部待たせていた（I've been, uh, you know, で I've のあと 1.5秒進まなかった。7本の記録でも、言いよどみの後ろの単語は
  // ±0.15秒以内 45%・0.5秒以上遅い 12.6%（ほかの単語は 54%・7.5%））。モデルには頼まず、次の単語と一緒に白くする
  const FILLER_RE = /^(uh|um|uhm|er|erm|ah|hmm|hm|mm|mhm)$/i;
  function buildWords(nodes) {
    const words = [];
    for (const node of nodes) {
      const text = node.nodeValue;
      // 話者名（"TOOMES:" など）や [笑い] (音) は話さないので数えない
      const skip = [];
      text.replace(/\[[^\]]*\]|\([^)]*\)|♪/g, (m0, i) => { skip.push([i, i + m0.length]); return m0; });
      text.replace(/(^|[\s-])([A-Z][A-Z0-9 .'’-]*):/g, (m0, p, name, i) => { skip.push([i + p.length, i + p.length + name.length + 1]); return m0; });
      SW_RE.lastIndex = 0;
      let m;
      while ((m = SW_RE.exec(text))) {
        const a = m.index, b = a + m[0].length;
        const silent = skip.some(([x, y]) => a >= x && b <= y);
        words.push({ node, start: a, end: b, syl: silent ? 0 : syllables(m[0]), filler: !silent && FILLER_RE.test(m[0]) });
      }
    }
    let c = 0;
    for (const w of words) { w.before = c; c += w.syl; }
    return { words, total: c };
  }

  // 声の分析：開始時刻 from から 動画の今の時刻 now までの 音節の山の数・声が出ているか
  let lastFloor = (() => { try { const v = parseFloat(sessionStorage.getItem("__subdictFloor")); return isFinite(v) ? v : null; } catch { return null; } })();
  function analyze(from, now) {
    // ノイズの大きさ（直近4秒の下から15%）
    const recent = [];
    for (let i = env.length - 1; i >= 0 && env[i].vt > now - 4; i--) if (env[i].vt <= now) recent.push(env[i].db);
    if (recent.length < 8) return null;
    recent.sort((x, y) => x - y);
    // 見始めたばかりで音のデータが少ないと、セリフの声まで「雑音」と数えてしまい、一言目が遅れる。
    // データが少ないうちは、前に測った雑音の大きさ（なければ一番小さい音）を使う
    let floor = recent[Math.floor(recent.length * 0.15)];
    if (recent.length >= 200) { lastFloor = floor; try { sessionStorage.setItem("__subdictFloor", String(floor)); } catch {} }
    else floor = Math.min(recent[0] + 2, lastFloor != null ? lastFloor : Infinity, floor);
    const thr = Math.max(floor + 8, -65);
    // 対象区間（少し前から）をなめらかにする
    const seg = env.filter((e) => e.vt >= from - 0.2 && e.vt <= now);
    if (!seg.length) return null;
    const sm = seg.map((_, i) => {
      let s = 0, n = 0;
      for (let k = Math.max(0, i - 1); k <= Math.min(seg.length - 1, i + 1); k++) { s += seg[k].db; n++; }
      return s / n;
    });
    let peaks = 0, lastPeak = -1, everVoiced = false, lastVoicedVt = -1, firstVoicedVt = null, onsetVt = null, quiet = 99, run = 0, onsetGap = 0, lastGap = 0, lastLen = 0, sustainedVt = null, runStart = null, runGap = false;
    for (let i = 0; i < sm.length; i++) {
      if (sm[i] > thr) {
        // v3.5.2: 声のかたまりの始まり。直前に 50ms 以上の静かな間があったか（字幕が出る前から続く音ではないか）
        if (run === 0) { runStart = seg[i].vt; runGap = quiet >= 5; }
        run++;
        if (seg[i].vt >= from) {
          everVoiced = true; if (firstVoicedVt == null) firstVoicedVt = seg[i].vt;
          // 60ms 以上続いた声で、字幕が出る少し前（0.1秒）より後に、間のあとで始まったものだけを話し始めとする
          if (run >= 6 && sustainedVt == null && runGap && runStart >= from - 0.1) sustainedVt = runStart;
        }
        if (quiet >= 15) { onsetVt = seg[i].vt; onsetGap = quiet * 0.01; lastGap = quiet * 0.01; lastLen = 0; } // 0.15秒以上の間のあとに声が出始めた時刻（v3.6.1: その前の間の長さも）
        lastLen += 0.01; // v3.6.3: 最後の声のかたまりの長さ（終わったあとも残す）
        quiet = 0; lastVoicedVt = seg[i].vt;
      } else { quiet++; run = 0; }
      if (seg[i].vt < from || i + 6 >= sm.length) continue; // 後ろ60msが来るまで山と決めない
      if (sm[i] <= thr) continue;
      let isMax = true;
      for (let k = Math.max(0, i - 6); k <= i + 6; k++) if (sm[k] > sm[i]) { isMax = false; break; }
      if (!isMax) continue;
      let lo = sm[i];
      for (let k = Math.max(0, i - 15); k < i; k++) lo = Math.min(lo, sm[k]);
      if (sm[i] - lo < 4 && lastPeak >= 0) continue; // 山がはっきりしない
      if (lastPeak >= 0 && i - lastPeak < 9) continue; // 90ms 以内の山は同じ音節
      peaks++; lastPeak = i;
    }
    const last = sm[sm.length - 1];
    const voicedNow = last > thr;
    const rising = voicedNow && (lastPeak < 0 || sm.length - 1 - lastPeak > 6) && last > sm[Math.max(0, sm.length - 4)] + 1;
    return { peaks, voicedNow, rising, everVoiced, firstVoicedVt, sustainedVt, onsetVt: quiet < 15 ? onsetVt : null, onsetGap: quiet < 15 && onsetVt != null ? onsetGap : 0, lastGap, lastLen, silentFor: lastVoicedVt < 0 ? Infinity : now - lastVoicedVt, floor, thr };
  }

  // ---- 表示（CSS Custom Highlight で文字の色だけ変える） ----
  const SYNC_CSS = `::highlight(subdict-future){color:transparent;-webkit-text-fill-color:transparent;text-shadow:none;}
::highlight(subdict-dim){color:rgba(255,255,255,.38);-webkit-text-fill-color:rgba(255,255,255,.38);}
::highlight(subdict-now){color:#c8f07a;-webkit-text-fill-color:#c8f07a;}
::highlight(subdict-dimsaved){color:rgba(185,232,106,.45);-webkit-text-fill-color:rgba(185,232,106,.45);}`;
  const syncRoots = new WeakSet();
  function ensureSyncCss(root) {
    if (syncRoots.has(root)) return;
    syncRoots.add(root);
    const st = document.createElement("style");
    st.textContent = SYNC_CSS;
    if (root === document) (document.head || document.documentElement).appendChild(st);
    else root.appendChild(st);
  }
  function rangeOf(w) {
    ensureSyncCss(w.node.getRootNode());
    return new StaticRange({ startContainer: w.node, startOffset: w.start, endContainer: w.node, endOffset: w.end });
  }
  let shownSig = "";
  function paintSync(words, done, mode) {
    const savedHl = canHighlight ? CSS.highlights.get(HL_NAME) : null;
    const sig = mode + ":" + done + ":" + words.length + ":" + (savedHl ? savedHl.size : 0) + ":" + (words[0] ? words[0].node.nodeValue : "");
    if (sig === shownSig) return;
    shownSig = sig;
    if (!canHighlight) return;
    ensureSyncCss(document);
    const fut = [], now = [];
    // 話者名などの数えない単語は、次の単語と一緒に出す
    for (let i = 0; i < words.length; i++) {
      if (i >= done) fut.push(rangeOf(words[i]));
      else if (i === done - 1) now.push(rangeOf(words[i]));
    }
    if (mode === "reveal") {
      const h = new Highlight(...fut); h.priority = 30; CSS.highlights.set("subdict-future", h);
      CSS.highlights.delete("subdict-dim"); CSS.highlights.delete("subdict-dimsaved");
      const n = new Highlight(); CSS.highlights.set("subdict-now", n);
    } else {
      const h = new Highlight(...fut); h.priority = 2; CSS.highlights.set("subdict-dim", h);
      CSS.highlights.delete("subdict-future");
      // 保存した単語は、話す前は薄い黄色、話したら黄色
      const ds = [];
      if (savedHl && savedHl.size) {
        const saved = [...savedHl];
        for (let i = done; i < words.length; i++) {
          const w = words[i];
          if (saved.some((r) => r.startContainer === w.node && r.startOffset < w.end && r.endOffset > w.start)) ds.push(rangeOf(w));
        }
      }
      const d2 = new Highlight(...ds); d2.priority = 11; CSS.highlights.set("subdict-dimsaved", d2);
      CSS.highlights.delete("subdict-now"); // 話した単語は元の白に戻るだけ
    }
  }
  function clearSync() {
    if (!shownSig) return;
    shownSig = "";
    try { ["subdict-future", "subdict-dim", "subdict-now", "subdict-dimsaved"].forEach((k) => CSS.highlights.delete(k)); } catch {}
  }

  let cur = null; // { id, src, from, words, total, all, done, al }
  let lastInfo = null, cueSeq = 0, modelStatus = null, lastAlign = null;
  // v3.25.0: モデルが「準備中」とはっきり分かっているとき（状態が届いていないときは今までどおり頼む）
  const modelNotReady = () => !!(settings.syncModel !== false && modelStatus && modelStatus.state && modelStatus.state !== "ready" && Date.now() - (modelStatus.at || 0) < 10 * 60 * 1000);
  // v3.25.0: モデルの返事がこれより遅れた字幕は「返事が遅い」として、ずれの記録を別にする（ミリ秒）
  const SYNC_SLOW_LAG = 700;
  const alignHist = [], cueHist = [];
  // ---- v3.2: ずれた瞬間の記録（Z キー）。診断ログの wordSync.zure に入る ----
  // 単語ごとに「モデルが聞き取った話し始め（said）」「白くした時刻（shown）」を、字幕が出た時刻からの秒で残す
  let prevDetail = null;
  const zureLog = [];
  // v3.25.0: 待ちの理由（読み込み中・モデルの準備中・モデルの返事が遅い）。精度の分析から外すのに使う
  function cueWait(c) {
    const stall = (c.stallMs || 0) + (c.stallFrom ? Date.now() - c.stallFrom : 0);
    const w = {};
    if (c.wasStalled) w.stall = stall;
    if (c.notReady) w.notReady = 1;
    if (c.lagMax != null) { w.lag = c.lagMax; w.ms = Math.round(c.msMax || 0); }
    if (c.slowN) w.slow = c.slowN;
    return w;
  }
  function cueDetail(c) {
    if (!c) return null;
    const v = sVid();
    return {
      id: c.id, text: c.src.replace(/\n/g, " / ").slice(0, 120), sec: v ? +(v.currentTime - c.from).toFixed(2) : null,
      ct: c.ct ? [+(c.ct.start - c.from).toFixed(2), +(c.ct.end - c.from).toFixed(2)] : null,
      all: !!c.all, voice: c.voiceRel != null ? c.voiceRel : null, wait: cueWait(c),
      model: c.al ? { words: c.al.reachedWords, tok: c.al.reachedTok + "/" + c.al.totalTok } : (c.sent ? "結果なし" : "使っていない"),
      words: c.words.map((w, i) => ({ w: w.node.nodeValue.slice(w.start, w.end), syl: w.syl, said: c.saidRel ? c.saidRel[i] : null, shown: c.revealAt && c.revealAt[i] != null ? c.revealAt[i] : null, by: c.revealBy && c.revealBy[i] || null })),
      // v3.6.4: 再現テスト用。字幕が出る0.3秒前から今までの音の大きさ（0.01秒ごと・dB）と、モデルの結果の記録
      replay: (() => {
        try {
          const seg = env.filter((e) => e.vt >= c.from - 0.3 && e.vt <= (v ? v.currentTime : Infinity));
          // v3.8.0: 声らしさ（Silero VAD）。vp = [[字幕が出た時刻からの秒（その32ミリ秒の終わり）, 声らしさ], ...]
          const vps = vpEnv.filter((e) => e.vt >= c.from - 0.3 && e.vt <= (v ? v.currentTime : Infinity));
          return { t0: seg.length ? +(seg[0].vt - c.from).toFixed(2) : null, db: seg.map((e) => Math.round(e.db)), thr: lastInfo ? +lastInfo.thr.toFixed(1) : null, model: c.alLog || [],
            vp: vps.map((e) => [+(e.vt - c.from).toFixed(3), e.p]),
            // v3.21.0: 声らしさ その2（TEN VAD）。10ミリ秒ごとなので、つながっている部分ごとに [始まりの秒（その10ミリ秒の終わり）, [声らしさ×100, …]]
            tv: (() => {
              const out = []; let cur = null, last = null;
              for (const e of tvEnv) {
                if (e.vt < c.from - 0.3 || e.vt > (v ? v.currentTime : Infinity)) continue;
                if (!cur || e.vt - last > 0.015 || e.vt - last < 0.005) { cur = [+(e.vt - c.from).toFixed(3), []]; out.push(cur); }
                cur[1].push(Math.round(e.p * 100)); last = e.vt;
              }
              return out;
            })(),
            tvLag: tenLagMed() }; // v3.22.0: TEN VAD が届くまでの遅れ（ミリ秒、真ん中）。再生で同じ遅れにするため
        } catch { return null; }
      })()
    };
  }
  function zureToast() {
    try {
      ensureUI(); attachHost();
      const d = document.createElement("div");
      d.textContent = "ずれを記録しました（診断ログに入ります）";
      d.style.cssText = "position:fixed;left:50%;top:12%;transform:translateX(-50%);z-index:2147483647;background:rgba(20,22,28,.88);color:#fff;font:600 15px/1.4 system-ui,sans-serif;padding:8px 16px;border:1px solid #8cc63f;border-radius:999px;pointer-events:none;transition:opacity .3s";
      shadow.appendChild(d);
      setTimeout(() => { d.style.opacity = "0"; }, 1200);
      setTimeout(() => d.remove(), 1600);
    } catch {}
  }
  // v3.25.0: 拡張機能がオフにされたり入れ直されたりすると、開いたままのページの拡張機能はつながりが切れて動かなくなる。
  // それに気づいたら、ずれの記録と同じ形の表示で ⌘R（読み込み直し）を案内する（1回だけ・少し長めに出す）
  let orphanShown = false;
  const orphanTimer = setInterval(() => {
    let alive = false;
    try { alive = !!(chrome.runtime && chrome.runtime.id); } catch {}
    if (alive || orphanShown) return;
    orphanShown = true; clearInterval(orphanTimer);
    if (window !== window.top) return;
    try {
      ensureUI(); attachHost();
      const d = document.createElement("div");
      d.textContent = "SubBleatが止められたか、入れ直されました。使うときは ⌘R でページを読み込み直してください";
      d.style.cssText = "position:fixed;left:50%;top:12%;transform:translateX(-50%);z-index:2147483647;background:rgba(20,22,28,.88);color:#fff;font:600 15px/1.4 system-ui,sans-serif;padding:8px 16px;border:1px solid #8cc63f;border-radius:999px;pointer-events:none;transition:opacity .3s";
      shadow.appendChild(d);
      setTimeout(() => { d.style.opacity = "0"; }, 6000);
      setTimeout(() => d.remove(), 6400);
    } catch {}
  }, 2000);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "z" && e.key !== "Z") return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const t = (e.composedPath && e.composedPath()[0]) || e.target; // 単語帳の検索欄（shadow の中）で打った z も除く
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""))) return;
    if (!settings.enabled || !settings.wordSync || settings.wordSync === "off") return;
    if (window !== window.top && !cur) return; // 字幕がないフレームでは記録しない
    zureLog.push({ at: new Date().toLocaleTimeString(), now: cueDetail(cur), prev: prevDetail });
    if (zureLog.length > 10) zureLog.shift();
    zureToast();
  }, true);
  // v3.2.6: タブから離れたら（見えなくなったら）すぐにモデルを休ませる。
  // 見えないあいだは表示の処理（syncTick）が止まるので、ここで知らせる。戻ったら syncTick が再開を知らせる
  document.addEventListener("visibilitychange", () => {
    if (!cur || !cur.sent) return;
    const v = sVid();
    const hold = document.hidden || !!(v && v.paused);
    if (cur.held === hold) return;
    cur.held = hold;
    try { chrome.runtime.sendMessage({ type: "alignHold", cueId: cur.id, hold }).catch(() => {}); } catch {}
  });
  // v3.25.0: 止まっていた時間（一時停止・読み込み中）は差し引く
  const vtOf = (v, epoch) => { const now = Date.now(); return v.currentTime - ((now - epoch - frozenBetween(epoch, now)) / 1000) * (v.playbackRate || 1); };
  // v3.7.0: 字幕が変わるたびに、再現用の記録を自動で残す（音声とモデルを使った字幕だけ。最新 SYNC_AUTO_MAX 個）。
  // ポップアップの「再現用の記録をコピー」で取り出し、作業側で前の版と今の版を数字で比べる
  const autoLog = [];
  function endCue() {
    if (cur) { try { prevDetail = cueDetail(cur); } catch {} }
    if (cur && prevDetail && cur.sent && !cur.all && !cur.skip && cur.alLog && cur.alLog.length && prevDetail.replay && prevDetail.replay.db.length) {
      autoLog.push(prevDetail);
      if (autoLog.length > SYNC_AUTO_MAX) autoLog.shift();
    }
    if (cur) { cueHist.push({ w: cur.words.length, done: cur.done, al: cur.al ? cur.al.reachedWords : null, ct: !!cur.ct, sec: +((sVid() ? sVid().currentTime : 0) - cur.from).toFixed(1), wait: cueWait(cur) }); if (cueHist.length > 15) cueHist.shift(); }
    // v3.13.0: ずれを自動で測る用に、白くした時刻を残しておく（答えは字幕が消えたあと offscreen から alignRef で届く）
    let evalOk = false;
    if (cur && cur.sent) {
      const v0 = sVid();
      evalOk = !cur.all && !cur.skip && !cur.wasPaused && !cur.wasSeeked && !cur.noAudioShown && (!v0 || (v0.playbackRate || 1) === 1) && cur.revealAt.some((x) => x != null);
      // v3.25.0: 読み込み中・モデルの準備中があった字幕は、ずれを測らない（判定器のずれではないので）。外した数は数える
      if (evalOk && (cur.wasStalled || cur.notReady)) { evalOk = false; evalWaitSkip(cur.wasStalled ? "stall" : "notReady"); }
      if (evalOk) {
        evalCues.set(cur.id, { slow: (cur.slowN || 0) > 0, from: cur.from, revealAt: cur.revealAt.slice(), revealBy: cur.revealBy.slice(), words: cur.words.map((w) => ({ t: w.node.nodeValue.slice(w.start, w.end), syl: w.syl })), src: cur.src.replace(/\n/g, " / ").slice(0, 100), kind: ((modelStatus && modelStatus.model) || "base") + (modelStatus && modelStatus.dn ? "+dn" : "") + " " + chrome.runtime.getManifest().version, at: Date.now() });
        for (const k of evalCues.keys()) { if (evalCues.size <= 12) break; evalCues.delete(k); }
      }
    }
    if (cur && cur.sent) { try { chrome.runtime.sendMessage({ type: "alignEnd", cueId: cur.id, ok: evalOk }).catch(() => {}); } catch {} }
    cur = null;
  }
  // ---- v3.13.0: ずれを自動で測る（Z キーの代わり） ----
  // 答え（大きいモデルが字幕の音声全部を聞き直して求めた、各単語の話し始め）と、白くした時刻の差を単語ごとに記録する。
  // 差 = 白くした時刻 − 話し始め（プラス＝遅い、マイナス＝早い）。モデルごと（base / large）に storage.local の syncEval へ。ポップアップで見る
  const evalCues = new Map();
  let evalBuf = null, evalSaveT = 0;
  const EVAL_KEEP = 1500, EVAL_MIN_CONF = -2.5;
  async function evalLoad() {
    if (evalBuf) return evalBuf;
    try { const r = await chrome.storage.local.get({ syncEval: {} }); evalBuf = r.syncEval || {}; } catch { evalBuf = {}; }
    return evalBuf;
  }
  async function evalGot(m) {
    // v3.13.2: 再現用の記録（autoLog）にも答え（各単語の話し始め。字幕が出た時刻からの秒）を付ける。作業側で、記録を再生して値を調べるのに使う
    try {
      const d = autoLog.find((x) => x && x.id === m.cueId);
      if (d) {
        d.ref = m.wordRel; d.refOk = !!m.complete; d.refConf = m.conf;
        // v3.15.0: 判定器の学習用に、拡張機能の保存場所（storage.local の trainLog）にもためる（ページを開き直しても消えない）
        if (d.refOk && d.replay && Array.isArray(d.replay.model) && d.replay.model.some((x) => x.pp)) trainSave(d);
      }
    } catch {}
    const rec = evalCues.get(m.cueId);
    if (!rec) return;
    evalCues.delete(m.cueId);
    const all = await evalLoad();
    const S0 = all[rec.kind] || (all[rec.kind] = { errs: [], cues: 0, skipped: 0, worst: [] });
    // v3.25.0: モデルの返事が遅かった字幕は、ふつうの記録（errs）に混ぜず、別の記録（slow）にためる
    const S = rec.slow ? (S0.slow || (S0.slow = { errs: [], cues: 0, skipped: 0, worst: [] })) : S0;
    if (!m.complete || (m.conf != null && m.conf < EVAL_MIN_CONF) || !Array.isArray(m.wordRel)) { S.skipped++; evalSave(); return; }
    let first = true, n = 0;
    rec.words.forEach((w, i) => {
      if (!w.syl) return;
      const shown = rec.revealAt[i], said = m.wordRel[i];
      if (shown == null || said == null) { first = false; return; }
      const e = +(shown - said).toFixed(3);
      S.errs.push([e, first ? 1 : 0, rec.revealBy[i] || ""]);
      if (Math.abs(e) > 0.3) { S.worst.push({ at: new Date().toLocaleTimeString(), w: w.t, e, by: rec.revealBy[i] || "", first: first ? 1 : 0, text: rec.src }); if (S.worst.length > 30) S.worst.shift(); }
      first = false; n++;
    });
    if (S.errs.length > EVAL_KEEP) S.errs.splice(0, S.errs.length - EVAL_KEEP);
    if (n) S.cues++;
    S.refMs = m.ms; S.dropped = m.dropped; S.updated = Date.now();
    evalSave();
  }
  // v3.15.0: 学習用の記録をためる（5秒ごとにまとめて保存。最新 TRAIN_MAX 字幕まで）
  // v3.26.0: 映画1本がまるごと残るように 5000字幕まで（約3本）にした。全部を読み書きすると重いので、
  // 新しい分だけを小分けの入れ物（trainC_…）に足し、目次（trainIdx）に並べる。古い入れ物から消す。前の版の trainLog はポップアップで一緒に保存する
  const TRAIN_MAX = 5000, trainQ = [];
  let trainT = 0;
  function trainSave(d) {
    trainQ.push({ ...d, title: pageTitle().slice(0, 60), ver: chrome.runtime.getManifest().version, dn: !!(modelStatus && modelStatus.dn), at: Date.now() });
    clearTimeout(trainT);
    trainT = setTimeout(async () => {
      const add = trainQ.splice(0);
      if (!add.length) return;
      try {
        const key = "trainC_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
        await chrome.storage.local.set({ [key]: add });
        const { trainIdx = [] } = await chrome.storage.local.get({ trainIdx: [] });
        trainIdx.push({ k: key, n: add.length, title: add[0].title || "", at: Date.now() });
        let total = trainIdx.reduce((s, x) => s + x.n, 0);
        const drop = [];
        while (trainIdx.length > 1 && total - trainIdx[0].n >= TRAIN_MAX) { const x = trainIdx.shift(); total -= x.n; drop.push(x.k); }
        await chrome.storage.local.set({ trainIdx });
        if (drop.length) await chrome.storage.local.remove(drop);
      } catch {}
    }, 5000);
  }
  // v3.25.0: 待ちの理由でずれを測らなかった字幕の数（いまのモデル・版ごと）
  async function evalWaitSkip(why) {
    try {
      const all = await evalLoad();
      const kind = ((modelStatus && modelStatus.model) || "base") + (modelStatus && modelStatus.dn ? "+dn" : "") + " " + chrome.runtime.getManifest().version;
      const S = all[kind] || (all[kind] = { errs: [], cues: 0, skipped: 0, worst: [] });
      S.wait = S.wait || {}; S.wait[why] = (S.wait[why] || 0) + 1;
      evalSave();
    } catch {}
  }
  function evalSave() {
    clearTimeout(evalSaveT);
    evalSaveT = setTimeout(() => { try { chrome.storage.local.set({ syncEval: evalBuf }); } catch {} }, 1500);
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.syncEval && !(ch.syncEval.newValue && Object.keys(ch.syncEval.newValue).length)) evalBuf = {}; }); // ポップアップで消したとき
  } catch {}

  function syncTick() {
    const mode = settings.enabled ? settings.wordSync : "off";
    if (!mode || mode === "off") { endCue(); clearSync(); showMicNote(false); return; }
    const v = sVid();
    const stalledNow = trackFrozen(); // v3.25.0: 読み込み中（くるくる）か
    const nodes = currentEnglishNodes();
    const src = nodes.map((n) => n.nodeValue).join("\n");
    if (!v || !nodes.length || !src.trim()) {
      // v3.38.1: 動画がない・止まっている・字幕が5秒以上出ていないときは、案内を消す（今までは出たまま残った）
      // 短い切れ目では消さない（行のたびに点滅しないように）
      showMicNote(micShown && !!v && !v.paused && Date.now() - lastSubAt < 5000);
      // v3.27.0: 読み込み中（くるくる）・一時停止の間（と戻った直後）に Disney+ が字幕を消して出し直すことがある。
      // 今までは「字幕が終わった」として状態を捨て、出し直された字幕を「いま出たばかり」として頭から聞き取ろうとしたので、
      // モデルが文の頭を見つけられず、次の字幕まで白くならなかった。止まっている間は捨てずに待つ（同じ文が戻れば続きから）
      if (cur && v && (stalledNow || v.paused || frozenRecent(1500))) {
        if (!cur.hiddenFrozen) { cur.hiddenFrozen = true; log("sync: 止まっている間に字幕が消えた → 状態を保って待つ"); }
        return;
      }
      endCue(); clearSync(); return;
    }
    lastSubAt = Date.now();
    if (!cur || cur.src !== src || cur.words.some((w) => !w.node.isConnected)) {
      const same = cur && cur.src === src; // 文は同じで部品だけ作り直された
      // v3.35.2: 文字の部品が新しくなったら必ず塗り直す（同じ文・同じ進み具合だと「変化なし」とみなして、
      // 薄くする指定が古い文字に残り、字幕が全部白くなっていた。Netflix は同じ字幕をよく作り直す）
      if (shownSig) shownSig = "repaint";
      const b = buildWords(nodes);
      const ytTimed = ytOverlayOn() && nodes.every((x) => ytOv.contains(x)); // v3.28.0: YouTube の自動字幕を拡張機能が出している
      if (same) {
        const sb = skipWords(b, cur.skip || 0);
        cur.words = sb.words; cur.total = sb.total;
      } else {
        endCue();
        let ct = null;
        try {
          const norms = nodes.map((x) => x.nodeValue.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()).filter(Boolean);
          ct = window.__subdictCueTimes ? window.__subdictCueTimes(norms) : null;
        } catch { ct = null; }
        // v3.37.2: Prime Video で字幕の時刻が今の再生位置から大きく離れていたら、時刻合わせが古い → 使わずに測り直す
        if (IS_PV && ct && Math.abs(v.currentTime - ct.start) > 20) {
          log("sync: 字幕の時刻が " + (v.currentTime - ct.start).toFixed(1) + " 秒ずれている → 測り直す");
          ct = null;
          if (window.__subdictResetTextOffs) window.__subdictResetTextOffs();
        }
        // v3.10.4: 飛ばした直後に出た字幕。字幕データの時刻が分かれば、もう話し終えた単語だけ白く出し、残りは声に合わせる
        // （今までは全部白く出していたので、飛ばしたあとの最初の字幕が、ふつうの白い字幕になっていた）
        let all = false, skip = 0;
        // v3.27.0: 飛ばした直後だけでなく、止まったあと（くるくる・一時停止）と、字幕の途中で音声が届いたとき（lateStartAt）も同じにする
        const lateStart = Date.now() - lateStartAt < 400 || frozenRecent(3000);
        if (!ytTimed && (Date.now() - lastSeekedAt < 400 || lateStart)) {
          const lead = ct ? v.currentTime - ct.start : null; // 字幕が出てから、もう何秒たっているか
          if (lateStart && lead != null && lead > SYNC_LATE_FRESH) log("sync: 途中から始まった字幕（" + lead.toFixed(2) + "秒たっている）→ 話し終えた単語を外す");
          if (lead == null) { if (!lateStart || Date.now() - lastSeekedAt < 400 || Date.now() - lateStartAt < 400) all = true; } // 字幕データの時刻が分からないときは今までどおり（止まったあとで時刻が分からないときは頭から合わせる）
          else if (lead > (Date.now() - lastSeekedAt < 400 || Date.now() - lateStartAt < 400 ? SYNC_SEEK_FRESH : SYNC_LATE_FRESH)) {
            const f = lead / Math.max(0.5, ct.end - ct.start); // 話し終えたおおよその割合
            if (f >= SYNC_SEEK_ALL) all = true;
            else for (const w of b.words) { if (w.syl && w.before + w.syl / 2 <= f * b.total) skip = b.words.indexOf(w) + 1; }
          }
        }
        const sb = skipWords(b, skip);
        if (skip && !sb.words.some((w) => w.syl)) { all = true; skip = 0; }
        const sb2 = skip ? sb : b;
        cur = {
          id: ++cueSeq, src, words: sb2.words, total: sb2.total, from: v.currentTime, done: 0, al: null, sent: false, revealAt: [], revealBy: [], alLog: [], bornAt: performance.now(),
          all, skip
        };
        // 話し終えた単語を飛ばしたときは、残りの長さで締め切りを決める（字幕が消える時刻は同じ）
        cur.ct = ct && skip ? { start: v.currentTime, end: ct.end } : ct;
        // v3.25.0: モデルの準備（ダウンロード・読み込み）がまだなら、この字幕は音の大きさだけで進める（待ちの理由として記録）
        if (modelNotReady()) cur.notReady = true;
        // 音声認識モデルに、この字幕の単語がいつ話されたかを調べてもらう
        if (!ytTimed && !cur.all && !modelNotReady() && Date.now() - lastAudioAt < 1500 && settings.syncModel !== false) {
          cur.sent = true;
          try {
            chrome.runtime.sendMessage({ type: "alignCue", cueId: cur.id, startEpoch: Date.now(),
              words: cur.words.map((w) => (w.syl && !w.filler ? w.node.nodeValue.slice(w.start, w.end) : null)) }).catch(() => {});
          } catch {}
        }
      }
    }
    // v3.28.0: YouTube の自動字幕を拡張機能が出しているときは、字幕データの単語の時刻で白くする（音声・モデル・ショートカットは要らない）
    if (ytOverlayOn() && cur.words.length && cur.words.every((w) => ytOv.contains(w.node))) {
      cur.timed = true;
      const now = v.currentTime;
      let n = 0;
      for (let i = 0; i < cur.words.length; i++) { const t = ytTimeAt(cur.words[i].node, cur.words[i].start); if (t != null && t <= now + YT_LEAD) n = i + 1; }
      while (n > 0 && n < cur.words.length && cur.words[n].syl === 0 && cur.words[n - 1].syl === 0) n++;
      const done = Math.max(cur.done, n);
      for (let i = cur.done; i < done; i++) { cur.revealAt[i] = +(now - cur.from).toFixed(2); cur.revealBy[i] = "yt"; }
      cur.done = done;
      paintSync(cur.words, done, mode);
      showMicNote(false);
      return;
    }
    // 字幕が出たときにまだ音声が届いていなかった（タブを開き直した直後など）場合は、届いた時点でモデルに頼む
    if (!cur.sent && !cur.all && !modelNotReady() && Date.now() - lastAudioAt < 1500 && settings.syncModel !== false) {
      cur.sent = true;
      try {
        chrome.runtime.sendMessage({ type: "alignCue", cueId: cur.id, startEpoch: Date.now() - Math.max(0, v.currentTime - cur.from) * 1000 / (v.playbackRate || 1),
          words: cur.words.map((w) => (w.syl && !w.filler ? w.node.nodeValue.slice(w.start, w.end) : null)) }).catch(() => {});
      } catch {}
    }
    let done = cur.done;
    if (cur.all) done = cur.words.length;
    else {
      const now = v.currentTime;
      const elapsed = Math.max(0, now - cur.from);
      const useAudio = Date.now() - lastAudioAt < 1500;
      let n = 0;
      if (!useAudio) {
        // 音声が使えないときは、当てずっぽうで進めず、全部出す（話していないのに出る／遅れるのを防ぐ）
        // ただし「出した」とは記録しない。字幕が出た直後に音声が届けば、そこから声に合わせられるように
        n = cur.words.length;
        cur.noAudioShown = true;
      } else if (cur.noAudioShown && elapsed > 0.6) {
        // 字幕の途中から音声が届いた（ショートカットを押した直後など）
        // v3.27.0: 今までは「もう全部出ているので、そのまま」にしていた。字幕をいったん閉じて作り直し、
        // 字幕データの時刻から話し終えた単語を外して、残りを声に合わせる（時刻が分からなければ今までどおり全部出す）
        if (!cur.lateTried) { cur.lateTried = true; lateStartAt = Date.now(); endCue(); return; }
        n = cur.words.length;
        cur.all = true;
      } else {
        cur.noAudioShown = false; // 字幕が出てすぐに音声が届いた：ここから声に合わせる
        const info = analyze(cur.from, now);
        lastInfo = info;
        n = planReveal(cur, v, now, info);
      }
      // 話者名など（話さない単語）は、次の単語と一緒に出す
      while (n > 0 && n < cur.words.length && cur.words[n].syl === 0 && cur.words[n - 1].syl === 0) n++;
      // 一度出した単語は消さない。声に合わせているときは、1語ずつ間をあけて白くする（まとめて白くしない）
      // v3.35.3: Netflix の締め切りは、予定の時刻（nfTailFloor）に遅れないように、そのまま出す
      done = useAudio && !cur.all && !(IS_NF && cur.rule === "end") ? paceReveal(cur, n) : Math.max(cur.done, n);
      if (!useAudio) { cur.done = 0; paintSync(cur.words, cur.words.length, mode); showMicNote(!v.paused && Date.now() - lastAudioAt > 3000); return; } // v3.33.2: ここで抜けると案内が出なかった
      // v3.5.0: 字幕が出た直後の一瞬は、必ず薄いまま見せる（最初の単語が最初から白く見えないように）
      if (cur.done === 0 && done > 0 && performance.now() - cur.bornAt < SYNC_FIRST_HOLD_MS) done = 0;
      if (v.paused || stalledNow) done = cur.done; // v3.25.0: 読み込み中も進めない（だれも話していない）
    }
    if (v.paused) cur.wasPaused = true;
    // v3.25.0: 読み込み中だった時間を字幕ごとに記録する（待ちの理由。ずれの記録・学習から外す）
    if (stalledNow) { cur.wasStalled = true; if (!cur.stallFrom) cur.stallFrom = Date.now(); }
    else if (cur.stallFrom) { cur.stallMs = (cur.stallMs || 0) + Date.now() - cur.stallFrom; cur.stallFrom = 0; }
    if (lastSeekedAt > 0 && performance.now() - cur.bornAt > 50 && Date.now() - lastSeekedAt < performance.now() - cur.bornAt) cur.wasSeeked = true;
    if (cur.revealAt) for (let i = cur.done; i < done; i++) { cur.revealAt[i] = +(v.currentTime - cur.from).toFixed(2); cur.revealBy[i] = cur.all ? "all" : cur.rule || "?"; } // 白くした時刻と理由（ずれの記録用）
    cur.done = done;
    const hold = v.paused || document.hidden || stalledNow; // v3.25.0: 読み込み中もモデルを休ませる
    if (cur.sent && cur.held !== hold) {
      cur.held = hold;
      try { chrome.runtime.sendMessage({ type: "alignHold", cueId: cur.id, hold }).catch(() => {}); } catch {}
    }
    paintSync(cur.words, done, mode);
    showMicNote(!v.paused && Date.now() - lastAudioAt > 3000);
  }
  try {
    chrome.runtime.onMessage.addListener((m, _s, send) => {
      if (m && m.type === "getReplay") {
        if (window !== window.top) return;
        send({ title: (document.title || "").slice(0, 80), cues: autoLog });
        return;
      }
    });
  } catch {}
  try {
    chrome.runtime.onMessage.addListener((m) => {
      if (!m) return;
      if (m.type === "align") {
        lastAlign = { reachedWords: m.reachedWords, reachedTok: m.reachedTok, totalTok: m.totalTok, ms: m.ms, lagMs: Date.now() - m.audioEnd };
        alignHist.push([m.reachedWords, m.ms, Date.now() - m.audioEnd, cur && cur.id === m.cueId ? cur.words.length : -1]); if (alignHist.length > 30) alignHist.shift();
        if (cur && cur.id === m.cueId) {
          // v3.25.0: 返事の遅れ（その結果の音の終わりから届くまで）と計算時間の最大を字幕ごとに覚える（待ちの理由）
          try { const lag = Date.now() - m.audioEnd; cur.lagMax = Math.max(cur.lagMax || 0, lag); cur.msMax = Math.max(cur.msMax || 0, m.ms || 0); if (lag > SYNC_SLOW_LAG) cur.slowN = (cur.slowN || 0) + 1; } catch {}
          // 古い結果で戻らないように
          if (!cur.al || m.audioEnd >= cur.al.audioEnd) {
            // モデルが聞き取れた単語が増えた時刻（止まっているかどうかの判断に使う）
            if (!cur.al || m.reachedWords > cur.al.reachedWords) cur.alProgAt = Date.now();
            cur.al = { ...m, recvAt: Date.now() };
            // v3.16.0: 判定器用に、各フレームの点数をためる（動画の時刻。学習のときと同じく、フレームの真ん中＋0.01秒）
            try { const v0 = sVid(); if (v0 && m.post && Array.isArray(m.post.p)) { const t0 = vtOf(v0, m.post.t0); cur.post = cur.post || []; m.post.p.forEach((row, k2) => cur.post.push({ ft: t0 + 0.02 * k2 + 0.01, row })); if (cur.post.length > 1500) cur.post.splice(0, cur.post.length - 1500); } } catch {}
            // v3.6.4: 再現テスト用に、結果が届いた時刻・モデルが聞き終わった位置・単語の時刻を残す（字幕が出た時刻からの秒）
            try {
              const v = sVid();
              if (v && cur.alLog && cur.alLog.length < 120) cur.alLog.push({
                r: +(v.currentTime - cur.from).toFixed(2), ae: +(vtOf(v, m.audioEnd) - cur.from).toFixed(2),
                w: Array.isArray(m.wordTimes) ? m.wordTimes.map((ep) => (ep == null ? null : +(vtOf(v, ep) - cur.from).toFixed(2))) : null,
                // v3.15.0: 判定器の学習用（各フレームの空白・区切り・各単語の最初の文字の確率と、単語ごとの確かさ）
                ...(m.post ? { pt: +(vtOf(v, m.post.t0) - cur.from).toFixed(3), pp: m.post.p } : {}), ...(m.wc ? { wc: m.wc } : {})
              });
            } catch {}
          }
        }
      }
      if (m.type === "modelStatus") modelStatus = m.status;
      if (m.type === "alignRef") evalGot(m);
      if (m.type === "audioStarted") {
        micError(""); showMicNote(false);
        // ショートカットで音声を使い始めたときも、「しない」なら「薄く出して話した単語から白く」にする
        if (settings.wordSync === "off") { settings.wordSync = "color"; try { chrome.storage.sync.set({ wordSync: "color" }); } catch {} }
      }
      if (m.type === "audioError") { showMicNote(true); micError("ショートカットキーで始められませんでした：" + m.error); }
    });
  } catch {}
  // ---- 音声が使われていないときに、画面の左下に「カラオケ字幕」の案内を出す ----
  let micShown = false, micClosedAt = 0, micWired = false, lastSubAt = 0;
  function showMicNote(on) {
    if (on && Date.now() - micClosedAt < 10 * 60 * 1000) on = false; // ✕で閉じたら10分は出さない
    // v3.38.1: YouTube は視聴ページだけ。自動でカラオケにできる動画（単語の時刻がある）では出さない
    if (on && IS_YT && (location.pathname !== "/watch" || (window.__subdictYtHasWords && window.__subdictYtHasWords()))) on = false;
    if (on === micShown) return;
    micShown = on;
    if (on) { ensureUI(); attachHost(); }
    if (!shadow) return;
    const el = shadow.querySelector(".micnote");
    if (!el) return;
    if (!micWired) {
      micWired = true;
      const stop = (e) => { e.stopPropagation(); };
      ["pointerdown", "mousedown", "mouseup", "click", "dblclick"].forEach((t) => el.addEventListener(t, stop));
      el.querySelector(".micx").addEventListener("click", (e) => { e.preventDefault(); micClosedAt = Date.now(); showMicNote(false); });
    }
    if (on) { sbIconPaint(el.querySelector(".micico"), true); micKeys(el.querySelector(".mictip")); }
    if (IS_NF) el.style.bottom = "110px"; // Netflix は左下に音量と ON/OFF ボタンがあるので、その上に出す
    el.style.display = on ? "block" : "none";
  }
  // Chrome に設定されているショートカットキーを読んで、キーの絵にして出す（chrome://extensions/shortcuts で変えても合う）
  async function micKeys(tip) {
    let key = "";
    try { const r = await chrome.runtime.sendMessage({ type: "getShortcut" }); key = (r && r.key) || ""; } catch {}
    const parts = key.split("+").flatMap((p) => p.match(/[⌘⌥⇧⌃]|[^⌘⌥⇧⌃]+/g) || []);
    tip.textContent = "";
    for (const k of parts) { const c = document.createElement("kbd"); c.textContent = k; tip.appendChild(c); }
    tip.appendChild(document.createTextNode(parts.length ? " でカラオケ字幕にする" : "カラオケ字幕にするには、chrome://extensions/shortcuts でキーを設定"));
  }
  function micError(t) { try { shadow.querySelector(".micerr").textContent = t || ""; } catch {} }

  // 画面共有のしくみ（このタブを共有）で音声を取り込む。Chrome が確認を出すので「共有」を押してもらう
  let dispStream = null, dispCtx = null;
  async function startDisplayAudio() {
    micError("");
    try {
      if (dispStream) { dispStream.getTracks().forEach((t) => t.stop()); dispStream = null; }
      const st = await navigator.mediaDevices.getDisplayMedia({
        video: true, audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        preferCurrentTab: true, selfBrowserSurface: "include", surfaceSwitching: "exclude", systemAudio: "exclude"
      });
      const at = st.getAudioTracks()[0];
      if (!at) { st.getTracks().forEach((t) => t.stop()); throw new Error("音声が共有されませんでした。共有の画面で「音声も共有」をオンにしてください"); }
      st.getVideoTracks().forEach((t) => { t.enabled = false; });
      dispStream = st;
      const r = await chrome.runtime.sendMessage({ type: "externalAudioStart", useModel: settings.syncModel !== false });
      if (r && r.error) throw new Error(r.error);
      if (settings.wordSync === "off") { settings.wordSync = "color"; try { chrome.storage.sync.set({ wordSync: "color" }); } catch {} }
      // 10ミリ秒ごとの声の大きさ（すぐ反応する用）と、16kHz の音声（モデル用）を作る
      const c = dispCtx = new AudioContext();
      const src = c.createMediaStreamSource(st);
      const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 250;
      const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3500;
      const aa = c.createBiquadFilter(); aa.type = "lowpass"; aa.frequency.value = 7000;
      const merge = c.createChannelMerger(2);
      src.connect(hp); hp.connect(lp); lp.connect(merge, 0, 0);
      src.connect(aa); aa.connect(merge, 0, 1);
      const sp = c.createScriptProcessor(2048, 2, 1);
      merge.connect(sp);
      const mute = c.createGain(); mute.gain.value = 0; sp.connect(mute); mute.connect(c.destination);
      const fsz = Math.round(c.sampleRate / 100), ratio = c.sampleRate / 16000;
      let n = 0, sum = 0, frames = [], acc = 0, an = 0, pos = 0, pcm = [];
      sp.onaudioprocess = (ev) => {
        const vb = ev.inputBuffer.getChannelData(0), wb = ev.inputBuffer.getChannelData(1);
        const endEpoch = Date.now(); // このかたまりの終わり（共有の音声はタブの音とほぼ同時）
        for (let i = 0; i < vb.length; i++) {
          sum += vb[i] * vb[i];
          if (++n >= fsz) { frames.push(Math.round(10 * Math.log10(sum / n + 1e-12) * 10) / 10); n = 0; sum = 0; }
          acc += wb[i]; an++; pos += 1;
          if (pos >= ratio) { pos -= ratio; pcm.push(acc / an); acc = 0; an = 0; }
        }
        if (frames.length) { feedAudio(endEpoch, frames); frames = []; }
        if (pcm.length >= 1600) {
          const b = new Uint8Array(pcm.length * 2);
          for (let i = 0; i < pcm.length; i++) { let v = Math.max(-1, Math.min(1, pcm[i])) * 32767 | 0; if (v < 0) v += 65536; b[2 * i] = v & 255; b[2 * i + 1] = v >> 8; }
          let bin = ""; for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
          try { chrome.runtime.sendMessage({ type: "pcmIn", t: endEpoch, pcm: btoa(bin) }).catch(() => {}); } catch {}
          pcm = [];
        }
      };
      at.addEventListener("ended", () => { try { c.close(); } catch {} dispCtx = null; dispStream = null; });
      showMicNote(false);
    } catch (e) {
      const msg = String(e && e.message || e);
      micError(/Permission|NotAllowed|denied/i.test(msg) ? "共有がキャンセルされました。ショートカットキーでも始められます。" : "うまく始められませんでした：" + msg);
    }
  }

  // ---- 単語を出す予定時刻を立てて、なめらかに出す ----
  //  ・モデルが「この単語はこの時刻に話し始めた」と分かった単語は、その時刻
  //  ・まだ分からない単語は、字幕が消える時刻（字幕データ）までに、音節の数に比例して並べる
  //  ・モデルの結果が届くたびに、残りの単語の予定を立て直す
  function planReveal(c, v, now, info) {
    // v3.37.2: Prime Video だけ、0.05秒だけ先回りする（記録で全体に遅れていた）
    const n = planRevealBase(c, v, IS_PV ? now + 0.05 : now, info);
    if (!IS_NF) return n;
    const floor = nfTailFloor(c, now);
    if (floor > n) { c.rule = "end"; return floor; }
    return n;
  }
  // v3.36.2: Netflix の締め切り。字幕が消える少し前にまとめて白くするのをやめ、最後の単語が NF_END_MARGIN 秒前に
  // 白くなるように、残りの単語を後ろから音節の速さ（NF_END_RATE 音節/秒）で並べて、1語ずつ出す（Netflix だけ）
  const NF_END_MARGIN = 0.14, NF_END_RATE = 11, NF_END_STEP = 0.07;
  function nfTailFloor(c, now) {
    if (!c.ct) return 0;
    const W = c.words;
    // 字幕が消える時刻。字幕が遅れて画面に出たときは、字幕データの終わりの時刻のほうが正しい
    let end = c.from + Math.max(0.5, c.ct.end - c.ct.start);
    if (c.ct.end > c.from + 0.2) end = Math.min(end, c.ct.end);
    let t = end - NF_END_MARGIN;
    for (let i = W.length - 1; i >= 0; i--) {
      if (now >= t) return i + 1;
      if (W[i].syl) t -= Math.max(NF_END_STEP, W[i].syl / NF_END_RATE);
    }
    return 0;
  }
  function planRevealBase(c, v, now, info) {
    const W = c.words, N = W.length;
    if (!N) return 0;
    const known = new Array(N).fill(null);
    if (c.al && Array.isArray(c.al.wordTimes)) c.al.wordTimes.forEach((ep, i) => { if (ep != null && i < N) known[i] = vtOf(v, ep); });
    let k = -1;
    for (let i = 0; i < N; i++) if (known[i] != null) k = i;
    if (!v.paused) { // ずれの記録用：モデルが聞き取った各単語の話し始め・声が出始めた時刻（字幕が出た時刻から）
      c.saidRel = known.map((x) => (x == null ? null : +(x - c.from).toFixed(2)));
      if (info && info.firstVoicedVt != null) c.voiceRel = +(info.firstVoicedVt - c.from).toFixed(2);
    }
    // 字幕が出ている長さ（字幕データから）。字幕が出た時刻からの相対で使う（時刻のずれに強い）
    const dur = c.ct ? Math.max(0.5, c.ct.end - c.ct.start) : null;
    // 話し終わるのは、だいたい字幕が消える少し前（字幕が出た時刻から数える：時刻のずれに強い）
    const endT = dur ? c.from + Math.max(0.4, dur - SYNC_END_GAP) : null;
    // v3.5.5: 字幕データの長さの 0.1秒前になったら、声が続いていても必ず全部出す
    // （実際に字幕が出ている時間は、字幕データの長さとほぼ同じか長い。v3.5.3 で声が続くあいだ出さないようにしたら、
    //  字幕が消えてもせりふが続く場面で、最後まで白くならないまま次の字幕に変わった）
    // v3.14.1: 0.05秒（SYNC_END_WAIT）だけ待つ（字幕データが話し終わりより早く終わる場面で、最後の語が先に白くなっていた。待ちすぎると白くならないまま消える）
    // v3.36.2: Netflix の締め切りは planReveal の nfTailFloor で決める（ここは Disney+ などだけ）
    if (!IS_NF && dur && now >= c.from + dur - (0.1 - SYNC_END_WAIT)) { c.rule = "end"; return N; }
    // v3.2.1: 音声認識モデルが動いているときは、モデルの結果を軸にする（planModel）
    // モデルがうまく動いていないとき（結果が来ない・聞き取りが止まった）は、下の今までのやり方に戻る
    if (c.sent && settings.syncModel !== false) {
      // v3.6.3: モデルが進まなくなっても（止まった・溜め・語を伸ばしている）、推測（下のやり方）には切り替えない。
      // 推測に切り替えると、0.9秒たったところで残りの単語をまとめて白くしていた（and now … you speak of "us"? で
      // now を伸ばしているあいだに you〜us が0.6〜1.6秒早く白くなった）。planModel は音節の立ち上がりでも進むので、それに任せる
      if (c.al || now - c.from < 1.0) return planModel(c, v, now, info, known, k);
    }
    c.rule = "guess"; // 推測（モデルの結果が来ないとき）
    // 残りの単語の速さ（1秒あたりの音節）
    let remSyl = 0;
    for (let i = k + 1; i < N; i++) remSyl += W[i].syl;
    let rate = 4.5;
    let f = -1;
    for (let i = 0; i <= k; i++) if (known[i] != null) { f = i; break; }
    if (f >= 0 && k > f && known[k] - known[f] > 0.3) {
      let sy = 0; for (let i = f; i < k; i++) sy += W[i].syl;
      rate = sy / (known[k] - known[f]);
    }
    const observed = f >= 0 && k > f && known[k] - known[f] > 0.3;
    const rate0 = Math.min(9, Math.max(2.5, rate)); // 実際に話している速さ
    rate = Math.min(9, Math.max(2.5, rate));
    // 話し始め
    let startRem;
    if (k >= 0) startRem = known[k] + Math.max(0.12, W[k].syl / rate);
    else if (info && info.firstVoicedVt != null) startRem = info.firstVoicedVt;
    else if (now - c.from > 1.2) startRem = c.from + 0.3; // 声が分からないまま時間がたった
    else return 0; // まだ話し始めていない
    // 予定の終わりまでに出し切れる速さより遅くしない
    // 実際の話す速さが分からないうちは、字幕が出ている時間から速さを見積もる
    if (!observed && endT != null && remSyl && endT - startRem > 0.2) rate = remSyl / (endT - startRem);
    rate = Math.min(9, Math.max(2.5, rate));
    // 予定時刻
    const P = new Array(N);
    for (let i = 0; i <= k; i++) P[i] = known[i] != null ? known[i] : -Infinity;
    let t = startRem;
    for (let i = k + 1; i < N; i++) { P[i] = t; t += W[i].syl / rate; }
    // 間（ま）のあとに話し始めたら、まだ出していない単語はそこから並べ直す（間のあとに一気に出ないように）
    const from2 = Math.max(k + 1, c.done);
    if (info && info.onsetVt != null && from2 < N && P[from2] < info.onsetVt && info.onsetVt > startRem) {
      let t2 = info.onsetVt, rem2 = 0;
      for (let i = from2; i < N; i++) rem2 += W[i].syl;
      let r2 = observed ? rate0 : endT != null && rem2 && endT - t2 > 0.2 ? rem2 / (endT - t2) : 4.5;
      r2 = Math.min(9, Math.max(2.5, r2));
      for (let i = from2; i < N; i++) { P[i] = t2; t2 += W[i].syl / r2; }
    }
    let n = 0;
    while (n < N && P[n] <= now) n++;
    // v3.2: モデルが聞き取りを進めている間は、モデルが確かめた単語より先へ推測で進みすぎない
    // （BGM や効果音を声と間違えて、話していない単語まで白くなるのを防ぐ）。
    // モデルの結果は少し前の音声のものなので、そのあと話せる分（音節）だけは先に進めてよい。
    // モデルが 0.9秒以上進まないとき（聞き取れていない）は、今までどおり推測で進める。
    if (c.al && n > c.al.reachedWords && Date.now() - (c.alProgAt || 0) < 900) {
      let budget = Math.max(0, (Date.now() - c.al.audioEnd) / 1000) * (v.playbackRate || 1) * rate + 0.5;
      let cap = c.al.reachedWords;
      while (cap < N && budget >= W[cap].syl) { budget -= W[cap].syl; cap++; }
      n = Math.min(n, cap);
    }
    // 話者名など（話さない単語）は、次の単語と一緒に
    // 間（ま）で静かなあいだは、モデルが確かめた単語より先には進めない
    if (info && info.everVoiced && !info.voicedNow && info.silentFor > 0.15) n = Math.min(n, Math.max(c.done, k + 1));
    // 字幕データの時刻が分からないとき：話し終わって静かになったら全部出す
    if (endT == null && info && info.everVoiced && info.silentFor > 0.6) n = N;
    return n;
  }
  // モデルの結果を軸にして、いくつの単語を白くするかを決める
  //  ・モデルが「話し始めた」と確かめた単語は、その時刻で白くする
  //  ・まだ確かめていない単語は、モデルが聞き終わった位置（少し前の音声）より前には話していないはずなので、
  //    そこから話す速さで先回りして予想する（モデルの結果が届くまでの遅れを埋める）
  //  ・モデルの最初の結果が来るまでは、声が出始めたら最初の単語だけ白くする（先走らないように）
  // 動画の時刻 a〜b のあいだに、声（thr より大きい音）が聞こえていた長さ（秒）
  function voicedSec(a, b, thr) {
    let cnt = 0;
    for (let i = env.length - 1; i >= 0; i--) { const e = env[i]; if (e.vt <= a) break; if (e.vt <= b && e.db > thr) cnt++; }
    return cnt * 0.01;
  }
  // 動画の時刻 a から今までに、音節が立ち上がった回数（声がいったん SYNC_ONSET_DB 下がってから、また SYNC_ONSET_DB 上がった瞬間）。
  // 山の真ん中ではなく立ち上がりで数えるので、話し始めから約0.02秒で分かる
  // v3.13.2: v3.13.1 で SYNC_ONSET_HOLD を 0.03秒にしたが、良くならなかった（記録のずれが +0.13→+0.17秒）ので 0.05秒に戻した
  function onsetsSince(a, now, thr, minLevel = -Infinity, holdSec = SYNC_ONSET_HOLD) {
    const seg = [];
    for (let i = env.length - 1; i >= 0 && env[i].vt > a - 0.3; i--) if (env[i].vt <= now) seg.push(env[i]);
    seg.reverse();
    // v3.6.3: 立ち上がったあと、声が SYNC_ONSET_HOLD 秒続いたときだけ数える（not の t のような短い破裂音・息を数えない）
    let cnt = 0, armed = true, lo = Infinity, hi = -Infinity, cand = -1, held = 0;
    const holdN = Math.round(holdSec * 100);
    for (let i = 0; i < seg.length; i++) {
      let x = 0, m = 0;
      for (let j = Math.max(0, i - 1); j <= Math.min(seg.length - 1, i + 1); j++) { x += seg[j].db; m++; }
      x /= m;
      if (cand >= 0) {
        if (x > thr) {
          hi = Math.max(hi, x);
          if (++held >= holdN) { if (seg[cand].vt >= a && hi >= minLevel) cnt++; cand = -1; armed = false; }
        } else { cand = -1; armed = true; lo = x; }
        continue;
      }
      if (armed) {
        lo = Math.min(lo, x);
        if (x > thr && x - lo >= SYNC_ONSET_DB) { cand = i; held = 1; hi = x; }
      } else {
        hi = Math.max(hi, x);
        if (hi - x >= SYNC_ONSET_DB) { armed = true; lo = x; }
      }
    }
    return cnt;
  }
  // 動画の時刻 a から今までで、一番長く続いた静かな時間（秒）
  function silentRunAfter(a, now, thr) {
    let best = 0, run = 0;
    for (let i = 0; i < env.length; i++) {
      const e = env[i];
      if (e.vt <= a) continue;
      if (e.vt > now) break;
      if (e.db <= thr) { run++; if (run > best) best = run; } else run = 0;
    }
    return best * 0.01;
  }
  // v3.14.2: その単語のあとで文が終わるか（. ? ! が続く。Dr. や S.H.I.E.L.D. の1文字は除く）
  function endsSentence(w) {
    if (!w || !w.node) return false;
    if (w.endsSent == null) {
      const t = w.node.nodeValue || "";
      w.endsSent = /^[^A-Za-z0-9]*[.?!…]/.test(t.slice(w.end, w.end + 4)) && !/^(Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|[A-Z])$/.test(t.slice(w.start, w.end));
    }
    return w.endsSent;
  }
  function planModel(c, v, now, info, known, k) {
    const W = c.words, N = W.length;
    const firstSpoken = W.findIndex((w) => w.syl > 0);
    // v3.5.2: モデルが字幕の出る前（0.1秒より前）の音に当てた単語は、前のせりふの音と取り違えているので使わない
    for (let i = 0; i < N; i++) if (known[i] != null && known[i] < c.from - 0.1) known[i] = null;
    // v3.14.1: モデルが字幕の出る前の音に単語を当てていたら、そのモデルの結果は出だしを取り違えている（前のせりふの音と混同）。
    // 字幕が出てから SYNC_BADANCHOR 秒までの単語の時刻も信じない（on little cards の little が0.6秒早く白くなっていた）。
    // 記録（361字幕）の再生で、0.25秒以上早い単語 9.4%→7.8%、±0.15秒以内 56.7%→57.3%（2つの記録のどちらでも良くなった）
    if (c.al && Array.isArray(c.al.wordTimes) && c.al.wordTimes.some((ep) => ep != null && vtOf(v, ep) < c.from - 0.1))
    {
      for (let i = 0; i < N; i++) if (known[i] != null && known[i] < c.from + SYNC_BADANCHOR) known[i] = null;
    }
    k = -1; for (let i = 0; i < N; i++) if (known[i] != null) k = i;
    if (!c.al) return info && info.sustainedVt != null && info.sustainedVt <= now ? firstSpoken + 1 : 0;
    const aeVt = vtOf(v, c.al.audioEnd); // モデルが聞き終わった位置（動画の時刻）
    // 話す速さ：直近の確かめた単語から（間（ま）が入ると遅く出るので、ふつうの速さより遅くしない）
    let rate = 4.5;
    let j = k;
    for (let i = k - 1; i >= 0 && k - i <= 3; i--) if (known[i] != null) j = i;
    if (j >= 0 && j < k && known[k] - known[j] > 0.15) {
      let sy = 0; for (let i = j; i < k; i++) sy += W[i].syl;
      rate = sy / (known[k] - known[j]);
    }
    rate = Math.min(SYNC_MAX_SPEECH_RATE, Math.max(SYNC_MIN_RATE, rate));
    const voiced = info && info.sustainedVt != null && info.sustainedVt <= now;
    let t = aeVt - SYNC_HEAR_MS / 1000; // まだ確かめていない単語は、ここより前には始まっていない
    if (k >= 0) t = Math.max(t, known[k] + Math.max(0.12, W[k].syl / rate));
    // v3.2.5: モデルがまだ1語も確かめていないうちは、声が出始めた時刻から話す速さで並べる
    // （モデルは字幕の出だしでしばらく 0語 を返すので、2語目以降がいつも遅れていた）
    // 効果音などで早く声と判断したあと、間（ま）をおいて話し始めたら、その時刻から並べる
    // v3.5.2: ただし、モデルが聞き終わった位置より SYNC_CTC_LAG 以上前には並べない（モデルが聞いても見つからなかった＝まだ話していない）
    else if (voiced) t = Math.max(aeVt - SYNC_CTC_LAG, info.onsetVt != null && info.onsetVt > info.sustainedVt ? info.onsetVt : info.sustainedVt);
    // 最後に声が聞こえた時刻。まだ確かめていない単語は、予想した話し始めより後に声が聞こえるまで出さない
    // （前の単語のあとの間（ま）で、次の単語が先に白くなるのを防ぐ）
    const lastVoiced = info && isFinite(info.silentFor) ? now - info.silentFor : -Infinity;
    // v3.4.1: モデルの結果が新しく届いているとき（GPU のとき）は、先回りの幅と締め切りの速さをゆるめる
    // （遅れが小さいので、予想で先に白くする必要がなく、字幕が消える前に一気に白くする必要も小さい）。結果が古い・来ないときは今までの値
    const fresh = Date.now() - (c.al.recvAt || 0) < 500;
    const leadMs = fresh ? SYNC_LEAD_FRESH_MS : SYNC_LEAD_MS;
    const maxRate = fresh ? SYNC_MAX_RATE_FRESH : SYNC_MAX_RATE;
    // v3.6.2: 確かめた最後の単語（k）の最初の音節より後に、いくつ音節が立ち上がったか
    let pk = k >= 0 && info ? onsetsSince(known[k] + SYNC_ONSET_SKIP, now, info.thr) : 0;
    // v3.6.5: モデルが確かめた最後の単語（k）のあとに SYNC_PAUSE_AFTER 秒以上の静かな時間（溜め）があったら、音の立ち上がりからの
    // 予想は使わず、次の単語はモデルが見つけるまで待つ。実際の記録（We will not … help you）では、溜めの間の息や小さな音
    // （-53〜-61dB）が、つながって話す小さめの音節（for -53dB、next -58dB）と大きさ・間隔で見分けられなかった。
    // モデルは溜めの間も聞いていて help をまだ言っていないと正しく判断していた（help の声 3.91秒、モデルが見つけたのは 4.10秒）
    // ただし、直前の単語（k）と比べて SYNC_PAUSE_REL dB 以内のはっきりした声が SYNC_PAUSE_HOLD 秒続いたら、モデルを待たずに出す
    // （記録では help の声は -35dB で not（-39dB）と同じくらい、溜めの間の小さな音は not より14dB 以上小さかった）
    if (pk > 0 && info && silentRunAfter(known[k] + SYNC_ONSET_SKIP, now, info.thr) >= SYNC_PAUSE_AFTER) {
      let refK = -Infinity;
      for (let i = env.length - 1; i >= 0 && env[i].vt >= known[k]; i--) if (env[i].vt <= known[k] + 0.4) refK = Math.max(refK, env[i].db);
      pk = isFinite(refK) ? onsetsSince(known[k] + SYNC_ONSET_SKIP, now, info.thr, refK - SYNC_PAUSE_REL, SYNC_PAUSE_HOLD) : 0;
    }
    let n = 0;
    c.pred = 0;
    for (let i = 0; i < N; i++) {
      let p;
      if (i <= k) p = known[i] != null ? known[i] : -Infinity;
      else {
        p = t; t += W[i].syl / rate;
        // 予想だけで先に出すのは、モデルが聞き終わった位置から少し先まで。声が出始める前には出さない
        // v3.7.1: モデルが確かめた単語のあとは、話す速さからの時刻の予想を使わず、次の単語の最初の音節が立ち上がった瞬間に出す
        // （使った人の案：次に来る単語は分かっているので、喋る音が出た瞬間に出す）。間の単語の音節はすべて数える（SYNC_ONSET_RATIO）。
        // 59字幕・162語の再現で、ずれの中央値 0.18→0.15秒、±0.15秒以内 68→79、0.25秒以上遅い 27→19（0.15秒以上早い 40→44）
        if (W[i].syl && k >= 0 && i > k) {
          if (!voiced) break;
          // v3.14.2: 文の区切り（. ? !）の直後の単語は、話す速さからの予想では出さない。前の単語のあとに静かな間（SYNC_SENT_GAP 秒）が
          // あってからでないと、音の立ち上がりでも出さない（前の文の終わりの余韻で、次の文の最初の単語が一緒に白くなっていた。
          // That's right. / Look at … の Look）。記録の再生で、文の最初の単語が早い 45%→29%、0.25秒以上早い 33%→21%
          const sentStart = i === k + 1 && endsSentence(W[i - 1]);
          if (sentStart && silentRunAfter(known[k] + SYNC_ONSET_SKIP, now, info.thr) < SYNC_SENT_GAP) break;
          // v3.14.0: モデルが確かめた単語（k）のすぐ次の単語は、話す速さから予想した時刻（p）になったら、声が続いていれば出す
          // （音節の立ち上がりを数え終わるのを待たない）。記録（151字幕・506語）を再生して、±0.15秒以内 43%→55%、ずれの真ん中 +0.14→+0.08秒
          if (i === k + 1 && !sentStart && p <= now && info && (info.voicedNow || info.silentFor < SYNC_PRED_SIL)) { n = i + 1; c.pred = n; continue; }
          let sum = 0;
          for (let j = k; j < i; j++) sum += W[j].syl;
          if (pk < Math.round((sum - 1) * SYNC_ONSET_RATIO) + 1) break;
          n = i + 1; continue;
        }
        if (W[i].syl && (p > aeVt + leadMs / 1000 || !voiced || (i > firstSpoken && lastVoiced < p + SYNC_VOICE_AFTER))) break;
        // v3.6.2: モデルが確かめた最後の単語（k）のあと、この単語の最初の音節が立ち上がるまで出さない
        // （前の単語の声がまだ続いているあいだに次の単語を先回りで白くしていた。We will not … help の help が2秒早かった）
        // 間の単語の音節は少なめ（6割）に数える（つながった話し方では立ち上がりが数えきれないことがあるため）
        if (W[i].syl && k >= 0) {
          let sum = 0;
          for (let j = k; j < i; j++) sum += W[j].syl;
          if (pk < Math.round((sum - 1) * SYNC_PEAK_RATIO) + 1) break;
        }
      }
      if (p <= now) n = i + 1; else break;
    }
    c.rule = n - 1 <= k ? "model" : c.pred === n ? "predict" : "onset"; // model=モデルが確かめた／onset=予想（音節の立ち上がりを確かめた）／predict=話す速さからの予想（v3.14.0）
    // 間（ま）で静かなあいだは、確かめた単語より先には進めない
    if (info && info.everVoiced && !info.voicedNow && info.silentFor > 0.25) n = Math.min(n, Math.max(c.done, k + 1));
    // v3.6.1: 溜め（SYNC_PAUSE_GAP 秒以上の間）のあとに音がしても、声が SYNC_PAUSE_CONFIRM 秒続くまでは、まだ確かめていない単語を出さない
    // （溜めの途中の息・小さな音で、次の言葉が先に白くなっていた。and now … you speak of "us"? の you が0.6秒早かった）
    // v3.6.3: その音が終わったあとも同じ（息が終わってから「静か」と判断されるまでのすき間で先に白くなっていた）
    if (info && info.lastGap >= SYNC_PAUSE_GAP && info.lastLen < SYNC_PAUSE_CONFIRM) n = Math.min(n, Math.max(c.done, k + 1));
    // v3.5.4: せりふが終わって静かになった（SYNC_TAIL_SILENT 秒）のに、最後の数語（SYNC_TAIL_SYL 音節まで）が残っていたら全部出す。
    // モデルは次の音が来ないと最後の単語を確かめられないので、最後の語が白くならないまま字幕が消えていた
    // v3.6.0: ただし、残りの単語を「もう声に出した」と言えるときだけ（最後の言葉の前で溜めるときに先に白くなっていた）。
    // v3.6.2: 判断を「声の長さ」から「音節の山の数」に変えた。声の長さでは、長めに伸ばした語や溜めの途中の小さな音で
    // 「言い終わった」と誤って判断した（We will not … help you の you が help より前に白くなった）。
    // 確かめた最後の単語の最初の音節より後に、残りの音節（その単語の残り＋残りの単語）の7割（SYNC_TAIL_PEAKS）以上が
    // 立ち上がっていたら言い終わった、とする
    if (voiced && k >= 0 && n < N && info.everVoiced && !info.voicedNow && info.silentFor >= SYNC_TAIL_SILENT) {
      let rem = 0;
      for (let i = Math.max(n, k + 1); i < N; i++) rem += W[i].syl;
      // v3.6.3: 立ち上がりの数に加えて、声の長さも残りの音節ぶん（1音節 SYNC_TAIL_SEC 秒）あるときだけ（息1回で言い終わったとしない）
      const need = W[k].syl - 1 + rem;
      if (rem <= SYNC_TAIL_SYL && pk >= Math.max(1, Math.ceil(need * SYNC_TAIL_PEAKS)) && voicedSec(known[k] + SYNC_ONSET_SKIP, now, info.thr) >= need * SYNC_TAIL_SEC) { n = N; c.rule = "tail"; }
    }
    // v3.2.4: 締め切りは字幕が消える 0.1秒前・毎秒9音節（0.25秒前・7音節では、最後まで話す字幕で先走っていた）
    // v3.2.2: 締め切り。字幕が消える時刻から逆算して、残りの単語を速めの速さ（SYNC_MAX_RATE）で
    // 言い切れるぎりぎりの時刻になったら出す（字幕の最後で一気に白くならないように）
    if (c.ct && voiced && !fresh) { // v3.6.0: モデルの結果が新しく届いているあいだは締め切りを使わない（声が止まった＝溜めているときにも先に白くなっていた）。字幕データの終わりで全部出す決まり（planReveal）は残す
      const endT = c.from + Math.max(0.4, c.ct.end - c.ct.start - SYNC_END_GAP);
      let after = 0; // その単語から最後までの音節
      for (let i = N - 1; i >= n; i--) {
        after += W[i].syl;
        if (endT - after / maxRate <= now) { if (i + 1 > n) c.rule = "deadline"; n = i + 1; break; }
      }
    }
    // v3.16.0: 判定器（timing-model.js）。モデルが確かめていない次の単語を「もう言い始めた確率」が SYNC_ML_TH 以上なら出す。
    // そのかわり、音の立ち上がり（onset）や話す速さの予想（predict）だけでは出さない（モデルが確かめた単語・字幕の終わり・言い終わり（tail）・締め切りは今までどおり）。
    // 記録（1478字幕・約58分、2作品）で、片方の作品で学習してもう片方で確かめて、しきい値 0.75 のとき ±0.15秒以内 53.3%→55.6%、早い 14.9%→13.5%、0.25秒以上早い 9.9%→8.1%、遅い 31.9%→30.9%
    // v3.19.0: 判定器を作り直した（3作品・1500字幕・約64分。判定器なしで動かした分と、前の判定器で動かした分を合わせて学習）。作品を1つずつ抜いて学習・その作品で再生、しきい値0.7：
    //   3作品まとめて ±0.15秒以内 54.5%、早い 8.9%、0.25秒以上早い 5.4%、遅い 36.6%（判定器なし 54.6%・14.5%・9.4%・31.0%）
    //   ワンダヴィジョン（前の判定器も学習していない作品）：前 56.1%・早い 9.6%・とても早い 5.6% → 新 57.2%・8.8%・5.5%
    // v3.19.1: 前回の記録（エンドゲーム中心）も合わせて学習し直した（2358字幕・約97分）。確率が全体に低めに出るので、しきい値を 0.05 ずつ下げた（早め0.55・ふつう0.65・慎重0.75）。
    //   ワンダヴィジョン（学習していない作品）：v3.18.0 の判定器 0.7 → 56.1%・早い 9.6%・とても早い 5.6%・文の始めの早い 12.0%、新 0.65 → 56.9%・8.8%・5.2%・11.8%
    //   3作品で作品を1つ抜いた再生（同じ記録）、早いを同じにしてくらべると v3.19.0 より ±0.15秒以内 が約 0.7ポイント上
    // v3.23.0: 判定器に TEN VAD の手がかり5つ（tenFeat）を足して作り直した（4ファイル・約4400字幕）。しきい値は 早め0.6・ふつう0.7・慎重0.8 に戻した。
    //   どちらも学習していない記録（ファルコン＆ウィンター・ソルジャーと v3.22 のワンダヴィジョン、7700語）で：
    //   v3.19.1 の判定器 0.65 → ±0.15秒以内 59.0%・早い 6.6%・とても早い 4.2%・遅い 34.4% / 新 0.7 → 60.6%・6.2%・4.0%・33.3%（早いを同じにすると約 +2ポイント）
    const MLF = settings.syncML !== "off" && self.__subdictTiming;
    if (MLF) {
      // v3.37.2: Prime Video だけ、モデルの確からしさの基準を 0.1 下げる（記録で遅れが多かった）
      const ML_TH = (SYNC_ML_TH[settings.syncML] || SYNC_ML_TH.normal) - (IS_PV ? 0.1 : 0);
      const shownAbs = (j) => (c.revealAt && c.revealAt[j] != null ? c.from + c.revealAt[j] : null);
      const anchorOf = (j) => j < 0 ? c.from - 0.05 : (known[j] != null ? known[j] : shownAbs(j));
      const mlFeat = (i, j, anchor) => {
        let pmax = 0, tpk = -1, plast = 0, psep = 0, pnx = 0, lastft = anchor; const bl = [];
        for (const f of (c.post || [])) {
          if (!(f.ft > anchor + 0.03)) continue;
          const p = f.row.length > 2 + i ? f.row[2 + i] : 0;
          if (p > pmax) { pmax = p; tpk = now - f.ft; }
          if (f.ft >= lastft) { lastft = f.ft; plast = p; }
          psep = Math.max(psep, f.row[1]);
          if (f.row.length > 3 + i) pnx = Math.max(pnx, f.row[3 + i]);
          bl.push(f.row[0]);
        }
        const b5 = bl.slice(-5); const pbl = b5.length ? b5.reduce((a, x) => a + x, 0) / b5.length : 100;
        const sylj = j >= 0 ? W[j].syl : 0;
        const dur = c.ct ? Math.max(0.5, c.ct.end - c.ct.start) : 5;
        const thr = info ? info.thr : -60;
        return [j < 0 ? 1 : 0, now - anchor, sylj, W[i].syl, now - anchor - sylj / 4.5, j >= 0 && endsSentence(W[j]) ? 1 : 0,
          known[i] != null ? 1 : 0, known[i] != null ? now - known[i] : -1, aeVt - anchor,
          pmax, tpk, plast, psep, pnx, pbl, lastft - anchor,
          info && info.voicedNow ? 1 : 0, info ? Math.min(2, info.silentFor || 0) : 2, info ? onsetsSince(anchor + SYNC_ONSET_SKIP, now, thr) : 0,
          info ? voicedSec(anchor + 0.05, now, thr) : 0, c.from + dur - now, info ? Math.min(2, info.lastGap || 0) : 0, i - Math.max(k, -1),
          ...tenFeat(anchor), ...extFeat(j, anchor)];
      };
      // v3.26.0: 手がかりを4つ足した（32個）。7本の記録の原因別の分析で、背景がうるさい場面・話す速さが速い場面ほど遅れていたため。
      // [背景の音の大きさ（dB）, いまの音の大きさの背景との差, この字幕でいま話している速さ（音節/秒、分からなければ -1）, その速さで見た「前の単語の長さ」を過ぎてからの秒]
      // 作品を1つ抜いて学習・その作品で再生（4作品）：28個で作り直した判定器とくらべ、しきい値0.7で ±0.15秒以内 59.1→59.6%、早い 7.1→7.0%（0.6・0.65でも同じくらい良い）
      const extFeat = (j, anchor) => {
        const floor = info && isFinite(info.floor) ? info.floor : -90;
        let lv = floor; for (let r = env.length - 1; r >= 0; r--) if (env[r].vt <= now) { lv = env[r].db; break; }
        let orate = -1, jj = k;
        for (let x = k - 1; x >= 0 && k - x <= 3; x--) if (known[x] != null) jj = x;
        if (jj >= 0 && jj < k && known[k] - known[jj] > 0.15) { let sy = 0; for (let x = jj; x < k; x++) sy += W[x].syl; orate = sy / (known[k] - known[jj]); }
        const sylj = j >= 0 ? W[j].syl : 0, rr = orate > 0 ? Math.min(9, Math.max(2.5, orate)) : 4.5;
        return [floor, lv - floor, orate > 0 ? Math.min(15, orate) : -1, now - anchor - sylj / rr];
      };
      // v3.22.0: TEN VAD の声らしさ（tvEnv。10ミリ秒ごと）から5つの手がかり。
      // [届いているか, いまの声らしさ（最後の3つの平均）, 前の単語からの最大, 前の単語からの最小, 最後に 0.5 を上に越えてからの秒]
      // 届いていないときは [0, -1, -1, -1, -1]（v3.21 より前の記録も同じ）
      const tenFeat = (anchor) => {
        // v3.22.1: TEN VAD の値は、音が聞こえるより前（多くは 0.03〜0.32秒前）に届く。まだ聞こえていない分（vt > now）は使わない。
        // v3.22.0 では「先に届いた分がある」ときに TEN VAD を丸ごと使わない判定になっていた（不具合）
        const E = tvEnv, n0 = E.length;
        let mx = -1, mn = 2, rise = -1, cur = 0, cnt = 0, q = n0 - 1;
        while (q >= 0 && E[q].vt > now) q--;
        if (q < 0 || !(E[q].vt >= now - 0.25)) return [0, -1, -1, -1, -1];
        for (let r = q; r >= 0 && cnt < 3; r--, cnt++) cur += E[r].p;
        cur = cnt ? cur / cnt : -1;
        for (let r = q; r >= 0; r--) {
          const e = E[r];
          if (e.vt <= anchor + 0.03) break;
          if (e.p > mx) mx = e.p;
          if (e.p < mn) mn = e.p;
          if (rise < 0 && r > 0 && e.p >= 0.5 && E[r - 1].p < 0.5) rise = now - e.vt;
        }
        return [1, cur, mx, mn > 1 ? -1 : mn, rise];
      };
      let base = n;
      if (c.rule !== "tail" && c.rule !== "deadline" && c.rule !== "end") base = Math.min(n, Math.max(c.done, k + 1));
      let nn = base;
      for (let g = 0; g < 4 && nn < N; g++) {
        let i = nn; while (i < N && (!W[i].syl || W[i].filler)) i++; // v3.27.0: 言いよどみは飛ばして、その次の単語を調べる
        if (i >= N) break;
        let j = i - 1; while (j >= 0 && (!W[j].syl || W[j].filler)) j--;
        const anchor = j < base ? anchorOf(j) : now;
        if (anchor == null) break;
        // v3.19.0: 文の始めの単語（字幕の最初・. ? ! のあと）は、しきい値を SYNC_ML_FIRST だけ上げる（早く白くなりやすいため）
        const fv = mlFeat(i, j, anchor).map((x) => +(+x).toFixed(3));
        if (MLF(fv) >= ML_TH + (fv[0] || fv[5] ? SYNC_ML_FIRST : 0)) nn = i + 1; else break;
      }
      if (nn > n) c.rule = "ml";
      n = Math.max(base, nn);
    }
    return n;
  }
  // 一度に何語も白くしない：前の単語を白くしてから SYNC_STEP_MS たつまでは、次の単語を白くしない
  // （話さない単語は、次の単語と一緒に）
  function paceReveal(c, n) {
    const W = c.words;
    let d = c.done;
    if (n <= d) return d;
    const t = Date.now();
    if (t - (c.stepAt || 0) < SYNC_STEP_MS) return d;
    d++;
    while (d < n && W[d - 1].syl === 0) d++;
    c.stepAt = t;
    return d;
  }
  const SYNC_MIN_RATE = 4.5, SYNC_HEAR_MS = 0, SYNC_LEAD_MS = 300, SYNC_LEAD_FRESH_MS = 300, SYNC_MAX_RATE = 9, SYNC_MAX_RATE_FRESH = 13, SYNC_STEP_MS = 0, SYNC_END_GAP = 0.1, SYNC_VOICE_AFTER = 0, SYNC_FIRST_HOLD_MS = 60, SYNC_MAX_SPEECH_RATE = 8, SYNC_CTC_LAG = 0.2, SYNC_STALL_MS = 600, SYNC_TAIL_SILENT = 0.3, SYNC_TAIL_SYL = 4, SYNC_TAIL_PEAKS = 0.7, SYNC_PEAK_RATIO = 0.6, SYNC_ONSET_DB = 4, SYNC_ONSET_SKIP = 0.08, SYNC_ONSET_HOLD = 0.05, SYNC_PAUSE_AFTER = 0.15, SYNC_PAUSE_REL = 8, SYNC_PAUSE_HOLD = 0.08, SYNC_ONSET_RATIO = 1.0, SYNC_AUTO_MAX = 250, SYNC_TAIL_SEC = 0.08, SYNC_STALL_VOICED = 0.5, SYNC_PAUSE_GAP = 0.3, SYNC_PAUSE_CONFIRM = 0.03, SYNC_PRED_SIL = 0.05, SYNC_BADANCHOR = 0.3, SYNC_END_WAIT = 0.05, SYNC_SENT_GAP = 0.12, SYNC_ML_TH = { early: 0.6, normal: 0.7, careful: 0.8 }, SYNC_ML_FIRST = 0.05; // v3.14.0: 記録の再生で決めた（VOICE_AFTER 0.03→0、ONSET_DB 6→4、PAUSE_CONFIRM 0.1→0.03、PRED_SIL を追加）
  // 記録（Zキー）を再生したテストで、ずれが小さく・まとめて白くならないように決めた値
  function syncDiag() {
    return {
      mode: settings.wordSync, model: settings.syncModel !== false, audio: Date.now() - lastAudioAt < 1500, frames: audioFrames,
      modelStatus, lastAlign, alignHist, cueHist, zure: zureLog, autoCues: autoLog.length, vad: { frames: vpEnv.length, ms: vadMsLast, last: vpEnv.slice(-5).map((e) => e.p) }, ten: { frames: tvEnv.length, ms: tenMsLast, lagMs: tenLagMed(), last: tvEnv.slice(-5).map((e) => e.p) },
      cur: cur ? { words: cur.words.length, done: cur.done, total: cur.total, all: cur.all, al: cur.al ? cur.al.reachedWords : null, ct: cur.ct ? [+(cur.ct.start - cur.from).toFixed(2), +(cur.ct.end - cur.from).toFixed(2)] : null } : null,
      info: lastInfo ? { peaks: lastInfo.peaks, floor: +lastInfo.floor.toFixed(1), thr: +lastInfo.thr.toFixed(1) } : null
    };
  }
  // 字幕が出ていないあいだは 0.15秒ごと、出ているあいだも 1/30秒ごとに調べる（軽くするため）
  let lastSync = 0;
  (function syncLoop() {
    const t = performance.now();
    const off = !settings.enabled || !settings.wordSync || settings.wordSync === "off";
    const gap = off ? 500 : cur ? 33 : 150;
    if (t - lastSync >= gap && !document.hidden) { lastSync = t; try { syncTick(); } catch {} }
    requestAnimationFrame(syncLoop);
  })();

  // 音声を使っている（タブを取り込んでいる）あいだは、Chrome の仕様で全画面がタブの中だけになる。
  // そのときはブラウザのウィンドウごと全画面にする。
  let winFs = false;
  document.addEventListener("fullscreenchange", () => {
    if (window.top !== window && !document.fullscreenElement && !winFs) return;
    setTimeout(() => {
      const fsEl = document.fullscreenElement;
      if (fsEl && !winFs && Date.now() - lastAudioAt < 5000 && window.innerHeight < screen.height - 40) {
        winFs = true;
        try { chrome.runtime.sendMessage({ type: "winFullscreen", on: true }).catch(() => {}); } catch {}
      } else if (!fsEl && winFs) {
        winFs = false;
        try { chrome.runtime.sendMessage({ type: "winFullscreen", on: false }).catch(() => {}); } catch {}
      }
    }, 250);
  }, true);

  // =====================================================================
  //  一時停止中の「単語帳」ボタンと、画面の右から出る単語帳（v3.10.0）
  //  自分で一時停止したときだけボタンを出す（マウスを乗せて自動で止まったときは出さない）
  // =====================================================================
  const PLATFORMS = { disney: "Disney+", netflix: "Netflix", youtube: "YouTube", prime: "Prime Video" };
  // いま開いているサービス（これまでに保存した単語は Disney+ のものとして扱う）
  const platformOf = (h = location.hostname) =>
    /(^|\.)netflix\.com$/.test(h) ? "netflix" : /(^|\.)youtube\.com$/.test(h) ? "youtube"
      : /(^|\.)(primevideo\.com|amazon\.[a-z.]+)$/.test(h) ? "prime" : "disney";
  const pfKey = (v) => v.platform || "disney";
  let aiOpen = false; // v3.12.0：AIに聞く を開いているか
  let wbEl = null, wbOpen = false, wbF = "all", wbPf = "all", wbSort = "new", wbArmed = null, wbArmT = 0;
  const wbOpenCards = new Set();
  const WBE = "cubic-bezier(.22,1,.36,1)";
  const WB_CSS = `
    .wbBtn { all: unset; position: fixed; top: 76px; right: 24px; z-index: 2147483645; display: flex; align-items: center; gap: 8px; cursor: pointer;
      background: rgba(28,31,38,.92); color: #eee; border: 1px solid #3a3f4b; border-radius: 10px; padding: 8px 14px;
      font: 600 14px/1.4 -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
      box-shadow: 0 8px 28px rgba(0,0,0,.55); opacity: 0; transform: translateY(-8px) scale(.92); pointer-events: none;
      transition: opacity .22s, transform .32s ${WBE}, filter .12s; }
    .wbBtn.show { opacity: 1; transform: none; pointer-events: auto; }
    .wbBtn.show:hover { filter: brightness(1.2); }
    .wbBtn.show:active { transform: scale(.94); transition-duration: .08s; }
    .wbBtn b { color: #b9e86a; }
    .wbBtn.ico { box-sizing: border-box; width: 38px; height: 36px; padding: 0; justify-content: center; }
    .wbBtn.ico svg { width: 22px; height: 22px; flex: none; }
    .wbBtn.ico .n { position: absolute; right: -6px; bottom: -5px; min-width: 16px; box-sizing: border-box; padding: 0 4px; font-size: 10px; line-height: 16px; text-align: center; }
    .wbBtn.ico .n:empty { display: none; }
    .wbBtn .n { display: inline-block; background: #262a33; color: #b9e86a; border-radius: 999px; padding: 0 8px; font-size: 12px; }
    .wbBtn .n.bump { animation: wbBump .35s ${WBE}; }
    @keyframes wbBump { 40% { transform: scale(1.35); } }
    .wbPanel { position: fixed; top: 0; right: 0; bottom: 0; z-index: 2147483645; width: min(420px, 92vw); background: #1c1f26; color: #e9ebef;
      border-left: 1px solid #3a3f4b; box-shadow: -8px 0 28px rgba(0,0,0,.55); display: flex; flex-direction: column; box-sizing: border-box;
      font: 15px/1.6 -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif; cursor: auto;
      transform: translateX(104%); visibility: hidden; transition: transform .26s cubic-bezier(.4,0,1,1), visibility 0s .26s; }
    .wbPanel.open { transform: none; visibility: visible; transition: transform .42s ${WBE}, visibility 0s; }
    .wbPanel * { box-sizing: border-box; cursor: inherit; }
    .wbPanel button, .wbPanel .wc { cursor: pointer; }
    .wph { padding: 12px 14px 10px; border-bottom: 1px solid #2c313c; display: grid; gap: 8px; }
    /* v3.42.0: 単語帳を動画の枠の中で右側に重ねる（場所と大きさは wbFit が決める） */
    .wbPanel.fit { right: auto; bottom: auto; border: 1px solid #3a3f4b; border-radius: 0 10px 10px 0; box-shadow: -8px 0 24px rgba(0,0,0,.45);
      transform: translateX(100%); clip-path: inset(0 100% 0 0); transition: transform .26s cubic-bezier(.4,0,1,1), clip-path .26s cubic-bezier(.4,0,1,1), visibility 0s .26s; }
    .wbPanel.fit.open { transform: none; clip-path: inset(-600px 0 -600px -600px); transition: transform .42s ${WBE}, clip-path .42s ${WBE}, visibility 0s; }
    .wbPanel.fit.scr { border-radius: 0; border-width: 0 0 0 1px; }
    .wbPanel.fit .wpr { display: none; }
    .wbPanel.fit .dmenu { max-height: calc(var(--wbh) - 110px); }
    .wbPanel.fit .wmenu { max-height: calc(var(--wbh) - 100px); overflow-y: auto; }
    .wmb.wsb { display: none; }
    .wbPanel.cmp .wph { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 8px 10px; position: relative; }
    .wbPanel.cmp .wrow { display: contents; }
    .wbPanel.cmp .wph h2 { order: 1; font-size: 15px; }
    .wbPanel.cmp .wcnt { order: 2; }
    .wbPanel.cmp .dst { order: 3; flex: 1 1 0; min-width: 0; position: static; }
    .wbPanel.cmp .wx { order: 4; margin-left: 0; width: 26px; height: 28px; }
    .wbPanel.cmp .wph::after { content: ""; order: 5; flex-basis: 100%; height: 0; margin-top: -6px; }
    .wbPanel.cmp .wseg { order: 6; flex: 1 1 0; }
    .wbPanel.cmp .wseg button { font-size: 12px; }
    .wbPanel.cmp .wsrow { order: 7; flex: none; }
    .wbPanel.cmp .wsrow.searching { flex: 1 0 100%; }
    .wbPanel.cmp .wsrow:not(.searching) .wq { display: none; }
    .wbPanel.cmp .wsb { display: grid; }
    .wbPanel.cmp .dbtn { padding: 3px 8px; gap: 6px; }
    .wbPanel.cmp .dbtn .lb, .wbPanel.cmp .dbtn .dc, .wbPanel.cmp .dbtn .syt { display: none; }
    .wbPanel.cmp .dbtn .nm { font-size: 12px; min-width: 0; }
    .wbPanel.cmp .dbtn .sy { order: -1; margin-left: 0; }
    .wbPanel.cmp .dbtn .cv { margin-left: auto; }
    .wbPanel.cmp .dmenu { top: 40px; left: 10px; right: 10px; }
    .wbPanel.tiny .wcnt, .wbPanel.tiny .wfoot, .wbPanel.tiny .wmeta .wpf, .wbPanel.tiny .wmeta .tt, .wbPanel.tiny .wmeta > span:not([class]) { display: none; }
    .wbPanel.tiny .wmeta { min-height: 0; }
    .wrow { display: flex; align-items: center; gap: 8px; }
    .wph h2 { margin: 0; font-size: 17px; font-weight: 700; color: #fff; }
    .wcnt { color: #8f98a8; font-size: 12px; }
    .wx { all: unset; margin-left: auto; color: #aaa; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 6px; font-size: 16px;
      transition: background .15s, color .15s, transform .2s; }
    .wx:hover { background: #2d3340; color: #fff; transform: rotate(90deg); }
    .wx:active { transform: rotate(90deg) scale(.88); }
    .wseg { display: flex; background: #0f1115; border: 1px solid #2c313c; border-radius: 8px; padding: 2px; position: relative; }
    .wseg::before { content: ""; position: absolute; top: 2px; bottom: 2px; left: 2px; width: calc(50% - 2px); background: #8cc63f; border-radius: 6px; transition: transform .32s ${WBE}; }
    .wseg.r::before { transform: translateX(100%); }
    .wseg button { all: unset; position: relative; flex: 1; text-align: center; padding: 4px 0; border-radius: 6px; font-size: 13px; color: #8f98a8; transition: color .2s; }
    .wseg button.on { color: #0f3d24; font-weight: 600; }
    .wseg button:active { transform: scale(.96); }
    .wsrow { display: flex; gap: 6px; position: relative; }
    .wq { flex: 1; min-width: 0; width: 100%; background: #0f1115; border: 1px solid #2c313c; color: #e9ebef; border-radius: 8px; padding: 7px 10px; font: inherit; font-size: 14px; outline: none; cursor: text; }
    .wq:focus { border-color: #4a5160; }
    .wmb { all: unset; position: relative; flex: none; width: 36px; height: 34px; display: grid; place-items: center; background: #0f1115; border: 1px solid #2c313c; border-radius: 8px; color: #ddd;
      transition: background .15s, transform .1s; box-sizing: border-box; }
    .wmb:hover, .wmb.on { background: #262a33; }
    .wmb:active { transform: scale(.92); }
    .wmb svg { width: 18px; height: 18px; }
    .wmb svg path { transition: transform .3s ${WBE}; transform-origin: center; }
    .wmb.on svg path { transform: scaleX(.75); }
    .wmb .dot { position: absolute; top: 4px; right: 4px; width: 7px; height: 7px; border-radius: 50%; background: #8cc63f; transform: scale(0); transition: transform .3s cubic-bezier(.34,1.8,.64,1); }
    .wmb.filtered .dot { transform: scale(1); }
    .wmenu { position: absolute; top: 40px; right: 0; z-index: 3; width: 210px; background: #232731; border: 1px solid #3a3f4b; border-radius: 10px; box-shadow: 0 8px 28px rgba(0,0,0,.55); padding: 6px;
      transform-origin: top right; opacity: 0; visibility: hidden; transform: translateY(-6px) scale(.94); transition: opacity .16s, transform .18s, visibility 0s .18s; }
    .wmenu.open { opacity: 1; visibility: visible; transform: none; transition: opacity .2s, transform .3s ${WBE}, visibility 0s; }
    .wmenu.open button { animation: wbMin .3s ${WBE} both; }
    @keyframes wbMin { from { opacity: 0; transform: translateX(6px); } }
    .wmenu .lb { color: #8f98a8; font-size: 11px; padding: 4px 8px 2px; }
    .wmenu button { all: unset; box-sizing: border-box; width: 100%; display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 6px; font-size: 13px; color: #e6e8ec; transition: background .12s; }
    .wmenu button:hover { background: #2f3440; }
    .wmenu button:active { transform: scale(.97); }
    .wmenu .ck { width: 14px; color: #b9e86a; font-weight: 700; }
    .wmenu .c { margin-left: auto; color: #8f98a8; font-size: 11px; }
    .wmenu hr { border: 0; border-top: 1px solid #2c313c; margin: 4px 2px; }
    .wlist { overflow-y: auto; padding: 8px 10px 14px; flex: 1; overscroll-behavior: contain; }
    .wc { background: #15181e; border: 1px solid #2c313c; border-radius: 8px; padding: 6px 10px; margin-bottom: 6px; line-height: 1.45; overflow: hidden;
      transition: background .15s, border-color .15s, transform .12s; }
    .wc:hover { background: #191c23; border-color: #353b47; }
    .wc:active { transform: scale(.99); }
    .wc.in { animation: wbIn .38s ${WBE} both; }
    @keyframes wbIn { from { opacity: 0; transform: translateY(10px); } }
    .wc.out { animation: wbOut .32s cubic-bezier(.4,0,.2,1) forwards; pointer-events: none; }
    @keyframes wbOut { to { opacity: 0; transform: translateX(40px); height: 0; padding-top: 0; padding-bottom: 0; margin-bottom: 0; border-width: 0; } }
    .wtop { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
    .ww { font-size: 15px; font-weight: 700; color: #fff; flex: none; }
    .wpr { color: #8f98a8; font-size: 11px; flex: none; }
    .wja { color: #b9e86a; font-weight: 600; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .wact { margin-left: auto; display: flex; gap: 4px; flex: none; }
    .wact button { all: unset; background: #2d3340; color: #ddd; border-radius: 5px; padding: 0 6px; font-size: 11px; line-height: 20px; transition: background .15s, color .15s, transform .1s; }
    .wact button:hover { background: #3b4352; }
    .wact button:active { transform: scale(.9); }
    .wact .wspk.play { animation: wbPulse .6s ease; }
    @keyframes wbPulse { 30% { transform: scale(1.25); background: #3b4b6a; } }
    .wact .wdel.arm { background: #4a2328; color: #ffb3a8; animation: wbShake .3s ease; }
    @keyframes wbShake { 25% { transform: translateX(-2px); } 75% { transform: translateX(2px); } }
    .wctx { font-size: 12px; color: #dfe2e7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
    .wc.open .wctx { white-space: normal; }
    .whl { background: rgba(140,198,63,.34); color: #cdf58a; border-radius: 3px; padding: 0 2px; }
    .wsja { color: #c9ced6; font-size: 12px; display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows .3s ${WBE}, opacity .25s; }
    .wsja > div { overflow: hidden; }
    .wc.open .wsja { grid-template-rows: 1fr; opacity: 1; }
    .wmeta { color: #8f98a8; font-size: 11px; margin-top: 1px; display: flex; gap: 6px; align-items: center; white-space: nowrap; overflow: hidden; }
    .wmeta .tt { overflow: hidden; text-overflow: ellipsis; }
    .wpf { font-size: 10px; font-weight: 700; border-radius: 4px; padding: 0 5px; line-height: 16px; flex: none; color: #fff; }
    .wpf.disney { background: #1b3a8c; } .wpf.netflix { background: #b1060f; } .wpf.youtube { background: #c4302b; } .wpf.prime { background: #1a6fa8; }
    .wempty { text-align: center; color: #8f98a8; padding: 40px 10px; animation: wbIn .4s ${WBE} both; }
    .wfoot { padding: 8px 12px; border-top: 1px solid #2c313c; color: #8f98a8; font-size: 12px; display: flex; gap: 8px; align-items: center; }
    .wfoot button { all: unset; margin-left: auto; color: #8cc63f; }
    .wfoot button:hover { text-decoration: underline; }
    /* ---- v3.11.0：送り先（Meemory の単語帳）と、単語ごとの送るボタン ---- */
    .dst { position: relative; }
    .dbtn { all: unset; box-sizing: border-box; width: 100%; display: flex; align-items: center; gap: 8px; background: #0f1115; border: 1px solid #2c313c; border-radius: 8px; padding: 6px 10px;
      transition: background .15s, border-color .15s, transform .1s; }
    .dbtn:hover, .dbtn.on { background: #191c23; border-color: #4a5160; }
    .dbtn:active { transform: scale(.985); }
    .dbtn.off { cursor: default; } .dbtn.off:hover { background: #0f1115; border-color: #2c313c; } .dbtn.off:active { transform: none; }
    .dbtn .lb { color: #8f98a8; font-size: 12px; flex: none; }
    .dbtn .nm { font-weight: 700; color: #fff; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: inline-block; }
    .dbtn.off .nm { font-weight: 400; color: #8f98a8; font-size: 12px; }
    .dbtn .nm.swap { animation: wbNmSwap .42s ${WBE}; }
    @keyframes wbNmSwap { 0% { opacity: 0; transform: translateY(8px); } }
    .dbtn .dc { color: #8f98a8; font-size: 12px; flex: none; }
    .dbtn .dc.bump { animation: wbBump .35s ${WBE}; }
    .dbtn .sy { margin-left: auto; flex: none; font-size: 11px; color: #8f98a8; display: flex; align-items: center; gap: 5px; }
    .dbtn .sy .dt { width: 7px; height: 7px; border-radius: 50%; background: #8cc63f; }
    .dbtn .sy.ing .dt { background: #8cc63f; animation: wbSyP 1s ease-out infinite; }
    .dbtn .sy.bad .dt { background: #e0685a; }
    @keyframes wbSyP { from { box-shadow: 0 0 0 0 #8cc63f88; } to { box-shadow: 0 0 0 6px #8cc63f00; } }
    .dbtn .cv { flex: none; color: #aaa; transition: transform .3s ${WBE}; }
    .dbtn.on .cv { transform: rotate(180deg); }
    .dmenu { position: absolute; top: calc(100% + 6px); left: 0; right: 0; z-index: 4; background: #232731; border: 1px solid #3a3f4b; border-radius: 10px; box-shadow: 0 8px 28px rgba(0,0,0,.55); padding: 6px;
      transform-origin: top center; opacity: 0; visibility: hidden; transform: translateY(-6px) scale(.97); transition: opacity .16s, transform .18s, visibility 0s .18s; max-height: 60vh; overflow-y: auto; }
    .dmenu.open { opacity: 1; visibility: visible; transform: none; transition: opacity .2s, transform .3s ${WBE}, visibility 0s; }
    .dmenu.open > * { animation: wbDIn .3s ${WBE} both; }
    @keyframes wbDIn { from { opacity: 0; transform: translateY(-4px); } }
    .dmenu .lb { color: #8f98a8; font-size: 11px; padding: 4px 8px 2px; display: flex; }
    .dmenu .lb span { margin-left: auto; }
    .dmenu .it { all: unset; box-sizing: border-box; width: 100%; display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; font-size: 13px; color: #e6e8ec; transition: background .12s; }
    .dmenu .it:hover { background: #2f3440; }
    .dmenu .it:active { transform: scale(.98); }
    .dmenu .ck { width: 14px; color: #b9e86a; font-weight: 700; flex: none; }
    .dmenu .c { margin-left: auto; color: #8f98a8; font-size: 11px; flex: none; }
    .dmenu .it .nn { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .dmenu .it.new2 { animation: wbNewIn .5s cubic-bezier(.34,1.56,.64,1) both; }
    @keyframes wbNewIn { 0% { opacity: 0; transform: scale(.8); } 60% { background: #3b4b6a; } }
    .dmenu .em { color: #8f98a8; font-size: 12px; padding: 4px 8px; }
    .dmenu hr { border: 0; border-top: 1px solid #2c313c; margin: 4px 2px; }
    .dmenu .mk { color: #8cc63f; }
    .dmenu .mk .pl { display: inline-grid; place-items: center; width: 14px; font-weight: 700; transition: transform .3s ${WBE}; }
    .dmenu .mk:hover .pl { transform: rotate(90deg); }
    .nf { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .3s ${WBE}; }
    .nf.open { grid-template-rows: 1fr; }
    .nf > div { overflow: hidden; }
    .nf .row { display: flex; gap: 6px; padding: 4px 4px 2px; }
    .nf input { flex: 1; min-width: 0; background: #0f1115; border: 1px solid #4a5160; color: #e9ebef; border-radius: 7px; padding: 6px 9px; font: inherit; font-size: 14px; outline: none; cursor: text; }
    .nf input:focus { border-color: #8cc63f; }
    .nf input.bad { animation: wbShake .3s ease; border-color: #c0564a; }
    .nf .ok { all: unset; flex: none; background: #8cc63f; color: #0f3d24; font-weight: 700; font-size: 13px; border-radius: 7px; padding: 0 12px; transition: filter .12s, transform .1s; }
    .nf .ok:hover { filter: brightness(1.08); }
    .nf .ok:active { transform: scale(.92); }
    .nf .nt { font-size: 11px; color: #8f98a8; padding: 2px 6px 4px; }
    .nf .nt.bad { color: #ff9d90; }
    .wmeta { min-height: 22px; }
    .wc { position: relative; transition: background .15s, border-color 1.2s ease, transform .12s; }
    .wc.got { border-color: #3f7a5a; transition: background .15s, border-color .25s, transform .12s; }
    .wc.got::after { content: ""; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 30%, rgba(95,208,143,.16) 50%, transparent 70%); transform: translateX(-100%); animation: wbSweep .7s ease-out forwards; pointer-events: none; }
    @keyframes wbSweep { to { transform: translateX(100%); } }
    .st { all: unset; margin-left: auto; flex: none; display: inline-grid; place-items: center; width: 34px; height: 22px; border-radius: 999px; box-sizing: border-box; position: relative;
      transition: background .2s, border-color .2s, transform .12s; }
    .st svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; transition: transform .25s ${WBE}; }
    .st.none { width: 0; border: 0; visibility: hidden; }
    .st.wait { background: #262a33; color: #b9e86a; border: 1px solid #4a5163; }
    .st.go { background: transparent; color: #8cc63f; border: 1.5px solid #5f8a2a; cursor: pointer; }
    .st.go:hover { background: #262a33; border-color: #8cc63f; transform: scale(1.08); }
    .st.go:hover svg { transform: translateX(2px); }
    .st.go:active { transform: scale(.88); }
    .st.go.ing { pointer-events: none; border-color: #8cc63f; }
    .st.go.ing svg { animation: wbFly .45s cubic-bezier(.5,0,.75,0) forwards; }
    @keyframes wbFly { to { transform: translateX(18px); opacity: 0; } }
    .st.go.ing::after { content: ""; position: absolute; top: 2px; left: calc(50% - 8px); width: 16px; height: 16px; box-sizing: border-box; border-radius: 50%; border: 2px solid #8cc63f; border-right-color: transparent;
      opacity: 0; animation: wbSpinIn .6s linear .25s infinite; }
    @keyframes wbSpinIn { from { opacity: 1; transform: rotate(0); } to { opacity: 1; transform: rotate(360deg); } }
    .sp { width: 9px; height: 9px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: wbSpin 1s linear infinite; display: inline-block; box-sizing: border-box; }
    @keyframes wbSpin { to { transform: rotate(360deg); } }
    .st.flip { animation: wbFlip .38s ${WBE} both; }
    @keyframes wbFlip { 0% { opacity: 0; transform: rotateX(90deg); } }
    .st.ok { background: #1d3a2b; color: #8fe3b3; border: 1px solid #2e5a42; animation: wbPop .5s cubic-bezier(.34,1.8,.64,1); }
    @keyframes wbPop { 0% { transform: scale(.5); } }
    .st.ok.bye { animation: wbBye .4s cubic-bezier(.4,0,.2,1) forwards; }
    @keyframes wbBye { to { transform: scale(.4); opacity: 0; width: 0; border-width: 0; } }
    .wtip { position: fixed; z-index: 2147483647; max-width: 240px; background: #0f1115; color: #e9ebef; border: 1px solid #3a3f4b; border-radius: 8px; padding: 6px 10px;
      font: 12px/1.5 -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif; box-shadow: 0 8px 24px rgba(0,0,0,.6); pointer-events: none;
      opacity: 0; transform: translateY(4px); transition: opacity .15s, transform .25s ${WBE}; }
    .wtip.on { opacity: 1; transform: none; }
    .wtip b { color: #8cc63f; }
    .wtip .g { color: #8f98a8; }
    .wtip::after { content: ""; position: absolute; bottom: -5px; left: var(--ax, 14px); width: 8px; height: 8px; background: #0f1115; border-right: 1px solid #3a3f4b; border-bottom: 1px solid #3a3f4b; transform: rotate(45deg); }
    .wtip.dn::after { bottom: auto; top: -5px; transform: rotate(-135deg); }
    .wsend { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .35s ${WBE}; border-top: 1px solid transparent; }
    .wsend.open { grid-template-rows: 1fr; border-top-color: #2c313c; }
    .wsend > div { overflow: hidden; }
    .wsend .in2 { display: flex; align-items: center; gap: 8px; padding: 8px 12px; font-size: 12px; color: #c9ced6; }
    .wsend .in2 b { color: #8cc63f; }
    .wsend .all { all: unset; margin-left: auto; flex: none; background: #8cc63f; color: #0f3d24; font-weight: 700; border-radius: 7px; padding: 5px 12px; font-size: 12px; transition: filter .12s, transform .1s, opacity .2s; }
    .wsend .all:hover { filter: brightness(1.08); }
    .wsend .all:active { transform: scale(.93); }
    .wsend .all.busy { opacity: .5; pointer-events: none; }
    .wtoast { position: absolute; left: 50%; top: 12px; z-index: 5; transform: translate(-50%, -16px); opacity: 0; background: #232731; border: 1px solid #3a3f4b; color: #fff; border-radius: 999px;
      padding: 7px 14px; font-size: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.55); transition: opacity .2s, transform .35s ${WBE}; pointer-events: none; white-space: nowrap; max-width: 92%; overflow: hidden; text-overflow: ellipsis; }
    .wtoast.on { opacity: 1; transform: translate(-50%, 0); }
    .wtoast b { color: #8cc63f; }
    @media (prefers-reduced-motion: reduce) { .wbBtn, .wbPanel, .wbPanel *, .wtip { animation: none !important; transition: none !important; } }`;

  function wbEnsure() {
    ensureUI();
    if (wbEl) return;
    const st = document.createElement("style");
    st.textContent = WB_CSS;
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <button class="wbBtn ico" title="単語帳を開く" aria-label="単語帳を開く"><svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6.5C10 5 7 4.5 3 5v13c4-.5 7 0 9 1.5 2-1.5 5-2 9-1.5V5c-4-.5-7 0-9 1.5z"/><path d="M12 6.5v13"/></svg><span class="n"></span></button>
      <div class="wbPanel" role="dialog" aria-label="単語帳">
        <div class="wph">
          <div class="wrow"><h2>単語帳</h2><span class="wcnt"></span><button class="wx" title="閉じる（Esc）">✕</button></div>
          <div class="dst">
            <button class="dbtn off"><span class="lb">送り先</span><span class="nm">Meemory を読み込み中…</span><span class="dc"></span><span class="sy"><i class="dt"></i><span class="syt"></span></span><span class="cv">▾</span></button>
            <div class="dmenu"></div>
          </div>
          <div class="wseg"><button class="on" data-f="all">すべて</button><button data-f="title">この作品</button></div>
          <div class="wsrow">
            <button class="wmb wsb" title="検索" aria-label="検索"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M16 16l4 4"/></svg></button>
            <input class="wq" type="search" placeholder="検索（英語・日本語）" autocomplete="off" spellcheck="false">
            <button class="wmb" title="しぼりこみ・並び順"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg><span class="dot"></span></button>
            <div class="wmenu"></div>
          </div>
        </div>
        <div class="wlist"></div>
        <div class="wsend"><div><div class="in2"><span class="stx"></span><button class="all">まとめて送る</button></div></div></div>
        <div class="wtoast"></div>
        <div class="wfoot">閉じると一時停止のまま戻ります<button class="wfull">大きい画面で開く ↗</button></div>
      </div>
      <div class="wtip"></div>`;
    shadow.appendChild(st);
    shadow.appendChild(wrap);
    wbEl = {
      btn: wrap.querySelector(".wbBtn"), n: wrap.querySelector(".wbBtn .n"), panel: wrap.querySelector(".wbPanel"),
      cnt: wrap.querySelector(".wcnt"), seg: wrap.querySelector(".wseg"), q: wrap.querySelector(".wq"),
      mb: wrap.querySelector(".wmb:not(.wsb)"), sb: wrap.querySelector(".wsb"), menu: wrap.querySelector(".wmenu"), list: wrap.querySelector(".wlist"),
      dst: wrap.querySelector(".dst"), dbtn: wrap.querySelector(".dbtn"), dmenu: wrap.querySelector(".dmenu"),
      send: wrap.querySelector(".wsend"), toast: wrap.querySelector(".wtoast"), tip: wrap.querySelector(".wtip")
    };
    // ボタンと単語帳の中の操作は、Disney+ には届けない（クリックで再生されたり、キーで操作されたりしないように）
    for (const el of [wbEl.btn, wbEl.panel]) {
      for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "wheel", "touchstart"])
        el.addEventListener(t, (e) => {
          e.stopPropagation();
          // ボタンを押してもキーボードの入力先にしない（←/→ やスペースなどのキーが Disney+ に届かなくならないように）
          if (t === "mousedown" && !(e.composedPath()[0] instanceof HTMLInputElement)) e.preventDefault();
        });
      // キーは、検索欄に打っているときだけ Disney+ に届けない
      for (const t of ["keydown", "keyup", "keypress"])
        el.addEventListener(t, (e) => { if (e.composedPath()[0] instanceof HTMLInputElement) e.stopPropagation(); });
    }
    // マウスを乗せるだけで開き（0.12秒）、単語帳から外すだけで閉じる（0.3秒。戻ってきたら閉じない）
    let enterT = 0, leaveT = 0;
    wbEl.btn.addEventListener("mouseenter", () => { wbOverBtn = true; clearTimeout(enterT); enterT = setTimeout(() => { if (wbOverBtn) wbShow(); }, 120); });
    wbEl.btn.addEventListener("mouseleave", () => { wbOverBtn = false; clearTimeout(enterT); wbIdleArm(); });
    wbEl.btn.addEventListener("click", () => { clearTimeout(enterT); wbShow(); });
    wbEl.panel.addEventListener("mouseenter", () => clearTimeout(leaveT));
    wbEl.panel.addEventListener("mouseleave", () => { clearTimeout(leaveT); leaveT = setTimeout(wbHide, 300); });
    wrap.querySelector(".wx").addEventListener("click", wbHide);
    wrap.querySelector(".wfull").addEventListener("click", () => { try { chrome.runtime.sendMessage({ type: "openWordbook" }).catch(() => {}); } catch {} });
    wbEl.seg.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      wbF = b.dataset.f;
      wbEl.seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      wbEl.seg.classList.toggle("r", wbF === "title");
      wbDraw(1);
    });
    wbEl.q.addEventListener("input", () => wbDraw(1));
    // v3.42.0: 上を詰めた形のときは、虫眼鏡を押すと検索欄が出る（もう一度押すと消して閉じる）
    wbEl.sb.addEventListener("click", () => {
      const on = !wbEl.q.parentElement.classList.contains("searching");
      wbEl.q.parentElement.classList.toggle("searching", on);
      if (on) wbEl.q.focus();
      else if (wbEl.q.value) { wbEl.q.value = ""; wbDraw(1); }
    });
    wbEl.mb.addEventListener("click", (e) => { e.stopPropagation(); wbMenu(true); }); // 乗せて開いたあとに押しても閉じない
    // 三本線も、マウスを乗せるだけで開き（0.12秒）、三本線とメニューから外すだけで閉じる（0.3秒）
    let mEnterT = 0, mLeaveT = 0;
    const mIn = () => { clearTimeout(mLeaveT); clearTimeout(mEnterT); if (!wbEl.menu.classList.contains("open")) mEnterT = setTimeout(() => wbMenu(true), 120); };
    const mOut = () => { clearTimeout(mEnterT); clearTimeout(mLeaveT); mLeaveT = setTimeout(() => wbMenu(false), 300); };
    wbEl.mb.addEventListener("mouseenter", mIn); wbEl.mb.addEventListener("mouseleave", mOut);
    wbEl.menu.addEventListener("mouseenter", () => clearTimeout(mLeaveT)); wbEl.menu.addEventListener("mouseleave", mOut);
    wbEl.menu.addEventListener("click", (e) => {
      e.stopPropagation();
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.pf) wbPf = b.dataset.pf;
      if (b.dataset.sort) wbSort = b.dataset.sort;
      wbMenu(false); wbDraw(1);
    });
    wbEl.panel.addEventListener("click", (e) => { wbMenu(false); if (!e.target.closest(".dst")) mmMenu(false); });
    wbEl.list.addEventListener("click", wbListClick);
    mmBind();
    aiEnsure();
  }
  function wbMenu(open) { if (!wbEl) return; wbEl.menu.classList.toggle("open", open); wbEl.mb.classList.toggle("on", open); }
  function wbEsc() { if (wbEl && wbEl.dmenu.classList.contains("open")) mmMenu(false); else if (wbEl && wbEl.menu.classList.contains("open")) wbMenu(false); else wbHide(); }

  const wbDate = (t) => { const d = new Date(t || 0); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
  function wbSentence(v) {
    const s = v.sentence || "", w = v.word || "";
    const i = typeof v.offset === "number" && w && s.substr(v.offset, w.length) === w ? v.offset : s.indexOf(w);
    if (!w || i < 0) return esc(s);
    return esc(s.slice(0, i)) + `<span class="whl">${esc(s.slice(i, i + w.length))}</span>` + esc(s.slice(i + w.length));
  }
  function wbDraw(anim) {
    if (!wbEl) return;
    const all = Object.entries(book).map(([key, v]) => ({ key, ...v }));
    wbEl.n.textContent = all.length;
    const title = pageTitle();
    const base = all.filter((v) => (wbF !== "title" || (v.title || "") === title) && (wbPf === "all" || pfKey(v) === wbPf));
    const q = wbEl.q.value.trim().toLowerCase();
    const list = q ? base.filter((v) => [v.word, v.base, v.ja, v.sentence, v.sentenceJa, v.title, ...(v.terms || []).flatMap((t) => t.terms || [])]
      .join(" ").toLowerCase().includes(q)) : base;
    if (wbSort === "old") list.sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
    else if (wbSort === "abc") list.sort((a, b) => (a.base || a.word || "").localeCompare(b.base || b.word || ""));
    else list.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    wbEl.cnt.textContent = (q ? list.length + " / " : "") + base.length + " 語";
    wbEl.mb.classList.toggle("filtered", wbPf !== "all" || wbSort !== "new");
    const cnt = (k) => all.filter((v) => k === "all" || pfKey(v) === k).length;
    wbEl.menu.innerHTML = `<div class="lb">サービス</div>` +
      [["all", "すべてのサービス"], ...Object.entries(PLATFORMS)].map(([k, l]) =>
        `<button data-pf="${k}"><span class="ck">${wbPf === k ? "✓" : ""}</span>${k === "all" ? l : `<span class="wpf ${k}">${l}</span>`}<span class="c">${cnt(k)}</span></button>`).join("") +
      `<hr><div class="lb">並び順</div>` +
      [["new", "新しい順"], ["old", "古い順"], ["abc", "ABC順"]].map(([k, l]) =>
        `<button data-sort="${k}"><span class="ck">${wbSort === k ? "✓" : ""}</span>${l}</button>`).join("");
    if (!list.length) {
      mmSendBar(list);
      wbEl.list.innerHTML = `<div class="wempty">${q ? "見つかりませんでした" : !all.length ? "まだ単語がありません。<br>字幕の単語をクリックすると保存されます。" : wbF === "title" ? "この作品で保存した単語はまだありません" : "このサービスで保存した単語はまだありません"}</div>`;
      return;
    }
    wbEl.list.innerHTML = list.map((v, i) => {
      const pf = pfKey(v);
      return `<div class="wc${anim ? " in" : ""}${wbOpenCards.has(v.key) ? " open" : ""}" data-key="${esc(v.key)}"${anim ? ` style="animation-delay:${Math.min(i, 10) * 35 + (anim === "panel" ? 120 : 0)}ms"` : ""}>
        <div class="wtop"><span class="ww">${esc(v.word || v.base)}</span>${v.phonetic ? `<span class="wpr">${esc(v.phonetic)}</span>` : ""}<span class="wja">${esc(v.ja || "")}</span>
          <span class="wact"><button class="wspk" title="発音">${SPK_SVG}</button><button class="wdel">削除</button></span></div>
        ${v.sentence ? `<div class="wctx">${wbSentence(v)}</div>` : ""}
        <div class="wsja"><div>${(v.terms || []).map((t) => esc(`${t.pos}: ${(t.terms || []).join("、")}`)).join("<br>")}${v.sentenceJa ? (v.terms && v.terms.length ? "<br>" : "") + esc(v.sentenceJa) : ""}</div></div>
        <div class="wmeta"><span class="wpf ${pf}">${esc(PLATFORMS[pf] || pf)}</span>${v.title ? `<span class="tt">${esc(v.title)}</span>` : ""}<span>・ ${wbDate(v.savedAt)}</span>${mmStHtml(v.key)}</div>
      </div>`;
    }).join("");
    mmSendBar();
  }
  function wbListClick(e) {
    const c = e.target.closest(".wc"); if (!c) return;
    const key = c.dataset.key, v = book[key]; if (!v) return;
    if (e.target.closest(".st.go")) { mmSendOne(key, c); return; }
    if (e.target.closest(".st")) return;
    if (e.target.closest(".wspk")) {
      const b = e.target.closest(".wspk"); b.classList.remove("play"); void b.offsetWidth; b.classList.add("play");
      speak(v.base || v.word);
    } else if (e.target.closest(".wdel")) {
      const d = e.target.closest(".wdel");
      if (wbArmed === key) {
        wbArmed = null; clearTimeout(wbArmT);
        c.style.height = c.offsetHeight + "px"; c.classList.add("out");
        setTimeout(() => {
          delete book[key]; wbOpenCards.delete(key); rebuildForms(); persist(); refreshSaved(true); wbDraw();
          wbEl.n.classList.remove("bump"); void wbEl.n.offsetWidth; wbEl.n.classList.add("bump");
        }, 320);
      } else {
        wbArmed = key; d.classList.add("arm"); d.textContent = "もう一度で削除";
        clearTimeout(wbArmT);
        wbArmT = setTimeout(() => { if (wbArmed === key) { wbArmed = null; d.classList.remove("arm"); d.textContent = "削除"; } }, 3000);
      }
    } else {
      c.classList.toggle("open");
      if (c.classList.contains("open")) wbOpenCards.add(key); else wbOpenCards.delete(key);
    }
  }
  // ---- v3.11.0：Meemory の送り先と、単語ごとの状態（in＝送り先に入っている／wait＝送って取り込み待ち／go＝まだ） ----
  let mmS = null, mmBusy = false, mmPollT = 0, mmSoonT = 0, mmSending = new Set();
  const MM_ARW = `<svg viewBox="0 0 16 16"><path d="M3 8h9.5M8.7 3.8 12.9 8l-4.2 4.2"/></svg>`;
  const MM_OK = `<svg viewBox="0 0 16 16"><path d="M3.5 8.5 6.6 11.5 12.5 4.8"/></svg>`;
  const mmOn = () => !!(mmS && mmS.auth && mmS.target);
  const mmSt = (key) => (mmSending.has(key) ? "wait" : (mmS && mmS.status && mmS.status[key]) || "go");
  function mmStHtml(key, cls = "") {
    if (!mmOn()) return "";
    const s = mmSt(key), n = esc(mmS.target.name);
    if (s === "in") return `<span class="st none"></span>`;
    if (s === "wait") return `<span class="st wait ${cls}" data-tip="<b>${n}</b> に送りました<br>Meemory を開くと入ります"><i class="sp"></i></span>`;
    return `<button class="st go ${cls}" data-tip="Meemory の <b>${n}</b> に送る<br><span class='g'>まだこの単語帳に入っていません</span>">${MM_ARW}</button>`;
  }
  const mmNode = (html) => { const t = document.createElement("div"); t.innerHTML = html || `<span class="st none"></span>`; return t.firstElementChild; };
  function mmToast(h) {
    const t = wbEl.toast; t.innerHTML = h; t.classList.add("on");
    clearTimeout(mmToast.t); mmToast.t = setTimeout(() => t.classList.remove("on"), 2200);
  }
  function mmSync(st, txt) { const y = wbEl.dbtn.querySelector(".sy"); y.classList.toggle("ing", st === "ing"); y.classList.toggle("bad", st === "bad"); y.querySelector(".syt").textContent = txt || ""; }
  function mmHead(swap) {
    const b = wbEl.dbtn, nm = b.querySelector(".nm"), dc = b.querySelector(".dc");
    b.classList.toggle("off", !mmOn());
    if (!mmS) return;
    if (!mmS.auth) {
      nm.textContent = "Meemory と連携していません"; dc.textContent = ""; mmSync("", "");
      b.dataset.tip = "拡張機能のアイコン（ポップアップ）から<br>Meemory と連携できます"; return;
    }
    delete b.dataset.tip;
    if (!mmS.target) { nm.textContent = "Meemory の単語帳を読めませんでした"; dc.textContent = ""; mmSync("bad", "読み込めません"); return; }
    nm.textContent = mmS.target.name;
    if (swap) { nm.classList.remove("swap"); void nm.offsetWidth; nm.classList.add("swap"); }
    const d = mmS.decks.find((x) => x.id === mmS.target.id);
    dc.textContent = d ? d.count + "語" : mmS.target.movie ? "まだありません" : "";
    if (!mmBusy) mmSync("", mmS.error ? "読み込めません" : "同期済み");
    if (mmS.error) mmSync("bad", "読み込めません");
  }
  function mmMenuHtml() {
    const tm = new Date(mmS.at || Date.now());
    const ds = mmS.decks;
    return `<div class="lb">Meemory の単語帳<span>同期 ${tm.getHours()}:${String(tm.getMinutes()).padStart(2, "0")}</span></div>` +
      (ds.length ? ds.map((d) => `<button class="it${d.fresh ? " new2" : ""}" data-d="${esc(d.id)}"><span class="ck">${mmS.target.id === d.id ? "✓" : ""}</span><span class="nn">${esc(d.name)}</span><span class="c">${d.pending ? "これから作る" : d.count + "語"}</span></button>`).join("")
        : `<div class="em">まだ自分の単語帳がありません。<br>何も選ばないと「映画の単語帳」に入ります。</div>`) +
      `<hr><button class="it mk"><span class="pl">＋</span>新しい単語帳</button>
      <div class="nf"><div><div class="row"><input maxlength="40" placeholder="単語帳の名前" autocomplete="off" spellcheck="false"><button class="ok">作る</button></div><div class="nt">Meemory にも同じ単語帳ができます（単語を送ったとき）</div></div></div>`;
  }
  function mmMenu(open) {
    if (!wbEl) return;
    if (open && !mmOn()) open = false;
    const was = wbEl.dmenu.classList.contains("open");
    if (open && !was) { wbEl.dmenu.innerHTML = mmMenuHtml(); mmLoad(true); }
    wbEl.dmenu.classList.toggle("open", open); wbEl.dbtn.classList.toggle("on", open);
  }
  // 状態を Meemory（アカウント）から読み直す。前と変わった単語だけ札を替える
  async function mmLoad(force, how) {
    if (!wbEl || mmBusy) return;
    mmBusy = true; if (mmS && mmS.auth) mmSync("ing", "同期中");
    let r = null;
    try { r = await chrome.runtime.sendMessage({ type: "meemoryState", force }); } catch (e) { r = { error: String(e.message || e) }; }
    mmBusy = false;
    if (!r) return;
    if (r.error) { if (mmS) { mmS.error = r.error; mmHead(); } else { mmS = { auth: true, error: r.error, decks: [], target: null, status: {} }; mmHead(); } return; }
    mmApply(r, how);
  }
  function mmLoadSoon() { clearTimeout(mmSoonT); mmSoonT = setTimeout(() => mmLoad(true), 600); }
  function mmApply(r, how) {
    const old = mmS, oldOn = mmOn(), changedTgt = old && old.target && r.target && old.target.id !== r.target.id;
    if (old && old.decks && r.decks) for (const d of r.decks) if (!old.decks.some((x) => x.id === d.id) && how === "made") d.fresh = 1;
    mmS = r;
    mmHead(changedTgt);
    if (wbEl.dmenu.classList.contains("open") && how !== "keepMenu") {
      const nfOpen = wbEl.dmenu.querySelector(".nf.open"), sig = (x) => x && x.decks ? x.decks.map((d) => d.id + d.name + d.count + d.pending).join() + "|" + (x.target && x.target.id) : "";
      if (!nfOpen && sig(old) !== sig(r)) wbEl.dmenu.innerHTML = mmMenuHtml();
    }
    if (!oldOn || !wbOpen) { if (wbOpen) wbDraw(); }
    else {
      // 送り先が替わったら上から順にくるっと替える。同じ送り先なら、変わった札だけ
      let i = 0;
      for (const c of wbEl.list.querySelectorAll(".wc")) {
        const key = c.dataset.key, cur = c.querySelector(".st"); if (!cur) continue;
        const was = (old && old.status && old.status[key]) || "go", now = mmSt(key);
        if (cur.classList.contains("ing") || cur.classList.contains("ok")) continue;
        if (changedTgt) { const n = mmNode(mmStHtml(key, "flip")); n.style.animationDelay = Math.min(i++, 10) * 40 + "ms"; cur.replaceWith(n); c.classList.remove("got"); continue; }
        if (was === now) continue;
        if (now === "in") mmGot(c);
        else cur.replaceWith(mmNode(mmStHtml(key, "flip")));
      }
      mmSendBar();
    }
    // 受け取り待ちがあるあいだは、4秒ごとに Meemory が取り込んだか見る
    clearTimeout(mmPollT);
    if (wbOpen && mmOn() && Object.values(mmS.status || {}).includes("wait")) mmPollT = setTimeout(() => mmLoad(true), 4000);
  }
  // Meemory に入った：✓ がポンと出て消え、カードのふちが緑になってから元に戻る
  function mmGot(c) {
    const cur = c.querySelector(".st"); if (!cur) return;
    const n = mmNode(`<span class="st ok">${MM_OK}</span>`); cur.replaceWith(n); mmTip(null);
    c.classList.remove("got"); void c.offsetWidth; c.classList.add("got");
    clearTimeout(c._gT); c._gT = setTimeout(() => c.classList.remove("got"), 2600);
    setTimeout(() => { n.classList.add("bye"); setTimeout(() => { if (n.isConnected) n.replaceWith(mmNode(`<span class="st none"></span>`)); }, 400); }, 1100);
    const dc = wbEl.dbtn.querySelector(".dc"); dc.classList.remove("bump"); void dc.offsetWidth; dc.classList.add("bump");
  }
  async function mmSendOne(key, c) {
    const b = c && c.querySelector(".st.go"); if (b) b.classList.add("ing"); mmTip(null);
    mmSending.add(key);
    const t0 = Date.now();
    let r = null;
    try { r = await chrome.runtime.sendMessage({ type: "meemorySendTo", keys: [key] }); } catch (e) { r = { error: String(e.message || e) }; }
    await new Promise((ok) => setTimeout(ok, Math.max(0, 550 - (Date.now() - t0)))); // 回るのを少し見せる
    mmSending.delete(key);
    const c2 = wbEl.list.querySelector(`.wc[data-key="${CSS.escape(key)}"]`);
    if (!r || r.error || r.noAuth) {
      if (c2) { const cur = c2.querySelector(".st"); if (cur) cur.replaceWith(mmNode(mmStHtml(key, "flip"))); }
      mmToast(r && r.noAuth ? "Meemory と連携していません" : "送れませんでした：" + esc((r && r.error) || "")); mmSendBar(); return;
    }
    mmSetCards([key], r);
  }
  // 送ったあと：回っている札を新しい状態に替えてから、ほかの単語の状態も合わせる
  function mmSetCards(keys, r) {
    const next = r.status || {};
    const old = mmS; mmS = r;
    for (const key of keys) {
      const c = wbEl.list.querySelector(`.wc[data-key="${CSS.escape(key)}"]`);
      const cur = c && c.querySelector(".st");
      if (cur && !cur.classList.contains("ok")) { if (mmSt(key) === "in") mmGot(c); else cur.replaceWith(mmNode(mmStHtml(key, "flip"))); }
    }
    mmS = old;
    if (mmS && mmS.status) { mmS = { ...mmS, status: { ...mmS.status } }; for (const key of keys) mmS.status[key] = next[key] || "go"; }
    mmApply(r);
  }
  function mmSendBar(list) {
    if (!wbEl) return;
    const L = list || [...wbEl.list.querySelectorAll(".wc")].map((c) => ({ key: c.dataset.key }));
    const n = mmOn() ? L.filter((v) => mmSt(v.key) === "go").length : 0;
    wbEl.send.classList.toggle("open", n > 0);
    if (n) wbEl.send.querySelector(".stx").innerHTML = `「${esc(mmS.target.name)}」にない単語が <b>${n}</b> 語あります`;
  }
  async function mmSendAll() {
    const all = wbEl.send.querySelector(".all"); all.classList.add("busy");
    const cards = [...wbEl.list.querySelectorAll(".wc")].filter((c) => mmSt(c.dataset.key) === "go");
    // 1枚ずつ少しずらして回し始め、まとめて送る
    cards.forEach((c, i) => setTimeout(() => { const b = c.querySelector(".st.go"); if (b) b.classList.add("ing"); }, Math.min(i, 12) * 90));
    const keys = cards.map((c) => c.dataset.key);
    keys.forEach((k) => mmSending.add(k));
    let r = null;
    try { r = await chrome.runtime.sendMessage({ type: "meemorySendTo", keys }); } catch (e) { r = { error: String(e.message || e) }; }
    await new Promise((ok) => setTimeout(ok, Math.max(600, Math.min(keys.length, 12) * 90 + 300)));
    keys.forEach((k) => mmSending.delete(k));
    all.classList.remove("busy");
    if (!r || r.error || r.noAuth) { mmToast(r && r.noAuth ? "Meemory と連携していません" : "送れませんでした：" + esc((r && r.error) || "")); wbDraw(); return; }
    mmSetCards(keys, r);
    mmToast(`<b>${keys.length}</b> 語を「${esc(r.target.name)}」に送りました`);
  }
  async function mmPick(deck, how) {
    mmMenu(false);
    let r = null;
    try { r = await chrome.runtime.sendMessage({ type: "meemorySetTarget", deck }); } catch (e) { r = { error: String(e.message || e) }; }
    if (!r || r.error) return r;
    mmApply(r, how);
    mmToast(how === "made" ? `<b>${esc(r.target.name)}</b> を作りました。これからはここに送ります` : `これからは <b>${esc(r.target.name)}</b> に送ります`);
    return r;
  }
  async function mmMake() {
    const i = wbEl.dmenu.querySelector(".nf input"), nt = wbEl.dmenu.querySelector(".nf .nt"); if (!i) return;
    const v = i.value.trim();
    const bad = (m) => { i.classList.remove("bad"); void i.offsetWidth; i.classList.add("bad"); if (m) { nt.textContent = m; nt.classList.add("bad"); } };
    if (!v) return bad("名前を入れてください");
    if (mmS.decks.some((d) => d.name === v)) return bad("同じ名前の単語帳があります");
    // 一覧にポンと加えてから、送り先にする
    const fake = mmNode(`<button class="it new2"><span class="ck"></span><span class="nn">${esc(v)}</span><span class="c">これから作る</span></button>`);
    const hr = wbEl.dmenu.querySelector("hr"); if (hr) hr.before(fake);
    wbEl.dmenu.querySelector(".nf").classList.remove("open");
    await new Promise((ok) => setTimeout(ok, 380));
    const r = await mmPick({ name: v }, "made");
    if (r && r.error) { mmToast("作れませんでした：" + esc(r.error)); fake.remove(); }
  }
  // ボタンにカーソルを合わせると説明を出す（0.25秒。ボタンの上に出す）
  let mmTipEl = null, mmTipT = 0;
  function mmTip(el) {
    clearTimeout(mmTipT); mmTipEl = el;
    const t = wbEl && wbEl.tip; if (!t) return;
    if (!el) { t.classList.remove("on"); return; }
    mmTipT = setTimeout(() => {
      if (mmTipEl !== el || !el.isConnected) return;
      t.innerHTML = el.dataset.tip; t.classList.remove("on", "dn");
      const r = el.getBoundingClientRect(), w = Math.min(240, t.offsetWidth), h = t.offsetHeight;
      const x = Math.max(8, Math.min(innerWidth - w - 8, r.right - w + 4));
      let y = r.top - h - 9; if (y < 8) { y = r.bottom + 9; t.classList.add("dn"); }
      t.style.left = x + "px"; t.style.top = y + "px"; t.style.setProperty("--ax", Math.max(8, r.left + r.width / 2 - x - 4) + "px");
      void t.offsetWidth; t.classList.add("on");
    }, 250);
  }
  function mmBind() {
    // 送り先：三本線と同じく、乗せて 0.12秒で開き、外して 0.3秒で閉じる（押しても開く。名前を打っているあいだは閉じない）
    let eT = 0, lT = 0;
    wbEl.dbtn.addEventListener("mouseenter", () => { clearTimeout(lT); clearTimeout(eT); if (!wbEl.dmenu.classList.contains("open")) eT = setTimeout(() => mmMenu(true), 120); });
    wbEl.dst.addEventListener("mouseenter", () => clearTimeout(lT));
    wbEl.dst.addEventListener("mouseleave", () => { clearTimeout(eT); clearTimeout(lT); lT = setTimeout(() => { const a = shadow.activeElement; if (!(a && a.closest && a.closest(".nf"))) mmMenu(false); }, 300); });
    wbEl.dbtn.addEventListener("click", (e) => { e.stopPropagation(); clearTimeout(eT); if (!wbEl.dmenu.classList.contains("open")) mmMenu(true); });
    wbEl.dmenu.addEventListener("click", (e) => {
      e.stopPropagation();
      const it = e.target.closest("[data-d]");
      if (it) { const d = mmS.decks.find((x) => x.id === it.dataset.d); if (!d || d.id === mmS.target.id) mmMenu(false); else mmPick({ id: d.id, name: d.name }); return; }
      if (e.target.closest(".mk")) { const nf = wbEl.dmenu.querySelector(".nf"); nf.classList.toggle("open"); if (nf.classList.contains("open")) setTimeout(() => nf.querySelector("input").focus(), 120); return; }
      if (e.target.closest(".nf .ok")) mmMake();
    });
    wbEl.dmenu.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches(".nf input")) { e.preventDefault(); mmMake(); } else if (e.key === "Escape") { e.stopPropagation(); mmMenu(false); } });
    wbEl.dmenu.addEventListener("input", (e) => { const nt = wbEl.dmenu.querySelector(".nf .nt"); if (nt && nt.classList.contains("bad")) { nt.classList.remove("bad"); nt.textContent = "Meemory にも同じ単語帳ができます（単語を送ったとき）"; } });
    wbEl.send.querySelector(".all").addEventListener("click", mmSendAll);
    wbEl.panel.addEventListener("mouseover", (e) => { const el = e.composedPath()[0].closest && e.composedPath()[0].closest("[data-tip]"); if (el !== mmTipEl) mmTip(el || null); });
    wbEl.panel.addEventListener("mouseleave", () => mmTip(null));
    wbEl.panel.addEventListener("mousedown", () => mmTip(null));
    wbEl.list.addEventListener("scroll", () => mmTip(null));
  }

  // 再生中に開いたら、見ているあいだは止めて、閉じたら再生に戻す（自分で止めていたときは止めたまま）
  let wbPausedV = null, wbOverBtn = false, wbMoveAt = 0, wbIdleT = 0;
  function wbShow() {
    if (wbOpen) return;
    wbEnsure(); attachHost();
    wbOpen = true; wbArmed = null;
    const v = wbMainVideo();
    if (v && !v.paused) { wbPausedV = v; v.pause(); }
    else if (v && v === sbPausedV) { wbPausedV = v; sbPausedV = null; }
    // v3.42.0: 開く前に、アニメーションなしで場所を決める
    wbEl.panel.style.transition = "none"; wbFit(); void wbEl.panel.offsetWidth; wbEl.panel.style.transition = "";
    wbEl.q.parentElement.classList.toggle("searching", !!wbEl.q.value);
    wbEl.panel.classList.add("open"); wbEl.btn.classList.remove("show"); aiBtnShow(false);
    cancelAnimationFrame(wbFitRaf); wbFitRaf = requestAnimationFrame(wbFollow);
    wbDraw("panel");
    mmLoad(true);
  }
  function wbHide() {
    if (!wbEl || !wbOpen) return;
    wbOpen = false; wbMenu(false); mmMenu(false); mmTip(null); clearTimeout(mmPollT);
    cancelAnimationFrame(wbFitRaf); wbCover = null;
    wbEl.panel.classList.remove("open");
    try { wbEl.q.blur(); const a = shadow.activeElement; if (a && a.blur) a.blur(); } catch {}
    const v = wbPausedV; wbPausedV = null;
    if (v && v.isConnected && v.paused) v.play().catch(() => {});
    wbMoveAt = 0; // 閉じたあとはボタンを出しっぱなしにしない（マウスを動かすとまた出る）
    wbCheck();
  }
  // ---------- v3.42.0: 単語帳を、動画の枠の中で右側に重ねる（動画の大きさは変えない） ----------
  // 動画の枠のうち、画面に見えている部分。小さすぎるとき（ショートなど）は null（今までどおり画面の上から下まで）
  function wbFrameRect() {
    const v = wbMainVideo(), el = (IS_YT && ytPlayer()) || v;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    let top = Math.max(0, r.top);
    if (IS_YT && !document.fullscreenElement) {
      const m = document.querySelector("#masthead-container"), mr = m && m.getBoundingClientRect(); // YouTube の上のバーには重ねない
      if (mr && mr.height && mr.bottom > 0) top = Math.max(top, mr.bottom);
    }
    const left = Math.max(0, r.left), right = Math.min(window.innerWidth, r.right), bottom = Math.min(window.innerHeight, r.bottom);
    if (right - left < 480 || bottom - top < 240) return null;
    return { left, top, right, width: right - left, height: bottom - top, playerRight: r.right };
  }
  function wbFit() {
    const p = wbEl.panel, f = wbFrameRect();
    const scr = !!f && (!!document.fullscreenElement || (f.width >= window.innerWidth * .95 && f.height >= window.innerHeight * .95)); // 全画面
    const w = f ? Math.round(Math.min(346, Math.max(280, f.width * .37))) : 0;
    p.classList.toggle("fit", !!f);
    p.classList.toggle("scr", scr);
    p.classList.toggle("cmp", !!f && (!scr || f.height < 450));
    p.classList.toggle("tiny", !!f && f.height < 450);
    const css = f ? { left: Math.round(f.right - w) + "px", top: Math.round(f.top) + "px", width: w + "px", height: Math.round(f.height) + "px" }
      : { left: "", top: "", width: "", height: "" };
    for (const k in css) if (p.style[k] !== css[k]) p.style[k] = css[k];
    if (f) p.style.setProperty("--wbh", Math.round(f.height) + "px");
    // 字幕をよける量（単語帳が動画に重なっている幅）
    wbCover = f ? { px: Math.round(w + f.playerRight - f.right), free: f.width - w } : null;
  }
  // 開いているあいだは、スクロールや窓の大きさの変化についていく
  function wbFollow() {
    if (!wbOpen) return;
    try { wbFit(); } catch {}
    wbFitRaf = requestAnimationFrame(wbFollow);
  }
  // YouTube の自前の字幕（単語ごとに白くする字幕を出していないとき）も、空いている所の中央へ寄せる
  let wbCapStyle = null;
  if (IS_YT) setInterval(() => {
    const css = wbCover ? "#movie_player .ytp-caption-window-container{transform:translateX(-" + Math.round(wbCover.px / 2) + "px)}" : "";
    if (!css && !wbCapStyle) return;
    if (!wbCapStyle) { wbCapStyle = document.createElement("style"); (document.head || document.documentElement).appendChild(wbCapStyle); }
    if (wbCapStyle.textContent !== css) wbCapStyle.textContent = css;
  }, 100);
  // いちばん大きく映っている動画が、自分で一時停止されているか
  function wbMainVideo() {
    let best = null, area = 0;
    for (const v of findVideos()) {
      if (!v.isConnected || v.readyState === 0) continue;
      const r = v.getBoundingClientRect(), a = r.width * r.height;
      if (r.width > 200 && a > area) { best = v; area = a; }
    }
    return best;
  }
  // ボタンを出すとき：自分で一時停止しているあいだ、または再生中にマウスを動かしてから2.5秒（Disney+ の再生ボタンや時間のバーが出ているあいだ）
  // マウスを乗せて自動で止まったとき（字幕の辞書を見ているとき）は出さない
  function wbCheck() {
    const v = wbMainVideo();
    const moving = wbOverBtn || Date.now() - wbMoveAt < IDLE_MS;
    const show = settings.enabled && v && !v.ended && !pausedByUs.includes(v) &&
      (v.paused ? v.currentTime > 0 : moving);
    if (!show) {
      if (wbOpen && v && !v.paused) { wbPausedV = null; wbHide(); } // 開いているあいだに自分で再生を始めたら閉じる
      if (aiOpen && v && !v.paused) { aiPausedV = null; aiHide(); }
      if (wbEl) wbEl.btn.classList.remove("show");
      aiBtnShow(false);
      return;
    }
    if (wbOpen || aiOpen) return;
    wbEnsure(); attachHost();
    wbEl.n.textContent = Object.keys(book).length;
    wbEl.btn.classList.add("show"); aiBtnShow(true);
  }
  let wbT = 0;
  const wbLater = () => { clearTimeout(wbT); wbT = setTimeout(wbCheck, 60); };
  function wbIdleArm() { clearTimeout(wbIdleT); wbIdleT = setTimeout(wbCheck, IDLE_MS + 30); }
  document.addEventListener("mousemove", (e) => {
    if (wbOpen || aiOpen) return;
    if (e.movementX === 0 && e.movementY === 0) return;
    const now = Date.now();
    const quick = now - wbMoveAt < 150; // 間引く
    wbMoveAt = now; wbIdleArm();
    if (!quick) wbCheck();
  }, true);
  for (const t of ["pause", "play", "playing", "ended", "emptied", "seeked"]) document.addEventListener(t, (e) => { if (e.target instanceof HTMLVideoElement) wbLater(); }, true);
  document.addEventListener("fullscreenchange", () => setTimeout(wbCheck, 120));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && wbOpen) wbEsc(); }, true);
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== "local" || !ch.wordbook || !wbEl) return;
      if (wbOpen) { if (!wbEl.list.querySelector(".wc.out")) wbDraw(); mmLoadSoon(); } else wbEl.n.textContent = Object.keys(book).length;
    });
  } catch {}

  // =====================================================================
  //  v3.12.0：一時停止中の「💬 AIに聞く」ボタンと、右から出るチャット
  //  見た目・動きは見本（字幕ホバー辞書 AIに聞く 見本）どおり。単語帳と同じ暗いパネル
  //  AI を呼ぶのは background（ai.js の SubdictAI）。ここはシーンの情報を集めて、表示するだけ（キーはページに来ない）
  // =====================================================================
  let aiEl = null, aiPausedV = null, aiBusy = null, aiSpoil = false, aiStat = null, aiCtx = null, aiCapT = 0;
  let aiHist = [], aiShown = [], aiSugKey = "", aiSugList = null, aiLastUrl = "", aiLastT = -1e9, aiCapped = false;
  const AI_FIX = ["今のセリフの意味", "この人は誰？", "前の作品で何があった？", "このシーンを簡単に"];
  const AI_TIP_NO = "ここまでに見た内容と、前の作品のことだけで答えます。<br><span class='g'>押すと、この先のことも答えます</span>";
  const AI_TIP_YES = "この先のことも答えます<br><span class='g'>押すと、ここまでの内容だけで答えます</span>";
  const AI_CSS = `
    .aiBtn { top: 118px; }
    .aiBtn.show { transition-delay: .05s; }
    .aiBtn b { color: #b9e86a; }
    .aiBtn .sp4 { width: 8px; height: 8px; border-radius: 50%; background: #8cc63f; box-shadow: 0 0 0 0 #8cc63f99; animation: aiSp4 1.8s ease-out infinite; }
    @keyframes aiSp4 { to { box-shadow: 0 0 0 7px #8cc63f00; } }
    .aiPanel .ctx { display: flex; align-items: center; gap: 8px; background: #0f1115; border: 1px solid #2c313c; border-radius: 8px; padding: 6px 10px; font-size: 12px; color: #c9ced6; }
    .aiPanel .ctx .t { font-weight: 700; color: #fff; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .aiPanel .ctx .at { flex: none; color: #8f98a8; }
    .aiPanel .sw { all: unset; margin-left: auto; flex: none; display: flex; align-items: center; gap: 6px; cursor: pointer; color: #cdf58a; font-size: 11px; font-weight: 700; border-radius: 999px;
      padding: 2px 8px 2px 4px; background: #2d3340; border: 1px solid #3a3f4b; transition: background .25s, color .25s, border-color .25s, transform .1s; }
    .aiPanel .sw i { width: 14px; height: 14px; border-radius: 50%; background: #8cc63f; transition: background .25s, transform .3s cubic-bezier(.34,1.56,.64,1); }
    .aiPanel .sw.off { color: #ffb3a8; background: #3a2226; border-color: #5a2e33; }
    .aiPanel .sw.off i { background: #ffb3a8; transform: rotate(180deg) scale(.85); }
    .aiPanel .sw:active { transform: scale(.94); }
    .aiPanel .chat { flex: 1; overflow-y: auto; padding: 12px 12px 6px; overscroll-behavior: contain; display: flex; flex-direction: column; gap: 10px; }
    .aiPanel .sg { display: flex; flex-direction: column; gap: 10px; }
    .aiPanel .lb2 { color: #8f98a8; font-size: 11px; display: flex; align-items: center; gap: 6px; margin: 2px 2px -2px; }
    .aiPanel .lb2 .rf { all: unset; margin-left: auto; cursor: pointer; color: #8cc63f; font-size: 11px; display: flex; align-items: center; gap: 4px; border-radius: 6px; padding: 1px 6px; transition: background .15s; }
    .aiPanel .lb2 .rf:hover { background: #2d3340; }
    .aiPanel .lb2 .rf svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; transition: transform .5s ${WBE}; }
    .aiPanel .lb2 .rf.spin svg { transform: rotate(360deg); }
    .aiPanel .chips { display: flex; flex-direction: column; gap: 6px; }
    .aiPanel .chip { all: unset; box-sizing: border-box; cursor: pointer; background: #15181e; border: 1px solid #2c313c; border-radius: 10px; padding: 8px 12px; font-size: 13px; line-height: 1.45; color: #e6e8ec;
      display: flex; gap: 8px; align-items: flex-start; transition: background .15s, border-color .15s, transform .1s; }
    .aiPanel .chip:hover { background: #1d2129; border-color: #4a5160; }
    .aiPanel .chip:active { transform: scale(.98); }
    .aiPanel .chip .q { color: #8cc63f; font-weight: 700; flex: none; }
    .aiPanel .chip.in { animation: aiCIn .45s ${WBE} both; }
    @keyframes aiCIn { from { opacity: 0; transform: translateY(8px); } }
    .aiPanel .chip.used { opacity: .45; }
    .aiPanel .sk { height: 36px; border-radius: 10px; background: linear-gradient(90deg, #15181e 0%, #232833 50%, #15181e 100%); background-size: 200% 100%; animation: aiSk 1.1s linear infinite; border: 1px solid #2c313c; }
    @keyframes aiSk { from { background-position: 200% 0; } to { background-position: 0 0; } }
    .aiPanel .note { font-size: 12px; color: #c9ced6; background: #15181e; border: 1px dashed #3a3f4b; border-radius: 10px; padding: 8px 12px; line-height: 1.55; }
    .aiPanel .note b { color: #b9e86a; }
    .aiPanel .fix { display: flex; flex-wrap: wrap; gap: 6px; }
    .aiPanel .pill { all: unset; cursor: pointer; background: #262a33; border: 1px solid #3a3f4b; color: #dfe2e7; border-radius: 999px; padding: 4px 11px; font-size: 12px; transition: background .15s, border-color .15s, transform .1s; }
    .aiPanel .pill:hover { background: #2f3440; border-color: #4a5160; }
    .aiPanel .pill:active { transform: scale(.93); }
    .aiPanel .me { align-self: flex-end; max-width: 85%; background: #262a33; color: #fff; border-radius: 14px 14px 4px 14px; padding: 8px 12px; font-size: 14px; line-height: 1.6;
      animation: aiMeIn .35s cubic-bezier(.34,1.56,.64,1) both; transform-origin: bottom right; overflow-wrap: anywhere; }
    @keyframes aiMeIn { from { opacity: 0; transform: scale(.85) translateY(8px); } }
    .aiPanel .ab { align-self: flex-start; max-width: 94%; background: #15181e; border: 1px solid #2c313c; border-radius: 14px 14px 14px 4px; padding: 10px 12px; font-size: 14px; line-height: 1.7; color: #e9ebef;
      animation: wbIn .35s ${WBE} both; overflow-wrap: anywhere; user-select: text; cursor: text; }
    .aiPanel .ab b { color: #b9e86a; font-weight: 700; }
    .aiPanel .ab .src { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .aiPanel .ab .src span { font-size: 11px; color: #cdf58a; background: #2d3340; border-radius: 6px; padding: 1px 7px; animation: aiCIn .4s ${WBE} both; }
    .aiPanel .ab .cur { display: inline-block; width: 7px; height: 15px; background: #8cc63f; vertical-align: -2px; margin-left: 2px; border-radius: 1px; animation: aiBlink .8s steps(1) infinite; }
    @keyframes aiBlink { 50% { opacity: 0; } }
    .aiPanel .ab .er { color: #ff9d90; font-size: 13px; }
    .aiPanel .ab .stp { color: #8f98a8; font-size: 12px; margin-top: 4px; }
    .aiPanel .dots { display: inline-flex; gap: 4px; padding: 4px 2px; }
    .aiPanel .dots i { width: 7px; height: 7px; border-radius: 50%; background: #8f98a8; animation: aiDot 1s ease-in-out infinite; }
    .aiPanel .dots i:nth-child(2) { animation-delay: .15s; } .aiPanel .dots i:nth-child(3) { animation-delay: .3s; }
    @keyframes aiDot { 30% { transform: translateY(-5px); background: #cfd4dc; } }
    .aiPanel .ab .acts { display: flex; gap: 4px; margin-top: 6px; opacity: 0; transition: opacity .3s; }
    .aiPanel .ab.done .acts { opacity: 1; }
    .aiPanel .ab .acts button { all: unset; cursor: pointer; background: #2d3340; color: #ddd; border-radius: 5px; padding: 0 7px; font-size: 11px; line-height: 20px; transition: background .15s, transform .1s; }
    .aiPanel .ab .acts button:hover { background: #3b4352; }
    .aiPanel .ab .acts button:active { transform: scale(.9); }
    .aiPanel .ab .acts button.ok { background: #2d3340; color: #b9e86a; }
    .aiPanel .inp { border-top: 1px solid #2c313c; padding: 10px 12px; display: flex; gap: 8px; align-items: flex-end; }
    .aiPanel .inp textarea { flex: 1; min-width: 0; resize: none; background: #0f1115; border: 1px solid #2c313c; color: #e9ebef; border-radius: 10px; padding: 8px 11px; font: inherit; font-size: 14px; line-height: 1.45;
      outline: none; max-height: 110px; transition: border-color .15s, opacity .2s; cursor: text; }
    .aiPanel .inp textarea:focus { border-color: #4a5160; }
    .aiPanel .go { all: unset; flex: none; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; cursor: pointer; background: #8cc63f; color: #0f3d24;
      transition: filter .12s, transform .15s, opacity .2s, background .2s; }
    .aiPanel .go svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; transition: transform .25s ${WBE}; }
    .aiPanel .go:hover { filter: brightness(1.08); }
    .aiPanel .go:hover svg { transform: translateX(2px); }
    .aiPanel .go:active { transform: scale(.88); }
    .aiPanel .go:disabled { background: #3a3f4b; color: #8f98a8; pointer-events: none; }
    .aiPanel .go.stop { background: #2d3340; color: #fff; }
    .aiPanel .go.stop svg { display: none; }
    .aiPanel .go.stop::after { content: ""; width: 11px; height: 11px; background: currentColor; border-radius: 2px; }
    .aiPanel .cap { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .4s ${WBE}; }
    .aiPanel .cap.on { grid-template-rows: 1fr; }
    .aiPanel .cap > div { overflow: hidden; }
    .aiPanel .cap .in3 { margin: 10px 12px 0; background: #2d3340; border: 1px solid #3a3f4b; border-radius: 10px; padding: 9px 12px; font-size: 12px; line-height: 1.55; color: #e9ebef; display: flex; gap: 10px; align-items: center; }
    .aiPanel .cap .in3 b { color: #b9e86a; }
    .aiPanel .cap .ring { flex: none; width: 30px; height: 30px; border-radius: 50%; background: conic-gradient(#8cc63f var(--p, 0%), #15181e 0); display: grid; place-items: center; }
    .aiPanel .cap .ring::after { content: ""; width: 22px; height: 22px; border-radius: 50%; background: #2d3340; }
    .aiPanel .cap .cd { font-variant-numeric: tabular-nums; color: #b9e86a; font-weight: 700; }
    .aiPanel.capped .chip, .aiPanel.capped .pill, .aiPanel.nokey .chip, .aiPanel.nokey .pill { opacity: .4; pointer-events: none; }
    .aiPanel.capped .inp textarea, .aiPanel.nokey .inp textarea { opacity: .5; }
    .aiPanel .wfoot { border-top: 0; padding: 0 12px 8px; font-size: 11px; }
    /* v3.18.0 Gemini / Haiku の切り替え */
    .aiPanel .prov { margin-left: auto; flex: none; display: flex; background: #0f1115; border: 1px solid #2c313c; border-radius: 999px; padding: 2px; gap: 2px; }
    .aiPanel .prov + .wx { margin-left: 0; }
    .aiPanel .prov button { all: unset; cursor: pointer; font-size: 11px; font-weight: 700; color: #8f98a8; padding: 2px 9px; border-radius: 999px; transition: background .2s, color .2s, transform .1s; }
    .aiPanel .prov button:hover { color: #dfe2e7; }
    .aiPanel .prov button.on { background: #8cc63f; color: #0f3d24; }
    .aiPanel .prov button:active { transform: scale(.94); }
    .aiPanel .ab .acts .mdl { font-size: 10px; color: #8f98a8; margin-left: auto; align-self: center; }
    @media (prefers-reduced-motion: reduce) { .aiBtn .sp4 { animation: none !important; } }`;

  // ---------- シーンの情報（作品名・話数・再生位置・直前の字幕） ----------
  let aiLogV = null, aiLogFind = 0;
  const aiLog = []; // 画面に出た英語字幕 { t: 動画の時刻, text }（字幕データの時刻合わせができていないときの予備）
  setInterval(() => {
    if (!settings.enabled || document.hidden) return;
    // 動画は覚えておいて、ページ全体を探すのは 5 秒に 1 回まで
    if (!(aiLogV && aiLogV.isConnected) && Date.now() - aiLogFind > 5000) { aiLogFind = Date.now(); aiLogV = wbMainVideo(); }
    const v = aiLogV && aiLogV.isConnected ? aiLogV : null; if (!v || v.paused) return;
    let text = "";
    try { text = currentEnglishNodes().map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim(); } catch {}
    if (!text) return;
    const last = aiLog[aiLog.length - 1];
    if (last && last.text === text && Math.abs(v.currentTime - last.t) < 20) return;
    aiLog.push({ t: v.currentTime, text });
    if (aiLog.length > 400) aiLog.shift();
  }, 800);
  const aiTime = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
  };
  const aiMetaC = { url: "", title: "", ep: "" };
  const AI_EP_RE = /(S(?:eason)?\s*\d+\s*[:：,]?\s*E(?:p(?:isode)?)?\.?\s*\d+[^\n]{0,60}|シーズン\s*\d+[^\n]{0,12}?第?\s*\d+\s*話[^\n]{0,40}|第\s*\d+\s*話[^\n]{0,40})/i;
  function aiFindEp() {
    const stack = [document.body || document.documentElement]; let n = 0;
    while (stack.length && n < 5000) {
      const el = stack.pop(); n++;
      if (!el || el === host) continue;
      if (el.shadowRoot) for (const c of el.shadowRoot.children) stack.push(c);
      if (el.children.length) { for (const c of el.children) stack.push(c); continue; }
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (t.length > 3 && t.length < 90) { const m = t.match(AI_EP_RE); if (m) return m[0].trim(); }
    }
    return "";
  }
  function aiMeta() {
    if (aiMetaC.url !== location.href) { aiMetaC.url = location.href; aiMetaC.title = ""; aiMetaC.ep = ""; }
    const q = (sel) => { try { const el = document.querySelector(sel); return el ? el.textContent.replace(/\s+/g, " ").trim() : ""; } catch { return ""; } };
    let title = q(".title-field") || q('[data-testid="title-field"]');
    let ep = q(".subtitle-field") || q('[data-testid="subtitle-field"]');
    if (!ep && !aiMetaC.ep) ep = aiFindEp();
    if (!title) title = pageTitle().replace(/^(Watch|視聴)\s+/i, "").replace(/\s*を視聴$/, "");
    if (IS_NF) { const nf = nfReadTitle(); title = nf.title; ep = nf.ep; }
    if (IS_PV) { const pv = pvReadTitle(); title = pv.title || title; ep = pv.ep || ep; }
    if (title) aiMetaC.title = title;
    if (ep) aiMetaC.ep = ep;
    return { title: aiMetaC.title, ep: aiMetaC.ep };
  }
  function aiNowLine() {
    try { return currentEnglishNodes().map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim(); } catch { return ""; }
  }
  function aiScene() {
    const v = wbMainVideo(), vt = v ? v.currentTime : 0;
    let pos = vt, lines = [], cueNow = "";
    try {
      const r = window.__subdictRecent && window.__subdictRecent(180);
      if (r && r.lines.length) {
        pos = r.now; lines = r.lines.map((l) => ({ at: aiTime(l.t), text: l.text }));
        cueNow = r.lines.filter((l) => l.t <= r.now + 0.3 && l.e >= r.now - 0.5).map((l) => l.text).join(" ");
      }
    } catch {}
    if (!lines.length) lines = aiLog.filter((l) => l.t <= vt + 0.5 && l.t > vt - 180).map((l) => ({ at: aiTime(l.t), text: l.text }));
    // 長すぎるときは新しい方を残す
    let total = 0; const keep = [];
    for (let i = lines.length - 1; i >= 0 && total < 5000; i--) { keep.unshift(lines[i]); total += lines[i].text.length + 8; }
    const now = cueNow || aiNowLine() || (keep.length ? keep[keep.length - 1].text : "");
    const m = aiMeta();
    return { title: m.title, ep: m.ep, service: PLATFORMS[platformOf()], time: aiTime(pos), now, lines: keep, vt };
  }

  // ---------- 作る ----------
  function aiEnsure() {
    if (aiEl || !wbEl) return;
    const st = document.createElement("style");
    st.textContent = AI_CSS;
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <button class="wbBtn ico aiBtn" title="いまのシーンについて AI に聞く" aria-label="AIに聞く"><svg viewBox="0 0 24 24"><path fill="#8cc63f" d="M12 2Q13.5 10.5 21 12Q13.5 13.5 12 22Q10.5 13.5 3 12Q10.5 10.5 12 2Z"/></svg></button>
      <div class="wbPanel aiPanel" role="dialog" aria-label="AIに聞く">
        <div class="wph">
          <div class="wrow"><h2>AIに聞く</h2><div class="prov" title="答える AI を切り替える"><button data-p="gemini">Gemini</button><button data-p="claude">Haiku</button></div><button class="wx" title="閉じる（Esc）">✕</button></div>
          <div class="ctx"><span class="t"></span><span class="at"></span><button class="sw" data-tip="${AI_TIP_NO}"><i></i><span class="swT">ネタバレなし</span></button></div>
        </div>
        <div class="chat"></div>
        <div class="cap"><div><div class="in3"><i class="ring"></i><div class="capTx"></div></div></div></div>
        <div class="inp"><textarea rows="1" placeholder="気になったことを聞く（Enter で送る）"></textarea><button class="go" disabled title="送る"><svg viewBox="0 0 16 16"><path d="M3 8h9.5M8.7 3.8 12.9 8l-4.2 4.2"/></svg></button></div>
        <div class="wtoast"></div>
        <div class="wfoot">閉じると一時停止のまま戻ります<button class="clr">会話を消す</button></div>
      </div>
      <div class="wtip dn"></div>`;
    shadow.appendChild(st);
    shadow.appendChild(wrap);
    const $ = (s) => wrap.querySelector(s);
    aiEl = {
      btn: $(".aiBtn"), panel: $(".aiPanel"), t: $(".ctx .t"), at: $(".ctx .at"), sw: $(".sw"), swT: $(".swT"), chat: $(".chat"),
      cap: $(".cap"), capTx: $(".capTx"), ring: $(".ring"), ta: $("textarea"), go: $(".go"), toast: $(".wtoast"), tip: $(".wtip"), prov: $(".prov")
    };
    // ボタンとパネルの中の操作は Disney+ に届けない（クリックで再生されたり、キーで操作されたりしないように）
    const typing = (e) => { const t = e.composedPath()[0]; return t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement; };
    for (const el of [aiEl.btn, aiEl.panel]) {
      for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "wheel", "touchstart"])
        el.addEventListener(t, (e) => {
          e.stopPropagation();
          // 入力欄と答えの文（選んでコピーできるように）のほかは、押してもキーボードの入力先にしない
          if (t === "mousedown" && !typing(e) && !(e.composedPath()[0].closest && e.composedPath()[0].closest(".ab"))) e.preventDefault();
        });
      for (const t of ["keydown", "keyup", "keypress"])
        el.addEventListener(t, (e) => { if (typing(e) && e.key !== "Escape") e.stopPropagation(); });
    }
    aiEl.btn.addEventListener("mouseenter", () => { wbOverBtn = true; });
    aiEl.btn.addEventListener("mouseleave", () => { wbOverBtn = false; wbIdleArm(); });
    aiEl.btn.addEventListener("click", aiShow);
    wrap.querySelector(".wx").addEventListener("click", aiHide);
    // v3.18.0 答える AI の切り替え（ポップアップの「使う AI」と同じ設定）
    aiEl.prov.addEventListener("click", async (e) => {
      const b = e.target.closest && e.target.closest("button[data-p]");
      if (!b || aiBusy) return;
      const p = b.dataset.p;
      aiEl.prov.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      try { await chrome.storage.local.set({ aiProvider: p }); } catch {}
      await aiRefresh();
      aiToast(aiStat && !aiStat.hasKey
        ? (p === "claude" ? "Claude のキーがまだありません。ツールバーのアイコンから入れてください" : "Gemini のキーがまだありません")
        : (p === "claude" ? "Claude Haiku で答えます" : "Gemini で答えます"));
    });
    wrap.querySelector(".clr").addEventListener("click", () => { if (aiBusy) return; aiHist = []; aiStart(); });
    aiEl.sw.addEventListener("click", () => {
      aiSpoil = !aiSpoil;
      aiEl.sw.classList.toggle("off", aiSpoil);
      aiEl.swT.textContent = aiSpoil ? "ネタバレあり" : "ネタバレなし";
      aiEl.sw.dataset.tip = aiSpoil ? AI_TIP_YES : AI_TIP_NO;
      aiTip(null);
      aiToast(aiSpoil ? "この先のことも答えます" : "ここまでの内容だけで答えます");
    });
    aiEl.chat.addEventListener("click", (e) => {
      const ch = e.target.closest(".chip"); if (ch) { aiAsk(ch.dataset.q); return; }
      const p = e.target.closest(".pill"); if (p) { aiAsk(aiFixQ(p.dataset.q)); return; }
      if (e.target.closest(".rf")) { aiSuggest(true); return; }
      const cp = e.target.closest(".cp");
      if (cp) {
        const ab = cp.closest(".ab");
        const done = () => { cp.textContent = "コピーしました"; cp.classList.add("ok"); setTimeout(() => { cp.textContent = "コピー"; cp.classList.remove("ok"); }, 1500); };
        try { navigator.clipboard.writeText(ab.dataset.plain || "").then(done, () => aiToast("コピーできませんでした")); } catch { aiToast("コピーできませんでした"); }
      }
    });
    aiEl.go.addEventListener("click", () => { if (aiBusy) aiFinish(aiBusy, true); else aiAsk(aiEl.ta.value); });
    aiEl.ta.addEventListener("input", aiFit);
    aiEl.ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!aiBusy) aiAsk(aiEl.ta.value); }
    });
    // ヒント（ネタバレの切り替え・ほかの質問）
    aiEl.panel.addEventListener("mouseover", (e) => {
      const el = e.composedPath()[0].closest && e.composedPath()[0].closest("[data-tip]");
      if (el !== aiTipEl) aiTip(el);
    });
    aiEl.panel.addEventListener("mouseleave", () => aiTip(null));
    // 単語帳と同じく、パネルからカーソルを外すと閉じる（0.3秒。戻ってきたら閉じない）
    // ただし、入力欄に打ちかけの文字があるとき・日本語を変換中のときは閉じない（打った文字が消えないように）
    // 答えの途中で閉じても、答えは裏で最後まで届く（同じ場面で開き直すと会話が続いている）
    let aiLeaveT = 0, aiComposing = false;
    aiEl.ta.addEventListener("compositionstart", () => { aiComposing = true; });
    aiEl.ta.addEventListener("compositionend", () => { aiComposing = false; });
    aiEl.panel.addEventListener("mouseenter", () => clearTimeout(aiLeaveT));
    aiEl.panel.addEventListener("mouseleave", () => {
      clearTimeout(aiLeaveT);
      aiLeaveT = setTimeout(() => {
        if (!aiOpen || aiComposing || aiEl.ta.value.trim()) return;
        if (aiEl.panel.matches(":hover")) return;
        aiHide();
      }, 300);
    });
  }
  let aiTipEl = null, aiTipT = 0;
  function aiTip(el) {
    clearTimeout(aiTipT); aiTipEl = el || null;
    if (!aiEl) return;
    aiEl.tip.classList.remove("on");
    if (!el) return;
    aiTipT = setTimeout(() => {
      if (aiTipEl !== el || !aiOpen) return;
      const t = aiEl.tip; t.innerHTML = el.dataset.tip;
      const r = el.getBoundingClientRect(), w = Math.min(240, t.offsetWidth || 240);
      const left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w));
      t.style.left = left + "px"; t.style.top = (r.bottom + 9) + "px";
      t.style.setProperty("--ax", Math.max(8, Math.min(w - 16, r.left + r.width / 2 - left - 4)) + "px");
      t.classList.add("on");
    }, 250);
  }
  let aiToastT = 0;
  function aiToast(h) { if (!aiEl) return; aiEl.toast.innerHTML = h; aiEl.toast.classList.add("on"); clearTimeout(aiToastT); aiToastT = setTimeout(() => aiEl.toast.classList.remove("on"), 2200); }
  // ---------- v3.33.0: 歯車の調整パネル（見本 https://claude.ai/artifact/BNxerA5UomyHwyfgNn7Xdf） ----------
  const GEAR_CSS = `
    .sbg { position: fixed; top: 160px; right: 24px; width: 38px; height: 36px; box-sizing: border-box; z-index: 2147483645; border-radius: 10px; background: rgba(28,31,38,.92); border: 1px solid #3a3f4b;
      box-shadow: 0 8px 28px rgba(0,0,0,.55); overflow: hidden; cursor: pointer; opacity: 0; visibility: hidden; transform: translateY(-8px) scale(.92); pointer-events: none; user-select: none;
      font-family: -apple-system, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif;
      transition: height .34s cubic-bezier(.4,0,.2,1), width .24s cubic-bezier(.4,0,.2,1), border-radius .24s, right .24s cubic-bezier(.4,0,.2,1), border-color .2s, background .2s, opacity .22s .08s, transform .32s cubic-bezier(.22,1,.36,1) .08s, visibility 0s .34s; }
    .sbg.show { opacity: 1; visibility: visible; transform: none; pointer-events: auto;
      transition: height .34s cubic-bezier(.4,0,.2,1), width .24s cubic-bezier(.4,0,.2,1), border-radius .24s, right .24s cubic-bezier(.4,0,.2,1), border-color .2s, background .2s, opacity .22s .08s, transform .32s cubic-bezier(.22,1,.36,1) .08s, visibility 0s; }
    .sbg.show.open { width: 46px; right: 20px; height: 177px; border-radius: 23px; border: 2px solid #8cc63f; background: rgba(17,17,17,.94); cursor: default;
      transition: height .46s cubic-bezier(.34,1.4,.64,1) .1s, width .3s cubic-bezier(.34,1.56,.64,1), border-radius .3s, right .3s cubic-bezier(.34,1.56,.64,1), border-color .2s, background .2s; }
    .sbg .gear { position: absolute; left: 50%; top: 17px; width: 22px; height: 22px; margin: -11px 0 0 -11px; transition: transform .34s cubic-bezier(.34,1.56,.64,1) .12s, opacity .2s .14s; }
    .sbg.open .gear { transform: rotate(270deg) scale(.2); opacity: 0; pointer-events: none; transition: transform .32s cubic-bezier(.5,0,.75,0), opacity .14s .18s; }
    .sbg .col { position: absolute; left: 0; right: 0; top: 0; padding-top: 7px; display: flex; flex-direction: column; align-items: center; gap: 3px; }
    .sbg button { all: unset; box-sizing: border-box; display: flex; align-items: center; justify-content: center; width: 30px; height: 23px; border-radius: 99px; background: #2a2a2a; color: #fff;
      font-weight: 700; font-size: 13px; line-height: 1; cursor: pointer; touch-action: none; opacity: 0; transform: translateY(-10px) scale(.5); pointer-events: none; transition: opacity .12s, transform .18s; }
    .sbg.open button { opacity: 1; transform: none; pointer-events: auto;
      transition: opacity .18s calc(.16s + var(--i) * .04s), transform .36s cubic-bezier(.34,1.56,.64,1) calc(.16s + var(--i) * .04s), background .15s; }
    .sbg.open.ready button { transition: transform .16s ease-out, background .15s; }
    .sbg.open button:hover { background: #3b3b3b; transform: scale(1.1); }
    .sbg.open button:active, .sbg.open button.press { transform: scale(.92); }
    .sbg button:focus-visible { outline: 2px solid #fff; }
    .sbg.open button.lang { height: 30px; background: #8cc63f; color: #0f3d24; }
    .sbg.open button.lang:hover { background: #a6dc52; }
    .sbg button.lang b { font-size: 10px; }
    .sbg button.lang b.one { font-size: 13px; }
    .sbg button b { display: block; font-weight: 700; }
    @media (prefers-reduced-motion: reduce) { .sbg, .sbg * { transition: none !important; animation: none !important; } }`;
  const GEAR_PATH = "M18.92 10.02L21.88 10.44L21.88 13.56L18.92 13.98L18.30 15.49L20.09 17.88L17.88 20.09L15.49 18.30L13.98 18.92L13.56 21.88L10.44 21.88L10.02 18.92L8.51 18.30L6.12 20.09L3.91 17.88L5.70 15.49L5.08 13.98L2.12 13.56L2.12 10.44L5.08 10.02L5.70 8.51L3.91 6.12L6.12 3.91L8.51 5.70L10.02 5.08L10.44 2.12L13.56 2.12L13.98 5.08L15.49 5.70L17.88 3.91L20.09 6.12L18.30 8.51ZM15.2 12a3.2 3.2 0 1 0-6.4 0a3.2 3.2 0 1 0 6.4 0Z";
  let sbg = null, sbTgt = "both", sbCloseT = 0, sbReadyT = 0, sbStopHold = () => {}, sbResetRaf = 0;
  const sbStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sbAnim = (el, k, o) => { if (el && !sbStill()) el.animate(k, o); };
  const sbKeys = () => sbTgt === "both" ? ["subEn", "subJa"] : [sbTgt === "en" ? "subEn" : "subJa"];
  function sbSave() {
    const r = (n) => Math.round(n * 10) / 10;
    try { chrome.storage.sync.set({ subPos: r(Number(settings.subPos) || 0), subEn: r(Number(settings.subEn) || 100), subJa: r(Number(settings.subJa) || 100) }); } catch {}
  }
  function sbDraw() {
    try { if (IS_YT) ytRender(); } catch {}
    try { sbApply(); if (jaText || jaText2) drawJa(); } catch {}
  }
  function sbMove(d) {
    const max = sbMaxPos(), cur = Math.min(sbWantPos(), max), n = sbClamp(cur + d, 0, max);
    if (Math.abs(n - cur) < 1e-9) return false; // 端まで来ている
    settings.subPos = n; sbDraw();
    return true;
  }
  // v3.39.0: Shift＋↑/↓ で字幕を上下に、Shift＋←/→ で小さく・大きく（キーは nav.js が受け取って呼ぶ。Shift なしは各サービスのまま）
  // 歯車のボタンと同じく、画面の描き替えに合わせて少しずつ変える（キーのくり返しは使わない）。押すと少し、押し続けるとなめらかに
  const SB_ARROWS = { ArrowUp: [12, 170, (d) => sbMove(d)], ArrowDown: [-12, 170, (d) => sbMove(d)], ArrowRight: [5, 45, (d) => sbZoom(d)], ArrowLeft: [-5, 45, (d) => sbZoom(d)] };
  const sbRamps = new Map(); // 押している途中のキー -> 動き
  let sbKeyT = 0;
  function sbRamp(step, perSec, fn) {
    const dir = Math.sign(step), min = Math.abs(step);
    let raf = 0, last = performance.now() - 16, moved = 0, held = true;
    const stop = () => { cancelAnimationFrame(raf); clearTimeout(sbKeyT); sbKeyT = setTimeout(sbSave, 400); }; // 保存は押し終わってから
    const loop = (t) => {
      const dt = Math.max(0, Math.min(t - last, 50)) / 1000; last = t;
      let d = perSec * dt;
      if (!held) d = Math.min(d, min - moved);
      if (d > 0) { if (!fn(dir * d)) { stop(); return; } moved += d; }
      if (!held && moved >= min - 1e-6) { stop(); return; }
      raf = requestAnimationFrame(loop);
    };
    loop(performance.now());
    return { release: () => { held = false; }, stop };
  }
  window.addEventListener("blur", () => { for (const r of sbRamps.values()) r.release(); sbRamps.clear(); }); // keyup が届かないとき
  window.__subdictShiftArrow = (key, type, repeat) => {
    if (type === "keyup") { const r = sbRamps.get(key); if (r) r.release(); sbRamps.delete(key); return true; }
    if (!settings.enabled || wbOpen || !wbMainVideo()) return false; // false のときはキーをそのままサービスへ
    if (type !== "keydown" || repeat) return true;
    sbStopHold(); cancelAnimationFrame(sbResetRaf);
    const old = sbRamps.get(key); if (old) old.stop();
    sbRamps.set(key, sbRamp(...SB_ARROWS[key]));
    return true;
  };
  function sbZoom(d) {
    let changed = false;
    for (const key of sbKeys()) {
      const cur = Number(settings[key]) || 100, n = sbClamp(cur + d, 60, 180);
      if (Math.abs(n - cur) > 1e-9) { settings[key] = n; changed = true; }
    }
    if (changed) sbDraw();
    return changed;
  }
  // どちらの大きさを変えるかを切り替えたとき、その字幕を黄色く光らせる
  function sbSubEls(key) {
    if (key === "subJa") { const b = jaBoxEl(); return b ? [b.firstElementChild, b.querySelector(".m")] : []; }
    return [...new Set(sbOnlySubs(currentEnglishNodes()).map((n) => n.parentElement))];
  }
  function sbFlash(keys) {
    for (const key of keys) for (const el of sbSubEls(key))
      sbAnim(el, [{ color: "#b9e86a", textShadow: "0 0 8px #8cc63f" }, { color: "#b9e86a", textShadow: "0 0 8px #8cc63f", offset: 0.55 }, {}], { duration: 650 });
  }
  const sbShake = (el) => sbAnim(el, [{ translate: "0" }, { translate: "-4px" }, { translate: "4px" }, { translate: "-3px" }, { translate: "2px" }, { translate: "0" }], { duration: 320 });
  // 押すと少しだけ、押し続けるとなめらかに変わる
  function sbHoldable(btn, step, perSec, fn) {
    const dir = Math.sign(step), min = Math.abs(step);
    let raf = 0, last = 0, moved = 0, held = false, busy = false;
    const end = () => { cancelAnimationFrame(raf); raf = 0; held = false; btn.classList.remove("press"); if (busy) { busy = false; sbSave(); } };
    const loop = (t) => {
      const dt = Math.max(0, Math.min(t - last, 50)) / 1000; last = t;
      let d = perSec * dt;
      if (!held) d = Math.min(d, min - moved);
      if (d > 0) { if (!fn(dir * d)) { sbShake(btn); end(); return; } moved += d; }
      if (!held && moved >= min - 1e-6) { end(); return; }
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      sbStopHold(); end(); cancelAnimationFrame(sbResetRaf); btn.classList.add("press");
      moved = 0; held = true; busy = true; last = performance.now() - 16;
      sbStopHold = () => { held = false; btn.classList.remove("press"); sbStopHold = () => {}; };
      loop(performance.now());
    };
    btn.addEventListener("pointerdown", (e) => { if (e.button === 0) start(); });
    for (const t of ["pointerup", "pointerleave", "pointercancel"]) btn.addEventListener(t, () => { if (held) sbStopHold(); });
    btn.addEventListener("click", (e) => { if (e.detail === 0) { start(); sbStopHold(); } }); // キーボード
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
  }
  function sbReset() {
    sbStopHold(); cancelAnimationFrame(sbResetRaf);
    const from = { subPos: Math.min(sbWantPos(), sbMaxPos()), subEn: Number(settings.subEn) || 100, subJa: Number(settings.subJa) || 100 };
    const to = { subPos: 0, subEn: 100, subJa: 100 }, t0 = performance.now(), dur = sbStill() ? 0 : 240;
    const step = (t) => {
      const x = dur ? sbClamp((t - t0) / dur, 0, 1) : 1, e = 1 - Math.pow(1 - x, 3);
      for (const key in to) settings[key] = x < 1 ? from[key] + (to[key] - from[key]) * e : to[key];
      sbDraw();
      if (x < 1) sbResetRaf = requestAnimationFrame(step); else sbSave();
    };
    step(t0);
  }
  // v3.33.1: パネルが開いている間は動画を止め、閉じたら再生に戻す（自分で止めていたときは止めたまま）
  let sbPausedV = null;
  function sbResume() {
    const v = sbPausedV; sbPausedV = null;
    if (v && v.isConnected && v.paused) v.play().catch(() => {});
  }
  document.addEventListener("play", (e) => { if (e.target === sbPausedV) sbPausedV = null; }, true); // 開いたまま自分で再生したら、もう任せる
  function sbOpen() {
    clearTimeout(sbCloseT);
    if (sbg.classList.contains("open")) return;
    sbg.classList.add("open");
    const v = wbMainVideo();
    if (v && !v.paused) { sbPausedV = v; v.pause(); }
    clearTimeout(sbReadyT); sbReadyT = setTimeout(() => sbg.classList.add("ready"), 600); // 出そろったら、押し心地用の速い動きにする
  }
  function sbClose(delay) {
    clearTimeout(sbCloseT);
    sbCloseT = setTimeout(() => { if (!sbg) return; clearTimeout(sbReadyT); sbStopHold(); sbg.classList.remove("open", "ready"); sbResume(); }, delay);
  }
  function gearEnsure() {
    ensureUI();
    if (sbg) return;
    const st = document.createElement("style");
    st.textContent = GEAR_CSS;
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <div class="sbg" role="group" aria-label="字幕の調整">
        <svg class="gear" viewBox="0 0 24 24"><path fill="#fff" fill-rule="evenodd" d="${GEAR_PATH}"/></svg>
        <div class="col">
          <button style="--i:0" data-a="up" aria-label="字幕を上へ"><b>▲</b></button>
          <button style="--i:1" data-a="dn" aria-label="字幕を下へ"><b>▼</b></button>
          <button style="--i:2" class="lang" data-a="lang" aria-label="大きさを変える字幕：両方"><b>A/あ</b></button>
          <button style="--i:3" data-a="pl" aria-label="大きく"><b>＋</b></button>
          <button style="--i:4" data-a="mi" aria-label="小さく"><b>−</b></button>
          <button style="--i:5" data-a="rs" aria-label="元に戻す"><b>↺</b></button>
        </div>
      </div>`;
    shadow.appendChild(st);
    shadow.appendChild(wrap);
    sbg = wrap.querySelector(".sbg");
    const $ = (a) => sbg.querySelector(`[data-a="${a}"]`);
    sbHoldable($("up"), 12, 170, sbMove);
    sbHoldable($("dn"), -12, 170, sbMove);
    sbHoldable($("pl"), 5, 45, sbZoom);
    sbHoldable($("mi"), -5, 45, sbZoom);
    let flipping = false;
    $("lang").addEventListener("click", () => {
      if (flipping) return;
      const btn = $("lang"), b = btn.firstElementChild;
      const swap = () => {
        sbTgt = { both: "en", en: "ja", ja: "both" }[sbTgt];
        b.textContent = { en: "A", ja: "あ", both: "A/あ" }[sbTgt];
        b.className = sbTgt === "both" ? "" : "one";
        btn.setAttribute("aria-label", "大きさを変える字幕：" + { en: "英語", ja: "日本語", both: "両方" }[sbTgt]);
        sbFlash(sbKeys());
      };
      if (sbStill()) { swap(); return; }
      flipping = true;
      const half = btn.animate([{ transform: "rotateY(0)" }, { transform: "rotateY(90deg)" }], { duration: 130, easing: "ease-in", fill: "forwards" });
      half.onfinish = () => { swap(); half.cancel(); btn.animate([{ transform: "rotateY(-90deg)" }, { transform: "rotateY(0)" }], { duration: 180, easing: "ease-out" }); flipping = false; };
    });
    $("rs").addEventListener("click", () => {
      sbAnim($("rs").firstElementChild, [{ transform: "rotate(0)" }, { transform: "rotate(-360deg)" }], { duration: 450, easing: "ease-in-out" });
      sbReset();
      for (const key of ["subEn", "subJa"]) for (const el of sbSubEls(key)) sbAnim(el, [{}, { textShadow: "0 0 10px #8cc63f" }, {}], { duration: 700 });
    });
    sbg.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") { wbOverBtn = true; sbOpen(); } });
    sbg.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") { wbOverBtn = false; wbIdleArm(); sbClose(350); } });
    sbg.addEventListener("click", () => sbOpen());
    // パネルの中の操作は Disney+ に届けない
    for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "wheel", "touchstart", "keydown", "keyup", "keypress"])
      sbg.addEventListener(t, (e) => {
        if (t.startsWith("key") && e.key !== "Enter" && e.key !== " ") return;
        e.stopPropagation();
        if (t === "mousedown") e.preventDefault();
      });
    document.addEventListener("pointerdown", (e) => { if (e.pointerType === "touch" && !e.composedPath().includes(sbg)) sbClose(0); }, true);
    window.addEventListener("blur", () => sbStopHold());
  }
  function gearShow(on) {
    if (on) { gearEnsure(); sbg.classList.add("show"); return; }
    if (!sbg || !sbg.classList.contains("show")) return;
    clearTimeout(sbCloseT); clearTimeout(sbReadyT); sbStopHold();
    sbg.classList.remove("show", "open", "ready");
    sbResume();
  }

  function aiBtnShow(on) {
    if (on) { aiEnsure(); if (aiEl) aiEl.btn.classList.add("show"); }
    else if (aiEl) aiEl.btn.classList.remove("show");
    gearShow(on);
  }
  const aiMsg = (m) => new Promise((res) => {
    try { chrome.runtime.sendMessage(m, (r) => { void chrome.runtime.lastError; res(r || { msg: "拡張機能と通信できませんでした" }); }); }
    catch { res({ msg: "拡張機能を読み込み直したので、このページを再読み込み（⌘R）してください" }); }
  });

  // ---------- 開く・閉じる ----------
  function aiShow() {
    if (aiOpen) return;
    wbEnsure(); aiEnsure(); attachHost();
    if (wbOpen) wbHide();
    aiOpen = true;
    const v = wbMainVideo();
    if (v && !v.paused) { aiPausedV = v; v.pause(); }
    else if (v && v === sbPausedV) { aiPausedV = v; sbPausedV = null; }
    aiEl.panel.classList.add("open"); wbEl.btn.classList.remove("show"); aiEl.btn.classList.remove("show");
    gearShow(false); // v3.33.1: AI の窓に歯車が重ならないように
    aiCtx = aiScene();
    aiEl.t.textContent = [aiCtx.title, aiCtx.ep].filter(Boolean).join(" ") || "この作品";
    aiEl.t.title = aiEl.t.textContent;
    aiEl.at.textContent = aiCtx.time + " まで";
    // 同じ作品の近い場面なら会話を続ける。離れていたら、そのシーンの候補から始める
    const keep = aiLastUrl === location.href && Math.abs(aiCtx.vt - aiLastT) < 30 && aiEl.chat.childElementCount;
    aiLastUrl = location.href; aiLastT = aiCtx.vt;
    if (!keep) { if (aiBusy) aiFinish(aiBusy, true); aiHist = []; aiStart(); }
    aiRefresh();
    setTimeout(() => { if (aiOpen && !aiEl.ta.disabled) try { aiEl.ta.focus({ preventScroll: true }); } catch {} }, 420);
  }
  function aiHide() {
    if (!aiEl || !aiOpen) return;
    aiOpen = false; aiTip(null);
    aiEl.panel.classList.remove("open");
    try { aiEl.ta.blur(); const a = shadow.activeElement; if (a && a.blur) a.blur(); } catch {}
    const v = aiPausedV; aiPausedV = null;
    if (v && v.isConnected && v.paused) v.play().catch(() => {});
    wbMoveAt = 0;
    wbCheck();
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && aiOpen && !e.isComposing) aiHide(); }, true);

  // ---------- 状態（キーがあるか・上限） ----------
  async function aiRefresh() {
    const s = await aiMsg({ type: "aiStatus" });
    if (!aiEl || !s || s.error || s.msg) return;
    aiStat = s;
    aiEl.panel.classList.toggle("nokey", !s.hasKey);
    aiEl.prov.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.p === (s.provider || "gemini")));
    aiCap((s.cap && s.cap[s.model]) || null);
  }
  try {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && (ch.aiCap || ch.aiKey || ch.aiModel || ch.aiKeyClaude || ch.aiProvider) && aiOpen) aiRefresh(); });
  } catch {}
  function aiGo() {
    if (!aiEl) return;
    aiEl.go.classList.toggle("stop", !!aiBusy);
    aiEl.go.title = aiBusy ? "止める" : "送る";
    aiEl.go.disabled = !aiBusy && (!aiEl.ta.value.trim() || aiCapped || !!(aiStat && !aiStat.hasKey));
    aiEl.ta.disabled = aiCapped || !!(aiStat && !aiStat.hasKey);
    aiEl.ta.placeholder = aiCapped ? "回復するまで聞けません" : aiStat && !aiStat.hasKey ? "ポップアップでキーを入れると聞けます" : "気になったことを聞く（Enter で送る）";
  }
  function aiFit() { const t = aiEl.ta; t.style.height = "auto"; const h = t.scrollHeight + 2; t.style.height = Math.min(110, h) + "px"; t.style.overflowY = h > 110 ? "auto" : "hidden"; aiGo(); }
  // 上限になったら、回復する時刻まで聞けないようにする（黄色のお知らせと残り時間）
  function aiCap(cap) {
    clearInterval(aiCapT);
    const on = !!(cap && cap.until > Date.now());
    aiCapped = on;
    aiEl.panel.classList.toggle("capped", on);
    aiEl.cap.classList.toggle("on", on);
    aiGo();
    if (!on) return;
    const d = new Date(cap.until), hm = d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0");
    const total = Math.max(1000, cap.until - (cap.at || Date.now()));
    const n = aiStat ? aiStat.dayCap : "";
    aiEl.capTx.innerHTML = cap.kind === "minute"
      ? `続けて聞きすぎたので、少し休みます。<br><b>${hm}</b> にまた聞けます（あと <span class="cd"></span>）。お金はかかりません。`
      : cap.kind === "local"
        ? `今日この拡張機能で使える回数（${n}回）を使い切りました。<br><b>${hm}</b> に使えるようになります（あと <span class="cd"></span>）。お金はかかりません。`
        : `今日の無料で使える回数を使い切りました。<br><b>${hm}</b> に使えるようになります（あと <span class="cd"></span>）。お金はかかりません。`;
    const cd = aiEl.capTx.querySelector(".cd");
    const tick = () => {
      const left = cap.until - Date.now();
      if (left <= 0) { clearInterval(aiCapT); aiCap(null); aiToast("また AI に聞けるようになりました"); return; }
      const h = Math.floor(left / 3600e3), m = Math.floor(left % 3600e3 / 60e3), s = Math.floor(left % 60e3 / 1000);
      cd.textContent = h ? `${h}時間${m}分` : (m ? m + "分" : "") + s + "秒";
      aiEl.ring.style.setProperty("--p", Math.max(0, Math.min(100, 100 - left / total * 100)) + "%");
    };
    tick(); aiCapT = setInterval(tick, 1000);
  }

  // ---------- このシーンで聞きたそうなこと ----------
  const aiSkelChips = () => [92, 78, 86, 70].map((w, i) => `<div class="sk" style="animation-delay:${i * .1}s;width:${w}%"></div>`).join("");
  function aiStart() {
    aiShown = [];
    aiEl.chat.innerHTML = `<div class="sg"><div class="lb2">このシーンを読んでいます…</div><div class="chips">${aiSkelChips()}</div></div>`;
    aiSuggest(false);
  }
  function aiSugHtml(r) {
    let body;
    if (r.list) body = `<div class="chips">${r.list.map((q, i) => `<button class="chip in" data-q="${esc(q)}" style="animation-delay:${i * 70}ms"><span class="q">Q</span>${esc(q)}</button>`).join("")}</div>`;
    else if (r.code === "nokey") body = `<div class="note">AI を使うには、ツールバーの<b>SubBleat</b>のアイコンを押して、「AIに聞く」に、使う AI（${aiStat && aiStat.provider === "claude" ? "Claude" : "Gemini"}）のキーを入れてください。</div>`;
    else if (r.cap) { const d = new Date(r.cap.until); body = `<div class="note">候補は <b>${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}</b> まで出せません。下の質問や、自分で打った質問は聞けます。</div>`; }
    else body = `<div class="note">候補を出せませんでした（${esc(r.msg || "")}）。下の質問や、自分で打った質問は聞けます。</div>`;
    return `<div class="lb2">このシーンで聞きたそうなこと<button class="rf" data-tip="別の質問を出す"><svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5V5h-2.5"/></svg>ほかの質問</button></div>` +
      body + `<div class="fix">${AI_FIX.map((q) => `<button class="pill" data-q="${esc(q)}">${esc(q)}</button>`).join("")}</div>`;
  }
  let aiSugSeq = 0;
  async function aiSuggest(again) {
    const sg = aiEl.chat.querySelector(".sg"); if (!sg) return;
    const seq = ++aiSugSeq;
    const key = location.href + "|" + Math.round(aiCtx.vt / 10) + "|" + aiSpoil;
    let r;
    if (!again && aiSugKey === key && aiSugList) r = { list: aiSugList };
    else {
      if (again) {
        const rf = sg.querySelector(".rf"); if (rf) { rf.classList.remove("spin"); void rf.offsetWidth; rf.classList.add("spin"); }
        const ch = sg.querySelector(".chips, .note"); if (ch) ch.outerHTML = `<div class="chips">${aiSkelChips()}</div>`;
      }
      r = await aiMsg({ type: "aiSuggest", ctx: aiCtx, spoil: aiSpoil, exclude: aiShown });
    }
    if (seq !== aiSugSeq || !sg.isConnected) return;
    if (r.list) { aiSugKey = key; aiSugList = r.list; for (const q of r.list) if (!aiShown.includes(q)) aiShown.push(q); }
    if (r.code === "nokey" && aiEl) aiEl.panel.classList.add("nokey");
    sg.innerHTML = aiSugHtml(r);
    if (aiHist.length) sg.querySelectorAll(".chip").forEach((x) => { if (aiHist.some((h) => h.role === "user" && h.text === x.dataset.q)) x.classList.add("used"); });
  }
  // 決まった質問は、いまの字幕を入れて送る
  function aiFixQ(k) {
    const now = (aiCtx && aiCtx.now) || "";
    if (k === "今のセリフの意味") return now ? `今のセリフ「${now}」はどういう意味？` : "今のセリフはどういう意味？";
    if (k === "この人は誰？") return now ? `いま話している人は誰？（直前のセリフ：「${now}」）` : "いま話している人は誰？";
    if (k === "前の作品で何があった？") return "このシーンにつながる、前の作品の出来事を教えて";
    if (k === "このシーンを簡単に") return "このシーンで何が起きているか簡単に教えて";
    return k;
  }

  // ---------- 聞く・答えを少しずつ出す ----------
  const aiMain = (s) => { const i = s.indexOf("[["); return (i >= 0 ? s.slice(0, i) : s).replace(/\[$/, ""); };
  const aiHtml = (t) => esc(t)
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\*\*([\s\S]+?)\*\*/g, "<b>$1</b>")
    .replace(/^\s*[*\-]\s+/gm, "・")
    .replace(/\n{3,}/g, "\n\n").replace(/\n/g, "<br>");
  const aiPlain = (t) => t.replace(/\*\*/g, "").replace(/^#{1,6}\s*/gm, "").replace(/^\s*[*\-]\s+/gm, "・").trim();
  function aiList(full, tag, n) {
    const m = full.match(new RegExp("\\[\\[" + tag + "\\]\\]\\s*([^\\n]+)"));
    return m ? m[1].split(/[|｜]/).map((x) => x.trim().replace(/^[「『]|[」』]$/g, "").replace(/\*\*/g, "")).filter(Boolean).slice(0, n) : [];
  }
  const aiNear = () => { const c = aiEl.chat; return c.scrollHeight - c.scrollTop - c.clientHeight < 90; };
  const aiDown = (soft) => { const c = aiEl.chat; c.scrollTo({ top: c.scrollHeight, behavior: soft ? "auto" : "smooth" }); };

  function aiAsk(q) {
    q = String(q || "").trim();
    if (!q || aiBusy || aiCapped || (aiStat && !aiStat.hasKey)) return;
    aiEl.ta.value = ""; aiFit();
    const c = aiEl.chat;
    c.insertAdjacentHTML("beforeend", `<div class="me">${esc(q)}</div>`);
    c.querySelectorAll(".chip").forEach((x) => { if (x.dataset.q === q) x.classList.add("used"); });
    const ab = document.createElement("div");
    ab.className = "ab"; ab.innerHTML = `<span class="dots"><i></i><i></i><i></i></span>`;
    c.appendChild(ab);
    aiDown();
    const st = { ab, q, full: "", shown: 0, done: false, port: null, timer: 0, label: (aiStat && aiStat.label) || "" };
    aiBusy = st; aiGo();
    let port;
    try { port = chrome.runtime.connect({ name: "ai" }); }
    catch { aiFail(st, "拡張機能を読み込み直したので、このページを再読み込み（⌘R）してください"); return; }
    st.port = port;
    port.onMessage.addListener((m) => {
      if (aiBusy !== st || !m) return;
      if (m.t === "chunk") { st.full += m.text; aiPump(st); }
      else if (m.t === "done") { st.done = true; if (m.text && m.text.length > st.full.length) st.full = m.text; aiPump(st); }
      else if (m.t === "error") {
        if (m.cap) { aiCap(m.cap); aiFail(st, "回数の上限になりました。上のお知らせの時刻まで待ってください（お金はかかりません）"); }
        else if (m.code === "nokey") { aiEl.panel.classList.add("nokey"); if (aiStat) aiStat.hasKey = false; aiFail(st, "キーがまだ入っていません。ツールバーのSubBleatのアイコンから、使う AI のキーを入れてください"); }
        else aiFail(st, m.msg || "うまく聞けませんでした");
      }
    });
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; if (aiBusy === st && !st.done) aiFail(st, "通信が切れました。もう一度聞いてください"); });
    port.postMessage({ type: "ask", ctx: aiCtx, history: aiHist.slice(-8), q, spoil: aiSpoil });
  }
  // 届いた文を、少しずつ表示する（まとめて届いても、なめらかに流れるように）
  function aiPump(st) {
    if (st.timer) return;
    const tick = () => {
      st.timer = 0;
      if (aiBusy !== st) return;
      const vis = aiMain(st.full), back = vis.length - st.shown;
      if (back > 0) {
        const soft = aiNear();
        st.shown = Math.min(vis.length, st.shown + Math.max(2, Math.ceil(back / 18)));
        let part = vis.slice(0, st.shown);
        if ((part.match(/\*\*/g) || []).length % 2) part = part.replace(/\*\*(?![\s\S]*\*\*)/, ""); // 書きかけの太字は記号を出さない
        st.ab.innerHTML = aiHtml(part.replace(/\*$/, "")) + `<span class="cur"></span>`;
        if (soft) aiDown(true);
      }
      if (st.shown >= vis.length) { if (st.done) aiFinish(st, false); return; }
      st.timer = setTimeout(tick, 22);
    };
    st.timer = setTimeout(tick, 22);
  }
  function aiEndCommon(st) {
    clearTimeout(st.timer); st.timer = 0;
    if (aiBusy === st) aiBusy = null;
    try { st.port && st.port.disconnect(); } catch {}
  }
  function aiFinish(st, stopped) {
    aiEndCommon(st);
    const soft = aiNear();
    const main = stopped ? aiMain(st.full).slice(0, st.shown) : aiMain(st.full).trim();
    const src = stopped ? [] : aiList(st.full, "作品", 3), next = stopped ? [] : aiList(st.full, "続けて", 2);
    st.ab.innerHTML = (main ? aiHtml(main.trim()) : "") +
      (stopped ? `<div class="stp">（止めました）</div>` : "") +
      (src.length ? `<div class="src">${src.map((s, i) => `<span style="animation-delay:${i * 80}ms">${esc(s)}</span>`).join("")}</div>` : "") +
      (main ? `<div class="acts"><button class="cp">コピー</button>${st.label ? `<span class="mdl">${esc(st.label)}</span>` : ""}</div>` : "");
    st.ab.dataset.plain = aiPlain(main);
    requestAnimationFrame(() => st.ab.classList.add("done"));
    if (!stopped && main) { aiHist.push({ role: "user", text: st.q }, { role: "model", text: main }); aiHist = aiHist.slice(-12); }
    else if (!stopped && !main) st.ab.innerHTML = `<span class="er">答えが空でした。聞き方を変えてもう一度どうぞ</span>`;
    if (next.length) aiEl.chat.insertAdjacentHTML("beforeend", `<div class="lb2">続けて聞くなら</div><div class="chips">${next.map((q, i) => `<button class="chip in" data-q="${esc(q)}" style="animation-delay:${i * 70}ms"><span class="q">Q</span>${esc(q)}</button>`).join("")}</div>`);
    aiGo();
    if (soft || !stopped) aiDown();
  }
  function aiFail(st, msg) {
    aiEndCommon(st);
    const part = aiMain(st.full).slice(0, st.shown).trim();
    st.ab.innerHTML = (part ? aiHtml(part) + "<br>" : "") + `<span class="er">${esc(msg)}</span>`;
    st.ab.classList.add("done");
    aiGo(); aiDown();
  }

  // テスト用：ページから音声データを渡せるようにする
  window.addEventListener("message", (e) => {
    if (e.source === window && e.data && e.data.__subdict === "vadtest") feedAudio(e.data.t, e.data.frames);
    if (e.source === window && e.data && e.data.__subdict === "cttest" && cur) cur.ct = e.data.ct;
    if (e.source === window && e.data && e.data.__subdict === "aligntest" && cur && cur.sent) cur.al = { ...e.data.m, cueId: cur.id, recvAt: Date.now() };
  });
})();
