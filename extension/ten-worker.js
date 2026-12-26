// v3.21.0: 声かどうかを見分ける AI その2（TEN VAD・Agora）。Silero より声の始まり・終わりの切り替わりに速く気づくとされる。
// 10ミリ秒（160サンプル）ごとに「声らしさ」（0〜1）を出す。offscreen.js とは別のスレッドで動かす（計算はとても軽い）。
// 中身は ten/ten_vad.js と ten/ten_vad.wasm（github.com/TEN-framework/ten-vad の lib/Web そのまま。Apache-2.0 ＋ 追加の条件、ten/LICENSE）。
// wasm が外に頼むのは「止める・メモリを増やす・コピー・文字の出力」などだけで、通信や画面には触れない。
let M = null, handle = 0, inPtr = 0, probPtr = 0, flagPtr = 0, rest = new Float32Array(0);
const HOP = 160;
self.onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.type === "init") {
      const create = (await import(d.jsUrl)).default;
      M = await create();
      const hp = M._malloc(4);
      if (M._ten_vad_create(hp, HOP, 0.5) !== 0) throw new Error("ten_vad_create に失敗");
      handle = M.HEAP32[hp >> 2];
      inPtr = M._malloc(HOP * 2); probPtr = M._malloc(4); flagPtr = M._malloc(4);
      self.postMessage({ type: "ready" });
      return;
    }
    if (d.type === "run") {
      const t0 = performance.now();
      // 前の残り（160 に足りなかった分）とつなげる
      const x = new Float32Array(rest.length + d.pcm.length); x.set(rest); x.set(d.pcm, rest.length);
      const n = Math.floor(x.length / HOP), ps = [];
      for (let f = 0; f < n; f++) {
        const h16 = M.HEAP16, base = inPtr >> 1; // メモリが増えると HEAP16 が作り直されるので毎回取る
        for (let i = 0; i < HOP; i++) { let v = Math.round(x[f * HOP + i] * 32767); h16[base + i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v; }
        if (M._ten_vad_process(handle, inPtr, HOP, probPtr, flagPtr) !== 0) throw new Error("ten_vad_process に失敗");
        ps.push(Math.round(M.HEAPF32[probPtr >> 2] * 100) / 100);
      }
      rest = x.slice(n * HOP);
      // 最後のフレームの終わりが聞こえる時刻（残りの分だけ前）
      self.postMessage({ type: "ps", ps, t: d.endEpoch - (rest.length / 16000) * 1000, ms: (performance.now() - t0) / Math.max(1, n) });
    }
  } catch (err) {
    self.postMessage({ type: "error", error: String(err && err.message || err) });
  }
};
