#!/usr/bin/env python3
"""Select once, evaluate independent shards, validate and merge before publishing."""
import argparse,json,pathlib,hashlib
import chess.engine
from build_chess_corpus import collect,analyze,dump,QUOTAS
p=argparse.ArgumentParser();p.add_argument("mode",choices=["select","evaluate","merge"]);p.add_argument("--root",type=pathlib.Path,default=pathlib.Path("work"));p.add_argument("--pgn",nargs="+",type=pathlib.Path);p.add_argument("--engine",nargs="+");p.add_argument("--shard",type=int,default=0);p.add_argument("--shards",type=int,default=20);p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("assets/lmm/chess/corpus"));a=p.parse_args()
root=a.root;source="https://lichess.org/api (rated rapid/classical PGN)";nodes=100000
if a.mode=="select":
    a.seed=28411;a.max_scan=0;a.max_per_player=30;a.otb=False;a.source=source
    dump(root/"selection.json",collect(a))
elif a.mode=="evaluate":
    selected=json.loads((root/"selection.json").read_text())
    with chess.engine.SimpleEngine.popen_uci(a.engine,timeout=120) as engine:
        name=engine.id.get("name","")
        if "stockfish" not in name.lower() or "18" not in name:raise RuntimeError(name)
        opts={k:v for k,v in {"Threads":1,"Hash":64,"Skill Level":20,"UCI_LimitStrength":False}.items() if k in engine.options};engine.configure(opts)
        f=pathlib.Path(a.engine[-1]);files=[f,f.with_suffix(".wasm")]
        cfg={"name":name,"nodes":nodes,"perspective":"white","multiPV":1,"options":opts,"hashReset":"Clear Hash" in engine.options,"sha256":{f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in files if f.is_file()}}
        for i,g in enumerate(selected[a.shard::a.shards]):
            d=analyze(engine,g,nodes);d["engine"]=cfg;dump(root/"games"/(g["id"]+".json"),d);print(a.shard,i+1,g["id"],len(d["positions"]),flush=True)
else:
    selected=json.loads((root/"selection.json").read_text());entries=[];engine=None
    assert len(selected)==1000 and all(sum(g["group"]==k for g in selected)==n for k,n in QUOTAS.items())
    for g in selected:
        d=json.loads((root/"games"/(g["id"]+".json")).read_text());assert d["pgn"]==g["pgn"] and d["id"]==g["id"] and len(d["positions"])==g["plies"]+1
        assert all((x["cp"] is not None) != (x["mate"] is not None) for x in d["positions"])
        if engine is None:engine=d["engine"]
        assert engine==d["engine"] and engine["nodes"]==nodes
        dump(a.out/"games"/(g["id"]+".json"),d);entries.append({k:v for k,v in g.items() if k!="pgn"})
    dump(a.out/"manifest.json",{"version":1,"engine":engine,"source":source,"license":"CC0-1.0 (Lichess games)","games":entries,"selection":{"seed":28411,"maxPerPlayer":30,"nodes":nodes}})
    print("Verified 1000 games, uniform engine, all scores present",flush=True)
