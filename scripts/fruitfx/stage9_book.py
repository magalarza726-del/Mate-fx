"""Pinned external Lichess opening names/PGNs, deduplicated from all MateFX positions."""
import csv,hashlib,io,pathlib,random
from collections import defaultdict,Counter
import chess,chess.pgn
from evaluate import read
from build import digest
BOOK_COMMIT="48a8c0e733facfdc9a3723fe882e51ec28014074"
SCREEN_N=300;CONFIRM_N=350;SEED=28420
def key(fen):return " ".join(fen.split()[:4])
def order(s):return hashlib.sha256(f"{SEED}:{s}".encode()).hexdigest()
def select(root,book):
    ban=set()
    for f in sorted((root/"games").glob("*.json")):
        ban.update(key(r["fen"]) for r in read(f)["positions"])
    seen=set();all_rows=[];files={};counts=Counter()
    for letter in "abcde":
        f=book/(letter+".tsv");files[f.name]=digest(f)
        with f.open() as stream:
            for r in csv.DictReader(stream,delimiter="\t"):
                pg=chess.pgn.read_game(io.StringIO(r["pgn"]))
                if pg is None or pg.errors:raise ValueError("Book PGN")
                moves=list(pg.mainline_moves())[:24];moves=moves[:len(moves)//2*2]
                if len(moves)<10:continue
                b=pg.board()
                for m in moves:b.push(m)
                k=key(b.fen());counts["considered"]+=1
                if k in ban or k in seen or b.is_check() or b.is_game_over(claim_draw=True):continue
                # No engine-based selection. Reject positions with large raw material imbalance.
                mat=sum(v*(len(b.pieces(t,True))-len(b.pieces(t,False))) for t,v in [(1,100),(2,325),(3,325),(4,500),(5,1000)])
                if abs(mat)>100:continue
                seen.add(k)
                gid="ext-"+hashlib.sha256(k.encode()).hexdigest()[:24]
                all_rows.append({"id":gid,"eco":r["eco"],"name":r["name"],"moves":[x.uci() for x in moves],"fen":b.fen(),"materialDifferenceCp":mat})
    # ECO-level split; no ECO code (or final FEN4) shared between stages.
    # Allocate codes by deterministic alternating rank within each broad letter.
    groups=defaultdict(list)
    for r in all_rows:groups[r["eco"]].append(r)
    partitions={"screen":[],"confirm":[]};alloc={}
    for letter in "ABCDE":
        codes=sorted([c for c in groups if c.startswith(letter)],key=order)
        # Alternate by largest capped group, tie-break by seeded hash. Balanced group capacity.
        codes.sort(key=lambda c:-min(12,len(groups[c])))
        counts_local={"screen":0,"confirm":0}
        for c in codes:
            name=min(counts_local,key=lambda n:counts_local[n]/(SCREEN_N if n=="screen" else CONFIRM_N))
            r=sorted(groups[c],key=lambda x:order(x["id"]))[:12]
            alloc[c]=name;partitions[name]+=r;counts_local[name]+=len(r)
    # Round-robin broad ECO-letter strata, seeded within each.
    ops={}
    for name,n in (("screen",SCREEN_N),("confirm",CONFIRM_N)):
        rows=partitions[name];buckets={l:sorted([r for r in rows if r["eco"][0]==l],key=lambda r:order(r["id"])) for l in "ABCDE"}
        chosen=[]
        while len(chosen)<n:
            before=len(chosen)
            for l in "ABCDE":
                if buckets[l] and len(chosen)<n:chosen.append(buckets[l].pop(0))
            if len(chosen)==before:raise ValueError("Insufficient external positions "+name+" "+str(len(chosen)))
        ops[name]=chosen
    if {r["eco"] for r in ops["screen"]}&{r["eco"] for r in ops["confirm"]}:raise ValueError("ECO leakage")
    print("EXTERNAL BOOK",len(all_rows),len(partitions["screen"]),len(partitions["confirm"]),{k:dict(Counter(r["eco"][0] for r in v)) for k,v in ops.items()},flush=True)
    return {"source":"https://github.com/lichess-org/chess-openings","commit":BOOK_COMMIT,"license":"CC0-1.0","files":files,
        "eligible":len(all_rows),"partitions":{k:len(v) for k,v in partitions.items()},"openings":ops}
