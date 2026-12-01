// Frozen formulae, exact incremental attack maps, and budgeted selective search.
import {Chess,seeded} from './research-core.mjs';
import {boardArray,attacks,destinations,ring} from './ecom-v2.mjs';
import {mentalValue,searchMental} from './mental-selective.mjs';
export const MODELS=['material','F11','F2','F10','F12','F11-F12'];
export const COST={material:1,F11:7,F2:14,F10:15,F12:18};
export const LIMITS={evaluations:[5,10,20,50,100,200],effort:[100,400,800,1600]};
export const PROFILES=['full','ab2','ab3','ab5','q2','q3','q5','q3-reply','q5-reply'];
const V={p:1,n:3,b:3.25,r:5,q:9,k:0},W={p:1,n:2,b:2,r:1.5,q:.5,k:.5},MV={...V,k:100};
const center=i=>(i&7)>=2&&(i&7)<=5&&(i>>3)>=2&&(i>>3)<=5;
const poskey=b=>b.fen().split(' ').slice(0,4).join(' '),square=i=>'abcdefgh'[i&7]+(8-(i>>4)),uci=m=>square(m.from)+square(m.to)+(m.promotion||'');
const same=(a,b)=>a?.type===b?.type&&a?.color===b?.color;
function touches(i,j,t){const x=Math.abs((i&7)-(j&7)),y=Math.abs((i>>3)-(j>>3));return (t==='q'||t==='r')&&(!x||!y)||(t==='q'||t==='b')&&x===y}
const sign=c=>c==='w'?1:-1;
const value=p=>p?sign(p.color)*V[p.type]:0;
const central=(p,i)=>p&&'nb'.includes(p.type)&&center(i)?sign(p.color):0;
const seventh=(p,i)=>p?.type==='r'&&(i>>3)===(p.color==='w'?6:1)?sign(p.color):0;
function deficit(b,a,i){const p=b[i];if(!p)return 0;const c=p.color,e=c==='w'?'b':'w';return sign(c)*V[p.type]*Math.min(2,Math.max(0,a[e][i]-a[c][i]))}
export class Incremental{
 constructor(){this.state=null;this.stats={updates:0,changedSquares:0,rayUpdates:0,deficitUpdates:0,mobilityPieces:0}}
 evaluate(board,model){
  if(model==='material')return mentalValue(board,model);
  const b=boardArray(board),old=this.state,changed=[];for(let i=0;i<64;i++)if(!old||!same(b[i],old.b[i]))changed.push(i);
  const a=old?{w:new Int16Array(old.a.w),b:new Int16Array(old.a.b)}:{w:new Int16Array(64),b:new Int16Array(64)},maps=old?old.maps.slice():Array(64).fill(null),dirty=new Set(changed);
  let M=old?.M||0,T=old?.T||0,C=old?.C||0,D=old?.D||0;
  for(const i of changed){M+=value(b[i])-value(old?.b[i]);T+=seventh(b[i],i)-seventh(old?.b[i],i);C+=central(b[i],i)-central(old?.b[i],i)}
  for(let i=0;i<64;i++){
   const prev=old?.b[i],p=b[i],affected=dirty.has(i)||[prev,p].some(x=>x&&'brq'.includes(x.type)&&changed.some(j=>touches(i,j,x.type)));
   if(!affected)continue;
   if(prev)for(const j of old.maps[i]){a[prev.color][j]--;dirty.add(j)}
   // Do not use dirty as the origin-change set: harmless extra recalculations.
   maps[i]=p?attacks(b,i):[];
   if(p)for(const j of maps[i]){a[p.color][j]++;dirty.add(j)}
   this.stats.rayUpdates++;
  }
  for(const i of dirty)D+=deficit(b,a,i)-(old?deficit(old.b,old.a,i):0);
  this.stats.updates++;this.stats.changedSquares+=changed.length;this.stats.deficitUpdates+=dirty.size;
  this.state={b,a,maps,M,T,C,D};
  if(model==='F11')return M-D/16;
  let O=0,K=0,S=0;
  for(const c of ['w','b']){
   const e=c==='w'?'b':'w',s=sign(c),own=a[c],enemy=a[e];
   if(model==='F10')for(let i=0;i<64;i++)if(center(i)&&own[i]>=2&&own[i]>enemy[i])O+=s;
   if(model==='F10'||model==='F12')for(const i of ring(b.findIndex(p=>p?.type==='k'&&p.color===e)))if(own[i]>=2&&own[i]>enemy[i])K+=s;
   if(model==='F2'||model==='F12'){
    const ep=board.fen().split(' ')[3],ei=ep==='-'?-1:(Number(ep[1])-1)*8+'abcdefgh'.indexOf(ep[0]);
    for(let i=0;i<64;i++)if(b[i]?.color===c){S+=s*W[b[i].type]*destinations(b,i,board.turn()===c?ei:-1).filter(j=>!enemy[j]).length;this.stats.mobilityPieces++}
   }
  }
  return model==='F10'?M+T/4+(O+C)/16+K/2:model==='F2'?M+S/16-D/4:M+S/16-D/4+K/8;
 }
}
const STOP=Symbol('budget');
export function finalSearch(board,history,config,seed=1){
 const {model,unit,budget,profile}=config;
 if(!MODELS.includes(model)||!['evaluations','effort'].includes(unit)||!Number.isInteger(budget)||budget<1||!PROFILES.includes(profile))throw Error('Invalid config');
 const start=board.fen(),counts=new Map(history),side=sign(board.turn()),rng=seeded(seed),root=board._moves();
 if(!root.length)throw Error('Terminal root');
 const width=profile==='full'?Infinity:Number(profile.match(/\d/)[0]),q=profile.startsWith('q')?2:0,reply=profile.endsWith('reply')?3:Infinity;
 const filter=model==='F11-F12'?'F11':model,finish=model==='F11-F12'?'F12':model,inc=new Incremental(),cache=new Map(),trace=[];
 const opt=config.options||{},useCache=opt.cache!==false,useAB=opt.alphaBeta!==false,useInc=opt.incremental!==false,partial=opt.partial!==false;
 let evals=0,effort=0,inspections=0,nodes=0,hits=0,cutoffs=0,qnodes=0,pruned=0,screened=0,quietCompleted=false,depth=0,partialRounds=0;
 const legal=root.length,evalLimit=unit==='evaluations'?budget:Infinity,effortLimit=unit==='effort'?budget:Infinity;
 function charge(n){if(effort+n>effortLimit)throw STOP;effort+=n}
 function inspect(){charge(1);inspections++}
 function node(){if(nodes>=Math.max(200,budget*40))throw STOP;inspect();nodes++}
 function evaluate(m){
  const k=m+'|'+poskey(board);if(useCache&&cache.has(k)){inspect();hits++;return cache.get(k)}
  if(evals>=evalLimit)throw STOP;charge(COST[m]);evals++;
  const v=side*(useInc?inc.evaluate(board,m):mentalValue(board,m));if(useCache)cache.set(k,v);return v;
 }
 const push=m=>{board._makeMove(m);const k=poskey(board);counts.set(k,(counts.get(k)||0)+1);return k};
 const pop=k=>{const n=counts.get(k);if(n===1)counts.delete(k);else counts.set(k,n-1);board._undoMove()};
 // Cheap human-style ordering: forcing moves first, development and central destinations
 // for quiet ties. Inspections are charged. No Stockfish or additional static evaluator.
 function order(ms,checks=false){
  const a=[];for(const m of ms){
   inspect();let check=false;
   if(checks){board._makeMove(m);try{check=board.isCheck()}finally{board._undoMove()}}
   const f=m.to&7,r=m.to>>4,centrality=7-Math.abs(f-3.5)-Math.abs(r-3.5);
   const develop='nb'.includes(m.piece)&&(m.from>>4)===(board.turn()==='w'?7:0)?2:0;
   const forcing=Boolean(m.captured||m.promotion||check);
   a.push({m,forcing,p:(m.captured?100+10*MV[m.captured]-MV[m.piece]:0)+(m.promotion?200+MV[m.promotion]:0)+(check?40:0)+centrality+develop,t:rng()});
  }
  return a.sort((x,y)=>y.p-x.p||x.t-y.t);
 }
 function end(ms,k,ply){
  if(!ms.length)return board.isCheck()?-sign(board.turn())*side*(1e6-ply):0;
  if((counts.get(k)||0)>=3||Number(board.fen().split(' ')[4])>=100||board.isInsufficientMaterial())return 0;
  return null;
 }
 function visit(d,k,left,ply,alpha,beta,m){
  node();const ms=board._moves(),term=end(ms,k,ply);if(term!==null)return term;
  if(d===0&&!left)return evaluate(m);
  const max=sign(board.turn())===side,check=board.isCheck();let best=max?-Infinity:Infinity,moves=ms;
  if(d===0){
   qnodes++;moves=check?ms:ms.filter(x=>x.captured||x.promotion);
   if(!check){best=evaluate(m);if(max)alpha=Math.max(alpha,best);else beta=Math.min(beta,best);if(!moves.length||useAB&&alpha>=beta)return best}
  }
  let ordered=order(moves,d>0&&reply!==Infinity&&!check);
  if(d>0&&reply!==Infinity&&!check&&sign(board.turn())!==side){
   let n=0;const keep=ordered.filter(x=>x.forcing||n++<reply);pruned+=ordered.length-keep.length;ordered=keep;
  }
  for(const x of ordered){
   const next=push(x.m);let v;
   try{v=visit(Math.max(0,d-1),next,d===0?left-1:left,ply+1,useAB?alpha:-Infinity,useAB?beta:Infinity,m)}finally{pop(next)}
   if(max){best=Math.max(best,v);alpha=Math.max(alpha,best)}else{best=Math.min(best,v);beta=Math.min(beta,best)}
   if(useAB&&alpha>=beta){cutoffs++;break}
  }
  return best;
 }
 let ordered=[],ranked=[],shortlist=[],chosen=uci(root[0]),score=null,finalRanking=[];
 try{ordered=order(root,true)}catch(e){if(e!==STOP)throw e}
 const byId=new Map(root.map(m=>[uci(m),m]));
 // Reserve most of the budget for actual tactical calculation. Full profile screens all
 // legal moves if affordable; selective profiles screen up to half the static budget.
 const screenLimit=width===Infinity?legal:Math.min(legal,Math.max(width,unit==='evaluations'?Math.floor(budget*.45):Math.floor(budget*.45/COST[filter])));
 for(const x of ordered.slice(0,screenLimit)){
  const k=push(x.m);let v;try{v=visit(0,k,0,1,-Infinity,Infinity,filter)}catch(e){if(e!==STOP)throw e;break}finally{pop(k)}
  ranked.push({uci:uci(x.m),score:v});screened++;
 }
 if(ranked.length){
  ranked.sort((a,b)=>b.score-a.score);shortlist=ranked.slice(0,width).map(x=>x.uci);
  finalRanking=ranked.slice(0,width);chosen=finalRanking[0].uci;score=finalRanking[0].score;depth=1;
 }
 trace.push({depth:1,q:0,complete:screened===legal,ranked:screened,evaluations:evals,effort});
 // Hybrid first recalculates on the small candidate set, using F12. A partial
 // round compares only fully evaluated candidates at the same depth and scale.
 const stages=[...(filter!==finish?[[1,0]]:[]),...(q?[[1,q],[2,q],[3,q],[4,q]]:[[2,0],[3,0],[4,0]])];
 for(const [h,qq] of stages){
  if(!shortlist.length)break;
  const orderIds=[chosen,...shortlist.filter(id=>id!==chosen)],next=[];let complete=true;
  for(const id of orderIds){
   const k=push(byId.get(id));let v;try{v=visit(h-1,k,qq,1,-Infinity,Infinity,finish)}catch(e){if(e!==STOP)throw e;complete=false;break}finally{pop(k)}
   next.push({uci:id,score:v});
  }
  trace.push({depth:h,q:qq,complete,ranked:next.length,evaluations:evals,effort});
  if(next.length&&(complete||partial)){next.sort((a,b)=>b.score-a.score);finalRanking=next;chosen=next[0].uci;score=next[0].score;depth=h;if(qq)quietCompleted=true;if(!complete)partialRounds++}
  if(!complete)break;
 }
 if(board.fen()!==start||counts.size!==history.size||[...history].some(([k,v])=>counts.get(k)!==v))throw Error('History corruption');
 if(evals>evalLimit||effort>effortLimit)throw Error('Budget violation');
 return {uci:chosen,score,depth,evaluations:evals,effort,inspections,nodes,hits,cutoffs,qnodes,pruned,screened,legal,shortlist,ranking:finalRanking,trace,quietCompleted,partialRounds,incremental:inc.stats,unscored:!ranked.length};
}
export function runFinal(req){
 const b=new Chess(req.fen),counts=new Map(req.counts);
 if(!counts.has(poskey(b)))throw Error('Missing history');
 if(req.profile.startsWith('legacy-')){
  if(req.unit!=='evaluations')throw Error('Legacy only evaluation limits');
  const r=searchMental(b,counts,req.model,req.budget,req.profile.slice(7),req.seed);return {...r,hits:0,cutoffs:0,pruned:0,partialRounds:0,unscored:false,incremental:{}};
 }
 return finalSearch(b,counts,req,req.seed);
}
