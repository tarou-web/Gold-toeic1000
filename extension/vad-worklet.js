// 10ミリ秒ごとの音の大きさ（声の帯域）を測って送る
class Vad extends AudioWorkletProcessor {
  constructor() {
    super();
    this.n = 0; this.sum = 0; this.frames = [];
    this.size = Math.round(sampleRate / 100);
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.sum += ch[i] * ch[i];
        if (++this.n >= this.size) {
          this.frames.push(Math.round(10 * Math.log10(this.sum / this.n + 1e-12) * 10) / 10);
          this.n = 0; this.sum = 0;
          if (this.frames.length >= 8) { // 80ミリ秒ごとにまとめて送る（やりとりの回数を減らす）
            // 最後のフレームの終わりの時刻（AudioContext の時計）も付ける
            this.port.postMessage({ frames: this.frames, endTime: currentTime + (i + 1) / sampleRate });
            this.frames = [];
          }
        }
      }
    }
    return true;
  }
}
registerProcessor("subdict-vad", Vad);

// モデル用：16kHz に間引いた音声を約50ミリ秒ごとに送る
class Pcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.acc = 0; this.n = 0; this.pos = 0;
    this.buf = new Float32Array(1600); this.len = 0; // 0.1秒ごとに送る
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.acc += ch[i]; this.n++; this.pos += 1;
        if (this.pos >= this.ratio) {
          this.pos -= this.ratio;
          this.buf[this.len++] = this.acc / this.n;
          this.acc = 0; this.n = 0;
          if (this.len === this.buf.length) {
            this.port.postMessage({ pcm: this.buf.slice(), endTime: currentTime + (i + 1) / sampleRate });
            this.len = 0;
          }
        }
      }
    }
    return true;
  }
}
registerProcessor("subdict-pcm", Pcm);

// ---- v3.2: 左右の音の「共通部分（中央）」だけを取り出して、セリフを目立たせる ----
// 映画のセリフはふつう中央（左右に同じ大きさ・同じタイミング）に入っていて、
// 音楽・効果音・残響は左右で違う音になっていることが多い。
// 16kHz に間引いたあと、32ミリ秒ごとの周波数ごとに「左右がどれだけ同じか」を調べ、
// 同じところだけを残す。結果を
//   1) モデル用の 16kHz の音声（subdict-pcm と同じ形）
//   2) 10ミリ秒ごとの声の帯域の大きさ（subdict-vad と同じ形）
// として送る。モノラルの音声（左右が同じ）のときは、そのまま通るだけ。
class Center extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.aL = 0; this.aR = 0; this.an = 0; this.pos = 0;
    const N = 512, H = 256;
    this.N = N; this.H = H;
    this.inL = new Float32Array(N); this.inR = new Float32Array(N); this.fill = 0; // 新しく入った数（H たまったら1回計算）
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); // √ハン窓（50%重ねで元に戻る）
    this.ola = new Float32Array(N);
    this.mask = new Float32Array(N / 2 + 1).fill(1);
    this.re1 = new Float32Array(N); this.im1 = new Float32Array(N);
    this.re2 = new Float32Array(N); this.im2 = new Float32Array(N);
    // FFT の準備
    this.rev = new Uint16Array(N);
    for (let i = 0, j = 0; i < N; i++) { this.rev[i] = j; let b = N >> 1; while (j & b) { j ^= b; b >>= 1; } j |= b; }
    this.cs = new Float32Array(N / 2); this.sn = new Float32Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cs[i] = Math.cos((2 * Math.PI * i) / N); this.sn[i] = -Math.sin((2 * Math.PI * i) / N); }
    // 送る用
    this.pcm = new Float32Array(1600); this.plen = 0; // 0.1秒ごと
    // 声の帯域（250〜3500Hz）の大きさ：16kHz のフィルタ
    this.hp = Center.biquad("hp", 250); this.lp = Center.biquad("lp", 3500);
    this.hs = [0, 0, 0, 0]; this.ls = [0, 0, 0, 0];
    this.vsum = 0; this.vn = 0; this.frames = [];
    this.lastInTime = 0;
    // v3.9.1: 音の質の変化（スペクトル・フラックス）。声の帯域（250〜4000Hz）の各周波数の大きさ（dB）が、
    // 前の計算（16ミリ秒前）より大きくなった分の平均。つながった音節で大きさが下がらなくても、音の質が変わると大きくなる。いまは記録だけ
    // 細かい周波数ごとでは、同じ母音を出し続けても倍音の揺れで値が大きく動くので、250〜4000Hz を12の帯域（対数で等間隔）にまとめて比べる
    this.bandEdge = [];
    for (let b = 0; b <= 12; b++) this.bandEdge.push(Math.round((250 * Math.pow(4000 / 250, b / 12)) / (16000 / N)));
    this.prevDb = new Float32Array(12).fill(-120); this.sfMax = -1; this.sfLast = 0; this.sfs = [];
  }
  static biquad(type, f0) {
    const w = (2 * Math.PI * f0) / 16000, c = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2);
    const a0 = 1 + al;
    const b = type === "hp" ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
    return [b[0] / a0, b[1] / a0, b[2] / a0, (-2 * c) / a0, (1 - al) / a0];
  }
  static run(q, s, x) { // s = [x1, x2, y1, y2]
    const y = q[0] * x + q[1] * s[0] + q[2] * s[1] - q[3] * s[2] - q[4] * s[3];
    s[1] = s[0]; s[0] = x; s[3] = s[2]; s[2] = y;
    return y;
  }
  fft(re, im, inv) {
    const N = this.N, rev = this.rev;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) for (let k = 0; k < half; k++) {
        const c = this.cs[k * step], s = inv ? -this.sn[k * step] : this.sn[k * step];
        const a = i + k, b = a + half;
        const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  frame() {
    const N = this.N, H = this.H, w = this.win;
    const r1 = this.re1, i1 = this.im1, r2 = this.re2, i2 = this.im2;
    for (let i = 0; i < N; i++) { r1[i] = this.inL[i] * w[i]; i1[i] = 0; r2[i] = this.inR[i] * w[i]; i2[i] = 0; }
    this.fft(r1, i1, false); this.fft(r2, i2, false);
    for (let k = 0; k <= N / 2; k++) {
      const pl = r1[k] * r1[k] + i1[k] * i1[k], pr = r2[k] * r2[k] + i2[k] * i2[k];
      const cross = r1[k] * r2[k] + i1[k] * i2[k];
      const sim = (2 * cross) / (pl + pr + 1e-12); // 1 = 左右が同じ（中央） / 0 以下 = ちがう
      let m = (sim - 0.35) / 0.55; m = m < 0 ? 0 : m > 1 ? 1 : m;
      m = 0.2 + 0.8 * m; // 消しすぎない（声の一部が左右に広がっていることもある）
      this.mask[k] = 0.5 * this.mask[k] + 0.5 * m; // 時間方向になめらかに（ノイズっぽい音にならないように）
      const g = this.mask[k] * 0.5;
      r1[k] = (r1[k] + r2[k]) * g; i1[k] = (i1[k] + i2[k]) * g;
      if (k > 0 && k < N / 2) { r1[N - k] = r1[k]; i1[N - k] = -i1[k]; }
    }
    i1[0] = 0; i1[N / 2] = 0;
    { // v3.9.1: スペクトル・フラックス（中央の音で）
      let s = 0;
      for (let b = 0; b < 12; b++) {
        let e = 0;
        for (let k = this.bandEdge[b]; k < this.bandEdge[b + 1]; k++) e += r1[k] * r1[k] + i1[k] * i1[k];
        const d = 10 * Math.log10(e / (this.bandEdge[b + 1] - this.bandEdge[b]) + 1e-10);
        const up = d - Math.max(this.prevDb[b], -80);
        if (up > 0 && d > -80) s += up;
        this.prevDb[b] = d;
      }
      const f = s / 12;
      if (f > this.sfMax) this.sfMax = f;
    }
    this.fft(r1, i1, true);
    for (let i = 0; i < N; i++) this.ola[i] += (r1[i] / N) * w[i];
    // 前半 H 個はもう足し終わった → 出力
    for (let i = 0; i < H; i++) this.out(this.ola[i]);
    this.ola.copyWithin(0, H); this.ola.fill(0, N - H);
    this.inL.copyWithin(0, H); this.inR.copyWithin(0, H);
  }
  out(x) {
    // 出力した音は、入力より (N - H) サンプル遅れている
    const t = this.lastInTime - (this.N - this.H) / 16000;
    this.pcm[this.plen++] = x;
    if (this.plen === this.pcm.length) { this.port.postMessage({ pcm: this.pcm.slice(), endTime: t }); this.plen = 0; }
    const y = Center.run(this.lp, this.ls, Center.run(this.hp, this.hs, x));
    this.vsum += y * y;
    if (++this.vn >= 160) {
      this.frames.push(Math.round(10 * Math.log10(this.vsum / this.vn + 1e-12) * 10) / 10);
      this.vsum = 0; this.vn = 0;
      // この10ミリ秒のあいだに計算したフラックスの一番大きい値（計算は16ミリ秒ごとなので、なかったときは前の値）
      if (this.sfMax >= 0) { this.sfLast = Math.round(this.sfMax * 10) / 10; this.sfMax = -1; }
      this.sfs.push(this.sfLast);
      if (this.frames.length >= 8) { this.port.postMessage({ frames: this.frames, sf: this.sfs, endTime: t }); this.frames = []; this.sfs = []; }
    }
  }
  process(inputs) {
    const inp = inputs[0];
    const L = inp && inp[0];
    if (!L) return true;
    const R = inp[1] || L;
    const N = this.N, H = this.H;
    for (let i = 0; i < L.length; i++) {
      this.aL += L[i]; this.aR += R[i]; this.an++; this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        this.lastInTime = currentTime + (i + 1) / sampleRate;
        const k = N - H + this.fill;
        this.inL[k] = this.aL / this.an; this.inR[k] = this.aR / this.an;
        this.aL = 0; this.aR = 0; this.an = 0;
        if (++this.fill === H) { this.fill = 0; this.frame(); }
      }
    }
    return true;
  }
}
registerProcessor("subdict-center", Center);
