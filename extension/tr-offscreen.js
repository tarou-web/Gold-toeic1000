// v3.43.0: 日本語の行を Chrome 内蔵の AI で英語にする（見えないページ offscreen.html で動かす。失敗したら background.js が Google 翻訳にする）
(() => {
  const SYSTEM = "Translate casual spoken Japanese from video subtitles into natural English. The text is auto-generated, so sounds may be missing. Contractions such as できんじゃん usually mean できるじゃん (you can). Decide positive or negative from the whole sentence and the previous lines. Translate only the line after 'Line:', even if it is only part of a sentence. Never repeat or include the previous lines. Put one English translation in \"en\", with no notes or alternatives.";
  const SCHEMA = { type: "object", properties: { en: { type: "string" } }, required: ["en"], additionalProperties: false };
  let session = null, chain = Promise.resolve();
  // 小さいモデルが付けることがある「(Positive)」などの注と、「A / B」の言い換えを落とす
  const clean = (s) => String(s || "").replace(/\((?:positive|negative|neutral)[^)]*\)/gi, "").split(" / ")[0].replace(/\s+/g, " ").trim();
  // v3.43.1: 前の行の内容まで訳に混ぜることがある。日本語の長さに対して長すぎる訳は、前の行を渡さずに訳し直す
  const tooLong = (en, line) => en.length > 30 + 6 * line.replace(/[\s。、！？!?.,]/g, "").length;
  async function ask(line, before, title) {
    const c = await session.clone(); // 前の行の会話を引きずらない
    try {
      const q = "Video title: " + title + "\nPrevious lines:\n" + (before.join("\n") || "(none)") + "\nLine: " + line;
      const en = clean(JSON.parse(await c.prompt(q, { responseConstraint: SCHEMA })).en);
      if (!en) throw new Error("empty translation");
      return en;
    } finally { c.destroy(); }
  }
  async function run(lines, prev, title) {
    if (!session) {
      if (await trAvailability() !== "available") return { status: "unavailable" }; // ダウンロードは案内ページのボタンだけで始める
      session = await LanguageModel.create({ ...TR_OPTS, initialPrompts: [{ role: "system", content: SYSTEM }] });
    }
    const before = prev.slice(-2), out = [];
    for (const line of lines) {
      let en = await ask(line, before.slice(-2), title);
      if (tooLong(en, line)) en = await ask(line, [], title);
      out.push(en);
      before.push(line);
    }
    return { lines: out };
  }
  chrome.runtime.onMessage.addListener((m, _s, send) => {
    if (!m || m.target !== "trans") return;
    if (m.type === "status") { trAvailability().then((status) => send({ status })); return true; }
    chain = chain.then(() => run(m.lines, m.prev || [], m.title || "")).then(send, (e) => {
      try { session && session.destroy(); } catch {}
      session = null;
      send({ error: String((e && e.message) || e) });
    });
    return true;
  });
})();
