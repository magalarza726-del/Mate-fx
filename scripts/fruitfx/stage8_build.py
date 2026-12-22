#!/usr/bin/env python3
"""Stage 8: factorial MAT90 x isolated one-score changes; controls unchanged."""
import argparse, copy, pathlib, shutil, subprocess
from build import SHA256, adapter, stage3_variant, edit, replace, digest
from evaluate import ROOT, read, write
from stage5_build import material
import stage7_build

DATA=ROOT.parent/"fruit-lab-data"
SPEC={
 "original":"Fruit 2.1 control",
 "fx3":"Frozen FX3 control",
 "mat90":"FX3 pawn 90 cp (replication)",
 "single_local":"Stage-7 single local (replication)",
 "single_mat90":"Single local + pawn 90 cp",
 "single_guard":"Single local with expanded local king threat flag",
 "single_guard90":"Expanded king threat + pawn 90 cp",
 "single_pst":"Single local + rounded midpoint bishop/rook PST",
 "single_pst90":"Restored bishop/rook PST + pawn 90 cp",
 "single_passer":"Single local with passed-pawn base 20..140 cp",
 "single_passer90":"Passed-pawn base 20..140 + pawn 90 cp",
}
M90={"mat90","single_mat90","single_guard90","single_pst90","single_passer90"}
META={k:{"scoreChannels":1 if k.startswith("single_") else 2,
         "phaseRule":"none" if k.startswith("single_") else "continuous",
         "material":None if k=="original" else [90 if k in M90 else 85,325,325,500,1000,50],
         "kingRule":"expanded-major" if k.startswith("single_guard") else "stage7-local" if k.startswith("single_") else "legacy",
         "pstRule":"compact-plus-bishop-rook" if k.startswith("single_pst") else "stage7-compact" if k.startswith("single_") else "legacy",
         "passerRule":"20..140" if k.startswith("single_passer") else "15..105" if k.startswith("single_") else "legacy"}
      for k in SPEC}

def patch(src,k,fit):
    if k=="mat90":
        stage7_build.patch(src,k,fit);return
    if k.startswith("single_pst"):
        fit=copy.deepcopy(fit)
        # Restore just bishop and rook positional information. No global stage mix.
        for i in (2,3):fit["tables"]["compact"][i]=copy.deepcopy(fit["tables"]["mid"][i])
    stage7_build.patch(src,"single_local",fit)
    if k in M90:material(src,META[k]["material"])
    if k.startswith("single_guard"):
        def ev(s):
            marker="// eval_king()\n"
            a=s.index(marker);b=s.index("// eval_passer()",a)
            block=s[a:b]
            helper="""// Stage 8: per-side threat, not a global phase.
static bool fx_major_threat(const board_t * board, int colour) {
   int opp = COLOUR_OPP(colour);
   int q = board->number[opp == White ? WhiteQueen12 : BlackQueen12];
   int r = board->number[opp == White ? WhiteRook12 : BlackRook12];
   return q > 0 || (r > 0 && board->piece_size[opp] >= 3);
}

"""
            for colour in ("White","Black"):
                block=replace(block,f"UseShelter && (mat_info->cflags[{colour}] & MatKingFlag) != 0",f"UseShelter && fx_major_threat(board,{colour})")
            # The legacy disabled attack-loop also has a colour test; target only the injected local placement block.
            m="      if ((mat_info->cflags[colour] & MatKingFlag) != 0) {\n         op[colour] += -5*r"
            block=replace(block,m,"      if (fx_major_threat(board,colour)) {\n         op[colour] += -5*r")
            return s[:a]+helper+block+s[b:]
        edit(src,"eval.cpp",ev)
    if k.startswith("single_passer"):
        edit(src,"eval.cpp",lambda s:replace(s,"         min = 15;\n         delta = 90;","         min = 20;\n         delta = 120;"))
    if k!="single_local":
        edit(src,"protocol.cpp",lambda s:replace(s,'#define VERSION "2.1 Fruit-FX single_local"',f'#define VERSION "2.1 Fruit-FX {k}"'))

def build(a):
    out=a.builds.resolve();m=read(out/"builds.json")
    fitpath=DATA/"stage5/fit.json";fit=read(fitpath);sha=digest(fitpath)
    for n in ("stage5","stage6","stage7"):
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
    write(out/"stage8-builds.json",{**m,"models":models,"variantSpec":SPEC,"complexity":META,"fitSha256":sha})

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--builds",type=pathlib.Path,required=True);p.add_argument("--jobs",type=int,default=4);build(p.parse_args())
