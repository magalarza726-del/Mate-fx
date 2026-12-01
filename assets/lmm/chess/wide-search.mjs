import {MULTIVARIATE_PARAMETERS,Chess,seeded} from './research-core.mjs';
import {evaluateParameters} from './omega/core/multivariateChess.js';
import {staticValue} from './depth-search.mjs';
import {reference,summarize} from './selection-ranking.mjs';
import {leafUtility,pairwiseCoefficients} from './selection-h2.mjs';
// x20 is unsigned global phase, not a color differential; keep it in the old catalog,
// but omit it from this color-antisymmetric additive family.
export const WIDE_KEYS=Object.freeze([...MULTIVARIATE_PARAMETERS.filter(x=>x.id!=='x20').map(x=>x.id),'frobeniusMaterial']);
export const WIDE_CONFIG=Object.freeze({maxVariables:7,beamWidth:3,seed:28411,innerHoldout:0.2,shards:32,nodeBudgetPerIteration:100000,depth:4,proxies:['h1','h2'],modelFamily:'linear E-COM plus Frobenius material',screen:'training-only beam; inner holdout by game; final ranking by outer validation'});
export function wideVector(fen){
 const board=typeof fen==='string'?new Chess(fen):fen,w=evaluateParameters(board,'w'),b=evaluateParameters(board,'b');
 return WIDE_KEYS.map(k=>k==='frobeniusMaterial'?staticValue(board,{kind:'frobenius'}):k==='x13'?w[k]:w[k]-b[k]);
}
export function innerSplit(positions,seed=WIDE_CONFIG.seed){
 const rows=positions.slice().sort((a,b)=>a.id.localeCompare(b.id)),rng=seeded(seed);
 for(let i=rows.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[rows[i],rows[j]]=[rows[j],rows[i]]}
 const n=Math.max(1,Math.round(rows.length*WIDE_CONFIG.innerHoldout));
 return {fit:rows.slice(n),screen:rows.slice(0,n)};
}
export function rankCandidate(a,b){
 return b.screen.top1-a.screen.top1||b.screen.top3-a.screen.top3||b.screen.kendall-a.screen.kendall||(a.screen.cpLoss??Infinity)-(b.screen.cpLoss??Infinity)||a.keys.join(',').localeCompare(b.keys.join(','));
}
export function nextSets(beam,n,k){
 if(k===1)return Array.from({length:n},(_,i)=>[i]);
 const sets=new Map();
 for(const prev of beam)for(let j=0;j<n;j++){if(prev.includes(j))continue;const ix=[...prev,j].sort((a,b)=>a-b);sets.set(ix.join(','),ix)}
 return [...sets.values()];
}
export function scoreProxy(p,ix,coeff){
 return p.candidates.map(c=>leafUtility(c.proxy,p.side,ix.reduce((s,j,k)=>s+c.proxy.z[j]*coeff[k],0)));
}
export function trainBeam(positions,proxy,config=WIDE_CONFIG,onProgress=()=>{}){
 if(!['h1','h2'].includes(proxy))throw Error('Unknown proxy');
 const cache=new Map();
 const data=positions.map(p=>({...p,candidates:p.candidates.map(c=>{
  const l=proxy==='h1'?c.child:c.proxy;
  if(!l?.fen)throw Error('Missing training leaf');
  const key=l.fen.split(' ').slice(0,4).join(' ');
  if(!cache.has(key))cache.set(key,wideVector(l.fen));
  return {...c,proxy:{...l,z:cache.get(key)}};
 })}));
 const {fit,screen}=innerSplit(data,config.seed);
 let beam=[],tested=0,valid=0;const leaders=[],orders=[];
 for(let k=1;k<=config.maxVariables;k++){
  const sets=nextSets(beam.map(x=>x.ix),WIDE_KEYS.length,k),candidates=[];
  for(const ix of sets){
   tested++;
   const coeff=pairwiseCoefficients(fit,ix,seeded,config.seed);
   if(!coeff||coeff.some(x=>!Number.isFinite(x)||x===0))continue;
   const keys=ix.map(i=>WIDE_KEYS[i]);
   const metric=summarize(screen,p=>scoreProxy(p,ix,coeff),true);
   if(metric.coverage<.999)continue;
   valid++;candidates.push({ix,coeff,keys,screen:metric});
  }
  candidates.sort(rankCandidate);beam=candidates.slice(0,config.beamWidth);
  if(!beam.length)throw Error('No valid model at order '+k+' proxy '+proxy);
  // Preserve the best screened function of each size; the remaining beam is only used for expansion.
  const best=beam[0],model={id:'wide-'+proxy+'-'+k,name:'Ampliada '+proxy.toUpperCase()+' · '+k+' variable(s)',kind:'ecom',keys:best.keys,coeff:best.coeff,k,complexity:k,proxy,formula:'F = '+best.keys.map((v,i)=>'('+best.coeff[i]+') '+v).join(' + '),screen:best.screen};
  leaders.push(model);orders.push({k,tested:sets.length,valid:candidates.length,beam:beam.map(x=>({keys:x.keys,coeff:x.coeff,screen:x.screen})),leader:model.id});
  onProgress({proxy,k,tested,valid,top1:best.screen.top1,keys:best.keys});
 }
 return {proxy,fitIds:fit.map(p=>p.id),screenIds:screen.map(p=>p.id),tested,valid,orders,leaders};
}
