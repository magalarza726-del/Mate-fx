#!/usr/bin/env python3
"""Collect titled rapid/classical games from Lichess public API, sequentially."""
import argparse,io,json,random,time,urllib.request,urllib.parse,urllib.error,pathlib
from collections import Counter
import chess.pgn
from build_chess_corpus import group,QUOTAS,collect,dump
UA="LMM Chess Research https://github.com/magalarza726-del/Mate-fx"
def get(path,accept):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request("https://lichess.org"+path,headers={"User-Agent":UA,"Accept":accept}),timeout=180) as r:return r.read().decode()
        except urllib.error.HTTPError as e:
            if e.code not in (429,502,503,504):raise
            time.sleep(max(60 if e.code==429 else 5,int(e.headers.get("Retry-After","0") or 0))*(attempt+1))
    raise RuntimeError("Lichess unavailable")
def main():
    p=argparse.ArgumentParser();p.add_argument("--out",type=pathlib.Path,required=True);p.add_argument("--max-users",type=int,default=400);a=p.parse_args()
    rng=random.Random(28411);users={};queues={k:[] for k in QUOTAS};queued=set();visited=set()
    def discover(uid,title,priority=False):
        uid=uid.strip().casefold()
        if title not in ("GM","IM","FM") or not uid or uid in queued:return
        k="gm" if title=="GM" else "master"
        queued.add(uid);users[uid]=title
        if priority:queues[k].insert(0,uid)
        else:queues[k].append(uid)
    # Only documented leaderboard and game-export endpoints. No removed titled-list endpoint.
    for perf in ("rapid","classical","blitz","bullet"):
        try:
            for u in json.loads(get("/api/player/top/200/"+perf,"application/json"))["users"]:
                discover(u["id"],u.get("title"))
        except Exception as e:print("Leaderboard",perf,e,flush=True)
        time.sleep(1)
    for q in queues.values():rng.shuffle(q)
    chosen={k:0 for k in QUOTAS};seen=set();appearances={k:Counter() for k in QUOTAS}
    a.out.parent.mkdir(parents=True,exist_ok=True)
    with a.out.open("w",encoding="utf-8") as out:
        for step in range(a.max_users):
            available=[k for k in QUOTAS if queues[k] and chosen[k]<QUOTAS[k]]
            if not available:break
            k=max(available,key=lambda k:1-chosen[k]/QUOTAS[k])
            uid=queues[k].pop(0)
            if uid in visited:continue
            visited.add(uid)
            # A player already at quota can still discover useful rivals, so query them too.
            query=urllib.parse.urlencode({"max":1200,"rated":"true","perfType":"rapid,classical","clocks":"false","evals":"false","opening":"true"})
            print("Request",step+1,uid,"queued", {k:len(v) for k,v in queues.items()},flush=True)
            try:raw=get("/api/games/user/"+urllib.parse.quote(uid,safe="")+"?"+query,"application/x-chess-pgn")
            except Exception as e:print("Request failed",uid,e,flush=True);time.sleep(1);continue
            stream=io.StringIO(raw);batch=[]
            while (g:=chess.pgn.read_game(stream)) is not None:
                h=g.headers
                # Discover titled opponents even if this particular game is not selected.
                for side in ("White","Black"):
                    discover(h.get(side,""),h.get(side+"Title","").upper(),priority=True)
                kind=group(h)
                if not kind or chosen[kind]>=QUOTAS[kind] or g.errors or h.get("Result") not in ("1-0","0-1","1/2-1/2") or h.get("FEN") or h.get("Variant","Standard").lower() not in ("chess","standard") or not any(s in h.get("Event","").lower() for s in ("rapid","classical")):continue
                if any(h.get(v,"?")=="?" for v in ("White","Black")):continue
                moves=list(g.mainline_moves());key=tuple(m.uci() for m in moves);names={h["White"].casefold(),h["Black"].casefold()}
                if len(moves)<20 or key in seen:continue
                batch.append((g,kind,key,names))
            rng.shuffle(batch)
            for g,kind,key,names in batch:
                if chosen[kind]>=QUOTAS[kind] or key in seen or any(appearances[kind][n]>=30 for n in names):continue
                seen.add(key);chosen[kind]+=1
                for n in names:appearances[kind][n]+=1
                out.write(g.accept(chess.pgn.StringExporter(headers=True,variations=False,comments=False))+"\n\n")
            out.flush()
            print("Progress",step+1,dict(chosen),"discovered",len(queued),"remaining",{k:len(v) for k,v in queues.items()},flush=True)
            if chosen==QUOTAS:break
            time.sleep(1)
    if chosen!=QUOTAS:raise SystemExit("Not enough eligible games: "+str(chosen)+"; discovered "+str(len(queued)))
if __name__=="__main__":main()
