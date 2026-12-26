// 作品をまたいだ再生：各作品を、その作品を抜いて学習したモデル（gbm_wo_<作品>.json）で再生する
// PFX=gbm_wo_ THS=0.6,0.7,... node cross.js     （PFX=old なら今の timing-model.js）
const fs = require('fs');
global.self = global; require('../timing-model.js'); const OLD = self.__subdictTiming;
const { evaluate } = require('./sim.js');
const grpT = (t) => (t||"").startsWith("ロキ") ? "LK" : (t||"").startsWith("アベンジャーズ") ? "EG" : (t||"").startsWith("ワンダ") ? "WV" : (t||"").startsWith("スパイダー") ? "SM" : "OT";
// v3.22.0: TEN VAD 入りのワンダヴィジョンは日ごとに T1・T2
const grp = (c) => (c.title || "").startsWith("ファルコン") ? (/^3\.(2[3-9]|[3-9]\d)/.test(c.ver||"") ? "F2" : "FW") : (c.replay && c.replay.tv && c.replay.tv.length && (c.title || "").startsWith("ワンダ")) ? (c.ver >= "3.22" ? "T3" : c.at < Date.UTC(2026, 11, 15, 15) ? "T1" : "T2") : grpT(c.title);
const mk = (M) => (x) => { let s = M.init; for (const t of M.trees) { let n = 0; while (t.l[n] !== -1) n = x[t.f[n]] <= t.t[n] ? t.l[n] : t.r[n]; s += M.lr * t.v[n]; } return 1 / (1 + Math.exp(-s)); };
const PFX = process.env.PFX || 'gbm_wo_';
const WORKS = (process.env.WORKS || 'EG,WV,SM').split(',');
for (const th of (process.env.THS || '0.6,0.65,0.7,0.75,0.8').split(',').map(Number)) {
  const all = []; const per = [];
  for (const w of WORKS) {
    self.__subdictTiming = PFX === 'old' ? OLD : mk(JSON.parse(fs.readFileSync(PFX + w + '.json')));
    const r = evaluate({ SYNC_ML_TH: { normal: th }, SYNC_ML_FIRST: +(process.env.FIRST || 0) }, { filter: (c) => grp(c) === w });
    all.push(...r.errs); per.push(w + ":" + (r.ok * 100).toFixed(1));
  }
  const e = all.map(x => x.e), n = e.length, P = (f) => (e.filter(f).length / n * 100).toFixed(1);
  const fe = all.filter(x => x.first).map(x => x.e);
  const byr = {}; for (const x of all) byr[x.by] = (byr[x.by] || 0) + 1;
  console.log(`th ${th} n ${n} ok ${P(x => Math.abs(x) <= 0.15)} early ${P(x => x < -0.15)} vearly ${P(x => x < -0.25)} late ${P(x => x > 0.15)} | firstEarly ${(fe.filter(x => x < -0.15).length / fe.length * 100).toFixed(1)} (n${fe.length}) | ${per.join(' ')}`);
}
