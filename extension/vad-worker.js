// v3.8.3: 声かどうかを見分ける AI（Silero VAD）を、音声の処理（offscreen.js）とは別のスレッドで動かす。
// v3.8.0〜3.8.2 は offscreen.js の中で、音声認識モデル（WebGPU）と同じ onnxruntime を使って動かしていたため、
// 動き始めた直後に offscreen が固まり、音が届かなくなる・拡張機能のポップアップが開かなくなる不具合が出た。
// ここでは onnxruntime-web（wasm 版）を別に読み込み、1スレッドで動かす。
let ort = null, sess = null, state = null, ctx = null;
const N = 512, CTX = 64;
self.onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.type === "init") {
      ort = await import(d.ortUrl);
      ort.env.wasm.wasmPaths = d.base;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      sess = await ort.InferenceSession.create(new Uint8Array(d.bytes), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
      state = new Float32Array(2 * 1 * 128); ctx = new Float32Array(CTX);
      self.postMessage({ type: "ready" });
      return;
    }
    if (d.type === "run") {
      const ps = [];
      const t0 = performance.now();
      for (const chunk of d.chunks) {
        const inp = new Float32Array(CTX + N);
        inp.set(ctx, 0); inp.set(chunk, CTX);
        ctx = chunk.slice(N - CTX);
        const out = await sess.run({
          input: new ort.Tensor("float32", inp, [1, inp.length]),
          state: new ort.Tensor("float32", state, [2, 1, 128]),
          sr: new ort.Tensor("int64", BigInt64Array.from([16000n]), [])
        });
        state = new Float32Array(out.stateN.data);
        ps.push(Math.round(out.output.data[0] * 100) / 100);
      }
      self.postMessage({ type: "ps", id: d.id, ps, ms: (performance.now() - t0) / Math.max(1, d.chunks.length) });
    }
  } catch (err) {
    self.postMessage({ type: "error", error: String(err && err.message || err) });
  }
};
