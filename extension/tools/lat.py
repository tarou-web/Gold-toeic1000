# モデル（wav2vec2）の遅れを調べる：結果が届く遅れ・結果の間隔・単語の後ろに要った音。python3 lat.py 記録.json …
import json,sys,statistics as st
def q(a,p): a=sorted(a); return a[min(len(a)-1,int(p*len(a)))] if a else None
for f in sys.argv[1:]:
    t=open(f).read(); d=json.loads(t[t.index('{'):])
    sysl=[];need=[];gapr=[];firstr=[]
    for c in d['cues']:
        if not c.get('ref') or not c.get('refOk') or c.get('all'): continue
        M=(c.get('replay') or {}).get('model') or []
        prev=None
        for m in M:
            if m.get('ae') is not None: sysl.append(m['r']-m['ae'])
            if prev is not None: gapr.append(m['r']-prev)
            prev=m['r']
        if M: firstr.append(M[0]['r'])
        ref=c['ref']
        for i,w in enumerate(c['words']):
            if not w.get('syl') or i>=len(ref) or ref[i] is None: continue
            for m in M:
                if m.get('w') and i<len(m['w']) and m['w'][i] is not None:
                    need.append(m['ae']-ref[i]); break
    P=lambda a:" ".join(f"{p}:{q(a,p):.2f}" for p in (0.1,0.5,0.9))
    print(f.split('-',2)[-1][:13], "結果が届く遅れ(r-ae)",P(sysl)," 結果の間隔",P(gapr)," 最初の結果(字幕が出てから)",P(firstr)," 単語の後ろに要った音(ae-ref)",P(need))
