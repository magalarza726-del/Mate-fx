#!/usr/bin/env python3
"""Frozen FX3 confirmation: paired openings repeated at four time controls."""
import argparse, io, itertools, math, pathlib, random, tempfile
from collections import defaultdict
from contextlib import ExitStack
from types import SimpleNamespace
import chess, chess.pgn
from build import STAGE3, digest
from evaluate import ROOT, read, write
from tournament import load_engine, game
import stage2, stage3

DATA = ROOT.parent / "fruit-lab-data"
PAIR = ("fx3", "original")
TIMES = (50, 100, 250, 500)
OPENINGS = 250
OPENING_PLIES = 12
SHARDS = 20
CAP = 320
SEED = 28415
BOOTSTRAPS = 20000
MARGIN = 1/(1+10**(10/400))

def key(fen):return " ".join(fen.split()[:4])
def provenance(root):
    return {**stage3.provenance(root),"stage3Assessment":digest(DATA/"stage3/assessment.json"),
            "stage3Tournament":digest(DATA/"stage3/tournament.json")}

def plan(a):
    # Prior plans must be reconstructed bit-for-bit from their published hashes.
    with tempfile.TemporaryDirectory() as td:
        t=pathlib.Path(td)
        stage2.make_plan(SimpleNamespace(root=a.root,builds=t))
        old2=read(t/"plan.json");hash2=digest(t/"plan.json")
        if hash2!=read(DATA/"stage2/tournament.json")["config"]["planSha256"]:raise ValueError("Stage 2 plan hash")
        stage3.make_plan(SimpleNamespace(root=a.root,builds=t))
        old3=read(t/"plan.json");hash3=digest(t/"plan.json")
        if hash3!=read(DATA/"stage3/tournament.json")["config"]["planSha256"] or hash3!=read(DATA/"stage3/assessment.json")["config"]["planSha256"]:raise ValueError("Stage 3 plan hash")
    pilot=read(DATA/"tournament.json")["config"]["openings"]
    prior=pilot+old2["openings"]+old3["openings"]
    banned_ids={o["id"] for o in prior};banned_fens={key(o["fen"]) for o in prior}
    banned_prefix={key(o["fen"]) for o in old3["openings"]}
    ids=read(DATA/"full/ablation.json")["parts"]["train"]["games"][:]
    random.Random(SEED).shuffle(ids);seen=set();ops=[]
    for gid in ids:
        if gid in banned_ids:continue
        g=read(a.root/"games"/(gid+".json"))
        pg=chess.pgn.read_game(io.StringIO(g["pgn"]))
        if pg is None or pg.errors:raise ValueError("PGN")
        b=pg.board();moves=list(pg.mainline_moves())[:OPENING_PLIES]
        if len(moves)!=OPENING_PLIES:continue
        prefix=None
        for i,x in enumerate(moves):
            b.push(x)
            if i==9:prefix=key(b.fen())
        k=key(b.fen())
        if prefix in banned_prefix or k in banned_fens or k in seen or b.is_game_over(claim_draw=True):continue
        ops.append({"id":gid,"moves":[x.uci() for x in moves],"fen":b.fen()});seen.add(k)
        if len(ops)==OPENINGS:break
    if len(ops)!=OPENINGS:raise ValueError("Insufficient new opening positions")
    write(a.builds/"plan.json",{"schema":"fruitfx-stage4-plan-v1","provenance":provenance(a.root),"seed":SEED,
        "previousPlans":{"stage2":hash2,"stage3":hash3},"openings":ops,"openingPlies":OPENING_PLIES,"times":TIMES,
        "cap":CAP,"pair":PAIR,"shards":SHARDS,"primary":"Equal scheduled games at four time controls; resampling clustered by opening across all controls."})
    print("PLAN",len(ops),"openings",2*len(ops)*len(TIMES),"games",flush=True)

def setup(a):
    p=read(a.builds/"plan.json");m=read(a.builds/"builds.json")
    spec={k:[STAGE3[k][0],list(STAGE3[k][1])] for k in PAIR}
    if p["provenance"]!=provenance(a.root) or m.get("variantSpec")!=spec or set(m["models"])!=set(PAIR):raise ValueError("Frozen protocol mismatch")
    if p["times"]!=list(TIMES) or p["pair"]!=list(PAIR) or p["openingPlies"]!=OPENING_PLIES or p["cap"]!=CAP or len(p["openings"])!=OPENINGS:raise ValueError("Plan protocol")
    cfg={"planSha256":digest(a.builds/"plan.json"),"buildSha256":digest(a.builds/"builds.json"),"provenance":p["provenance"],
         "times":list(TIMES),"cap":CAP,"openingPlies":OPENING_PLIES,"seed":SEED,"runId":a.run_id}
    return p,m,cfg

def play(a):
    p,m,cfg=setup(a);ops=p["openings"][a.shard::SHARDS];ms=a.ms
    if a.smoke:
        ops=ops[:1];cfg={**cfg,"smoke":True};a.ms=10;a.cap=8
    else:a.cap=CAP
    path=a.out/f"match-{ms}-{a.shard}.json";rows=[]
    if path.exists():
        prev=read(path)
        if prev["config"]!=cfg or prev["timeMs"]!=ms or prev["pair"]!=list(PAIR):raise ValueError("Checkpoint mismatch")
        rows=prev["games"]
    done={(r["opening"],r["aWhite"]) for r in rows}
    expected={(o["id"],w) for o in ops for w in (True,False)}
    if len(done)!=len(rows) or not done<=expected:raise ValueError("Checkpoint coverage")
    with ExitStack() as stack:
        ens={k:load_engine(stack,k,a,m) for k in PAIR}
        # Counterbalance ordering of colors by opening index and time control.
        for i,op in enumerate(ops):
            colors=(True,False) if (i+a.shard+TIMES.index(ms))%2==0 else (False,True)
            for white in colors:
                if (op["id"],white) in done:continue
                r=game(ens,op,PAIR,white,a);r["timeMs"]=ms;rows.append(r)
                write(path,{"config":cfg,"timeMs":ms,"pair":PAIR,"games":rows})
                print("MATCH",ms,op["id"],white,r["score"],flush=True)

def elo(p):
    return 400*math.log10(p/(1-p)) if p is not None and 0<p<1 else None

def stats(rows,comparisons=1):
    w=sum(r["score"]==1 for r in rows);d=sum(r["score"]==.5 for r in rows);l=sum(r["score"]==0 for r in rows);u=len(rows)-w-d-l
    n=len(rows);p=(w+.5*d)/(n-u) if n>u else None
    # The same opening (and its two colors at every time) is one cluster, not independent games.
    groups=defaultdict(list)
    for r in rows:groups[r["opening"]].append(r["score"])
    blocks=[]
    for group in groups.values():
        unknown=group.count(None);s=sum(x for x in group if x is not None)
        blocks.append((s,unknown,len(group)))
    rng=random.Random(SEED);resolved=[];low=[];high=[]
    for _ in range(BOOTSTRAPS):
        sample=rng.choices(blocks,k=len(blocks))
        s=sum(x[0] for x in sample);un=sum(x[1] for x in sample);tot=sum(x[2] for x in sample)
        if tot>un:resolved.append(s/(tot-un))
        low.append(s/tot);high.append((s+un)/tot)
    def quant(vals,q):
        return vals[int(q*(len(vals)-1))]
    low.sort();high.sort();resolved.sort();alpha=.05/(2*comparisons)
    ci=[quant(low,alpha),quant(high,1-alpha)]
    resolved_ci=[quant(resolved,.025),quant(resolved,.975)] if resolved else None
    classification="superior" if ci[0]>.5 else "noninferior" if ci[0]>=MARGIN else "inferior" if ci[1]<MARGIN else "inconclusive"
    def nps(k):
        nodes=sum(r["stats"][k]["nodes"] for r in rows);sec=sum(r["stats"][k]["time"] for r in rows)
        return nodes/sec if sec else None
    fx,orig=nps("fx3"),nps("original")
    return {"games":n,"openings":len(blocks),"wins":w,"draws":d,"losses":l,"unresolved":u,"scoreResolved":p,
        "scoreBounds":[(w+.5*d)/n,(w+.5*d+u)/n],"relativeElo":elo(p),"relativeEloCI95":[elo(z) for z in resolved_ci] if resolved_ci else None,
        "conservativeScoreCI":ci,"conservativeEloCI":[elo(z) for z in ci],"marginScore":MARGIN,
        "classification":classification,"npsCandidate":fx,"npsOriginal":orig,"npsChangePct":(fx/orig-1)*100 if fx and orig else None,
        "comparisonFamilySize":comparisons}

def merge(a):
    p,m,cfg=setup(a);ops={o["id"]:o for o in p["openings"]};allrows=[];results=[]
    for ms in TIMES:
        rows=[]
        for i in range(SHARDS):
            d=read(a.out/f"match-{ms}-{i}.json")
            if d["config"]!=cfg or d["pair"]!=list(PAIR) or d["timeMs"]!=ms:raise ValueError("Match provenance")
            expected={(o["id"],w) for o in p["openings"][i::SHARDS] for w in (True,False)}
            if len(d["games"])!=len(expected) or {(r["opening"],r["aWhite"]) for r in d["games"]}!=expected:raise ValueError("Incomplete paired shard")
            for r in d["games"]:
                if r["timeMs"]!=ms or r["moves"][:OPENING_PLIES]!=ops[r["opening"]]["moves"]:raise ValueError("Opening or time mismatch")
                b=chess.Board()
                for u in r["moves"]:b.push_uci(u)
                o=b.outcome(claim_draw=True);score=None if o is None else .5 if o.winner is None else float(o.winner==r["aWhite"])
                if b.fen()!=r["fen"] or r["score"]!=score or len(r["moves"])>CAP+OPENING_PLIES or (o is None and len(r["moves"])!=CAP+OPENING_PLIES):raise ValueError("Game replay")
            rows+=d["games"]
        if len(rows)!=2*OPENINGS:raise ValueError("Control incomplete")
        results.append({"ms":ms,**stats(rows,comparisons=len(TIMES))});allrows+=rows
    if len(allrows)!=2*OPENINGS*len(TIMES):raise ValueError("Tournament incomplete")
    write(a.publish/"tournament.json",{"schema":"fruitfx-stage4-confirmation-v1","config":cfg,"candidate":"fx3","reference":"original",
        "builds":m,"openings":OPENINGS,"primary":stats(allrows),"byTime":results,
        "warning":"Primary: pooled equal scheduled games, 95% opening-cluster bootstrap; per-time intervals conservatively Bonferroni-adjusted across four secondary comparisons. Unresolved worst/best bounds, no adjudication; resolved-only Elo is descriptive. Internal new opening IDs/positions, not external corpus. NPS observational; no FIDE Elo."})
    write(a.out/"stage4-raw.json",{"config":cfg,"plan":p,"pair":PAIR,"games":allrows})
    print("MERGED",len(allrows),flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("mode",choices=["plan","match","merge"])
    p.add_argument("--root",type=pathlib.Path,default=ROOT);p.add_argument("--builds",type=pathlib.Path,required=True)
    p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("work/stage4"));p.add_argument("--publish",type=pathlib.Path,default=DATA/"stage4")
    p.add_argument("--ms",type=int,choices=TIMES,default=100);p.add_argument("--shard",type=int,default=0)
    p.add_argument("--run-id",default="local");p.add_argument("--smoke",action="store_true")
    a=p.parse_args()
    if not 0<=a.shard<SHARDS or a.smoke and a.mode!="match":p.error("Invalid shard or smoke")
    {"plan":plan,"match":play,"merge":merge}[a.mode](a)
