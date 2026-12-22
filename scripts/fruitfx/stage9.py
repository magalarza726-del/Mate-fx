#!/usr/bin/env python3
"""Two-round external study with frozen Single Local, independently reserved ECO families."""
import argparse,hashlib,io,math,pathlib,random,tempfile
from collections import defaultdict,Counter
from contextlib import ExitStack
from types import SimpleNamespace
import chess,chess.pgn
from build import digest
from engine import Fruit
from evaluate import ROOT,read,write,verify_game,terminal,validate_score,compare,num_pair
from tournament import load_engine,game
from stage9_build import SPEC,ARMS,PAIRS,MODULE
from stage9_book import select,SCREEN_N,CONFIRM_N,BOOK_COMMIT
import stage3,stage4,stage7

DATA=ROOT.parent/"fruit-lab-data"
NODES=100000;CAP=320;EVAL_SHARDS=12;SHARDS={"screen":12,"confirm":14};SEED=28420
TIMES={"screen":(100,200),"confirm":(250,500)}
COUNTS={"screen":SCREEN_N,"confirm":CONFIRM_N}
CONFIRM_ALIASES=("original","fx3","final1","final2","combo")

def provenance(root):
    return {**stage7.provenance(root),"stage7Assessment":digest(DATA/"stage7/assessment.json"),"stage7Tournament":digest(DATA/"stage7/tournament.json"),
        "stage8Assessment":digest(DATA/"stage8/assessment.json"),"stage8Tournament":digest(DATA/"stage8/tournament.json")}

def plan(a):
    with tempfile.TemporaryDirectory() as td:
        t=pathlib.Path(td);stage7.plan(SimpleNamespace(root=a.root,builds=t));p=read(t/"plan.json")
        if digest(t/"plan.json")!=read(DATA/"stage7/tournament.json")["config"]["planSha256"]:raise ValueError("Stage7 diagnostic panel provenance")
    book=select(a.root,a.book)
    write(a.builds/"plan.json",{"schema":"fruitfx-stage9-plan-v1","provenance":provenance(a.root),"games":p["games"],"counts":p["counts"],
        "phaseCounts":p["phaseCounts"],"book":book,"times":{k:list(v) for k,v in TIMES.items()},"cap":CAP,"nodes":NODES,"seed":SEED})
    print("PLAN",p["counts"],{k:len(v) for k,v in book["openings"].items()},flush=True)

def setup(a):
    p=read(a.builds/"plan.json")
    manifest="stage9-builds.json" if a.round=="screen" else "confirm-builds.json"
    m=read(a.builds/manifest)
    if p["schema"]!="fruitfx-stage9-plan-v1" or p["provenance"]!=provenance(a.root) or p["seed"]!=SEED or p["nodes"]!=NODES or p["cap"]!=CAP or p["times"]!={k:list(v) for k,v in TIMES.items()} or p["book"]["commit"]!=BOOK_COMMIT:
        raise ValueError("Plan protocol")
    for k,v in COUNTS.items():
        if len(p["book"]["openings"][k])!=v:raise ValueError("Opening coverage")
    if m["fitSha256"]!=digest(a.builds/"fit.json") or m["fitSha256"]!=p["provenance"]["stage5Fit"]:raise ValueError("Fit")
    if a.round=="screen":
        if m["variantSpec"]!=SPEC or set(m["models"])!=set(SPEC):raise ValueError("Screen models")
        sel=None
    else:
        sel=read(a.builds/"selection.json")
        if m["selectionSha256"]!=digest(a.builds/"selection.json") or sel["planSha256"]!=digest(a.builds/"plan.json") or set(m["models"])!={"single_local","original","fx3","combo",*sel["selected"]}:raise ValueError("Confirm selection")
        if sel["screenBuildSha256"]!=digest(a.builds/"stage9-builds.json"):raise ValueError("Screen provenance")
    cfg={"round":a.round,"runId":a.run_id,"planSha256":digest(a.builds/"plan.json"),"buildSha256":digest(a.builds/manifest),
        "fitSha256":m["fitSha256"],"provenance":p["provenance"],"times":list(TIMES[a.round]),"nodes":NODES,"cap":CAP,
        "externalBook":{k:v for k,v in p["book"].items() if k!="openings"},"seed":SEED}
    if sel:cfg["selectionSha256"]=m["selectionSha256"]
    return p,m,cfg

def aliases(a):
    if a.round=="screen":return {k:k for k in PAIRS}
    sel=read(a.builds/"selection.json")
    return {**{k:k for k in ("original","fx3","combo")},"final1":sel["selected"][0],"final2":sel["selected"][1]}

def evaluate(a):
    p,m,cfg=setup(a);manifest=read(a.root/"manifest.json");entries={g["id"]:g for g in manifest["games"]}
    jobs=p["games"][a.shard::EVAL_SHARDS]
    if a.smoke:jobs=jobs[:1];cfg={**cfg,"smoke":True}
    for k in m["models"]:
        if digest(a.builds/m["models"][k]["binary"])!=m["models"][k]["sha256"]:raise ValueError("Binary hash")
    with ExitStack() as stack:
        engines={k:stack.enter_context(Fruit(a.builds/m["models"][k]["binary"])) for k in m["models"]}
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
                material_counts=[len(b.pieces(t,True))-len(b.pieces(t,False)) for t in range(1,6)]
                material_counts.append(int(len(b.pieces(chess.BISHOP,True))>=2)-int(len(b.pieces(chess.BISHOP,False))>=2))
                for k,eng in engines.items():
                    eng.position(b);s=eng.static(b,position=False)
                    meta=m["complexity"].get(k)
                    if meta is not None and "material" in s["terms"]:
                        expected=sum(x*y for x,y in zip(material_counts,meta["material"]))
                        if s["terms"]["material"]!=[expected,0]:
                            raise ValueError("Material trace mismatch "+k)
                    if meta is not None and s.get("draw")==[16,16] and s.get("cp") is not None and len(s["terms"])==7:
                        if any(t[1]!=0 for t in s["terms"].values()):raise ValueError("Unexpected endgame channel "+k)
                        op=sum(t[0] for t in s["terms"].values())
                        if abs(op)<20000 and s["cp"]!=op:raise ValueError("Single trace mismatch "+k)
                    result=eng.search(b,nodes=NODES,position=False);validate_score(b,result,NODES)
                    scores[k]={**result,"staticCp":s["cp"],"staticTerms":s["terms"]}
                rows.append({**spec,"reference":{"cp":r["cp"],"mate":r["mate"]},"scores":scores})
            if len(rows)!=len(selected):raise ValueError("Incomplete game")
            write(path,{"id":e["id"],"split":e["split"],"sourceSha256":sha,"config":cfg,"rows":rows})
            print("EVAL",a.shard,e["id"],len(rows),flush=True)

def summarize(groups,models):
    rows=[(gid,r) for gid,g in groups.items() for r in g]
    common=[(gid,r) for gid,r in rows if all(num_pair(r["reference"],s) for s in r["scores"].values())]
    static_common=[(gid,r) for gid,r in rows if r["reference"]["cp"] is not None and all(s["staticCp"] is not None for s in r["scores"].values())]
    res={}
    for k in models:
        pairs=[(r["reference"]["cp"],r["scores"][k]["cp"]) for _,r in common]
        blocks=defaultdict(lambda:[0.,0]);moves=0;same=0;counts=Counter()
        for gid,r in common:
            ref=r["reference"]["cp"];s=r["scores"][k]["cp"];fx=r["scores"]["single_local"]["cp"]
            blocks[gid][0]+=(abs(ref-s)-abs(ref-fx))/100;blocks[gid][1]+=1
        for _,r in rows:
            s=r["scores"][k];base=r["scores"]["single_local"];ref=r["reference"]
            moves+=bool(base["move"] and s["move"]);same+=bool(base["move"] and base["move"]==s["move"])
            counts["referenceMates"]+=ref["mate"] is not None;counts["engineMates"]+=s["mate"] is not None
            counts["matchedMateSign"]+=ref["mate"] is not None and s["mate"] is not None and (ref["mate"]>0)==(s["mate"]>0)
        res[k]={"againstStockfish":compare(pairs),"staticAgainstStockfish":compare([(r["reference"]["cp"],r["scores"][k]["staticCp"]) for _,r in static_common]),
            "deltaMaeVsSingleCI95":stage3.bootstrap_delta(blocks),"sameMove":same,"moveCompared":moves,
            "byPhase":{ph:compare([(r["reference"]["cp"],r["scores"][k]["cp"]) for _,r in common if r["phase"]==ph]) for ph in ("opening","middle","end")},**counts}
    return {"games":len(groups),"positions":len(rows),"commonNumeric":len(common),"commonStatic":len(static_common),"metrics":res}

def merge_eval(a):
    p,m,cfg=setup(a);groups=defaultdict(dict);raw=[]
    for e in p["games"]:
        f=a.out/"positions"/(e["id"]+".json");d=read(f)
        if d["config"]!=cfg or d["id"]!=e["id"] or d["split"]!=e["split"] or d["sourceSha256"]!=digest(a.root/"games"/f.name):raise ValueError("Provenance mismatch")
        if [{k:r[k] for k in ("ply","fen","phase","bucket")} for r in d["rows"]]!=e["positions"]:raise ValueError("Coverage")
        for r in d["rows"]:
            if set(r["scores"])!=set(m["models"]):raise ValueError("Model coverage")
            for k,s in r["scores"].items():
                validate_score(chess.Board(r["fen"]),s,NODES)
        groups[e["split"]][e["id"]]=d["rows"];raw.append({"id":e["id"],"split":e["split"],"rows":d["rows"]})
    write(a.publish/(a.round+"-assessment.json"),{"schema":"fruitfx-stage9-assessment-v1","config":cfg,"variants":m["variantSpec"],"complexity":m["complexity"],"splits":{s:summarize(g,m["models"]) for s,g in groups.items()},
        "warning":"Same internal stage-7 panel for aligned diagnostic comparison; no training or selection on panel errors. External opening tournament is separate."})
    write(a.out/(a.round+"-assessment-raw.json"),{"config":cfg,"plan":p,"games":raw})

def play(a):
    p,m,cfg=setup(a);ops=p["book"]["openings"][a.round][a.shard::SHARDS[a.round]]
    pair=(aliases(a)[a.candidate],"single_local");ms=a.ms
    if a.smoke:ops=ops[:1];cfg={**cfg,"smoke":True}
    a.ms=10 if a.smoke else ms;a.cap=8 if a.smoke else CAP
    path=a.out/f"match-{a.candidate}-{ms}-{a.shard}.json";rows=[]
    if path.exists():
        d=read(path)
        if d["config"]!=cfg or d["pair"]!=list(pair) or d["timeMs"]!=ms:raise ValueError("Checkpoint")
        rows=d["games"]
    expected={(o["id"],w) for o in ops for w in (True,False)}
    done={(r["opening"],r["aWhite"]) for r in rows}
    if len(done)!=len(rows) or not done<=expected:raise ValueError("Checkpoint coverage")
    with ExitStack() as stack:
        engines={k:load_engine(stack,k,a,m) for k in pair}
        for i,op in enumerate(ops):
            for white in ((True,False) if (a.shard+i+TIMES[a.round].index(ms))%2==0 else (False,True)):
                if (op["id"],white) in done:continue
                r=game(engines,op,pair,white,a);r["timeMs"]=ms;r["eco"]=op["eco"];rows.append(r)
                write(path,{"config":cfg,"pair":pair,"timeMs":ms,"games":rows})
                print("MATCH",a.round,pair,ms,op["id"],white,r["score"],flush=True)

def statistics(rows,k,comparisons):
    # ECO groups, not individual games, are the bootstrap clusters.
    converted=[{**r,"opening":r["eco"],"stats":{"fx3":r["stats"][k],"original":r["stats"]["single_local"]}} for r in rows]
    d=stage4.stats(converted,comparisons=comparisons);d["ecoClusters"]=d["openings"];d["openings"]=len({r["opening"] for r in rows})
    return d

def merge_matches(a):
    p,m,cfg=setup(a);openings=p["book"]["openings"][a.round];ops={o["id"]:o for o in openings};results=[];raw={}
    mapped=aliases(a)
    for alias,k in mapped.items():
        rows=[]
        for ms in TIMES[a.round]:
            for i in range(SHARDS[a.round]):
                d=read(a.out/f"match-{alias}-{ms}-{i}.json")
                if d["config"]!=cfg or d["pair"]!=[k,"single_local"] or d["timeMs"]!=ms:raise ValueError("Provenance")
                expected={(o["id"],w) for o in openings[i::SHARDS[a.round]] for w in (True,False)}
                if len(d["games"])!=len(expected) or {(r["opening"],r["aWhite"]) for r in d["games"]}!=expected:raise ValueError("Coverage")
                for r in d["games"]:
                    op=ops[r["opening"]];n=len(op["moves"])
                    if r["timeMs"]!=ms or r["eco"]!=op["eco"] or r["moves"][:n]!=op["moves"]:raise ValueError("Opening/time")
                    b=chess.Board()
                    for u in r["moves"]:b.push_uci(u)
                    o=b.outcome(claim_draw=True);v=None if o is None else .5 if o.winner is None else float(o.winner==r["aWhite"])
                    if b.fen()!=r["fen"] or r["score"]!=v or (o is None and len(r["moves"])!=n+CAP):raise ValueError("Replay")
                rows+=d["games"]
        results.append({"candidate":k,"alias":alias,**statistics(rows,k,len(mapped)),
            "byTime":{str(ms):statistics([r for r in rows if r["timeMs"]==ms],k,len(mapped)*len(TIMES[a.round])) for ms in TIMES[a.round]}})
        raw[k]=rows
    dest=a.publish/(a.round+"-tournament.json")
    write(dest,{"schema":"fruitfx-stage9-tournament-v1","config":cfg,"variants":m["variantSpec"],"complexity":m["complexity"],
        "reference":"single_local","openings":len(openings),"ecoClusters":len({o["eco"] for o in openings}),"results":results,
        "warning":"Elo relativo a Single Local, no Elo absoluto. Colores y ritmos emparejados; clúster ECO e IC conservador ajustado. Los candidatos de confirmación se eligieron solo en el cribado."})
    write(a.out/(a.round+"-tournament-raw.json"),{"config":cfg,"plan":p,"games":raw})
    if a.round=="screen":
        ranked=sorted([r for r in results if r["candidate"] in ARMS],key=lambda r:(r["classification"]=="inferior",-r["relativeElo"] if r["relativeElo"] is not None else float("inf"),r["candidate"]))
        chosen=[]
        for r in ranked:
            if MODULE[r["candidate"]] not in {MODULE[z["candidate"]] for z in chosen}:chosen.append(r)
            if len(chosen)==2:break
        if len(chosen)!=2:raise ValueError("Missing distinct modules")
        write(a.publish/"selection.json",{"schema":"fruitfx-stage9-selection-v1","planSha256":cfg["planSha256"],"screenBuildSha256":cfg["buildSha256"],
            "screenTournamentSha256":digest(dest),"selected":[r["candidate"] for r in chosen],"screenClassification":[r["classification"] for r in chosen],
            "rule":"Prefer not classified inferior; rank by Elo point estimate, then ID; select two distinct modules. Confirmation independent; combo exploratory even when screen uncertain."})

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("mode",choices=["plan","evaluate","merge-eval","match","merge-matches"])
    p.add_argument("--root",type=pathlib.Path,default=ROOT);p.add_argument("--builds",type=pathlib.Path,required=True);p.add_argument("--book",type=pathlib.Path)
    p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("work/stage9"));p.add_argument("--publish",type=pathlib.Path,default=DATA/"stage9")
    p.add_argument("--round",choices=TIMES,default="screen");p.add_argument("--shard",type=int,default=0);p.add_argument("--candidate",default="sl3")
    p.add_argument("--ms",type=int);p.add_argument("--run-id",default="local");p.add_argument("--smoke",action="store_true");a=p.parse_args()
    if a.ms is None:a.ms=TIMES[a.round][0]
    if a.mode=="plan" and a.book is None:p.error("Book required")
    if a.mode=="match" and (a.ms not in TIMES[a.round] or not 0<=a.shard<SHARDS[a.round] or a.candidate not in (PAIRS if a.round=="screen" else CONFIRM_ALIASES)):p.error("Match configuration")
    if a.mode=="evaluate" and not 0<=a.shard<EVAL_SHARDS:p.error("Evaluation shard")
    if a.smoke and a.mode not in ("evaluate","match"):p.error("Smoke")
    {"plan":plan,"evaluate":evaluate,"merge-eval":merge_eval,"match":play,"merge-matches":merge_matches}[a.mode](a)
