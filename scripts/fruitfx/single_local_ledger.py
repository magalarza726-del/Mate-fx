"""Exact independent Single Local v9 material/PST/activity ledger; conservative invalidation."""
import chess
from collections import Counter
MATERIAL_SL={chess.PAWN:85,chess.KNIGHT:325,chess.BISHOP:325,chess.ROOK:500,chess.QUEEN:1000,chess.KING:0}
PST=[[-15, -15, -15, -15, -15, -15, -15, -15, -10, -10, -10, -10, -10, -10, -10, -10, -5, -5, -5, -5, -5, -5, -5, -5, 0, 0, 0, 0, 0, 0, 0, 0, 5, 5, 5, 5, 5, 5, 5, 5, 10, 10, 10, 10, 10, 10, 10, 10, 15, 15, 15, 15, 15, 15, 15, 15, 20, 20, 20, 20, 20, 20, 20, 20], [-60, -40, -30, -20, -20, -30, -40, -60, -40, -20, -10, 0, 0, -10, -20, -40, -30, -10, 0, 10, 10, 0, -10, -30, -20, 0, 10, 20, 20, 10, 0, -20, -20, 0, 10, 20, 20, 10, 0, -20, -30, -10, 0, 10, 10, 0, -10, -30, -40, -20, -10, 0, 0, -10, -20, -40, -105, -40, -30, -20, -20, -30, -40, -105], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [-30, -20, -15, -10, -10, -15, -20, -30, -20, -10, -5, 0, 0, -5, -10, -20, -15, -5, 0, 5, 5, 0, -5, -15, -10, 0, 5, 10, 10, 5, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -15, -5, 0, 5, 5, 0, -5, -15, -20, -10, -5, 0, 0, -5, -10, -20, -30, -20, -15, -10, -10, -15, -20, -30], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]
MOB={chess.KNIGHT:(4,4),chess.BISHOP:(6,5),chess.ROOK:(7,3),chess.QUEEN:(13,2)}
def sign(c):return 1 if c else -1
def relrank(s,c):return chess.square_rank(s)+1 if c else 8-chess.square_rank(s)
def pst_value(p,s):return 0 if p is None else sign(p.color)*PST[p.piece_type-1][s if p.color else chess.square_mirror(s)]
def mat_value(p):return 0 if p is None else sign(p.color)*MATERIAL_SL[p.piece_type]
def pair(b):return 50*(int(len(b.pieces(chess.BISHOP,True))>=2)-int(len(b.pieces(chess.BISHOP,False))>=2))
def threat(b,c):return len(b.pieces(chess.QUEEN,c))>=1 and sum(len(b.pieces(t,c)) for t in MOB)>=2
def activity(b,s,p):
    c=p.color;t=p.piece_type;unit,w=MOB[t];v=w*(len(b.attacks(s)&chess.SquareSet(~b.occupied_co[c]&chess.BB_ALL))-unit)
    if t==chess.ROOK:
        f=chess.square_file(s);mask=chess.BB_FILES[f];v-=10
        if not (int(b.pieces(chess.PAWN,c))&mask):
            v+=10
            if not (int(b.pieces(chess.PAWN,not c))&mask):v+=10
            if threat(b,c):
                d=abs(f-chess.square_file(b.king(not c)))
                if d<=1:v+=5 if d==1 else 10
    if t in (chess.ROOK,chess.QUEEN) and relrank(s,c)==7 and (relrank(b.king(not c),c)==8 or any(relrank(x,not c)==2 for x in b.pieces(chess.PAWN,not c))):v+=30 if t==chess.ROOK else 15
    return sign(c)*v

def touches(s,p,changed):
    for q in changed:
        a=abs(chess.square_file(s)-chess.square_file(q));b=abs(chess.square_rank(s)-chess.square_rank(q))
        if a==b==0:return True
        if p.piece_type==chess.KNIGHT and sorted((a,b))==[1,2]:return True
        if p.piece_type in (chess.BISHOP,chess.QUEEN) and a==b:return True
        if p.piece_type in (chess.ROOK,chess.QUEEN) and (a==0 or b==0):return True
    return False
class Ledger:
    def __init__(self,b):
        self.b=b.copy(stack=False);self.map=b.piece_map();self.material=sum(mat_value(p) for p in self.map.values())+pair(b);self.pst=sum(pst_value(p,s) for s,p in self.map.items());self.acts={s:activity(b,s,p) for s,p in self.map.items() if p.piece_type in MOB}
    def components(self):return {'material':self.material,'pst':self.pst,'activity':sum(self.acts.values())}
    def update(self,child):
        new=Ledger.__new__(Ledger);new.b=child.copy(stack=False);new.map=child.piece_map();changed={s for s in set(self.map)|set(new.map) if self.map.get(s)!=new.map.get(s)}
        new.material=self.material+sum(mat_value(new.map.get(s))-mat_value(self.map.get(s)) for s in changed)+pair(child)-pair(self.b)
        new.pst=self.pst+sum(pst_value(new.map.get(s),s)-pst_value(self.map.get(s),s) for s in changed)
        pawn_changed=any(getattr(p,'piece_type',None)==chess.PAWN for s in changed for p in (self.map.get(s),new.map.get(s)))
        king_changed=any(self.b.king(c)!=child.king(c) for c in (True,False));threat_changed=any(threat(self.b,c)!=threat(child,c) for c in (True,False));global_rook_queen=pawn_changed or king_changed or threat_changed
        new.acts={};cost=Counter();cost['fullMaterialPieceTerms']=sum(p.piece_type!=chess.KING for p in new.map.values())+2;cost['incrementalMaterialPieceTerms']=sum(p is not None and p.piece_type!=chess.KING for s in changed for p in (self.map.get(s),new.map.get(s)))+2
        cost['fullPstTerms']=sum(p.piece_type in (chess.PAWN,chess.KNIGHT,chess.QUEEN) for p in new.map.values());cost['incrementalPstTerms']=sum(p is not None and p.piece_type in (chess.PAWN,chess.KNIGHT,chess.QUEEN) for s in changed for p in (self.map.get(s),new.map.get(s)))
        for s,p in new.map.items():
            if p.piece_type not in MOB:continue
            cost['fullActivityPieces']+=1
            if s not in self.acts or self.map.get(s)!=p or touches(s,p,changed) or (global_rook_queen and p.piece_type in (chess.ROOK,chess.QUEEN)):
                new.acts[s]=activity(child,s,p);cost['incrementalActivityPieces']+=1
            else:new.acts[s]=self.acts[s];cost['activityPiecesReused']+=1
        cost['changedSquares']=len(changed);cost['pawnStructureReusable']=int(not pawn_changed);return new,cost
    def verify(self,t):
        terms=t['terms']
        for k,v in self.components().items():
            if k in terms:assert terms[k]==[v,0],(k,terms[k],v,self.b.fen())
        if t['cp'] is not None and all(k in terms for k in ('material','pst','pawns','activity','king','passer','patterns')):
            n=sum(v[0] for v in terms.values());m=t['draw'][0 if n>0 else 1];expected=max(-29744,min(29744,int(n*m/16)));assert expected==t['cp'],(expected,t,self.b.fen())
