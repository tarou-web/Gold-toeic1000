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
  function handleTimedtext(url, text) {
    let u;
    try { u = new URL(url); } catch { return; }
    const v = u.searchParams.get("v") || "";
    if (v && v !== ytVideo) {
      ytVideo = v;
      gen++;
      window.postMessage({ __subdict: "reset", gen }, "*");
    }
    let cues;
    try { cues = parseTimedtext(text); } catch { return; }
    if (!cues.length) return;
    const lang = (u.searchParams.get("tlang") || u.searchParams.get("lang") || "").toLowerCase();
    const isJa = /^ja/.test(lang) || isJapanese(cues);
    // 英語・日本語以外の字幕（ほかの言語の吹き替えなど）は使わない
    const latin = cues.filter((c) => /[A-Za-z]{2}/.test(c[2])).length / cues.length;
    const isEn = (/^en/.test(lang) || (!lang && latin > 0.8)) && latin > 0.6;
    if (!isJa && !isEn) return;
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
