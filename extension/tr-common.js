// v3.43.0: 日本語の動画の翻訳に使う Chrome 内蔵の AI（Gemini Nano。このパソコンの中で動き、料金はかからない）の共通の設定
const TR_OPTS = {
  expectedInputs: [{ type: "text", languages: ["ja", "en"] }],
  expectedOutputs: [{ type: "text", languages: ["en"] }]
};
// "available" / "downloadable" / "downloading" / "unavailable"
async function trAvailability() {
  try { return typeof LanguageModel === "undefined" ? "unavailable" : await LanguageModel.availability(TR_OPTS); } catch { return "unavailable"; }
}
