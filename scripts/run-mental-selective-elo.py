"""Frozen F11 vs pinned strength-limited Stockfish; 1,000 color-paired games.
Nominal UCI-Elo settings, NOT calibrated FIDE/CCRL ratings at this node control."""
import argparse, collections, hashlib, io, json, math, pathlib, random, subprocess, time
import chess, chess.engine, chess.pgn
ROOT=pathlib.Path("assets/lmm/chess/corpus")
WORK=pathlib.Path("work/mental-selective-elo")
MODELS=["material","F11","F2","F10","F12"]
BUDGETS=[20,50,100,200]
MODES=[(f"{m}-{b}",m,b) for m in MODELS for b in BUDGETS]
ANCHORS=[1320,1500,1800,2100]
PAIRS=5
SHARDS=80
F11_BUDGET=200
SF_NODES=20000
CAP=300
SEED=721119
def read(p):return json.loads(p.read_text())
def write(p,x):
    p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(json.dumps(x,separators=(",",":"),allow_nan=False))
def poskey(b):return " ".join(b.fen(en_passant="legal").split()[:4])
def config():
    return dict(modes=MODES,anchors=ANCHORS,pairs=PAIRS,shards=SHARDS,f11Budget=F11_BUDGET,sfNodes=SF_NODES,cap=CAP,openingPlies=4,seed=SEED)
def openings(manifest):
    g=sorted(manifest["games"],key=lambda x:x["id"])
    random.Random(SEED).shuffle(g)
    rows=[]; seen=set()
    for e in g:
        a=read(ROOT/"games"/(e["id"]+".json"))
        game=chess.pgn.read_game(io.StringIO(a["pgn"]))
        if game is None or game.errors:raise ValueError(e["id"])
        b=game.board()
        if b.fen()!=chess.Board().fen():continue
        moves=list(game.mainline_moves())[:4]
        if len(moves)!=4:continue
        for m in moves:b.push(m)
        k=poskey(b)
        if k in seen or b.is_game_over(claim_draw=True):continue
        seen.add(k);rows.append(dict(index=len(rows),id=e["id"],moves=[m.uci() for m in moves],fen=b.fen()))
        if len(rows)==PAIRS:break
    if len(rows)!=PAIRS:raise ValueError("Too few distinct openings")
    return rows
def prepare(manifest):
    s=read(ROOT/"mental-selective-summary.json")
    selected={r["id"]:r["profile"] for r in s["results"] if r["id"] in s["winners"]}
    profiles={f"{m}-{b}":selected[next(i for i in selected if i.startswith(f"{m}-{b}-"))] for _,m,b in MODES}
    write(WORK/"plan.json",dict(config=config(),openings=openings(manifest),engine=manifest["engine"],profiles=profiles))
def checked_plan(manifest):
    p=read(WORK/"plan.json")
    if p["config"]!=json.loads(json.dumps(config())) or p["engine"]!=manifest["engine"] or p["openings"]!=openings(manifest):raise ValueError("Plan mismatch")
    return p
def run(shard,command,manifest):
    plan=checked_plan(manifest)
    if not 0<=shard<SHARDS:raise ValueError("Shard")
    mi,ai=divmod(shard,4);block=0
    mode,model,budget=MODES[mi];anchor=ANCHORS[ai];profile=plan["profiles"][mode]
    path=pathlib.Path(command[-1]); hashes={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in [path,path.with_suffix(".wasm")]}
    if hashes!=manifest["engine"]["sha256"]:raise RuntimeError("Engine hash mismatch")
    result=[]
    worker=subprocess.Popen(["node","scripts/mental-selective-worker.mjs"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    try:
        with chess.engine.SimpleEngine.popen_uci(command,timeout=120) as sf:
            if "stockfish" not in sf.id.get("name","").lower() or "18" not in sf.id["name"]:raise RuntimeError(sf.id)
            if not all(k in sf.options for k in ["UCI_LimitStrength","UCI_Elo"]):raise RuntimeError("No strength limiting")
            opts={k:v for k,v in {"Threads":1,"Hash":64,"UCI_LimitStrength":True,"UCI_Elo":anchor}.items() if k in sf.options}
            sf.configure(opts)
            for op in plan["openings"][block*5:(block+1)*5]:
                for white in (True,False):
                    b=chess.Board();counts=collections.Counter([poskey(b)])
                    for u in op["moves"]:
                        b.push_uci(u);counts[poskey(b)]+=1
                    if b.fen()!=op["fen"]:raise RuntimeError("Opening mismatch")
                    token=object();moves=[];stats=dict(nodes=0,ms=0,turns=0,depthSum=0,fallback=0,qnodes=0,evaluations=0,inspections=0,effort=0); sfstats=dict(turns=0,nodes=0,ms=0)
                    outcome=None
                    for ply in range(CAP):
                        outcome=b.outcome(claim_draw=True)
                        if outcome:break
                        now=time.monotonic()
                        if b.turn==white:
                            req=dict(fen=b.fen(),counts=list(counts.items()),model=model,profile=profile,budget=budget,seed=SEED+100000*mi+1000*ai+20*op["index"]+ply)
                            worker.stdin.write(json.dumps(req)+"\n");worker.stdin.flush()
                            raw=worker.stdout.readline()
                            if not raw:raise RuntimeError("F11 worker exited")
                            r=json.loads(raw)
                            if not r.get("ok"):raise RuntimeError(r)
                            move=chess.Move.from_uci(r["uci"])
                            stats["nodes"]+=r["nodes"];stats["ms"]+=(time.monotonic()-now)*1000;stats["turns"]+=1;stats["depthSum"]+=r["depth"];stats["fallback"]+=int(r["depth"]<4);stats["qnodes"]+=r["qnodes"];stats["evaluations"]+=r["evaluations"];stats["inspections"]+=r["inspections"];stats["effort"]+=r["effort"]
                            if r["evaluations"]>budget:raise RuntimeError("Evaluation cap exceeded")
                        else:
                            r=sf.play(b,chess.engine.Limit(nodes=SF_NODES),game=token,info=chess.engine.INFO_BASIC)
                            move=r.move;sfstats["turns"]+=1;sfstats["nodes"]+=r.info.get("nodes",0);sfstats["ms"]+=(time.monotonic()-now)*1000
                        if move not in b.legal_moves:raise RuntimeError("Illegal move")
                        b.push(move);counts[poskey(b)]+=1;moves.append(move.uci())
                    outcome=b.outcome(claim_draw=True)
                    score=None if outcome is None else .5 if outcome.winner is None else float(outcome.winner==white)
                    row=dict(mode=mode,model=model,budget=budget,profile=profile,anchor=anchor,opening=op["index"],openingId=op["id"],f11White=white,score=score,termination="ply-cap" if outcome is None else outcome.termination.name,moves=op["moves"]+moves,finalFen=b.fen(),stats=stats,stockfish=sfstats)
                    result.append(row)
                    print("GAME",shard,mode,anchor,op["index"],"white" if white else "black",score,row["termination"],len(moves),flush=True)
                    write(WORK/f"partial-{shard}.json",dict(shard=shard,config=config(),games=result))
    finally:
        worker.stdin.close();worker.wait(timeout=30)
    if len(result)!=10:raise RuntimeError("Incomplete shard")
    write(WORK/f"shard-{shard}.json",dict(shard=shard,config=config(),engine=manifest["engine"],hashes=hashes,games=result))
def logistic(e,r):return 1/(1+10**((r-e)/400))
def estimate(games,missing=None):
    a=[(g["anchor"],g["score"] if g["score"] is not None else missing) for g in games]
    a=[(r,s) for r,s in a if s is not None]
    if not a:return None
    total=sum(s for _,s in a)
    # Do not return a fabricated finite rating for perfect or zero score.
    if total==0 or total==len(a):return None
    lo,hi=-3000.,6000.
    for _ in range(65):
        mid=(lo+hi)/2
        if sum(logistic(mid,r) for r,_ in a)<total:lo=mid
        else:hi=mid
    return (lo+hi)/2
def report(games,seed):
    n=len(games);w=sum(g["score"]==1 for g in games);d=sum(g["score"]==.5 for g in games);l=sum(g["score"]==0 for g in games);u=n-w-d-l
    e=estimate(games);ci=None
    if e is not None:
        # Paired openings: resample opening IDs, keep both colors and all anchors together.
        groups=collections.defaultdict(list)
        for g in games:groups[g["opening"]].append(g)
        blocks=list(groups.values());rng=random.Random(seed);boot=[]
        for _ in range(2000):
            sample=[x for b in rng.choices(blocks,k=len(blocks)) for x in b]
            v=estimate(sample)
            if v is not None:boot.append(v)
        if len(boot)>=1950:
            boot.sort();ci=[boot[int(.025*len(boot))],boot[min(len(boot)-1,int(.975*len(boot)))]]
    turns=sum(g["stats"]["turns"] for g in games)
    return dict(games=n,wins=w,draws=d,losses=l,unresolved=u,scoreResolved=(w+.5*d)/(n-u) if n>u else None,scoreBounds=[(w+.5*d)/n,(w+.5*d+u)/n] if n else None,eloResolved=e,ci95=ci,eloBounds=[estimate(games,0),estimate(games,1)],depthMean=sum(g["stats"]["depthSum"] for g in games)/max(1,turns),fallbackRate=sum(g["stats"]["fallback"] for g in games)/max(1,turns),meanEvaluations=sum(g["stats"]["evaluations"] for g in games)/max(1,turns),meanInspections=sum(g["stats"]["inspections"] for g in games)/max(1,turns),meanEffort=sum(g["stats"]["effort"] for g in games)/max(1,turns),meanNodes=sum(g["stats"]["nodes"] for g in games)/max(1,turns),meanMs=sum(g["stats"]["ms"] for g in games)/max(1,turns),perAnchor=[dict(anchor=r,games=sum(g["anchor"]==r for g in games),wins=sum(g["anchor"]==r and g["score"]==1 for g in games),draws=sum(g["anchor"]==r and g["score"]==.5 for g in games),losses=sum(g["anchor"]==r and g["score"]==0 for g in games),unresolved=sum(g["anchor"]==r and g["score"] is None for g in games)) for r in ANCHORS])
def merge(manifest):
    plan=checked_plan(manifest);games=[]
    for i in range(SHARDS):
        d=read(WORK/f"shard-{i}.json")
        if d["shard"]!=i or d["config"]!=plan["config"] or d["engine"]!=manifest["engine"] or d["hashes"]!=manifest["engine"]["sha256"] or len(d["games"])!=10:raise ValueError("Shard mismatch")
        games.extend(d["games"])
    expect={(m,r,o,w) for m,_,_ in MODES for r in ANCHORS for o in range(PAIRS) for w in [True,False]}
    actual={(g["mode"],g["anchor"],g["opening"],g["f11White"]) for g in games}
    if actual!=expect or len(games)!=800:raise ValueError("Incomplete paired design")
    for g in games:
        o=plan["openings"][g["opening"]]
        if g["openingId"]!=o["id"] or g["moves"][:4]!=o["moves"]:raise ValueError("Opening")
        b=chess.Board()
        for u in g["moves"]:
            b.push_uci(u)
        outcome=b.outcome(claim_draw=True)
        score=None if outcome is None else .5 if outcome.winner is None else float(outcome.winner==g["f11White"])
        if b.fen()!=g["finalFen"] or score!=g["score"]:raise ValueError("Replay mismatch")
    summary=dict(schema="lmm-mental-selective-elo",config=plan["config"],profiles=plan["profiles"],engine=manifest["engine"],warning="Nominal UCI targets under node limits; not FIDE, human or independently calibrated Elo. Unresolved games censored; null bound if perfect/zero score.",ratings={m:report([g for g in games if g["mode"]==m],SEED+i) for i,(m,_,_) in enumerate(MODES)},openings=plan["openings"],games=games)
    write(ROOT/"mental-selective-elo-summary.json",summary)
    print("RESULT",json.dumps(summary["ratings"]),flush=True)
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("mode",choices=["prepare","run","merge"]);p.add_argument("--shard",type=int,default=0);p.add_argument("--engine",nargs="+");a=p.parse_args()
    m=read(ROOT/"manifest.json")
    if a.mode=="prepare":prepare(m)
    elif a.mode=="run":run(a.shard,a.engine,m)
    else:merge(m)
