# grid.js の出力（作品ごと・設定ごと）をまとめて表にする。python3 agg.py g1_*.json
import json,sys,glob,collections
data=collections.defaultdict(dict)
for f in sys.argv[1:]:
    d=json.load(open(f))
    for name,per in d.items(): data[name].update(per)   # 同じ字幕（重なり）は1つに
names=list(data)
works=sorted({k.split('|')[0] for k in data[names[0]]}-{'OT'})
def st(v):
    n=len(v); 
    return n, sum(abs(e)<=.15 for e,_ in v)/n*100, sum(e<-.15 for e,_ in v)/n*100, sum(e<-.25 for e,_ in v)/n*100, sum(e>.15 for e,_ in v)/n*100
base=names[0]
print("設定".ljust(14),"全体 ok/早/とても早/遅".ljust(30)," | ".join(works))
for nm in names:
    allv=[v for k,v in data[nm].items() if not k.startswith('OT|')]
    n,ok,ea,vea,la=st(allv)
    per=[]
    for w in works:
        v=[x for k,x in data[nm].items() if k.startswith(w+'|')]; _,o,e,_,_=st(v); per.append(f"{w} {o:.1f}/{e:.1f}")
    fe=[x for x in allv if x[1]]; _,fo,fea,_,_=st(fe)
    print(nm.ljust(14), f"{ok:.1f} / {ea:.1f} / {vea:.1f} / {la:.1f}  最初の語 早{fea:.1f}".ljust(42), " | ".join(per))
