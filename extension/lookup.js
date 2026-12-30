// 辞書・翻訳の取得処理（background と content script の両方で使う）
var subdictCache = new Map();
var subdictErrors = [];

async function subdictLookup(rawWord) {
  const word = rawWord.toLowerCase().replace(/[’]/g, "'");
  if (subdictCache.has(word)) return subdictCache.get(word);

  const [ja, en] = await Promise.all([translateJa(word), defineEn(word)]);
  const result = { word, ja, en, errors: subdictErrors.splice(0) };
  if (ja || en) subdictCache.set(word, result);
  if (subdictCache.size > 500) subdictCache.delete(subdictCache.keys().next().value);
  return result;
}

// Google翻訳（キー不要の公開エンドポイント）で日本語訳＋品詞別の訳語一覧
async function translateJa(word) {
  try {
    const url =
      "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ja&dt=t&dt=bd&q=" +
      encodeURIComponent(word);
    const res = await fetch(url);
    if (!res.ok) { subdictErrors.push("翻訳 HTTP " + res.status); return null; }
    const data = await res.json();
    const main = (data[0] || []).map((p) => p[0]).join("");
    const byPos = (data[1] || []).map((e) => ({
      pos: e[0],
      terms: (e[1] || []).slice(0, 8)
    }));
    return { main, byPos };
  } catch (e) {
    subdictErrors.push("翻訳: " + e);
    return null;
  }
}

// 英英辞書（Free Dictionary API）。見つからなければ原形を推測して再検索
async function defineEn(word) {
  for (const cand of lemmaCandidates(word)) {
    try {
      const res = await fetch(
        "https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(cand)
      );
      if (!res.ok) continue;
      const data = await res.json();
      if (!Array.isArray(data) || !data.length) continue;
      const phonetic =
        data[0].phonetic ||
        (data[0].phonetics || []).map((p) => p.text).find(Boolean) ||
        "";
      const meanings = [];
      for (const entry of data) {
        for (const m of entry.meanings || []) {
          meanings.push({
            pos: m.partOfSpeech,
            defs: (m.definitions || []).slice(0, 3).map((d) => ({
              def: d.definition,
              example: d.example || ""
            }))
          });
        }
      }
      return { headword: data[0].word || cand, phonetic, meanings: meanings.slice(0, 4) };
    } catch (e) {
      subdictErrors.push("辞書: " + e);
    }
  }
  return null;
}

function lemmaCandidates(w) {
  const c = [w];
  const add = (x) => x && x.length > 1 && !c.includes(x) && c.push(x);
  // 短縮形
  if (/'(s|re|ve|ll|d|m)$/.test(w)) add(w.replace(/'(s|re|ve|ll|d|m)$/, ""));
  if (/n't$/.test(w)) add(w.replace(/n't$/, ""));
  // 複数形・三単現
  if (/ies$/.test(w)) add(w.slice(0, -3) + "y");
  if (/(ches|shes|sses|xes|zes|oes)$/.test(w)) add(w.slice(0, -2));
  if (/s$/.test(w) && !/ss$/.test(w)) add(w.slice(0, -1));
  // 過去形
  if (/ied$/.test(w)) add(w.slice(0, -3) + "y");
  if (/ed$/.test(w)) {
    add(w.slice(0, -2));
    add(w.slice(0, -1));
    if (/([b-df-hj-np-tv-z])\1ed$/.test(w)) add(w.slice(0, -3));
  }
  // 進行形
  if (/ing$/.test(w)) {
    add(w.slice(0, -3));
    add(w.slice(0, -3) + "e");
    if (/([b-df-hj-np-tv-z])\1ing$/.test(w)) add(w.slice(0, -4));
  }
  // 比較級・最上級・副詞
  if (/ier$/.test(w)) add(w.slice(0, -3) + "y");
  if (/iest$/.test(w)) add(w.slice(0, -4) + "y");
  if (/er$/.test(w)) add(w.slice(0, -2));
  if (/est$/.test(w)) add(w.slice(0, -3));
  if (/ily$/.test(w)) add(w.slice(0, -3) + "y");
  if (/ly$/.test(w)) add(w.slice(0, -2));
  return c.slice(0, 5);
}

// 字幕の文全体を日本語に翻訳
var subdictSentenceCache = new Map();
async function subdictTranslate(text, sl = "en", tl = "ja") {
  const key = sl === "en" ? text.trim() : sl + ">" + tl + "|" + text.trim();
  if (subdictSentenceCache.has(key)) return subdictSentenceCache.get(key);
  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=` +
    encodeURIComponent(text.trim());
  const res = await fetch(url);
  if (!res.ok) throw new Error("翻訳 HTTP " + res.status);
  const data = await res.json();
  const ja = (data[0] || []).map((p) => p[0]).join("");
  subdictSentenceCache.set(key, ja);
  if (subdictSentenceCache.size > 300) subdictSentenceCache.delete(subdictSentenceCache.keys().next().value);
  return ja;
}
