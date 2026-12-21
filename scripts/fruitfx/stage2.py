#!/usr/bin/env python3
"""Prospectively specified engine ablations: fixed-node accuracy and paired strength."""
import argparse, hashlib, io, itertools, math, pathlib, random, statistics
from collections import Counter, defaultdict
from contextlib import ExitStack
import chess, chess.pgn
from build import STAGE2, digest
from evaluate import ROOT, read, write, verify_game, terminal, validate_score, compare, num_pair
from engine import Fruit
from tournament import load_engine, game, outcome

DATA = ROOT.parent / "fruit-lab-data"
MODELS = tuple(STAGE2)
CANDIDATES = MODELS[1:]
SEED = 28413
NODES = 100000
MS = 100
CAP = 240
EVAL_SHARDS = 12
MATCH_SHARDS = 5
OPENINGS = 100

def key(fen): return " ".join(fen.split()[:4])
def randkey(s): return hashlib.sha256(f"{SEED}:{s}".encode()).hexdigest()
def phase(b):
    n = sum(len(b.pieces(t,c))*w for t,w in [(chess.KNIGHT,1),(chess.BISHOP,1),(chess.ROOK,2),(chess.QUEEN,4)] for c in [True,False])
    return "opening" if n >= 18 else "end" if n <= 6 else "middle"

def provenance(root):
    return {"corpus":digest(root/"manifest.json"),"ablation":digest(DATA/"full/ablation.json"),
            "phase1":digest(DATA/"full/manifest.json"),"pilot":digest(DATA/"tournament.json")}

def make_plan(a):
    m=read(a.root/"manifest.json");entries={g["id"]:g for g in m["games"]}
    study=read(DATA/"full/ablation.json")
    p=provenance(a.root)
    if study["corpusManifestSha256"]!=p["corpus"]:raise ValueError("Study provenance")
    parts={k:v["games"] for k,v in study["parts"].items()}
    all_ids=sum(parts.values(),[])
    if len(all_ids)!=len(set(all_ids)) or set(all_ids)!=set(entries):raise ValueError("Invalid split")
    seen=set();games=[];counts=Counter()
    for split in ("train","validation","test"):
        prior=set(seen);selected=set()
        for gid in sorted(parts[split],key=randkey):
            g=read(a.root/"games"/(gid+".json"))
            if split=="train":
                seen.update(key(r["fen"]) for r in g["positions"]);continue
            buckets=defaultdict(list)
            for b,r in verify_game(entries[gid],g,m):
                k=key(r["fen"]);seen.add(k)
                if k in prior or k in selected or terminal(b):continue
                ph=phase(b);bucket="mate" if r["mate"] is not None else ph
                buckets[bucket].append({"ply":r["ply"],"fen":r["fen"],"phase":ph,"bucket":bucket})
            chosen=[]
            for bucket,rows in sorted(buckets.items()):
                for r in sorted(rows,key=lambda r:randkey(gid+":"+str(r["ply"]))):
                    if key(r["fen"]) in selected:continue
                    chosen.append(r);selected.add(key(r["fen"]));counts[split]+=1
                    if sum(x["bucket"]==bucket for x in chosen)>=(2 if bucket=="mate" else 6):break
            if chosen:games.append({"id":gid,"split":split,"positions":sorted(chosen,key=lambda r:r["ply"])})
    pilot=read(DATA/"tournament.json")["config"]["openings"]
    banned_ids={o["id"] for o in pilot};op_seen={key(o["fen"]) for o in pilot};ops=[]
    ids=parts["train"][:];random.Random(SEED).shuffle(ids)
    for gid in ids:
        if gid in banned_ids:continue
        g=read(a.root/"games"/(gid+".json"));pg=chess.pgn.read_game(io.StringIO(g["pgn"]))
        if pg is None or pg.errors:raise ValueError("PGN")
        b=pg.board();moves=list(pg.mainline_moves())[:6]
        if len(moves)!=6:continue
        for move in moves:b.push(move)
        k=key(b.fen())
        if k in op_seen or b.is_game_over(claim_draw=True):continue
        ops.append({"id":gid,"moves":[x.uci() for x in moves],"fen":b.fen()});op_seen.add(k)
        if len(ops)==OPENINGS:break
    if len(ops)!=OPENINGS or not all(counts[s]>0 for s in ("validation","test")):raise ValueError("Sample too small")
    write(a.builds/"plan.json",{"schema":"fruitfx-stage2-plan-v1","provenance":p,"seed":SEED,"games":games,"counts":dict(counts),"openings":ops,
                               "sampling":"Up to six numeric positions per material phase per game, plus two reference mates; FEN4 disjoint from train and earlier split; nonterminal."})
    print("PLAN",len(games),dict(counts),len(ops),flush=True)

def setup(a):
    p=read(a.builds/"plan.json");m=read(a.builds/"builds.json")
    if p["provenance"]!=provenance(a.root) or m.get("variantSpec")!={k:[b,list(o)] for k,(b,o) in STAGE2.items()}:raise ValueError("Frozen protocol mismatch")
    cfg={"planSha256":digest(a.builds/"plan.json"),"buildSha256":digest(a.builds/"builds.json"),"provenance":p["provenance"],"nodes":NODES,"ms":MS,"cap":CAP,"seed":SEED,"runId":a.run_id}
    return p,m,cfg

def eval_shard(a):
    p,m,cfg=setup(a);entries={g["id"]:g for g in read(a.root/"manifest.json")["games"]};manifest=read(a.root/"manifest.json")
    for k in MODELS:
        if digest(a.builds/m["models"][k]["binary"])!=m["models"][k]["sha256"]:raise ValueError("Binary hash")
    jobs=p["games"][a.shard::EVAL_SHARDS]
    if a.smoke:jobs=jobs[:1]
    with ExitStack() as stack:
        engines={k:stack.enter_context(Fruit(a.builds/m["models"][k]["binary"])) for k in MODELS}
        for e in jobs:
            f=a.out/"positions"/(e["id"]+".json");source=a.root/"games"/f.name;sha=digest(source)
            if f.exists():
                d=read(f)
                if d["config"]!=cfg or d["sourceSha256"]!=sha or len(d["rows"])!=len(e["positions"]):raise ValueError("Checkpoint mismatch")
                continue
            selected={r["ply"]:r for r in e["positions"]};rows=[]
            for b,r in verify_game(entries[e["id"]],read(source),manifest):
                if r["ply"] not in selected:continue
                spec=selected[r["ply"]]
                if spec["fen"]!=r["fen"] or terminal(b):raise ValueError("Plan position")
                scores={}
                for k,eng in engines.items():
                    eng.position(b);s=eng.static(b,position=False)
                    for term in STAGE2[k][1]:
                        if term in s["terms"] and s["terms"][term]!=[0,0]:raise ValueError("Ablation failed "+k+" "+term)
                    result=eng.search(b,nodes=NODES,position=False);validate_score(b,result,NODES)
                    scores[k]={**result,"staticCp":s["cp"],"staticTerms":s["terms"]}
                rows.append({**spec,"reference":{"cp":r["cp"],"mate":r["mate"]},"scores":scores})
            if len(rows)!=len(selected):raise ValueError("Incomplete game")
            write(f,{"id":e["id"],"split":e["split"],"sourceSha256":sha,"config":cfg,"rows":rows})
            print("EVAL",a.shard,e["id"],len(rows),flush=True)

def bootstrap_delta(groups):
    blocks=list(groups.values());rng=random.Random(SEED);vals=[]
    if not blocks:return None
    for _ in range(3000):
        sample=rng.choices(blocks,k=len(blocks));vals.append(sum(v[0] for v in sample)/sum(v[1] for v in sample))
    vals.sort();return [vals[int(.025*(len(vals)-1))],vals[int(.975*(len(vals)-1))]]

def summarize(groups):
    rows=[(gid,r) for gid,grows in groups.items() for r in grows]
    common=[(gid,r) for gid,r in rows if all(num_pair(r["reference"],s) for s in r["scores"].values())]
    out={}
    for k in MODELS:
        pairs=[(r["reference"]["cp"],r["scores"][k]["cp"]) for _,r in common]
        counts=Counter();blocks=defaultdict(lambda:[0.,0]);moves=0;same=0
        for gid,r in common:
            ref=r["reference"]["cp"];s=r["scores"][k]["cp"];base=r["scores"]["original"]["cp"]
            blocks[gid][0]+=(abs(ref-s)-abs(ref-base))/100;blocks[gid][1]+=1
        for _,r in rows:
            s=r["scores"][k];base=r["scores"]["original"];ref=r["reference"]
            counts["referenceMates"]+=ref["mate"] is not None;counts["engineMates"]+=s["mate"] is not None
            counts["matchedMateSign"]+=ref["mate"] is not None and s["mate"] is not None and (ref["mate"]>0)==(s["mate"]>0)
            moves+=bool(base["move"] and s["move"]);same+=bool(base["move"] and s["move"]==base["move"])
        out[k]={"againstStockfish":compare(pairs),"maeDeltaCI95":bootstrap_delta(blocks),"sameMove":same,"moveCompared":moves,
                "byPhase":{ph:compare([(r["reference"]["cp"],r["scores"][k]["cp"]) for _,r in common if r["phase"]==ph]) for ph in ("opening","middle","end")},**counts}
    return {"games":len(groups),"positions":len(rows),"commonNumeric":len(common),"metrics":out}

def merge_eval(a):
    p,m,cfg=setup(a);groups=defaultdict(dict);raw=[]
    for e in p["games"]:
        f=a.out/"positions"/(e["id"]+".json");d=read(f)
        if d["config"]!=cfg or d["id"]!=e["id"] or d["split"]!=e["split"] or d["sourceSha256"]!=digest(a.root/"games"/f.name):raise ValueError("Provenance mismatch")
        if [{k:r[k] for k in ("ply","fen","phase","bucket")} for r in d["rows"]]!=e["positions"]:raise ValueError("Plan mismatch")
        for r in d["rows"]:
            if set(r["scores"])!=set(MODELS):raise ValueError("Models missing")
            for k,s in r["scores"].items():validate_score(chess.Board(r["fen"]),s,NODES)
        groups[e["split"]][e["id"]]=d["rows"]
        raw.append({"id":e["id"],"split":e["split"],"rows":d["rows"]})
    dest=a.publish
    write(dest/"assessment.json",{"schema":"fruitfx-stage2-assessment-v1","config":cfg,"variants":m["variantSpec"],"sampling":p["sampling"],
                                 "splits":{s:summarize(g) for s,g in groups.items()},
                                 "warning":"Internal reused corpus, not external confirmation; common numeric support excludes bounds/mates; game-cluster bootstrap is exploratory."})
    write(a.out/"assessment-raw.json",{"config":cfg,"plan":p,"games":raw})

def play(a):
    p,m,cfg=setup(a);pair=(a.candidate,"original");ops=p["openings"][a.shard::MATCH_SHARDS]
    if a.smoke:ops=ops[:1]
    path=a.out/f"match-{a.candidate}-{a.shard}.json";rows=[]
    if path.exists():
        d=read(path)
        if d["config"]!=cfg or d["pair"]!=list(pair):raise ValueError("Match checkpoint")
        rows=d["games"]
    done={(r["opening"],r["aWhite"]) for r in rows}
    a.ms=MS if not a.smoke else 10;a.cap=CAP if not a.smoke else 8
    with ExitStack() as stack:
        ens={k:load_engine(stack,k,a,m) for k in pair}
        for op,white in itertools.product(ops,[True,False]):
            if (op["id"],white) in done:continue
            r=game(ens,op,pair,white,a);rows.append(r);write(path,{"config":cfg,"pair":pair,"games":rows})
            print("MATCH",pair,op["id"],white,r["score"],flush=True)

def conservative(rows):
    blocks=defaultdict(list)
    for r in rows:blocks[r["opening"]].append(r["score"])
    vals=list(blocks.values());rng=random.Random(SEED)
    low=[];high=[]
    # Bonferroni-adjusted paired-opening bootstrap, unresolved games worst/best case.
    for _ in range(10000):
        sample=[s for b in rng.choices(vals,k=len(vals)) for s in b];n=len(sample)
        lo=sum(s for s in sample if s is not None)/n
        low.append(lo);high.append(lo+sample.count(None)/n)
    low.sort();high.sort();alpha=.05/(2*len(CANDIDATES))
    ci=[low[int(alpha*(len(low)-1))],high[int((1-alpha)*(len(high)-1))]]
    margin=1/(1+10**(10/400))
    status="superior" if ci[0]>.5 else "noninferior" if ci[0]>=margin else "inferior" if ci[1]<margin else "inconclusive"
    return {"conservativeScoreCI":ci,"marginScore":margin,"classification":status}

def merge_matches(a):
    p,m,cfg=setup(a);ops={o["id"]:o for o in p["openings"]};results=[]
    for k in CANDIDATES:
        rows=[]
        for i in range(MATCH_SHARDS):
            d=read(a.out/f"match-{k}-{i}.json")
            if d["config"]!=cfg or d["pair"]!=[k,"original"]:raise ValueError("Match provenance")
            expected={(o["id"],w) for o in p["openings"][i::MATCH_SHARDS] for w in [True,False]}
            if len(d["games"])!=len(expected) or {(r["opening"],r["aWhite"]) for r in d["games"]}!=expected:raise ValueError("Missing paired match")
            for r in d["games"]:
                if r["moves"][:6]!=ops[r["opening"]]["moves"]:raise ValueError("Opening")
                b=chess.Board()
                for u in r["moves"]:b.push_uci(u)
                o=b.outcome(claim_draw=True);v=None if o is None else .5 if o.winner is None else float(o.winner==r["aWhite"])
                if r["fen"]!=b.fen() or r["score"]!=v or (o is None and len(r["moves"])!=6+CAP):raise ValueError("Game replay")
            rows+=d["games"]
        def nps(name):
            ns=sum(r["stats"][name]["nodes"] for r in rows);sec=sum(r["stats"][name]["time"] for r in rows)
            return ns/sec if sec else None
        results.append({"candidate":k,**outcome(rows),**conservative(rows),"npsCandidate":nps(k),"npsOriginal":nps("original")})
    write(a.publish/"tournament.json",{"schema":"fruitfx-stage2-tournament-v1","config":cfg,"variants":m["variantSpec"],"openings":len(ops),"results":results,
       "warning":"Relative strength at 100 ms/move only. Paired-opening bootstrap with conservative unresolved bounds and Bonferroni correction; exploratory noninferiority margin −10 Elo. NPS observational."})

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("mode",choices=["plan","evaluate","merge-eval","match","merge-matches"])
    p.add_argument("--root",type=pathlib.Path,default=ROOT)
    p.add_argument("--builds",type=pathlib.Path,required=True)
    p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("work/stage2"))
    p.add_argument("--publish",type=pathlib.Path,default=DATA/"stage2")
    p.add_argument("--shard",type=int,default=0)
    p.add_argument("--candidate",choices=CANDIDATES,default=CANDIDATES[0])
    p.add_argument("--run-id",default="local")
    p.add_argument("--smoke",action="store_true")
    a=p.parse_args()
    if a.smoke and a.mode not in ("evaluate","match"):p.error("Smoke workload only")
    if a.mode=="evaluate" and not 0<=a.shard<EVAL_SHARDS:p.error("Invalid shard")
    if a.mode=="match" and not 0<=a.shard<MATCH_SHARDS:p.error("Invalid shard")
    {"plan":make_plan,"evaluate":eval_shard,"merge-eval":merge_eval,"match":play,"merge-matches":merge_matches}[a.mode](a)
