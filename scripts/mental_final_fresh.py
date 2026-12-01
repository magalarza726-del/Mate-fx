#!/usr/bin/env python3
"""New Lichess titled games, disjoint by player and observed FEN from the old corpus."""
import argparse, hashlib, io, json, pathlib, random, time, urllib.parse
import chess, chess.pgn
from collect_lichess import get
from build_chess_corpus import group
import selection_h1 as h1
OLD=pathlib.Path("assets/lmm/chess/corpus")
OUT=pathlib.Path("work/mental-final-fresh")
PREVIOUS=pathlib.Path("work/mental-final-prior")
h1.NODES=100000
TARGET=120
MINIMUM=80
SHARDS=12
SEED=912731
def read(p):return json.loads(p.read_text())
def write(p,o):h1.write(p,o)
def collect():
    manifest=read(OLD/"manifest.json")
    blocked_names={g[c].casefold() for g in manifest["games"] for c in ("white","black")}
    blocked_ids={g["id"] for g in manifest["games"]}
    seen=set()
    for g in manifest["games"]:
        for p in read(OLD/"games"/(g["id"]+".json"))["positions"]:seen.add(" ".join(p["fen"].split()[:4]))
    old_external=read(PREVIOUS/"manifest.json")
    for g in old_external["games"]:
        blocked_names.update(g[c].casefold() for c in ("white","black"))
        blocked_ids.add(g["id"])
        pg=chess.pgn.read_game(io.StringIO(read(PREVIOUS/"games"/(g["id"]+".json"))["pgn"]))
        b=pg.board()
        for mv in pg.mainline_moves():
            seen.add(h1.key(b));b.push(mv)
        seen.add(h1.key(b))
    for p in read(PREVIOUS/"dataset.json")["positions"]:
        seen.add(" ".join(p["fen"].split()[:4]))
        for c in p["candidates"]:seen.add(" ".join(c["fen"].split()[:4]))
    prior=read(OUT/"h2.json")
    for part in prior["parts"].values():
        for p in part:
            seen.add(" ".join(p["fen"].split()[:4]))
            for c in p["candidates"]:
                for l in [c["child"],c["proxy"],*c["replies"]]:seen.add(" ".join(l["fen"].split()[:4]))
    rng=random.Random(SEED);users=set()
    for perf in ("rapid","classical","blitz","bullet"):
        try:
            for u in json.loads(get("/api/player/top/200/"+perf,"application/json"))["users"]:
                if u.get("title") in ("GM","IM","FM") and u["id"].casefold() not in blocked_names:users.add(u["id"].casefold())
        except Exception as e:print("Leaderboard",perf,e,flush=True)
        time.sleep(1)
    queue=sorted(users);rng.shuffle(queue);visited=set();games=[];positions=[];appear={}
    for step in range(160):
        if not queue or len(games)>=TARGET:break
        uid=queue.pop(0)
        if uid in visited:continue
        visited.add(uid)
        query=urllib.parse.urlencode({"max":350,"rated":"true","perfType":"rapid,classical","clocks":"false","evals":"false","opening":"true"})
        try:raw=get("/api/games/user/"+urllib.parse.quote(uid,safe="")+"?"+query,"application/x-chess-pgn")
        except Exception as e:print("Export failed",uid,e,flush=True);continue
        stream=io.StringIO(raw);batch=[]
        while (g:=chess.pgn.read_game(stream)) is not None:
            a=g.headers;names={a.get(c,"?").casefold() for c in ("White","Black")}
            for c in ("White","Black"):
                n=a.get(c,"?").casefold()
                if a.get(c+"Title") in ("GM","IM","FM") and n not in blocked_names and n not in visited and n not in queue:queue.append(n)
            kind=group(a)
            if not kind or names.intersection(blocked_names) or "?" in names or g.errors or a.get("FEN") or a.get("Variant","Standard").lower() not in ("chess","standard") or a.get("Result") not in ("1-0","0-1","1/2-1/2") or not any(x in a.get("Event","").lower() for x in ("rapid","classical")):continue
            moves=list(g.mainline_moves())
            if len(moves)<20:continue
            gid=hashlib.sha256(" ".join(m.uci() for m in moves).encode()).hexdigest()[:24]
            if gid in blocked_ids:continue
            batch.append((g,kind,names,gid))
        rng.shuffle(batch)
        for g,kind,names,gid in batch:
            if len(games)>=TARGET:break
            if gid in blocked_ids or any(appear.get(n,0)>=5 for n in names):continue
            b=g.board();choices=[]
            for ply,m in enumerate(g.mainline_moves()):
                if ply>=8 and not b.is_game_over(claim_draw=False) and b.legal_moves.count()>=2:choices.append((ply,b.copy(stack=True),m.uci()))
                b.push(m)
            rng.shuffle(choices)
            for ply,b,played in choices:
                keys={h1.key(b)}
                for m in list(b.legal_moves):
                    b.push(m);keys.add(h1.key(b));b.pop()
                if keys.intersection(seen):continue
                seen.update(keys);blocked_ids.add(gid)
                for n in names:appear[n]=appear.get(n,0)+1
                a=g.headers;entry={"id":gid,"group":kind,"white":a["White"],"black":a["Black"],"site":a.get("Site"),"date":a.get("UTCDate",a.get("Date"))}
                pgn=g.accept(chess.pgn.StringExporter(headers=True,variations=False,comments=False))
                write(OUT/"games"/(gid+".json"),{**entry,"pgn":pgn})
                games.append(entry);positions.append({"id":gid,"group":kind,"ply":ply,"fen":b.fen(),"played":played,"legal":b.legal_moves.count()});break
        print("External",step+1,len(games),len(queue),flush=True);time.sleep(1)
    if len(games)<MINIMUM:raise RuntimeError("Insufficient independent games: "+str(len(games)))
    write(OUT/"manifest.json",{"engine":manifest["engine"],"source":"https://lichess.org/api (rated rapid/classical PGN, new players)","license":manifest["license"],"games":games,"seed":SEED,"target":TARGET,"min":MINIMUM,"playerDisjoint":True,"excludesObservedOldFEN":True,"excludesPreviousExternal":True})
    write(OUT/"selection.json",{"seed":SEED,"nodes":h1.NODES,"positions":positions,"skipped":[]})
    print("External selected",len(games),flush=True)
def main():
    a=argparse.ArgumentParser();a.add_argument("mode",choices=["collect","evaluate","merge"]);a.add_argument("--shard",type=int,default=0);a.add_argument("--engine",nargs="+");args=a.parse_args()
    if args.mode=="collect":collect();return
    h1.ROOT=OUT;h1.WORK=OUT;h1.SHARDS=SHARDS;h1.SEED=SEED
    manifest=read(OUT/"manifest.json")
    if args.mode=="evaluate":h1.evaluate(manifest,args.shard,args.engine)
    else:h1.merge(manifest)
if __name__=="__main__":main()
