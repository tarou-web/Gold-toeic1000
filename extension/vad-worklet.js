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
