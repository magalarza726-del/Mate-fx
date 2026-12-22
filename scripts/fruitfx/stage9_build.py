#!/usr/bin/env python3
"""Frozen Single Local and orthogonal simplification modules, with selector-built combo."""
import argparse,pathlib,shutil,subprocess
from build import SHA256,adapter,stage3_variant,edit,replace,digest
from evaluate import ROOT,read,write
from stage5_build import setconst
import stage8_build
DATA=ROOT.parent/"fruit-lab-data"
SPEC={
 "single_local":"Frozen stage-7/8 Single Local reference",
 "original":"Fruit 2.1 control",
 "fx3":"Frozen FX3 control",
 "sl1":"Unified mobility: all four pieces weight 3",
 "sl2":"Mobility grouped in pairs: 2*weight*(centered count/2)",
 "sl3":"Rounded king shelter table",
 "sl4":"Passed-pawn progression in tenths",
 "sl5":"All doubled/isolated/backward penalties -15",
 "sl6":"Omit queen mobility, retain queen seventh-rank bonus",
}
MODULE={"sl1":"mobility","sl2":"mobility","sl3":"shelter","sl4":"passer","sl5":"pawns","sl6":"mobility"}
ARMS=tuple(MODULE)
PAIRS=tuple(k for k in SPEC if k!="single_local")
def meta(mods):
    mods=set(mods)
    if len(mods&{"sl1","sl2","sl6"})>1:raise ValueError("Incompatible mobility variants")
    return {"scoreChannels":1,"phaseRule":"none","material":[85,325,325,500,1000,50],
       "modules":sorted(mods),"mobilityWeights":[3,3,3,3] if "sl1" in mods else [4,5,3,0 if "sl6" in mods else 2],
       "mobilityCount":"pairs" if "sl2" in mods else "squares",
       "shelter":"rounded lookup" if "sl3" in mods else "quadratic",
       "passer":"tenths" if "sl4" in mods else "rank256",
       "pawnPenaltyMagnitudes":[15] if "sl5" in mods else [10,15,20]}
def patch(src,mods,k,fit):
    meta(mods)
    stage8_build.patch(src,"single_local",fit)
    def ev(s):
        for mod in mods:
            if mod=="sl1":
                for piece in ("Knight","Bishop","Rook","Queen"):s=setconst(s,piece+"MobOpening",3)
            elif mod=="sl2":
                for piece in ("Knight","Bishop","Rook","Queen"):
                    old=f"op[me] += mob * {piece}MobOpening;"
                    s=replace(s,old,f"op[me] += (mob / 2) * (2 * {piece}MobOpening);")
            elif mod=="sl3":
                s=replace(s,"penalty = 36 - dist * dist;","static const int FxShelter[7] = {35,35,30,30,20,10,0};\n   penalty = FxShelter[dist];")
            elif mod=="sl4":
                old="if (delta > 0) op[att] += quad(0,delta,rank);"
                s=replace(s,old,"static const int FxAdvance[6] = {0,0,1,3,6,10};\n         if (delta > 0) op[att] += (delta * FxAdvance[rank-Rank2] + 5) / 10;")
            elif mod=="sl6":s=setconst(s,"QueenMobOpening",0)
        return s
    edit(src,"eval.cpp",ev)
    if "sl5" in mods:
        def pawn(s):
            for n in ("DoubledOpening","IsolatedOpening","IsolatedOpeningOpen","BackwardOpening","BackwardOpeningOpen"):
                s=setconst(s,n,15)
            return s
        edit(src,"pawn.cpp",pawn)
    if k!="single_local":
        edit(src,"protocol.cpp",lambda s:replace(s,'#define VERSION "2.1 Fruit-FX single_local"',f'#define VERSION "2.1 Fruit-FX {k}"'))

def compile_arm(out,base,k,mods,fit,jobs):
    dest=out/k
    if dest.exists():shutil.rmtree(dest)
    shutil.copytree(base,dest);src=dest/"src";adapter(src);stage3_variant(src,"fx3");patch(src,mods,k,fit)
    subprocess.run(["make",f"-j{jobs}","CXXFLAGS=-std=gnu++98 -pipe -O3 -fno-exceptions -fno-rtti -fno-strict-aliasing"],cwd=src,check=True,stdout=subprocess.DEVNULL)
    binary=src/"fruit";return {"binary":str(binary.relative_to(out)),"sha256":digest(binary),
        "sourceSha256":{f.name:digest(f) for f in sorted(src.glob("*")) if f.suffix in (".cpp",".h")}}

def build(a):
    out=a.builds.resolve();m=read(out/"builds.json");fitpath=DATA/"stage5/fit.json";fit=read(fitpath);sha=digest(fitpath)
    for n in ("stage5","stage6","stage7","stage8"):
        for f in ("assessment.json","tournament.json"):
            if read(DATA/n/f)["config"]["fitSha256"]!=sha:raise ValueError("Frozen fit mismatch")
    if m["sourceSha256"]!=SHA256:raise ValueError("Upstream")
    prev=read(DATA/"stage4/tournament.json")["builds"]["models"]
    for k in ("original","fx3"):
        if m["models"][k]["sourceSha256"]!=prev[k]["sourceSha256"]:raise ValueError("Frozen baseline "+k)
    base=next((out/"upstream").glob("*/src")).parent
    models={k:m["models"][k] for k in ("original","fx3")}
    for k in ("single_local",*ARMS):
        models[k]=compile_arm(out,base,k,[] if k=="single_local" else [k],fit,a.jobs)
        print("BUILT",k,flush=True)
    shutil.copyfile(fitpath,out/"fit.json")
    write(out/"stage9-builds.json",{**m,"models":models,"variantSpec":SPEC,"fitSha256":sha,
        "complexity":{k:meta([] if k=="single_local" else [k]) for k in ("single_local",*ARMS)}})

def combo(a):
    out=a.builds.resolve();screen=read(out/"stage9-builds.json");selection=read(a.selection)
    if selection["screenBuildSha256"]!=digest(out/"stage9-builds.json") or selection["screenTournamentSha256"]!=digest(a.selection.parent/"screen-tournament.json") or selection["planSha256"]!=digest(out/"plan.json") or len(selection["selected"])!=2:
        raise ValueError("Selection provenance")
    mods=selection["selected"];fit=read(out/"fit.json")
    if any(k not in ARMS for k in mods) or len({MODULE[k] for k in mods})!=2:raise ValueError("Selection modules")
    if digest(out/"fit.json")!=screen["fitSha256"]:raise ValueError("Fit")
    base=next((out/"upstream").glob("*/src")).parent
    models={k:screen["models"][k] for k in ("single_local","original","fx3",*mods)}
    for k,v in models.items():
        if digest(out/v["binary"])!=v["sha256"]:raise ValueError("Screen binary changed "+k)
    models["combo"]=compile_arm(out,base,"combo",mods,fit,a.jobs)
    write(out/"confirm-builds.json",{**screen,"models":models,
        "variantSpec":{**{k:SPEC[k] for k in models if k!="combo"},"combo":"Combination of "+", ".join(mods)},
        "complexity":{**{k:screen["complexity"][k] for k in ("single_local",*mods)},"combo":meta(mods)},
        "selectionSha256":digest(a.selection)})
    print("COMBO",mods,flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--builds",type=pathlib.Path,required=True);p.add_argument("--jobs",type=int,default=4)
    p.add_argument("--selection",type=pathlib.Path);a=p.parse_args();(combo if a.selection else build)(a)
