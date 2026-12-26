// 作品を1つ抜いて学習した判定器（PFX + 作品 + .json）で、その作品を再生する。PFXS=A28_wo_,A32_wo_ THS=0.6,0.65,0.7 WORKS=LK,F2,WV,EG RECS=… node cross2.js > out.json（まとめ方は README）
// 作品を抜いた判定器で、その作品を再生（PFX=A28_wo_ など）。同じ記録が複数ファイルにあっても1つ
const fs = require('fs');
global.self = global; require('../timing-model.js');
const { evaluate } = require('./sim.js');
const grpT = (t) => (t||"").startsWith("ロキ") ? "LK" : (t||"").startsWith("アベンジャーズ") ? "EG" : (t||"").startsWith("ワンダ") ? "WV" : (t||"").startsWith("スパイダー") ? "SM" : "OT";
const grp = (c) => (c.title || "").startsWith("ファルコン") ? (/^3\.(2[3-9]|[3-9]\d)/.test(c.ver||"") ? "F2" : "FW") : grpT(c.title);
const mk = (M) => (x) => { let s = M.init; for (const t of M.trees) { let n = 0; while (t.l[n] !== -1) n = x[t.f[n]] <= t.t[n] ? t.l[n] : t.r[n]; s += M.lr * t.v[n]; } return 1 / (1 + Math.exp(-s)); };
const res = {};
for (const PFX of process.env.PFXS.split(',')) for (const th of process.env.THS.split(',').map(Number)) {
  const per = {};
  for (const w of process.env.WORKS.split(',')) {
    self.__subdictTiming = PFX === 'old' ? self.__subdictTimingOld || self.__subdictTiming : mk(JSON.parse(fs.readFileSync(PFX + w + '.json')));
    const r = evaluate({ SYNC_ML_TH: { normal: th }, SYNC_ML_FIRST: +(process.env.FIRST ?? 0.05) }, { filter: (c) => grp(c) === w });
    const e = r.errs.map((x) => x.e), fe = r.errs.filter((x) => x.first).map((x) => x.e);
    per[w] = { n: e.length, ok: e.filter((x) => Math.abs(x) <= .15).length, early: e.filter((x) => x < -.15).length, vearly: e.filter((x) => x < -.25).length, late: e.filter((x) => x > .15).length, fe: fe.filter((x) => x < -.15).length, fn: fe.length };
  }
  res[PFX + '@' + th] = per;
}
console.log(JSON.stringify(res));
