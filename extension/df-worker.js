// v3.20.0: 声の抜き出し（DeepFilterNet3）を、音声の処理（offscreen.js）とは別のスレッドで動かす。
// 中身は df/df_bg.wasm（DeepFilterNet3 の libDF を wasm にしたもの。重みも入っている。MIT または Apache-2.0。
//   npm の @lofcz/deepfilternet-web 0.1.0 から。デバッグ用の名前だけ取り除いた）。
// wasm が外に頼むのは「配列を作る・乱数・エラー」の4つだけで、通信や画面には触れない。
// 受け取るのは 16kHz の音声（offscreen と同じ）。48kHz に上げて 10ミリ秒（480サンプル）ずつ声を抜き出し、16kHz に戻して返す。
// 返す音は、受け取った音より DELAY だけ遅れている（offscreen が時刻をそのぶん戻して使う）。

// ---- wasm とのやりとり（wasm-bindgen が作るものと同じ。@lofcz/deepfilternet-web の worklet.js から必要な分だけ） ----
let wasm = null, f32mem = null, u8mem = null, VLEN = 0;
const f32 = () => { if (!f32mem || f32mem.byteLength === 0) f32mem = new Float32Array(wasm.memory.buffer); return f32mem; };
const u8 = () => { if (!u8mem || u8mem.byteLength === 0) u8mem = new Uint8Array(wasm.memory.buffer); return u8mem; };
const dec = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });
function imports() {
  return {
    "./df_bg.js": {
      __proto__: null,
      __wbg___wbindgen_throw_6b64449b9b9ed33c: (p, n) => { throw new Error(dec.decode(u8().slice(p >>> 0, (p >>> 0) + n))); },
      __wbg_getRandomValues_cc7f052a444bb2ce: function (p, n) {
        try { crypto.getRandomValues(u8().subarray(p >>> 0, (p >>> 0) + n)); }
        catch (e) { const i = wasm.__externref_table_alloc_command_export(); wasm.__wbindgen_externrefs.set(i, e); wasm.__wbindgen_exn_store_command_export(i); }
      },
      __wbg_new_from_slice_b6858b485924da4e: (p, n) => new Float32Array(f32().subarray((p >>> 0) / 4, (p >>> 0) / 4 + n)),
      __wbindgen_init_externref_table: () => {
        const t = wasm.__wbindgen_externrefs, o = t.grow(4);
        t.set(0, undefined); t.set(o, undefined); t.set(o + 1, null); t.set(o + 2, true); t.set(o + 3, false);
      }
    }
  };
}
function passF32(a) {
  const p = wasm.__wbindgen_malloc_command_export(a.length * 4, 4) >>> 0;
  f32().set(a, p / 4); VLEN = a.length; return p;
}

// ---- 16kHz ⇄ 48kHz（窓をかけた sinc の FIR。左右対称なので遅れは (TAPS-1)/2 サンプル） ----
const TAPS = 47, HALF = (TAPS - 1) / 2;
const FIR = (() => {
  const h = new Float32Array(TAPS), fc = 7400 / 48000; let s = 0;
  for (let i = 0; i < TAPS; i++) {
    const x = i - HALF, sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (TAPS - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (TAPS - 1)); // Blackman
    h[i] = sinc * w; s += h[i];
  }
  for (let i = 0; i < TAPS; i++) h[i] /= s;
  return h;
})();
class Fir { // 1サンプルずつ入れて1サンプルずつ出す
  constructor() { this.buf = new Float32Array(TAPS); this.pos = 0; }
  push(x) {
    this.buf[this.pos] = x; this.pos = (this.pos + 1) % TAPS;
    let y = 0, k = this.pos;
    for (let i = 0; i < TAPS; i++) { y += FIR[i] * this.buf[k]; k = k + 1 === TAPS ? 0 : k + 1; }
    return y;
  }
}

let st = 0, HOP = 480, up = null, down = null, inQ = null, inLen = 0, outQ = [], ph = 0;
const DF_DELAY = 1440; // libDF の遅れ（(窓 960 − 送り 480) ＋ 先読み 2 × 480）。48kHz のサンプル数
const DELAY = HALF + DF_DELAY + HALF; // 上げる・抜き出す・下げるの合計（48kHz のサンプル数）
let lagSeen = []; // 実際の遅れを測った値（入力と出力の相関が一番大きいずれ）
let lagIn = null; // 測る用：最近の 48kHz の入力

function measureLag(x48, y48) {
  // y48 は x48 と同じ時間の出力。出力の遅れ L は 0〜2400 のどこか。0.1秒ぶんで相関を見る
  if (!lagIn) return;
  const n = x48.length, all = new Float32Array(lagIn.length + n); all.set(lagIn); all.set(x48, lagIn.length);
  let e = 0; for (let i = 0; i < n; i++) e += y48[i] * y48[i];
  if (e / n < 1e-6) return; // 声がほとんどない
  let best = -1, bv = -Infinity;
  for (let L = 0; L <= 2400; L += 4) {
    let s = 0; const off = lagIn.length - L;
    for (let i = 0; i < n; i += 2) s += y48[i] * all[off + i];
    if (s > bv) { bv = s; best = L; }
  }
  for (let L = Math.max(0, best - 4); L <= Math.min(2400, best + 4); L++) {
    let s = 0; const off = lagIn.length - L;
    for (let i = 0; i < n; i++) s += y48[i] * all[off + i];
    if (s > bv) { bv = s; best = L; }
  }
  lagSeen.push(best); if (lagSeen.length > 9) lagSeen.shift();
}

self.onmessage = async (e) => {
  const d = e.data;
  try {
    if (d.type === "init") {
      const { instance } = await WebAssembly.instantiate(d.bytes, imports());
      wasm = instance.exports; f32mem = null; u8mem = null;
      wasm.__wbindgen_start();
      st = wasm.df_create_default(d.atten ?? 100) >>> 0;
      HOP = wasm.df_get_frame_length(st) >>> 0;
      up = new Fir(); down = new Fir(); inQ = new Float32Array(HOP * 8); inLen = 0; outQ = []; ph = 0;
      self.postMessage({ type: "ready", hop: HOP, delayMs: (DELAY / 48000) * 1000 });
      return;
    }
    if (d.type === "run") {
      const t0 = performance.now();
      const x = d.pcm, n = x.length;
      // 16kHz → 48kHz（0 を2つはさんで FIR。音の大きさは 3 倍して戻す）
      const x48 = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { x48[3 * i] = up.push(3 * x[i]); x48[3 * i + 1] = up.push(0); x48[3 * i + 2] = up.push(0); }
      // 480 サンプルずつ抜き出す
      const y48 = new Float32Array(n * 3); let yo = 0;
      for (let i = 0; i < x48.length; i++) {
        inQ[inLen++] = x48[i];
        if (inLen === HOP) {
          const p = passF32(inQ.subarray(0, HOP));
          const out = wasm.df_process_frame(st, p, VLEN);
          inLen = 0;
          for (let k = 0; k < out.length && yo < y48.length; k++) y48[yo++] = out[k];
          if (out.length > HOP) for (let k = HOP; k < out.length; k++) outQ.push(out[k]);
        }
      }
      // 受け取りの区切りが 480 の倍数でないときは、足りない分を前の残りで埋める（ふつうは 1600×3 = 4800 でちょうど）
      if (yo < y48.length) { y48.copyWithin(y48.length - yo, 0, yo); y48.fill(0, 0, y48.length - yo); }
      if (d.measure) measureLag(x48, y48);
      lagIn = x48.slice(-2400 - 8);
      // 48kHz → 16kHz（FIR をかけて3つに1つ）
      const y = new Float32Array(n);
      for (let i = 0; i < n; i++) { down.push(y48[3 * i]); down.push(y48[3 * i + 1]); y[i] = down.push(y48[3 * i + 2]); }
      const lag = lagSeen.length >= 3 ? [...lagSeen].sort((a, b) => a - b)[lagSeen.length >> 1] : null;
      self.postMessage({ type: "pcm", id: d.id, pcm: y, endEpoch: d.endEpoch, ms: performance.now() - t0, lag }, [y.buffer]);
    }
  } catch (err) {
    self.postMessage({ type: "error", error: String(err && err.message || err) });
  }
};
