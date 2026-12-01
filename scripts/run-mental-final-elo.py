"""Frozen paired tournament: nominal anchors and direct matches at equal effort."""
import argparse,collections,hashlib,io,itertools,json,math,pathlib,random,subprocess,time
import chess,chess.engine,chess.pgn
ROOT=pathlib.Path("assets/lmm/chess/corpus")
WORK=pathlib.Path("work/mental-final-elo")
ANCHORS=[1320,1500,1800,2100]
MODELS=["material","F11","F2","F10","F12","F11-F12"]
PAIRS=20
SEED=912743
CAP=300
SF_NODES=20000
def read(p):return json.loads(p.read_text())
def write(p,x):
    p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(json.dumps(x,separators=(",",":"),allow_nan=False))
def poskey(b):return " ".join(b.fen(en_passant="legal").split()[:4])
def openings(manifest):
    prior=[o for f in ["f11-elo-summary.json","mental-selective-elo-summary.json"] for o in read(ROOT/f)["openings"]]
    blocked={o["id"] for o in prior};blocked_keys={" ".join(o["fen"].split()[:4]) for o in prior}
    g=sorted(manifest["games"],key=lambda x:x["id"]);random.Random(SEED).shuffle(g)
    rows=[];seen=set()
    for e in g:
        if e["id"] in blocked:continue
        a=read(ROOT/"games"/(e["id"]+".json"));game=chess.pgn.read_game(io.StringIO(a["pgn"]))
        if game is None or game.errors:raise ValueError(e["id"])
        b=game.board();moves=list(game.mainline_moves())[:6]
        if b.fen()!=chess.Board().fen() or len(moves)!=6:continue
        for i,m in enumerate(moves):
            b.push(m)
            if i==3 and poskey(b) in blocked_keys:break
        else:
            k=poskey(b)
            if k in seen or b.is_game_over(claim_draw=True):continue
            seen.add(k);rows.append(dict(index=len(rows),id=e["id"],moves=[m.uci() for m in moves],fen=b.fen()))
        if len(rows)==PAIRS:break
    if len(rows)!=PAIRS:raise ValueError("Insufficient new opening positions")
    return rows
def prepare(manifest):
    s=read(ROOT/"mental-final-summary.json")
    if s["schema"]!="lmm-mental-final":raise ValueError("Wrong summary")
    byid={r["id"]:r for r in s["results"]}
    panel=[{k:byid[i][k] for k in ["id","model","unit","budget","profile"]} for i in s["panel"]]
    if len(panel)!=28 or len({p["id"] for p in panel})!=28:raise ValueError("Panel")
    direct=[]
    for budget in [400,1600]:
        group=[p for p in panel if p["unit"]=="effort" and p["budget"]==budget]
        if len(group)!=6:raise ValueError("Direct group")
        for a,b in itertools.combinations(group,2):direct.append(dict(a=a,b=b,budget=budget))
    write(WORK/"plan.json",dict(schema="mental-final-plan",corpusIdentity=s["corpusIdentity"],engine=manifest["engine"],panel=panel,direct=direct,openings=openings(manifest),anchors=ANCHORS,sfNodes=SF_NODES,cap=CAP,seed=SEED))
def load_plan(manifest):
    p=read(WORK/"plan.json")
    if p["engine"]!=manifest["engine"] or p["openings"]!=openings(manifest) or p["anchors"]!=ANCHORS or len(p["panel"])!=28 or len(p["direct"])!=30:raise ValueError("Plan mismatch")
    return p
def blank():return dict(turns=0,nodes=0,evaluations=0,effort=0,inspections=0,depth=0,quiet=0,cacheHits=0,ms=0,unscored=0)
def worker_move(worker,b,counts,cfg,seed,stats):
    req={**cfg,"fen":b.fen(),"counts":list(counts.items()),"seed":seed}
    now=time.monotonic();worker.stdin.write(json.dumps(req)+"\n");worker.stdin.flush()
    raw=worker.stdout.readline()
    if not raw:raise RuntimeError("Worker exited")
    r=json.loads(raw)
    if not r.get("ok"):raise RuntimeError(r)
    if r[cfg["unit"]]>cfg["budget"]:raise RuntimeError("Budget violation")
    stats["turns"]+=1;stats["ms"]+=(time.monotonic()-now)*1000
    for k in ["nodes","evaluations","effort","inspections","depth"]:stats[k]+=r[k]
    stats["quiet"]+=int(r["quietCompleted"]);stats["cacheHits"]+=r["hits"];stats["unscored"]+=int(r["unscored"])
    return chess.Move.from_uci(r["uci"])
def game(worker,sf,op,a,other,a_white,seed,anchor=None):
    b=chess.Board();counts=collections.Counter([poskey(b)])
    for u in op["moves"]:b.push_uci(u);counts[poskey(b)]+=1
    if b.fen()!=op["fen"]:raise RuntimeError("Opening mismatch")
    token=object();moves=[];stats=blank();second=blank()
    for ply in range(CAP):
        if b.outcome(claim_draw=True):break
        if b.turn==a_white:m=worker_move(worker,b,counts,a,seed+ply,stats)
        elif other is not None:m=worker_move(worker,b,counts,other,seed+ply,second)
        else:m=sf.play(b,chess.engine.Limit(nodes=SF_NODES),game=token).move
        if m not in b.legal_moves:raise RuntimeError("Illegal move")
        b.push(m);counts[poskey(b)]+=1;moves.append(m.uci())
    outcome=b.outcome(claim_draw=True);score=None if outcome is None else .5 if outcome.winner is None else float(outcome.winner==a_white)
    return dict(a=a["id"],b=other["id"] if other else None,anchor=anchor,opening=op["index"],openingId=op["id"],aWhite=a_white,score=score,termination="ply-cap" if outcome is None else outcome.termination.name,moves=op["moves"]+moves,finalFen=b.fen(),stats=stats,otherStats=second)
def play(mode,shard,command,manifest):
    plan=load_plan(manifest);rows=[];sf=None
    if mode=="anchor":
        if not 0<=shard<112:raise ValueError("Shard")
        i,j=divmod(shard,4);a=plan["panel"][i];anchor=ANCHORS[j];other=None
        path=pathlib.Path(command[-1]);hashes={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in [path,path.with_suffix(".wasm")]}
        if hashes!=manifest["engine"]["sha256"]:raise ValueError("Engine hash")
        sf=chess.engine.SimpleEngine.popen_uci(command,timeout=120)
        if "stockfish" not in sf.id.get("name","").lower() or "18" not in sf.id["name"] or not all(k in sf.options for k in ["UCI_LimitStrength","UCI_Elo"]):raise RuntimeError(sf.id)
        sf.configure({k:v for k,v in {"Threads":1,"Hash":64,"UCI_LimitStrength":True,"UCI_Elo":anchor}.items() if k in sf.options})
    else:
        if not 0<=shard<30:raise ValueError("Shard")
        pair=plan["direct"][shard];a=pair["a"];other=pair["b"];anchor=None
    worker=subprocess.Popen(["node","scripts/mental-final-worker.mjs"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    try:
        for op in plan["openings"]:
            for white in (True,False):
                # Paired seeds shared across evaluators and colors, independent of configuration.
                r=game(worker,sf,op,a,other,white,SEED+1000*op["index"]+(anchor or 0),anchor)
                rows.append(r)
                write(WORK/f"{mode}-partial-{shard}.json",dict(shard=shard,games=rows))
                print("GAME",mode,shard,op["index"],white,r["score"],r["termination"],len(r["moves"]),flush=True)
    finally:
        worker.stdin.close();worker.wait(timeout=30)
        if sf:sf.quit()
    if len(rows)!=40:raise ValueError("Incomplete")
    write(WORK/f"{mode}-{shard}.json",dict(shard=shard,corpusIdentity=plan["corpusIdentity"],games=rows))
def solve(games,missing=None):
    counts=collections.Counter();total=0
    for g in games:
        s=g["score"] if g["score"] is not None else missing
        if s is not None:counts[g["anchor"]]+=1;total+=s
    n=sum(counts.values())
    if not n or total==0 or total==n:return None
    lo,hi=-3000.,6000.
    for _ in range(48):
        mid=(lo+hi)/2
        expected=sum(v/(1+10**((r-mid)/400)) for r,v in counts.items())
        if expected<total:lo=mid
        else:hi=mid
    return (lo+hi)/2
def interval(values):
    if len(values)<1950:return None
    values.sort();return [values[int(.025*len(values))],values[min(len(values)-1,int(.975*len(values)))]]
def group(games):
    return [[g for g in games if g["opening"]==o] for o in range(PAIRS)]
def outcome(g):
    w=sum(x["score"]==1 for x in g);d=sum(x["score"]==.5 for x in g);l=sum(x["score"]==0 for x in g);u=len(g)-w-d-l
    return dict(games=len(g),wins=w,draws=d,losses=l,unresolved=u,scoreResolved=(w+.5*d)/(len(g)-u) if len(g)>u else None,scoreBounds=[(w+.5*d)/len(g),(w+.5*d+u)/len(g)])
def average(g,key="stats"):
    n=sum(x[key]["turns"] for x in g)
    return {k:sum(x[key][k] for x in g)/max(1,n) for k in blank() if k!="turns"}
def rating(games):
    rng=random.Random(SEED);blocks=group(games);boot=[]
    for _ in range(2000):
        e=solve([x for b in rng.choices(blocks,k=PAIRS) for x in b])
        if e is not None:boot.append(e)
    return {**outcome(games),"elo":solve(games),"ci95":interval(boot),"eloBounds":[solve(games,0),solve(games,1)],"perAnchor":{str(r):outcome([g for g in games if g["anchor"]==r]) for r in ANCHORS},"mean":average(games)}
def diff(a,b):
    aa,bb=group(a),group(b);rng=random.Random(SEED);vals=[]
    for _ in range(2000):
        ix=rng.choices(range(PAIRS),k=PAIRS);x=solve([g for i in ix for g in aa[i]]);y=solve([g for i in ix for g in bb[i]])
        if x is not None and y is not None:vals.append(x-y)
    x,y=solve(a),solve(b)
    return dict(difference=x-y if x is not None and y is not None else None,ci95=interval(vals))
def merge(mode,manifest):
    p=load_plan(manifest);n=112 if mode=="anchor" else 30;rows=[]
    for i in range(n):
        d=read(WORK/f"{mode}-{i}.json")
        if d["shard"]!=i or d["corpusIdentity"]!=p["corpusIdentity"] or len(d["games"])!=40:raise ValueError("Shard")
        rows+=d["games"]
    if mode=="anchor":expect={(a["id"],None,r,o,w) for a in p["panel"] for r in ANCHORS for o in range(PAIRS) for w in [True,False]}
    else:expect={(a["a"]["id"],a["b"]["id"],None,o,w) for a in p["direct"] for o in range(PAIRS) for w in [True,False]}
    if len(rows)!=len(expect) or {(g["a"],g["b"],g["anchor"],g["opening"],g["aWhite"]) for g in rows}!=expect:raise ValueError("Incomplete paired design")
    for g in rows:
        o=p["openings"][g["opening"]]
        if g["openingId"]!=o["id"] or g["moves"][:6]!=o["moves"]:raise ValueError("Opening")
        b=chess.Board()
        for u in g["moves"]:b.push_uci(u)
        result=b.outcome(claim_draw=True);score=None if result is None else .5 if result.winner is None else float(result.winner==g["aWhite"])
        if b.fen()!=g["finalFen"] or score!=g["score"]:raise ValueError("Replay")
    if mode=="anchor":
        groups={a["id"]:[g for g in rows if g["a"]==a["id"]] for a in p["panel"]}
        ratings={k:rating(g) for k,g in groups.items()};comparisons=[]
        for a in p["panel"]:
            if a["profile"].startswith("legacy-"):continue
            b=next(x for x in p["panel"] if x["model"]=="F11" and x["unit"]==a["unit"] and x["budget"]==a["budget"] and not x["profile"].startswith("legacy-"))
            comparisons.append(dict(id=a["id"],baseline=b["id"],**diff(groups[a["id"]],groups[b["id"]])))
        summary=dict(schema="lmm-mental-final-elo",plan=p,games=len(rows),ratings=ratings,paired=comparisons,warning="Nominal UCI_Elo under node limits; not human or FIDE rating; censored bounds; paired bootstrap by opening, exploratory intervals.")
        filename="mental-final-elo-summary.json"
    else:
        results=[]
        for a in p["direct"]:
            g=[x for x in rows if x["a"]==a["a"]["id"] and x["b"]==a["b"]["id"]]
            blocks=group(g);rng=random.Random(SEED);boot=[]
            for _ in range(2000):
                s=[x["score"] for b in rng.choices(blocks,k=PAIRS) for x in b if x["score"] is not None]
                if s:boot.append(sum(s)/len(s))
            results.append(dict(a=a["a"],b=a["b"],budget=a["budget"],**outcome(g),ci95=interval(boot),meanA=average(g),meanB=average(g,"otherStats")))
        summary=dict(schema="lmm-mental-final-direct",plan=p,games=len(rows),results=results)
        filename="mental-final-direct-summary.json"
    write(ROOT/filename,summary);write(WORK/f"{mode}-games.json",rows)
    print("DONE",mode,len(rows),flush=True)
if __name__=="__main__":
    a=argparse.ArgumentParser();a.add_argument("mode",choices=["prepare","anchor","direct","merge-anchor","merge-direct"]);a.add_argument("--shard",type=int,default=0);a.add_argument("--engine",nargs="+");args=a.parse_args();m=read(ROOT/"manifest.json")
    if args.mode=="prepare":prepare(m)
    elif args.mode.startswith("merge-"):merge(args.mode[6:],m)
    else:play(args.mode,args.shard,args.engine,m)
