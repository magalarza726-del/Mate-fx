"""Independent local ledger for SLS-P15. Complex passer/draw terms use explicit full fallback."""
from collections import Counter
import chess
from single_local_ledger import MATERIAL_SL, MOB, sign, relrank, mat_value, pair, threat, activity, touches

PST_AXIS=(0,20,30,40,40,30,20,0)
BONUS={2:0,3:0,4:26,5:77,6:154,7:256}
def pst(p,s):
    if not p:return 0
    r=relrank(s,p.color);f=chess.square_file(s)
    if p.piece_type==chess.PAWN:return sign(p.color)*5*(r-4)
    if p.piece_type==chess.KNIGHT:return sign(p.color)*(-105 if r==8 and f in (0,7) else PST_AXIS[f]+PST_AXIS[r-1]-60)
    return 0

def pawns_by_file(b):
    return {c:tuple(tuple(sorted(chess.square_rank(s)+1 for s in b.pieces(chess.PAWN,c) if chess.square_file(s)==f)) for f in range(8)) for c in (True,False)}
def ranks(files,c,f,view):
    if not 0<=f<8:return ()
    x=files[c][f]
    return x if view else tuple(9-r for r in x)

def pawn_file_score(files,c,f):
    own=ranks(files,c,f,c)
    near=ranks(files,c,f-1,c)+ranks(files,c,f+1,c)
    same=own+ranks(files,not c,f,c)
    enemies=ranks(files,not c,f-1,c)+ranks(files,not c,f+1,c)
    score=0;passed=False
    for r in own:
        doubled=any(t<r for t in own);isolated=not near
        backward=bool(near) and all(t>r for t in near)
        if backward:
            if r+1 in near:
                if r+1 not in same and not any(x in enemies for x in (r+1,r+2)):backward=False
            elif r==2 and r+2 in near and not any(x in same for x in (r+1,r+2)) and not any(x in enemies for x in (r+1,r+2,r+3)):backward=False
        score-=15*(int(doubled)+int(isolated)+int(backward))
        if not any(t>r for t in same):
            if not any(t>r for t in enemies):passed=True
            elif sum(t<=r for t in near)>=sum(t>r for t in enemies) and near.count(r-1)>=enemies.count(r+1):
                score+=10+(70*BONUS[r]+128)//256
    return sign(c)*score,passed

def shelter(files,c,f,r):
    h=0
    for j in (f-1,f,f+1):
        if 0<=j<8:
            p=min((x for x in ranks(files,c,j,c) if x>=r),default=8)
            h+=(2 if j==f else 1)*(36-(8-p)**2)
    return h or 11
def king_score(b,files,c):
    k=b.king(c);f=chess.square_file(k);r=relrank(k,c)
    if threat(b,not c):
        h=shelter(files,c,f,r);opts=[h]
        if b.has_kingside_castling_rights(c):opts.append(shelter(files,c,6,1))
        if b.has_queenside_castling_rights(c):opts.append(shelter(files,c,1,1))
        return sign(c)*(-5*(r-1)+20*int(r==1 and f in (1,6))-(h+min(opts))//2)
    return sign(c)*10*(min(f,7-f)+min(r-1,8-r)-4)

def exceptional_draw(b):
    # Sufficient, conservative gate: in ordinary positions both sides have >=2 pawns
    # and at least a N/R/Q. Outside it, never guess the original draw multiplier.
    return any(len(b.pieces(chess.PAWN,c))<=1 or not any(b.pieces(t,c) for t in (chess.KNIGHT,chess.ROOK,chess.QUEEN)) for c in (True,False))

class Ledger:
    def __init__(self,b,cost=None):
        self.b=b.copy(stack=False);self.map=b.piece_map()
        self.material=sum(mat_value(p) for p in self.map.values())+pair(b)
        self.pst=sum(pst(p,s) for s,p in self.map.items())
        self.acts={s:activity(b,s,p) for s,p in self.map.items() if p.piece_type in MOB}
        self.files=pawns_by_file(b);self.pawns={(c,f):pawn_file_score(self.files,c,f) for c in (True,False) for f in range(8)}
        self.kings={c:king_score(b,self.files,c) for c in (True,False)}
        if cost is not None:
            cost['rootBuilds']+=1;cost['rootMaterialTerms']+=sum(p.piece_type!=chess.KING for p in self.map.values())+2
            cost['rootPstTerms']+=sum(p.piece_type in (1,2) for p in self.map.values());cost['rootActivityPieces']+=len(self.acts)
            cost['rootPawnPieces']+=sum(len(b.pieces(chess.PAWN,c)) for c in (True,False));cost['rootKingSides']+=2
    def terms(self):
        return {'material':self.material,'pst':self.pst,'pawns':sum(x[0] for x in self.pawns.values()),'activity':sum(self.acts.values()),'king':sum(self.kings.values())}
    def has_passers(self):return any(x[1] for x in self.pawns.values())
    def update(self,b,cost):
        new=Ledger.__new__(Ledger);new.b=b.copy(stack=False);new.map=b.piece_map()
        changed={s for s in self.map.keys()|new.map.keys() if self.map.get(s)!=new.map.get(s)}
        cost['updates']+=1;cost['changedSquares']+=len(changed)
        new.material=self.material+sum(mat_value(new.map.get(s))-mat_value(self.map.get(s)) for s in changed)+pair(b)-pair(self.b)
        new.pst=self.pst+sum(pst(new.map.get(s),s)-pst(self.map.get(s),s) for s in changed)
        cost['fullMaterialTerms']+=sum(p.piece_type!=chess.KING for p in new.map.values())+2
        cost['deltaMaterialTerms']+=sum(p is not None and p.piece_type!=chess.KING for s in changed for p in (self.map.get(s),new.map.get(s)))+(2 if pair(b)!=pair(self.b) else 0)
        cost['fullPstTerms']+=sum(p.piece_type in (1,2) for p in new.map.values())
        cost['deltaPstTerms']+=sum(p is not None and p.piece_type in (1,2) for s in changed for p in (self.map.get(s),new.map.get(s)))
        new.files=pawns_by_file(b)
        changed_files={f for f in range(8) if any(new.files[c][f]!=self.files[c][f] for c in (True,False))}
        affected={j for f in changed_files for j in (f-1,f,f+1) if 0<=j<8}
        cost['fullPawnPieces']+=sum(len(b.pieces(1,c)) for c in (True,False))
        new.pawns=dict(self.pawns)
        for c in (True,False):
            for f in affected:
                new.pawns[c,f]=pawn_file_score(new.files,c,f);cost['deltaPawnFiles']+=1;cost['deltaPawnPieces']+=len(new.files[c][f])
        global_rq=bool(changed_files) or any(b.king(c)!=self.b.king(c) or threat(b,c)!=threat(self.b,c) for c in (True,False))
        new.acts={}
        for s,p in new.map.items():
            if p.piece_type not in MOB:continue
            cost['fullActivityPieces']+=1
            if s not in self.acts or self.map.get(s)!=p or touches(s,p,changed) or (global_rq and p.piece_type in (chess.ROOK,chess.QUEEN)):
                new.acts[s]=activity(b,s,p);cost['deltaActivityPieces']+=1
            else:new.acts[s]=self.acts[s];cost['reusedActivityPieces']+=1
        new.kings=dict(self.kings);cost['fullKingSides']+=2
        for c in (True,False):
            if changed_files or b.king(c)!=self.b.king(c) or threat(b,not c)!=threat(self.b,not c) or b.has_kingside_castling_rights(c)!=self.b.has_kingside_castling_rights(c) or b.has_queenside_castling_rights(c)!=self.b.has_queenside_castling_rights(c):
                new.kings[c]=king_score(b,new.files,c);cost['deltaKingSides']+=1
        return new
    def verify(self,t):
        # Early draw return produces only material/PST/pawn terms.
        for k,v in self.terms().items():
            if k in t['terms'] and t['terms'][k]!=[v,0]:raise AssertionError((k,v,t['terms'][k],self.b.fen()))
        if t['cp'] is not None and not self.has_passers() and not exceptional_draw(self.b):
            assert t['draw']==[16,16] and t['cp']==max(-29744,min(29744,sum(self.terms().values()))),(self.b.fen(),t,self.terms())

def score(ledger,b,engine,cost):
    """Returns static white-relative score. Exact if not in check.
    Explicit full native fallback for complex passer/draw positions; never silently zero a term.
    """
    if b.is_check():
        cost['checkFallback']+=1
        return ledger.material
    if ledger.has_passers() or exceptional_draw(b):
        cost['exceptionFullCalls']+=1
        if ledger.has_passers():cost['passerFallback']+=1
        if exceptional_draw(b):cost['drawFallback']+=1
        t=engine.static(b);ledger.verify(t)
        assert t['cp'] is not None
        return t['cp']
    cost['incrementalScores']+=1
    return max(-29744,min(29744,sum(ledger.terms().values())))
