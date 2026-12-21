#!/usr/bin/env python3
"""Train small interpretable PST/material/term models using TRAIN games only."""
import argparse, hashlib, pathlib, math
import numpy as np
import chess
from evaluate import ROOT, read, write
from engine import Fruit
from build import digest
DATA=ROOT.parent/"fruit-lab-data"
SEED=28416
PIECES=("P","N","B","R","Q","K")
LEGACY_NAMES=["P file","P central pawns","N center","N advance","N trapped corner","B center","B back rank","B diagonal","R file","Q center","Q back rank","K center","K file","K rank"]
COMPACT_NAMES=["P file center","P advance","N center","N trapped corner","B center","B diagonal","R file center","Q center","K center","K homeward","K castled file"]
OLD=np.array([[5,10,5,5,-100,2,-10,4,3,0,-5,0,10,10],[0,0,5,0,0,3,0,0,0,4,0,12,0,0]],dtype=float)
MAT=np.array([85,325,325,500,1000,50],dtype=float)
TERM_NAMES=["pawns","activity","king","passer","patterns"]

def bases():
    A=np.zeros((6,64,len(LEGACY_NAMES)));B=np.zeros((6,64,len(COMPACT_NAMES)))
    c=[-3,-1,0,1,1,0,-1,-3];n=[-4,-2,0,1,1,0,-2,-4];nr=[-2,-1,0,1,2,3,2,1]
    rf=[-2,-1,0,1,1,0,-1,-2];kf=[3,4,2,0,0,2,4,3];kr=[1,0,-2,-3,-4,-5,-6,-7]
    for sq in range(64):
        f=sq%8;r=sq//8;center=c[f]+c[r];diag=int(f==r or f+r==7);trap=int(r==7 and f in (0,7));back=int(r==0)
        A[0,sq,0]=c[f];A[0,sq,1]=([0,0,1,2,1,0,0,0][r] if f in (3,4) else 0)
        A[1,sq,2:5]=[n[f]+n[r],nr[r],trap]
        A[2,sq,5:8]=[center,back,diag];A[3,sq,8]=rf[f]
        A[4,sq,9:11]=[center,back];A[5,sq,11:14]=[center,kf[f],kr[r]]
        B[0,sq,0:2]=[c[f],r-3];B[1,sq,2:4]=[center,trap]
        B[2,sq,4:6]=[center,diag];B[3,sq,6]=c[f];B[4,sq,7]=center
        B[5,sq,8:11]=[center,7-r,int(r==0 and f in (1,6))]
    return A,B
A,B=bases()
LEGACY_TABLES=np.stack([A@OLD[0],A@OLD[1]],axis=-1)

def signed_features(b):
    x=np.zeros((6,64),dtype=int);mat=[]
    for t in range(1,7):
        w=b.pieces(t,True);bl=b.pieces(t,False)
        for sq in w:x[t-1,sq]+=1
        for sq in bl:x[t-1,sq^56]-=1
        if t<6:mat.append(len(w)-len(bl))
    mat.append(int(len(b.pieces(3,True))>=2)-int(len(b.pieces(3,False))>=2))
    return x,np.array(mat,dtype=float)

def hfit(x,y,prior,penalty,bounds,quantum):
    """Ridge anchored to historical coefficients, Huber residual clipping; quantize."""
    x=np.asarray(x,float);y=np.asarray(y,float);prior=np.asarray(prior,float)
    lam=len(y)*penalty;d=np.zeros_like(prior);target=y-x@prior
    for _ in range(8):
        err=target-x@d;w=np.minimum(1,150/np.maximum(np.abs(err),1))
        d=np.linalg.solve(x.T@(x*w[:,None])+lam*np.eye(len(prior)),x.T@(target*w))
    z=np.clip(prior+d,bounds[0],bounds[1])
    return np.clip(np.round(z/quantum)*quantum,bounds[0],bounds[1])

def sample(root,ids,per_phase=3):
    seen=set()
    for gid in sorted(ids,key=lambda x:hashlib.sha256(f"{SEED}:{x}".encode()).hexdigest()):
        g=read(root/"games"/(gid+".json"));buckets=[[],[],[]]
        for r in g["positions"]:
            if r["cp"] is None or abs(r["cp"])>500:continue
            b=chess.Board(r["fen"])
            if b.is_check() or b.is_game_over(claim_draw=False):continue
            k=" ".join(r["fen"].split()[:4])
            if k in seen:continue
            n=sum(len(b.pieces(t,c))*w for t,w in [(2,1),(3,1),(4,2),(5,4)] for c in (True,False))
            buckets[0 if n>=18 else 2 if n<=6 else 1].append((b,r,k))
        for bucket in buckets:
            chosen=sorted(bucket,key=lambda v:hashlib.sha256(f"{SEED}:{gid}:{v[1]['ply']}".encode()).hexdigest())
            n=0
            for b,r,k in chosen:
                if k in seen:continue
                seen.add(k);yield gid,b,r
                n+=1
                if n==per_phase:break

def fit(a):
    parts=read(DATA/"full/ablation.json")["parts"];ids=parts["train"]["games"]
    if a.smoke:ids=ids[:10]
    m=read(a.builds/"builds.json");bin=a.builds/m["models"]["fx3"]["binary"]
    if digest(bin)!=m["models"]["fx3"]["sha256"]:raise ValueError("FX3 hash")
    X=[];XC=[];XM=[];XT=[];Y=[];BASE=[];PV=[];CV=[];MV=[];TV=[];groups=set()
    with Fruit(bin) as eng:
        for gid,b,r in sample(a.root,ids):
            eng.position(b,reset=False);s=eng.static(b,position=False)
            if s["cp"] is None or s.get("draw")!=[16,16] or set(s["terms"])!={"material","pst","pawns","activity","king","passer","patterns"}:continue
            phase=s["phase"]/256;x,mat=signed_features(b)
            z=np.einsum("ps,psf->f",x,A);co=np.einsum("ps,psf->f",x,B)
            expected=np.rint(OLD@z).astype(int).tolist()
            if expected!=s["terms"]["pst"]:raise ValueError(f"PST reproduction mismatch {gid} {expected} {s['terms']['pst']}")
            mm=float(mat@MAT)
            if [int(mm),int(mm)]!=s["terms"]["material"]:raise ValueError("Material reproduction mismatch")
            terms=np.array([np.dot(s["terms"][k],[1-phase,phase]) for k in TERM_NAMES])
            feat=np.concatenate([(1-phase)*z,phase*z])
            X.append(feat);XC.append(co);XM.append(mat);XT.append(terms);Y.append(r["cp"]);BASE.append(s["cp"])
            PV.append(float(feat@OLD.ravel()));MV.append(mm);TV.append(float(terms.sum()));groups.add(gid)
    if len(Y)<(20 if a.smoke else 1500):raise ValueError("Training sample too small")
    X,XC,XM,XT,Y,BASE,PV,MV,TV=map(np.asarray,(X,XC,XM,XT,Y,BASE,PV,MV,TV))
    # Exact active original geometry, with historical zeros kept fixed.
    old=OLD.ravel();active=old!=0
    fitold=old.copy();bound=np.maximum(4,np.abs(old[active])*.75)
    fitold[active]=hfit(X[:,active],Y-BASE+PV,old[active],.25,(old[active]-bound,old[active]+bound),1)
    # Compact one-table prior approximates averaged legacy geometry; 5 cp coefficient grid.
    mid=LEGACY_TABLES.mean(axis=-1)
    prior=np.linalg.lstsq(B.reshape(-1,B.shape[-1]),mid.ravel(),rcond=None)[0]
    prior=np.round(prior/5)*5
    compact=hfit(XC,Y-BASE+PV,prior,.35,(np.array([-20,-15,0,-150,0,-20,-20,-20,-20,-20,-30]),np.array([30,30,30,0,30,30,30,30,30,30,60])),5)
    mat=hfit(XM,Y-BASE+MV,MAT,.12,(np.array([70,250,250,400,800,20]),np.array([120,400,400,650,1200,80])),5)
    factors=hfit(XT,Y-BASE+TV,np.ones(5),300,(np.full(5,.5),np.full(5,1.5)),.25)
    def rnd(z):return (np.round(z/5)*5).astype(int)
    tables={"round":np.stack([rnd(LEGACY_TABLES[:,:,0]),rnd(LEGACY_TABLES[:,:,1])],axis=-1).tolist(),
        "fit":np.stack([rnd(A@fitold[:14]),rnd(A@fitold[14:])],axis=-1).tolist(),
        "compact":np.repeat((B@compact).astype(int)[...,None],2,axis=-1).tolist(),
        "mid":np.repeat(rnd(mid)[...,None],2,axis=-1).tolist()}
    pred={"fx3":BASE,"pst_fit_unrounded":BASE-PV+X@fitold,"pst_compact":BASE-PV+XC@compact,"material_fit":BASE-MV+XM@mat,"material_classic":BASE-MV+XM@np.array([100,300,300,500,900,50]),"terms_fit":BASE-TV+XT@factors}
    metrics={k:{"mae":float(np.mean(np.abs(Y-v))/100),"rmse":float(np.sqrt(np.mean((Y-v)**2))/100)} for k,v in pred.items()}
    report={"schema":"fruitfx-stage5-fit-v1","seed":SEED,"trainingGames":len(groups),"trainingPositions":len(Y),"criterion":"Huber ridge anchored to source; static cp vs SF search; |SF|<=5 pawns; non-check, draw multipliers both 16; train only. No claim of search strength.","legacyFeatures":LEGACY_NAMES,"legacyOriginal":OLD.astype(int).tolist(),"legacyFitted":fitold.astype(int).reshape(2,14).tolist(),"compactFeatures":COMPACT_NAMES,"compactCoefficients":compact.astype(int).tolist(),"materialNames":["P","N","B","R","Q","bishop pair"],"materialOriginal":MAT.astype(int).tolist(),"materialFit":mat.astype(int).tolist(),"materialClassic":[100,300,300,500,900,50],"termNames":TERM_NAMES,"termFactors":factors.tolist(),"tables":tables,"trainingMetrics":metrics,"fx3BuildSha256":m["models"]["fx3"]["sha256"]}
    write(a.builds/"fit.json",report);print("FIT",len(groups),len(Y),metrics,flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--root",type=pathlib.Path,default=ROOT);p.add_argument("--builds",type=pathlib.Path,required=True);p.add_argument("--smoke",action="store_true");fit(p.parse_args())
