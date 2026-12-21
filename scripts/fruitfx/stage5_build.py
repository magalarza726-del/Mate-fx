#!/usr/bin/env python3
"""Build stage-5 candidates from the frozen FX3 evaluator; no changes to search."""
import argparse,json,pathlib,re,shutil,subprocess
from build import SHA256,SOURCE,adapter,stage3_variant,edit,replace,digest
from evaluate import read,write

SPEC={
 "original":"Fruit 2.1 control","fx3":"Frozen FX3 control",
 "pst_round":"FX3 PST entries rounded to 5 cp",
 "pst_fit":"FX3 geometry, trained stage-specific coefficients, entries rounded to 5 cp",
 "pst_compact":"FX3 with same fitted compact 5-cp PST in both stages",
 "mat_classic":"FX3 eval material 100/300/300/500/900, bishop pair 50",
 "mat_fit":"FX3 eval material fitted, rounded to 5 cp",
 "terms_fit":"FX3 five term multipliers fit, quantized to quarters",
 "single_mid":"Single scoring channel, fixed midpoint PST and unified term weights",
 "single_compact":"Single scoring channel, fitted compact one-table PST",
 "no_openfile":"FX3 without rook (semi-)open-file scoring",
 "no_seventh":"FX3 without rook/queen seventh-rank bonuses",
 "no_patterns":"FX3 without special pattern evaluation",
}
def setconst(s,name,value):
    s,n=re.subn(r"(\b"+name+r"\s*=\s*)\d+(\s*;)",lambda m:m[1]+str(value)+m[2],s)
    if n!=1:raise ValueError("Constant mismatch "+name)
    return s

def pst(src,table,one=False):
    # The input table has white-relative squares, black symmetry is unchanged.
    if one:
        rows=",\n".join("{"+",".join(str(v[0]) for v in piece)+"}" for piece in table)
        body='''   static const int FxTable[6][64] = {
'''+rows+'''
   };
   for (piece = 0; piece < 12; piece += 2) {
      int weight = piece == WhitePawn12 ? PawnStructureWeight : piece == WhiteKing12 ? KingSafetyWeight : PieceActivityWeight;
      for (sq = 0; sq < 64; sq++) {
         P(piece,sq,Opening) = FxTable[piece/2][sq] * weight / 256;
         P(piece,sq,Endgame) = 0;
      }
   }

'''
    else:
        rows=",\n".join("{"+",".join("{"+",".join(map(str,v))+"}" for v in piece)+"}" for piece in table)
        body='''   static const int FxTable[6][64][2] = {
'''+rows+'''
   };
   for (piece = 0; piece < 12; piece += 2) {
      int weight = piece == WhitePawn12 ? PawnStructureWeight : piece == WhiteKing12 ? KingSafetyWeight : PieceActivityWeight;
      for (sq = 0; sq < 64; sq++) {
         P(piece,sq,Opening) = FxTable[piece/2][sq][0] * weight / 256;
         P(piece,sq,Endgame) = FxTable[piece/2][sq][1] * (piece == WhiteKing12 ? PieceActivityWeight : weight) / 256;
      }
   }

'''
    def f(s):
        start=s.index("   // pawns\n");end=s.index("   // symmetry copy for black",start)
        return s[:start]+body+s[end:]
    edit(src,"pst.cpp",f)

def material(src,values):
    def patch(s):
        for name,v in zip(("Pawn","Knight","Bishop","Rook","Queen","BishopPair"),values):
            for phase in ("Opening","Endgame"):s=setconst(s,name+phase,int(v))
        return s
    edit(src,"material.cpp",patch)

def scale_terms(src,factors):
    def patch(s):
        for label,call,w in zip(("pawns","activity","king","passer","patterns"),
          ("","eval_piece(board,mat_info,pawn_info,&opening,&endgame);","eval_king(board,mat_info,&opening,&endgame);","eval_passer(board,pawn_info,&opening,&endgame);","eval_pattern(board,&opening,&endgame);"),factors):
            q=round(w*4)
            if q==4:continue
            if label=="pawns":
                s=replace(s,"opening += pawn_info->opening;",f"opening += pawn_info->opening * {q} / 4;")
                s=replace(s,"endgame += pawn_info->endgame;",f"endgame += pawn_info->endgame * {q} / 4;")
            else:
                s=replace(s,"   "+call,"   { int oldO=opening, oldE=endgame; "+call+f" opening=oldO+(opening-oldO)*{q}/4; endgame=oldE+(endgame-oldE)*{q}/4; }}")
        return s
    edit(src,"eval.cpp",patch)

def single(src):
    def ev(s):
        s=replace(s,"eval = (opening * 256 + (endgame - opening) * phase) / 256;","eval = opening; // single score; phase retained only for diagnostics")
        for term in ("mat_info","board","pawn_info"):
            s=replace(s,"   endgame += "+term+"->endgame;","   // no second phase contribution")
        # Opening channel now contains one rank bonus and conditional passer safety, no blended phase.
        start=s.index("         // opening scoring\n");end=s.index("         // endgame scoring\n",start)
        end=s.index("\n      }",end)
        s=s[:start]+'''         // One fixed passed-pawn score; retain explicit tactical safety conditions.
         min = 15;
         delta = 90;
         if (board->piece_size[def] <= 1
             && (unstoppable_passer(board,sq,att) || king_passer(board,sq,att))) {
            delta += 400;
         } else if (free_passer(board,sq,att)) {
            delta += 30;
         }
         delta -= pawn_att_dist(sq,KING_POS(board,att),att) * 3;
         delta += pawn_def_dist(sq,KING_POS(board,def),att) * 10;
         op[att] += min;
         if (delta > 0) op[att] += quad(0,delta,rank);'''+s[end:]
        # All dedicated second-channel writes are removed; declarations remain adapter-compatible.
        s=re.sub(r"^\s*\*endgame\s*[+\-]=[^\n]*;\n","\n",s,flags=re.M)
        s=re.sub(r"^\s*eg\[[^\n]+?\]\s*[+\-]=[^\n]*;\n","\n",s,flags=re.M)
        for name,v in {"ShelterOpening":128,"BlockedBishop":25,"BlockedRook":25,"RookSemiKingFileOpening":5,"RookKingFileOpening":10}.items():
            s=setconst(s,name,v)
        return s
    edit(src,"eval.cpp",ev)
    def pawn(s):
        for name,v in {"IsolatedOpening":15,"IsolatedOpeningOpen":20,"BackwardOpening":10,"BackwardOpeningOpen":15,"CandidateOpeningMin":10,"CandidateOpeningMax":80}.items():
            s=setconst(s,name,v)
        s=re.sub(r"^\s*endgame\[me\]\s*[+\-]=[^\n]*;\n","\n",s,flags=re.M)
        s=replace(s,"info->endgame = ((endgame[White] - endgame[Black]) * PawnStructureWeight) / 256;","info->endgame = 0;")
        return s
    edit(src,"pawn.cpp",pawn)

def patch(src,model,fit):
    if model=="pst_round":pst(src,fit["tables"]["round"])
    elif model=="pst_fit":pst(src,fit["tables"]["fit"])
    elif model=="pst_compact":pst(src,fit["tables"]["compact"])
    elif model=="mat_classic":material(src,fit["materialClassic"])
    elif model=="mat_fit":material(src,fit["materialFit"])
    elif model=="terms_fit":scale_terms(src,fit["termFactors"])
    elif model in ("single_mid","single_compact"):
        pst(src,fit["tables"]["mid" if model=="single_mid" else "compact"],True);single(src)
    elif model=="no_openfile":
        edit(src,"eval.cpp",lambda s:replace(s,"static const bool UseOpenFile = true;","static const bool UseOpenFile = false;"))
    elif model=="no_seventh":
        edit(src,"eval.cpp",lambda s:__import__("functools").reduce(lambda t,k:setconst(t,k,0),("Rook7thOpening","Rook7thEndgame","Queen7thOpening","Queen7thEndgame"),s))
    elif model=="no_patterns":
        edit(src,"eval.cpp",lambda s:replace(s,"   eval_pattern(board,&opening,&endgame);","   // Omit special patterns"))
    else:raise ValueError(model)
    edit(src,"protocol.cpp",lambda s:replace(s,'#define VERSION "2.1 Fruit-FX fx3"',f'#define VERSION "2.1 Fruit-FX {model}"'))

def build(a):
    out=a.builds.resolve();old=read(out/"builds.json");fit=read(out/"fit.json")
    if old["sourceSha256"]!=SHA256 or fit["fx3BuildSha256"]!=old["models"]["fx3"]["sha256"]:raise ValueError("Baseline provenance")
    base=next((out/"upstream").glob("*/src")).parent
    models={k:old["models"][k] for k in ("original","fx3")}
    for k in SPEC:
        if k in models:continue
        dest=out/k
        if dest.exists():shutil.rmtree(dest)
        shutil.copytree(base,dest);src=dest/"src";adapter(src);stage3_variant(src,"fx3");patch(src,k,fit)
        subprocess.run(["make",f"-j{a.jobs}","CXXFLAGS=-std=gnu++98 -pipe -O3 -fno-exceptions -fno-rtti -fno-strict-aliasing"],cwd=src,check=True,stdout=subprocess.DEVNULL)
        binary=src/"fruit";models[k]={"binary":str(binary.relative_to(out)),"sha256":digest(binary),"sourceSha256":{f.name:digest(f) for f in sorted(src.glob("*")) if f.suffix in (".cpp",".h")}}
        print("BUILT",k,flush=True)
    write(out/"stage5-builds.json",{**old,"models":models,"variantSpec":SPEC,"fitSha256":digest(out/"fit.json")})
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--builds",type=pathlib.Path,required=True);p.add_argument("--jobs",type=int,default=4);build(p.parse_args())
