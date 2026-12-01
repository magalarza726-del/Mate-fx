import {PANEL,depthRanking,staticValue} from './depth-search.mjs';
import {vectorV2,scoreVector,V2_CATALOG,mentalCost} from './ecom-v2.mjs';
import {summarize,positionMetrics} from './selection-ranking.mjs';
import {seeded} from './research-core.mjs';
const term=(key,a,form='linear',extra={})=>({key,a,form,...extra});
const model=(id,profile,terms)=>({id,profile,name:id,kind:'v2',terms,complexity:terms.length,mentalCost:mentalCost({terms}),formula:terms.map(t=>'('+t.a+') '+t.key+(t.form==='linear'?'':':'+t.form+JSON.stringify(Object.fromEntries(Object.entries(t).filter(([k])=>!['key','a','form'].includes(k)))))).join(' + ')});
export const PROFILES=['mental','advanced','computational'];
export const BASES=[
 ...PANEL.map(m=>({...m,profile:'v1',mentalCost:m.complexity})),
 model('v2-mental-rounded','control',[term('x13',1),term('x23',1/8),term('x21',-1/3)]),
 model('v2-weighted','control',[term('x13',1),term('y23',1/8)]),
 model('v2-legal','control',[term('x13',1),term('legal',1/8)]),
 model('v2-safelegal','control',[term('x13',1),term('safeLegal',1/8)])
];
export function seeds(profile){
 const m=(id,...terms)=>model(profile+'-'+id,profile,terms);
 const a=term('x13',1),s=term('x23',1/8),w=term('y23',1/8),d=term('x21',-1/3);
 if(profile==='mental')return [
  m('original',a,s),m('defense',a,s,d),m('weighted',a,w,term('y21',-1/4)),
  m('center',a,s,term('y3',1/4)),m('king',a,s,term('y8',1/4)),m('development',a,s,term('y14',-1/4,'phase',{end:0}))
 ];
 if(profile==='advanced')return [
  m('linear',a,w,term('y21',-1/4),term('y8',1/4),term('y25',1/8)),
  m('quadratic',a,term('x23',1/8,'quadratic',{scale:8}),d,term('y29',1/8)),
  m('rational',a,term('y23',1/4,'rational',{scale:12}),term('y21',-1/2,'rational',{scale:4}),term('y3',1/4)),
  m('interaction',a,s,term('x13',1/8,'interaction',{other:'x23',scale:8}),term('y8',1/4)),
  m('phase',a,w,term('y12',1/4,'phase',{end:0}),term('y27',1/8,'phase',{end:4}),term('y16',1/8,'phase',{end:4}),term('y28',-1/4)),
  m('structure',a,s,d,term('y25',1/8),term('y26',-1/4),term('y17',1/4),term('y18',1/4))
 ];
 if(profile==='computational')return [
  m('see',a,w,term('y6',1/2),term('y8',1/4),term('y10',1/8),term('y11',1/8),term('y16',1/8)),
  m('pieces',a,...['sp','sn','sb','sr','sq','sk'].map((k,i)=>term(k,[.125,.25,.25,.1875,.0625,.0625][i]))),
  m('phase-see',a,term('y6',.5),term('y23',.125),term('y12',.25,'phase',{end:0}),term('y27',.1,'phase',{end:4}),term('y16',.15,'phase',{end:4}),term('y4',.1)),
  m('pressure',a,w,term('y4',.1),term('y5',.05),term('y29',.1,'rational',{scale:4}),term('y22',.25),term('y24',.1)),
  m('legal',a,term('safeLegal',.125),term('y6',.4),term('y3',.15),term('y8',.1)),
  m('nonlinear',a,term('y23',.25,'rational',{scale:12}),term('x13',.1,'interaction',{other:'y23',scale:10}),term('y21',-.3),term('y6',.3),term('y27',.1,'phase',{end:3}))
 ];
 throw Error('profile');
}
export function modelKeys(m){return [...new Set(m.terms.flatMap(t=>[t.key,...(t.other?[t.other]:[]),...(t.form==='phase'?['x20']:[])]))].sort()}
export function evaluateFactory(model,cache=new Map()){
 if(model.kind!=='v2')return b=>staticValue(b,model);
 const keys=modelKeys(model),prefix=keys.join(',')+':';
 return b=>{
  const k=prefix+b.fen().split(' ').slice(0,4).join(' ');let f=cache.get(k);
  if(!f){f=vectorV2(b,keys);if(cache.size>=20000)cache.clear();cache.set(k,f)}
  return scoreVector(f,model);
 };
}
export function search(root,model,h,budget,q=0,cache=new Map()){
 const {board,counts}=root.replay;
 return depthRanking(board,counts,root.candidates.map(c=>c.uci),model,h,budget,{evaluate:evaluateFactory(model,cache),quiescence:q});
}
export const lastScores=(p,r)=>r.completed.at(-1)?.scores||p.candidates.map(()=>NaN);
export function evaluateRoots(roots,m,h,budget,q=0){
 const results=roots.map(p=>search(p,m,h,budget,q));const exact=roots.filter((p,i)=>results[i].achieved===h),ids=new Map(roots.map((p,i)=>[p.id,i]));
 return {model:m,h,q,operational:summarize(roots,p=>lastScores(p,results[ids.get(p.id)])),exact:exact.length?summarize(exact,p=>lastScores(p,results[ids.get(p.id)])):null,exactCount:exact.length,exactRate:exact.length/roots.length,nodes:results.reduce((s,r)=>s+r.attempts.reduce((a,b)=>a+b.nodes,0),0)};
}
export function objective(r){const m=r.operational;return m.top1+.2*m.top3+.1*m.kendall-.0005*(m.cpLoss??400)-.1*(m.mateMiss??0)-.05*(1-r.exactRate)}
const rational=[-2,-1,-.5,-1/3,-.25,-.125,-.0625,.0625,.125,.25,1/3,.5,1,2];
export function mutate(m,i,factor){
 const terms=m.terms.map(t=>({...t}));
 const t=terms[i],a=t.a*factor;t.a=m.profile==='mental'?rational.filter(x=>Math.sign(x)===Math.sign(a)).sort((x,y)=>Math.abs(x-a)-Math.abs(y-a))[0]:Number(a.toPrecision(3));
 return model(m.id+'-t'+i+'-'+factor,m.profile,terms);
}
export function tune(roots,profile,h,budget,progress=()=>{}){
 let best=null;const trials=[],seen=new Set();
 function trial(m){const key=JSON.stringify(m.terms);if(seen.has(key))return;seen.add(key);
  const r=evaluateRoots(roots,m,h,budget);r.objective=objective(r);trials.push(r);
  if(!best||r.objective>best.objective||(r.objective===best.objective&&m.mentalCost<best.model.mentalCost))best=r;
  progress({profile,h,id:m.id,objective:r.objective,top1:r.operational.top1,exact:r.exactRate});
 }
 for(const m of seeds(profile))trial(m);
 // Deterministic coordinate refinement at the requested depth; one bounded pass.
 const initial=best.model;
 for(let i=0;i<initial.terms.length;i++){const current=best.model;for(const factor of [.5,1.5])trial(mutate(current,i,factor))}
 const m={...best.model,id:profile+'-H'+h,name:profile+' H'+h};
 return {model:m,train:best,trials};
}
export function ablations(m){return m.terms.length<=1?[]:m.terms.map((t,i)=>model(m.id+'-omit-'+i,'ablation',m.terms.filter((_,j)=>i!==j)))}
export function deterministicSample(rows,n,seed=28411){const a=rows.slice().sort((x,y)=>x.id.localeCompare(y.id)),rng=seeded(seed);for(let i=a.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a.slice(0,n)}
