# Builds lib/goal.json: the Lottie burst shown when today's goal is met (confetti + a star pop + a ring), in Meemory's colours.
import json, math, random, os
random.seed(7)
FR,OP,W,H=60,96,400,400
CX,CY=200,190
def col(h): h=h.lstrip('#'); return [int(h[i:i+2],16)/255 for i in (0,2,4)]+[1]
COLS=['#f5c518','#ffb21e','#ff8a3d','#b9a8ff','#6fd6b0','#ff7aa8','#ffffff']
E={"x":[0.25],"y":[1]};EO={"x":[0.7],"y":[0]}
def kf(t,v,last=False):
    d={"t":t,"s":v if isinstance(v,list) else [v]}
    if not last: d.update({"i":{"x":[0.4],"y":[1]},"o":{"x":[0.6],"y":[0]}})
    return d
def lin(t,v,last=False):
    d={"t":t,"s":v if isinstance(v,list) else [v]}
    if not last: d.update({"i":{"x":[1],"y":[1]},"o":{"x":[0],"y":[0]}})
    return d
def tr(): return {"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}
def layer(i,shapes,ks,ip=0,op=OP):
    base={"o":{"a":0,"k":100},"r":{"a":0,"k":0},"p":{"a":0,"k":[CX,CY,0]},"a":{"a":0,"k":[0,0,0]},"s":{"a":0,"k":[100,100,100]}}
    base.update(ks)
    return {"ddd":0,"ind":i,"ty":4,"nm":f"l{i}","sr":1,"ks":base,"ao":0,"shapes":[{"ty":"gr","nm":"g","it":shapes+[tr()]}],"ip":ip,"op":op,"st":0,"bm":0}
L=[]; n=1
# confetti: bursts out from the centre, then falls with a little drift, spinning, fading at the end
for k in range(44):
    a=random.uniform(0,2*math.pi); sp=random.uniform(110,190); c=random.choice(COLS)
    w,h=(random.uniform(7,11),random.uniform(12,18)) if k%3 else (10,10)
    shape={"ty":"rc","d":1,"s":{"a":0,"k":[w,h]},"p":{"a":0,"k":[0,0]},"r":{"a":0,"k":2.5}} if k%3 else {"ty":"el","d":1,"s":{"a":0,"k":[w,h]},"p":{"a":0,"k":[0,0]}}
    delay=random.randint(0,6); pts=[]
    for j,t in enumerate([0,0.18,0.4,0.65,1.0]):
        T=delay+t*(OP-delay-4)
        r=sp*(1-math.exp(-4.5*t))/(1-math.exp(-4.5))
        x=CX+math.cos(a)*r+random.uniform(-6,6)*t
        y=CY+math.sin(a)*r*0.85+190*t*t
        pts.append((round(T,1),[round(x,1),round(y,1),0]))
    p=[lin(T,v,i==len(pts)-1) for i,(T,v) in enumerate(pts)]
    spin=random.choice([-1,1])*random.uniform(300,720)
    L.append(layer(n,[shape,{"ty":"fl","c":{"a":0,"k":col(c)},"o":{"a":0,"k":100},"r":1}],
        {"p":{"a":1,"k":p},"r":{"a":1,"k":[lin(delay,0),lin(OP,spin,True)]},
         "o":{"a":1,"k":[lin(0,0),lin(delay+1,100),lin(OP-26,100),lin(OP-4,0,True)]},
         "s":{"a":1,"k":[kf(delay,[30,30,100]),kf(delay+8,[100,100,100],True)]}}))
    n+=1
# ring
L.append(layer(n,[{"ty":"el","d":1,"s":{"a":0,"k":[100,100]},"p":{"a":0,"k":[0,0]}},{"ty":"st","c":{"a":0,"k":col('#f5c518')},"o":{"a":0,"k":100},"w":{"a":1,"k":[lin(0,[14]),lin(34,[2],True)]},"lc":2,"lj":2}],
    {"s":{"a":1,"k":[kf(0,[30,30,100]),kf(34,[260,260,100],True)]},"o":{"a":1,"k":[lin(0,90),lin(34,0,True)]}},op=40)); n+=1
# star pop
star={"ty":"sr","sy":1,"d":1,"pt":{"a":0,"k":5},"p":{"a":0,"k":[0,0]},"r":{"a":0,"k":0},"ir":{"a":0,"k":26},"is":{"a":0,"k":40},"or":{"a":0,"k":58},"os":{"a":0,"k":20}}
L.append(layer(n,[star,{"ty":"fl","c":{"a":0,"k":col('#f5c518')},"o":{"a":0,"k":100},"r":1},{"ty":"st","c":{"a":0,"k":col('#cfa400')},"o":{"a":0,"k":100},"w":{"a":0,"k":5},"lc":2,"lj":2}],
    {"s":{"a":1,"k":[kf(0,[0,0,100]),kf(14,[125,125,100]),kf(24,[100,100,100]),kf(OP-22,[100,100,100]),kf(OP-6,[60,60,100],True)]},
     "r":{"a":1,"k":[kf(0,-40),kf(24,0,True)]},
     "o":{"a":1,"k":[lin(0,100),lin(OP-20,100),lin(OP-6,0,True)]}}))
# confetti in front of the star: put star/ring first so they draw underneath
# layers[0] draws on top in Lottie, so the confetti (added first) stays in front of the star and ring
for i,l in enumerate(L,1): l["ind"]=i
out={"v":"5.7.4","fr":FR,"ip":0,"op":OP,"w":W,"h":H,"nm":"goal","ddd":0,"assets":[],"layers":L}
here=os.path.dirname(os.path.abspath(__file__))
json.dump(out,open(os.path.join(here,'..','lib','goal.json'),'w'),separators=(',',':'))
print('ok',len(L))
