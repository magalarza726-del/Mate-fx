#!/usr/bin/env python3
"""Reproducible Fruit 2.1 build; only declared patches, with source hashes."""
import argparse, hashlib, json, pathlib, re, shutil, subprocess, tarfile, urllib.request

SOURCE = "https://archive.debian.org/debian/pool/main/f/fruit/fruit_2.1.dfsg.orig.tar.gz"
SHA256 = "9bf6364a15f697ed8f79757e9f0f4e149987ba33693e3b79f2a210a26b9edcc3"
MODELS = ("original", "exact", "unified")
STAGE2 = {
    "original": ("original", ()),
    "unified": ("unified", ()),
    "no_patterns": ("exact", ("patterns",)),
    "unified_no_patterns": ("unified", ("patterns",)),
    "no_king": ("exact", ("king",)),
    "no_pawn_score": ("exact", ("pawns",)),
    "lean": ("unified", ("patterns", "pawns")),
}

# Stage 3: keep previous controls byte-equivalent; change only declared evaluation terms.
STAGE3 = {
    "original": STAGE2["original"],
    "unified": STAGE2["unified"],
    "no_king": STAGE2["no_king"],
    "fx1": ("unified", ("king",)),
    "fx2": ("unified", ("king_half",)),
    "fx3": ("unified", ("king_shelter",)),
    "fx4": ("unified", ("king", "patterns")),
}
def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def replace(s, old, new):
    if s.count(old) != 1: raise ValueError(f"Expected exactly one source fragment: {old[:100]}")
    return s.replace(old, new)
def edit(src, name, fn):
    f = src/name
    f.write_text(fn(f.read_text(encoding="latin-1")), encoding="latin-1")
def adapter(src):
    # Common identical infrastructure for ALL experimental arms.
    edit(src, "search.h", lambda s:replace(s,"   bool time_is_limited;","   sint64 fx_node_limit;\n   bool time_is_limited;"))
    def search(s):
        s=replace(s,"// search_clear()","static search_best_t FxCompleted;\nstatic bool FxHasCompleted;\n\n// search_clear()")
        s=replace(s,"   SearchInput->infinite = false;","   FxHasCompleted = false;\n   SearchInput->fx_node_limit = 0;\n   SearchInput->infinite = false;")
        s=replace(s,"      search_update_current();\n      return;","      if (SearchInput->fx_node_limit > 0 && FxHasCompleted) {\n         *SearchBest = FxCompleted;\n         search_update_best();\n      }\n      search_update_current();\n      return;")
        s=replace(s,"      if (depth >= 1) SearchInfo->can_stop = true;","      if (depth >= 1) SearchInfo->can_stop = true;\n      FxCompleted = *SearchBest;\n      FxHasCompleted = true;\n      if (SearchInput->fx_node_limit > 0 && SearchCurrent->node_nb >= SearchInput->fx_node_limit) SearchRoot->flag = true;")
        return s
    edit(src,"search.cpp",search)
    def full(s):
        old="   SearchCurrent->node_nb++;\n   SearchInfo->check_nb--;"
        if s.count(old)!=4: raise ValueError("Unexpected number of node accounting sites")
        return s.replace(old,old+"\n   if (SearchInput->fx_node_limit > 0 && SearchInfo->can_stop && SearchCurrent->node_nb >= SearchInput->fx_node_limit) {\n      SearchInfo->stop = true;\n      search_check();\n   }")
    edit(src,"search_full.cpp",full)
    def protocol(s):
        s=replace(s,"   // depth limit\n\n   if (depth >= 0)","   SearchInput->fx_node_limit = nodes > 0 ? nodes : 0;\n\n   // depth limit\n\n   if (depth >= 0)")
        s=replace(s,'   } else if (string_equal(string,"isready")) {','''   } else if (string_equal(string,"fruitfxeval")) {
      if (!Searching && !Delay) {
         init();
         if (board_is_check(SearchInput->board)) send("info string fxstatic skipped-check");
         else {
            FruitFXTrace = true;
            int v = eval(SearchInput->board);
            FruitFXTrace = false;
            send("info string fxstatic %d",v);
         }
      }
   } else if (string_equal(string,"isready")) {''')
        return s
    edit(src,"protocol.cpp",protocol)
    edit(src,"eval.h",lambda s:replace(s,"extern void eval_init ();","extern bool FruitFXTrace;\nextern void eval_init ();"))
    def trace(s):
        s=replace(s,'#include "value.h"','#include "value.h"\n#include "protocol.h"')
        s=replace(s,"// macros","bool FruitFXTrace = false;\n\n// macros")
        s=replace(s,"   int wb, bb;","   int wb, bb;\n   int fxO=0, fxE=0;")
        # Cumulative traces let the consumer derive contributions; no rounding changes.
        for marker, name in [
            ("   // PST","material"),("   // pawns","pst"),("   // draw\n","pawns"),
            ("   eval_king(board,mat_info,&opening,&endgame);","activity"),
            ("   eval_passer(board,pawn_info,&opening,&endgame);","king"),
            ("   eval_pattern(board,&opening,&endgame);","passer"),
            ("   // phase mix","patterns")]:
            emit=f'   if (FruitFXTrace) {{ send("info string fxterm {name} %d %d",opening-fxO,endgame-fxE); fxO=opening; fxE=endgame; }}\n\n'
            s=replace(s,marker,emit+marker)
        s=replace(s,"   if (mul[White] == 0 && mul[Black] == 0) return ValueDraw;","   if (mul[White] == 0 && mul[Black] == 0) {\n      if (FruitFXTrace) send(\"info string fxdraw 0 0 %d\",mat_info->phase);\n      return ValueDraw;\n   }")
        s=replace(s,"   // value range","   if (FruitFXTrace) send(\"info string fxdraw %d %d %d\",mul[White],mul[Black],phase);\n\n   // value range")
        return s
    edit(src,"eval.cpp",trace)

def variant(src, model):
    if model=="original": return
    # Identical integer numerator and one less variable multiply; material common part computed once.
    edit(src,"eval.cpp",lambda s:replace(s,"eval = ((opening * (256 - phase)) + (endgame * phase)) / 256;","eval = (opening * 256 + (endgame - opening) * phase) / 256;"))
    def mat(s):
        start=s.index("   opening += wp * PawnOpening;")
        end=s.index("   // store info",start)
        part=s[start:end]
        assert "BishopPairOpening" in part and "BishopPairEndgame" in part
        return s[:start]+'''   // All non-pawn material and the bishop-pair terms share identical values.
   int common = (wn-bn)*KnightOpening + (wb-bb)*BishopOpening
              + (wr-br)*RookOpening + (wq-bq)*QueenOpening
              + ((wb>=2)-(bb>=2))*BishopPairOpening;
   opening = common + (wp-bp)*PawnOpening;
   endgame = common + (wp-bp)*PawnEndgame;

'''+s[end:]
    edit(src,"material.cpp",mat)
    if model=="unified":
        # Explicit, frozen experimental hypothesis, not an optimized winner.
        def tie(s, pairs):
            for name,val in pairs.items():
                s,n=re.subn(r"(\b"+name+r"\s*=\s*)\d+(\s*;)",lambda m:m[1]+str(val)+m[2],s)
                if n!=1: raise ValueError(name)
            return s
        edit(src,"material.cpp",lambda s:tie(s,{"PawnOpening":85,"PawnEndgame":85}))
        edit(src,"eval.cpp",lambda s:tie(s,{"RookMobOpening":3,"RookMobEndgame":3,"QueenMobOpening":2,"QueenMobEndgame":2,"Rook7thOpening":30,"Rook7thEndgame":30,"Queen7thOpening":15,"Queen7thEndgame":15}))
        edit(src,"pawn.cpp",lambda s:tie(s,{"DoubledOpening":15,"DoubledEndgame":15}))
    edit(src,"protocol.cpp",lambda s:replace(s,'#define VERSION "2.1"',f'#define VERSION "2.1 Fruit-FX {model}"'))

def stage2_variant(src, model):
    base, omitted = STAGE2[model]
    variant(src, base)
    fragments = {
        "patterns": "   eval_pattern(board,&opening,&endgame);",
        "king": "   eval_king(board,mat_info,&opening,&endgame);",
        "pawns": "   opening += pawn_info->opening;\n   endgame += pawn_info->endgame;",
    }
    for term in omitted:
        edit(src, "eval.cpp", lambda s: replace(s, fragments[term], "   // Fruit-FX ablation: " + term))
    if model != base:
        edit(src, "protocol.cpp", lambda s: replace(s, f'#define VERSION "2.1 Fruit-FX {base}"', f'#define VERSION "2.1 Fruit-FX {model}"'))

def stage3_variant(src, model):
    if model in ("original", "unified", "no_king"):
        stage2_variant(src, model)
        return
    base, changes = STAGE3[model]
    variant(src, base)
    def patch(s):
        if "king" in changes:
            s = replace(s, "   eval_king(board,mat_info,&opening,&endgame);", "   // Fruit-FX: omit dedicated king evaluation")
        if "patterns" in changes:
            s = replace(s, "   eval_pattern(board,&opening,&endgame);", "   // Fruit-FX: omit pattern evaluation")
        if "king_half" in changes:
            # Preserve every king calculation; halve only its final contribution, with integer truncation.
            s = replace(s, "*opening += ((op[White] - op[Black]) * KingSafetyWeight) / 256;", "*opening += ((op[White] - op[Black]) * KingSafetyWeight) / 512;")
            s = replace(s, "*endgame += ((eg[White] - eg[Black]) * KingSafetyWeight) / 256;", "*endgame += ((eg[White] - eg[Black]) * KingSafetyWeight) / 512;")
        if "king_shelter" in changes:
            # Keep pawn shelter, castling evaluation, and phase handling; compile out attack and storm loops.
            s = replace(s, "static const bool UseKingAttack = true;", "static const bool UseKingAttack = false;")
            s = replace(s, "static const bool UseStorm = true;", "static const bool UseStorm = false;")
        return s
    edit(src, "eval.cpp", patch)
    edit(src, "protocol.cpp", lambda s: replace(s, '#define VERSION "2.1 Fruit-FX unified"', f'#define VERSION "2.1 Fruit-FX {model}"'))

def main():
    p=argparse.ArgumentParser();p.add_argument("--out",type=pathlib.Path,required=True);p.add_argument("--archive",type=pathlib.Path);p.add_argument("--jobs",type=int,default=2);g=p.add_mutually_exclusive_group();g.add_argument("--stage2",action="store_true");g.add_argument("--stage3",action="store_true");p.add_argument("--models",nargs="+");a=p.parse_args()
    spec=STAGE3 if a.stage3 else STAGE2 if a.stage2 else None
    available=tuple(spec) if spec else MODELS
    chosen=tuple(a.models) if a.models else available
    if len(set(chosen))!=len(chosen) or not set(chosen)<=set(available):p.error("Invalid model subset")
    out=a.out.resolve();out.mkdir(parents=True,exist_ok=True)
    archive=a.archive or out/"fruit-source.tar.gz"
    if not archive.exists():
        with urllib.request.urlopen(SOURCE,timeout=60) as r: archive.write_bytes(r.read())
    if digest(archive)!=SHA256: raise ValueError("Upstream SHA256 mismatch")
    base=out/"upstream"
    if base.exists(): shutil.rmtree(base)
    base.mkdir()
    with tarfile.open(archive) as tar:
        for m in tar.getmembers():
            if not (m.isfile() or m.isdir()) or not (base/m.name).resolve().is_relative_to(base): raise ValueError("Unsafe archive")
        tar.extractall(base,filter="data")
    original=next(base.glob("*/src")).parent
    builds={}
    for model in chosen:
        dest=out/model
        if dest.exists(): shutil.rmtree(dest)
        shutil.copytree(original,dest);src=dest/"src"
        adapter(src)
        if a.stage3: stage3_variant(src,model)
        elif a.stage2: stage2_variant(src,model)
        else: variant(src,model)
        # Legacy source predates modern C++ defaults. Same flags across arms.
        subprocess.run(["make",f"-j{a.jobs}","CXXFLAGS=-std=gnu++98 -pipe -O3 -fno-exceptions -fno-rtti -fno-strict-aliasing"],cwd=src,check=True)
        binary=src/"fruit";builds[model]={"binary":str(binary.relative_to(out)),"sha256":digest(binary),
            "sourceSha256":{f.name:digest(f) for f in sorted(src.glob("*")) if f.suffix in (".cpp",".h")}}
    (out/"builds.json").write_text(json.dumps({"source":SOURCE,"sourceSha256":SHA256,"models":builds,"adapter":"node-budget-v1 / static-trace-v1",**({"variantSpec":{k:spec[k] for k in chosen}} if spec else {}),"compiler":subprocess.check_output(["g++","--version"],text=True).splitlines()[0]},indent=2)+"\n")
if __name__=="__main__": main()
