#!/usr/bin/env python3
"""Prepare an evaluated 700 GM-GM / 300 IM/FM corpus for LMM."""
import argparse, contextlib, hashlib, io, json, pathlib, random
import chess, chess.pgn, chess.engine

UPSTREAM="b4f9cfce0d3893dc76ef868c6d721d523a15acad"
QUOTAS={"gm":700,"master":300}

@contextlib.contextmanager
def pgn_file(path):
    if path.suffix==".zst":
        import zstandard
        with path.open("rb") as f, zstandard.ZstdDecompressor().stream_reader(f) as reader, io.TextIOWrapper(reader,encoding="utf-8-sig") as text:
            yield text
    else:
        with path.open(encoding="utf-8-sig") as f:
            yield f

def dump(path,obj):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_suffix(path.suffix+".tmp")
    tmp.write_text(json.dumps(obj,ensure_ascii=False,separators=(",",":"),allow_nan=False),encoding="utf-8")
    tmp.replace(path)

def group(h):
    w,b=(h.get(c+"Title","").strip().upper() for c in ("White","Black"))
    return "gm" if w==b=="GM" else "master" if w in ("IM","FM") and b in ("IM","FM") else None

def collect(args):
    rng=random.Random(args.seed)
    pools={k:[] for k in QUOTAS}; counts=dict.fromkeys(QUOTAS,0); seen=set(); scanned=0
    for path in args.pgn:
        with pgn_file(path) as f:
            while not args.max_scan or scanned<args.max_scan:
                game=chess.pgn.read_game(f)
                if game is None:break
                scanned+=1; h=game.headers; k=group(h)
                if not k or game.errors or h.get("Result") not in ("1-0","0-1","1/2-1/2") or h.get("FEN") or h.get("Variant","Standard").lower() not in ("chess","standard"):continue
                if any(h.get(v,"?")=="?" for v in ("White","Black")):continue
                if not args.otb and not any(x in h.get("Event","").lower() for x in ("rapid","classical")):continue
                moves=list(game.mainline_moves())
                if len(moves)<20:continue
                key=hashlib.sha256(" ".join(m.uci() for m in moves).encode()).hexdigest()[:24]
                if key in seen:continue
                seen.add(key); counts[k]+=1
                entry={"id":key,"group":k,"white":h["White"],"black":h["Black"],"whiteTitle":h["WhiteTitle"].upper(),"blackTitle":h["BlackTitle"].upper(),"whiteElo":h.get("WhiteElo"),"blackElo":h.get("BlackElo"),"event":h.get("Event"),"date":h.get("UTCDate",h.get("Date")),"result":h["Result"],"eco":h.get("ECO"),"site":h.get("Site"),"source":args.source,"plies":len(moves),"pgn":game.accept(chess.pgn.StringExporter(headers=True,variations=False,comments=False))}
                cap=QUOTAS[k]*12
                if len(pools[k])<cap:pools[k].append(entry)
                else:
                    i=rng.randrange(counts[k])
                    if i<cap:pools[k][i]=entry
    selected=[]
    for k,quota in QUOTAS.items():
        rng.shuffle(pools[k]); players={}; result=[]
        for g in pools[k]:
            names={g["white"].casefold(),g["black"].casefold()}
            if any(players.get(n,0)>=args.max_per_player for n in names):continue
            result.append(g)
            for n in names:players[n]=players.get(n,0)+1
            if len(result)==quota:break
        if len(result)!=quota:raise SystemExit(f"Cuota {k} insuficiente: {len(result)}/{quota}. Aporta más partidas verificadas.")
        selected.extend(result)
    rng.shuffle(selected)
    print(f"Seleccionadas {len(selected)} de {scanned} partidas; elegibles: {counts}",flush=True)
    return selected

def analyze(engine,g,nodes):
    game=chess.pgn.read_game(io.StringIO(g["pgn"])); board=game.board(); positions=[]
    def emit(ply,san):
        r={"ply":ply,"san":san,"fen":board.fen(en_passant="legal"),"cp":None,"mate":None}
        outcome=board.outcome(claim_draw=False)
        if outcome is not None:
            if outcome.winner is None:r["cp"]=0
            else:r.update(mate=0,winner="white" if outcome.winner else "black")
            r.update(depth=0,nodes=0,terminal=True)
        else:
            if "Clear Hash" in engine.options:engine.configure({"Clear Hash":None})
            info=engine.analyse(board,chess.engine.Limit(nodes=nodes),multipv=1)[0]
            score=info["score"].white()
            r.update(cp=score.score(),mate=score.mate(),depth=info.get("depth"),nodes=info.get("nodes"))
            if r["cp"] is None and r["mate"] is None:raise RuntimeError("Score ausente")
        positions.append(r)
    emit(0,"Inicio")
    for i,m in enumerate(game.mainline_moves(),1):
        san=board.san(m);board.push(m);emit(i,san)
    return {**g,"positions":positions}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--pgn",nargs="+",type=pathlib.Path,required=True)
    p.add_argument("--engine",nargs="+",required=True)
    p.add_argument("--source",required=True)
    p.add_argument("--license",required=True)
    p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("assets/lmm/chess/corpus"))
    p.add_argument("--nodes",type=int,default=100000)
    p.add_argument("--seed",type=int,default=28411)
    p.add_argument("--max-scan",type=int,default=0)
    p.add_argument("--max-per-player",type=int,default=30)
    p.add_argument("--otb",action="store_true",help="PGN OTB con títulos y ritmo previamente verificados")
    p.add_argument("--resume",action="store_true")
    p.add_argument("--bundle",type=pathlib.Path)
    a=p.parse_args()
    if a.nodes<1 or a.max_per_player<1:p.error("Límites positivos requeridos")
    settings={"source":a.source,"license":a.license,"seed":a.seed,"nodes":a.nodes,"maxPerPlayer":a.max_per_player,"otb":a.otb}
    work=a.out/"selection.json"
    if a.resume and work.exists():
        saved=json.loads(work.read_text(encoding="utf-8"))
        if saved["settings"]!=settings:raise SystemExit("Configuración distinta; usa otro directorio")
        selected=saved["games"]
    else:
        selected=collect(a);dump(work,{"settings":settings,"games":selected})
    if len(selected)!=1000 or any(sum(g["group"]==k for g in selected)!=q for k,q in QUOTAS.items()):raise SystemExit("Selección no válida")
    engine=chess.engine.SimpleEngine.popen_uci(a.engine,timeout=120)
    try:
        name=engine.id.get("name","")
        if "stockfish" not in name.lower() or "18" not in name:raise SystemExit("Motor no admitido: "+name)
        options={k:v for k,v in {"Threads":1,"Hash":64,"Skill Level":20,"UCI_LimitStrength":False}.items() if k in engine.options}
        engine.configure(options)
        files=[pathlib.Path(a.engine[-1])]
        if files[0].suffix==".js":files.append(files[0].with_suffix(".wasm"))
        config={"name":name,"nodes":a.nodes,"perspective":"white","multiPV":1,"options":options,"hashReset":"Clear Hash" in engine.options,"sha256":{f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in files if f.is_file()}}
        entries=[];full=[]
        for i,g in enumerate(selected,1):
            path=a.out/"games"/(g["id"]+".json")
            old=json.loads(path.read_text(encoding="utf-8")) if a.resume and path.exists() else None
            if old and old.get("engine")==config and old.get("pgn")==g["pgn"] and len(old.get("positions",[]))==g["plies"]+1 and all(r.get("cp") is not None or r.get("mate") is not None for r in old["positions"]):
                data=old
            else:
                data=analyze(engine,g,a.nodes);data["engine"]=config;dump(path,data)
            entries.append({k:v for k,v in g.items() if k!="pgn"})
            if a.bundle:full.append(data)
            print(f"{i}/1000 {g['white']} - {g['black']} ({len(data['positions'])} posiciones)",flush=True)
        manifest={"version":1,"engine":config,"source":a.source,"license":a.license,"selection":settings,"games":entries}
        if a.bundle:dump(a.bundle,{**manifest,"games":full})
        dump(a.out/"manifest.json",manifest)
    finally:engine.quit()

if __name__=="__main__":main()
