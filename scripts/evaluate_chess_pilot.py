#!/usr/bin/env python3
"""Real Stockfish analysis of the 13 licensed pilot games; no synthetic scores."""
import argparse, hashlib, json, pathlib, re
import chess.engine
from build_chess_corpus import analyze, dump
ROOT=pathlib.Path(__file__).resolve().parents[1]
PIN="b4f9cfce0d3893dc76ef868c6d721d523a15acad"

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--engine",nargs="+",required=True)
    p.add_argument("--nodes",type=int,default=12000)
    p.add_argument("--out",type=pathlib.Path,default=ROOT/"assets/lmm/chess/corpus/pilot-evaluated.json")
    a=p.parse_args()
    if a.nodes<1:p.error("nodes must be positive")
    source=(ROOT/"assets/lmm/chess/omega/data/masterGames.js").read_text(encoding="utf-8")
    match=re.search(r"export const MASTER_GAMES\s*=\s*(\[[^\n]+\])",source)
    games=json.loads(match.group(1))
    assert len(games)==13
    engine=chess.engine.SimpleEngine.popen_uci(a.engine,timeout=120)
    try:
        name=engine.id.get("name","")
        if "stockfish" not in name.lower() or "18" not in name:raise RuntimeError("Wrong engine: "+name)
        opts={k:v for k,v in {"Threads":1,"Hash":64,"Skill Level":20,"UCI_LimitStrength":False}.items() if k in engine.options}
        engine.configure(opts)
        fs=[pathlib.Path(a.engine[-1])]
        if fs[0].suffix==".js":fs.append(fs[0].with_suffix(".wasm"))
        cfg={"name":name,"nodes":a.nodes,"perspective":"white","multiPV":1,"options":opts,"upstream":PIN,"sha256":{f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in fs if f.is_file()}}
        result=[]
        for i,g in enumerate(games,1):
            out=analyze(engine,g,a.nodes)
            assert len(out["positions"])==g["plies"]+1
            scores=[[r["cp"],r["mate"],r.get("depth"),r.get("nodes"),r.get("winner"),bool(r.get("terminal"))] for r in out["positions"]]
            assert all(r[0] is not None or r[1] is not None for r in scores)
            result.append({"id":g["id"],"scores":scores})
            print(f"{i}/{len(games)} {g['id']} {len(scores)} positions",flush=True)
        data={"version":1,"status":"evaluated-pilot","engine":cfg,"games":result,"source":"OmegaZero / Rook Epoch (Unlicense); analysis performed by Stockfish"}
        dump(a.out,data)
        print("PILOT_EVALUATED="+json.dumps(data,separators=(",",":")),flush=True)
    finally:engine.quit()
if __name__=="__main__":main()
