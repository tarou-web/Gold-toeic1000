// 差し替えた timing-model.js をそのまま読んで再生（全作品・作品ごと）
global.self = global; require("../timing-model.js");
const { evaluate } = require("./sim.js");
const grp = (t) => (t||"").startsWith("アベンジャーズ") ? "EG" : (t||"").startsWith("ワンダ") ? "WV" : (t||"").startsWith("スパイダー") ? "SM" : "OT";
for (const th of (process.env.THS||"0.6,0.7,0.8").split(",").map(Number)) {
  const r = evaluate({ SYNC_ML_TH: { normal: th } });
  const e = r.errs.map(x=>x.e), fe = r.errs.filter(x=>x.first).map(x=>x.e), P=(a,f)=>(a.filter(f).length/a.length*100).toFixed(1);
  console.log(th, "n", r.n, "missed", r.missed, "ok", P(e,x=>Math.abs(x)<=0.15), "early", P(e,x=>x<-0.15), "vearly", P(e,x=>x<-0.25), "late", P(e,x=>x>0.15), "firstEarly", P(fe,x=>x<-0.15));
}
