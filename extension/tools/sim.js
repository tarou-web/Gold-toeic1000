const make = require('./sim_core.js');
const fs = require('fs');
const files = (process.env.RECS || process.env.REC || 'replay.txt').split(',');
const cues = [];
const seen = new Set(); // 記録を何ファイルも渡したとき、同じ字幕（id と at が同じ）は1つにする
for (const fn of files) { const t = fs.readFileSync(fn, 'utf8'); for (const c of JSON.parse(t.slice(t.indexOf('{'))).cues) { const k = c.id + ':' + c.at; if (seen.has(k)) continue; seen.add(k); cues.push(c); } }
function sbOf(cue) {
  // 文の区切り：その単語の前の単語のあとに . ? ! がある
  const out = new Array(cue.words.length).fill(0); let pos = 0; const T = cue.text || "";
  cue.words.forEach((w, i) => { const j = T.indexOf(w.w, pos); if (j < 0) return; const after = T.slice(j + w.w.length, j + w.w.length + 4); if (/^[^A-Za-z0-9]*[.?!…]/.test(after) && i + 1 < out.length && !/^(Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|[A-Z])$/.test(w.w)) out[i + 1] = 1; pos = j + w.w.length; });
  return out;
}
function simCue(S, cue, opt = {}) {
  const lat = opt.lat ?? 0.02; // 音の大きさが届くまでの遅れ
  const W = cue.words.map((w) => ({ syl: w.syl }));
  sbOf(cue).forEach((b, i) => { if (b) W[i].sb = 1; });
  { const T = cue.text || "", node = { nodeValue: T }; let pos = 0; cue.words.forEach((w, i) => { const j = T.indexOf(w.w, pos); if (j < 0) return; W[i].node = node; W[i].start = j; W[i].end = j + w.w.length; pos = W[i].end; }); }
  const r = cue.replay; if (!r || !r.db) return null;
  const allEnv = r.db.map((db, i) => ({ vt: r.t0 + i * 0.01, db }));
  // v3.22.0: TEN VAD の声らしさ。0.1秒ずつまとめて計算して届くので、届くのは聞こえてから平均 0.08秒後とみなす
  // v3.22.0 からは記録に実際の遅れ（tvLag ミリ秒、最後の10ミリ秒が聞こえる時刻から、届くまで）が入る。
  // ほとんどはマイナス（聞こえる前に届く）。そのときは、聞こえた時点でもう届いている（遅れ 0）。20ミリ秒ずつなので 5ミリ秒足す。
  // tvLag のない v3.21 の記録（0.1秒ずつ）は 0.02秒とみなす
  const TV_LAT = opt.tvLat ?? (process.env.TV_LAT != null ? +process.env.TV_LAT : r.tvLag != null ? Math.max(0, r.tvLag / 1000 + 0.005) : 0.02);
  const allTv = []; for (const [t0, ps] of (r.tv || [])) ps.forEach((p, k) => allTv.push({ vt: t0 + k * 0.01, p: p / 100 }));
  const model = r.model || [];
  const FR = [];
  for (const m of model) if (m.pp) m.pp.forEach((row, k) => { const ft = m.pt + 0.02 * k + 0.01; FR.push({ ft, av: opt.gap != null ? Math.ceil((ft + 0.01) / opt.gap) * opt.gap + 0.04 : m.r, row }); });
  FR.sort((x, y) => x.av - y.av);
  let fi = 0; const post = [];
  S.setVp && S.setVp((r.vp || []).map(([vt, p]) => ({ vt, p })));
  const c = { words: W, from: 0, done: 0, sent: true, al: null, ct: cue.ct ? { start: cue.ct[0], end: cue.ct[1] } : null };
  const shown = new Array(W.length).fill(null), by = new Array(W.length).fill(null);
  const T = cue.sec; let mi = 0, prevReached = -1;
  for (let now = 0; now <= T + 1e-9; now += 1 / 60) {
    S.setNow(now);
    S.setEnv(allEnv.filter((e) => e.vt <= now - lat));
    S.setTv && S.setTv(allTv.filter((e) => e.vt <= now - TV_LAT));
    while (mi < model.length && model[mi].r <= now) {
      const m = model[mi++];
      const reached = m.w ? m.w.filter((x) => x != null).length : 0;
      if (reached > prevReached) { c.alProgAt = now * 1000; prevReached = reached; }
      c.al = { wordTimes: m.w, audioEnd: m.ae, reachedWords: reached, recvAt: now * 1000 };
    }
    while (fi < FR.length && FR[fi].av <= now) post.push(FR[fi++]);
    c.post = post; c.shownT = shown; c.revealAt = shown; c.ref = cue.ref; c.cueRef = cue;
    const info = S.analyze(c.from, now);
    let n = S.planReveal(c, { paused: false, playbackRate: 1 }, now, info);
    while (n > 0 && n < W.length && W[n].syl === 0 && W[n - 1].syl === 0) n++;
    let done = S.paceReveal(c, n);
    if (c.done === 0 && done > 0 && now < 0.06) done = 0;
    for (let i = c.done; i < done; i++) { shown[i] = now; by[i] = c.rule; }
    c.done = done;
  }
  return { shown, by };
}
function evaluate(P = {}, opt = {}) {
  const S = make(P);
  const errs = [], fid = [], missed = [];
  for (const [ci, cue] of cues.entries()) {
    if (opt.part != null && ci % 2 !== opt.part) continue;
    if (opt.filter && !opt.filter(cue)) continue;
    if (!cue.ref || !cue.refOk || (cue.refConf != null && cue.refConf < -2.5)) continue;
    if (cue.all) continue;
    const res = simCue(S, cue, opt); if (!res) continue;
    cue.words.forEach((w, i) => {
      if (w.syl && cue.ref[i] != null && res.shown[i] == null) missed.push(1);
      if (!w.syl || res.shown[i] == null || cue.ref[i] == null) return;
      errs.push({ sb: sbOf(cue)[i], e: res.shown[i] - cue.ref[i], by: res.by[i], first: i === cue.words.findIndex((x) => x.syl), ci, wi: i, shownAt: res.shown[i] }); // ci・wi・shownAt: report.js 用
      if (w.shown != null) fid.push(Math.abs(res.shown[i] - w.shown));
    });
  }
  const a = errs.map((x) => x.e), n = a.length, med = (v) => { const b = [...v].sort((x, y) => x - y); return b[b.length >> 1]; };
  return { missed: missed.length, n, ok: a.filter((x) => Math.abs(x) <= 0.15).length / n, early: a.filter((x) => x < -0.15).length / n, late: a.filter((x) => x > 0.15).length / n, med: med(a), mabs: med(a.map(Math.abs)), fidelity: fid.length ? med(fid) : null, fidOk: fid.filter((x) => x < 0.05).length / fid.length, errs };
}
module.exports = { evaluate, cues };
if (require.main === module) {
  const r = evaluate();
  console.log(JSON.stringify({ ...r, errs: undefined }));
  // recorded (real) for same cues
  const e2 = [];
  for (const cue of cues) { if (!cue.ref || !cue.refOk || (cue.refConf != null && cue.refConf < -2.5) || cue.all) continue; cue.words.forEach((w, i) => { if (w.syl && w.shown != null && cue.ref[i] != null) e2.push(w.shown - cue.ref[i]); }); }
  const n = e2.length; console.log("real:", n, "ok", (e2.filter((x) => Math.abs(x) <= .15).length / n).toFixed(2), "early", (e2.filter((x) => x < -.15).length / n).toFixed(2), "late", (e2.filter((x) => x > .15).length / n).toFixed(2));
}
