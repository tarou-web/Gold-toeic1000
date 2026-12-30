// ページ側（MAIN world）で動くスクリプト。
// Disney+ が読み込む字幕データ（HLS の .m3u8 / WebVTT）をのぞいて、
// 英語字幕の各セリフの開始・終了時刻を拡張機能側へ渡す。
(() => {
  if (window.__subdictHook) return;
  window.__subdictHook = true;

  const origFetch = window.fetch;
  const seenPlaylists = new Set();
  const seenSegments = new Set();
  const JA = /[぀-ヿ㐀-鿿]/;

  // lang: "en"（英語）または "ja"（日本語）
  // 作品ごとの番号。新しい作品の字幕一覧（マスタープレイリスト）が来たら1つ増やし、
  // 前の作品のデータがあとから届いても混ざらないようにする
  let gen = 0;
  let currentMaster = "";
  const post = (cues, lang = "en", g = gen) => {
    if (cues.length) window.postMessage({ __subdict: "cues", lang, cues, gen: g }, "*");
  };
  // v3.21.2: 字幕データの読み込みの様子を、診断ログ（nav.js）に残す
  const hlog = (m) => { try { window.postMessage({ __subdict: "log", m: "hook: " + m }, "*"); } catch {} };


  // ---- WebVTT の解析 ----
  const toSec = (s) => {
    const p = s.trim().split(":").map(Number);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  };
  function parseVtt(text) {
    const cues = [];
    const lines = text.replace(/\r/g, "").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/((?:\d+:)?\d+:\d+\.\d+)\s*-->\s*((?:\d+:)?\d+:\d+\.\d+)/);
      if (!m) continue;
      const body = [];
      for (i++; i < lines.length && lines[i].trim() !== ""; i++) body.push(lines[i]);
      const t = body.join("\n").replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, " ").trim();
      if (t) cues.push([toSec(m[1]), toSec(m[2]), t]);
    }
    return cues;
  }
  const isJapanese = (cues) => cues.length > 0 && cues.filter((c) => JA.test(c[2])).length / cues.length > 0.5;
  const isEnglish = (cues) => {
    if (!cues.length) return false;
    const ja = cues.filter((c) => JA.test(c[2])).length;
    return ja / cues.length < 0.2;
  };

  // ---- プレイリスト（m3u8）の解析 ----
  const resolve = (u, base) => { try { return new URL(u, new URL(base, location.href)).href; } catch { return u; } };
  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return u; } };

  async function getText(url) {
    const r = await origFetch(url, { credentials: "include" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.text();
  }

  async function handleMaster(text, base) {
    // 英語の字幕トラック（強制字幕以外）を探す
    const entries = text.split("\n").filter((l) => l.startsWith("#EXT-X-MEDIA:") && /TYPE=SUBTITLES/.test(l));
    const attr = (l, k) => (l.match(new RegExp(k + '="([^"]*)"')) || [])[1] || (l.match(new RegExp(k + "=([^,]*)")) || [])[1] || "";
    const en = entries.filter((l) => /^en/i.test(attr(l, "LANGUAGE")) && !/FORCED=YES/.test(l));
    en.sort((a, b) => (/SDH|describes/i.test(a) ? 1 : 0) - (/SDH|describes/i.test(b) ? 1 : 0));
    // 日本語の字幕トラックも読む（デュアル字幕の拡張機能が動かないときに日本語を自分で出すため）
    const ja = entries.filter((l) => /^ja/i.test(attr(l, "LANGUAGE")) && !/FORCED=YES/.test(l));
    // v3.21.2→3: 英語も日本語もないマスター（Disney+ は作品のマスターのすぐあとに、字幕1本だけの別のマスターを読む）は、
    // 新しい作品とみなさない。前は番号を進めてしまい、作品のマスターで始めた日本語の読み込みが「前の作品」として捨てられていた
    // （英語は Disney+ 自身が読むので戻るが、日本語は戻らず、冒頭で日本語字幕が出なかった）
    if (!en.length && !ja.length) { hlog(`字幕 ${entries.length}本で英語・日本語なしのマスターは無視（gen ${gen} のまま）`); return; }
    // 新しい作品：番号を進めて、前の作品の字幕データを捨ててもらう
    const masterKey = String(base).split("?")[0];
    if (masterKey !== currentMaster) {
      currentMaster = masterKey;
      gen++;
      seenPlaylists.clear();
      seenSegments.clear();
      window.postMessage({ __subdict: "reset", gen }, "*");
    }
    const myGen = gen;
    hlog(`master gen ${myGen}: 字幕 ${entries.length}本（英語 ${en.length}・日本語 ${ja.length}）`);
    for (const [pick, lang] of [[en[0], "en"], [ja[0], "ja"]]) {
      if (!pick) continue;
      const uri = attr(pick, "URI");
      if (!uri) continue;
      const url = resolve(uri, base);
      if (seenPlaylists.has(url)) continue;
      seenPlaylists.add(url);
      // v3.21.2: 読めなかったら、次にマスターが来たときにもう一度試せるようにする
      getText(url).then((t) => handleMedia(t, url, lang, myGen)).catch((e) => { seenPlaylists.delete(url); hlog(`${lang} の一覧を読めない（gen ${myGen}）：${e && e.message || e}`); });
    }
  }

  async function handleMedia(text, base, lang, myGen = gen) {
    const segs = text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => resolve(l, base));
    if (!segs.length) return;
    // 言語が分かっているものは全部、そうでなければ最初の数個で英語か日本語かを判定
    let queue = segs.filter((s) => !seenSegments.has(s));
    if (!lang) {
      const head = queue.slice(0, 3);
      const sample = [];
      for (const s of head) { seenSegments.add(s); sample.push(...parseVtt(await getText(s).catch(() => ""))); }
      lang = isEnglish(sample) ? "en" : isJapanese(sample) ? "ja" : null;
      if (!lang) return;
      post(sample, lang, myGen);
      queue = queue.slice(3);
    }
    let i = 0, ok = 0, fail = 0, n = 0;
    const worker = async () => {
      while (i < queue.length) {
        if (myGen !== gen) return; // 別の作品に変わったら、前の作品の読み込みはやめる
        const s = queue[i++];
        if (seenSegments.has(s)) continue;
        seenSegments.add(s);
        try {
          const cs = parseVtt(await getText(s));
          // v3.21.2: 読んでいる途中で作品の番号が変わった（Disney+ が始めにマスターを2回読むことがある）ときは、
          // この部分を「読んでいない」に戻す。新しい番号の読み込みで、もう一度読む（冒頭の日本語字幕が抜ける不具合の対策）
          if (myGen !== gen) { seenSegments.delete(s); continue; }
          post(cs, lang, myGen); ok++; n += cs.length;
        } catch { seenSegments.delete(s); fail++; }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (myGen === gen) hlog(`${lang} の字幕を読んだ（gen ${myGen}）：${ok}/${queue.length} 部分・${n} 件${fail ? `・失敗 ${fail}` : ""}`);
  }

  function inspect(url, text) {
    if (!text || typeof text !== "string") return;
    try {
      const head = text.slice(0, 200);
      if (/^﻿?WEBVTT/.test(head)) {
        const cues = parseVtt(text);
        if (isEnglish(cues)) post(cues, "en");
        else if (isJapanese(cues)) post(cues, "ja");
      } else if (head.startsWith("#EXTM3U")) {
        if (/TYPE=SUBTITLES/.test(text)) handleMaster(text, url);
        else if (/\.vtt/i.test(text) && !seenPlaylists.has(url)) { seenPlaylists.add(url); handleMedia(text, url, false); }
      }
    } catch {}
  }


  // =====================================================================
  //  YouTube：プレーヤーが読み込む字幕データ（/api/timedtext）をのぞく
  // =====================================================================
  const IS_YT = /(^|\.)youtube\.com$/.test(location.hostname);
  const isTimedtext = (u) => IS_YT && /\/api\/timedtext\?/.test(u || "");
  let ytVideo = "";
  const ytJaTried = new Set();
  function parseTimedtext(text) {
    const cues = [];
    const t = (text || "").trim();
    if (!t) return cues;
    if (t[0] === "{") {
      const j = JSON.parse(t);
      for (const ev of j.events || []) {
        if (!ev.segs || ev.aAppend) continue;
        const txt = ev.segs.map((s) => s.utf8 || "").join("").replace(/\s+/g, " ").trim();
        if (!txt) continue;
        const st = (ev.tStartMs || 0) / 1000, en = st + (ev.dDurationMs || 0) / 1000;
        // 自動生成字幕には単語ごとの時刻が入っている
        const words = ev.segs.length > 1 || (ev.segs[0] && ev.segs[0].tOffsetMs != null)
          ? ev.segs.filter((s) => (s.utf8 || "").trim()).map((s) => [st + (s.tOffsetMs || 0) / 1000, s.utf8.trim()]) : null;
        cues.push(words ? [st, en, txt, words] : [st, en, txt]);
      }
    } else if (t[0] === "<") {
      const doc = new DOMParser().parseFromString(t, "text/xml");
      for (const p of doc.querySelectorAll("p, text")) {
        const st = (+p.getAttribute("t") || +p.getAttribute("start") * 1000 || 0) / 1000;
        const d = (+p.getAttribute("d") || +p.getAttribute("dur") * 1000 || 0) / 1000;
        const txt = (p.textContent || "").replace(/\s+/g, " ").trim();
        if (txt) cues.push([st, st + d, txt]);
      }
    }
    // 終わりが次の字幕の始まりより後ろになっているもの（自動生成字幕の重なり）はそのまま
    return cues;
  }
  function ytIsPreview(v) {
    const idOf = (id) => { try { return document.getElementById(id).getVideoData().video_id || ""; } catch { return ""; } };
    if (idOf("inline-preview-player") !== v) return false;
    const urlId = new URLSearchParams(location.search).get("v") || (location.pathname.match(/^\/(?:shorts|embed|live)\/([^/?]+)/) || [])[1];
    return urlId !== v && idOf("movie_player") !== v && idOf("shorts-player") !== v;
  }
  // =====================================================================
  //  v3.41.0：日本語の動画は、日本語の自動生成字幕に切り替えて、その翻訳を英語字幕にする（上が英語・下が日本語）
  // =====================================================================
  const ytMain = () => document.getElementById(location.pathname.startsWith("/shorts/") ? "shorts-player" : "movie_player");
  // いま流れている音声（音声トラックがない動画は null）
  function ytAudio() {
    try { const i = ytMain().getAudioTrack().getLanguageInfo(); return i && i.id && !/^und/.test(i.id) ? i : null; } catch { return null; }
  }
  // 話している言葉が日本語か。吹き替えのある動画は自動生成字幕が英語と日本語の両方あるので、
  // いま流れている音声が「日本語で、自動吹き替えではない」かで決める。音声の情報がない動画は、自動生成字幕が日本語だけかで決める
  function ytIsJaVideo(v) {
    try {
      const pr = ytMain().getPlayerResponse();
      if (v && pr.videoDetails.videoId !== v) return false;
      const asr = pr.captions.playerCaptionsTracklistRenderer.captionTracks.filter((t) => t.kind === "asr");
      if (!asr.some((t) => /^ja/.test(t.languageCode))) return false;
      const a = ytAudio();
      return a ? /^ja/.test(a.id) && !a.isAutoDubbed : asr.every((t) => /^ja/.test(t.languageCode));
    } catch { return false; }
  }
  // 字幕を出している日本語の動画では、日本語の自動生成字幕に切り替える（1本の動画につき1回。そのあと自分で変えた選択はそのまま）
  let ytSwitched = "";
  // こちらで日本語に変えたかどうかは、読み込み直しても覚えておく
  const ytForced = (val) => { try { if (val === undefined) return localStorage.getItem("__sbYtJa") === "1"; localStorage.setItem("__sbYtJa", val ? "1" : "0"); } catch {} return false; };
  setInterval(() => {
    try {
      if (!/(^|\.)youtube\.com$/.test(location.hostname) || document.documentElement.dataset.subdictOn !== "1") return;
      const p = ytMain();
      const id = p.getVideoData().video_id;
      const key = id + "|" + ((ytAudio() || {}).id || "");
      if (!id || key === ytSwitched || p.classList.contains("ad-showing")) return;
      const cur = p.getOption("captions", "track") || {};
      if (!cur.languageCode) return; // 字幕を消しているときは何もしない
      const list = p.getOption("captions", "tracklist", { includeAsr: true }) || [];
      const tl = cur.translationLanguage && cur.translationLanguage.languageCode;
      if (ytIsJaVideo(id)) {
        ytSwitched = key;
        if (/^ja/.test(cur.languageCode) && cur.kind === "asr" && !tl) return;
        const t = list.find((x) => x.kind === "asr" && /^ja/.test(x.languageCode)) || { languageCode: "ja", kind: "asr", vss_id: "a.ja" };
        p.setOption("captions", "track", t);
        ytForced(true);
        hlog("japanese video: switched to ja asr");
      } else if (p.getPlayerResponse().videoDetails.videoId === id) {
        ytSwitched = key;
        // こちらで日本語に変えたあとの、日本語でない動画では英語に戻す
        if (ytForced() && /^ja/.test(tl || cur.languageCode)) {
          const t = list.find((x) => /^en/.test(x.languageCode) && x.kind !== "asr") || list.find((x) => /^en/.test(x.languageCode));
          if (t) { p.setOption("captions", "track", t); ytForced(false); }
        }
      }
    } catch {}
  }, 700);
  // v3.41.2: 日本語を話している進み具合。f（0〜1）の割合まで話し終える時刻を返す関数。間（黙っているところ）では進まない
  function ytPace(cue, end) {
    const ws = ((cue && cue[3]) || []).map(([t, w]) => [t, w.replace(/\[[^\]]*\]/g, "").replace(/[\s。、！？!?.,]/g, "").length]).filter((x) => x[1]);
    if (!ws.length) return null;
    const spans = ws.map(([t, n], i) => {
      const nx = ws[i + 1] ? ws[i + 1][0] : end;
      return [t, Math.max(0, Math.min(nx - t, 0.2 + 0.25 * n)), n];
    });
    const total = spans.reduce((s, x) => s + x[2], 0);
    return (f) => {
      let left = f * total;
      for (const [t, d, n] of spans) { if (left < n) return t + d * (left / n); left -= n; }
      const l = spans[spans.length - 1];
      return l[0] + l[1];
    };
  }
  // 翻訳の字幕の単語の時刻は仮のものなので、同じ行の日本語を話すペースに合わせて割り振る（日本語の時刻がない行は文字数の割合）。
  // 長い行は分け、音の説明（[Clear throat] など）は出さない
  function ytSpread(cues, ja) {
    const out = [];
    const jaAt = new Map((ja || []).map((c) => [c[0], c]));
    cues.forEach((c, i) => {
      const next = cues[i + 1] ? cues[i + 1][0] : c[1];
      const end = next > c[0] ? Math.min(c[1], next) : c[1];
      const ws = c[2].replace(/\[[^\]]*\]/g, " ").replace(/^[\s.,!?]+/, "").split(/\s+/).filter(Boolean);
      const total = ws.reduce((n, w) => n + w.length + 1, 0);
      if (!total) return;
      const times = [];
      let at = 0;
      const pace = ytPace(jaAt.get(c[0]), end);
      for (const w of ws) { times.push([pace ? pace(at / total) : c[0] + (end - c[0]) * 0.9 * (at / total), w]); at += w.length + 1; }
      let part = [], len = 0;
      const flush = (until) => { if (part.length) out.push([part[0][0], until, part.map((x) => x[1]).join(" "), part]); part = []; len = 0; };
      for (const [t, w] of times) {
        if (len && len + w.length > 70) flush(t);
        part.push([t, w]); len += w.length + 1;
        if (len >= 40 && /[.?!]["'”’)]*$/.test(w)) flush(Math.min(end, t + 1));
      }
      flush(end);
    });
    return out;
  }
  let ytJaMode = "", ytJaGen = -1, ytPosted = "";
  async function ytFromJa(u, cues) {
    if (ytJaGen === gen) return;
    const myGen = ytJaGen = gen;
    const get = async (tlang) => {
      if ((u.searchParams.get("tlang") || "") === tlang) return cues;
      const h = new URL(u);
      if (tlang) h.searchParams.set("tlang", tlang); else h.searchParams.delete("tlang");
      for (let i = 0; i < 3; i++) {
        try {
          const r = await origFetch(h.href, { credentials: "include" });
          if (r.ok) { const c = parseTimedtext(await r.text()); if (c.length) return c; }
          hlog("ja video: " + (tlang || "ja") + " HTTP " + r.status);
        } catch (e) { hlog("ja video: " + e.message); }
        await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
      }
      return [];
    };
    const ja = await get(""), en = await get("en");
    if (myGen !== gen) return;
    if (!en.length) { ytJaGen = -1; window.postMessage({ __subdict: "jafail" }, "*"); return; }
    window.postMessage({ __subdict: "cues", lang: "ja", cues: ja.map((c) => [c[0], c[1], c[2]]), gen: myGen, fromJa: true }, "*");
    window.postMessage({ __subdict: "cues", lang: "en", cues: ytSpread(en, ja), gen: myGen, fromJa: true }, "*");
  }
  function handleTimedtext(url, text) {
    let u;
    try { u = new URL(url); } catch { return; }
    const v = u.searchParams.get("v") || "";
    // v3.40.2: 一覧のプレビュー（サムネイルに乗せると再生される小さい画面）の字幕は使わない（見ている動画の字幕と入れ替わらないように）
    if (v && ytIsPreview(v)) return;
    if (v && v !== ytVideo) {
      ytVideo = v;
      gen++;
      window.postMessage({ __subdict: "reset", gen }, "*");
    }
    let cues;
    try { cues = parseTimedtext(text); } catch { return; }
    if (!cues.length) return;
    // v3.41.0: 日本語の動画の日本語自動生成字幕（翻訳して表示しているときも）
    const mode = /^ja/.test(u.searchParams.get("lang") || "") && u.searchParams.get("kind") === "asr" && ytIsJaVideo(v) ? "ja:" + v : "";
    if (mode !== ytJaMode) {
      // 同じ動画でふつうの字幕と切り替わったら、前の字幕を捨てる
      if (ytJaMode.endsWith(":" + v) || (mode && ytPosted === v)) { gen++; window.postMessage({ __subdict: "reset", gen }, "*"); }
      ytJaMode = mode;
    }
    if (mode) { ytFromJa(u, cues); return; }
    const lang = (u.searchParams.get("tlang") || u.searchParams.get("lang") || "").toLowerCase();
    const isJa = /^ja/.test(lang) || isJapanese(cues);
    // 英語・日本語以外の字幕（ほかの言語の吹き替えなど）は使わない
    const latin = cues.filter((c) => /[A-Za-z]{2}/.test(c[2])).length / cues.length;
    const isEn = (/^en/.test(lang) || (!lang && latin > 0.8)) && latin > 0.6;
    if (!isJa && !isEn) return;
    ytPosted = v;
    post(cues, isJa ? "ja" : "en");
    // 英語の字幕を読んだら、日本語も取ってくる（人が作った日本語字幕があればそれ、なければ自動翻訳）
    if (isEn && !ytJaTried.has(v)) {
      ytJaTried.add(v);
      const myGen = gen;
      (async () => {
        const tries = [];
        try {
          const pr = document.getElementById("movie_player");
          const tracks = (pr && pr.getPlayerResponse && pr.getPlayerResponse().captions.playerCaptionsTracklistRenderer.captionTracks) || [];
          if (tracks.some((t) => /^ja/.test(t.languageCode) && t.kind !== "asr")) {
            const h = new URL(u); h.searchParams.set("lang", "ja"); h.searchParams.delete("tlang"); h.searchParams.delete("kind"); h.searchParams.delete("name");
            tries.push(h.href);
          }
        } catch {}
        const tr = new URL(u); tr.searchParams.set("tlang", "ja"); tries.push(tr.href);
        for (const href of tries) {
          try {
            const r = await origFetch(href, { credentials: "include" });
            if (!r.ok) continue;
            const jc = parseTimedtext(await r.text());
            if (jc.length && myGen === gen) { post(jc.map((c) => [c[0], c[1], c[2]]), "ja", myGen); return; }
          } catch {}
        }
      })();
    }
  }

  // =====================================================================
  //  Netflix（v3.34.0）：プレーヤーが受け取る作品情報から字幕ファイルの場所を読む
  //  ・作品情報を頼むとき（JSON.stringify）に、文字の字幕（WebVTT）も返してもらうように足す
  //  ・返ってきた作品情報（JSON.parse）から、英語と日本語の字幕の URL を覚える
  //  ・←/→ の移動は Netflix のプレーヤーに頼む（video.currentTime を直接書くと Netflix がエラーで止まる）
  // =====================================================================
  if (/(^|\.)netflix\.com$/.test(location.hostname)) {
    const VTT = "webvtt-lssdh-ios8";
    const origParse = JSON.parse, origStringify = JSON.stringify;
    const titles = new Map(); // movieId -> { en: [url...], ja: [url...] }
    let active = "";

    const addProfile = (o, depth) => {
      if (!o || typeof o !== "object" || depth > 4) return;
      if (Array.isArray(o.profiles) && o.profiles.some((p) => /^(heaac|imsc1|dfxp|simplesdh|playready)/.test(p))) {
        if (!o.profiles.includes(VTT)) o.profiles.unshift(VTT);
        if ("showAllSubDubTracks" in o) o.showAllSubDubTracks = true;
        if ("showAllSubTracks" in o) o.showAllSubTracks = true;
      }
      for (const k in o) if (o[k] && typeof o[k] === "object" && !Array.isArray(o[k])) addProfile(o[k], depth + 1);
    };
    JSON.stringify = function stringify(value) {
      try { addProfile(value, 0); } catch {}
      return origStringify.apply(this, arguments);
    };

    const urlsOf = (d) => !d ? [] : d.urls ? d.urls.map((u) => u.url || u) : Object.values(d.downloadUrls || {});
    function readTracks(r) {
      const list = r && r.movieId && (r.timedtexttracks || r.textTracks);
      if (!Array.isArray(list)) return;
      const pick = (re) => {
        const c = list.filter((t) => re.test(t.language || "") && !t.isForcedNarrative && !t.isNoneTrack);
        c.sort((a, b) => (a.rawTrackType === "closedcaptions" ? 1 : 0) - (b.rawTrackType === "closedcaptions" ? 1 : 0));
        for (const t of c) {
          const ds = t.ttDownloadables || t.downloadables || {};
          for (const p of [VTT, "imsc1.1", "dfxp-ls-sdh", "simplesdh"]) { const u = urlsOf(ds[p]).filter(Boolean); if (u.length) return u; }
        }
        return [];
      };
      const en = pick(/^en/i), ja = pick(/^ja/i);
      if (!en.length && !ja.length) return;
      titles.set(String(r.movieId), { en, ja });
      if (titles.size > 30) titles.delete(titles.keys().next().value);
      hlog(`netflix ${r.movieId}: 字幕 ${list.length}本（英語 ${en.length ? "あり" : "なし"}・日本語 ${ja.length ? "あり" : "なし"}）`);
    }
    JSON.parse = function parse() {
      const data = origParse.apply(this, arguments);
      try { if (data && data.result) for (const r of [].concat(data.result)) readTracks(r); } catch {}
      return data;
    };

    // WebVTT でなく TTML（XML）が来たとき
    function parseTtml(text) {
      const doc = new DOMParser().parseFromString(text, "text/xml");
      const root = doc.documentElement;
      const rate = +(root.getAttribute("ttp:tickRate") || 0) || 1e7;
      const sec = (s) => !s ? 0 : /t$/.test(s) ? parseFloat(s) / rate : toSec(s);
      const read = (n) => [...n.childNodes].map((c) => c.nodeType === 3 ? c.nodeValue : /(^|:)br$/.test(c.nodeName) ? "\n" : read(c)).join("");
      return [...doc.getElementsByTagName("p")]
        .map((p) => [sec(p.getAttribute("begin")), sec(p.getAttribute("end")), read(p).replace(/[ \t]+/g, " ").trim()])
        .filter((c) => c[2]);
    }
    async function load(urls, lang, myGen) {
      for (const url of urls) {
        try {
          const res = await origFetch(url);
          if (!res.ok) throw new Error("HTTP " + res.status);
          const text = await res.text();
          const cues = /^﻿?WEBVTT/.test(text) ? parseVtt(text) : parseTtml(text);
          if (myGen !== gen) return;
          hlog(`netflix の ${lang} 字幕を読んだ：${cues.length} 件`);
          post(cues, lang, myGen);
          return;
        } catch (e) { hlog(`netflix の ${lang} 字幕を読めない：${(e && e.message) || e}`); }
      }
    }

    const videoPlayer = () => window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
    const player = () => {
      const api = videoPlayer(), ids = api.getAllPlayerSessionIds();
      return api.getVideoPlayerBySessionId(ids.find((i) => /^watch/.test(i)) || ids[0]);
    };
    // いま再生している作品の字幕を読み込む（次の話へ自動で進んだときも）
    setInterval(() => {
      const m = location.pathname.match(/^\/watch\/(\d+)/);
      if (!m) return;
      let id = m[1];
      try { const p = String(player().getMovieId()); if (titles.has(p)) id = p; } catch {}
      const t = titles.get(id);
      if (!t || id === active) return;
      active = id;
      gen++;
      window.postMessage({ __subdict: "reset", gen }, "*");
      load(t.en, "en", gen);
      load(t.ja, "ja", gen);
    }, 500);

    window.addEventListener("message", (e) => {
      const d = e.data;
      if (e.source !== window || !d || d.__subdict !== "nfseek" || !Number.isFinite(d.t)) return;
      try { player().seek(Math.max(0, Math.round(d.t * 1000))); }
      catch (err) { hlog("netflix の移動に失敗：" + ((err && err.message) || err)); }
    });
    return; // Netflix では、下の Disney+ / YouTube 用ののぞき見は入れない
  }

  // =====================================================================
  //  Amazon Prime Video（v3.37.0）：プレーヤーが受け取る再生情報（GetVodPlaybackResources）から字幕ファイル（TTML）の場所を読む
  //  ・次の話や予告編の情報が先に届くことがあるので、いくつか覚えておき、画面の英語字幕と合うものを使う
  // =====================================================================
  if (/(^|\.)(primevideo\.com|amazon\.co\.jp|amazon\.com)$/.test(location.hostname)) {
    const isRes = (u) => /\/(GetVodPlaybackResources|GetPlaybackResources)(\?|$)/i.test(u || "");
    const sets = new Map(); // 字幕ファイルの場所 -> { en, ja, all }
    let active = "";
    const n2 = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    function parseTtml(text) {
      const doc = new DOMParser().parseFromString(text, "text/xml");
      const rate = +(doc.documentElement.getAttribute("ttp:tickRate") || 0) || 1e7;
      const fps = +(doc.documentElement.getAttribute("ttp:frameRate") || 0) || 24;
      const sec = (s) => {
        if (!s) return 0;
        if (/t$/.test(s)) return parseFloat(s) / rate;
        const f = s.match(/^(\d+):(\d+):(\d+):(\d+)$/);
        if (f) return +f[1] * 3600 + +f[2] * 60 + +f[3] + +f[4] / fps;
        return /s$/.test(s) ? parseFloat(s) : toSec(s);
      };
      const read = (n) => [...n.childNodes].map((c) => c.nodeType === 3 ? c.nodeValue : /(^|:)br$/.test(c.nodeName) ? "\n" : read(c)).join("");
      return [...doc.getElementsByTagNameNS("*", "p")]
        .map((p) => [sec(p.getAttribute("begin")), sec(p.getAttribute("end")), read(p).replace(/[ \t]+/g, " ").replace(/ ?\n\s*/g, "\n").trim()])
        .filter((c) => c[2] && c[1] > c[0]);
    }
    const load = async (url) => {
      if (!url) return [];
      const res = await origFetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const text = await res.text();
      return /^\uFEFF?WEBVTT/.test(text) ? parseVtt(text) : parseTtml(text);
    };
    function activate(key) {
      const s = sets.get(key);
      if (!s || key === active) return;
      active = key;
      gen++;
      window.postMessage({ __subdict: "reset", gen }, "*");
      post(s.en, "en", gen);
      post(s.ja, "ja", gen);
    }
    const findList = (o, depth = 0) => {
      if (!o || typeof o !== "object" || depth > 6) return null;
      if (Array.isArray(o.subtitleUrls) && o.subtitleUrls.length) return o.subtitleUrls;
      for (const k in o) { const r = findList(o[k], depth + 1); if (r) return r; }
      return null;
    };
    async function handle(text) {
      let list;
      try { list = findList(JSON.parse(text)); } catch { return; }
      if (!list) return;
      const pick = (re) => {
        const c = list.filter((t) => t && t.url && re.test(t.languageCode || ""));
        const sdh = (t) => (/sdh|closed|caption/i.test(String(t.type || "") + " " + String(t.displayName || "")) ? 1 : 0);
        c.sort((a, b) => sdh(a) - sdh(b));
        return c[0] ? c[0].url : "";
      };
      const enUrl = pick(/^en/i), jaUrl = pick(/^ja/i);
      hlog(`prime: 字幕 ${list.length}本（英語 ${enUrl ? "あり" : "なし"}・日本語 ${jaUrl ? "あり" : "なし"}）`);
      if (!enUrl) return;
      const key = enUrl.split("?")[0];
      if (sets.has(key)) return;
      sets.set(key, null); // 読み込み中
      try {
        const [en, ja] = await Promise.all([load(enUrl), load(jaUrl).catch((e) => { hlog(`prime の ja 字幕を読めない：${(e && e.message) || e}`); return []; })]);
        hlog(`prime の字幕を読んだ：en ${en.length} 件・ja ${ja.length} 件`);
        sets.set(key, { en, ja, all: en.map((c) => n2(c[2])).join("|") });
        while (sets.size > 8) { const old = [...sets.keys()].find((k) => k !== active); sets.delete(old); }
        if (!active) activate(key);
      } catch (e) { sets.delete(key); hlog(`prime の字幕を読めない：${(e && e.message) || e}`); }
    }
    setInterval(() => {
      if (sets.size < 2) return;
      const t = n2([...document.querySelectorAll(".atvwebplayersdk-captions-text")]
        .map((el) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), a = []; while (w.nextNode()) a.push(w.currentNode.nodeValue); return a.join(" "); }).join(" "));
      if (t.length < 10) return;
      const cur = sets.get(active);
      if (cur && cur.all.includes(t)) return;
      for (const [k, s] of sets) if (s && k !== active && s.all.includes(t)) { activate(k); return; }
    }, 500);

    const pvFetch = window.fetch;
    const wrappedPv = function fetch(input, init) {
      const p = pvFetch.apply(window, arguments);
      try {
        const url = typeof input === "string" ? input : (input && input.url) || String(input);
        if (isRes(url)) p.then((res) => { try { res.clone().text().then(handle).catch(() => {}); } catch {} }, () => {});
      } catch {}
      return p;
    };
    try { Object.defineProperty(wrappedPv, "toString", { value: () => pvFetch.toString() }); } catch {}
    window.fetch = wrappedPv;
    const pvOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      try {
        if (isRes(String(url))) this.addEventListener("load", () => {
          try {
            handle(this.responseType === "json" ? JSON.stringify(this.response)
              : this.responseType === "arraybuffer" ? new TextDecoder().decode(this.response) : this.responseText);
          } catch {}
        });
      } catch {}
      return pvOpen.apply(this, arguments);
    };
    return; // Prime Video では、下の Disney+ / YouTube 用ののぞき見は入れない
  }

  // 字幕データらしいURLだけを対象にする（動画本体などには一切触れない）
  const isSubUrl = (u) => /\.(m3u8|vtt|webvtt)(\?|#|$)/i.test(u || "");
  const isSubType = (ct) => /text\/vtt|mpegurl/i.test(ct || "");

  // ---- fetch をのぞく（元の fetch の結果をそのまま返す） ----
  const wrapped = function fetch(input, init) {
    const p = origFetch.call(window, input, init);
    try {
      const url = abs(typeof input === "string" ? input : (input && input.url) || String(input));
      p.then((res) => {
        try {
          if (isTimedtext(url)) { res.clone().text().then((t) => handleTimedtext(res.url || url, t)).catch(() => {}); return; }
          if (!isSubUrl(url) && !isSubType(res.headers.get("content-type"))) return;
          const len = +res.headers.get("content-length") || 0;
          if (len > 5e6) return;
          res.clone().text().then((t) => inspect(url, t)).catch(() => {});
        } catch {}
      }, () => {});
    } catch {}
    return p;
  };
  try { Object.defineProperty(wrapped, "toString", { value: () => origFetch.toString() }); } catch {}
  window.fetch = wrapped;

  // ---- XMLHttpRequest をのぞく ----
  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    try { this.__subdictUrl = abs(String(url)); } catch {}
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (isTimedtext(this.__subdictUrl)) {
      this.addEventListener("load", () => {
        try {
          const t = this.responseType === "" || this.responseType === "text" ? this.responseText
            : this.responseType === "json" ? JSON.stringify(this.response)
            : this.responseType === "arraybuffer" ? new TextDecoder().decode(this.response) : "";
          handleTimedtext(this.responseURL || this.__subdictUrl, t);
        } catch {}
      });
    } else if (isSubUrl(this.__subdictUrl)) {
      this.addEventListener("load", () => {
        try {
          let t = "";
          if (this.responseType === "" || this.responseType === "text") t = this.responseText;
          else if (this.responseType === "arraybuffer" && this.response && this.response.byteLength < 5e6)
            t = new TextDecoder().decode(this.response);
          inspect(this.responseURL || this.__subdictUrl, t);
        } catch {}
      });
    }
    return send.apply(this, arguments);
  };
})();
