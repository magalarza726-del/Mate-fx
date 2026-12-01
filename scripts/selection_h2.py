#!/usr/bin/env python3
"""Reuse the verified H1 reference and enumerate every legal reply, with PGN history.
Training stores the material-worst reply (proxy). Validation/test store all replies."""
import json, pathlib
import chess
from selection_h1 import ROOT, load, key, write
WORK=pathlib.Path("work/selection-h2")
V={chess.PAWN:1,chess.KNIGHT:3,chess.BISHOP:3,chess.ROOK:5,chess.QUEEN:9,chess.KING:0}
def material(b):
    return sum(v*(len(b.pieces(t,chess.WHITE))-len(b.pieces(t,chess.BLACK))) for t,v in V.items())
def leaf(b):
    o=b.outcome(claim_draw=False)
    winner=None if o is None else 0 if o.winner is None else 1 if o.winner else -1
    return {"fen":b.fen(),"winner":winner}
def value(l,b,side):
    return side*(l["winner"]*1000000 if l["winner"] is not None else material(b))
def main():
    manifest=json.loads((ROOT/"manifest.json").read_text())
    data=json.loads((WORK/"dataset.json").read_text())
    parts=json.loads((WORK/"partitions.json").read_text())
    entries={e["id"]:e for e in manifest["games"]}
    assert data["sha256"]==manifest["engine"]["sha256"] and data["nodes"]==20000 and data["seed"]==28411
    byid={p["id"]:p for p in data["positions"]}
    assert len(byid)==len(data["positions"])==1000 and set(byid)==set(entries)
    assert len({i for v in parts.values() for i in v})==1000
    allseen=set(); result={}; skipped={}; counts={}
    for name in ("train","validation","test"):
        result[name]=[]; skipped[name]=[]; local=set(); nleaves=0
        for gid in parts[name]:
            p=byid[gid]; game=load(entries[gid]); b=game.board(); played=None
            for i,move in enumerate(game.mainline_moves()):
                if i==p["ply"]: played=move.uci();break
                b.push(move)
            assert b.fen()==p["fen"] and played==p["played"] and p["side"]==(1 if b.turn else -1)
            assert not b.is_game_over(claim_draw=False)
            legal={m.uci() for m in b.legal_moves}
            assert legal=={c["uci"] for c in p["candidates"]} and len(legal)==len(p["candidates"])==p["legal"]
            keys={key(b)}; cs=[]; total=0
            for c in p["candidates"]:
                assert (c["cp"] is None)!=(c["mate"] is None)
                b.push_uci(c["uci"]); assert b.fen()==c["fen"]; keys.add(key(b))
                child=leaf(b); replies=[]; best=None; worst=float("inf")
                if child["winner"] is not None:
                    best=child; replies=[child]; total+=1
                else:
                    for move in sorted(b.legal_moves,key=lambda m:m.uci()):
                        b.push(move); l=leaf(b); keys.add(key(b)); u=value(l,b,p["side"]);total+=1
                        if u<worst: worst=u;best=l
                        if name!="train": replies.append(l)
                        b.pop()
                    assert best is not None and (name=="train" or len(replies)==b.legal_moves.count())
                if name=="train": replies=[best]
                cs.append({**c,"child":child,"proxy":best,"replies":replies})
                b.pop()
            if keys.intersection(allseen):
                skipped[name].append(gid);continue
            local.update(keys); nleaves+=total
            result[name].append({**p,"candidates":cs})
            if len(result[name])%50==0: print(name,len(result[name]),nleaves,flush=True)
        allseen.update(local)
        counts[name]={"positions":len(result[name]),"moves":sum(len(p["candidates"]) for p in result[name]),"leaves":nleaves}
        if len(result[name])<.75*len(parts[name]): raise RuntimeError("Too many cross-partition transpositions: "+name)
    write(WORK/"h2.json",{"schema":"lmm-h2-dataset","reference":{"engine":data["engine"],"nodesPerMove":data["nodes"],"sha256":data["sha256"],"seed":data["seed"],"sourceRun":46573103555,"skipped":sum(map(len,skipped.values()))},"counts":counts,"skipped":skipped,"parts":result})
    print("H2 prepared",counts,"excluded",{k:len(v) for k,v in skipped.items()},flush=True)
if __name__=="__main__": main()
