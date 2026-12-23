#!/usr/bin/env python3
"""Single Local frozen component/PST factorial omission study, not absolute Elo."""
import argparse, collections, hashlib, itertools, json, math, pathlib, random, re, shutil, statistics, subprocess
from contextlib import ExitStack
from types import SimpleNamespace
import chess
from build import digest
from engine import Fruit
from evaluate import read, write
from tournament import game, load_engine

SEED=28438
OPENINGS=80
SHARDS=4
MS=100
CAP=320
REFERENCE="single_local"
BASE_SHA="b8959d61c50a19ea7052b60e4277348e4d1e5ab565462ab9c52b6789ca159bcb"
BOOK_SHA="1709c11032fd37410c879be5ec9dfdb247025f6acf0c3a6e7b788e5441a1dc59"
FIDE_SHA="b9c031987ebfd109f2fc7b27546abacbb98699e479070b50a268ed32978193f5"
GROUPS=("material","pst","pawns","activity","king","passer","patterns")
MATRICES=("pst_p","pst_n","pst_q")
FEATURES=GROUPS+MATRICES
MODS={"+".join(x):list(x) for n in (1,2) for x in itertools.combinations(FEATURES,n) if not ("pst" in x and any(k in x for k in MATRICES))}
ARMS={k.replace("+","__"):v for k,v in MODS.items()}
assert len(ARMS)==52
CXX="CXXFLAGS=-std=gnu++98 -pipe -O3 -fno-exceptions -fno-rtti -fno-strict-aliasing"
PATCH={
 "material":"opening += mat_info->opening;",
 "pawns":"opening += pawn_info->opening;",
 "activity":"eval_piece(board,mat_info,pawn_info,&opening,&endgame);",
 "king":"eval_king(board,mat_info,&opening,&endgame);",
 "passer":"eval_passer(board,pawn_info,&opening,&endgame);",
 "patterns":"eval_pattern(board,&opening,&endgame);"
}
TABLE_INDEX={"pst_p":0,"pst_n":1,"pst_q":4}
def key(s): return hashlib.sha256(f"{SEED}:{s}".encode()).hexdigest()
def require(x,msg):
    if not x: raise ValueError(msg)
def table_rows(s):
    m=re.search(r"static const int FxTable\[6\]\[64\] = \{(.*?)\n   \};",s,re.S)
    require(m is not None,"PST anchor")
    rows=[[int(v) for v in x.split(",")] for x in re.findall(r"\{([^{}]+)\}",m.group(1))]
    require(len(rows)==6 and all(len(r)==64 for r in rows),"PST size")
    require(all(not any(rows[i]) for i in (2,3,5)),"unexpected active PST")
    return m,rows
def patch(ev,pst,mods):
    mods=set(mods)
    for x,anchor in PATCH.items():
        if x in mods:
            require(ev.count(anchor)==1,"eval anchor "+x)
            ev=ev.replace(anchor,"/* Stage17 omitted "+x+" score; shared info retained */")
    m,rows=table_rows(pst)
    for x,i in TABLE_INDEX.items():
        if "pst" in mods or x in mods: rows[i]=[0]*64
    if "pst" in mods or mods.intersection(MATRICES):
        body="\n"+",\n".join("{"+",".join(map(str,r))+"}" for r in rows)
        pst=pst[:m.start(1)]+body+pst[m.end(1):]
    return ev,pst
def board_from(s):
    b=chess.Board()
    for u in s["history"]: b.push_uci(u)
    require(b.fen(en_passant="legal")==s["fen"] and len(b.move_stack)==s["ply"],"FIDE replay")
    return b
def openings(base):
    require(digest(base/"plan.json")==BOOK_SHA,"stage9 book hash")
    pool=read(base/"plan.json")["book"]["openings"]["confirm"]
    groups=collections.defaultdict(dict)
    for o in sorted(pool,key=lambda o:key(o["id"])):
        groups[o["eco"][0]].setdefault(o["eco"],o)
    result=[]
    for cat in "ABCDE":
        ops=sorted(groups[cat].values(),key=lambda o:key(o["eco"]))
        require(len(ops)>=OPENINGS//5,"not enough unique ECO for "+cat)
        result.extend(ops[:OPENINGS//5])
    result.sort(key=lambda o:key(o["id"]))
    require(len(result)==OPENINGS==len({o["eco"] for o in result})==len({o["id"] for o in result}),"opening count")
    for o in result:
        b=chess.Board()
        for u in o["moves"]: b.push_uci(u)
        require(b.fen()==o["fen"] and not b.is_game_over(claim_draw=True),"book replay")
    return result
def source(base):
    m=read(base/"stage9-builds.json")["models"][REFERENCE]
    require(m["sha256"]==BASE_SHA and digest(base/m["binary"])==BASE_SHA,"frozen binary")
    src=base/REFERENCE/"src"
    require({f.name:digest(f) for f in sorted(src.glob("*")) if f.suffix in (".cpp",".h")}==m["sourceSha256"],"frozen source")
    return src,m
def build(a):
    src,meta=source(a.base)
    a.builds.mkdir(parents=True,exist_ok=True)
    ops=openings(a.base)
    ev=(src/"eval.cpp").read_text(encoding="latin-1")
    pst=(src/"pst.cpp").read_text(encoding="latin-1")
    _,tables=table_rows(pst)
    write(a.builds/"plan.json",{"schema":"fruitfx-stage17-plan-v1","seed":SEED,"ms":MS,"cap":CAP,"shards":SHARDS,"openings":ops,"variants":ARMS,"baselineSHA256":BASE_SHA,"stage9PlanSHA256":BOOK_SHA,"stage16PlanSHA256":FIDE_SHA,"matrices":tables})
    models={}
    def save(k,binpath,e,p):
        dest=a.builds/"bin"/k
        dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(binpath,dest);dest.chmod(0o755)
        sd=a.builds/"patches"/k;sd.mkdir(parents=True,exist_ok=True)
        (sd/"eval.cpp").write_text(e,encoding="latin-1");(sd/"pst.cpp").write_text(p,encoding="latin-1")
        models[k]={"binary":str(dest.relative_to(a.builds)),"sha256":digest(dest),"omitted":ARMS.get(k,[]),"evalSHA256":digest(sd/"eval.cpp"),"pstSHA256":digest(sd/"pst.cpp")}
    # Preserve the actual Stage9 executable rather than substituting a rebuild.
    save(REFERENCE,a.base/meta["binary"],ev,pst)
    work=a.builds.parent/"compile17"
    if work.exists():shutil.rmtree(work)
    shutil.copytree(src,work)
    # Start from a clean pinned source; reuse unchanged object files only.
    subprocess.run(["make",f"-j{a.jobs}",CXX],cwd=work,check=True,stdout=subprocess.DEVNULL)
    for k,mods in ARMS.items():
        e,p=patch(ev,pst,mods)
        (work/"eval.cpp").write_text(e,encoding="latin-1")
        (work/"pst.cpp").write_text(p,encoding="latin-1")
        for n in ("eval.o","pst.o","fruit"): (work/n).unlink(missing_ok=True)
        subprocess.run(["make",f"-j{a.jobs}",CXX],cwd=work,check=True,stdout=subprocess.DEVNULL)
        save(k,work/"fruit",e,p)
        print("BUILT",k,flush=True)
    write(a.builds/"builds.json",{"schema":"fruitfx-stage17-builds-v1","models":models,"sourceSHA256":meta["sourceSha256"],"planSHA256":digest(a.builds/"plan.json"),"compiler":subprocess.check_output(["g++","--version"],text=True).splitlines()[0]})
def setup(a):
    p=read(a.builds/"plan.json");m=read(a.builds/"builds.json")
    require(p["variants"]==ARMS and p["seed"]==SEED and p["ms"]==MS and p["cap"]==CAP and p["shards"]==SHARDS and len(p["openings"])==OPENINGS,"plan protocol")
    require(m["planSHA256"]==digest(a.builds/"plan.json") and set(m["models"])=={REFERENCE,*ARMS} and m["models"][REFERENCE]["sha256"]==BASE_SHA,"build protocol")
    cfg={"runId":a.run_id,"planSHA256":m["planSHA256"],"buildSHA256":digest(a.builds/"builds.json"),"codeSHA256":digest(pathlib.Path(__file__)),"ms":MS,"cap":CAP,"shards":SHARDS}
    return p,m,cfg
def matrix_terms(b,tables):
    out={}
    for k,i in TABLE_INDEX.items():
        t=i+1
        out[k]=sum(tables[i][sq if c else chess.square_mirror(sq)]*(1 if c else -1) for c in (True,False) for sq in b.pieces(t,c))
    return out
def signed_score(s,mul):
    return max(-29744,min(29744,math.trunc(s*mul[0 if s>=0 else 1]/16)))
def trace(eng,b,tables):
    s=eng.static(b)
    if s["cp"] is None:return None,"in-check"
    if set(s["terms"])!=set(GROUPS):
        require(s.get("draw")==[0,0] and s["cp"]==0,"incomplete trace")
        return None,"draw-shortcut"
    require(all(x[1]==0 for x in s["terms"].values()),"second phase")
    terms={k:v[0] for k,v in s["terms"].items()}
    terms.update(matrix_terms(b,tables))
    require(sum(terms[k] for k in MATRICES)==terms["pst"],"PST independent reconstruction")
    require(signed_score(sum(terms[k] for k in GROUPS),s["draw"])==s["cp"],"baseline trace sum")
    return {"terms":terms,"cp":s["cp"],"draw":s["draw"]},None
def removed(terms,mods):
    return sum(terms[k] for k in mods)
def predict(trace,mods):
    return signed_score(sum(trace["terms"][k] for k in GROUPS)-removed(trace["terms"],mods),trace["draw"])
def weight_summary(rows):
    require(bool(rows),"empty group")
    def mean(v):return statistics.mean(v)
    weights={k:mean([abs(r["terms"][k]) for r in rows]) for k in FEATURES}
    denom=sum(weights[k] for k in GROUPS);md=sum(weights[k] for k in MATRICES)
    info={}
    for k in FEATURES:
        vals=[r["terms"][k] for r in rows]
        info[k]={"meanAbsCp":weights[k],"meanSignedCp":mean(vals),"rmsCp":math.sqrt(mean([v*v for v in vals])),"activationRate":mean([v!=0 for v in vals]),"shareWithinGroup":weights[k]/(denom if k in GROUPS else md) if (denom if k in GROUPS else md) else 0.}
    ablations={}
    for k,mods in ARMS.items():
        delta=[predict(r,mods)-r["cp"] for r in rows]
        ablations[k]={"omitted":mods,"maeCp":mean([abs(v) for v in delta]),"rmseCp":math.sqrt(mean([v*v for v in delta])),"biasCp":mean(delta),"maxAbsCp":max(map(abs,delta)),"signChanged":mean([(r["cp"]>0)-(r["cp"]<0)!=(r["cp"]+v>0)-(r["cp"]+v<0) for r,v in zip(rows,delta)])}
        if len(mods)==2:
            ablations[k]["staticInteractionCp"]=ablations[k]["maeCp"]-sum(ablations[x]["maeCp"] for x in mods)
    return {"positions":len(rows),"features":info,"ablations":ablations}
def weights(a):
    p,m,cfg=setup(a)
    require(digest(a.fide)==FIDE_SHA,"FIDE plan hash");f=read(a.fide)
    require(len(f["rows"])==3116==len({x["id"] for x in f["rows"]}),"FIDE coverage")
    entries=[];skipped=[]
    with Fruit(a.builds/m["models"][REFERENCE]["binary"]) as eng:
        for x in f["rows"]:
            b=board_from(x)
            if b.is_game_over(claim_draw=True):skipped.append({"id":x["id"],"reason":"terminal"});continue
            tr,why=trace(eng,b,p["matrices"])
            if why:skipped.append({"id":x["id"],"reason":why});continue
            entries.append({"id":x["id"],"game":x["game"],"split":x["split"],"phase":x["phase"],"event":x["eventGroup"],**tr})
    groups={"all":entries}
    for dimension in ("split","phase","event"):
        for value in sorted({r[dimension] for r in entries}):
            groups[dimension+"/"+value]=[r for r in entries if r[dimension]==value]
    # Deterministic real-binary verification for all 52 mutants: choose coverage-rich
    # positions including high activation of each term in each phase; no tuning.
    by_id={x["id"]:x for x in f["rows"]};sample={}
    for k in FEATURES:
        for ph in ("opening","middle","end"):
            cand=[r for r in entries if r["phase"]==ph]
            if cand:
                rr=max(cand,key=lambda r:(abs(r["terms"][k]),key(r["id"])))
                sample[rr["id"]]=rr
    for rr in sorted(entries,key=lambda r:key(r["id"]))[:12]:sample[rr["id"]]=rr
    for k,mods in ARMS.items():
        md=m["models"][k];binary=a.builds/md["binary"];require(digest(binary)==md["sha256"],"binary digest")
        with Fruit(binary) as eng:
            for rid,r in sample.items():
                b=board_from(by_id[rid]);s=eng.static(b)
                require(s["cp"]==predict(r,mods) and s["draw"]==r["draw"],f"mutant trace mismatch {k} {rid}: {s['cp']} != {predict(r,mods)}")
                expected={t:r["terms"][t] for t in GROUPS}
                for mod in mods:
                    if mod in GROUPS:expected[mod]=0
                    else:expected["pst"]-=r["terms"][mod]
                require({t:v[0] for t,v in s["terms"].items()}==expected and all(v[1]==0 for v in s["terms"].values()),"mutant exact terms "+k)
        print("VERIFIED",k,len(sample),flush=True)
    write(a.publish/"weights.json",{"schema":"fruitfx-stage17-weights-v1","config":cfg,"planned":3116,"valid":len(entries),"skipped":dict(collections.Counter(x["reason"] for x in skipped)),"verifiedPerVariant":len(sample),"panels":{k:weight_summary(v) for k,v in groups.items()},"warning":"Signed static differences, not variance decomposition or Elo. Shares normalized by mean absolute net contributions; PST subshares normalized separately. Paired omission predictions verified against every real binary; check/draw-shortcut/terminal excluded explicitly."})
    write(a.out/"weights-raw.json",{"config":cfg,"rows":entries,"skipped":skipped,"verificationIDs":list(sample)})
def match(a):
    p,m,cfg=setup(a);k=a.candidate;pair=(k,REFERENCE)
    require(k in ARMS and 0<=a.shard<SHARDS,"match params")
    ops=p["openings"][a.shard::SHARDS]
    if a.smoke:ops=ops[:1];cfg={**cfg,"smoke":True}
    a.ms=10 if a.smoke else MS;a.cap=8 if a.smoke else CAP
    path=a.out/f"match-{k}-{a.shard}.json";rows=[]
    if path.exists():
        old=read(path);require(old["config"]==cfg and old["candidate"]==k,"checkpoint provenance");rows=old["games"]
    expected={(o["id"],w) for o in ops for w in (True,False)}
    done={(r["opening"],r["aWhite"]) for r in rows};require(len(done)==len(rows) and done<=expected,"checkpoint coverage")
    with ExitStack() as stack:
        ens={n:load_engine(stack,n,a,m) for n in pair}
        for i,op in enumerate(ops):
            for white in ((True,False) if (i+a.shard)%2==0 else (False,True)):
                if (op["id"],white) in done:continue
                r=game(ens,op,pair,white,a);r["eco"]=op["eco"];rows.append(r)
                write(path,{"config":cfg,"candidate":k,"games":rows})
                print("MATCH",k,a.shard,op["id"],white,r["score"],flush=True)
def elo(p):return 400*math.log10(p/(1-p)) if p is not None and 0<p<1 else None
def signbound(x):return "negative_infinity" if x==0 else "positive_infinity" if x==1 else elo(x)
def stats(rows):
    n=len(rows);w=sum(r["score"]==1 for r in rows);d=sum(r["score"]==.5 for r in rows);l=sum(r["score"]==0 for r in rows);u=n-w-d-l
    p=(w+.5*d)/(n-u) if n>u else None
    by=collections.defaultdict(list)
    for r in rows:by[r["opening"]].append(r["score"])
    blocks=[(sum(v for v in x if v is not None),x.count(None),len(x)) for x in by.values()]
    rng=random.Random(SEED);resolved=[];lo=[];hi=[]
    for _ in range(10000):
        sample=rng.choices(blocks,k=len(blocks));s=sum(x[0] for x in sample);un=sum(x[1] for x in sample);tot=sum(x[2] for x in sample)
        if tot>un:resolved.append(s/(tot-un))
        lo.append(s/tot);hi.append((s+un)/tot)
    def q(v,x):return sorted(v)[int(x*(len(v)-1))]
    alpha=.05/(2*len(ARMS));cons=[q(lo,alpha),q(hi,1-alpha)]
    return {"games":n,"wins":w,"draws":d,"losses":l,"unresolved":u,"scoreResolved":p,"relativeElo":elo(p),"eloLost":-elo(p) if elo(p) is not None else None,"boundaryStatus":("no_resolved_games" if p is None else "zero_score" if p==0 else "perfect_score" if p==1 else "finite"),"scoreBounds":[(w+.5*d)/n,(w+.5*d+u)/n],"relativeEloCI95":[signbound(q(resolved,.025)),signbound(q(resolved,.975))] if resolved else None,"conservativeFamilyEloCI":[signbound(z) for z in cons],"conservativeFamilyScoreCI":cons}
def merge(a):
    p,m,cfg=setup(a);ops={o["id"]:o for o in p["openings"]};out={};raw={}
    for k,mods in ARMS.items():
        rows=[]
        for shard in range(SHARDS):
            f=read(a.out/f"match-{k}-{shard}.json")
            require(f["config"]==cfg and f["candidate"]==k,"match provenance")
            expected={(o["id"],w) for o in p["openings"][shard::SHARDS] for w in (True,False)}
            require(len(f["games"])==len(expected) and {(r["opening"],r["aWhite"]) for r in f["games"]}==expected,"match coverage")
            for r in f["games"]:
                op=ops[r["opening"]];prefix=op["moves"];b=chess.Board()
                require(r["moves"][:len(prefix)]==prefix and r["eco"]==op["eco"],"wrong opening")
                for u in r["moves"]:b.push_uci(u)
                o=b.outcome(claim_draw=True);s=None if o is None else .5 if o.winner is None else float(o.winner==r["aWhite"])
                require(s==r["score"] and b.fen()==r["fen"] and (o is not None or len(r["moves"])==len(prefix)+CAP),"game replay")
                require(r["termination"]==(o.termination.name if o else "ply-cap"),"termination")
            rows.extend(f["games"])
        raw[k]=rows;out[k]={"omitted":mods,**stats(rows)}
        if len(mods)==2:
            values=[out[x]["eloLost"] for x in mods]+[out[k]["eloLost"]]
            out[k]["extraEloLossVsAdditive"]=values[2]-values[0]-values[1] if all(v is not None for v in values) else None
    write(a.publish/"tournament.json",{"schema":"fruitfx-stage17-tournament-v1","config":cfg,"reference":REFERENCE,"openings":OPENINGS,"games":2*OPENINGS*len(ARMS),"results":out,"warning":"Relative motor Elo vs frozen Single Local at 100 ms, not FIDE. Paired ECO openings reused from stage9 confirmation; 160 matches per arm. Elo on resolved games with unresolved bounds; conservative family CI and exploratory pair interaction (not additive Elo law)."})
    write(a.out/"tournament-raw.json",{"config":cfg,"plan":p,"results":raw})
def main():
    p=argparse.ArgumentParser()
    p.add_argument("mode",choices=("build","weights","match","merge"))
    p.add_argument("--base",type=pathlib.Path,default=pathlib.Path("work/base"));p.add_argument("--builds",type=pathlib.Path,default=pathlib.Path("work/stage17-build"))
    p.add_argument("--fide",type=pathlib.Path,default=pathlib.Path("work/fide/stage16-plan.json"));p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("work/stage17"))
    p.add_argument("--publish",type=pathlib.Path,default=pathlib.Path("assets/lmm/chess/fruit-lab-data/stage17"))
    p.add_argument("--candidate",choices=ARMS,default="material");p.add_argument("--shard",type=int,default=0);p.add_argument("--run-id",default="local");p.add_argument("--jobs",type=int,default=4);p.add_argument("--smoke",action="store_true")
    a=p.parse_args()
    {"build":build,"weights":weights,"match":match,"merge":merge}[a.mode](a)
if __name__=="__main__":main()
