#!/usr/bin/env python3
"""Confirmation of frozen Single Local without patterns and queen PST."""
import argparse, collections, hashlib, itertools, math, pathlib, random, shutil, statistics
from contextlib import ExitStack
import chess, chess.engine
from build import digest
from evaluate import read,write
from engine import Fruit
from tournament import game,load_engine
from stage15 import static1,measures,replay,paired_estimate,BANDS
from stage10 import reference_valid
from stage17 import signbound,elo

SEED=28439
CONTROL="single_local";CANDIDATE="patterns__pst_q"
CANDIDATES=(CANDIDATE,"patterns","pst_q");MODELS=(CONTROL,*CANDIDATES)
TIMES=(250,500);CAP=320;SHARDS=18;DEC_SHARDS=24
QUOTAS={"samarkand2026":240,"europe2025":60,"reykjavik2025":60}
N=sum(QUOTAS.values())
BUILD_SHA="3e0f7c0bd90daec6353663b0c4525a30c4d7e146fe906bfda57e5a6dfc55c483"
PLAN17_SHA="128fff337ec131431d2b9b52b36ed8148dc4fd1978d17e9ee7eb9d87846639fc"
PLAN9_SHA="1709c11032fd37410c879be5ec9dfdb247025f6acf0c3a6e7b788e5441a1dc59"
PLAN16_SHA="b9c031987ebfd109f2fc7b27546abacbb98699e479070b50a268ed32978193f5"
RAW16_SHA="fceb75533306d6a6cdbce4d41183ff4f31742d67d3a2e47548aaeb298f7ccc1a"
HASHES={"single_local":"b8959d61c50a19ea7052b60e4277348e4d1e5ab565462ab9c52b6789ca159bcb","patterns":"55ed90ab4444c944b75c7c8038cb278c8ccd7430c3cd77a2b1590d8232ae82f6","pst_q":"2b012fa142768ba5c2cdf9fec4660bd4ccfa4f91a4ca9f716345bdbd4502f5fe","patterns__pst_q":"237b8f5e691cbddb5853a1d350489bb2b0dc1fe6228e3be1392f4a06e697deaf"}
DEC_ARMS=tuple(k+"_"+p for k in MODELS for p in ("static1","250ms","500ms"))
def check(ok,msg):
    if not ok:raise ValueError(msg)
def hk(s):return hashlib.sha256(f"{SEED}:{s}".encode()).hexdigest()
def fenkey(fen):return " ".join(fen.split()[:4])
def prepare(a):
    for f,h in [(a.source/"builds.json",BUILD_SHA),(a.source/"plan.json",PLAN17_SHA),(a.book,PLAN9_SHA),(a.fide,PLAN16_SHA),(a.raw,RAW16_SHA)]:check(digest(f)==h,"input SHA "+str(f))
    build=read(a.source/"builds.json");old=read(a.book);p=read(a.fide);raw=read(a.raw)
    check(raw["plan"]==p and len(p["rows"])==3116 and len(raw["rows"])==3116,"reference coverage")
    banned={fenkey(o["fen"]) for l in old["book"]["openings"].values() for o in l}|{fenkey(o["fen"]) for o in read(a.source/"plan.json")["openings"]}|{fenkey(r["fen"]) for r in p["rows"]}
    best={}
    for r in p["rows"]:
        if r["split"]=="train" and (r["game"] not in best or r["ply"]>best[r["game"]]["ply"]):best[r["game"]]=r
    pool=collections.defaultdict(list)
    for gid,r in best.items():
        b=chess.Board();family=None;opts=[]
        for i,u in enumerate(r["history"][:22],1):
            b.push_uci(u)
            if i==6:family=fenkey(b.fen())
            if i not in (14,16,18,20,22):continue
            diff=sum(w*(len(b.pieces(t,True))-len(b.pieces(t,False))) for t,w in ((1,100),(2,325),(3,325),(4,500),(5,1000)))
            if abs(diff)<=100 and not b.is_check() and not b.is_game_over(claim_draw=True) and fenkey(b.fen()) not in banned:
                opts.append({"id":gid,"event":r["eventGroup"],"family":family,"moves":r["history"][:i],"fen":b.fen(),"materialDifferenceCp":diff})
        if opts:pool[r["eventGroup"]].append(sorted(opts,key=lambda x:hk(gid+str(len(x["moves"]))))[0])
    # deterministic cap per six-ply transposition family, maximize diversity first
    counts=collections.Counter();seen=set(banned);ops=[]
    for event,q in QUOTAS.items():
        available=pool[event][:];got=0
        while got<q:
            eligible=[x for x in available if counts[x["family"]]<6 and fenkey(x["fen"]) not in seen]
            check(eligible,"insufficient diverse openings "+event)
            o=min(eligible,key=lambda x:(counts[x["family"]],hk(x["id"])))
            available.remove(o);ops.append(o);seen.add(fenkey(o["fen"]));counts[o["family"]]+=1;got+=1
    ops.sort(key=lambda x:hk(x["id"]))
    check(len(ops)==N==len({o["id"] for o in ops})==len({fenkey(o["fen"]) for o in ops}),"opening coverage")
    refs=[];test={r["id"]:r for r in p["rows"] if r["split"]=="test"}
    for r in raw["rows"]:
        s=r["spec"]
        if s["id"] not in test:continue
        check(s==test[s["id"]] and r["validReference"] and r["config"]["runId"]=="51209688091" and r["config"]["referenceDepth"]==14,"reference provenance")
        b=replay(s);check(reference_valid(r["reference"],[m.uci() for m in b.legal_moves],14),"reference invalid")
        refs.append({"spec":s,"reference":r["reference"]})
    check(len(refs)==1191==len({r["spec"]["id"] for r in refs}),"test coverage")
    ready=a.builds;ready.mkdir(parents=True,exist_ok=True);(ready/"bin").mkdir(exist_ok=True)
    mods={}
    for k in MODELS:
        m=build["models"][k];check(m["sha256"]==HASHES[k] and digest(a.source/m["binary"])==HASHES[k],"model hash "+k)
        f=ready/m["binary"];shutil.copy2(a.source/m["binary"],f);f.chmod(0o755);mods[k]=m
    write(ready/"reference.json",refs)
    write(ready/"builds.json",{"models":mods,"sourceBuildSHA256":BUILD_SHA})
    write(ready/"plan.json",{"schema":"fruitfx-stage18-confirm-v1","seed":SEED,"openings":ops,"families":len(counts),"times":list(TIMES),"cap":CAP,"variants":list(CANDIDATES),"shards":SHARDS,"decisionShards":DEC_SHARDS,"referenceSHA256":digest(ready/"reference.json"),"testPositions":1191,"sourcePlan16SHA256":PLAN16_SHA,"sourcePlan17SHA256":PLAN17_SHA,"sourcePlan9SHA256":PLAN9_SHA,"sourceRaw16SHA256":RAW16_SHA,"marginElo":-10})
    print("PLAN",len(ops),"openings",len(counts),"families",len(refs),"test positions",flush=True)
def setup(a,refs=False):
    p=read(a.builds/"plan.json");m=read(a.builds/"builds.json")
    check(p["schema"]=="fruitfx-stage18-confirm-v1" and p["seed"]==SEED and len(p["openings"])==N and p["times"]==list(TIMES) and p["variants"]==list(CANDIDATES) and p["cap"]==CAP and p["shards"]==SHARDS,"plan")
    check(m["sourceBuildSHA256"]==BUILD_SHA and {k:v["sha256"] for k,v in m["models"].items()}==HASHES,"models")
    if refs:check(digest(a.builds/"reference.json")==p["referenceSHA256"],"reference SHA")
    cfg={"runId":a.run_id,"planSHA256":digest(a.builds/"plan.json"),"buildSHA256":digest(a.builds/"builds.json"),"codeSHA256":digest(pathlib.Path(__file__)),"smoke":a.smoke}
    return p,m,cfg
def match(a):
    p,m,cfg=setup(a);k=a.candidate;t=a.ms;ops=p["openings"][a.shard::SHARDS];pair=(k,CONTROL)
    check(k in CANDIDATES and t in TIMES and 0<=a.shard<SHARDS,"match args")
    a.ms=10 if a.smoke else t;a.cap=8 if a.smoke else CAP
    if a.smoke:ops=ops[:1]
    f=a.out/f"match-{k}-{t}-{a.shard}.json";rows=[]
    if f.exists():
        d=read(f);check(d["config"]==cfg and d["candidate"]==k and d["timeMs"]==t,"checkpoint");rows=d["games"]
    expected={(o["id"],w) for o in ops for w in (True,False)}
    done={(r["opening"],r["aWhite"]) for r in rows};check(len(done)==len(rows) and done<=expected,"checkpoint coverage")
    with ExitStack() as stack:
        ens={n:load_engine(stack,n,a,m) for n in pair}
        for i,o in enumerate(ops):
            for w in ((True,False) if (i+a.shard+TIMES.index(t))%2==0 else (False,True)):
                if (o["id"],w) in done:continue
                r=game(ens,o,pair,w,a);r.update({"family":o["family"],"event":o["event"],"timeMs":t});rows.append(r)
                write(f,{"config":cfg,"candidate":k,"timeMs":t,"games":rows});print("MATCH",k,t,o["id"],w,r["score"],flush=True)
def mean(x):return statistics.mean(x) if x else None
def tournament_stats(rows,familywise=1):
    n=len(rows);w=sum(r["score"]==1 for r in rows);d=sum(r["score"]==.5 for r in rows);l=sum(r["score"]==0 for r in rows);u=n-w-d-l
    p=(w+d*.5)/(n-u) if n>u else None
    by=collections.defaultdict(list)
    for r in rows:by[r["family"]].append(r["score"])
    blocks=[(sum(v for v in x if v is not None),x.count(None),len(x)) for x in by.values()]
    rng=random.Random(SEED);lo=[];hi=[];resolved=[]
    for _ in range(10000):
        sample=rng.choices(blocks,k=len(blocks));s=sum(x[0] for x in sample);un=sum(x[1] for x in sample);tot=sum(x[2] for x in sample)
        if tot>un:resolved.append(s/(tot-un))
        lo.append(s/tot);hi.append((s+un)/tot)
    def q(v,x):return sorted(v)[int(x*(len(v)-1))]
    alpha=.05/(2*familywise);cons=[q(lo,alpha),q(hi,1-alpha)]
    margin=1/(1+10**(10/400))
    cls="superior" if cons[0]>.5 else "noninferior" if cons[0]>=margin else "inferior" if cons[1]<margin else "inconclusive"
    return {"games":n,"wins":w,"draws":d,"losses":l,"unresolved":u,"families":len(by),"relativeElo":elo(p),"scoreResolved":p,"relativeEloCI95":[signbound(q(resolved,.025)),signbound(q(resolved,.975))] if resolved else None,"conservativeEloCI":[signbound(v) for v in cons],"classification":cls,"scoreBounds":[(w+.5*d)/n,(w+.5*d+u)/n],"familywise":familywise}
def merge_match(a):
    p,m,cfg=setup(a);ops={o["id"]:o for o in p["openings"]};raw={};reports={}
    for k in CANDIDATES:
        rows=[]
        for t in TIMES:
            for sh in range(SHARDS):
                f=read(a.out/f"match-{k}-{t}-{sh}.json")
                check(f["config"]==cfg and f["candidate"]==k and f["timeMs"]==t,"match provenance")
                exp={(o["id"],w) for o in p["openings"][sh::SHARDS] for w in (True,False)}
                check(len(f["games"])==len(exp) and {(r["opening"],r["aWhite"]) for r in f["games"]}==exp,"game coverage")
                for r in f["games"]:
                    o=ops[r["opening"]];b=chess.Board();prefix=o["moves"]
                    check(r["family"]==o["family"] and r["event"]==o["event"] and r["timeMs"]==t and r["moves"][:len(prefix)]==prefix,"opening provenance")
                    for u in r["moves"]:b.push_uci(u)
                    z=b.outcome(claim_draw=True);s=None if z is None else .5 if z.winner is None else float(z.winner==r["aWhite"])
                    check(s==r["score"] and b.fen()==r["fen"] and (z is not None or len(r["moves"])==len(prefix)+CAP),"game replay")
                    check(r["termination"]==(z.termination.name if z else "ply-cap"),"termination")
                rows+=f["games"]
        raw[k]=rows
        reports[k]={"pooled":tournament_stats(rows,1 if k==CANDIDATE else 2),"byTime":{str(t):tournament_stats([r for r in rows if r["timeMs"]==t],6) for t in TIMES}}
    write(a.publish/"tournament.json",{"schema":"fruitfx-stage18-tournament-v1","config":cfg,"primary":CANDIDATE,"plan":{k:v for k,v in p.items() if k!="openings"},"games":sum(len(v) for v in raw.values()),"models":reports,"warning":"Confirmación de Elo relativo a Single Local; no Elo FIDE. Aperturas de prefijos train de fase 16, FEN inicial distinta de libros 9/17 y raíces 16. IC conservador por familia de seis semijugadas, sin adjudicación, margen -10 Elo. Candidato primario preespecificado; resultados por tiempo y controles secundarios."})
    write(a.out/"tournament-raw.json",{"config":cfg,"plan":p,"results":raw})
def decision(a):
    p,m,cfg=setup(a,True);rs=read(a.builds/"reference.json")[a.shard::DEC_SHARDS]
    if a.smoke:rs=rs[:1]
    f=a.out/f"decision-{a.shard}.json";out=[]
    if f.exists():
        d=read(f);check(d["config"]==cfg,"decision checkpoint");out=d["rows"]
    done={r["id"] for r in out};check(len(done)==len(out) and done<={r["spec"]["id"] for r in rs},"decision checkpoint coverage")
    with ExitStack() as stack:
        engines={k:load_engine(stack,k,a,m) for k in MODELS}
        static={k:stack.enter_context(Fruit(a.builds/m["models"][k]["binary"])) for k in MODELS}
        for r in rs:
            s=r["spec"]
            if s["id"] in done:continue
            b=replay(s);picks={};tele={}
            for k in sorted(MODELS,key=lambda k:hk(s["id"]+k)):
                picks[k+"_static1"]=static1(static[k],b)
                for t in TIMES:
                    x=engines[k].play(b,chess.engine.Limit(time=.01 if a.smoke else t/1000),game=object(),info=chess.engine.INFO_BASIC)
                    picks[k+"_"+str(t)+"ms"]=x.move.uci()
                    tele[k+"_"+str(t)+"ms"]={q:x.info.get(q) for q in ("depth","nodes","time")}
            check(set(picks)==set(DEC_ARMS) and all(chess.Move.from_uci(u) in b.legal_moves for u in picks.values()),"decision legal")
            out.append({"id":s["id"],"picks":picks,"telemetry":tele})
            write(f,{"config":cfg,"rows":out});print("DECISION",s["id"],flush=True)
def decision_summary(rows):
    out={}
    for arm in ("human",*DEC_ARMS):
        v=[r["metrics"][arm] for r in rows];cp=[q["cp"] for q in v if q["cp"] is not None]
        out[arm]={"positions":len(v),"meanWdlLoss":mean([q["loss"] for q in v]),"meanCpLoss":mean(cp),"cpN":len(cp),"top1":mean([q["top1"] for q in v]),"matesMissed":sum(q["mateMissed"] for q in v)}
    diffs={}
    for model in CANDIDATES:
        for mode in ("static1","250ms","500ms"):
            k=model+"_"+mode;ctrl=CONTROL+"_"+mode
            by=collections.defaultdict(list)
            for r in rows:by[r["spec"]["player"]["id"]].append(r["metrics"][k]["loss"]-r["metrics"][ctrl]["loss"])
            vals=[mean(v) for v in by.values()];rng=random.Random(SEED)
            boots=sorted(mean(rng.choices(vals,k=len(vals))) for _ in range(2000))
            diffs[k]={"delta":mean(vals),"players":len(vals),"ci95":[boots[49],boots[1949]],"sameMove":mean([r["picks"][k]==r["picks"][ctrl] for r in rows])}
    return {"positions":len(rows),"models":out,"pairedVsControl":diffs}
def merge_decision(a):
    p,m,cfg=setup(a,True);refs=read(a.builds/"reference.json");out=[]
    for sh in range(DEC_SHARDS):
        d=read(a.out/f"decision-{sh}.json");check(d["config"]==cfg,"decision provenance")
        rr={r["spec"]["id"]:r for r in refs[sh::DEC_SHARDS]};check(len(d["rows"])==len(rr) and {r["id"] for r in d["rows"]}==set(rr),"decision coverage")
        for q in d["rows"]:
            r={**rr[q["id"]],**q};b=replay(r["spec"]);check(set(r["picks"])==set(DEC_ARMS) and all(chess.Move.from_uci(u) in b.legal_moves for u in r["picks"].values()),"illegal decision")
            r["metrics"]=measures(r);out.append(r)
    check(len(out)==1191,"test total")
    groups={b:[r for r in out if r["spec"]["band"]==b] for b in BANDS}
    panels={"all":decision_summary(out),**{ph:decision_summary([r for r in out if r["spec"]["phase"]==ph]) for ph in ("opening","middle","end")}}
    write(a.publish/"decision.json",{"schema":"fruitfx-stage18-decision-v1","config":cfg,"panels":panels,"equivalence":{k:paired_estimate(groups,k) for k in DEC_ARMS},"warning":"Muestra test de fase 16 reutilizada, no nueva validación humana. Referencia congelada Stockfish 18 Lite profundidad 14, 1191 raíces. Static1 usa sustituto material en jaque no terminal, como fase 15. Equivalencia FIDE descriptiva por pérdida WDL; no Elo competitivo ni fuerza de cálculo mental. IC exploratorios por jugador."})
    write(a.out/"decision-raw.json",{"config":cfg,"rows":out})
def main():
    p=argparse.ArgumentParser();p.add_argument("mode",choices=("prepare","match","decision","merge-match","merge-decision"))
    p.add_argument("--source",type=pathlib.Path,default=pathlib.Path("work/source"));p.add_argument("--book",type=pathlib.Path,default=pathlib.Path("work/book/plan.json"));p.add_argument("--fide",type=pathlib.Path,default=pathlib.Path("work/reference/work/stage16-plan.json"));p.add_argument("--raw",type=pathlib.Path,default=pathlib.Path("work/reference/work/stage16-results/raw.json"))
    p.add_argument("--builds",type=pathlib.Path,default=pathlib.Path("work/ready"));p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("work/stage18"));p.add_argument("--publish",type=pathlib.Path,default=pathlib.Path("assets/lmm/chess/fruit-lab-data/stage18"));p.add_argument("--candidate",choices=CANDIDATES,default=CANDIDATE);p.add_argument("--ms",type=int,choices=TIMES,default=250);p.add_argument("--shard",type=int,default=0);p.add_argument("--run-id",default="local");p.add_argument("--smoke",action="store_true");a=p.parse_args()
    {"prepare":prepare,"match":match,"decision":decision,"merge-match":merge_match,"merge-decision":merge_decision}[a.mode](a)
if __name__=="__main__":main()
