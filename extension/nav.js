// ← → キーで「1つ前／1つ後の字幕の最初」へ移動する
(() => {
  if (window.__subdictNav) return;
  window.__subdictNav = true;

  // ---------- 診断ログ（設定画面の「診断ログをコピー」で取り出せる） ----------
  const LOG = [];
  const log = (m) => {
    const v = (() => { try { return mainVideo(); } catch { return null; } })();
    const st = v ? ` [t=${v.currentTime.toFixed(2)} ${v.paused ? "paused" : "playing"} rs=${v.readyState}${v.seeking ? " seeking" : ""}]` : "";
    LOG.push(new Date().toLocaleTimeString() + " " + m + st);
    if (LOG.length > 300) LOG.shift();
  };
  window.__subdictLog = log;
  for (const t of ["play", "pause", "waiting", "stalled", "seeking", "seeked", "playing", "error", "emptied", "abort"])
    document.addEventListener(t, (e) => { if (e.target instanceof HTMLVideoElement) log("video:" + t); }, true);
  try {
    chrome.runtime.onMessage.addListener((msg, _s, send) => {
      if (msg && msg.type === "getLog") {
        const v = mainVideo();
        send({
          url: location.href, frame: window === top ? "top" : "iframe",
          videos: findVideos().length, cues: cues.length, offset: offset.toFixed(2), history: history.length,
          state: v ? { t: v.currentTime, paused: v.paused, rs: v.readyState, ns: v.networkState, seeking: v.seeking,
            buffered: [...Array(v.buffered.length)].map((_, i) => [v.buffered.start(i).toFixed(1), v.buffered.end(i).toFixed(1)]) } : null,
          jaCues: jaCues.length, jaDiag: window.__subdictJaDiag && window.__subdictJaDiag(),
          jaMiss: jaMiss.slice(-30),
          jaSample: jaCues.slice(0, 2).concat(jaCues.slice(-2)), enSample: cues.slice(0, 2).concat(cues.slice(-2)),
          ext: (() => { try { return window.__subdictDiag && window.__subdictDiag(); } catch (e) { return String(e); } })(),
          log: LOG.slice(-150)
        });
      }
    });
  } catch {}

  const IS_YT = /(^|\.)youtube\.com$/.test(location.hostname);
  const IS_NF = /(^|\.)netflix\.com$/.test(location.hostname);
  const IS_PV = /(^|\.)(primevideo\.com|amazon\.co\.jp|amazon\.com)$/.test(location.hostname);
  // Netflix は video.currentTime を直接書くとエラーで止まるので、ページ側（hook.js）にプレーヤーの移動を頼む
  const setTime = (v, t) => { if (IS_NF) window.postMessage({ __subdict: "nfseek", t }, "*"); else v.currentTime = t; };
  // Netflix で SubBleat を休ませているあいだは、←/→ を横取りしない（ほかの拡張機能に任せる）
  let nfOff = false;
  if (IS_NF) try {
    const read = () => chrome.storage.sync.get({ enabled: true, nfEnabled: true }, (s) => (nfOff = !s.enabled || !s.nfEnabled));
    read();
    chrome.storage.onChanged.addListener((ch) => { if (ch.enabled || ch.nfEnabled) read(); });
  } catch {}
  if (IS_PV) try {
    const read = () => chrome.storage.sync.get({ enabled: true, pvEnabled: true }, (s) => (nfOff = !s.enabled || !s.pvEnabled));
    read();
    chrome.storage.onChanged.addListener((ch) => { if (ch.enabled || ch.pvEnabled) read(); });
  } catch {}
  let enabled = true;
  const onShorts = () => /(^|\.)youtube\.com$/.test(location.hostname) && location.pathname.startsWith("/shorts"); // v3.42.1
  try {
    chrome.storage.sync.get({ arrowNav: true }, (s) => (enabled = s.arrowNav));
    chrome.storage.onChanged.addListener((ch) => { if (ch.arrowNav) enabled = ch.arrowNav.newValue; });
  } catch {}

  // ---------- 字幕の時刻データ ----------
  let cues = []; // { start, end, norm }
  const jaCues = []; // 日本語字幕 { start, end, text }
  let ytFromJa = false; // v3.41.0
  window.__subdictYtFromJa = () => ytFromJa;
  const jaKeys = new Set();
  let curGen = 0;
  // 別の作品を開いたら、前の作品の字幕データと時刻合わせを全部捨てる
  function resetCues(g) {
    if (typeof g === "number") curGen = g;
    cues = [];
    cueKeys.clear();
    jaCues.length = 0;
    ytFromJa = false;
    jaPhrases = [];
    jaKeys.clear();
    offset = 0;
    deltas.length = 0;
    history.length = 0;
    try { window.__subdictResetTextOffs && window.__subdictResetTextOffs(); } catch {}
    try { log("reset subtitles for a new title (gen " + curGen + ")"); } catch {}
  }
  const cueKeys = new Set();

  // ---------- v3.41.3: YouTube の日本語の動画。日本語を話している切れ目で短く区切り、区切りごとに英語に訳して出す ----------
  let jaPhrases = [], jaBusy = false, jaFails = 0, jaWait = 0;
  const JA_GAP = 0.6, JA_MIN = 8, JA_MAX = 26, JA_HARD = 38;
  const jaLen = (w) => w.replace(/[\s。、！？!?.,]/g, "").length;
  const jaDur = (w) => 0.2 + 0.25 * Math.max(1, jaLen(w)); // その単語を話すのにかかる時間の上限（間を含めないため）
  const JA_MIN_SEC = 0.12; // 話す速さの上限（1文字の秒数）
  const JA_SEC = 0.22; // 時刻のない日本語で、手がかりがないときの1文字を話す時間の目安（秒）
  // YouTube の字幕データには、単語ごとの時刻がなく何文もひとかたまりの行がある。句読点と長さで分けて、時刻は見積もる。
  // ref（英語の吹き替えの字幕の単語と時刻）があれば、その行の間で実際に話しているところに合わせる。なければ文字数から
  function jaGuess(start, text, until, ref) {
    const parts = [];
    for (const m of text.replace(/\[[^\]]*\]/g, "").match(/[^。！？!?、]+[。！？!?、]*/g) || [])
      for (let i = 0; i < m.length; i += JA_MAX) parts.push(m.slice(i, i + JA_MAX));
    const total = parts.reduce((s, x) => s + jaLen(x), 0);
    const said = (ref || []).filter(([t]) => t >= start - 0.3 && t < until - 0.3);
    let done = 0;
    if (said.length > 1 && total && said[said.length - 1][0] + 0.6 - said[0][0] >= total * JA_MIN_SEC * 0.7) {
      const spans = said.map(([t, w], i) => [t, Math.min(said[i + 1] ? said[i + 1][0] - t : 0.6, 0.2 + 0.1 * w.length), w.length]);
      const all = spans.reduce((s, x) => s + x[2], 0);
      const timeAt = (f, begin) => {
        let left = f * all;
        for (const [t, d, k] of spans) { if (begin ? left < k : left <= k) return t + d * (left / k); left -= k; }
        const l = spans[spans.length - 1];
        return l[0] + l[1];
      };
      return parts.map((x) => {
        const at = timeAt(done / total, true);
        done += jaLen(x);
        return [at, x, Math.max(0.1, timeAt(done / total, false) - at)];
      });
    }
    const per = Math.min(JA_SEC, Math.max(0, until - start) / (total || 1));
    let at = start;
    return parts.map((x) => { const d = per * jaLen(x), r = [at, x, d]; at += d; return r; });
  }
  function jaSplit(list, ref) {
    const said = (ref || []).map(([t, w]) => [t, w.replace(/\[[^\]]*\]|>>/g, "").replace(/[^A-Za-z0-9']/g, "")]).filter((x) => x[1]).sort((a, b) => a[0] - b[0]);
    const words = [];
    // [笑い] などの音の説明だけの行は、せりふの区切りに数えない（直前のせりふがその時刻までに押し込まれてしまう）
    const lines = list.filter((c) => jaLen(c[2].replace(/\[[^\]]*\]/g, "")));
    let cursor = 0; // 前の行のせりふが終わる時刻
    lines.forEach(([s, , t, ws], i) => {
      const start = Math.max(s, cursor);
      // 次の行がすぐ始まるときも、1文字 JA_MIN_SEC 秒より速くはしない
      const need = jaLen(t.replace(/\[[^\]]*\]/g, "")) * JA_MIN_SEC;
      const until = Math.max(lines[i + 1] ? lines[i + 1][0] : s + 30, start + need);
      for (const [at, w, d] of ws || jaGuess(start, t, until, said)) {
        const x = w.replace(/\[[^\]]*\]/g, "").trim();
        if (!x) continue;
        const time = Math.max(at, cursor);
        words.push([time, x, d]);
        cursor = time + (d || 0.05);
      }
    });
    const out = [];
    let cur = [], len = 0;
    words.forEach(([t, w, d], i) => {
      const dur = d || jaDur(w);
      cur.push([t, w, d]); len += w.length;
      const next = words[i + 1];
      const gap = next ? next[0] - t - dur : Infinity;
      if (gap > JA_GAP || (/[。！？!?]$/.test(w) && len >= JA_MIN) || (/、$/.test(w) && len >= JA_MAX) || len >= JA_HARD) {
        const end = next ? Math.min(next[0], t + dur) : t + dur;
        const text = cur.map((x) => x[1]).join("");
        if (jaLen(text)) out.push({ start: cur[0][0], end, text, words: cur, done: false });
        cur = []; len = 0;
      }
    });
    return out;
  }
  // 英語の各単語の時刻を、日本語を話すペースに合わせて割り振る（間では進まない）
  function jaPace(p, english) {
    const ws = english.split(/\s+/).filter(Boolean);
    const spans = p.words.map(([t, w, d], i) => [t, Math.max(0, Math.min((p.words[i + 1] ? p.words[i + 1][0] : p.end) - t, d || jaDur(w))), jaLen(w)]).filter((x) => x[2]);
    const total = spans.reduce((s, x) => s + x[2], 0);
    const all = ws.reduce((s, w) => s + w.length + 1, 0);
    let at = 0;
    return ws.map((w) => {
      let left = (at / all) * total, time = p.start;
      at += w.length + 1;
      for (const [t, d, k] of spans) { time = t + d * Math.min(1, left / k); if (left < k) break; left -= k; }
      return [time, w];
    });
  }
  function jaSetEnglish(p, english) {
    const t = (english || "").replace(/\s+/g, " ").trim();
    p.done = true;
    if (!t || cueKeys.has(p.start.toFixed(2) + "|ja")) return;
    cueKeys.add(p.start.toFixed(2) + "|ja");
    cues.push({ start: p.start, end: p.end, norm: norm(t), text: t, words: jaPace(p, t), ja: p.text });
    cues.sort((a, b) => a.start - b.start);
    if (!deltas.length) { deltas.push(0); offset = 0; }
    logCues("en");
  }
  // extra.ai があれば Chrome 内蔵の AI に頼む（使えないときは background.js が Google 翻訳にして ai:false を返す）
  const jaTranslate = (text, extra) => new Promise((ok) => {
    try { chrome.runtime.sendMessage({ type: "translate", text, sl: "ja", tl: "en", ...extra }, (r) => ok(chrome.runtime.lastError || !r || r.error || !r.ja ? null : r)); }
    catch { ok(null); }
  });
  // v3.43.0: すぐ要る行（8秒以内）は速い Google 翻訳、その先の行は AI で少しずつ訳しておく
  const JA_SOON = 8, JA_AI_LINES = 4;
  let aiBusy = false, aiOffUntil = 0;
  async function jaAiPump(list, from, now) {
    if (aiBusy || Date.now() < aiOffUntil) return;
    const i = list.findIndex((p, k) => k >= from && !p.done && !p.busy && p.start >= now + JA_SOON && p.start <= now + 180);
    if (i < 0) return;
    const batch = [];
    for (let k = i; k < list.length && batch.length < JA_AI_LINES && !list[k].done && !list[k].busy; k++) batch.push(list[k]);
    aiBusy = true;
    for (const p of batch) { p.busy = true; p.text = jaFix(p.text, document.title); }
    try {
      const r = await jaTranslate(batch.map((p) => p.text).join("\n"), { ai: true, prev: list.slice(Math.max(0, i - 2), i).map((p) => p.text), title: document.title.replace(/ - YouTube$/, "") });
      if (!r || !r.ai) aiOffUntil = Date.now() + 60000; // 使えないパソコン・失敗：しばらく Google 翻訳だけにする
      if (list !== jaPhrases || !r) return;
      const parts = r.ja.split("\n").filter((x) => x.trim());
      if (parts.length === batch.length) parts.forEach((x, k) => { if (!batch[k].done) jaSetEnglish(batch[k], x); });
    } finally { for (const p of batch) p.busy = false; aiBusy = false; }
  }
  // 自動字幕は、イクラ（魚の卵）などをひらがなで書くことがあり、翻訳が別の意味（いくら＝値段）になる。
  // 動画のタイトルにカタカナで書かれた言葉（3文字以上。2文字は別の言葉の一部になりやすい）がひらがなで出てきたら、カタカナに直す
  function jaFix(text, title) {
    for (const k of new Set(title.match(/[ァ-ヴー]{3,}/g) || [])) {
      const h = k.replace(/[ァ-ヴ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
      text = text.replace(new RegExp(h, "g"), (m, i, all) => {
        if (h !== "いくら") return k;
        const rest = all.slice(i + m.length).split(/[。！？!?]/)[0], end = all.slice(i + m.length);
        // 値段や「いくら〜ても」の言い方は、そのままにする
        if (/^(です|でしょ|だろ|だった|[？?]|か(?!ら)|でも|何でも|なんでも|まで|くらい|ぐらい|した|する|かか|で(す|売|買))/.test(end)) return m;
        if (!/^[をがはのとも]/.test(end) && /ても|でも/.test(rest)) return m;
        return k;
      });
    }
    return text;
  }
  // いま見ているところから先を、まとめて少しずつ訳す（10分先まで。移動したら、移動した先から）
  async function jaPump() {
    if (!jaPhrases.length) return;
    const v = getVideo();
    const now = v ? v.currentTime : 0;
    const first = jaPhrases.findIndex((p) => !p.done && p.end >= now - 8);
    if (first >= 0) jaAiPump(jaPhrases, first, now).catch(() => {});
    if (jaBusy || Date.now() < jaWait) return;
    // AI が使えるあいだは、Google 翻訳はすぐ要る行だけ
    const horizon = Date.now() < aiOffUntil ? 600 : JA_SOON;
    const free = (p) => !p.busy || p.start <= now + 3; // AI が間に合いそうにない行は Google 翻訳で出す
    let i = jaPhrases.findIndex((p) => !p.done && free(p) && p.end >= now - 8 && p.start <= now + horizon);
    if (i < 0) return;
    const batch = [];
    for (let size = 0; i < jaPhrases.length && !jaPhrases[i].done && free(jaPhrases[i]) && jaPhrases[i].start <= now + horizon && size + jaPhrases[i].text.length <= 300; i++) { batch.push(jaPhrases[i]); size += jaPhrases[i].text.length + 1; }
    jaBusy = true;
    const list = jaPhrases;
    for (const p of batch) p.text = jaFix(p.text, document.title);
    try {
      const r = await jaTranslate(batch.map((p) => p.text).join("\n"));
      let parts = r === null ? null : r.ja.split("\n").filter((x) => x.trim());
      if (parts && parts.length !== batch.length) { // 行の数がずれたら、1つずつ訳す
        parts = [];
        for (const p of batch) { const one = await jaTranslate(p.text); if (one === null) break; parts.push(one.ja); }
        if (!parts.length) parts = null;
      }
      if (list !== jaPhrases) return; // 別の動画になった
      if (!parts) {
        jaWait = Date.now() + 3000 * ++jaFails;
        if (jaFails === 3) window.postMessage({ __subdict: "jafail" }, "*");
        return;
      }
      jaFails = 0;
      parts.forEach((x, k) => jaSetEnglish(batch[k], x));
      jaWait = Date.now() + 250;
    } finally { jaBusy = false; }
  }
  setInterval(() => { jaPump().catch(() => {}); }, 200);
  // v3.21.1: 日本語字幕が出なかった字幕の記録（診断ログ用。最近30件。表示の動きには使わない）
  const jaMiss = [];
  let lastCueLog = 0, cueLogGen = -1;
  function logCues(lang) {
    const now = Date.now();
    if (cueLogGen !== curGen) { cueLogGen = curGen; lastCueLog = 0; }
    if (now - lastCueLog < 2000) return;
    lastCueLog = now;
    try { log(`cues en ${cues.length} / ja ${jaCues.length}（${lang} が届いた）`); } catch {}
  }
  let offset = 0; // 字幕データの時刻 → 動画の再生位置 のずれ
  const deltas = [];
  // Disney+ はシーク（←/→、10秒移動など）のあと、動画の再生位置の数え方が変わることがある。
  // そのため、シークのあとは「前に覚えたずれ」を信じすぎず、次に確実に一致したときに測り直す
  let relearnDeltas = false, relearnText = false;
  document.addEventListener("seeked", (e) => { if (e.target instanceof HTMLVideoElement) { relearnDeltas = true; relearnText = true; } }, true);
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  window.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || !d) return;
    if (d.__subdict === "reset") { resetCues(d.gen); return; }
    if (d.__subdict === "log" && typeof d.m === "string") { log(d.m.slice(0, 200)); return; }
    if (d.__subdict !== "cues" || !Array.isArray(d.cues)) return;
    if (d.fromJa) ytFromJa = true; // v3.41.0: 日本語の動画（英語は翻訳、日本語が元の字幕）
    if (typeof d.gen === "number" && d.gen < curGen) return; // 前の作品のデータは使わない
    if (d.lang === "jawords") {
      jaPhrases = jaSplit(d.cues, d.ref);
      jaCues.length = 0;
      for (const p of jaPhrases) jaCues.push({ start: p.start, end: p.end, text: p.text });
      jaFails = 0; jaWait = 0;
      logCues("ja");
      return;
    }
    if (d.lang === "ja") {
      let addedJa = false;
      for (const [s, en, t] of d.cues) {
        const key = s.toFixed(2) + "|" + t;
        if (jaKeys.has(key)) continue;
        jaKeys.add(key);
        jaCues.push({ start: s, end: en, text: t });
        addedJa = true;
      }
      if (addedJa) { jaCues.sort((a, b) => a.start - b.start); logCues("ja"); }
      return;
    }
    let added = false;
    for (const [s, en, t, words] of d.cues) {
      const key = s.toFixed(2) + "|" + t;
      if (cueKeys.has(key)) continue;
      cueKeys.add(key);
      cues.push(words ? { start: s, end: en, norm: norm(t), text: t, words } : { start: s, end: en, norm: norm(t), text: t });
      added = true;
    }
    if (added) { cues.sort((a, b) => a.start - b.start); logCues("en"); }
    // YouTube は字幕データの時刻がそのまま動画の時刻
    if ((IS_YT || IS_NF) && added && !deltas.length) { deltas.push(0); offset = 0; }
  });


  // ---------- 画面の英語が、いま開いている作品の字幕に含まれるか（前の作品の字幕の取りこぼし対策） ----------
  // 戻り値: true=含まれる / false=含まれない / null=字幕データが足りず判定できない
  let cueIdx = { n: -1, all: "", sh: new Set() };
  function buildCueIdx() {
    if (cueIdx.n === cues.length) return cueIdx;
    const sh = new Set(); const parts = [];
    for (const c of cues) {
      if (!c.norm) continue;
      const w = c.norm.split(" ");
      parts.push(w.join(""));
      for (let i = 0; i + 2 < w.length; i++) sh.add(w[i] + " " + w[i + 1] + " " + w[i + 2]);
    }
    cueIdx = { n: cues.length, all: parts.join("|"), sh };
    return cueIdx;
  }
  window.__subdictCueMatch = (text) => {
    if (cues.length < 20) return null;
    const idx = buildCueIdx();
    const w = norm(text || "").split(" ").filter(Boolean);
    const L = w.join("");
    if (L.length < 4) return true;
    if (idx.all.includes(L)) return true;
    if (w.length >= 3) {
      let hit = 0, tot = 0;
      for (let i = 0; i + 2 < w.length; i++) { tot++; if (idx.sh.has(w[i] + " " + w[i + 1] + " " + w[i + 2])) hit++; }
      if (tot && hit / tot >= 0.5) return true;
    }
    return false;
  };
  window.__subdictCueCount = () => cues.length;

  // ---------- 画面の字幕を見張る（時刻合わせ・予備の履歴用） ----------
  const history = []; // 実際に字幕が出た時刻（字幕データが取れなかったときの予備）
  let shown = new Set();
  let lastSeekAt = 0;

  function findVideos(root = document, out = []) {
    root.querySelectorAll("video").forEach((v) => out.push(v));
    root.querySelectorAll("*").forEach((el) => el.shadowRoot && findVideos(el.shadowRoot, out));
    // v3.40.2: YouTube は本編のプレイヤーの動画だけ（一覧のプレビューは使わない）
    if (IS_YT && root === document) return out.filter((v) => v.closest("#movie_player, #shorts-player, #c4-player"));
    return out;
  }
  function mainVideo() {
    let vs = findVideos().filter((v) => v.readyState > 0 && v.duration > 0);
    // Prime Video は、プレーヤーの中の動画だけを使う（商品ページの宣伝の動画などは使わない）
    if (IS_PV) vs = vs.filter((v) => v.closest('#dv-web-player, .webPlayerSDKContainer, [class*="atvwebplayersdk"]') || (/primevideo\.com$/.test(location.hostname) && v.clientWidth > 400));
    if (!vs.length) return null;
    return vs.find((v) => !v.paused) ||
      vs.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  }

  function visible(el) {
    let op = 1;
    for (let e = el; e; e = e.parentElement || (e.getRootNode && e.getRootNode().host) || null) {
      const cs = getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
      op *= parseFloat(cs.opacity);
      if (op < 0.05) return false;
      if (e.matches && e.matches("button,[role=button],a,input,select,textarea")) return false;
    }
    return true;
  }

  // 画面下半分に表示されている英語のテキスト（字幕らしきもの）
  function screenLines() {
    const out = new Map();
    const H = window.innerHeight;
    const range = document.createRange();
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.nodeValue;
        if (!t || !/[A-Za-z]{2}/.test(t) || !node.parentElement) return;
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (!r.width || r.top + r.height / 2 < H * 0.45) return;
        const el = node.parentElement;
        if (el.id === "__subdict_host" || !visible(el)) return;
        const n = norm(t);
        if (n.length >= 2) out.set(n, true);
        return;
      }
      if (node.nodeType !== 1 && node.nodeType !== 11) return;
      if (node.id === "__subdict_host") return;
      const tag = node.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "VIDEO" || tag === "svg") return;
      if (node.shadowRoot) visit(node.shadowRoot);
      for (let c = node.firstChild; c; c = c.nextSibling) visit(c);
    };
    if (IS_NF) document.querySelectorAll(".player-timedtext").forEach(visit);
    else if (IS_PV) document.querySelectorAll(".atvwebplayersdk-captions-text").forEach(visit);
    else if (document.body) visit(document.body);
    return [...out.keys()];
  }

  let cachedVideo = null, cachedAt = 0;
  function getVideo() {
    if (!cachedVideo || !cachedVideo.isConnected || Date.now() - cachedAt > 3000) {
      let next = mainVideo();
      // v3.37.2: Prime Video は、一時停止のたびに動画を選び直さない（どれも再生していないあいだは今の動画のまま）
      if (IS_PV && cachedVideo && cachedVideo.isConnected && cachedVideo.readyState > 0 && next && next !== cachedVideo && next.paused) next = cachedVideo;
      // v3.37.2: Prime Video で使う動画が入れ替わったら、前の動画で覚えた時刻のずれは捨てる
      if (IS_PV && cachedVideo && next && next !== cachedVideo) {
        deltas.length = 0;
        if (window.__subdictResetTextOffs) window.__subdictResetTextOffs();
        log("sync: 動画が入れ替わった → 時刻合わせをやり直す");
      }
      cachedVideo = next;
      cachedAt = Date.now();
    }
    return cachedVideo;
  }

  if (IS_PV) window.__subdictMainVideo = getVideo; // 字幕を白くする表示（content.js）も同じ動画を使う
  // v3.37.2: Prime Video は seeked なしで時刻の数え方が変わることがある（video の読み直し）→ 次の一致で測り直す
  if (IS_PV) document.addEventListener("emptied", (e) => { if (e.target instanceof HTMLVideoElement) { relearnDeltas = true; relearnText = true; } }, true);

  function watch() {
    if (IS_YT || IS_NF) return; // YouTube と Netflix は時刻合わせ不要（ページ全体を調べると重いので何もしない）
    if (!enabled || document.hidden) return;
    const v = getVideo();
    if (!v || v.paused) return;
    const t = v.currentTime;
    const lines = screenLines();
    const now = new Set(lines);
    const fresh = lines.filter((l) => !shown.has(l));
    shown = now;
    // 再生中に新しく出てきた字幕だけを使う（シーク直後や一時停止中は除く）
    if (!fresh.length || v.paused || v.seeking || Date.now() - lastSeekAt < 1500) return;

    if (cues.length) {
      for (const l of fresh) {
        if (l.length < 4) continue;
        const near = cues.filter((c) => c.norm.includes(l) || (l.includes(c.norm) && c.norm.length >= 4));
        // 時刻合わせ済みなら近いもの、まだなら長い文で一意に決まるものだけ
        const cand = deltas.length && !relearnDeltas
          ? near.filter((c) => Math.abs(t - c.start - offset) < 20)
          : (l.length >= 12 && near.length === 1 ? near : []);
        if (!cand.length) continue;
        cand.sort((a, b) => Math.abs(t - a.start - offset) - Math.abs(t - b.start - offset));
        // シークのあとで、前のずれと2秒以上ちがう：数え方が変わったので、前のずれは捨てる
        if (relearnDeltas && deltas.length && Math.abs(t - cand[0].start - 0.1 - offset) > 2) deltas.length = 0;
        relearnDeltas = false;
        deltas.push(t - cand[0].start - 0.1);
        if (deltas.length > 7) deltas.shift();
        const sorted = [...deltas].sort((a, b) => a - b);
        offset = sorted[Math.floor(sorted.length / 2)];
        break;
      }
    }
    // 予備: 字幕が出た時刻を記録
    if (!history.some((h) => Math.abs(h - t) < 1)) {
      history.push(t);
      history.sort((a, b) => a - b);
    }
  }
  setInterval(watch, 300);

  // ---------- 移動先の計算 ----------
  const EPS = 0.15;
  function targetTime(v, dir, base) {
    const t = base != null ? base : v.currentTime;
    if (cues.length) {
      // 開始時刻の一覧（2行字幕など同じ時刻に始まるものは1つにまとめる）
      const starts = [];
      for (const c of cues) {
        const st = c.start + offset;
        if (!starts.length || st - starts[starts.length - 1] > 0.05) starts.push(st);
      }
      const showing = cues.some((c) => c.start + offset <= t + EPS && t < c.end + offset);
      const before = starts.filter((st) => st <= t + EPS);
      if (dir < 0) {
        const j = showing ? before.length - 2 : before.length - 1;
        if (j >= 0) return starts[j];
      } else {
        const next = starts.find((st) => st > t + EPS);
        if (next != null) return next;
      }
    }
    // 予備: 見たことのある字幕の時刻だけで戻る
    if (dir < 0 && history.length) {
      const before = history.filter((h) => h <= t + EPS);
      const showingNow = shown.size > 0;
      const j = showingNow ? before.length - 2 : before.length - 1;
      if (j >= 0) return before[j];
    }
    return null;
  }

  // ---------- キー操作 ----------
  let swallowUntil = 0;
  const isTyping = (e) => {
    const el = e.composedPath ? e.composedPath()[0] : e.target;
    return el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || ""));
  };

  // ---------- 安全な移動 ----------
  // 指定時刻の映像がすでに読み込まれているか
  function isBuffered(v, t) {
    const b = v.buffered;
    for (let i = 0; i < b.length; i++) if (t >= b.start(i) - 0.05 && t <= b.end(i) - 0.3) return true;
    return false;
  }

  let queued = null; // 移動中に次のキーが押されたときの移動先
  let pendingNative = null; // Disney+ 本来の移動で読み込ませてから合わせる移動先
  let lastTarget = null, lastTargetAt = 0;

  function seekTo(v, target) {
    lastSeekAt = Date.now();
    lastTarget = target;
    lastTargetAt = Date.now();
    if (v.seeking) { queued = target; return; } // 前の移動が終わってから
    log(`seek ${v.currentTime.toFixed(2)} -> ${target.toFixed(2)} (buffered=${isBuffered(v, target)})`);
    setTime(v, Math.max(0, target + 0.02));
    afterSeek();
    startWatchdog(v, target);
  }
  const afterSeek = () => { try { window.__subdictAfterSeek && window.__subdictAfterSeek(); } catch {} };

  function onSeeked(e) {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    if (queued != null) {
      const t = queued;
      queued = null;
      setTime(v, Math.max(0, t + 0.02));
      startWatchdog(v, t);
      return;
    }
    tryPendingNative(v);
  }
  document.addEventListener("seeked", onSeeked, true);
  document.addEventListener("canplay", (e) => e.target instanceof HTMLVideoElement && tryPendingNative(e.target), true);
  document.addEventListener("progress", (e) => e.target instanceof HTMLVideoElement && tryPendingNative(e.target), true);

  // Disney+ 本来の10秒移動で映像が読み込まれたら、目的の字幕の頭に合わせる
  function tryPendingNative(v) {
    const p = pendingNative;
    if (!p || Date.now() > p.until || v.seeking) return;
    if (isBuffered(v, p.target)) {
      pendingNative = null;
      lastSeekAt = Date.now();
      log(`line-up after native seek -> ${p.target.toFixed(2)}`);
      setTime(v, Math.max(0, p.target + 0.02));
      afterSeek();
      startWatchdog(v, p.target);
    }
  }

  // 移動したあと動画が固まっていたら動かし直す
  let watchdogId = 0;
  let lastUserPauseAt = 0; // ユーザーが自分で一時停止/再生の操作をした時刻
  window.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "k" || e.key === "Enter") lastUserPauseAt = Date.now(); }, true);
  window.addEventListener("mousedown", () => { lastUserPauseAt = Date.now(); }, true);
  const hoverPaused = (v) => !!(window.__subdictHoverPaused && window.__subdictHoverPaused(v));

  function startWatchdog(v, target) {
    // 控えめな見張り：読み込み中（readyState < 3）のときは Disney+ に任せて何もしない。
    // データはあるのに進まない状態が続いたときだけ、1回だけ少しずらして読み込み直す。
    const id = ++watchdogId;
    const started = Date.now();
    const wasPlaying = !v.paused || hoverPaused(v);
    let lastT = v.currentTime, stuckFor = 0, nudged = false, replayed = false;
    const tick = () => {
      if (id !== watchdogId || Date.now() - started > 10000) return;
      if (v.paused) {
        stuckFor = 0;
        lastT = v.currentTime;
        // 再生中だったのに、移動直後に誰も止めていないのに止まった → 1回だけ再生し直す
        if (!replayed && wasPlaying && lastUserPauseAt <= started && !hoverPaused(v) &&
            Date.now() - started > 1000 && Date.now() - started < 5000 && v.readyState >= 3) {
          replayed = true;
          log("watchdog: paused by itself -> play()");
          v.play().catch((e) => log("watchdog play failed: " + (e && e.name)));
        }
      } else {
        if (Math.abs(v.currentTime - lastT) < 0.05 && v.readyState >= 3 && !v.seeking) stuckFor += 500;
        else stuckFor = 0;
        lastT = v.currentTime;
        if (stuckFor >= 2500 && !nudged) {
          nudged = true;
          log("watchdog: stuck with data -> nudge");
          setTime(v, v.currentTime + 0.05);
        }
      }
      setTimeout(tick, 500);
    };
    setTimeout(tick, 500);
  }


  function onKey(e) {
    if (!enabled || nfOff || onShorts()) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isTyping(e)) return;
    if (e.type !== "keydown") {
      // 自分で処理したキーの keyup などは Disney+ に渡さない
      if (Date.now() < swallowUntil) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    const v = mainVideo();
    if (!v) return;
    const dir = e.key === "ArrowLeft" ? -1 : 1;
    // 連打したとき：まだ移動中なら、移動先を基準に次を計算する
    const base = (queued != null ? queued : (v.seeking || Date.now() - lastTargetAt < 400) && lastTarget != null ? lastTarget : null);
    const target = targetTime(v, dir, base);
    log(`key ${e.key} target=${target == null ? "none" : target.toFixed(2)} cues=${cues.length}`);
    const from = base != null ? base : v.currentTime;
    // 見つからない・遠すぎる（字幕データの範囲外）ときは Disney+ 本来の10秒移動のまま
    if (target == null || Math.abs(target - from) > 90) return;

    if (!IS_YT && !IS_NF && !isBuffered(v, target) && !v.seeking) {
      // 移動先がまだ読み込まれていない：Disney+ 本来の移動に任せて読み込ませ、そのあと合わせる
      // （10秒移動で行き過ぎない範囲のときだけ）
      if (Math.abs(target - from) <= 10) {
        pendingNative = { target, until: Date.now() + 5000 };
        lastSeekAt = Date.now();
        log(`not buffered -> Disney+ native jump, then line up to ${target.toFixed(2)}`);
        afterSeek();
        return; // キーはそのまま Disney+ へ
      }
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    swallowUntil = Date.now() + 1000;
    pendingNative = null;
    seekTo(v, target);
  }

  // v3.39.0: Shift＋矢印は字幕の位置と大きさ（content.js）。サービス側には渡さない
  const shiftHeld = new Set(); // 自分で処理して、まだ離されていないキー
  function onShiftArrow(e) {
    if (!/^Arrow(Up|Down|Left|Right)$/.test(e.key)) return;
    const move = window.__subdictShiftArrow;
    const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    // Shift を先に離しても、処理したキーの続き（くり返し・keyup）はサービスに渡さない（←/→ の移動もしない）
    if (onShorts()) return; // v3.42.1: YouTube ショートではキーをそのまま通す
    if (shiftHeld.has(e.key) && (e.type !== "keydown" || e.repeat)) {
      eat();
      if (e.type === "keyup") { shiftHeld.delete(e.key); if (move) move(e.key, "keyup"); }
      return;
    }
    if (e.type !== "keydown" || !e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || isTyping(e)) return;
    if (!move || !move(e.key, "keydown", e.repeat)) return;
    shiftHeld.add(e.key);
    eat();
  }
  // onKey より先に登録する（←/→ の後始末に keyup を取られないように）
  for (const type of ["keydown", "keypress", "keyup"]) window.addEventListener(type, onShiftArrow, true);
  for (const type of ["keydown", "keypress", "keyup"]) window.addEventListener(type, onKey, true);

  // ---------- 字幕の単語クリック（単語帳への保存）----------
  // Disney+ は再生画面のクリックを自分で先に受け取って止めてしまうので、
  // ページ読み込み前（document_start）にここで登録して、先に受け取る。
  // 受け取るのは「カーソルを乗せている単語の上で押したとき」だけ。判定と保存は content.js。
  // ボタンを離す動き（pointerup / mouseup）は止めない（他の拡張機能の字幕ドラッグが固まらないように）。
  let pressSwallowUntil = 0;
  function onPress(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const isDown = e.type === "pointerdown" || e.type === "mousedown";
    // 字幕をなぞって離したあとの click / dblclick も Disney+ に渡さない（content.js が離したときに時刻を入れる）
    if (!isDown && Date.now() < (window.__subdictSwallowUntil || 0)) {
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    if (Date.now() < pressSwallowUntil) {
      // 保存した押下に続く mousedown / click / dblclick は Disney+ に渡さない
      e.stopImmediatePropagation();
      if (e.type !== "pointerdown") e.preventDefault();
      return;
    }
    if (!isDown) return;
    const f = window.__subdictWordPress;
    if (f && f(e)) {
      pressSwallowUntil = Date.now() + 700;
      e.stopImmediatePropagation();
      if (e.type === "mousedown") e.preventDefault();
    }
  }
  for (const t of ["pointerdown", "mousedown", "click", "dblclick"]) window.addEventListener(t, onPress, true);
  // ---------- 日本語字幕（content.js が表示に使う） ----------
  // 時刻合わせが済んでいれば再生位置から、まだなら画面に出ている英語の文から、今の日本語字幕を求める
  let jaDiag = {};
  window.__subdictJaDiag = () => jaDiag;
  const overlapJa = (a, b) => jaCues.filter((c) => c.start < b && c.end > a);
  // 画面の英語と字幕データが「1つだけ確実に一致した」ときの ずれ（動画の時刻 − 字幕データの時刻）を覚えておく。
  // 同じ文（"All right." など）が何回も出てくる作品で、どの場面の文かを見分けるのに使う
  const textOffs = [];
  let textRejects = []; // 外れ値として捨てたずれ（同じ値が続いたら、数え方が変わったとみなす）
  window.__subdictResetTextOffs = () => { textOffs.length = 0; textRejects = []; };
  const median = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };

  // 画面の英語字幕に対応する字幕データの「動画の時刻での開始・終了」（単語を話す速さに合わせる表示で使う）
  window.__subdictCueTimes = (englishNorms) => {
    const v = getVideo();
    const joined = englishNorms && englishNorms.length ? englishNorms.join(" ") : "";
    if (!v || !joined || !cues.length) return null;
    const off = IS_NF ? 0 : textOffs.length ? median(textOffs) : deltas.length ? offset : null;
    if (off == null) return null;
    const est = v.currentTime - off;
    let best = null, bd = Infinity;
    for (const c of cues) {
      if (!c.norm) continue;
      if (!(c.norm === joined || (c.norm.length >= 8 && joined.includes(c.norm)) || (joined.length >= 8 && c.norm.includes(joined)))) continue;
      const d = Math.abs((c.start + c.end) / 2 - est);
      if (d < bd) { bd = d; best = c; }
    }
    if (!best || bd > 8) return null;
    // 同時に出ている別の字幕（2人のセリフ）も含める
    let a = best.start, b = best.end;
    // v3.35.3: Netflix はもう始まっている字幕だけを合わせる（次の字幕の文が今の字幕の一部だと、その終わりの時刻を借りていた）
    for (const c of cues) if (c !== best && c.norm && c.norm.length >= 4 && joined.includes(c.norm) && c.start < b + 0.5 && c.end > a - 0.5 && (!IS_NF || (c.start < est + 0.3 && c.end > est))) { a = Math.min(a, c.start); b = Math.max(b, c.end); }
    return { start: a + off, end: b + off };
  };
  // v3.12.0: 「AIに聞く」用。直前 sec 秒の字幕（元の文）と、字幕データ上の今の時刻（＝作品の再生位置）
  window.__subdictRecent = (sec) => {
    const v = getVideo();
    if (!v || !cues.length) return null;
    const off = IS_NF ? 0 : textOffs.length ? median(textOffs) : deltas.length ? offset : null;
    if (off == null) return null;
    const now = v.currentTime - off;
    const lines = [];
    for (const c of cues) {
      if (c.start > now + 0.3 || c.end < now - sec) continue;
      const text = String(c.text || c.norm || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (text && (!lines.length || lines[lines.length - 1].text !== text)) lines.push({ t: c.start, e: c.end, text });
    }
    return { now, lines };
  };
  // v3.23.2: その文字が「いま出ている（はずの）字幕」の一部かどうか。
  // true=字幕 / false=字幕ではない（設定画面などの英語）/ null=字幕データや時刻合わせがまだで決められない
  window.__subdictIsCueText = (text) => {
    const t = norm(String(text || ""));
    if (!t || !cues.length) return null;
    const v = getVideo();
    const off = textOffs.length ? median(textOffs) : deltas.length ? offset : null;
    const now = v && off != null ? v.currentTime - off : null;
    if (now == null && t.length < 8) return null; // 短い文字（斜体の1語など）は時刻合わせができるまで決めない
    const tt = " " + t + " ";
    for (const c of cues) {
      if (!c.norm) continue;
      if (now != null && (c.start > now + 6 || c.end < now - 6)) continue; // いまの前後の字幕だけ
      if (c.norm === t || (" " + c.norm + " ").includes(tt) || (c.norm.length >= 4 && t.includes(c.norm))) return true;
    }
    return false;
  };
  // v3.28.0: YouTube の自動字幕（単語ごとの時刻つき）。YouTube の流れる字幕の代わりに、拡張機能が出すための「いまのまとまり」。
  // v3.28.2: 自動字幕の1行は短い（文の途中で切れる）ので、続く行をつなげて最大 YT_BLOCK_CHARS 文字（約2行）のまとまりにする。
  // 話の切れ目（YT_BLOCK_GAP 秒以上の間）と文の終わり（. ? !。30文字以上たまっていたら）で区切る
  const YT_BLOCK_CHARS = 80, YT_BLOCK_GAP = 1.5;
  const isNoise = (w) => /^\[[^\]]*\]$/.test(w); // [Music] など
  let ytBlocks = [], ytBlocksN = -1;
  function ytBuild() {
    const n = cues.length;
    if (n === ytBlocksN) return ytBlocks;
    ytBlocksN = n;
    const ev = cues.filter((c) => c.words && c.words.length).sort((x, y) => x.words[0][0] - y.words[0][0]);
    const B = [];
    let cur = null;
    for (const c of ev) {
      const add = c.words.filter(([, w]) => !isNoise(w)).reduce((t, [, w]) => t + w.length + 1, 0);
      const lastW = cur && cur.words.length ? cur.words[cur.words.length - 1] : null;
      const gap = lastW ? c.words[0][0] - lastW[0] : 0;
      const sentEnd = lastW && /[.?!]["'”’)]*$/.test(lastW[1]) && cur.chars >= 30;
      if (!cur || c.ja || cur.ja || (cur.chars && cur.chars + add > YT_BLOCK_CHARS) || gap > YT_BLOCK_GAP || sentEnd) { cur = { words: [], chars: 0, starts: [], end: 0, ja: c.ja }; B.push(cur); }
      cur.words.push(...c.words); cur.chars += add; cur.starts.push(c.start); cur.end = Math.max(cur.end, c.end);
    }
    for (const k of B) k.text = k.words.filter(([, w]) => !isNoise(w)).map(([, w]) => w).join(" ");
    ytBlocks = B.filter((k) => k.text);
    return ytBlocks;
  }
  window.__subdictYtHasWords = () => cues.some((c) => c.words && c.words.length);
  window.__subdictYtLine = (t) => {
    const B = ytBuild();
    let i = -1;
    for (let k = 0; k < B.length; k++) { if (B[k].words[0][0] - 0.15 <= t) i = k; else break; }
    if (i < 0) return null;
    const best = B[i];
    const last = best.words[best.words.length - 1][0];
    // 日本語の動画は、話している途中で消えないように、次の区切りが始まるまで（長くても話し終わりの3秒後まで）出しておく
    if (t > (best.ja ? Math.max(best.end + 3, last + 1.2) : Math.max(last + 1.2, Math.min(best.end, last + 2.5)))) return null; // 話し終えてしばらくたった
    return { start: best.words[0][0], cueStart: best.starts[0], end: best.end, text: best.text, words: best.words, starts: best.starts, ja: best.ja,
      next: B[i + 1] ? B[i + 1].text : "", next2: B[i + 2] ? B[i + 2].text : "" };
  };
  // v3.28.1: いまのまとまりの日本語（YouTube の翻訳。行ごとに同じ時刻のものをつなげる）。v3.28.2 からは機械翻訳が取れなかったときの予備
  window.__subdictYtJa = (t) => {
    const line = window.__subdictYtLine(t);
    if (!line) return null;
    if (ytFromJa) return { text: line.ja || "", noisy: false };
    const out = [];
    for (const st of line.starts) {
      let best = null, bd = 0.3;
      for (const c of jaCues) { const d = Math.abs(c.start - st); if (d < bd) { bd = d; best = c; } }
      if (best && !out.includes(best.text)) out.push(best.text);
    }
    return { text: out.join(" "), noisy: line.words.some(([, w]) => isNoise(w)) };
  };
  let jaMissLast = "";
  window.__subdictJaNow = (englishNorms) => {
    const r = jaNow(englishNorms);
    try {
      const joined = englishNorms && englishNorms.length ? englishNorms.join(" ") : "";
      if (joined && joined !== jaMissLast && !(r && r.text)) {
        jaMissLast = joined;
        const v = getVideo();
        jaMiss.push({ at: new Date().toLocaleTimeString(), t: v ? +v.currentTime.toFixed(1) : null, text: joined.slice(0, 50), ...jaDiag,
          jaCues: jaCues.length, cues: cues.length, offs: textOffs.length, deltas: deltas.length });
        if (jaMiss.length > 30) jaMiss.shift();
      } else if (r && r.text) jaMissLast = "";
    } catch {}
    return r;
  };
  function jaNow(englishNorms) {
    if (!jaCues.length) { jaDiag = { why: "no ja cues" }; return { ready: false }; }
    const v = getVideo();
    const joined = englishNorms && englishNorms.length ? englishNorms.join(" ") : "";
    if (!joined || !cues.length || !v) { jaDiag = { how: "none" }; return { ready: true, text: "" }; }
    // 字幕データ上の「いまの時刻」の見積もり（確実な一致から学んだずれを優先）
    const est = IS_NF ? v.currentTime : textOffs.length >= 1 ? v.currentTime - median(textOffs) : deltas.length ? v.currentTime - offset : null;

    // 一致の強さ: 3=完全に同じ / 2=片方がもう片方を丸ごと含む(8文字以上) / 1=1行目だけ一致(12文字以上)
    let tier = 0, cands = [];
    for (const c of cues) {
      if (!c.norm) continue;
      let sc = 0;
      if (c.norm === joined) sc = 3;
      else if ((c.norm.length >= 8 && joined.includes(c.norm)) || (joined.length >= 8 && c.norm.includes(joined))) sc = 2;
      else if (englishNorms[0].length >= 12 && c.norm.includes(englishNorms[0])) sc = 1;
      if (!sc || sc < tier) continue;
      if (sc > tier) { tier = sc; cands = []; }
      cands.push(c);
    }
    if (!cands.length) { jaDiag = { how: "nomatch", joined: joined.slice(0, 40) }; return { ready: true, text: "" }; }

    let best = null;
    const mid = (c) => (c.start + c.end) / 2;
    if (cands.length === 1) best = cands[0];
    else if (est != null) {
      let bd = Infinity;
      for (const c of cands) { const d = Math.abs(mid(c) - est); if (d < bd) { bd = d; best = c; } }
      if (bd > 20) best = null; // どれも今の時刻から遠い → 間違えるくらいなら出さない
    }
    if (!best) { jaDiag = { how: "ambiguous", n: cands.length, est }; return { ready: true, text: "" }; }

    // 確実な一致（候補が1つ、かつ完全一致か丸ごと一致）なら、ずれを学ぶ
    if (cands.length === 1 && tier >= 2 && !v.seeking) {
      const off = v.currentTime - mid(best);
      // シークのあとで、前のずれと大きくちがう：数え方が変わったので、前のずれは捨てる
      if (relearnText && textOffs.length && Math.abs(off - median(textOffs)) >= 3) { textOffs.length = 0; textRejects = []; }
      relearnText = false;
      // 表示中のどこで測っても誤差は字幕1つ分以内。極端に外れた値は捨てる
      if (!textOffs.length || Math.abs(off - median(textOffs)) < 30 || textOffs.length < 3) {
        textOffs.push(off);
        if (textOffs.length > 9) textOffs.shift();
        textRejects = [];
      } else {
        // 外れ値が2回続けて同じくらいなら、前のずれのほうが古い（シークに気づけなかったとき用）
        textRejects.push(off);
        if (textRejects.length >= 2 && Math.abs(textRejects[textRejects.length - 1] - textRejects[textRejects.length - 2]) < 3) {
          textOffs.length = 0; textOffs.push(...textRejects.slice(-2)); textRejects = [];
        } else if (textRejects.length > 4) textRejects.shift();
      }
    }

    // 画面に2人分の字幕が同時に出ているときは、その両方の時間をまとめる
    let a = best.start, b = best.end;
    if (tier === 2) for (const c of cues) {
      if (c !== best && c.norm && c.norm.length >= 4 && joined.includes(c.norm) && c.start < b + 0.5 && c.end > a - 0.5) {
        a = Math.min(a, c.start); b = Math.max(b, c.end);
      }
    }
    // この英語字幕の時間に重なる日本語字幕をすべて集める（日本語は1文が何個かに分かれていることがある）
    let act = jaCues.filter((c) => {
      const ov = Math.min(c.end, b) - Math.max(c.start, a);
      return ov > Math.min(0.4, (c.end - c.start) * 0.4);
    });
    if (!act.length) { const m = (a + b) / 2; act = jaCues.filter((c) => c.start <= m && m < c.end); }
    jaDiag = { how: "text", tier, n: cands.length, en: [a, b], ja: act.length, est: est == null ? null : +est.toFixed(1), offs: textOffs.length };
    return { ready: true, text: act.map((c) => c.text).join("\n") };
  };

})();
