#!/usr/bin/env python3
"""Evaluate the immutable Mate-fx game gallery and publish verified sidecar files."""
import argparse, hashlib, io, json, math, pathlib, statistics, sys
from collections import Counter
from contextlib import ExitStack
import chess, chess.pgn
from engine import Fruit
from build import MODELS, digest

ROOT=pathlib.Path("assets/lmm/chess/corpus")
def read(p):return json.loads(p.read_text())
def write(p,d):
    p.parent.mkdir(parents=True,exist_ok=True)
    tmp=p.with_suffix(p.suffix+".tmp");tmp.write_text(json.dumps(d,separators=(",",":"),ensure_ascii=False,allow_nan=False)+"\n");tmp.replace(p)

def config(root,builds,nodes):
    m=read(root/"manifest.json");b=read(builds/"builds.json")
    return {"schema":"fruitfx-v1","corpusManifestSha256":digest(root/"manifest.json"),"stockfish":m["engine"],
            "referenceSource":m["source"],"nodes":nodes,"perspective":"white","models":b["models"],
            "upstreamSha256":b["sourceSha256"],"compiler":b["compiler"],"adapter":b["adapter"],"hashMB":64,"book":False}

def plan(root,limit):
    m=read(root/"manifest.json")
    if len(m["games"])!=1000 or Counter(g["group"] for g in m["games"])!={"gm":700,"master":300}:raise ValueError("Corpus incomplete")
    rows=[]
    # Existing corpus immutable; deterministic ordering interleaves groups, results, IDs via hash.
    for g in m["games"]:
        rows.append(g)
    rows.sort(key=lambda g:hashlib.sha256(("fruitfx-28411:"+g["id"]).encode()).hexdigest())
    return m,rows[:limit] if limit else rows

def terminal(b):
    o=b.outcome(claim_draw=False)
    if o is None:return None
    return {"cp":0 if o.winner is None else None,"mate":None if o.winner is None else 0,
            "winner":None if o.winner is None else "white" if o.winner else "black",
            "depth":0,"nodes":0,"ms":0,"move":None,"bound":None,"pv":[],"budgetExceeded":False,"terminal":True,"staticCp":None}
def verify_game(entry,g,m):
    if g["id"]!=entry["id"] or g["engine"]!=m["engine"] or len(g["positions"])!=entry["plies"]+1:raise ValueError("Game/manifest mismatch")
    pg=chess.pgn.read_game(io.StringIO(g["pgn"]))
    if pg is None or pg.errors:raise ValueError("Invalid PGN")
    b=pg.board();moves=list(pg.mainline_moves())
    if len(moves)!=entry["plies"]:raise ValueError("PGN length")
    for i,p in enumerate(g["positions"]):
        if i:b.push(moves[i-1])
        if p["ply"]!=i or b.fen(en_passant="legal")!=p["fen"]:raise ValueError(f"FEN mismatch {g['id']}:{i}")
        if (p["cp"] is None)==(p["mate"] is None):raise ValueError("Reference score")
        yield b.copy(stack=True),p

def validate_score(b,r,nodes):
    if (r["cp"] is None)==(r["mate"] is None):raise ValueError("Ambiguous score")
    if not isinstance(r["nodes"],int) or r["nodes"]<0 or r["budgetExceeded"]!=(r["nodes"]>nodes):raise ValueError("Node accounting")
    if not r.get("terminal") and chess.Move.from_uci(r["move"]) not in b.legal_moves:raise ValueError("Illegal result")
    # Depth-1 completion is permitted to exceed a tiny budget, always visible.
    if r["nodes"]>nodes and r["depth"]>1:raise ValueError("Unexpected node overflow")

def evaluate(a):
    m,entries=plan(a.root,a.limit_games);cfg=config(a.root,a.builds,a.nodes)
    selected=entries[a.shard::a.shards];out=a.out
    for k in MODELS:
        b=cfg["models"][k]
        if digest(a.builds/b["binary"])!=b["sha256"]:raise ValueError("Fruit binary hash mismatch")
    with ExitStack() as stack:
        engines={k:stack.enter_context(Fruit(a.builds/cfg["models"][k]["binary"])) for k in MODELS}
        for j,e in enumerate(selected):
            path=out/"games"/(e["id"]+".json");g=read(a.root/"games"/path.name)
            source=digest(a.root/"games"/path.name)
            if path.exists():
                prev=read(path)
                if prev.get("sourceSha256")==source and prev.get("config")==cfg and len(prev["positions"])==e["plies"]+1:
                    print("RESUME",e["id"],flush=True);continue
                raise ValueError("Incompatible checkpoint")
            rows=[]
            for i,(b,p) in enumerate(verify_game(e,g,m)):
                row={"ply":i,"fen":p["fen"],"san":p["san"],"scores":{}}
                t=terminal(b)
                if t:
                    for k in MODELS:row["scores"][k]=dict(t)
                else:
                    for k,eng in engines.items():
                        eng.position(b)
                        static=eng.static(b,position=False)
                        sr=eng.search(b,nodes=a.nodes,position=False)
                        sr["staticCp"]=static["cp"]
                        if k=="original":
                            row["staticTrace"]=static
                        validate_score(b,sr,a.nodes);row["scores"][k]=sr
                    x,y=(row["scores"][k] for k in ("original","exact"))
                    for key in ("staticCp","cp","mate","move","depth","nodes","bound"):
                        if x[key]!=y[key]:raise ValueError(f"Exact mismatch {e['id']} ply {i} {key}: {x[key]} != {y[key]}")
                rows.append(row)
            write(path,{"schema":"fruitfx-game-v1","id":e["id"],"sourceSha256":source,"config":cfg,"positions":rows})
            print(f"GAME {a.shard} {j+1}/{len(selected)} {e['id']} positions={len(rows)}",flush=True)
    write(out/f"shard-{a.shard}.json",{"config":cfg,"ids":[e["id"] for e in selected]})

def compare(pairs):
    if not pairs:return {"n":0}
    x,y=zip(*pairs);d=[abs(a-b)/100 for a,b in pairs]
    def cls(v):return 1 if v>10 else -1 if v< -10 else 0
    counts={c:[0,0] for c in (-1,0,1)}
    for a,b in pairs:
        counts[cls(a)][0]+=1;counts[cls(a)][1]+=int(cls(a)==cls(b))
    r=statistics.correlation(x,y) if len(x)>1 and min(x)!=max(x) and min(y)!=max(y) else None
    return {"n":len(d),"mae":statistics.mean(d),"medianAE":statistics.median(d),"rmse":math.sqrt(statistics.mean(v*v for v in d)),
            "pearson":r,"sign":statistics.mean((a>0)-(a<0)==(b>0)-(b<0) for a,b in pairs),
            "balancedSign10":statistics.mean(v[1]/v[0] for v in counts.values() if v[0]),"bias":statistics.mean((b-a)/100 for a,b in pairs)}
def num_pair(p,r):
    return p["cp"] is not None and r["cp"] is not None and r.get("bound") is None
def merge(a):
    m,entries=plan(a.root,a.limit_games);cfg=config(a.root,a.builds,a.nodes)
    for i in range(a.shards):
        s=read(a.out/f"shard-{i}.json")
        if s["config"]!=cfg or s["ids"]!=[e["id"] for e in entries[i::a.shards]]:raise ValueError("Shard mismatch")
    dest=a.publish; dest.mkdir(parents=True,exist_ok=True)
    pairs={k:[] for k in MODELS};same={k:[] for k in MODELS};phase={k:{v:[] for v in ("opening","middle","end")} for k in MODELS}
    gp={k:[] for k in MODELS}; counts={k:Counter() for k in MODELS};tot=0;manifest_games=[]
    for e in entries:
        fn=e["id"]+".json";data=read(a.out/"games"/fn);g=read(a.root/"games"/fn)
        if data["id"]!=e["id"] or data["sourceSha256"]!=digest(a.root/"games"/fn) or data["config"]!=cfg or len(data["positions"])!=e["plies"]+1:raise ValueError("Sidecar provenance")
        per={k:[] for k in MODELS}
        clean=[]
        for (b,p),r in zip(verify_game(e,g,m),data["positions"]):
            if r["ply"]!=p["ply"] or r["fen"]!=p["fen"] or set(r["scores"])!=set(MODELS):raise ValueError("Sidecar position")
            tot+=1;original=r["scores"]["original"]
            material=sum(len(b.pieces(t,c))*w for t,w in [(chess.KNIGHT,1),(chess.BISHOP,1),(chess.ROOK,2),(chess.QUEEN,4)] for c in [True,False])
            ph="opening" if material>=18 else "end" if material<=6 else "middle"
            for k,s in r["scores"].items():
                validate_score(b,s,a.nodes)
                counts[k]["positions"]+=1;counts[k]["nodes"]+=s["nodes"];counts[k]["overflow"]+=s["budgetExceeded"]
                counts[k]["referenceMates"]+=p["mate"] is not None;counts[k]["engineMates"]+=s["mate"] is not None
                counts[k]["matchedMate"]+=p["mate"] is not None and s["mate"] is not None and p["mate"]==s["mate"]
                if num_pair(p,s):
                    v=(p["cp"],s["cp"]);pairs[k].append(v);per[k].append(v);phase[k][ph].append(v)
                if num_pair(original,s):same[k].append((original["cp"],s["cp"]))
                if k=="exact":
                    if any(original.get(q)!=s.get(q) for q in ("staticCp","cp","mate","move","depth","nodes","bound")):raise ValueError("Exact changed score/search")
                    counts[k]["exactMatched"]+=1
                if original.get("move") and s.get("move"):
                    counts[k]["moveCompared"]+=1;counts[k]["sameMove"]+=s["move"]==original["move"]
            clean.append({"ply":r["ply"],"fen":r["fen"],"scores":r["scores"],"staticTrace":r.get("staticTrace")})
        for k in MODELS:
            if per[k]:gp[k].append(compare(per[k])["mae"])
        write(dest/"games"/fn,{"schema":"fruitfx-game-v1","id":e["id"],"corpusManifestSha256":cfg["corpusManifestSha256"],"sourceSha256":data["sourceSha256"],"positions":clean})
        manifest_games.append({"id":e["id"],"plies":e["plies"],"sourceSha256":data["sourceSha256"]})
    stats={k:{"againstStockfish":compare(pairs[k]),"againstOriginal":compare(same[k]),"byPhase":{p:compare(vals) for p,vals in phase[k].items()},"macroMAE":statistics.mean(gp[k]) if gp[k] else None,**counts[k]} for k in MODELS}
    write(dest/"manifest.json",{"schema":"fruitfx-results-v1","config":cfg,"runId":a.run_id,"complete":len(entries)==1000,"positions":tot,"games":manifest_games,"metrics":stats})
    print("MERGED",len(entries),tot,json.dumps(stats),flush=True)
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("mode",choices=["evaluate","merge"]);p.add_argument("--root",type=pathlib.Path,default=ROOT);p.add_argument("--builds",type=pathlib.Path,required=True);p.add_argument("--out",type=pathlib.Path,required=True);p.add_argument("--publish",type=pathlib.Path);p.add_argument("--nodes",type=int,default=100000);p.add_argument("--shard",type=int,default=0);p.add_argument("--shards",type=int,default=20);p.add_argument("--limit-games",type=int,default=0);p.add_argument("--run-id",default="local");a=p.parse_args()
    if not(0<=a.shard<a.shards and a.nodes>=1000 and 0<=a.limit_games<=1000):p.error("Invalid limit/shard")
    if a.mode=="evaluate":evaluate(a)
    else:
        if a.publish is None:p.error("Missing --publish")
        merge(a)
