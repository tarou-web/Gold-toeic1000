// 学習用のデータ（feats.csv）を書き出す。1列目は作品名（作品ごとに分けて確かめるため）
process.env.RECS = process.env.RECS || 'train.json';
const fs = require('fs');
global.self = global; require('../timing-model.js');
// MODEL=gbm_all.json で、そのモデルが白くする動き方のもとで書き出す（新しいモデルで集め直すとき）
if (process.env.MODEL) { const M = JSON.parse(fs.readFileSync(process.env.MODEL)); self.__subdictTiming = (x) => { let s = M.init; for (const t of M.trees) { let n = 0; while (t.l[n] !== -1) n = x[t.f[n]] <= t.t[n] ? t.l[n] : t.r[n]; s += M.lr * t.v[n]; } return 1 / (1 + Math.exp(-s)); }; }
const { evaluate } = require('./sim.js');
const out = fs.createWriteStream(process.env.OUT || 'feats.csv');
let n = 0, lastKey = "", step = 0;
const FEAT = (c, i, f, now) => {
  const ref = c.ref && c.ref[i]; if (ref == null) return;
  if (now > ref + 0.3) return;
  const key = c.cueRef.id + ":" + i;
  // 1/60秒ごとだと多いので 1/30 秒ごとに間引く
  if (key === lastKey && (++step % 2)) return; if (key !== lastKey) { lastKey = key; step = 0; }
  // v3.22.0: TEN VAD 入りのワンダヴィジョンは、日ごとに別の組（T1・T2）にする（TEN VAD の効き目を、学習していない回で確かめるため）
  const cr = c.cueRef, hasTv = !!(cr.replay && cr.replay.tv && cr.replay.tv.length);
  const title = (cr.title || "").replace(/[,\s]/g, "") + ((cr.title || "").startsWith("ファルコン") && /^3\.(2[3-9]|[3-9]\d)/.test(cr.ver||"") ? "#F2" : "") + (hasTv && (cr.title || "").startsWith("ワンダ") ? (cr.ver >= "3.22" ? "#T3" : cr.at < Date.UTC(2026, 11, 15, 15) ? "#T1" : "#T2") : "");
  out.write([title, key, now >= ref ? 1 : 0, +(now - ref).toFixed(3), ...f.map((x) => +(+x).toFixed(3))].join(",") + "\n"); n++;
};
// 判定器では白くしない（しきい値を1より上にする）。判定器が先に出した単語の続きが抜けて、学習のデータが偏るのを防ぐ
evaluate({ FEAT, SYNC_ML_TH: { normal: +(process.env.CTH || 1.01) } });
out.end(() => console.log("rows", n));
