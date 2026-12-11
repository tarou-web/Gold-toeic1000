#!/usr/bin/env python3
"""字幕ホバー辞書：再現用の記録で、白くなるタイミングを版ごとに比べる。

使い方:
  python3 -I tools/subdict-replay/compare.py 記録.txt [比べる版 ...]
    記録.txt … ポップアップの「再現用の記録をコピー」を貼ったファイル（診断ログの Z キーの記録でもよい）
    比べる版 … git のコミット（例 HEAD~1, 82c8f11）。省略すると、記録をとった版と作業中の content.js を比べる
各版の content.js から planReveal・planModel などをそのまま取り出し、記録の音とモデルの結果を 1/30 秒ずつ流して
「白くした時刻」を再現する。声の時刻（said＝モデルが最後に聞き取った話し始め）との差を数える。
"""
import json, os, re, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
CONTENT = os.path.join(REPO, "extension", "content.js")

def load_cues(path):
    t = open(path, encoding="utf-8").read()
    d = json.loads(t[t.index("{"):])
    if isinstance(d.get("cues"), list): return d["cues"]
    out, seen = [], set()
    for z in d["ext"]["wordSync"]["zure"]:
        for c in (z.get("now"), z.get("prev")):
            if c and c.get("replay") and c["text"] not in seen:
                seen.add(c["text"]); out.append(c)
    return out

def make_sim(src, dst):
    def grab(a, b):
        i = src.index(a); return src[i:src.index(b, i)]
    parts = [grab("  let lastFloor = (() =>", "  // ---- 表示（CSS Custom Highlight"),
             grab("  function planReveal(", "  const SYNC_MIN_RATE"),
             re.search(r"  const SYNC_MIN_RATE = [^;]*;", src).group(0)]
    # 試しに値を変える：SIM_SET="SYNC_VAD_TH=0.3,SYNC_VAD_WIN=0.15"
    for kv in filter(None, os.environ.get("SIM_SET", "").split(",")):
        name, val = kv.split("=")
        parts[-1] = re.sub(rf"\b{name} = [^,;]*", f"{name} = {val}", parts[-1])
    open(dst, "w").write("""let NOW=0; Date.now=()=>NOW*1000; const ss={getItem(){return null},setItem(){}};
const env=[]; const vpEnv=[]; const VP_LAG=""" + os.environ.get("VP_LAG", "0.05") + """; const settings={syncModel:true}; const vtOf=(v,ep)=>ep;
""" + "\n".join(parts).replace("sessionStorage", "ss") + """
module.exports=function sim(cue){
  const r=cue.replay, frames=r.db.map((db,i)=>({vt:+(r.t0+i*0.01).toFixed(2),db,sf:r.sf?r.sf[i]:null}));
  env.length=0; vpEnv.length=0; let fi=0, vi=0; const vp=r.vp||[];
  const c={from:0,words:cue.words.map(w=>({syl:w.syl})),sent:true,al:null,done:0,ct:cue.ct?{start:cue.ct[0],end:cue.ct[1]}:null};
  const shown=[]; let mi=0;
  for(let t=0;t<=cue.sec+0.001;t+=1/30){
    NOW=t;
    while(fi<frames.length&&frames[fi].vt<=t) env.push(frames[fi++]);
    // 声らしさ（VAD）は、そのまとまりが終わってから VP_LAG 秒たって届く（0.1秒ごとの音をまとめて調べるため）
    while(vi<vp.length&&vp[vi][0]+VP_LAG<=t){ vpEnv.push({vt:vp[vi][0],p:vp[vi][1]}); vi++; }
    while(mi<r.model.length&&r.model[mi].r<=t){ const m=r.model[mi++]; if(!m.w) continue; const rw=m.w.findIndex(x=>x==null); const reached=rw<0?m.w.length:rw;
      if(!c.al||reached>c.al.reachedWords) c.alProgAt=Date.now();
      c.alPrev=c.al; c.al={audioEnd:m.ae,wordTimes:m.w,reachedWords:reached,recvAt:Date.now(),soft:m.s?m.s.map(x=>({wi:x[0],e:x[1],pm:x[2],pr:x[3]})):null}; }
    const info=analyze(c.from,t);
    let n=planReveal(c,{paused:false,playbackRate:1,currentTime:t},t,info);
    while(n>0&&n<c.words.length&&c.words[n].syl===0&&c.words[n-1].syl===0) n++;
    const d=paceReveal(c,n);
    for(let i=c.done;i<d;i++) shown[i]=+t.toFixed(2);
    c.done=d;
  }
  return shown;
};
""")

def stats(pairs):
    ds = sorted(s - a for a, s in pairs if s is not None)
    miss = sum(1 for _, s in pairs if s is None)
    if not ds: return "（比べられる単語なし）"
    ab = sorted(abs(x) for x in ds)
    med = ab[len(ab) // 2]
    early = sum(1 for x in ds if x < -0.15); late = sum(1 for x in ds if x > 0.25)
    ok = sum(1 for x in ds if -0.15 <= x <= 0.15)
    return f"{len(ds)}語  ずれの中央値 {med:.2f}秒  ±0.15秒以内 {ok}/{len(ds)}  0.15秒以上早い {early}  0.25秒以上遅い {late}  白くならない {miss}"

def main():
    cues = load_cues(sys.argv[1])
    revs = sys.argv[2:] or ["(記録の実際)", "(作業中)"]
    tmp = tempfile.mkdtemp()
    json.dump(cues, open(os.path.join(tmp, "cues.json"), "w"))
    results = {}
    for rev in revs:
        if rev == "(記録の実際)":
            results[rev] = [[w.get("shown") for w in c["words"]] for c in cues]; continue
        src = open(CONTENT, encoding="utf-8").read() if rev == "(作業中)" else subprocess.check_output(["git", "-C", REPO, "show", f"{rev}:extension/content.js"]).decode()
        simf = os.path.join(tmp, re.sub(r"\W", "_", rev) + ".js"); make_sim(src, simf)
        out = subprocess.check_output(["node", "-e", f"const s=require({json.dumps(simf)});const c=require({json.dumps(os.path.join(tmp,'cues.json'))});console.log(JSON.stringify(c.map(s)))"])
        results[rev] = json.loads(out)
    print(f"字幕 {len(cues)} 個")
    for rev in revs:
        pairs = [(w["said"], results[rev][ci][wi]) for ci, c in enumerate(cues) for wi, w in enumerate(c["words"]) if w.get("said") is not None and w["said"] >= 0 and w["syl"]]
        print(f"[{rev}] {stats(pairs)}")
    if "-v" in os.environ.get("REPLAY_OPTS", ""):
        for ci, c in enumerate(cues):
            print(c["text"])
            for wi, w in enumerate(c["words"]):
                print("   ", w["w"], "声", w.get("said"), " ".join(f"{rev}:{results[rev][ci][wi] if wi < len(results[rev][ci]) else None}" for rev in revs))

if __name__ == "__main__":
    main()
