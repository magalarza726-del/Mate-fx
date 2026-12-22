#!/usr/bin/env python3
"""Stage 7: isolated compactness, material and truly one-score candidates."""
import argparse, copy, pathlib, shutil, subprocess
from build import SHA256, adapter, stage3_variant, edit, replace, digest
from evaluate import ROOT, read, write
from stage5_build import pst, material, single, setconst

DATA=ROOT.parent/"fruit-lab-data"
# No tuning on validation/test. All candidate definitions fixed before the run.
SPEC={
    "original":"Fruit 2.1 control",
    "fx3":"Frozen FX3 control",
    "pst_compact":"Frozen compact PST (replication)",
    "phase3":"FX3 three discrete regimes (replication)",
    "compact_phase3":"Compact PST + three regimes only",
    "pst_linear":"Compact PST with linear edge-distance center and -50 knight corner",
    "mat90":"FX3 P=90; remaining material unchanged",
    "mat_quarter":"FX3 P=100, N/B=325, R=500, Q=1000, pair=50",
    "mat_round":"FX3 P=100, N/B=300, R=500, Q=1000, pair=50",
    "fixed_mid":"Compact PST + constant midpoint; no phase switch, two internal channels",
    "single_local":"One score, local king role and guarded passed-pawn bonus",
    "single_linear":"One score, local king role and simpler rank-based passed-pawn bonus",
    "compact_nopat":"Compact PST + omit patterns only",
}
MATERIAL={
    "mat90":[90,325,325,500,1000,50],
    "mat_quarter":[100,325,325,500,1000,50],
    "mat_round":[100,300,300,500,1000,50],
}
META={k:{"scoreChannels":1 if k in ("single_local","single_linear") else 2,
         "phaseRule":"none" if k in ("single_local","single_linear","fixed_mid") else "three" if k in ("phase3","compact_phase3") else "continuous",
         "material":MATERIAL.get(k,[85,325,325,500,1000,50] if k!="original" else None),
         "compactPst": k in ("pst_compact","compact_phase3","pst_linear","fixed_mid","single_local","single_linear","compact_nopat"),
         "patterns":k!="compact_nopat"} for k in SPEC}

def linear_table():
    # Identical formula on both channels. Relative ranks r=0..7; f=0..7.
    # c(i)=min(i,7-i)-2, C=c(f)+c(r).
    table=[]
    for piece in range(6):
        row=[]
        for sq in range(64):
            f,r=sq%8,sq//8
            C=min(f,7-f)+min(r,7-r)-4
            v=[5*(r-3),10*C-50*int(r==7 and f in (0,7)),0,0,5*C,-5*(7-r)+20*int(r==0 and f in (1,6))][piece]
            row.append([v,v])
        table.append(row)
    return table

def single_local(src,fit,linear=False):
    table=copy.deepcopy(fit["tables"]["compact"])
    # King placement is a local rule, not a fixed home/center compromise.
    table[5]=[[0,0] for _ in range(64)]
    pst(src,table,True)
    single(src)
    def ev(s):
        marker="   *opening += ((op[White] - op[Black]) * KingSafetyWeight) / 256;"
        local='''   // Local king role; use the existing per-side threat flag, not global phase.
   for (colour = 0; colour < ColourNb; colour++) {
      int sq = KING_POS(board,colour);
      int f = SQUARE_FILE(sq) - FileA;
      int r = PAWN_RANK(sq,colour) - Rank1;
      int cf = f < 4 ? f : 7-f;
      int cr = r < 4 ? r : 7-r;
      if ((mat_info->cflags[colour] & MatKingFlag) != 0) {
         op[colour] += -5*r + ((r==0 && (f==1 || f==6)) ? 20 : 0);
      } else {
         op[colour] += 10*(cf+cr-4);
      }
   }

'''
        s=replace(s,marker,local+marker)
        s=setconst(s,"ShelterOpening",256)
        # Restore full dangerous-passer bonus, and avoid king-distance scoring
        # when the defender has many non-pawn pieces. No global stage weighting.
        s=replace(s,"delta += 400;","delta += 800;")
        s=replace(s,"delta += 30;","delta += 60;")
        s=replace(s,"         delta -= pawn_att_dist(sq,KING_POS(board,att),att) * 3;\n         delta += pawn_def_dist(sq,KING_POS(board,def),att) * 10;",
            "         if (board->piece_size[def] <= 3) {\n            delta -= pawn_att_dist(sq,KING_POS(board,att),att) * 5;\n            delta += pawn_def_dist(sq,KING_POS(board,def),att) * 20;\n         }")
        if linear:
            start=s.index("         // One fixed passed-pawn score;")
            end=s.index("\n      }",start)
            s=s[:start]+'''         // Linear rank score; keep explicit immediate-promotion safety.
         int advance = rank - Rank2;
         op[att] += 10 + 15*advance;
         if (board->piece_size[def] <= 1
             && (unstoppable_passer(board,sq,att) || king_passer(board,sq,att))) {
            op[att] += quad(0,800,rank);
         } else if (free_passer(board,sq,att)) {
            op[att] += 10*advance;
         }'''+s[end:]
        return s
    edit(src,"eval.cpp",ev)

def patch(src,k,fit):
    if k in ("pst_compact","compact_phase3","fixed_mid","compact_nopat"):
        pst(src,fit["tables"]["compact"])
    elif k=="pst_linear":pst(src,linear_table())
    elif k in MATERIAL:material(src,MATERIAL[k])
    elif k in ("single_local","single_linear"):single_local(src,fit,k=="single_linear")
    def ev(s):
        old="eval = (opening * 256 + (endgame - opening) * phase) / 256;"
        if k in ("phase3","compact_phase3"):
            s=replace(s,old,"eval = phase < 64 ? opening : phase < 192 ? (opening + endgame) / 2 : endgame;")
        elif k=="fixed_mid":s=replace(s,old,"eval = (opening + endgame) / 2;")
        elif k=="compact_nopat":s=replace(s,"   eval_pattern(board,&opening,&endgame);","   // Stage 7: omit patterns only")
        return s
    edit(src,"eval.cpp",ev)
    edit(src,"protocol.cpp",lambda s:replace(s,'#define VERSION "2.1 Fruit-FX fx3"',f'#define VERSION "2.1 Fruit-FX {k}"'))

def build(a):
    out=a.builds.resolve();m=read(out/"builds.json")
    fitpath=DATA/"stage5/fit.json";fit=read(fitpath);sha=digest(fitpath)
    for n in ("stage5","stage6"):
        for f in ("assessment.json","tournament.json"):
            if read(DATA/n/f)["config"]["fitSha256"]!=sha:raise ValueError("Frozen fit mismatch")
    if fit["compactCoefficients"]!=[0,5,10,-45,0,0,0,5,0,-5,20] or m["sourceSha256"]!=SHA256:
        raise ValueError("Unexpected upstream or compact coefficients")
    prev=read(DATA/"stage4/tournament.json")["builds"]["models"]
    for k in ("original","fx3"):
        if m["models"][k]["sourceSha256"]!=prev[k]["sourceSha256"]:raise ValueError("Baseline source mismatch")
    base=next((out/"upstream").glob("*/src")).parent
    models={k:m["models"][k] for k in ("original","fx3")}
    for k in SPEC:
        if k in models:continue
        dest=out/k
        if dest.exists():shutil.rmtree(dest)
        shutil.copytree(base,dest);src=dest/"src";adapter(src);stage3_variant(src,"fx3");patch(src,k,fit)
        subprocess.run(["make",f"-j{a.jobs}","CXXFLAGS=-std=gnu++98 -pipe -O3 -fno-exceptions -fno-rtti -fno-strict-aliasing"],cwd=src,check=True,stdout=subprocess.DEVNULL)
        binary=src/"fruit";models[k]={"binary":str(binary.relative_to(out)),"sha256":digest(binary),
          "sourceSha256":{f.name:digest(f) for f in sorted(src.glob("*")) if f.suffix in (".cpp",".h")}}
        print("BUILT",k,flush=True)
    shutil.copyfile(fitpath,out/"fit.json")
    write(out/"stage7-builds.json",{**m,"models":models,"variantSpec":SPEC,"complexity":META,"fitSha256":sha})

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--builds",type=pathlib.Path,required=True);p.add_argument("--jobs",type=int,default=4);build(p.parse_args())
