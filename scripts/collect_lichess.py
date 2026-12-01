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
    users={}
    for perf in ("rapid","classical","blitz"):
        for u in json.loads(get("/api/player/top/200/"+perf,"application/json"))["users"]:
            if u.get("title") in ("GM","IM","FM"):users[u["id"]]=u["title"]
        time.sleep(1)
    # Older endpoint may not exist. Leaderboards alone are a documented fallback.
    try:
        for title in ("GM","IM","FM"):
            raw=get("/api/users/titled?"+urllib.parse.urlencode({"title":title,"online":"false"}),"application/x-ndjson")
            for line in raw.splitlines():
                try:
                    u=json.loads(line);uid=u if isinstance(u,str) else u.get("id") or u.get("username")
                    if uid:users.setdefault(uid,title)
                except (ValueError,AttributeError):pass
    except Exception as e:print("Optional titled list unavailable:",e,flush=True)
    rng=random.Random(28411); queues={k:[] for k in QUOTAS}
    for u,t in sorted(users.items()):queues["gm" if t=="GM" else "master"].append(u)
    for q in queues.values():rng.shuffle(q)
    chosen={k:0 for k in QUOTAS}; seen=set(); appearances={k:Counter() for k in QUOTAS}
    a.out.parent.mkdir(parents=True,exist_ok=True)
    with a.out.open("w",encoding="utf-8") as out:
        for step in range(a.max_users):
            k=max((k for k in QUOTAS if queues[k] and chosen[k]<QUOTAS[k]*2),key=lambda k:1-chosen[k]/(QUOTAS[k]*2),default=None)
            if k is None:break
            uid=queues[k].pop()
            query=urllib.parse.urlencode({"max":500,"rated":"true","perfType":"rapid,classical","clocks":"false","evals":"false","opening":"true"})
            try:raw=get("/api/games/user/"+urllib.parse.quote(uid,safe="")+"?"+query,"application/x-chess-pgn")
            except Exception as e:print(uid,e,flush=True);continue
            stream=io.StringIO(raw)
            while (g:=chess.pgn.read_game(stream)) is not None:
                h=g.headers;kind=group(h)
                if kind!=k or g.errors or h.get("Result") not in ("1-0","0-1","1/2-1/2") or h.get("FEN") or not any(s in h.get("Event","").lower() for s in ("rapid","classical")):continue
                moves=list(g.mainline_moves());key=tuple(m.uci() for m in moves);names={h["White"].casefold(),h["Black"].casefold()}
                if len(moves)<20 or key in seen or any(appearances[k][n]>=45 for n in names):continue
                seen.add(key);chosen[k]+=1
                for n in names:appearances[k][n]+=1
                out.write(g.accept(chess.pgn.StringExporter(headers=True,variations=False,comments=False))+"\n\n")
            print(step+1,uid,dict(chosen),flush=True);time.sleep(1)
    # Actual final selection and quota validation occurs in the builder.
    if any(chosen[k]<QUOTAS[k] for k in QUOTAS):raise SystemExit("Not enough eligible games: "+str(chosen))
if __name__=="__main__":main()
