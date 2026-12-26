// タブの音声を受け取り、そのまま再生しつつ（キャプチャ中はタブの音が消えるため）、
//  1) 声の大きさを10ミリ秒ごとに測ってタブへ送る（すぐ反応する用）
//  2) 音声認識モデル（wav2vec2）で字幕の単語が話された位置を求めてタブへ送る（正確に合わせる用）
import { alignPrefix, greedyReach, wordsToTokens, logSoftmax } from "./align.js";

let ctx = null, stream = null, tabId = null, external = false;
let centerOn = false; // 左右の共通部分（セリフ）を取り出して使っているか

// ---------------- 音声の取り込み ----------------
const SR = 16000;
const RING = SR * 30; // 30秒分
const ring = new Float32Array(RING);
let ringPos = 0; // 書き込んだサンプル数（累計）
let ringEndEpoch = 0; // 最後のサンプルが「聞こえる」時刻（エポックミリ秒）
// v3.20.0: 声を抜き出した音（DeepFilterNet3）。モデル（wav2vec2）で単語に合わせるときだけ使う。
// 声の大きさ・声かどうか（Silero）・ずれを測る答え（大きいモデル）は、今までどおり元の音（ring）を使う（オン・オフを公平に比べるため）
const ring2 = new Float32Array(RING);
let ring2Pos = 0, ring2EndEpoch = 0;

function stop() {
  try { stream && stream.getTracks().forEach((t) => t.stop()); } catch {}
  try { ctx && ctx.close(); } catch {}
  ctx = null; stream = null; cue = null; external = false;
}

function heardEpoch(endTime) {
  const ts = ctx.getOutputTimestamp();
  // performance.timeOrigin + performance.now() は、Mac がスリープすると止まり、Date.now() とずれていく
  // （タブを開いたままにしたり、開き直したりすると、字幕の最初が追いつかなくなる原因）。
  // そこで、いまの Date.now() を基準にして、performance の時計は「差」だけに使う
  return Date.now() + (ts.performanceTime - performance.now()) + (endTime - ts.contextTime) * 1000 + (ctx.outputLatency || 0) * 1000;
}

async function start(streamId, t) {
  stop();
  tabId = t;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
    video: false
  });
  await setupGraph(ctx = new AudioContext({ latencyHint: "interactive" }), ctx.createMediaStreamSource(stream), true);
  stream.getAudioTracks()[0].addEventListener("ended", () => {
    stop();
    chrome.runtime.sendMessage({ type: "audioEnded", tabId }).catch(() => {});
  });
}

async function setupGraph(c, src, playback) {
  if (playback) src.connect(c.destination); // 音を聞こえるようにする
  await c.audioWorklet.addModule("vad-worklet.js");
  const mute = c.createGain(); mute.gain.value = 0; mute.connect(c.destination);
  // v3.2: 左右の共通部分（セリフ）だけを取り出してから、声の大きさとモデル用の音声を作る
  try {
    const aa0 = c.createBiquadFilter(); aa0.type = "lowpass"; aa0.frequency.value = 7000; // 16kHz に間引く前の準備（左右それぞれ）
    const cen = new AudioWorkletNode(c, "subdict-center", { channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers" });
    src.connect(aa0); aa0.connect(cen); cen.connect(mute);
    cen.port.onmessage = (e) => {
      if (!ctx) return;
      const d = e.data;
      if (d.frames) { chrome.runtime.sendMessage({ type: "vad", tabId, t: heardEpoch(d.endTime), frames: d.frames }).catch(() => {}); return; }
      if (d.ten) { tenFeed(d.ten, heardEpoch(d.endTime)); return; } // v3.22.0: TEN VAD は 20ミリ秒ごとの音で
      const p = d.pcm;
      for (let i = 0; i < p.length; i++) ring[(ringPos + i) % RING] = p[i];
      ringPos += p.length;
      ringEndEpoch = heardEpoch(d.endTime);
      vadFeed(p, ringEndEpoch);
      dnFeed(p, ringEndEpoch);
      kick();
    };
    centerOn = true;
    return;
  } catch (e) { centerOn = false; } // 使えないときは今までのやり方
  // 1) 声の帯域の大きさ
  const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 250;
  const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3500;
  const vad = new AudioWorkletNode(c, "subdict-vad");
  src.connect(hp); hp.connect(lp); lp.connect(vad); vad.connect(mute);
  vad.port.onmessage = (e) => {
    if (!ctx) return;
    chrome.runtime.sendMessage({ type: "vad", tabId, t: heardEpoch(e.data.endTime), frames: e.data.frames }).catch(() => {});
  };
  // 2) モデル用の 16kHz の音声
  const aa = c.createBiquadFilter(); aa.type = "lowpass"; aa.frequency.value = 7000;
  const pcm = new AudioWorkletNode(c, "subdict-pcm");
  src.connect(aa); aa.connect(pcm); pcm.connect(mute);
  pcm.port.onmessage = (e) => {
    if (!ctx) return;
    const d = e.data.pcm;
    for (let i = 0; i < d.length; i++) ring[(ringPos + i) % RING] = d[i];
    ringPos += d.length;
    ringEndEpoch = heardEpoch(e.data.endTime);
    vadFeed(d, ringEndEpoch);
    tenFeed(d, ringEndEpoch);
    dnFeed(d, ringEndEpoch);
    kick();
  };
}

// 聞こえる時刻 a〜b（エポックミリ秒）の音声を取り出す
function audioBetween(a, b, R = ring, pos = ringPos, endEpoch = ringEndEpoch) {
  const endIdx = pos - Math.max(0, Math.round(((endEpoch - b) / 1000) * SR));
  const startIdx = Math.max(pos - RING + 1, endIdx - Math.round(((b - a) / 1000) * SR));
  if (endIdx <= startIdx) return null;
  const out = new Float32Array(endIdx - startIdx);
  for (let i = 0; i < out.length; i++) out[i] = R[(startIdx + i) % RING];
  return { data: out, startEpoch: b - (out.length / SR) * 1000 };
}
// v3.20.0: モデルで単語に合わせるときの音。声の抜き出しが動いていればその音、でなければ元の音
function dnLive() { return wantDn && dnReady && !dnDead && ring2EndEpoch > 0 && ringEndEpoch - ring2EndEpoch < 1000; }
function liveEnd() { return dnLive() ? ring2EndEpoch : ringEndEpoch; }
function liveAudio(a, b) { return dnLive() ? audioBetween(a, b, ring2, ring2Pos, ring2EndEpoch) : audioBetween(a, b); }

// 聞こえる時刻 a〜b に声（らしい音）があるか。直近4秒の静かな部分（下から15%）より 6dB 以上大きい 10ミリ秒があれば「ある」。
// 迷ったら「ある」にする（休ませすぎて精度が落ちないように）
function voicedSince(a, b) {
  const all = audioBetween(b - 4000, b);
  if (!all || all.data.length < SR * 0.5) return true;
  const F = SR / 100, n = Math.floor(all.data.length / F), db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let k = i * F; k < (i + 1) * F; k++) { const x = all.data[k] || 0; e += x * x; } // 取り込み直後でまだ音がない部分は 0
    db[i] = 10 * Math.log10(e / F + 1e-12);
  }
  const sorted = Array.from(db).sort((x, y) => x - y);
  const thr = Math.max(sorted[Math.floor(n * 0.15)] + 6, -70);
  const from = Math.max(0, Math.floor(((a - all.startEpoch) / 1000) * 100));
  for (let i = from; i < n; i++) if (db[i] > thr) return true;
  return false;
}

// ---------------- 音声認識モデル ----------------
const VOCAB = { "<pad>": 0, "<s>": 1, "</s>": 2, "<unk>": 3, "|": 4, E: 5, T: 6, A: 7, O: 8, N: 9, I: 10, H: 11, S: 12, R: 13, D: 14, L: 15, U: 16, M: 17, W: 18, C: 19, F: 20, G: 21, Y: 22, P: 23, B: 24, V: 25, K: 26, "'": 27, X: 28, J: 29, Q: 30, Z: 31 };
const MODEL_URLS = [
  "https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/main/onnx/model_quantized.onnx",
  "https://huggingface.co/onnx-community/wav2vec2-base-960h-ONNX/resolve/main/onnx/model_quantized.onnx"
];
// v3.3.0: GPU（WebGPU）で動かすための fp16 版（約189MB）。使えないときは上の量子化版（CPU）に自動で戻る
const GPU_MODEL_URLS = [
  "https://huggingface.co/Xenova/wav2vec2-base-960h/resolve/main/onnx/model_fp16.onnx"
];
// v3.13.0: 大きいモデル（HuBERT Large・Meta・Apache-2.0）。文字の種類・0.02秒ごと・前処理は wav2vec2-base-960h と同じ。
// 計算が約3倍なので GPU のときだけ使う（使えなければ、ふつうのモデルに戻す）。fp16 で約632MB（初回だけダウンロード）
const LARGE_GPU_URLS = ["https://huggingface.co/Xenova/hubert-large-ls960-ft/resolve/main/onnx/model_fp16.onnx"];
const LARGE_BYTES = 632e6;
let modelKind = "base";   // 単語に合わせる（いま動いている）モデル：base / large
let wantKind = "base";    // ポップアップで選んだモデル
let kindNote = "";
const CACHE = "subdict-model-v1";
let session = null, ort = null, loading = null;
let status = { state: "idle" };
let wantGpu = true, backend = "wasm", gpuNote = "", gpuMs = null;

function setStatus(s) {
  status = { ...s, backend, gpuNote, gpuMs, center: centerOn, vad: vadNote, model: modelKind, want: wantKind, kindNote, evalOn: wantEval, refState, refNote, dn: wantDn && dnReady && !dnDead, dnWant: wantDn, dnNote, dnMs: dnMs == null ? null : Math.round(dnMs * 10) / 10, dnDelay: Math.round(dnDelayMs * 10) / 10, dnLag: dnLag, ten: tenNote, at: Date.now() };
  // offscreen からは chrome.storage を使えないので、background に保存してもらう
  chrome.runtime.sendMessage({ type: "modelStatus", tabId, status }).catch(() => {});
}

async function fetchModel(urls = MODEL_URLS, localName = "model/model_quantized.onnx", approx = 95e6) {
  // テスト用：拡張機能の中に model/ があればそれを使う
  try {
    const r = await fetch(chrome.runtime.getURL(localName));
    if (r.ok) return new Uint8Array(await r.arrayBuffer());
  } catch {}
  const cache = await caches.open(CACHE);
  for (const url of urls) {
    const hit = await cache.match(url);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
  }
  let lastErr = null;
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const total = +res.headers.get("content-length") || approx;
      const reader = res.body.getReader();
      const parts = []; let got = 0, lastSent = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length;
        if (Date.now() - lastSent > 500) {
          lastSent = Date.now();
          const pct = Math.min(99, Math.round((got / total) * 100));
          // 測る用のモデルのダウンロードは、いまのモデルの状態（準備完了）を上書きしない
          if (refState === "loading" && session) { refNote = "ずれを測るモデルをダウンロード中… " + pct + "%"; setStatus({ state: "ready" }); }
          else setStatus({ state: "downloading", pct });
        }
      }
      const buf = new Uint8Array(got);
      let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
      try { await cache.put(url, new Response(buf, { headers: { "content-type": "application/octet-stream" } })); } catch {}
      return buf;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("model download failed");
}

const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + "が " + ms / 1000 + "秒たっても終わらない")), ms))]);

async function loadModel() {
  if (session) return session;
  if (loading) return loading;
  loading = (async () => {
    kindNote = "";
    if (wantKind === "large" && !(wantGpu && self.navigator && navigator.gpu)) kindNote = "大きいモデルは GPU でしか動かせないので、ふつうのモデルを使っています";
    if (wantGpu && self.navigator && navigator.gpu) {
      try { await loadGpu(); return session; }
      catch (e) {
        gpuNote = "GPU を使えなかったので CPU に戻した：" + String(e && e.message || e);
        try { session && session.release && session.release(); } catch {}
        session = null; ort = null; backend = "wasm"; gpuMs = null;
        if (wantKind === "large") kindNote = "大きいモデルは GPU でしか動かせないので、ふつうのモデルを使っています";
      }
    } else if (wantGpu) gpuNote = "この環境では WebGPU を使えない";
    await loadWasm();
    return session;
  })();
  try { return await loading; } catch (e) { loading = null; setStatus({ state: "error", error: String(e && e.message || e) }); throw e; }
}

// GPU（WebGPU）で動かす。fp16 モデル。動かして確かめ、おかしい・遅いときは例外を投げて CPU に戻す
async function loadGpu() {
  backend = "webgpu";
  setStatus({ state: "downloading", pct: 0 });
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error("GPU が見つからない");
  const big = wantKind === "large";
  const bytes = big ? await fetchModel(LARGE_GPU_URLS, "model/large_fp16.onnx", LARGE_BYTES) : await fetchModel(GPU_MODEL_URLS, "model/model_fp16.onnx", 189e6);
  modelKind = big ? "large" : "base";
  setStatus({ state: "loading" });
  const o = await import("./ort/ort.webgpu.min.mjs");
  o.env.wasm.wasmPaths = chrome.runtime.getURL("ort/");
  o.env.wasm.numThreads = 1;
  o.env.wasm.proxy = false; // WebGPU は別スレッドでは動かせない
  ort = o;
  session = await withTimeout(o.InferenceSession.create(bytes, { executionProviders: ["webgpu"], graphOptimizationLevel: "all" }), 90000, "モデルの読み込み");
  // 動作確認：音声に近い 3秒の乱数で動かす（1回目は準備で遅いので捨てる）。結果が正しい数か・1回の時間を測る
  const noise = () => new Float32Array(SR * 3).map(() => (Math.random() - 0.5) * 0.2);
  await withTimeout(runModel(noise()), 90000, "GPU の準備");
  let best = Infinity;
  for (let i = 0; i < 2; i++) {
    const r = await runModel(noise());
    if (!Number.isFinite(r.logp[0]) || !Number.isFinite(r.logp[r.logp.length - 1])) throw new Error("GPU の結果が数になっていない");
    best = Math.min(best, lastRunMs);
  }
  gpuMs = Math.round(best);
  if (best > (modelKind === "large" ? 600 : 350)) throw new Error("GPU が遅すぎる（3秒の音声で " + gpuMs + "ms）");
  setStatus({ state: "ready" });
}

// CPU（WebAssembly）で動かす。量子化モデル（今までの方式）
async function loadWasm() {
  backend = "wasm"; modelKind = "base";
  setStatus({ state: "downloading", pct: 0 });
  const bytes = await fetchModel();
  setStatus({ state: "loading" });
  ort = await import("./ort/ort.wasm.min.mjs");
  ort.env.wasm.wasmPaths = chrome.runtime.getURL("ort/");
  ort.env.wasm.numThreads = self.crossOriginIsolated ? 2 : 1; // 1スレッドは計算が約2倍かかって遅れが増えた（v3.2.8 で測定）ので、2スレッドのまま
  ort.env.wasm.proxy = true; // 計算は別スレッドで（音の処理を止めない）
  session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  // 1回目の計算は準備に時間がかかるので、無音で一度動かしておく（最初のセリフが遅れないように）
  try { await runModel(new Float32Array(SR).map(() => (Math.random() - 0.5) * 1e-3)); } catch {}
  setStatus({ state: "ready", threads: ort.env.wasm.numThreads });
}

async function runModel(samples, sess = session) {
  // wav2vec2 の前処理：平均0・分散1にそろえる
  let mean = 0; for (const x of samples) mean += x; mean /= samples.length;
  let v = 0; for (const x of samples) v += (x - mean) * (x - mean); v = Math.sqrt(v / samples.length + 1e-7);
  const inp = new Float32Array(samples.length);
  for (let i = 0; i < inp.length; i++) inp[i] = (samples[i] - mean) / v;
  const t0 = performance.now();
  const out = await sess.run({ input_values: new ort.Tensor("float32", inp, [1, inp.length]) });
  const lg = out.logits;
  if (lg.type !== "float32") throw new Error("結果の型が " + lg.type + "（float32 ではない）");
  const [, T, V] = lg.dims;
  if (sess === session) lastRunMs = performance.now() - t0; else refMs = performance.now() - t0;
  return { logp: logSoftmax(lg.data, T, V), T, V };
}

// ---------------- v3.8.0: 声かどうかを見分ける AI（Silero VAD） ----------------
// silero/silero_vad.onnx（Silero VAD v6.2.1 の 16kHz 版・MIT ライセンス・約1.3MB）で、
// 32ミリ秒（512サンプル）ごとに「人の声らしさ」（0〜1）を出してタブへ送る。いまは記録するだけ（白くするタイミングにはまだ使わない）。
// v3.8.3: 別のスレッド（vad-worker.js）で動かす。ここ（offscreen）で動かすと音声認識モデルと取り合いになって固まった。
// 3秒返事がなければ止めて、それきり使わない（音声の処理には影響させない）
const VAD_N = 512;
let vadWorker = null, vadReady = false, vadNote = "", vadDead = false;
let vadQ = [], vadQLen = 0, vadQEnd = 0, vadBusy = false, vadMs = 0, vadSeq = 0, vadWatch = 0, vadPendingEnd = 0;
function vadKill(note) {
  vadNote = note; vadDead = true; vadReady = false; vadBusy = false;
  try { vadWorker && vadWorker.terminate(); } catch {}
  vadWorker = null; clearTimeout(vadWatch);
  try { setStatus(status); } catch {}
}
async function loadVad() {
  if (vadWorker || vadDead) return;
  try {
    const bytes = await (await fetch(chrome.runtime.getURL("silero/silero_vad.onnx"))).arrayBuffer();
    vadWorker = new Worker(chrome.runtime.getURL("vad-worker.js"), { type: "module" });
    vadWorker.onmessage = (e) => {
      const d = e.data;
      if (d.type === "ready") { vadReady = true; vadNote = "ready"; clearTimeout(vadWatch); try { setStatus(status); } catch {} return; }
      if (d.type === "error") { vadKill("使えない：" + d.error); return; }
      if (d.type === "ps") {
        clearTimeout(vadWatch); vadBusy = false; vadMs = d.ms;
        if (d.ps.length) chrome.runtime.sendMessage({ type: "vadp", tabId, t: vadPendingEnd, step: (VAD_N / SR) * 1000, ps: d.ps, ms: Math.round(vadMs * 10) / 10 }).catch(() => {});
        vadPump();
      }
    };
    vadWorker.onerror = (e) => vadKill("止まった：" + (e && e.message || "worker error"));
    vadWatch = setTimeout(() => vadKill("読み込みが返事をしない"), 10000);
    vadWorker.postMessage({ type: "init", bytes, ortUrl: chrome.runtime.getURL("ort/ort.wasm.min.mjs"), base: chrome.runtime.getURL("ort/") }, [bytes]);
  } catch (e) { vadKill("使えない：" + String(e && e.message || e)); }
}
function vadFeed(pcm, endEpoch) {
  try {
    if (vadDead) return;
    if (!vadWorker) { if (session) loadVad(); return; }
    if (!vadReady) return;
    vadQ.push(pcm); vadQLen += pcm.length; vadQEnd = endEpoch;
    while (vadQ.length > 1 && vadQLen - vadQ[0].length > SR) { vadQLen -= vadQ[0].length; vadQ.shift(); } // 1秒より古い音は捨てる
    vadPump();
  } catch (e) { vadKill("止まった：" + String(e && e.message || e)); }
}
function vadPump() {
  if (vadBusy || !vadReady || vadQLen < VAD_N) return;
  const chunks = [];
  while (vadQLen >= VAD_N && chunks.length < 8) {
    const chunk = new Float32Array(VAD_N);
    let k = 0;
    while (k < VAD_N) {
      const a = vadQ[0], take = Math.min(VAD_N - k, a.length);
      chunk.set(a.subarray(0, take), k); k += take;
      if (take === a.length) vadQ.shift(); else vadQ[0] = a.subarray(take);
      vadQLen -= take;
    }
    chunks.push(chunk);
  }
  vadPendingEnd = vadQEnd - (vadQLen / SR) * 1000; // 最後のまとまりの終わりが聞こえる時刻
  vadBusy = true;
  vadWatch = setTimeout(() => vadKill("計算が返事をしない"), 3000);
  vadWorker.postMessage({ type: "run", id: ++vadSeq, chunks }, chunks.map((c) => c.buffer));
}

// ---------------- v3.21.0: 声かどうかを見分ける AI その2（TEN VAD） ----------------
// 10ミリ秒ごとの声らしさをタブへ送る（type "tvadp"）。いまは記録だけ（判定器の学習に使う）。元の音（中央を取り出した音）を使う
let tenWorker = null, tenReady = false, tenDead = false, tenNote = "", tenBusy = false, tenQ = [], tenWatch = 0, tenLoading = false;
function tenKill(note) {
  tenNote = note; tenDead = true; tenReady = false; tenBusy = false; tenQ = [];
  try { tenWorker && tenWorker.terminate(); } catch {}
  tenWorker = null; clearTimeout(tenWatch);
  try { setStatus(status); } catch {}
}
function loadTen() {
  if (tenWorker || tenLoading || tenDead) return;
  tenLoading = true;
  try {
    tenWorker = new Worker(chrome.runtime.getURL("ten-worker.js"), { type: "module" });
    tenWorker.onmessage = (e) => {
      const d = e.data;
      if (d.type === "ready") { tenReady = true; tenNote = "ready"; clearTimeout(tenWatch); try { setStatus(status); } catch {} tenPump(); return; }
      if (d.type === "error") { tenKill("使えない：" + d.error); return; }
      if (d.type === "ps") {
        clearTimeout(tenWatch); tenBusy = false;
        if (d.ps.length) chrome.runtime.sendMessage({ type: "tvadp", tabId, t: d.t, step: 10, ps: d.ps, ms: Math.round(d.ms * 100) / 100 }).catch(() => {});
        tenPump();
      }
    };
    tenWorker.onerror = (e) => tenKill("止まった：" + (e && e.message || "worker error"));
    tenWatch = setTimeout(() => tenKill("読み込みが返事をしない"), 10000);
    tenWorker.postMessage({ type: "init", jsUrl: chrome.runtime.getURL("ten/ten_vad.js") });
  } catch (e) { tenKill("使えない：" + String(e && e.message || e)); }
  tenLoading = false;
}
function tenFeed(pcm, endEpoch) {
  try {
    if (tenDead) return;
    if (!tenWorker) { loadTen(); return; }
    if (!tenReady) return;
    tenQ.push({ pcm: pcm.slice(), endEpoch });
    if (tenQ.length > 50) tenQ.shift(); // 1秒より古い音は捨てる（追いつかないとき。20ミリ秒ずつなら 50個）
    tenPump();
  } catch (e) { tenKill("止まった：" + String(e && e.message || e)); }
}
function tenPump() {
  if (tenBusy || !tenReady || !tenQ.length) return;
  const j = tenQ.shift();
  tenBusy = true;
  tenWatch = setTimeout(() => tenKill("計算が返事をしない"), 3000);
  tenWorker.postMessage({ type: "run", pcm: j.pcm, endEpoch: j.endEpoch }, [j.pcm.buffer]);
}

// ---------------- v3.20.0: 声の抜き出し（DeepFilterNet3） ----------------
// 別のスレッド（df-worker.js）で、16kHz の音声から声だけを抜き出して ring2 に入れる。
// 遅れが続く（2秒以上返事がない・1秒以上たまる）ときは止めて、元の音に戻す
const DN_ATTEN = 30; // 雑音を何 dB まで小さくするか（100 だと消しすぎて声が削れやすい。音声認識向けに控えめ）
let wantDn = false, dnWorker = null, dnReady = false, dnDead = false, dnNote = "", dnMs = null, dnDelayMs = 31, dnLag = null;
let dnBusy = 0, dnQ = [], dnSeq = 0, dnWatch = 0, dnRuns = 0, dnMeasure = 0;
function dnKill(note) {
  dnNote = note; dnDead = true; dnReady = false; dnQ = []; dnBusy = 0;
  try { dnWorker && dnWorker.terminate(); } catch {}
  dnWorker = null; clearTimeout(dnWatch);
  try { setStatus(status); } catch {}
}
function applyDn(v) {
  const want = v === true;
  if (want === wantDn) return;
  wantDn = want;
  if (!want) { try { dnWorker && dnWorker.terminate(); } catch {} dnWorker = null; dnReady = false; dnDead = false; dnNote = ""; dnQ = []; dnBusy = 0; dnRuns = 0; dnMs = null; clearTimeout(dnWatch); ring2EndEpoch = 0; }
}
let dnLoading = false;
async function loadDn() {
  if (dnWorker || dnLoading || dnDead || !wantDn) return;
  dnLoading = true;
  try {
    dnNote = "準備中";
    const bytes = await (await fetch(chrome.runtime.getURL("df/df_bg.wasm"))).arrayBuffer();
    if (!wantDn) return; // 読み込み中に切られた
    dnWorker = new Worker(chrome.runtime.getURL("df-worker.js"));
    dnWorker.onmessage = (e) => {
      const d = e.data;
      if (d.type === "ready") { dnReady = true; dnNote = "ready"; dnDelayMs = d.delayMs; clearTimeout(dnWatch); try { setStatus(status); } catch {} return; }
      if (d.type === "error") { dnKill("使えない：" + d.error); return; }
      if (d.type === "pcm") {
        clearTimeout(dnWatch); dnBusy = 0;
        dnMs = dnMs == null ? d.ms : dnMs * 0.9 + d.ms * 0.1;
        // 実際に測った遅れ（3回以上の真ん中）が、決まった値（1440サンプル）から 5ミリ秒以内なら、それで時刻を合わせる。
        // 上げ下げの FIR（23＋23サンプル）は足す。大きく違うときは測り方を疑って、決まった値のまま
        if (d.lag != null) { dnLag = d.lag; if (Math.abs(d.lag - 1440) <= 240) dnDelayMs = (d.lag + 46) / 48; }
        const p = d.pcm;
        for (let i = 0; i < p.length; i++) ring2[(ring2Pos + i) % RING] = p[i];
        ring2Pos += p.length;
        ring2EndEpoch = d.endEpoch - dnDelayMs;
        dnRuns++;
        if (dnRuns > 30 && dnMs > 90) { dnKill(`遅すぎるので止めました（0.1秒の音に ${Math.round(dnMs)}ミリ秒）`); return; }
        dnPump();
        kick();
      }
    };
    dnWorker.onerror = (e) => dnKill("止まった：" + (e && e.message || "worker error"));
    dnWatch = setTimeout(() => dnKill("読み込みが返事をしない"), 15000);
    dnWorker.postMessage({ type: "init", bytes, atten: DN_ATTEN }, [bytes]);
  } catch (e) { dnKill("使えない：" + String(e && e.message || e)); }
  finally { dnLoading = false; }
}
function dnFeed(pcm, endEpoch) {
  try {
    if (!wantDn || dnDead) return;
    if (!dnWorker) { loadDn(); return; }
    if (!dnReady) return;
    dnQ.push({ pcm: pcm.slice(), endEpoch });
    if (dnQ.length > 10) { dnKill("計算が追いつかないので止めました"); return; }
    dnPump();
  } catch (e) { dnKill("止まった：" + String(e && e.message || e)); }
}
function dnPump() {
  if (dnBusy || !dnReady || !dnQ.length) return;
  const j = dnQ.shift();
  dnBusy = 1;
  // 遅れを測るのは最初のうちだけ（30 回まで。声がなくて測れなかったら、測れるまで）
  const measure = dnLag == null || dnMeasure < 30; dnMeasure++;
  dnWatch = setTimeout(() => dnKill("計算が返事をしない"), 2000);
  dnWorker.postMessage({ type: "run", id: ++dnSeq, pcm: j.pcm, endEpoch: j.endEpoch, measure }, [j.pcm.buffer]);
}

// ---------------- 字幕ごとのアラインメント ----------------
// cue: { id, tabId, words, tokens, wordFirstTok, startEpoch, commit: {tok, epoch} }
let cue = null, busy = false, lastRunMs = 0;
const MAX_WIN = 3000; // 一度にモデルに入れる長さ（ミリ秒）
const FRAME_MS = 20;  // wav2vec2 の1フレーム

function kick() {
  if (busy || !cue || !session || cue.hold || cue.finished) return;
  const now = Math.min(Date.now(), liveEnd());
  // 発熱を抑えるため、モデルを動かすのは 0.25秒に1回まで（v3.2.1: 0.35秒 → 0.25秒。結果が届くまでの遅れを減らす）
  // v3.4.0: GPU のときは計算が約40msなので、間隔を 0.12秒に縮める（結果の遅れを減らす）。CPU のときは今までどおり 0.25秒
  // v3.13.0: 大きいモデルは1回が約3倍かかるので、間隔を少し広げる（計算が終わらないうちに次を頼まないように）
  // v3.13.2: v3.13.1 で 0.07秒にしたが良くならなかったので 0.12秒に戻した
  const GAP = backend === "webgpu" ? (modelKind === "large" ? Math.max(120, Math.min(250, Math.round(lastRunMs * 1.3))) : 120) : 250;
  if (now - (cue.lastEnd || 0) < GAP) { if (!cue.timer) cue.timer = setTimeout(() => { cue && (cue.timer = 0); kick(); }, GAP + 10 - (now - (cue.lastEnd || 0))); return; }
  // v3.2.6: 声がしないあいだはモデルを休ませる（字幕が残っているだけの時間・セリフの間（ま）・止めている間）。
  // 声が止まってからも 0.4秒ぶんは今までどおり動かす（話し終わりの単語をモデルが確かめるのに使う）
  if (cue.lastEnd) {
    const rest = () => { if (!cue.timer) cue.timer = setTimeout(() => { cue && (cue.timer = 0); kick(); }, 110); };
    if (Date.now() - (cue.vcAt || 0) < 100) { rest(); return; } // 声の確認は 0.1秒に1回まで（音声が届くたびに呼ばれるため）
    cue.vcAt = Date.now();
    if (!voicedSince(cue.lastEnd - 400, now)) { rest(); return; }
  }
  busy = true;
  step(now).catch((e) => setStatus({ state: "error", error: String(e && e.message || e) })).finally(() => { busy = false; });
}

async function step(now) {
  const c = cue;
  if (!c || !c.tokens.length) return;
  // 時間が長い字幕は、確定した位置（1秒以上前まで）から続ける
  let from = c.startEpoch - 400, startTok = 0;
  if (now - from > MAX_WIN && c.commitHist.length) {
    const h = c.commitHist.find((x) => x.epoch >= now - MAX_WIN) || c.commitHist[c.commitHist.length - 1];
    if (h.epoch > from) { from = h.epoch; startTok = h.tok; }
  }
  if (now - from < 200) return;
  const a = liveAudio(from, now);
  if (!a || a.data.length < SR * 0.2) return;
  const { logp, T, V } = await runModel(a.data);
  if (cue !== c) return; // 字幕が変わった
  const r = alignPrefix(logp, T, V, c.tokens, 0, startTok);
  // 聞き取った文字からも位置を求め、先に進んでいるほうを使う（ただし字幕の文字数を超えない）
  const g = greedyReach(logp, T, V, c.tokens, 0, startTok);
  const vitReached = r.reached;
  if (g.reached > r.reached) r.reached = g.reached;
  c.lastEnd = now;
  if (r.reached >= c.tokens.length) c.finished = true; // 全部聞き取れたら、この字幕ではもう動かさない
  // 単語ごとに、話され始めた時刻
  const frameEpoch = (f) => a.startEpoch + f * FRAME_MS + FRAME_MS / 2;
  const tokEpoch = new Map();
  for (let i = 0; i < r.first.length; i++) if (r.first[i] >= 0) tokEpoch.set(startTok + i, frameEpoch(r.first[i]));
  // 聞き取った文字の時刻で補う（モデルの照らし合わせが届かなかった先の部分）
  for (const [tk, f] of g.times) if (!tokEpoch.has(tk) || tk >= vitReached) tokEpoch.set(tk, frameEpoch(f));
  // 単語の話し始め：その単語の最初の文字の時刻（最初の文字が聞き取れていなければ、後ろの文字から逆算）
  const wordTimes = c.wordFirstTok.map((tk, wi) => {
    if (tk < 0) return null;
    let endTk = c.tokens.length;
    for (let w2 = wi + 1; w2 < c.wordFirstTok.length; w2++) if (c.wordFirstTok[w2] >= 0) { endTk = c.wordFirstTok[w2] - 1; break; }
    for (let x = tk; x < endTk; x++) if (tokEpoch.has(x)) return tokEpoch.get(x) - (x - tk) * 60;
    return null;
  });
  let reachedWords = 0;
  c.wordFirstTok.forEach((tk, i) => { if (tk >= 0 && tk < r.reached) reachedWords = i + 1; });
  // 1秒より前の部分は確定とみなし、次はそこから続ける（長い字幕用）
  const commitEpoch = now - 1000;
  let commitTok = startTok;
  for (const [tk, ep] of tokEpoch) if (ep <= commitEpoch && tk + 1 > commitTok && tk < r.reached) commitTok = tk;
  c.commitHist.push({ epoch: commitEpoch, tok: commitTok });
  // v3.15.0: 判定器（次の単語を言い始めたか）の学習用の記録。前回より新しい音の部分の各フレーム（0.02秒）について、
  // 空白・単語の区切り・各単語の最初の文字の確率（0〜100）。いま聞いている音で、その時点で分かる値だけ（後から聞き直した値ではない）
  let post = null, wc = null;
  try {
    const f0 = Math.max(0, Math.ceil(((c.postEnd || 0) - a.startEpoch - FRAME_MS / 2) / FRAME_MS));
    if (f0 < T) {
      const firsts = c.wordFirstTok.map((tk) => (tk >= 0 ? c.tokens[tk] : -1));
      const sep = VOCAB["|"], rows = [];
      for (let f = f0; f < T; f++) {
        const row = [Math.round(Math.exp(logp[f * V]) * 100), Math.round(Math.exp(logp[f * V + sep]) * 100)];
        for (const id of firsts) row.push(id >= 0 ? Math.round(Math.exp(logp[f * V + id]) * 100) : -1);
        rows.push(row);
      }
      post = { t0: frameEpoch(f0), p: rows };
      c.postEnd = frameEpoch(T - 1) + FRAME_MS / 2;
    }
    // 単語ごとの確かさ：その単語の文字が当てられた位置での、文字の確率の平均（log）。モデルが確かめていない単語は null
    wc = c.wordFirstTok.map((tk, wi) => {
      if (tk < startTok || tk >= r.reached) return null;
      let end = c.tokens.length;
      for (let w2 = wi + 1; w2 < c.wordFirstTok.length; w2++) if (c.wordFirstTok[w2] >= 0) { end = c.wordFirstTok[w2] - 1; break; }
      let sum = 0, n = 0;
      for (let x = tk; x < Math.min(end, r.reached); x++) { const fi = r.first[x - startTok]; if (fi >= 0) { sum += logp[fi * V + c.tokens[x]]; n++; } }
      return n ? +(sum / n).toFixed(2) : null;
    });
  } catch {}
  chrome.runtime.sendMessage({ type: "align", tabId: c.tabId, cueId: c.id, reachedWords, reachedTok: r.reached, totalTok: c.tokens.length, wordTimes, audioEnd: now, ms: Math.round(lastRunMs), post, wc }).catch(() => {});
}

// GPU を使うかどうか。前と変わったら、読み込み済みのモデルを捨てて、次に読み込み直す
function applyGpuFlag(v, kind, ev) {
  wantEval = ev !== false;
  const want = v !== false, k = kind === "large" ? "large" : "base";
  if (want === wantGpu && k === wantKind) return;
  wantGpu = want; wantKind = k;
  dropRef();
  try { session && session.release && session.release(); } catch {}
  session = null; ort = null; loading = null; backend = "wasm"; gpuNote = ""; gpuMs = null; modelKind = "base";
}

function setCue(m, senderTab) {
  const { tokens, wordFirstTok } = wordsToTokens(m.words, VOCAB);
  const commitHist = [];
  cue = {
    id: m.cueId, tabId: senderTab, tokens, wordFirstTok, startEpoch: m.startEpoch, lastEnd: 0, commitHist
  };
  loadModel().then(kick, () => {});
}

// ---------------- v3.13.0: ずれを自動で測る（Z キーの代わり） ----------------
// 字幕が消えたあと、その字幕の音声全部（出る0.4秒前〜消えて0.5秒後）を、大きいモデル（HuBERT Large）で
// 落ち着いて照らし合わせ直し、各単語の「話し始め」を求める（＝答え）。話している最中の判断と違い、後ろの音まで使えるので正確。
// 答えはタブに送り、タブが「白くした時刻」と比べてずれを記録する。どちらのモデルで白くしていても、答えは同じ大きいモデルで作る（比べられるように）
// 話している最中の計算をじゃましないよう、モデルが空いているとき（字幕の合間・その字幕を全部聞き取ったあと）だけ動かす
let wantEval = true, refSession = null, refLoading = null, refState = "off", refNote = "", refMs = 0;
const refJobs = [];
let refDropped = 0, refDone = 0, refTimer = 0;
function dropRef() {
  try { if (refSession && refSession !== session) refSession.release && refSession.release(); } catch {}
  refSession = null; refLoading = null; refState = "off"; refJobs.length = 0;
}
async function ensureRef() {
  if (!wantEval) { refState = "off"; return null; }
  if (backend !== "webgpu" || !session) { refState = "off"; refNote = "GPU で動いているときだけ測ります"; return null; }
  if (modelKind === "large") { if (refState !== "ready") { refSession = session; refState = "ready"; try { setStatus({ state: "ready" }); } catch {} } return refSession; }
  if (refSession) return refSession;
  if (refLoading) return null;
  refState = "loading"; refNote = "";
  try { setStatus({ state: "ready" }); } catch {}
  refLoading = (async () => {
    try {
      const bytes = await fetchModel(LARGE_GPU_URLS, "model/large_fp16.onnx", LARGE_BYTES);
      if (backend !== "webgpu" || !ort) throw new Error("GPU が使えなくなった");
      refSession = await withTimeout(ort.InferenceSession.create(bytes, { executionProviders: ["webgpu"], graphOptimizationLevel: "all" }), 120000, "測る用のモデルの読み込み");
      refState = "ready";
    } catch (e) { refState = "error"; refNote = String(e && e.message || e); refSession = null; }
    refLoading = null;
    // 測る用のモデルのダウンロード中の表示（downloading）を、いまのモデルの状態に戻す
    try { setStatus(session ? { state: "ready" } : status); } catch {}
  })();
  return null;
}
function queueRef(c, m) {
  if (!wantEval || !c || !c.tokens || c.tokens.length < 2 || c.hold) return;
  if (m.ok === false) return; // 途中で止めた・飛ばした字幕は測らない
  refJobs.push({ tabId: c.tabId, cueId: c.id, tokens: c.tokens, wordFirstTok: c.wordFirstTok, startEpoch: c.startEpoch, endEpoch: Date.now(), at: Date.now() });
  while (refJobs.length > 6) { refJobs.shift(); refDropped++; }
  ensureRef();
  refPump();
}
function refPump() {
  clearTimeout(refTimer); refTimer = 0;
  if (!refJobs.length) return;
  const later = () => { if (!refTimer) refTimer = setTimeout(refPump, 150); };
  // 古すぎる（音声が残っていない）ものは捨てる
  while (refJobs.length && Date.now() - refJobs[0].at > 20000) { refJobs.shift(); refDropped++; }
  if (!refJobs.length) return;
  if (!refSession) { ensureRef(); if (refState === "loading") { later(); return; } if (refState !== "ready") { refJobs.length = 0; return; } }
  const j = refJobs[0];
  if (ringEndEpoch < j.endEpoch + 500) { later(); return; }           // 消えたあとの音がまだ届いていない
  if (busy || (cue && !cue.finished && !cue.hold)) { later(); return; } // いまの字幕の計算を優先
  refJobs.shift();
  busy = true;
  runRef(j).catch((e) => { refNote = String(e && e.message || e); }).finally(() => { busy = false; kick(); if (refJobs.length) later(); });
}
async function runRef(j) {
  const a = audioBetween(j.startEpoch - 400, j.endEpoch + 500);
  if (!a || a.data.length < SR * 0.4 || a.data.length > SR * 15) return;
  const { logp, T, V } = await runModel(a.data, refSession);
  const r = alignPrefix(logp, T, V, j.tokens, 0, 0);
  const frameEpoch = (f) => a.startEpoch + f * FRAME_MS + FRAME_MS / 2;
  const wordRel = j.wordFirstTok.map((tk) => (tk >= 0 && tk < r.first.length && r.first[tk] >= 0 ? +((frameEpoch(r.first[tk]) - j.startEpoch) / 1000).toFixed(3) : null));
  // 照らし合わせの確かさ：字幕の文字の平均の log 確率（低いと、字幕と実際のセリフが違う・音が聞き取れない）
  let sum = 0, n = 0;
  for (let i = 0; i < r.first.length; i++) if (r.first[i] >= 0) { sum += logp[r.first[i] * V + j.tokens[i]]; n++; }
  refDone++;
  chrome.runtime.sendMessage({ type: "alignRef", tabId: j.tabId, cueId: j.cueId, wordRel, complete: r.reached >= j.tokens.length, conf: n ? +(sum / n).toFixed(2) : null, ms: Math.round(refMs), dropped: refDropped }).catch(() => {});
}
setInterval(() => { if (refJobs.length && !refTimer) refPump(); }, 1000);

chrome.runtime.onMessage.addListener((m, sender, send) => {
  if (!m) return;
  if (m.target === "offscreen") {
    if (m.type === "start" || m.type === "startExternal") { applyGpuFlag(m.useGpu, m.alignModel, m.evalOn); applyDn(m.denoise); }
    if (m.type === "start") { start(m.streamId, m.tabId).then(() => { if (m.useModel) loadModel().catch(() => {}); send({ ok: true }); }, (e) => { stop(); send({ error: String(e && e.message || e) }); }); return true; }
    if (m.type === "stop") { stop(); send({ ok: true }); }
    if (m.type === "startExternal") { stop(); external = true; tabId = m.tabId; if (m.useModel) loadModel().catch(() => {}); send({ ok: true }); }
    if (m.type === "status") { send(status); }
    if (m.type === "active") { send({ active: !!(ctx || external), tabId, flowing: Date.now() - ringEndEpoch < 2000 }); }
    return;
  }
  // タブ（content.js）から：新しい字幕が出た／消えた
  // 画面の中のボタンから始めたとき：タブが送ってくる 16kHz の音声を受け取る
  if (m.type === "pcmIn" && external && sender.tab && sender.tab.id === tabId) {
    const bin = atob(m.pcm), n = bin.length >> 1;
    for (let i = 0; i < n; i++) {
      let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
      if (v >= 32768) v -= 65536;
      ring[(ringPos + i) % RING] = v / 32768;
    }
    ringPos += n; ringEndEpoch = m.t;
    kick();
    return;
  }
  if (m.type === "alignCue" && sender.tab && sender.tab.id === tabId && (ctx || external)) {
    if (m.useModel === false) { cue = null; return; }
    setCue(m, sender.tab.id);
  }
  if (m.type === "alignEnd" && cue && cue.id === m.cueId) { queueRef(cue, m); cue = null; }
  if (m.type === "alignHold" && cue && cue.id === m.cueId) { cue.hold = m.hold; if (!m.hold) kick(); }
});

// テスト用（拡張機能のページとして直接開いたとき）
self.__subdictTest = { dbg: () => ({ ringPos, ringEndEpoch, now: Date.now(), busy, cue: cue && { lastEnd: cue.lastEnd, hold: cue.hold, finished: cue.finished, timer: cue.timer, start: cue.startEpoch, ntok: cue.tokens.length } }), setupGraph, loadModel, runModel, alignPrefix, wordsToTokens, VOCAB, audioBetween, setCue: (m) => { tabId = -1; setCue(m, -1); }, get status() { return status; }, get lastRunMs() { return lastRunMs; }, useCtx: (c) => { ctx = c; } };
