// しきい値などの設定をいくつか変えて再生し、作品ごとの単語ごとのずれを JSON で出す（1ファイルずつ。RECS=記録.json SETS='名前={...};名前={...}' node grid.js > g_xxx.json）
// いくつかの設定で再生し、作品ごとの成績を JSON で出す（RECS=1ファイル、SETS='名前=JSON;名前=JSON'）
global.self = global; require('../timing-model.js');
const { evaluate, cues } = require('./sim.js');
const grpT = (t) => (t||"").startsWith("ロキ") ? "LK" : (t||"").startsWith("アベンジャーズ") ? "EG" : (t||"").startsWith("ワンダ") ? "WV" : (t||"").startsWith("スパイダー") ? "SM" : "OT";
const grp = (c) => (c.title || "").startsWith("ファルコン") ? (/^3\.(2[3-9]|[3-9]\d)/.test(c.ver||"") ? "F2" : "FW") : grpT(c.title);
const out = {};
for (const s of process.env.SETS.split(';')) {
  const i = s.indexOf('='); const name = s.slice(0, i), P = JSON.parse(s.slice(i + 1));
  const r = evaluate(P);
  const per = {};
  for (const x of r.errs) { const c = cues[x.ci]; const k = grp(c) + '|' + (c.text + '|' + c.words[x.wi].w + '|' + c.ref[x.wi]); per[k] = [x.e, x.first ? 1 : 0]; }
  out[name] = per;
}
process.stdout.write(JSON.stringify(out));
