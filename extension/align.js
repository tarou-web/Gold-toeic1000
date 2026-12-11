// CTC の「途中までの」強制アラインメント。
// 音声認識モデル（wav2vec2）の出力（各20ミリ秒ごとの文字の確率）と、字幕の文字列を照らし合わせて、
// 「いま字幕のどの文字まで話し終えたか」と「各文字が話された時刻（フレーム番号）」を求める。
//
// logp: Float32Array（T × V、log-softmax 済み）, V: 語彙数, tokens: 文字のID列, blank: 空白ID
// startTok: この区間をどの文字から始めるか（前の区間の続き）
// 戻り値: { reached: 話された文字の数（startTok からの続きで、全体の位置）, first: 各文字が最初に出たフレーム（未到達は -1） }
export function alignPrefix(logp, T, V, tokens, blank, startTok = 0, bonus = 0) {
  const toks = tokens.slice(startTok);
  const L = toks.length;
  const S = 2 * L + 1; // 空白をはさんだ並び: _ c0 _ c1 _ ... c(L-1) _
  const NEG = -1e30;
  const lab = new Int32Array(S);
  for (let s = 0; s < S; s++) lab[s] = s % 2 === 0 ? blank : toks[(s - 1) >> 1];
  let prev = new Float64Array(S).fill(NEG), cur = new Float64Array(S);
  const back = new Uint8Array(T * S); // 0: 同じ状態, 1: 1つ前, 2: 2つ前
  prev[0] = logp[lab[0]];
  if (S > 1) prev[1] = logp[lab[1]];
  for (let t = 1; t < T; t++) {
    const row = t * V;
    for (let s = 0; s < S; s++) {
      let best = prev[s], b = 0;
      if (s >= 1 && prev[s - 1] > best) { best = prev[s - 1]; b = 1; }
      if (s >= 2 && lab[s] !== blank && lab[s] !== lab[s - 2] && prev[s - 2] > best) { best = prev[s - 2]; b = 2; }
      cur[s] = best <= NEG / 2 ? NEG : best + logp[row + lab[s]];
      back[t * S + s] = b;
    }
    const tmp = prev; prev = cur; cur = tmp;
  }
  // 最後のフレームで一番もっともらしい状態 = いまどこまで話したか
  // 注意：まだ話していない文字は「空白」を出し続ければ0点に近いので、そのままだと
  // 早めのところで止まる（=字幕が遅れる）。話した文字1つごとにボーナス bonus を足して選ぶ。
  let end = 0, bestScore = -Infinity;
  for (let s = 0; s < S; s++) {
    const k = s % 2 === 1 ? ((s - 1) >> 1) + 1 : s >> 1; // ここまでに話した文字の数
    const sc = prev[s] + bonus * k;
    if (sc > bestScore) { bestScore = sc; end = s; }
  }
  // たどり直して、各文字が最初に出たフレームを求める
  const first = new Int32Array(L).fill(-1);
  let s = end;
  for (let t = T - 1; t >= 0; t--) {
    if (s % 2 === 1) first[(s - 1) >> 1] = t; // さかのぼるので、最後に書いたものが最初のフレーム
    if (t > 0) s -= back[t * S + s];
  }
  const reachedLocal = end % 2 === 1 ? ((end - 1) >> 1) + 1 : end >> 1;
  return { reached: startTok + reachedLocal, first, startTok };
}

// 字幕の単語を、モデルの文字ID列に変換する（単語の区切りは "|"）
// words: ["I", "don't", ...]（話さない単語は null）
// 戻り値: { tokens, wordFirstTok: 各単語の最初の文字の位置（文字がない単語は -1） }
export function wordsToTokens(words, vocab) {
  const tokens = [], wordFirstTok = [];
  const sep = vocab["|"];
  for (const w of words) {
    if (!w) { wordFirstTok.push(-1); continue; }
    const chars = w.toUpperCase().replace(/[’]/g, "'").split("").filter((c) => vocab[c] !== undefined);
    if (!chars.length) { wordFirstTok.push(-1); continue; }
    if (tokens.length) tokens.push(sep);
    wordFirstTok.push(tokens.length);
    for (const c of chars) tokens.push(vocab[c]);
  }
  return { tokens, wordFirstTok };
}

export function logSoftmax(data, T, V) {
  const out = new Float32Array(T * V);
  for (let t = 0; t < T; t++) {
    let m = -Infinity;
    for (let v = 0; v < V; v++) m = Math.max(m, data[t * V + v]);
    let sum = 0;
    for (let v = 0; v < V; v++) sum += Math.exp(data[t * V + v] - m);
    const lse = m + Math.log(sum);
    for (let v = 0; v < V; v++) out[t * V + v] = data[t * V + v] - lse;
  }
  return out;
}

// モデルが実際に聞き取った文字列（いちばん確率の高い文字の並び）を、字幕の文字列の先頭部分と照らし合わせて、
// 字幕のどこまで話したかを求める（聞き取れなかった文字があっても、後ろの文字が聞こえていれば進む）
export function greedyReach(logp, T, V, tokens, blank, startTok = 0) {
  const hyp = [], hypT = [];
  let last = -1;
  for (let t = 0; t < T; t++) {
    let b = 0, bv = -Infinity;
    for (let v = 0; v < V; v++) if (logp[t * V + v] > bv) { bv = logp[t * V + v]; b = v; }
    if (b !== blank && b !== last) { hyp.push(b); hypT.push(t); }
    last = b;
  }
  const toks = tokens.slice(startTok), L = toks.length, H = hyp.length;
  const times = new Map(); // 字幕の文字の位置 -> フレーム
  if (!H) return { reached: startTok, hyp: 0, times };
  // D[i][j]: 聞き取った最初の i 文字と、字幕の最初の j 文字の食い違いの数
  const D = Array.from({ length: H + 1 }, () => new Float64Array(L + 1));
  for (let j = 0; j <= L; j++) D[0][j] = j;
  for (let i = 1; i <= H; i++) {
    D[i][0] = i;
    for (let j = 1; j <= L; j++) {
      D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (hyp[i - 1] === toks[j - 1] ? 0 : 1));
    }
  }
  let bj = 0;
  for (let j = 1; j <= L; j++) if (D[H][j] <= D[H][bj]) bj = j; // 同点なら先へ
  // 聞き取った文字の半分以上が食い違うときは信用しない
  if (D[H][bj] > Math.max(2, H * 0.5)) return { reached: startTok, hyp: H, bad: true, times };
  // たどり直して、一致した文字の時刻を記録
  let i = H, j = bj;
  while (i > 0 && j > 0) {
    if (hyp[i - 1] === toks[j - 1] && D[i][j] === D[i - 1][j - 1]) { times.set(startTok + j - 1, hypT[i - 1]); i--; j--; }
    else if (D[i][j] === D[i - 1][j - 1] + 1) { i--; j--; }
    else if (D[i][j] === D[i - 1][j] + 1) i--;
    else j--;
  }
  return { reached: startTok + bj, hyp: H, cost: D[H][bj], times };
}

// v3.9.1: モデルの「途中の結果」。いま聞いた音声の終わりで、字幕の文字 targets[i] まで話し終えている（話し始めている）確からしさ（0〜1）。
// alignPrefix は一番もっともらしい1本の道だけを見るが、ここではすべての道の確率を足す（前向きアルゴリズム）ので、
// まだ「確か」とまでは言えない、話し始めたばかりの単語も少しずつ数が上がる
export function reachPosterior(logp, T, V, tokens, blank, startTok, targets) {
  const toks = tokens.slice(startTok);
  const L = toks.length, S = 2 * L + 1, NEG = -1e30;
  const lab = new Int32Array(S);
  for (let s = 0; s < S; s++) lab[s] = s % 2 === 0 ? blank : toks[(s - 1) >> 1];
  const lse = (a, b) => (a <= NEG / 2 ? b : b <= NEG / 2 ? a : a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b)));
  let prev = new Float64Array(S).fill(NEG), cur = new Float64Array(S);
  prev[0] = logp[lab[0]];
  if (S > 1) prev[1] = logp[lab[1]];
  for (let t = 1; t < T; t++) {
    const row = t * V;
    for (let s = 0; s < S; s++) {
      let a = prev[s];
      if (s >= 1) a = lse(a, prev[s - 1]);
      if (s >= 2 && lab[s] !== blank && lab[s] !== lab[s - 2]) a = lse(a, prev[s - 2]);
      cur[s] = a <= NEG / 2 ? NEG : a + logp[row + lab[s]];
    }
    const tmp = prev; prev = cur; cur = tmp;
  }
  // 後ろから足していく：tail[s] = s 以降の状態で終わる確率の合計
  const tail = new Float64Array(S + 1).fill(NEG);
  for (let s = S - 1; s >= 0; s--) tail[s] = lse(tail[s + 1], prev[s]);
  const total = tail[0];
  return targets.map((tk) => {
    const l = tk - startTok;
    if (l < 0) return 1;
    if (l >= L) return 0;
    return Math.exp(tail[2 * l + 1] - total);
  });
}
