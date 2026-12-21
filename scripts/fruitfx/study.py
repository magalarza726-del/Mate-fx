#!/usr/bin/env python3
"""Static feature redundancy and leave-one-component-out diagnostics.
The target Fruit static score is separate from the historical Stockfish search score.
No claims about strength: the resulting candidates require a real UCI tournament.
"""
import argparse,hashlib,math,pathlib,statistics
from collections import defaultdict
from evaluate import read,write,compare,ROOT
TERMS=("material","pst","pawns","activity","king","passer","patterns")
def split(entries,official):
    groups=defaultdict(list);by={g["id"]:g for g in official["games"]}
    for e in entries:groups[by[e["id"]]["group"]].append(e)
    out={k:[] for k in ("train","validation","test")}
    for group in groups.values():
        group.sort(key=lambda g:hashlib.sha256(("fruit-static-28411:"+g["id"]).encode()).hexdigest())
        n=len(group);a=int(n*.70);b=int(n*.85)
        if n>=3:a=max(1,min(n-2,a));b=max(a+1,min(n-1,b))
        for k,rs in zip(out,(group[:a],group[a:b],group[b:])):out[k].extend(rs)
    return out
def value(t,omit=None):
    phase=t["phase"];mul=t["draw"]
    op=sum(v[0] for k,v in t["terms"].items() if k!=omit)
    eg=sum(v[1] for k,v in t["terms"].items() if k!=omit)
    v=math.trunc((op*(256-phase)+eg*phase)/256)
    if v:v=math.trunc(v*mul[0 if v>0 else 1]/16)
    return min(29744,max(-29744,v))
def main():
    p=argparse.ArgumentParser();p.add_argument("--data",type=pathlib.Path,required=True);p.add_argument("--root",type=pathlib.Path,default=ROOT);a=p.parse_args()
    m=read(a.data/"manifest.json");o=read(a.root/"manifest.json");parts=split(m["games"],o);seen=set();rows={};drops={}
    for k,es in parts.items():
        pool=[];local=set();drop=0
        for e in es:
            path=e["id"]+".json";g=read(a.root/"games"/path);d=read(a.data/"games"/path)
            for orig,r in zip(g["positions"],d["positions"]):
                if r["ply"]!=orig["ply"] or r["fen"]!=orig["fen"]:raise ValueError("FEN mismatch")
                t=r.get("staticTrace")
                if not t or t.get("cp") is None or orig["cp"] is None or t.get("phase") is None:continue
                if value(t)!=t["cp"]:raise ValueError(f"Trace does not reconstruct score: {e['id']} {r['ply']}")
                fen=" ".join(r["fen"].split()[:4])
                if fen in seen:drop+=1;continue
                local.add(fen);pool.append((orig["cp"],t))
        rows[k]=pool;seen.update(local);drops[k]=drop
    candidates=[None]+list(TERMS)
    def evaluate(k,omit):
        data=rows[k]
        return {"againstFruitStatic":compare([(t["cp"],value(t,omit)) for _,t in data]),"againstStockfishSearch":compare([(sf,value(t,omit)) for sf,t in data])}
    val=[{"omitted":x,"train":evaluate("train",x),"validation":evaluate("validation",x)} for x in candidates]
    # Select by preservation of original static evaluation on validation; not on test.
    ranked=sorted(val[1:],key=lambda x:x["validation"]["againstFruitStatic"].get("mae",float("inf")))
    finalists=[None]+[x["omitted"] for x in ranked[:3]]
    results=[{**x,**({"test":evaluate("test",x["omitted"])} if x["omitted"] in finalists else {})} for x in val]
    # Pearson on training component contributions (signed cp before draw adjustment).
    train=rows["train"];vectors={k:[(t["terms"].get(k,[0,0])[0]*(256-t["phase"])+t["terms"].get(k,[0,0])[1]*t["phase"])/256 for _,t in train] for k in TERMS}
    correlations={}
    for k in TERMS:
        correlations[k]={}
        for j in TERMS:
            x,y=vectors[k],vectors[j]
            correlations[k][j]=statistics.correlation(x,y) if len(x)>1 and min(x)!=max(x) and min(y)!=max(y) else None
    write(a.data/"ablation.json",{"schema":"fruitfx-static-ablation-v1","corpusManifestSha256":m["config"]["corpusManifestSha256"],"sourceRun":m["runId"],"experimental":True,"parts":{k:{"games":[e["id"] for e in parts[k]],"positions":len(rows[k]),"crossSplitDuplicatesExcluded":drops[k]} for k in parts},"ranking":[x["omitted"] for x in ranked],"results":results,"trainingCorrelation":correlations,"warning":"Static diagnostic only; validation selects candidates and test is reported only for finalists. Existing corpus is not a fresh external holdout. Removing a feature in this offline computation does not establish Elo or runtime improvement."})
if __name__=="__main__":main()
