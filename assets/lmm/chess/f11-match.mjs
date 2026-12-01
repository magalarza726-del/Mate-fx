// Dedicated best-move search for frozen F11. No positional bonuses or external evaluation.
import {Chess,seeded} from './research-core.mjs';
import {boardArray,attacks} from './ecom-v2.mjs';
const V={p:1,n:3,b:3.25,r:5,q:9,k:0},C={...V,k:100};
const square=i=>'abcdefgh'[i&7]+(8-(i>>4)),uci=m=>square(m.from)+square(m.to)+(m.promotion||'');
const key=b=>b.fen().split(' ').slice(0,4).join(' ');
const LIMIT=Symbol('budget');
export function f11(board){
 const b=boardArray(board),w=new Int16Array(64),n=new Int16Array(64);
 for(let i=0;i<64;i++)if(b[i]){const c=b[i].color==='w'?w:n;for(const j of attacks(b,i))c[j]++}
 let m=0,d=0;
 for(let i=0;i<64;i++){const p=b[i];if(!p)continue;const white=p.color==='w',v=V[p.type],sign=white?1:-1;m+=sign*v;d+=sign*v*Math.min(2,Math.max(0,white?n[i]-w[i]:w[i]-n[i]))}
 return m-d/16;
}
const priority=m=>(m.captured?1000+16*C[m.captured]-C[m.piece]:0)+(m.promotion?2000+C[m.promotion]:0);
export function bestF11(board,history,depth,q=0,budget=30000,seed=1){
 if(!Number.isInteger(depth)||depth<1||depth>4||![0,2].includes(q)||!Number.isInteger(budget)||budget<100)throw Error('Invalid configuration');
 const start=board.fen(),counts=new Map(history),side=board.turn()==='w'?1:-1,rng=seeded(seed),root=board._moves().map(m=>({m,random:rng()})).sort((a,b)=>priority(b.m)-priority(a.m)||a.random-b.random).map(x=>x.m);
 if(!root.length)throw Error('Terminal root');
 let nodes=0,leaves=0,achieved=0,best=null,score=null,attempts=[],qnodes=0;
 const sorted=ms=>ms.sort((a,b)=>priority(b)-priority(a)||uci(a).localeCompare(uci(b)));
 const push=m=>{board._makeMove(m);const k=key(board);counts.set(k,(counts.get(k)||0)+1);return k};
 const pop=k=>{const n=counts.get(k);if(n===1)counts.delete(k);else counts.set(k,n-1);board._undoMove()};
 function visit(d,alpha,beta,k,left,ply){
  if(nodes>=budget)throw LIMIT;nodes++;
  const ms=board._moves(),turn=board.turn()==='w'?1:-1,max=side===turn;
  if(!ms.length){leaves++;return board.isCheck()?-turn*side*(1e6-ply):0}
  if((counts.get(k)||0)>=3||Number(board.fen().split(' ')[4])>=100||board.isInsufficientMaterial()){leaves++;return 0}
  let moves=ms,best=max?-Infinity:Infinity;
  if(d===0){
   if(!left){leaves++;return side*f11(board)}
   qnodes++;const check=board.isCheck();moves=check?ms:ms.filter(m=>m.captured||m.promotion);
   if(!check){best=side*f11(board);if(max)alpha=Math.max(alpha,best);else beta=Math.min(beta,best);if(alpha>=beta||!moves.length){leaves++;return best}}
  }
  for(const m of sorted(moves)){const next=push(m);let v;try{v=visit(Math.max(0,d-1),alpha,beta,next,d===0?left-1:left,ply+1)}finally{pop(next)}
   if(max){best=Math.max(best,v);alpha=Math.max(alpha,best)}else{best=Math.min(best,v);beta=Math.min(beta,best)}if(alpha>=beta)break;
  }
  return best;
 }
 for(let h=1;h<=depth;h++){
  let incumbent=null,alpha=-Infinity,complete=true;const before=nodes;
  const ordered=best?[best,...root.filter(m=>uci(m)!==uci(best))]:root;
  try{for(const m of ordered){const k=push(m);let v;try{v=visit(h-1,alpha,Infinity,k,q,1)}finally{pop(k)}
    // Fail-low root values are bounds; only strict improvements replace incumbent.
    if(v>alpha){alpha=v;incumbent=m}
  }}catch(e){if(e!==LIMIT)throw e;complete=false}
  attempts.push({depth:h,nodes:nodes-before,complete});if(!complete)break;
  best=incumbent;score=alpha;achieved=h;
 }
 if(board.fen()!==start||counts.size!==history.size||[...history].some(([k,v])=>counts.get(k)!==v))throw Error('Board/history corruption');
 if(!best)throw Error('No completed iteration');
 return {uci:uci(best),score,achieved,nodes,leaves,qnodes,attempts};
}
export function chooseF11(req){
 const b=new Chess(req.fen),history=new Map(req.counts);
 if((history.get(key(b))||0)<1)throw Error('Missing current position history');
 return bestF11(b,history,req.depth,req.q,req.budget,req.seed);
}
