// 原因別の分析：今の content.js・timing-model.js で記録を再生し、ずれた単語を「決まり（by）」と「場面」で分ける
// RECS=a.json,b.json node report.js   （TH=0.7 でしきい値、WORKS=LK,F2 で作品をしぼる、JSON=out.json で中身も書き出す）
global.self = global; require('../timing-model.js');
const ROWS = process.env.ROWS; // 前に書き出した rows を読み込んでまとめるだけのとき（ROWS=a.json,b.json）
const { evaluate, cues } = ROWS ? { evaluate: null, cues: [] } : require('./sim.js');
const grpT = (t) => (t||"").startsWith("ロキ") ? "LK" : (t||"").startsWith("アベンジャーズ") ? "EG" : (t||"").startsWith("ワンダ") ? "WV" : (t||"").startsWith("スパイダー") ? "SM" : (t||"").startsWith("ファルコン") ? "FW" : "OT";
const grp = (c) => (c.title || "").startsWith("ファルコン") ? (/^3\.(2[3-9]|[3-9]\d)/.test(c.ver||"") ? "F2" : "FW") : grpT(c.title);
const TH = +(process.env.TH || 0.7);
const r = ROWS ? { errs: [], missed: 0 } : evaluate({ SYNC_ML_TH: { normal: TH } });
const pct = (a, f) => a.length ? (a.filter(f).length / a.length * 100).toFixed(1) : "-";
const med = (v) => { if (!v.length) return null; const b = [...v].sort((x, y) => x - y); return b[b.length >> 1]; };
const q = (v, p) => { if (!v.length) return null; const b = [...v].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
// 単語ごとの場面の手がかり
let rows = r.errs.map((x) => {
  const c = cues[x.ci], i = x.wi, ref = c.ref, rp = c.replay || {};
  const db = rp.db || [], t0 = rp.t0 || 0;
  const dbAt = (a, b) => db.filter((_, k) => { const t = t0 + k * 0.01; return t >= a && t <= b; });
  const floor = q(db, 0.1), sp = q(dbAt(ref[i] - 0.02, ref[i] + 0.25), 0.9);
  // 字幕の話す速さ（音節/秒）：答えの最初と最後の単語のあいだ
  const idx = c.words.map((w, k) => (w.syl && ref[k] != null ? k : -1)).filter((k) => k >= 0);
  let rate = null; if (idx.length >= 3) { const a = idx[0], b = idx[idx.length - 1]; const sy = idx.slice(0, -1).reduce((s, k) => s + c.words[k].syl, 0); if (ref[b] - ref[a] > 0.2) rate = sy / (ref[b] - ref[a]); }
  const prev = idx.filter((k) => k < i).pop();
  const gap = prev != null ? ref[i] - ref[prev] : null; // 前の単語からの間
  // モデルがその単語を初めて見つけた時刻（記録された実際の結果）− 話し始め
  let mFound = null; for (const m of (rp.model || [])) if (m.w && m.w[i] != null) { mFound = m.r; break; }
  const mDelay = mFound != null ? mFound - ref[i] : null;
  const two = /(^|\/ )\s*-/.test(c.text || "");
  return { work: grp(c), e: x.e, by: x.by || "?", first: !!x.first, sb: !!x.sb, floor, snr: sp != null && floor != null ? sp - floor : null, rate, gap, mDelay, mNever: mFound == null, two, syl: c.words[i].syl, w: c.words[i].w, text: c.text, ref: ref[i] };
});
if (ROWS) { const seen = new Set(); rows = ROWS.split(',').flatMap((f) => JSON.parse(require('fs').readFileSync(f, 'utf8'))).filter((x) => { const k = x.text + '|' + x.w + '|' + x.ref; if (seen.has(k)) return false; seen.add(k); return true; }); } // 記録どうしで重なる字幕は1つに
if (process.env.JSON) require('fs').writeFileSync(process.env.JSON, JSON.stringify(rows));
if (process.env.QUIET) process.exit(0);
const works = (process.env.WORKS || [...new Set(rows.map((x) => x.work))].join(",")).split(",");
const cls = (e) => (e < -0.15 ? "early" : e > 0.15 ? "late" : "ok");
console.log(`しきい値 ${TH}・${rows.length}語・白くならなかった ${r.missed}`);
console.log("\n== 作品ごと（ok / 早い / 遅い / とても遅い>0.3 / 真ん中）");
for (const w of works) { const a = rows.filter((x) => x.work === w).map((x) => x.e); console.log(w.padEnd(3), String(a.length).padStart(5), "ok", pct(a, (e) => Math.abs(e) <= .15), "早", pct(a, (e) => e < -.15), "遅", pct(a, (e) => e > .15), "とても遅", pct(a, (e) => e > .3), "真ん中", med(a)?.toFixed(2)); }
console.log("\n== 決まり（by）ごと：語の割合 / その中の 早い・遅い（作品ごと）");
const bys = [...new Set(rows.map((x) => x.by))];
for (const w of works) {
  const R = rows.filter((x) => x.work === w);
  console.log(w + ": " + bys.map((b) => { const a = R.filter((x) => x.by === b).map((x) => x.e); return a.length ? `${b} ${(a.length / R.length * 100).toFixed(0)}%(早${pct(a, (e) => e < -.15)} 遅${pct(a, (e) => e > .15)})` : null; }).filter(Boolean).join("  "));
}
console.log("\n== 遅い語は、どの決まりで白くなったか（遅い語に占める割合）");
for (const w of works) { const L = rows.filter((x) => x.work === w && x.e > .15); const cnt = {}; for (const x of L) cnt[x.by] = (cnt[x.by] || 0) + 1; console.log(w + ": " + Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([b, n]) => `${b} ${(n / L.length * 100).toFixed(0)}%`).join("  ")); }
// 場面ごと
const bin = (name, f, edges, lab) => {
  console.log(`\n== ${name}ごと（語数 / ok / 早い / 遅い）`);
  for (const w of works) {
    const R = rows.filter((x) => x.work === w && f(x) != null);
    const parts = []; for (let k = 0; k < edges.length - 1; k++) { const a = R.filter((x) => f(x) >= edges[k] && f(x) < edges[k + 1]).map((x) => x.e); if (a.length >= 30) parts.push(`${lab(edges[k], edges[k + 1])}: ${a.length} ok${pct(a, (e) => Math.abs(e) <= .15)} 早${pct(a, (e) => e < -.15)} 遅${pct(a, (e) => e > .15)}`); }
    console.log(w + " | " + parts.join(" | "));
  }
};
bin("声の大きさ（背景との差 dB）", (x) => x.snr, [-99, 10, 20, 30, 99], (a, b) => `${a}〜${b}`);
bin("背景の音（静かなところの dB）", (x) => x.floor, [-200, -60, -50, -40, 0], (a, b) => `${a}〜${b}`);
bin("話す速さ（音節/秒）", (x) => x.rate, [0, 3, 4.5, 6, 99], (a, b) => `${a}〜${b}`);
bin("前の単語からの間（秒）", (x) => x.gap, [0, 0.15, 0.3, 0.6, 99], (a, b) => `${a}〜${b}`);
bin("モデルが見つけるまで（秒、話し始めから）", (x) => (x.mNever ? 9 : x.mDelay), [-9, 0.3, 0.5, 0.8, 1.5, 8.9, 99], (a, b) => (a === 8.9 ? "見つけない" : `${a}〜${b}`));
console.log("\n== 文の始め・2人のせりふ");
for (const w of works) { const R = rows.filter((x) => x.work === w); const f = R.filter((x) => x.first).map((x) => x.e), s = R.filter((x) => x.sb && !x.first).map((x) => x.e), t = R.filter((x) => x.two).map((x) => x.e); console.log(`${w} | 字幕の最初 ${f.length} ok${pct(f, (e) => Math.abs(e) <= .15)} 早${pct(f, (e) => e < -.15)} 遅${pct(f, (e) => e > .15)} | 文の始め(途中) ${s.length} ok${pct(s, (e) => Math.abs(e) <= .15)} 遅${pct(s, (e) => e > .15)} | 2人 ${t.length} ok${pct(t, (e) => Math.abs(e) <= .15)} 遅${pct(t, (e) => e > .15)}`); }
