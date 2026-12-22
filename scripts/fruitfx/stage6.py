#!/usr/bin/env python3
"""Stage 6: frozen combination screening and discrete phase rules."""
import argparse,hashlib,io,itertools,math,pathlib,random,tempfile
from collections import defaultdict,Counter
from contextlib import ExitStack
from types import SimpleNamespace
import chess,chess.pgn
from build import digest
from engine import Fruit
from evaluate import ROOT,read,write,verify_game,terminal,validate_score,compare,num_pair
from tournament import load_engine,game,outcome
from stage6_build import SPEC, FLAGS
import stage2,stage3,stage4,stage5

DATA=ROOT.parent/"fruit-lab-data";MODELS=tuple(SPEC);CANDIDATES=tuple(k for k in MODELS if k!="fx3")
NODES=100000;MS=100;CAP=320;OPENINGS=100;OPENING_PLIES=16;EVAL_SHARDS=12;MATCH_SHARDS=5;SEED=28417

def provenance(root):return {**stage5.provenance(root),"stage5Assessment":digest(DATA/"stage5/assessment.json"),"stage5Tournament":digest(DATA/"stage5/tournament.json"),"stage5Fit":digest(DATA/"stage5/fit.json")}
def plan(a):
    with tempfile.TemporaryDirectory() as td:
        t=pathlib.Path(td);prior=[]
        for stage in (stage2,stage3,stage4,stage5):
            (stage.plan if stage in (stage4,stage5) else stage.make_plan)(SimpleNamespace(root=a.root,builds=t))
            d=read(t/"plan.json")
            label="stage"+str((stage2,stage3,stage4,stage5).index(stage)+2)
            if digest(t/"plan.json")!=read(DATA/label/"tournament.json")["config"]["planSha256"]:raise ValueError("Prior plan mismatch "+label)
            prior+=d["openings"]
            if stage is stage2:panel=d["games"];counts=d["counts"]
            if stage is stage5:last=d["openings"]
    prior+=read(DATA/"tournament.json")["config"]["openings"]
    banned_ids={o["id"] for o in prior};banned_fens={stage4.key(o["fen"]) for o in prior}
    banned_prefix={stage4.key(o["fen"]) for o in last}
    parts=read(DATA/"full/ablation.json")["parts"];ids=parts["validation"]["games"]+parts["test"]["games"];random.Random(SEED).shuffle(ids)
    seen=set();ops=[]
    for gid in ids:
        if gid in banned_ids:continue
        g=read(a.root/"games"/(gid+".json"));pg=chess.pgn.read_game(io.StringIO(g["pgn"]))
        if pg is None or pg.errors:raise ValueError("PGN")
        b=pg.board();moves=list(pg.mainline_moves())[:OPENING_PLIES]
        if len(moves)!=OPENING_PLIES:continue
        prefix=None
        for i,x in enumerate(moves):
            b.push(x)
            if i==13:prefix=stage4.key(b.fen())
        k=stage4.key(b.fen())
        if prefix in banned_prefix or k in banned_fens or k in seen or b.is_game_over(claim_draw=True):continue
        ops.append({"id":gid,"moves":[x.uci() for x in moves],"fen":b.fen()});seen.add(k)
        if len(ops)==OPENINGS:break
    if len(ops)!=OPENINGS:raise ValueError("Insufficient new tournament openings")
    write(a.builds/"plan.json",{"schema":"fruitfx-stage6-plan-v1","provenance":provenance(a.root),"games":panel,"counts":counts,
        "openings":ops,"openingPlies":OPENING_PLIES,"seed":SEED,"nodes":NODES,"ms":MS,"cap":CAP})
    print("PLAN",counts,len(ops),"openings",len(CANDIDATES)*2*len(ops),"games",flush=True)

def setup(a):
    p=read(a.builds/"plan.json");m=read(a.builds/"stage6-builds.json");fit=read(a.builds/"fit.json")
    if p["provenance"]!=provenance(a.root) or m["variantSpec"]!=SPEC or m["flags"]!={k:list(v) for k,v in FLAGS.items()} or m["fitSha256"]!=digest(a.builds/"fit.json") or m["fitSha256"]!=p["provenance"]["stage5Fit"]:raise ValueError("Provenance")
    prev=read(DATA/"stage4/tournament.json")["builds"]["models"]
    for k in ("original","fx3"):
        if m["models"][k]["sourceSha256"]!=prev[k]["sourceSha256"]:raise ValueError("Frozen control differs "+k)
    cfg={"planSha256":digest(a.builds/"plan.json"),"buildSha256":digest(a.builds/"stage6-builds.json"),"fitSha256":m["fitSha256"],
         "provenance":p["provenance"],"nodes":NODES,"ms":MS,"cap":CAP,"openingPlies":OPENING_PLIES,"seed":SEED,"runId":a.run_id}
    return p,m,fit,cfg

def evaluate(a):
    p,m,_,cfg=setup(a);manifest=read(a.root/"manifest.json");entries={g["id"]:g for g in manifest["games"]}
    jobs=p["games"][a.shard::EVAL_SHARDS]
    if a.smoke:jobs=jobs[:1];cfg={**cfg,"smoke":True}
    for k in MODELS:
        if digest(a.builds/m["models"][k]["binary"])!=m["models"][k]["sha256"]:raise ValueError("Binary hash")
    with ExitStack() as stack:
        engines={k:stack.enter_context(Fruit(a.builds/m["models"][k]["binary"])) for k in MODELS}
        for e in jobs:
            path=a.out/"positions"/(e["id"]+".json");src=a.root/"games"/path.name;sha=digest(src)
            if path.exists():
                d=read(path)
                if d["config"]!=cfg or d["sourceSha256"]!=sha or len(d["rows"])!=len(e["positions"]):raise ValueError("Checkpoint")
                continue
            selected={r["ply"]:r for r in e["positions"]};rows=[]
            for b,r in verify_game(entries[e["id"]],read(src),manifest):
                if r["ply"] not in selected:continue
                spec=selected[r["ply"]]
                if spec["fen"]!=r["fen"] or terminal(b):raise ValueError("Plan mismatch")
                scores={}
                for k,eng in engines.items():
                    eng.position(b);s=eng.static(b,position=False)
                    if FLAGS[k][-1]!="continuous" and s.get("draw")==[16,16] and s.get("cp") is not None and len(s["terms"])==7:
                        op=sum(t[0] for t in s["terms"].values());eg=sum(t[1] for t in s["terms"].values());ph=s["phase"]
                        wanted=(op if ph<128 else eg) if FLAGS[k][-1]=="two" else (op if ph<64 else int((op+eg)/2) if ph<192 else eg)
                        if abs(wanted)<20000 and s["cp"]!=wanted:raise ValueError("Discrete phase trace mismatch")
                    result=eng.search(b,nodes=NODES,position=False);validate_score(b,result,NODES)
                    scores[k]={**result,"staticCp":s["cp"],"staticTerms":s["terms"]}
                rows.append({**spec,"reference":{"cp":r["cp"],"mate":r["mate"]},"scores":scores})
            if len(rows)!=len(selected):raise ValueError("Incomplete game")
            write(path,{"id":e["id"],"split":e["split"],"sourceSha256":sha,"config":cfg,"rows":rows})
            print("EVAL",a.shard,e["id"],len(rows),flush=True)

def summarize(groups):
    rows=[(gid,r) for gid,g in groups.items() for r in g]
    common=[(gid,r) for gid,r in rows if all(num_pair(r["reference"],s) for s in r["scores"].values())]
    static_common=[(gid,r) for gid,r in rows if r["reference"]["cp"] is not None and all(s["staticCp"] is not None for s in r["scores"].values())]
    res={}
    for k in MODELS:
        pairs=[(r["reference"]["cp"],r["scores"][k]["cp"]) for _,r in common]
        blocks=defaultdict(lambda:[0.,0]);moves=0;same=0;counts=Counter()
        for gid,r in common:
            ref=r["reference"]["cp"];s=r["scores"][k]["cp"];fx=r["scores"]["fx3"]["cp"]
            blocks[gid][0]+=(abs(ref-s)-abs(ref-fx))/100;blocks[gid][1]+=1
        for _,r in rows:
            s=r["scores"][k];base=r["scores"]["fx3"];ref=r["reference"]
            moves+=bool(base["move"] and s["move"]);same+=bool(base["move"] and base["move"]==s["move"])
            counts["referenceMates"]+=ref["mate"] is not None;counts["engineMates"]+=s["mate"] is not None
            counts["matchedMateSign"]+=ref["mate"] is not None and s["mate"] is not None and (ref["mate"]>0)==(s["mate"]>0)
        res[k]={"againstStockfish":compare(pairs),"staticAgainstStockfish":compare([(r["reference"]["cp"],r["scores"][k]["staticCp"]) for _,r in static_common]),
            "deltaMaeVsFx3CI95":stage3.bootstrap_delta(blocks),"sameMove":same,"moveCompared":moves,
            "byPhase":{ph:compare([(r["reference"]["cp"],r["scores"][k]["cp"]) for _,r in common if r["phase"]==ph]) for ph in ("opening","middle","end")},**counts}
    return {"games":len(groups),"positions":len(rows),"commonNumeric":len(common),"commonStatic":len(static_common),"metrics":res}

def merge_eval(a):
    p,m,fit,cfg=setup(a);groups=defaultdict(dict);raw=[]
    for e in p["games"]:
        f=a.out/"positions"/(e["id"]+".json");d=read(f)
        if d["config"]!=cfg or d["id"]!=e["id"] or d["split"]!=e["split"] or d["sourceSha256"]!=digest(a.root/"games"/f.name):raise ValueError("Provenance mismatch")
        if [{k:r[k] for k in ("ply","fen","phase","bucket")} for r in d["rows"]]!=e["positions"]:raise ValueError("Coverage")
        for r in d["rows"]:
            if set(r["scores"])!=set(MODELS):raise ValueError("Model coverage")
            for k,s in r["scores"].items():
                validate_score(chess.Board(r["fen"]),s,NODES)
        groups[e["split"]][e["id"]]=d["rows"];raw.append({"id":e["id"],"split":e["split"],"rows":d["rows"]})
    write(a.publish/"assessment.json",{"schema":"fruitfx-stage6-assessment-v1","config":cfg,"variants":SPEC,"splits":{s:summarize(g) for s,g in groups.items()},
        "warning":"Frozen stage-5 coefficients; no refitting. Fixed-node search on the same internal validation/test panel; common numeric support and mates separated. Exploratory game-cluster intervals. No external validation."})
    write(a.out/"stage6-assessment-raw.json",{"config":cfg,"plan":p,"games":raw})

def play(a):
    p,m,_,cfg=setup(a);ops=p["openings"][a.shard::MATCH_SHARDS];pair=(a.candidate,"fx3")
    if a.smoke:ops=ops[:1];cfg={**cfg,"smoke":True}
    a.ms=10 if a.smoke else MS;a.cap=8 if a.smoke else CAP
    path=a.out/f"match-{a.candidate}-{a.shard}.json";rows=[]
    if path.exists():
        d=read(path)
        if d["config"]!=cfg or d["pair"]!=list(pair):raise ValueError("Checkpoint")
        rows=d["games"]
    done={(r["opening"],r["aWhite"]) for r in rows}
    if len(done)!=len(rows):raise ValueError("Duplicate checkpoint")
    with ExitStack() as stack:
        ens={k:load_engine(stack,k,a,m) for k in pair}
        for op,white in itertools.product(ops,(True,False)):
            if (op["id"],white) in done:continue
            r=game(ens,op,pair,white,a);rows.append(r);write(path,{"config":cfg,"pair":pair,"games":rows})
            print("MATCH",pair,op["id"],white,r["score"],flush=True)

def merge_matches(a):
    p,m,_,cfg=setup(a);ops={o["id"]:o for o in p["openings"]};results=[];raw={}
    for k in CANDIDATES:
        rows=[]
        for i in range(MATCH_SHARDS):
            d=read(a.out/f"match-{k}-{i}.json")
            if d["config"]!=cfg or d["pair"]!=[k,"fx3"]:raise ValueError("Provenance")
            expected={(o["id"],w) for o in p["openings"][i::MATCH_SHARDS] for w in (True,False)}
            if len(d["games"])!=len(expected) or {(r["opening"],r["aWhite"]) for r in d["games"]}!=expected:raise ValueError("Coverage")
            for r in d["games"]:
                if r["moves"][:OPENING_PLIES]!=ops[r["opening"]]["moves"]:raise ValueError("Opening")
                b=chess.Board()
                for u in r["moves"]:b.push_uci(u)
                o=b.outcome(claim_draw=True);v=None if o is None else .5 if o.winner is None else float(o.winner==r["aWhite"])
                if b.fen()!=r["fen"] or r["score"]!=v or (o is None and len(r["moves"])!=OPENING_PLIES+CAP):raise ValueError("Replay")
            rows+=d["games"]
        # Reuse confirmatory bootstrap, but compare 12 exploratory hypotheses vs FX3.
        converted=[]
        for r in rows:
            converted.append({**r,"stats":{"fx3":r["stats"][k],"original":r["stats"]["fx3"]}})
        results.append({"candidate":k,**stage4.stats(converted,comparisons=len(CANDIDATES))})
        raw[k]=rows
    write(a.publish/"tournament.json",{"schema":"fruitfx-stage6-tournament-v1","config":cfg,"variants":SPEC,"reference":"fx3","openings":OPENINGS,"results":results,
         "warning":"Exploratory 100 ms paired matches vs FX3, not absolute Elo. New opening IDs from internal validation/test games, not previously used in tournaments. Conservative opening-cluster intervals adjusted across candidates; no winner declared without further confirmation."})
    write(a.out/"stage6-tournament-raw.json",{"config":cfg,"plan":p,"games":raw})

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("mode",choices=["plan","evaluate","merge-eval","match","merge-matches"])
    p.add_argument("--root",type=pathlib.Path,default=ROOT);p.add_argument("--builds",type=pathlib.Path,required=True)
    p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("work/stage6"));p.add_argument("--publish",type=pathlib.Path,default=DATA/"stage6")
    p.add_argument("--shard",type=int,default=0);p.add_argument("--candidate",choices=CANDIDATES,default="ck_both")
    p.add_argument("--run-id",default="local");p.add_argument("--smoke",action="store_true");a=p.parse_args()
    if a.smoke and a.mode not in ("evaluate","match"):p.error("Smoke")
    if a.mode=="evaluate" and not 0<=a.shard<EVAL_SHARDS or a.mode=="match" and not 0<=a.shard<MATCH_SHARDS:p.error("Shard")
    {"plan":plan,"evaluate":evaluate,"merge-eval":merge_eval,"match":play,"merge-matches":merge_matches}[a.mode](a)
