# content.js から白くする決まりを取り出して、記録を再生できる sim_core.js を作る
import sys
L=open(sys.argv[1]).read().split('\n')
def find(pref, start=0): return next(i for i in range(start,len(L)) if L[i].strip().startswith(pref))
a0=find('function analyze(from, now)'); a1=find('// ---- 表示', a0)
b0=find('function planReveal(c, v, now, info)'); b1=find('const SYNC_MIN_RATE', b0)
consts=L[b1].strip().split('; //')[0].replace('const ','let ',1)+';'
body='\n'.join(L[a0:a1])+'\n'+'\n'.join(L[b0:b1])
# 学習用のデータを取り出すしかけ（FEAT）：判定器が調べる次の1語の特徴量を、FEAT(c, i, 特徴量, now) で渡す
old='const fv = mlFeat(i, j, anchor).map((x) => +(+x).toFixed(3));'
assert body.count(old)==1, 'planModel の判定器の行が見つからない'
body=body.replace(old,old+' if (g === 0 && FEAT) FEAT(c, i, fv, now);')
open(sys.argv[2],'w').write(f'''module.exports = function make(P) {{
  {consts}
  let FEAT = null;
  let tvEnv = []; // v3.22.0: TEN VAD の声らしさ（content.js では別の場所にある）
  for (const k in P) eval(k + " = P[k]");
  let env = [], lastFloor = null, simNow = 0;
  const settings = {{ syncModel: true }};
  const sessionStorage = {{ setItem() {{}} }};
  const vtOf = (v, x) => x;
  const Date = {{ now: () => simNow * 1000 }};
  const performance = {{ now: () => simNow * 1000 }};
{body}
  return {{ analyze, planReveal, paceReveal, setEnv: (e) => {{ env = e; }}, setTv: (e) => {{ tvEnv = e; }}, setNow: (t) => {{ simNow = t; }} }};
}};
''')
