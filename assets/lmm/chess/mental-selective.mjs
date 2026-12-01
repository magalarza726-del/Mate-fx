import {Chess,seeded} from './research-core.mjs';
import {boardArray,attacks,destinations,ring} from './ecom-v2.mjs';
const V={p:1,n:3,b:3.25,r:5,q:9,k:0},MV={...V,k:100},W={p:1,n:2,b:2,r:1.5,q:.5,k:.5};
export const MODELS=['material','F11','F2','F10','F12'];
export const BUDGETS=[20,50,100,200];
export const PROFILES=['full','select2','select3','select5','quiet2','quiet3','quiet5'];
export const COST={material:1,F11:7,F2:14,F10:15,F12:18};
const key=b=>b.fen().split(' ').slice(0,4).join(' '),square=i=>'abcdefgh'[i&7]+(8-(i>>4)),uci=m=>square(m.from)+square(m.to)+(m.promotion||'');
const center=i=>(i&7)>=2&&(i&7)<=5&&(i>>3)>=2&&(i>>3)<=5;
export function mentalValue(board,model){
 if(!MODELS.includes(model))throw Error('Unknown formula');
 const b=boardArray(board);let M=0,D=0,S=0,T=0,O=0,K=0,C=0;
 for(const p of b)if(p)M+=(p.color==='w'?1:-1)*V[p.type];
 if(model==='material')return M;
 const a={w:new Int16Array(64),b:new Int16Array(64)};
 for(let i=0;i<64;i++)if(b[i])for(const j of attacks(b,i))a[b[i].color][j]++;
 const mobility=model==='F2'||model==='F12',mat=model==='F10'||model==='F12';
 const ep=board.fen().split(' ')[3],ei=ep==='-'?-1:(Number(ep[1])-1)*8+'abcdefgh'.indexOf(ep[0]);
 for(const c of ['w','b']){
  const sign=c==='w'?1:-1,e=c==='w'?'b':'w',own=a[c],opp=a[e],ek=b.findIndex(p=>p?.color===e&&p.type==='k');
  for(let i=0;i<64;i++){
   const p=b[i];if(p?.color===c){
    D+=sign*V[p.type]*Math.min(2,Math.max(0,opp[i]-own[i]));
    if(mobility)S+=sign*W[p.type]*destinations(b,i,board.turn()===c?ei:-1).filter(j=>!opp[j]).length;
    if(model==='F10'){T+=sign*Number(p.type==='r'&&(i>>3)===(c==='w'?6:1));C+=sign*Number('nb'.includes(p.type)&&center(i));}
   }
   if(model==='F10'&&center(i)&&own[i]>=2&&own[i]>opp[i])O+=sign;
  }
  if(mat)for(const i of ring(ek))if(own[i]>=2&&own[i]>opp[i])K+=sign;
 }
 return model==='F11'?M-D/16:model==='F2'?M+S/16-D/4:model==='F10'?M+T/4+(O+C)/16+K/2:M+S/16-D/4+K/8;
}
const LIMIT=Symbol('limit');
export function searchMental(board,history,model,budget,profile,seed=1){
 if(!MODELS.includes(model)||!BUDGETS.includes(budget)||!PROFILES.includes(profile))throw Error('Invalid configuration');
 const start=board.fen(),counts=new Map(history),side=board.turn()==='w'?1:-1,rng=seeded(seed),width=profile==='full'?Infinity:Number(profile.at(-1)),quiet=profile.startsWith('quiet')?2:0;
 const root=board._moves(),ids=root.map(uci);if(!root.length)throw Error('Terminal root');
 let evals=0,nodes=0,screened=0,depth=0,chosen=null,score=null,shortlist=[],last=[],trace=[],qnodes=0;
 // Cheap candidate order only: captures/promotions/checks, then fixed seeded tie order.
 // Checking each legal move is counted as a separate inspection, not a static evaluation.
 let inspections=0;
 const order=ms=>ms.map(m=>{board._makeMove(m);let check;try{check=board.isCheck()}finally{board._undoMove()}inspections++;return {m,p:(m.captured?100+10*MV[m.captured]-MV[m.piece]:0)+(m.promotion?200+MV[m.promotion]:0)+(check?40:0),t:rng()}}).sort((a,b)=>b.p-a.p||a.t-b.t).map(x=>x.m);
 const push=m=>{board._makeMove(m);const k=key(board);counts.set(k,(counts.get(k)||0)+1);return k};
 const pop=k=>{const n=counts.get(k);if(n===1)counts.delete(k);else counts.set(k,n-1);board._undoMove()};
 const staticEval=()=>{if(evals>=budget)throw LIMIT;evals++;return side*mentalValue(board,model)};
 function terminal(ms,k,ply){if(!ms.length)return board.isCheck()?(board.turn()==='w'?-1:1)*side*(1e6-ply):0;if((counts.get(k)||0)>=3||Number(board.fen().split(' ')[4])>=100||board.isInsufficientMaterial())return 0;return null}
 function visit(d,k,q,ply){
  // Node ceiling prevents unbounded terminal-heavy traversal; static cap is independent.
  if(nodes>=budget*20)throw LIMIT;nodes++;
  const ms=board._moves(),end=terminal(ms,k,ply);if(end!==null)return end;
  const max=(board.turn()==='w'?1:-1)===side;
  if(d===0&&!q)return staticEval();
  let moves=ms,best=max?-Infinity:Infinity;
  if(d===0){
   qnodes++;const check=board.isCheck();moves=check?ms:ms.filter(m=>m.captured||m.promotion);
   if(!check){best=staticEval();if(!moves.length)return best}
  }
  // Full legal replies: no selective pruning of the opponent at normal depth.
  // Selectivity is at root only; quiet extensions include all captures/promotions/evasions.
  for(const m of order(moves)){const next=push(m);let v;try{v=visit(Math.max(0,d-1),next,d===0?q-1:q,ply+1)}finally{pop(next)}
   best=max?Math.max(best,v):Math.min(best,v);
  }
  return best;
 }
 const ordered=order(root),initial=[];
 // H1 screen uses the same formula; every evaluation counts. If budget is smaller
 // than number of moves, unexamined moves remain unranked and are reported.
 for(const m of ordered){const k=push(m);let v;try{v=visit(0,k,0,1)}catch(e){if(e!==LIMIT)throw e;break}finally{pop(k)}initial.push({uci:uci(m),score:v});screened++}
 if(!initial.length)throw Error('Empty screen');
 initial.sort((a,b)=>b.score-a.score);
 const selected=initial.slice(0,Math.min(width,initial.length));shortlist=selected.map(x=>x.uci);last=selected;chosen=last[0].uci;score=last[0].score;depth=1;
 trace.push({depth:1,complete:screened===root.length,evaluations:evals,ranked:screened});
 const map=new Map(root.map(m=>[uci(m),m]));
 // Reserve no hidden budget. Only commit a whole completed round over the shortlist.
 // Quiet profile starts with H1+quiet, then H2+quiet etc.
 for(let h=quiet?1:2;h<=4;h++){
  let next=[],complete=true;
  try{for(const a of last){const k=push(map.get(a.uci));let v;try{v=visit(h-1,k,quiet,1)}finally{pop(k)}next.push({uci:a.uci,score:v})}}catch(e){if(e!==LIMIT)throw e;complete=false}
  trace.push({depth:h,quiet,complete,evaluations:evals,ranked:next.length});
  if(!complete)break;
  next.sort((a,b)=>b.score-a.score);last=next;chosen=last[0].uci;score=last[0].score;depth=h;
 }
 if(board.fen()!==start||counts.size!==history.size||[...history].some(([k,v])=>counts.get(k)!==v))throw Error('History corruption');
 return {model,budget,profile,uci:chosen,score,depth,evaluations:evals,nodes,inspections,qnodes,screened,legal:root.length,shortlist,ranking:last,trace,quietCompleted:quiet>0&&trace.some((t,i)=>i>0&&t.complete),effort:evals*COST[model]+inspections};
}
export function requestMental(req){const b=new Chess(req.fen),counts=new Map(req.counts);if(!counts.has(key(b)))throw Error('Missing history');return searchMental(b,counts,req.model,req.budget,req.profile,req.seed)}
