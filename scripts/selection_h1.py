#!/usr/bin/env python3
"""Reproducible H1 corpus: one unique parent per game, every legal root move."""
import argparse, hashlib, io, json, pathlib, random
import chess, chess.engine, chess.pgn

ROOT=pathlib.Path("assets/lmm/chess/corpus")
WORK=pathlib.Path("work/selection-h1")
NODES=20000
SEED=28411
SHARDS=20

def write(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(data,separators=(",",":"),allow_nan=False),encoding="utf-8")

def key(board):
    return " ".join(board.fen(en_passant="legal").split()[:4])

def load(entry):
    data=json.loads((ROOT/"games"/(entry["id"]+".json")).read_text())
    game=chess.pgn.read_game(io.StringIO(data["pgn"]))
    if game is None or game.errors: raise ValueError(entry["id"])
    return game

def select(manifest):
    seen=set(); selected=[]; skipped=[]
    for entry in sorted(manifest["games"],key=lambda x:x["id"]):
        game=load(entry); board=game.board(); choices=[]
        for ply,move in enumerate(game.mainline_moves()):
            if ply>=8 and not board.is_game_over(claim_draw=False) and board.legal_moves.count()>=2:
                choices.append((ply,board.copy(stack=True),move.uci()))
            board.push(move)
        rng=random.Random(str(SEED)+entry["id"]); rng.shuffle(choices)
        chosen=None
        for ply,b,played in choices:
            keys={key(b)}
            for move in b.legal_moves:
                b.push(move); keys.add(key(b)); b.pop()
            if seen.intersection(keys): continue
            seen.update(keys)
            chosen={"id":entry["id"],"group":entry["group"],"ply":ply,"fen":b.fen(),"played":played,"legal":b.legal_moves.count()}
            selected.append(chosen); break
        if chosen is None: skipped.append(entry["id"])
    if len(selected)<900: raise RuntimeError("Insufficient distinct parents: "+str(len(selected)))
    write(WORK/"selection.json",{"seed":SEED,"nodes":NODES,"positions":selected,"skipped":skipped})
    print("Selected",len(selected),"parents;",sum(p["legal"] for p in selected),"legal alternatives; skipped",len(skipped),flush=True)

def evaluate(manifest,shard,command):
    spec=json.loads((WORK/"selection.json").read_text())
    entries={g["id"]:g for g in manifest["games"]}; out=[]
    with chess.engine.SimpleEngine.popen_uci(command,timeout=120) as engine:
        if "stockfish" not in engine.id.get("name","").lower() or "18" not in engine.id["name"]: raise RuntimeError(engine.id)
        path=pathlib.Path(command[-1])
        hashes={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in [path,path.with_suffix(".wasm")]}
        if hashes!=manifest["engine"]["sha256"]: raise RuntimeError("Stockfish hash mismatch")
        opts={k:v for k,v in manifest["engine"]["options"].items() if k in engine.options}
        engine.configure(opts)
        for p in spec["positions"][shard::SHARDS]:
            game=load(entries[p["id"]]); b=game.board()
            for i,move in enumerate(game.mainline_moves()):
                if i==p["ply"]: break
                b.push(move)
            if b.fen()!=p["fen"]: raise RuntimeError("Replay mismatch")
            sign=1 if b.turn else -1; candidates=[]
            for move in sorted(b.legal_moves,key=lambda m:m.uci()):
                san=b.san(move); b.push(move)
                fen=b.fen(); outcome=b.outcome(claim_draw=False); b.pop()
                terminal=None; cp=mate=None
                if outcome:
                    if outcome.winner is None: cp=0; terminal="draw"
                    else: mate=1 if outcome.winner else -1; terminal="mate"
                else:
                    if "Clear Hash" in engine.options: engine.configure({"Clear Hash":None})
                    info=engine.analyse(b,chess.engine.Limit(nodes=NODES),root_moves=[move],game=object())
                    score=info["score"].white(); cp=score.score(); mate=score.mate()
                    if cp is None and (mate is None or mate==0): raise RuntimeError("Invalid root score")
                    if not info.get("pv") or info["pv"][0]!=move: raise RuntimeError("Incorrect root move")
                candidates.append({"uci":move.uci(),"san":san,"fen":fen,"cp":cp,"mate":mate,"terminal":terminal})
            if len(candidates)!=p["legal"]: raise RuntimeError("Incomplete move list")
            out.append({**p,"side":sign,"candidates":candidates})
            print(shard,len(out),p["id"],len(candidates),flush=True)
    write(WORK/("shard-"+str(shard)+".json"),{"shard":shard,"nodes":NODES,"engine":manifest["engine"]["name"],"sha256":hashes,"positions":out})

def merge(manifest):
    spec=json.loads((WORK/"selection.json").read_text()); expected={p["id"]:p for p in spec["positions"]}; results={}
    for shard in range(SHARDS):
        data=json.loads((WORK/("shard-"+str(shard)+".json")).read_text())
        if data["shard"]!=shard or data["nodes"]!=NODES or data["sha256"]!=manifest["engine"]["sha256"]: raise ValueError("Mismatch")
        for p in data["positions"]:
            e=expected[p["id"]]
            if p["id"] in results or any(p[k]!=e[k] for k in e): raise ValueError("Duplicate or mismatched parent")
            b=chess.Board(p["fen"]); moves={m.uci() for m in b.legal_moves}
            if len(p["candidates"])!=len(moves) or {c["uci"] for c in p["candidates"]}!=moves: raise ValueError("Incomplete legal alternatives")
            for c in p["candidates"]:
                b.push_uci(c["uci"])
                if b.fen()!=c["fen"] or (c["cp"] is None)==(c["mate"] is None): raise ValueError("Invalid candidate")
                b.pop()
            results[p["id"]]=p
    if results.keys()!=expected.keys(): raise ValueError("Missing parent")
    write(WORK/"dataset.json",{"seed":SEED,"nodes":NODES,"engine":manifest["engine"]["name"],"sha256":manifest["engine"]["sha256"],"positions":[results[p["id"]] for p in spec["positions"]],"skipped":spec["skipped"]})
    print("Merged",len(results),"parents",flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser(); p.add_argument("mode",choices=["select","evaluate","merge"]); p.add_argument("--shard",type=int,default=0); p.add_argument("--engine",nargs="+")
    a=p.parse_args(); manifest=json.loads((ROOT/"manifest.json").read_text())
    assert len(manifest["games"])==1000
    if a.mode=="select": select(manifest)
    elif a.mode=="evaluate": evaluate(manifest,a.shard,a.engine)
    else: merge(manifest)
