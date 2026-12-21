#!/usr/bin/env python3
"""Paired short-time tournament. No evaluation-based adjudication."""
import argparse, hashlib, io, itertools, json, math, pathlib, random, statistics
from contextlib import ExitStack
import chess, chess.pgn, chess.engine
from evaluate import read,write,ROOT
from build import digest

PAIRS=[("original","stockfish"),("exact","stockfish"),("unified","stockfish"),("exact","original"),("unified","original")]
SEED=28412
def openings(root,n):
    m=read(root/"manifest.json");games=m["games"][:];random.Random(SEED).shuffle(games);seen=set();out=[]
    for g in games:
        d=read(root/"games"/(g["id"]+".json"));p=chess.pgn.read_game(io.StringIO(d["pgn"]))
        if p is None or p.errors:raise ValueError("PGN")
        b=p.board();moves=list(p.mainline_moves())[:6]
        if len(moves)!=6:continue
        for move in moves:b.push(move)
        key=" ".join(b.fen().split()[:4])
        if key in seen or b.is_game_over(claim_draw=True):continue
        seen.add(key);out.append({"id":g["id"],"moves":[x.uci() for x in moves],"fen":b.fen()})
        if len(out)==n:return out
    raise ValueError("Opening sample too small")

def load_engine(stack,k,a,metadata):
    if k=="stockfish":
        js=a.sf;wasm=js.with_suffix(".wasm")
        h={p.name:digest(p) for p in [js,wasm]}
        if h!=read(a.root/"manifest.json")["engine"]["sha256"]:raise ValueError("Stockfish hash")
        cmd=["node",str(js.resolve())]
    else:
        p=a.builds/metadata["models"][k]["binary"]
        if digest(p)!=metadata["models"][k]["sha256"]:raise ValueError("Fruit binary hash")
        cmd=str(p.resolve())
    eng=stack.enter_context(chess.engine.SimpleEngine.popen_uci(cmd,timeout=60))
    opts={q:v for q,v in {"Hash":64,"Threads":1,"OwnBook":False,"Skill Level":20,"UCI_LimitStrength":False}.items() if q in eng.options}
    eng.configure(opts);return eng

def game(engines,op,models,white,a):
    b=chess.Board()
    for u in op["moves"]:b.push_uci(u)
    if b.fen()!=op["fen"]:raise ValueError("Opening replay")
    token=object();stats={k:{"turns":0,"nodes":0,"time":0.0} for k in models}
    moves=op["moves"][:]
    for i in range(a.cap):
        if b.outcome(claim_draw=True):break
        k=models[0] if b.turn==white else models[1]
        res=engines[k].play(b,chess.engine.Limit(time=a.ms/1000),game=token,info=chess.engine.INFO_BASIC)
        if res.move not in b.legal_moves:raise ValueError("Illegal move")
        stats[k]["turns"]+=1;stats[k]["nodes"]+=res.info.get("nodes",0);stats[k]["time"]+=res.info.get("time",0)
        b.push(res.move);moves.append(res.move.uci())
    o=b.outcome(claim_draw=True)
    score=None if o is None else .5 if o.winner is None else float(o.winner==white)
    return {"opening":op["id"],"aWhite":white,"score":score,"termination":o.termination.name if o else "ply-cap","moves":moves,"fen":b.fen(),"stats":stats}
def outcome(rows):
    w=sum(r["score"]==1 for r in rows);d=sum(r["score"]==.5 for r in rows);l=sum(r["score"]==0 for r in rows);u=len(rows)-w-d-l
    def elo(p):return 400*math.log10(p/(1-p)) if p is not None and 0<p<1 else None
    p=(w+.5*d)/(len(rows)-u) if len(rows)>u else None
    groups={}
    for r in rows:groups.setdefault(r["opening"],[]).append(r)
    rng=random.Random(SEED);vals=[];blocks=list(groups.values())
    for _ in range(2000):
        scores=[r["score"] for block in rng.choices(blocks,k=len(blocks)) for r in block if r["score"] is not None]
        if scores: vals.append(statistics.mean(scores))
    vals.sort();ci=[vals[int(.025*(len(vals)-1))],vals[int(.975*(len(vals)-1))]] if vals else None
    return {"games":len(rows),"wins":w,"draws":d,"losses":l,"unresolved":u,"scoreResolved":p,
            "scoreBounds":[(w+.5*d)/len(rows),(w+.5*d+u)/len(rows)],"scoreCI95":ci,"relativeElo":elo(p),"relativeEloCI95":[elo(v) for v in ci] if ci else None}
def main():
    p=argparse.ArgumentParser();p.add_argument("mode",choices=["play","merge"]);p.add_argument("--root",type=pathlib.Path,default=ROOT);p.add_argument("--builds",type=pathlib.Path,required=True);p.add_argument("--sf",type=pathlib.Path);p.add_argument("--out",type=pathlib.Path,required=True);p.add_argument("--publish",type=pathlib.Path);p.add_argument("--pair",type=int,default=0);p.add_argument("--openings",type=int,default=12);p.add_argument("--ms",type=int,default=100);p.add_argument("--cap",type=int,default=240);a=p.parse_args()
    m=read(a.builds/"builds.json");ops=openings(a.root,a.openings);cfg={"corpusManifestSha256":digest(a.root/"manifest.json"),"builds":m,"stockfish":read(a.root/"manifest.json")["engine"],"ms":a.ms,"cap":a.cap,"seed":SEED,"openings":ops}
    if a.mode=="play":
        pair=PAIRS[a.pair];path=a.out/f"pair-{a.pair}.json";rows=[]
        if path.exists():
            old=read(path)
            if old["config"]!=cfg or old["pair"]!=list(pair):raise ValueError("Checkpoint mismatch")
            rows=old["games"]
        done={(r["opening"],r["aWhite"]) for r in rows}
        with ExitStack() as stack:
            ens={k:load_engine(stack,k,a,m) for k in pair}
            for op,white in itertools.product(ops,[True,False]):
                if (op["id"],white) in done:continue
                r=game(ens,op,pair,white,a);rows.append(r)
                write(path,{"config":cfg,"pair":pair,"games":rows})
                print("MATCH",pair,op["id"],white,r["score"],r["termination"],flush=True)
    else:
        results=[]
        for i,pair in enumerate(PAIRS):
            r=read(a.out/f"pair-{i}.json");rows=r["games"]
            if r["config"]!=cfg or r["pair"]!=list(pair) or len(rows)!=2*len(ops) or {(x["opening"],x["aWhite"]) for x in rows}!={(o["id"],w) for o in ops for w in [True,False]}:raise ValueError("Missing paired games")
            for x in rows:
                op=next(o for o in ops if o["id"]==x["opening"])
                if x["moves"][:6]!=op["moves"]:raise ValueError("Wrong opening")
                b=chess.Board()
                for u in x["moves"]:b.push_uci(u)
                o=b.outcome(claim_draw=True);s=None if o is None else .5 if o.winner is None else float(o.winner==x["aWhite"])
                if b.fen()!=x["fen"] or s!=x["score"]:raise ValueError("Replay failed")
            results.append({"a":pair[0],"b":pair[1],**outcome(rows)})
        write(a.publish,{"schema":"fruitfx-tournament-v1","config":cfg,"results":results,"warning":"Exploratory relative Elo at this time limit; unresolved games censored. Not FIDE/CCRL rating."})
if __name__=="__main__":main()
