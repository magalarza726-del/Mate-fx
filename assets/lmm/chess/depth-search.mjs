import {Chess} from './research-core.mjs';
import {evaluateParameters} from './omega/core/multivariateChess.js';
const V={p:1,n:3,b:3,r:5,q:9,k:4},orderV={...V,k:100};
export const PANEL=Object.freeze([
 {id:'material',name:'Material clásico',formula:'P+3C+3A+5T+9D (blancas − negras)',kind:'material',complexity:1},
 {id:'frobenius',name:'Frobenius material',formula:'sqrt(Sb) − sqrt(Sn)',kind:'frobenius',complexity:1},
 {id:'ecom-h1',name:'E-COM H1 · material y vulnerabilidad',formula:'0.435 x13 − 0.190 x9',kind:'ecom',keys:['x13','x9'],coeff:[.435,-.190],complexity:2},
 {id:'ecom-h2-3',name:'E-COM H2 · ganador lineal por Top 1 de validación',formula:'0.26 x13 + 0.0356 x23 − 0.0894 x21',kind:'ecom',keys:['x13','x23','x21'],coeff:[.26,.0356,-.0894],complexity:3},
 {id:'ecom-h2-2',name:'E-COM H2 · movilidad segura',formula:'0.262 x13 + 0.0323 x23',kind:'ecom',keys:['x13','x23'],coeff:[.262,.0323],complexity:2},
 {id:'ecom-defense',name:'E-COM H2 · déficit de defensa',formula:'0.288 x13 − 0.0871 x21',kind:'ecom',keys:['x13','x21'],coeff:[.288,-.0871],complexity:2}
]);
export function staticValue(board,model){
 if(model.kind==='material'||model.kind==='frobenius'){
  let w=0,b=0;for(const p of board.board().flat()){if(!p)continue;const v=model.kind==='frobenius'?V[p.type]**2:p.type==='k'?0:V[p.type];if(p.color==='w')w+=v;else b+=v}
  return model.kind==='frobenius'?Math.sqrt(w)-Math.sqrt(b):w-b;
 }
 const w=evaluateParameters(board,'w'),b=evaluateParameters(board,'b');
 return model.keys.reduce((s,k,i)=>s+model.coeff[i]*(k==='frobeniusMaterial'?staticValue(board,{kind:'frobenius'}):k==='x13'||k==='x20'?w[k]:w[k]-b[k]),0);
}
const square=i=>'abcdefgh'[i&7]+(8-(i>>4));
const uci=m=>square(m.from)+square(m.to)+(m.promotion||'');
const key=b=>b.fen().split(' ').slice(0,4).join(' ');
const order=m=>(m.captured?1000+16*orderV[m.captured]-orderV[m.piece]:0)+(m.promotion?2000+orderV[m.promotion]:0);
const sorted=ms=>ms.slice().sort((a,b)=>order(b)-order(a)||uci(a).localeCompare(uci(b)));
const LIMIT=Symbol('node-budget');
// Pinned chess.js implementation exposes _moves, _makeMove, _undoMove.
// Avoid SAN generation on every visited node; canonical FEN history is tracked separately.
export function replay(pgn,ply){
 const game=new Chess();game.loadPgn(pgn);const history=game.history({verbose:true});
 const board=new Chess(history[0]?.before||game.fen()),counts=new Map();
 const add=()=>{const k=key(board);counts.set(k,(counts.get(k)||0)+1)};
 add();for(const m of history.slice(0,ply)){board.move({from:m.from,to:m.to,promotion:m.promotion});add()}
 return {board,counts};
}
export function depthRanking(board,history,rootMoves,model,maxDepth,budget=100000,options={}){
 if(!Number.isInteger(maxDepth)||maxDepth<1||maxDepth>(options.extended?7:5)||!Number.isInteger(budget)||budget<1)throw Error('Invalid depth or budget');
 if(typeof board._moves!=='function'||typeof board._makeMove!=='function'||typeof board._undoMove!=='function')throw Error('Unsupported chess.js version');
 const side=board.turn()==='w'?1:-1,initial=board.fen(),counts=new Map(history),all=sorted(board._moves()),rootMap=new Map(all.map(m=>[uci(m),m]));
 if(!rootMoves.length||(!options.allowSubset&&rootMap.size!==rootMoves.length)||new Set(rootMoves).size!==rootMoves.length||rootMoves.some(m=>!rootMap.has(m)))throw Error('Root moves mismatch');
 let nodes=0,leaves=0,cutoffs=0,qnodes=0,completed=[],attempts=[];
 const evaluate=options.evaluate||((b)=>staticValue(b,model)),qdepth=options.quiescence||0;
 const value=()=>{const v=evaluate(board);if(!Number.isFinite(v))throw Error('Nonfinite static score');return side*Math.max(-999,Math.min(999,v))};
 const push=m=>{board._makeMove(m);const k=key(board);counts.set(k,(counts.get(k)||0)+1);return k};
 const pop=k=>{const n=counts.get(k);if(n===1)counts.delete(k);else counts.set(k,n-1);board._undoMove()};
 function visit(d,alpha,beta,k,q=qdepth){
  if(nodes>=budget||(options.deadline!=null&&performance.now()>=options.deadline))throw LIMIT;
  nodes++;
  const ms=board._moves(),turn=board.turn()==='w'?1:-1;
  if(!ms.length){leaves++;return board.isCheck()?-turn*side*1e6:0}
  // Automatic draws only, as in the H1/H2 corpus (claimable draws not forced).
  if((counts.get(k)||0)>=5||Number(board.fen().split(' ')[4])>=150||board.isInsufficientMaterial()){leaves++;return 0}
  const max=turn===side;
  if(d===0){
   if(qdepth)qnodes++;
   if(!q){leaves++;return value()}
   const check=board.isCheck(),moves=check?ms:ms.filter(m=>m.captured||m.promotion);
   let best=max?-Infinity:Infinity;
   if(!check){best=value();if(max)alpha=Math.max(alpha,best);else beta=Math.min(beta,best);if(alpha>=beta||!moves.length){leaves++;return best}}
   for(const m of sorted(moves)){const next=push(m);let v;try{v=visit(0,alpha,beta,next,q-1)}finally{pop(next)}
    if(max){best=Math.max(best,v);alpha=Math.max(alpha,best)}else{best=Math.min(best,v);beta=Math.min(beta,best)}
    if(alpha>=beta){cutoffs++;break}
   }
   return best;
  }
  let best=max?-Infinity:Infinity;
  for(const m of sorted(ms)){
   const next=push(m);let value;try{value=visit(d-1,alpha,beta,next)}finally{pop(next)}
   if(max){best=Math.max(best,value);alpha=Math.max(alpha,best)}else{best=Math.min(best,value);beta=Math.min(beta,best)}
   if(alpha>=beta){cutoffs++;break}
  }
  return best;
 }
 for(let d=1;d<=maxDepth;d++){
  nodes=leaves=cutoffs=qnodes=0;const start=performance.now();let scores=[],ok=true;
  try{
   // Independent full window for every root: exact scores, not just best-move bounds.
   for(const id of rootMoves){const k=push(rootMap.get(id));try{scores.push(visit(d-1,-Infinity,Infinity,k))}finally{pop(k)}}
  }catch(e){if(e!==LIMIT)throw e;ok=false}
  const stats={depth:d,complete:ok,nodes,leaves,cutoffs,qnodes,ms:performance.now()-start,rootsCompleted:scores.length};
  attempts.push(stats);
  if(!ok)break;
  completed.push({...stats,scores});
 }
 if(board.fen()!==initial||counts.size!==history.size||[...history].some(([k,v])=>counts.get(k)!==v))throw Error('Search corrupted board/history');
 return {completed,attempts,achieved:completed.at(-1)?.depth||0};
}
