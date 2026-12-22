#!/usr/bin/env python3
"""Combinatorial stage-6 ablations from frozen FX3 and stage-5 parameters."""
import argparse,pathlib,shutil,subprocess
from build import SHA256,adapter,stage3_variant,edit,replace,digest
from evaluate import ROOT,read,write
from stage5_build import pst,scale_terms,setconst
DATA=ROOT.parent/"fruit-lab-data"
# (compact PST, 75% king, no patterns, no seventh, phase rule)
FLAGS={
 "original":(False,False,False,False,"continuous"),
 "fx3":(False,False,False,False,"continuous"),
 "pst_compact":(True,False,False,False,"continuous"),
 "terms_fit":(False,True,False,False,"continuous"),
 "ck":(True,True,False,False,"continuous"),
 "ck_nopat":(True,True,True,False,"continuous"),
 "ck_no7":(True,True,False,True,"continuous"),
 "ck_both":(True,True,True,True,"continuous"),
 "k_both":(False,True,True,True,"continuous"),
 "phase2":(False,False,False,False,"two"),
 "phase3":(False,False,False,False,"three"),
 "combo_phase2":(True,True,True,True,"two"),
 "combo_phase3":(True,True,True,True,"three"),
}
SPEC={
 "original":"Fruit 2.1 control","fx3":"Frozen FX3 control","pst_compact":"Frozen stage-5 compact PST",
 "terms_fit":"Frozen stage-5 king weight 75%","ck":"Compact PST + king 75%",
 "ck_nopat":"Compact + king 75% + no patterns","ck_no7":"Compact + king 75% + no seventh",
 "ck_both":"Compact + king 75% + no patterns + no seventh",
 "k_both":"King 75% + no patterns + no seventh, legacy PST retained",
 "phase2":"FX3 two discrete regimes (opening/endgame)","phase3":"FX3 three regimes (opening/mean/endgame)",
 "combo_phase2":"All four simplifications + two regimes","combo_phase3":"All four simplifications + three regimes",
}

def patch(src,k,fit):
    compact,king,nopat,no7,phase=FLAGS[k]
    if compact:pst(src,fit["tables"]["compact"])
    if king:scale_terms(src,fit["termFactors"])
    def ev(s):
        if nopat:s=replace(s,"   eval_pattern(board,&opening,&endgame);","   // Stage 6: omit patterns")
        if no7:
            for name in ("Rook7thOpening","Rook7thEndgame","Queen7thOpening","Queen7thEndgame"):
                s=setconst(s,name,0)
        old="eval = (opening * 256 + (endgame - opening) * phase) / 256;"
        if phase=="two":s=replace(s,old,"eval = phase < 128 ? opening : endgame;")
        if phase=="three":s=replace(s,old,"eval = phase < 64 ? opening : phase < 192 ? (opening + endgame) / 2 : endgame;")
        return s
    edit(src,"eval.cpp",ev)
    edit(src,"protocol.cpp",lambda s:replace(s,'#define VERSION "2.1 Fruit-FX fx3"',f'#define VERSION "2.1 Fruit-FX {k}"'))

def build(a):
    out=a.builds.resolve();m=read(out/"builds.json")
    fitpath=DATA/"stage5/fit.json";fit=read(fitpath);sha=digest(fitpath)
    for f in ("assessment.json","tournament.json"):
        if read(DATA/"stage5"/f)["config"]["fitSha256"]!=sha:raise ValueError("Frozen fit mismatch")
    if fit["termFactors"]!=[1.0,1.0,.75,1.0,1.0] or m["sourceSha256"]!=SHA256:raise ValueError("Unexpected fit or upstream")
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
        binary=src/"fruit";models[k]={"binary":str(binary.relative_to(out)),"sha256":digest(binary),"sourceSha256":{f.name:digest(f) for f in sorted(src.glob("*")) if f.suffix in (".cpp",".h")}}
        print("BUILT",k,flush=True)
    shutil.copyfile(fitpath,out/"fit.json")
    write(out/"stage6-builds.json",{**m,"models":models,"variantSpec":SPEC,"flags":{k:list(v) for k,v in FLAGS.items()},"fitSha256":sha})

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--builds",type=pathlib.Path,required=True);p.add_argument("--jobs",type=int,default=4);build(p.parse_args())
