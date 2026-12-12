(() => {
  if (window.__subtitleHoverDict) return;
  window.__subtitleHoverDict = true;

  const WORD_RE = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;
  const TEXT_CHARS = /[A-Za-z぀-ヿ㐀-鿿]/;
  // YouTube では、ページのほかの文字（タイトルやコメント）を拾わないよう、プレーヤーの字幕の中だけを調べる
  const IS_YT = /(^|\.)youtube\.com$/.test(location.hostname);
  function scanRoots() {
    if (!IS_YT) return [document.body || document.documentElement];
    return [...document.querySelectorAll(".ytp-caption-window-container")];
  }
  // 日本語字幕などを出してよい下の端（YouTube は動画の枠の中）
  function bottomLimit() {
    if (!IS_YT) return window.innerHeight;
    const p = document.querySelector(".html5-video-player");
    const r = p && p.getBoundingClientRect();
    return r && r.height ? Math.min(window.innerHeight, r.bottom) : window.innerHeight;
  }

  let settings = { pauseOnHover: true, requireShift: false, enabled: true, hideCursor: true, hideDupSubs: true, showJaSub: true, jaMachine: false, jaBoth: false, wordSync: "color", syncModel: true };
  try {
    chrome.storage.sync.get(settings, (s) => (settings = { ...settings, ...s }));
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== "sync") return;
      for (const k in ch) settings[k] = ch[k].newValue;
      if (!settings.enabled) { hideNow(); resumeVideo(); }
    });
  } catch {}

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
        .mark { position: fixed; pointer-events: auto; cursor: pointer; background: rgba(110,190,255,.30);
          box-shadow: 0 0 0 2px rgba(110,190,255,.85); border-radius: 3px; z-index: 2147483646; display: none; }
        .saved { position: fixed; pointer-events: none; color: #ffe14d; white-space: pre; margin: 0; padding: 0;
          transform-origin: 0 0; z-index: 2147483644; display: none; }
        .save { margin-top: 6px; font-size: 12px; color: #9aa4b5; }
        .save.on { color: #ffd84d; font-weight: 600; }
        .savebtn { margin-left: auto; cursor: pointer; background: #2d3340; color: #ddd; border: 0; border-radius: 6px; padding: 2px 8px; font-size: 13px; }
        .savebtn.on { background: #5a4a00; color: #ffd84d; }
        .savebtn:hover { filter: brightness(1.2); }
        .micnote { position: fixed; left: 16px; bottom: 16px; z-index: 2147483644; display: none; pointer-events: auto; max-width: 440px;
          background: rgba(0,0,0,.78); color: #eee; font: 13px/1.5 -apple-system, "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif; padding: 8px 10px; border-radius: 10px; }
        .micnote .micbtn { all: unset; cursor: pointer; background: #3a3f4b; color: #eee; font-weight: 600; padding: 4px 10px; border-radius: 8px; margin-left: 10px; }
        .micnote .micbtn:hover { filter: brightness(1.08); }
        .micnote .mictip { color: #ffd84d; font-weight: 600; }
        .micnote .micx { all: unset; cursor: pointer; color: #999; margin-left: 8px; padding: 0 4px; }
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
        .ja { font-size: 16px; color: #ffd84d; margin: 4px 0 6px; font-weight: 600; }
        .jpos { margin: 2px 0; color: #ddd; }
        .tag { display: inline-block; font-size: 11px; color: #9ad; border: 1px solid #456;
          border-radius: 4px; padding: 0 5px; margin-right: 6px; }
        hr { border: 0; border-top: 1px solid #333a46; margin: 8px 0; }
        .pos { margin-top: 6px; }
        ol { margin: 2px 0 0; padding-left: 20px; }
        li { margin: 2px 0; }
        .ex { color: #9aa4b5; font-style: italic; }
        .muted { color: #8a93a3; }
        .lemma { color: #8a93a3; font-size: 12px; }
        .label { color: #9ad; font-size: 12px; font-weight: 600; margin-bottom: 4px; }
        .en-s { color: #fff; margin-bottom: 4px; }
        .ja-s { color: #ddd; }
        .hl { background: rgba(255,214,0,.28); color: #ffe066; border-radius: 3px; padding: 0 2px; }
        .term.on { background: rgba(255,214,0,.28); color: #ffe066; border-radius: 3px; padding: 0 2px; }
        .pick { margin-top: 6px; color: #fff; }
        .pick:empty { display: none; }
        .pick b { color: #ffd84d; }
      </style>
      <div class="savedlayer"></div>
      <div class="mark"></div>
      <div class="jasub"><span></span><br><span class="m"></span></div>
      <div class="micnote"><span class="mictip">🎙 声に合わせるには ${/Mac/.test(navigator.platform) ? "⌥ Option + ⇧ Shift + S" : "Alt + Shift + S"} を押す</span><button class="micbtn" title="画面共有のしくみで音声を取り込みます（画面の上に共有中の表示が出ます）">共有で始める</button><button class="micx" title="閉じる">✕</button><span class="micerr"></span></div>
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
    h += `<button class="savebtn${isSaved ? " on" : ""}" title="単語帳に保存">${isSaved ? "★" : "☆"}</button>`;
    h += `<button class="spk" style="margin-left:0" title="発音">🔊</button></div>`;
    h += `<div class="save${isSaved ? " on" : ""}">${isSaved ? "★ 単語帳に保存済み（単語をクリックで削除）" : "単語をクリックすると単語帳に保存します"}</div>`;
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
    if (inPopupZone(lastX, lastY)) return; // ポップアップを見ている間はそのまま

    const { hit, overText, lineText } = scanAt(lastX, lastY);

    if (overText) {
      if (!hoverSuspended) pauseVideo();
      prefetchLine(lineText);
    }

    const target = settings.requireShift && !shiftDown ? null : hit;
    if (target) {
      if (!current || current.node !== target.node || current.start !== target.start) {
        show(target);
      }
    } else if (current) {
      hideNow();
    }

    if (!overText && !current) resumeVideo();
  }

  const schedule = () => {
    if (!rafPending) { rafPending = true; requestAnimationFrame(update); }
  };

  let mouseInside = false;
  let hoverSuspended = null; // 矢印キーで移動した直後は、マウスを動かすまで字幕ホバーで止めない
  document.addEventListener("mousemove", (e) => {
    lastX = e.clientX; lastY = e.clientY;
    mouseInside = true;
    if (hoverSuspended && Math.hypot(lastX - hoverSuspended.x, lastY - hoverSuspended.y) > 6) hoverSuspended = null;
    schedule();
  }, true);

  // マウスが画面外に出たら閉じて再開
  const onLeave = () => { mouseInside = false; hideNow(); resumeVideo(); };
  document.documentElement.addEventListener("mouseleave", onLeave);
  window.addEventListener("blur", onLeave);

  // マウスを動かさなくても、字幕が変わったり移動したりしたら判定し直す
  // （カーソルの下から字幕が消えたのに止まったまま、を防ぐ）
  setInterval(() => { if (mouseInside && !document.hidden) schedule(); }, 400);

  // 単語の上で押されたか判定して保存する（nav.js がページ読み込み前に登録した window の
  // リスナーから呼ばれる。Disney+ より先に受け取るため）。単語の上なら true を返す。
  window.__subdictWordPress = (e) => {
    if (!settings.enabled) return false;
    const path = e.composedPath ? e.composedPath() : [];
    if (box && path.includes(box)) return false; // ポップアップ内のボタンなど
    const x = e.clientX, y = e.clientY;
    const hit = current && inRect(current.rect, x, y, 2) ? current : scanAt(x, y).hit;
    if (!hit) return false;
    log("press on word: " + hit.word + (path.includes(mark) ? " (mark)" : " (covered)"));
    if (Date.now() - lastToggleAt >= 400) {
      if (!current || current.node !== hit.node || current.start !== hit.start) show(hit);
      toggleSave(hit);
    }
    return true;
  };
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
    yt: IS_YT ? (() => { try {
      const segs = [...document.querySelectorAll(".ytp-caption-segment")];
      return { containers: scanRoots().length, segments: segs.slice(0, 4).map((e) => e.textContent.slice(0, 50)), enNodes: nativeEnglishNodes().length,
        visible: segs.slice(0, 2).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height), e.firstChild ? isVisibleText(e, r) : null]; }),
        jaHost: !!(host && host.isConnected), jaBox: shadow ? (shadow.querySelector(".jasub") || {}).style?.display : null };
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
    if (IS_YT || !settings.enabled || !settings.hideCursor || !mouseInside || !hasPlayer() || wbOpen) return; // YouTube は自分でカーソルを消す。単語帳を開いているあいだは消さない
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
  const pageTitle = () => (document.title || "").replace(/\s*\|\s*Disney\+.*$/i, "").replace(/\s*-\s*YouTube$/i, "").replace(/^\(\d+\)\s*/, "").trim();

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
        if (r && r.noAuth) { const line = box && box.querySelector(".save"); if (line && line.classList.contains("on")) line.textContent = "★ 保存しました。Meemory と連携していないので、Meemory には送られません（拡張機能のアイコンから連携できます）"; }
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
      if (sb) { sb.classList.toggle("on", saved); sb.textContent = saved ? "★" : "☆"; }
      if (line) {
        line.classList.toggle("on", saved);
        line.textContent = saved ? "★ 単語帳に保存しました（もう一度クリックで削除）" : "単語帳から削除しました";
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
  const HL_CSS = `::highlight(${HL_NAME}) { color: #ffe14d; -webkit-text-fill-color: #ffe14d; }`;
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
      const fs = parseFloat(getComputedStyle(el).fontSize) || 0;
      // 字幕らしい場所（画面の下寄り・中央・大きめの文字）にあるものだけ
      if (r.top + r.height / 2 < H * 0.45 || Math.abs((r.left + r.right) / 2 - W / 2) > W * 0.25 || fs < H * 0.02) continue;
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
    if (IS_YT) return; // YouTube には二重字幕の問題はない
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
        if (L.length >= 3) { if (!blocks.some((b) => b.el === el)) blocks.push({ el, L }); break; }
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
      if (sr && sr !== shadow && !observedRoots.has(sr)) { observedRoots.add(sr); mo.observe(sr, MO_OPTS); }
    });
  }
  setInterval(hideDuplicateSubs, 300);

  // =====================================================================
  //  日本語字幕を自分で出す（デュアル字幕の拡張機能が字幕を出していないときだけ）
  //  Disney+ の英語字幕のすぐ下に、同じ時間の日本語字幕を表示する
  // =====================================================================
  let jaNodes = [];   // いま画面に出ている Disney+ の英語字幕の文字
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
        if (!r.width || !r.height || (!IS_YT && r.top + r.height / 2 < H * 0.35)) return; // 画面の下の方だけ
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
  function updateJa2() {
    if (!jaVisibleWanted() || !window.__subdictJaNow) { jaText = ""; jaText2 = ""; jaSrc = ""; drawJa(); return; }
    jaNodes = currentEnglishNodes();
    jaSrc = jaNodes.map((n) => n.nodeValue.trim()).join(" ");
    const src = jaNodes.map((n) => n.nodeValue.trim()).filter(Boolean).join(" ");
    if (settings.jaMachine) {
      // 機械翻訳だけ：いま画面に出ている英語の文をそのまま日本語に訳す（かならず英語と同じ内容になる）
      jaText2 = "";
      if (!src) { machineSrc = ""; jaText = ""; drawJa(); return; }
      machineFor(src, (ja) => { if (settings.jaMachine) { jaText = ja; drawJa(); } });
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
  let shiftEl = null, enShift = 0;
  function appliedShift() {
    if (!shiftEl || !shiftEl.isConnected) return 0;
    const v = shiftEl.style.getPropertyValue("translate");
    const m = v && v.match(/-?([\d.]+)px\s*$/);
    return m ? parseFloat(m[1]) : 0; // Disney+ が書き換えて消えていたら 0
  }
  function setShift(px) {
    enShift = px;
    if (!shiftEl) return;
    if (px > 0) shiftEl.style.setProperty("translate", "0px -" + px + "px", "important");
    else shiftEl.style.removeProperty("translate");
  }
  function clearShift() { if (shiftEl && shiftEl.isConnected) shiftEl.style.removeProperty("translate"); shiftEl = null; enShift = 0; }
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
      fs = Math.max(fs, parseFloat(getComputedStyle(n.parentElement).fontSize) || 0);
    }
    return bottom > -Infinity ? { x: (left + right) / 2, bottom, fs } : null;
  }

  function drawJa() {
    const el = shadow && shadow.querySelector(".jasub");
    if (!jaText && !jaText2) { clearShift(); paintNativeBg([]); if (el) el.style.display = "none"; return; }
    ensureUI();
    attachHost();
    const box = shadow.querySelector(".jasub");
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
    paintNativeBg(nodes);

    // ずらす入れ物（英語の行を全部含むもの）
    const region = subRegion && subRegion.isConnected && nodes.every((n) => subRegion.contains(n)) ? subRegion : regionOf(nodes);
    if (region !== shiftEl) { clearShift(); shiftEl = region; }

    let pos = measure(nodes);
    const jfs = Math.max(14, Math.round((pos.fs || 28) * 0.78));
    span.style.fontSize = jfs + "px";
    m.style.fontSize = Math.max(12, Math.round(jfs * 0.8)) + "px";
    m.style.fontFamily = span.style.fontFamily; m.style.textShadow = span.style.textShadow;
    box.style.left = pos.x + "px";
    box.style.top = (pos.bottom + 6) + "px";
    box.style.display = "block";

    const H = bottomLimit(), h = box.offsetHeight || 0;
    const cur = appliedShift();
    const overflow = pos.bottom + 6 + h - (H - 8); // はみ出す量（マイナスなら余裕）
    let want = cur;
    if (overflow > 0) want = cur + Math.ceil(overflow);
    else if (cur > 0 && overflow < -4) want = Math.max(0, cur + Math.ceil(overflow) + 2);
    if (want !== cur || enShift !== cur) {
      setShift(want);
      pos = measure(nodes) || pos; // ずらしたあとの実際の位置を測り直す
    }
    // 英語のすぐ下に置く（測った実際の位置なので、英語と重ならない）
    box.style.left = pos.x + "px";
    box.style.top = (pos.bottom + 6) + "px";
  }

  setInterval(updateJa, 200);
  // 英語字幕が動いても（操作バーの表示など）ついていく
  (function followJa() { try { if (jaText || jaText2) drawJa(); } catch {} requestAnimationFrame(followJa); })();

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
  function sVid() {
    if (!syncVid || !syncVid.isConnected || Date.now() - syncVidAt > 3000) { syncVid = mainVid(); syncVidAt = Date.now(); }
    return syncVid;
  }
  function feedAudio(t, frames) {
    const v = sVid();
    // v3.10.4: 止めているあいだ・飛ばしているあいだも音声は届いている（無音）。届いた時刻だけは覚える
    // （覚えないと、1.5秒以上止めたとき「音声がない」と判断して、その字幕を全部白くしていた。
    //  単語を保存しようとマウスを乗せて止まったときに、まだ話していない単語まで白くなっていた）
    if (v && (v.paused || v.seeking)) { lastAudioAt = Date.now(); return; }
    if (!v) return;
    const now = Date.now(), rate = v.playbackRate || 1;
    for (let k = 0; k < frames.length; k++) {
      const ep = t - (frames.length - 1 - k) * 10; // このフレームが聞こえる時刻
      env.push({ vt: v.currentTime + ((ep - now) / 1000) * rate, db: frames[k] });
    }
    while (env.length > 3000) env.shift(); // 30秒分だけ残す
    lastAudioAt = now; audioFrames += frames.length;
  }
  // v3.8.0: 声かどうかを見分ける AI（Silero VAD）の結果。32ミリ秒ごとの「人の声らしさ」（0〜1）。いまは記録だけ
  const vpEnv = [];
  let vadMsLast = null;
  function feedVadP(t, step, ps) {
    const v = sVid();
    if (!v || v.paused || v.seeking) return;
    const now = Date.now(), rate = v.playbackRate || 1;
    for (let k = 0; k < ps.length; k++) {
      const ep = t - (ps.length - 1 - k) * step; // このまとまりの終わりが聞こえる時刻
      vpEnv.push({ vt: v.currentTime + ((ep - now) / 1000) * rate, p: ps[k] });
    }
    while (vpEnv.length > 1000) vpEnv.shift(); // 32秒分
  }
  try {
    chrome.runtime.onMessage.addListener((m) => {
      if (m && m.type === "vadp" && Array.isArray(m.ps)) { feedVadP(m.t, m.step || 32, m.ps); vadMsLast = m.ms; }
      if (m && m.type === "vad" && Array.isArray(m.frames)) feedAudio(m.t, m.frames);
      if (m && m.type === "audioEnded") lastAudioAt = 0;
    });
  } catch {}

  // v3.10.4: 飛ばした直後の字幕で、もう話し終えた先頭の単語を外す（外した単語はふつうの白のまま。残りの単語の音節は0から数え直す）
  const SYNC_SEEK_FRESH = 0.35; // 字幕が出てからこれ以内に飛んだときは、最初から声に合わせる
  const SYNC_SEEK_ALL = 0.85; // 字幕の長さのこれ以上たっていたら、全部出す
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
        words.push({ node, start: a, end: b, syl: silent ? 0 : syllables(m[0]) });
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
::highlight(subdict-now){color:#7fdcff;-webkit-text-fill-color:#7fdcff;}
::highlight(subdict-dimsaved){color:rgba(255,225,77,.42);-webkit-text-fill-color:rgba(255,225,77,.42);}`;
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
  const alignHist = [], cueHist = [];
  // ---- v3.2: ずれた瞬間の記録（Z キー）。診断ログの wordSync.zure に入る ----
  // 単語ごとに「モデルが聞き取った話し始め（said）」「白くした時刻（shown）」を、字幕が出た時刻からの秒で残す
  let prevDetail = null;
  const zureLog = [];
  function cueDetail(c) {
    if (!c) return null;
    const v = sVid();
    return {
      text: c.src.replace(/\n/g, " / ").slice(0, 120), sec: v ? +(v.currentTime - c.from).toFixed(2) : null,
      ct: c.ct ? [+(c.ct.start - c.from).toFixed(2), +(c.ct.end - c.from).toFixed(2)] : null,
      all: !!c.all, voice: c.voiceRel != null ? c.voiceRel : null,
      model: c.al ? { words: c.al.reachedWords, tok: c.al.reachedTok + "/" + c.al.totalTok } : (c.sent ? "結果なし" : "使っていない"),
      words: c.words.map((w, i) => ({ w: w.node.nodeValue.slice(w.start, w.end), syl: w.syl, said: c.saidRel ? c.saidRel[i] : null, shown: c.revealAt && c.revealAt[i] != null ? c.revealAt[i] : null, by: c.revealBy && c.revealBy[i] || null })),
      // v3.6.4: 再現テスト用。字幕が出る0.3秒前から今までの音の大きさ（0.01秒ごと・dB）と、モデルの結果の記録
      replay: (() => {
        try {
          const seg = env.filter((e) => e.vt >= c.from - 0.3 && e.vt <= (v ? v.currentTime : Infinity));
          // v3.8.0: 声らしさ（Silero VAD）。vp = [[字幕が出た時刻からの秒（その32ミリ秒の終わり）, 声らしさ], ...]
          const vps = vpEnv.filter((e) => e.vt >= c.from - 0.3 && e.vt <= (v ? v.currentTime : Infinity));
          return { t0: seg.length ? +(seg[0].vt - c.from).toFixed(2) : null, db: seg.map((e) => Math.round(e.db)), thr: lastInfo ? +lastInfo.thr.toFixed(1) : null, model: c.alLog || [],
            vp: vps.map((e) => [+(e.vt - c.from).toFixed(3), e.p]) };
        } catch { return null; }
      })()
    };
  }
  function zureToast() {
    try {
      ensureUI(); attachHost();
      const d = document.createElement("div");
      d.textContent = "ずれを記録しました（診断ログに入ります）";
      d.style.cssText = "position:fixed;left:50%;top:12%;transform:translateX(-50%);z-index:2147483647;background:rgba(20,22,28,.88);color:#fff;font:600 15px/1.4 system-ui,sans-serif;padding:8px 16px;border-radius:999px;pointer-events:none;transition:opacity .3s";
      shadow.appendChild(d);
      setTimeout(() => { d.style.opacity = "0"; }, 1200);
      setTimeout(() => d.remove(), 1600);
    } catch {}
  }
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
  const vtOf = (v, epoch) => v.currentTime - ((Date.now() - epoch) / 1000) * (v.playbackRate || 1);
  // v3.7.0: 字幕が変わるたびに、再現用の記録を自動で残す（音声とモデルを使った字幕だけ。最新 SYNC_AUTO_MAX 個）。
  // ポップアップの「再現用の記録をコピー」で取り出し、作業側で前の版と今の版を数字で比べる
  const autoLog = [];
  function endCue() {
    if (cur) { try { prevDetail = cueDetail(cur); } catch {} }
    if (cur && prevDetail && cur.sent && !cur.all && !cur.skip && cur.alLog && cur.alLog.length && prevDetail.replay && prevDetail.replay.db.length) {
      autoLog.push(prevDetail);
      if (autoLog.length > SYNC_AUTO_MAX) autoLog.shift();
    }
    if (cur) { cueHist.push({ w: cur.words.length, done: cur.done, al: cur.al ? cur.al.reachedWords : null, ct: !!cur.ct, sec: +((sVid() ? sVid().currentTime : 0) - cur.from).toFixed(1) }); if (cueHist.length > 15) cueHist.shift(); }
    if (cur && cur.sent) { try { chrome.runtime.sendMessage({ type: "alignEnd", cueId: cur.id }).catch(() => {}); } catch {} }
    cur = null;
  }
  function syncTick() {
    const mode = settings.enabled ? settings.wordSync : "off";
    if (!mode || mode === "off") { endCue(); clearSync(); showMicNote(false); return; }
    const v = sVid();
    const nodes = currentEnglishNodes();
    const src = nodes.map((n) => n.nodeValue).join("\n");
    if (!v || !nodes.length || !src.trim()) { endCue(); clearSync(); return; }
    if (!cur || cur.src !== src || cur.words.some((w) => !w.node.isConnected)) {
      const same = cur && cur.src === src; // 文は同じで部品だけ作り直された
      const b = buildWords(nodes);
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
        // v3.10.4: 飛ばした直後に出た字幕。字幕データの時刻が分かれば、もう話し終えた単語だけ白く出し、残りは声に合わせる
        // （今までは全部白く出していたので、飛ばしたあとの最初の字幕が、ふつうの白い字幕になっていた）
        let all = false, skip = 0;
        if (Date.now() - lastSeekedAt < 400) {
          const lead = ct ? v.currentTime - ct.start : null; // 字幕が出てから、もう何秒たっているか
          if (lead == null) all = true; // 字幕データの時刻が分からないときは今までどおり
          else if (lead > SYNC_SEEK_FRESH) {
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
        // 音声認識モデルに、この字幕の単語がいつ話されたかを調べてもらう
        if (!cur.all && Date.now() - lastAudioAt < 1500 && settings.syncModel !== false) {
          cur.sent = true;
          try {
            chrome.runtime.sendMessage({ type: "alignCue", cueId: cur.id, startEpoch: Date.now(),
              words: cur.words.map((w) => (w.syl ? w.node.nodeValue.slice(w.start, w.end) : null)) }).catch(() => {});
          } catch {}
        }
      }
    }
    // 字幕が出たときにまだ音声が届いていなかった（タブを開き直した直後など）場合は、届いた時点でモデルに頼む
    if (!cur.sent && !cur.all && Date.now() - lastAudioAt < 1500 && settings.syncModel !== false) {
      cur.sent = true;
      try {
        chrome.runtime.sendMessage({ type: "alignCue", cueId: cur.id, startEpoch: Date.now() - Math.max(0, v.currentTime - cur.from) * 1000 / (v.playbackRate || 1),
          words: cur.words.map((w) => (w.syl ? w.node.nodeValue.slice(w.start, w.end) : null)) }).catch(() => {});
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
        n = cur.words.length; // 字幕の途中から音声が届いた：もう全部出ているので、そのまま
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
      done = useAudio && !cur.all ? paceReveal(cur, n) : Math.max(cur.done, n);
      if (!useAudio) { cur.done = 0; paintSync(cur.words, cur.words.length, mode); return; }
      // v3.5.0: 字幕が出た直後の一瞬は、必ず薄いまま見せる（最初の単語が最初から白く見えないように）
      if (cur.done === 0 && done > 0 && performance.now() - cur.bornAt < SYNC_FIRST_HOLD_MS) done = 0;
      if (v.paused) done = cur.done;
    }
    if (cur.revealAt) for (let i = cur.done; i < done; i++) { cur.revealAt[i] = +(v.currentTime - cur.from).toFixed(2); cur.revealBy[i] = cur.all ? "all" : cur.rule || "?"; } // 白くした時刻と理由（ずれの記録用）
    cur.done = done;
    const hold = v.paused || document.hidden;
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
          // 古い結果で戻らないように
          if (!cur.al || m.audioEnd >= cur.al.audioEnd) {
            // モデルが聞き取れた単語が増えた時刻（止まっているかどうかの判断に使う）
            if (!cur.al || m.reachedWords > cur.al.reachedWords) cur.alProgAt = Date.now();
            cur.al = { ...m, recvAt: Date.now() };
            // v3.6.4: 再現テスト用に、結果が届いた時刻・モデルが聞き終わった位置・単語の時刻を残す（字幕が出た時刻からの秒）
            try {
              const v = sVid();
              if (v && cur.alLog && cur.alLog.length < 80) cur.alLog.push({
                r: +(v.currentTime - cur.from).toFixed(2), ae: +(vtOf(v, m.audioEnd) - cur.from).toFixed(2),
                w: Array.isArray(m.wordTimes) ? m.wordTimes.map((ep) => (ep == null ? null : +(vtOf(v, ep) - cur.from).toFixed(2))) : null
              });
            } catch {}
          }
        }
      }
      if (m.type === "modelStatus") modelStatus = m.status;
      if (m.type === "audioStarted") {
        micError(""); showMicNote(false);
        // ショートカットで音声を使い始めたときも、「しない」なら「薄く出して話した単語から白く」にする
        if (settings.wordSync === "off") { settings.wordSync = "color"; try { chrome.storage.sync.set({ wordSync: "color" }); } catch {} }
      }
      if (m.type === "audioError") { showMicNote(true); micError("ショートカットキーで始められませんでした：" + m.error); }
    });
  } catch {}
  // ---- 音声が使われていないときに、画面の左下に「声に合わせる」ボタンを出す ----
  let micShown = false, micClosedAt = 0, micWired = false;
  function showMicNote(on) {
    if (on && Date.now() - micClosedAt < 10 * 60 * 1000) on = false; // ✕で閉じたら10分は出さない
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
      el.querySelector(".micbtn").addEventListener("click", (e) => { e.preventDefault(); startDisplayAudio(); });
      el.querySelector(".micx").addEventListener("click", (e) => { e.preventDefault(); micClosedAt = Date.now(); showMicNote(false); });
    }
    el.style.display = on ? "block" : "none";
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
    if (dur && now >= c.from + dur - 0.1) { c.rule = "end"; return N; }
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
  function planModel(c, v, now, info, known, k) {
    const W = c.words, N = W.length;
    const firstSpoken = W.findIndex((w) => w.syl > 0);
    // v3.5.2: モデルが字幕の出る前（0.1秒より前）の音に当てた単語は、前のせりふの音と取り違えているので使わない
    for (let i = 0; i < N; i++) if (known[i] != null && known[i] < c.from - 0.1) known[i] = null;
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
    c.rule = n - 1 <= k ? "model" : "onset"; // model=モデルが確かめた／onset=予想（音節の立ち上がりを確かめた）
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
  const SYNC_MIN_RATE = 4.5, SYNC_HEAR_MS = 0, SYNC_LEAD_MS = 300, SYNC_LEAD_FRESH_MS = 300, SYNC_MAX_RATE = 9, SYNC_MAX_RATE_FRESH = 13, SYNC_STEP_MS = 0, SYNC_END_GAP = 0.1, SYNC_VOICE_AFTER = 0.03, SYNC_FIRST_HOLD_MS = 60, SYNC_MAX_SPEECH_RATE = 8, SYNC_CTC_LAG = 0.2, SYNC_STALL_MS = 600, SYNC_TAIL_SILENT = 0.3, SYNC_TAIL_SYL = 4, SYNC_TAIL_PEAKS = 0.7, SYNC_PEAK_RATIO = 0.6, SYNC_ONSET_DB = 6, SYNC_ONSET_SKIP = 0.08, SYNC_ONSET_HOLD = 0.05, SYNC_PAUSE_AFTER = 0.15, SYNC_PAUSE_REL = 8, SYNC_PAUSE_HOLD = 0.08, SYNC_ONSET_RATIO = 1.0, SYNC_AUTO_MAX = 60, SYNC_TAIL_SEC = 0.08, SYNC_STALL_VOICED = 0.5, SYNC_PAUSE_GAP = 0.3, SYNC_PAUSE_CONFIRM = 0.1; // 記録（Zキー）を再生したテストで、ずれが小さく・まとめて白くならないように決めた値
  function syncDiag() {
    return {
      mode: settings.wordSync, model: settings.syncModel !== false, audio: Date.now() - lastAudioAt < 1500, frames: audioFrames,
      modelStatus, lastAlign, alignHist, cueHist, zure: zureLog, autoCues: autoLog.length, vad: { frames: vpEnv.length, ms: vadMsLast, last: vpEnv.slice(-5).map((e) => e.p) },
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
    .wbBtn b { color: #ffd84d; }
    .wbBtn .n { display: inline-block; background: #5a4a00; color: #ffd84d; border-radius: 999px; padding: 0 8px; font-size: 12px; }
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
    .wrow { display: flex; align-items: center; gap: 8px; }
    .wph h2 { margin: 0; font-size: 17px; font-weight: 700; color: #fff; }
    .wcnt { color: #8f98a8; font-size: 12px; }
    .wx { all: unset; margin-left: auto; color: #aaa; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 6px; font-size: 16px;
      transition: background .15s, color .15s, transform .2s; }
    .wx:hover { background: #2d3340; color: #fff; transform: rotate(90deg); }
    .wx:active { transform: rotate(90deg) scale(.88); }
    .wseg { display: flex; background: #0f1115; border: 1px solid #2c313c; border-radius: 8px; padding: 2px; position: relative; }
    .wseg::before { content: ""; position: absolute; top: 2px; bottom: 2px; left: 2px; width: calc(50% - 2px); background: #262a33; border-radius: 6px; transition: transform .32s ${WBE}; }
    .wseg.r::before { transform: translateX(100%); }
    .wseg button { all: unset; position: relative; flex: 1; text-align: center; padding: 4px 0; border-radius: 6px; font-size: 13px; color: #8f98a8; transition: color .2s; }
    .wseg button.on { color: #fff; font-weight: 600; }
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
    .wmb .dot { position: absolute; top: 4px; right: 4px; width: 7px; height: 7px; border-radius: 50%; background: #ffd84d; transform: scale(0); transition: transform .3s cubic-bezier(.34,1.8,.64,1); }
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
    .wmenu .ck { width: 14px; color: #ffd84d; font-weight: 700; }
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
    .wja { color: #ffd84d; font-weight: 600; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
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
    .whl { background: rgba(255,214,0,.28); color: #ffe066; border-radius: 3px; padding: 0 2px; }
    .wsja { color: #c9ced6; font-size: 12px; display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows .3s ${WBE}, opacity .25s; }
    .wsja > div { overflow: hidden; }
    .wc.open .wsja { grid-template-rows: 1fr; opacity: 1; }
    .wmeta { color: #8f98a8; font-size: 11px; margin-top: 1px; display: flex; gap: 6px; align-items: center; white-space: nowrap; overflow: hidden; }
    .wmeta .tt { overflow: hidden; text-overflow: ellipsis; }
    .wpf { font-size: 10px; font-weight: 700; border-radius: 4px; padding: 0 5px; line-height: 16px; flex: none; color: #fff; }
    .wpf.disney { background: #1b3a8c; } .wpf.netflix { background: #b1060f; } .wpf.youtube { background: #c4302b; } .wpf.prime { background: #1a6fa8; }
    .wempty { text-align: center; color: #8f98a8; padding: 40px 10px; animation: wbIn .4s ${WBE} both; }
    .wfoot { padding: 8px 12px; border-top: 1px solid #2c313c; color: #8f98a8; font-size: 12px; display: flex; gap: 8px; align-items: center; }
    .wfoot button { all: unset; margin-left: auto; color: #6ebeff; }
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
    .dbtn .sy .dt { width: 7px; height: 7px; border-radius: 50%; background: #5fd08f; }
    .dbtn .sy.ing .dt { background: #ffd84d; animation: wbSyP 1s ease-out infinite; }
    .dbtn .sy.bad .dt { background: #e0685a; }
    @keyframes wbSyP { from { box-shadow: 0 0 0 0 #ffd84d88; } to { box-shadow: 0 0 0 6px #ffd84d00; } }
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
    .dmenu .ck { width: 14px; color: #ffd84d; font-weight: 700; flex: none; }
    .dmenu .c { margin-left: auto; color: #8f98a8; font-size: 11px; flex: none; }
    .dmenu .it .nn { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .dmenu .it.new2 { animation: wbNewIn .5s cubic-bezier(.34,1.56,.64,1) both; }
    @keyframes wbNewIn { 0% { opacity: 0; transform: scale(.8); } 60% { background: #3b4b6a; } }
    .dmenu .em { color: #8f98a8; font-size: 12px; padding: 4px 8px; }
    .dmenu hr { border: 0; border-top: 1px solid #2c313c; margin: 4px 2px; }
    .dmenu .mk { color: #6ebeff; }
    .dmenu .mk .pl { display: inline-grid; place-items: center; width: 14px; font-weight: 700; transition: transform .3s ${WBE}; }
    .dmenu .mk:hover .pl { transform: rotate(90deg); }
    .nf { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .3s ${WBE}; }
    .nf.open { grid-template-rows: 1fr; }
    .nf > div { overflow: hidden; }
    .nf .row { display: flex; gap: 6px; padding: 4px 4px 2px; }
    .nf input { flex: 1; min-width: 0; background: #0f1115; border: 1px solid #4a5160; color: #e9ebef; border-radius: 7px; padding: 6px 9px; font: inherit; font-size: 14px; outline: none; cursor: text; }
    .nf input:focus { border-color: #6ebeff; }
    .nf input.bad { animation: wbShake .3s ease; border-color: #c0564a; }
    .nf .ok { all: unset; flex: none; background: #ffd84d; color: #1c1f26; font-weight: 700; font-size: 13px; border-radius: 7px; padding: 0 12px; transition: filter .12s, transform .1s; }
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
    .st.wait { background: #2c2a1a; color: #ffd84d; border: 1px solid #5a4a00; }
    .st.go { background: transparent; color: #ffd84d; border: 1.5px solid #8a7520; cursor: pointer; }
    .st.go:hover { background: #3a3313; border-color: #ffd84d; transform: scale(1.08); }
    .st.go:hover svg { transform: translateX(2px); }
    .st.go:active { transform: scale(.88); }
    .st.go.ing { pointer-events: none; border-color: #ffd84d; }
    .st.go.ing svg { animation: wbFly .45s cubic-bezier(.5,0,.75,0) forwards; }
    @keyframes wbFly { to { transform: translateX(18px); opacity: 0; } }
    .st.go.ing::after { content: ""; position: absolute; top: 2px; left: calc(50% - 8px); width: 16px; height: 16px; box-sizing: border-box; border-radius: 50%; border: 2px solid #ffd84d; border-right-color: transparent;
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
    .wtip b { color: #ffd84d; }
    .wtip .g { color: #8f98a8; }
    .wtip::after { content: ""; position: absolute; bottom: -5px; left: var(--ax, 14px); width: 8px; height: 8px; background: #0f1115; border-right: 1px solid #3a3f4b; border-bottom: 1px solid #3a3f4b; transform: rotate(45deg); }
    .wtip.dn::after { bottom: auto; top: -5px; transform: rotate(-135deg); }
    .wsend { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .35s ${WBE}; border-top: 1px solid transparent; }
    .wsend.open { grid-template-rows: 1fr; border-top-color: #2c313c; }
    .wsend > div { overflow: hidden; }
    .wsend .in2 { display: flex; align-items: center; gap: 8px; padding: 8px 12px; font-size: 12px; color: #c9ced6; }
    .wsend .in2 b { color: #ffd84d; }
    .wsend .all { all: unset; margin-left: auto; flex: none; background: #ffd84d; color: #1c1f26; font-weight: 700; border-radius: 7px; padding: 5px 12px; font-size: 12px; transition: filter .12s, transform .1s, opacity .2s; }
    .wsend .all:hover { filter: brightness(1.08); }
    .wsend .all:active { transform: scale(.93); }
    .wsend .all.busy { opacity: .5; pointer-events: none; }
    .wtoast { position: absolute; left: 50%; top: 12px; z-index: 5; transform: translate(-50%, -16px); opacity: 0; background: #232731; border: 1px solid #3a3f4b; color: #fff; border-radius: 999px;
      padding: 7px 14px; font-size: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.55); transition: opacity .2s, transform .35s ${WBE}; pointer-events: none; white-space: nowrap; max-width: 92%; overflow: hidden; text-overflow: ellipsis; }
    .wtoast.on { opacity: 1; transform: translate(-50%, 0); }
    .wtoast b { color: #ffd84d; }
    @media (prefers-reduced-motion: reduce) { .wbBtn, .wbPanel, .wbPanel *, .wtip { animation: none !important; transition: none !important; } }`;

  function wbEnsure() {
    ensureUI();
    if (wbEl) return;
    const st = document.createElement("style");
    st.textContent = WB_CSS;
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <button class="wbBtn" title="単語帳を開く">📒 <b>単語帳</b><span class="n"></span></button>
      <div class="wbPanel" role="dialog" aria-label="単語帳">
        <div class="wph">
          <div class="wrow"><h2>📒 単語帳</h2><span class="wcnt"></span><button class="wx" title="閉じる（Esc）">✕</button></div>
          <div class="dst">
            <button class="dbtn off"><span class="lb">送り先</span><span class="nm">Meemory を読み込み中…</span><span class="dc"></span><span class="sy"><i class="dt"></i><span class="syt"></span></span><span class="cv">▾</span></button>
            <div class="dmenu"></div>
          </div>
          <div class="wseg"><button class="on" data-f="all">すべて</button><button data-f="title">この作品</button></div>
          <div class="wsrow">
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
      mb: wrap.querySelector(".wmb"), menu: wrap.querySelector(".wmenu"), list: wrap.querySelector(".wlist"),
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
          <span class="wact"><button class="wspk" title="発音">🔊</button><button class="wdel">削除</button></span></div>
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
    wbEl.panel.classList.add("open"); wbEl.btn.classList.remove("show");
    wbDraw("panel");
    mmLoad(true);
  }
  function wbHide() {
    if (!wbEl || !wbOpen) return;
    wbOpen = false; wbMenu(false); mmMenu(false); mmTip(null); clearTimeout(mmPollT);
    wbEl.panel.classList.remove("open");
    try { wbEl.q.blur(); const a = shadow.activeElement; if (a && a.blur) a.blur(); } catch {}
    const v = wbPausedV; wbPausedV = null;
    if (v && v.isConnected && v.paused) v.play().catch(() => {});
    wbMoveAt = 0; // 閉じたあとはボタンを出しっぱなしにしない（マウスを動かすとまた出る）
    wbCheck();
  }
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
      if (wbEl) wbEl.btn.classList.remove("show");
      return;
    }
    if (wbOpen) return;
    wbEnsure(); attachHost();
    wbEl.n.textContent = Object.keys(book).length;
    wbEl.btn.classList.add("show");
  }
  let wbT = 0;
  const wbLater = () => { clearTimeout(wbT); wbT = setTimeout(wbCheck, 60); };
  function wbIdleArm() { clearTimeout(wbIdleT); wbIdleT = setTimeout(wbCheck, IDLE_MS + 30); }
  document.addEventListener("mousemove", (e) => {
    if (wbOpen) return;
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

  // テスト用：ページから音声データを渡せるようにする
  window.addEventListener("message", (e) => {
    if (e.source === window && e.data && e.data.__subdict === "vadtest") feedAudio(e.data.t, e.data.frames);
    if (e.source === window && e.data && e.data.__subdict === "cttest" && cur) cur.ct = e.data.ct;
    if (e.source === window && e.data && e.data.__subdict === "aligntest" && cur && cur.sent) cur.al = { ...e.data.m, cueId: cur.id, recvAt: Date.now() };
  });
})();
