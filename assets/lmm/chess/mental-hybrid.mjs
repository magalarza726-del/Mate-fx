import {MENTAL_MATRIX_CATALOG,MATRIX_KEYS,matrixMental} from './mental-matrix.mjs';
import {mk,TERMS,compiled,predictEncoded,featureVector,rankConsensus,runSearch,scoresAt} from './ecom-lab.mjs';
import {summarize,reference,positionMetrics} from './selection-ranking.mjs';
export const MAX_TERMS=5,MAX_COST=18,WEIGHTS=[-0.5,-0.25,-0.125,-0.0625,0.0625,0.125,0.25,0.5];
export const ECOM_KEYS=['x23','y23','y21','x21','y8','y25','y26','y17','y18','x16','x14','x15','y3','y14','x19'];
export const ECOM_COST={x13:1,x23:5,y23:6,y21:5,x21:5,y8:4,y25:2,y26:3,y17:2,y18:3,x16:3,x14:2,x15:2,y3:3,y14:1,x19:1};
const COST={...ECOM_COST,...Object.fromEntries(MENTAL_MATRIX_CATALOG.map(x=>[x.id,x.cost]))};
export const mentalKeys=['x13',...ECOM_KEYS,...MATRIX_KEYS].sort();
export const FAMILIES=['ecom','matrix','graph','hybrid','residual'];
export function mentalModel(id,ts,family,extra={}){
 const m=mk(id,ts,family,extra);
 // Counting cost + one weighted addition for each non-material term. No matrix arithmetic.
 return {...m,mentalCost:m.keys.reduce((s,k)=>s+(COST[k]??8),0)+Math.max(0,m.terms.length-1),integerFormula:m.terms.map(t=>[t.key,Math.round(t.a*32)]),...extra};
}
export const BASE_PANEL=[
 mentalModel('material',TERMS(['x13'],[1]),'control'),
 mentalModel('F1',TERMS(['x13','x23'],[.262,.0323]),'reference',{integerFormula:null}),
 mentalModel('F2',TERMS(['x13','y23','y21'],[1,1/16,-1/4]),'reference'),
 mentalModel('F3',TERMS(['x13','y23','y21','y8','y25'],[1.5,1/16,-1/4,3/8,1/8]),'reference',{integerFormula:null}),
 mentalModel('F4',TERMS(['x13','x23','x21','y25','y26','y17','y18'],[1.5,1/8,-1/3,.188,-1/4,1/8,1/4]),'reference',{integerFormula:null}),
 mentalModel('F9-compatible',TERMS(['x13','x23','y21','y8','x16'],[1,1/32,-3/8,1/4,5/32]),'reference')
];
// F9-compatible uses LMM x16; prior C++ study's passed pawn term may differ.
const matrixKeys=MATRIX_KEYS.filter(k=>k!=='zMaterial'),graphKeys=MENTAL_MATRIX_CATALOG.filter(x=>x.group==='graph').map(x=>x.id);
const signatures=ts=>ts.map(t=>t.key+':'+t.a).sort().join(',');
function allowed(ts,family){
 const ks=ts.map(t=>t.key);
 if(new Set(ks).size!==ks.length||ks.includes('x13')&&ks.includes('zMaterial')||ks.includes('x23')&&ks.includes('y23')||ks.includes('x21')&&ks.includes('y21'))return false;
 if(ks.includes('zSupport')&&ks.includes('zLinks')&&ks.includes('zChain'))return false;
 return ts.length<=MAX_TERMS&&mentalModel('check',ts,family).mentalCost<=MAX_COST;
}
const cheapObjective=m=>m.top1+.2*m.top3-.0005*(m.cpLoss??400);
export const directionObjective=m=>cheapObjective(m)+.1*m.kendall;
function countRank(rows,model,keys,h,extended=false){const fn=compiled(model,keys);return summarize(rows,p=>predictEncoded(p,fn,h),extended)}
function pred(model,keys,h){const f=compiled(model,keys);return p=>predictEncoded(p,f,h)}
function compare(a,b){return cheapObjective(b.metrics)-cheapObjective(a.metrics)||a.model.mentalCost-b.model.mentalCost||a.model.id.localeCompare(b.model.id)}
export function beamMental(train,keys,h,family){
 const anchor=family==='matrix'||family==='graph'?'zMaterial':'x13';
 const base=family==='residual'?BASE_PANEL.find(m=>m.id==='F2').terms:TERMS([anchor],[1]);
 const pool=family==='ecom'?ECOM_KEYS:family==='graph'?graphKeys:family==='matrix'?matrixKeys.filter(k=>!graphKeys.includes(k)):family==='residual'?matrixKeys:[...ECOM_KEYS,...matrixKeys];
 // First 80 training positions screen a bounded beam; 200 roots refit/select by evaluation.
 const screen=train.slice(0,80),seen=new Set(),leaders=[],counts=[];
 let beam=[mentalModel(family+'-base',base,family)];
 for(let k=base.length+1;k<=MAX_TERMS;k++){
  const stage=[];
  for(const prev of beam)for(const key of pool)for(const a of WEIGHTS){
   const ts=[...prev.terms,{key,a,form:'linear'}];if(!allowed(ts,family))continue;
   const sig=signatures(ts);if(seen.has(sig))continue;seen.add(sig);
   const m=mentalModel(family+'-'+sig,ts,family);
   stage.push({model:m,metrics:countRank(screen,m,keys,h)});
  }
  stage.sort(compare);counts.push({terms:k,tested:stage.length});
  if(!stage.length)break;
  beam=stage.slice(0,3).map(r=>r.model);
  // For mixed models retain at least one candidate from each representation.
  if(family==='hybrid'){
   const mixed=stage.filter(r=>r.model.keys.some(x=>x.startsWith('z'))&&r.model.keys.some(x=>ECOM_KEYS.includes(x)));
   if(mixed.length&&!beam.some(m=>mixed.some(r=>r.model.id===m.id)))beam[beam.length-1]=mixed[0].model;
  }
  leaders.push(...stage.slice(0,6).map(r=>r.model),...beam);
 }
 let unique=[...new Map(leaders.map(m=>[m.id,m])).values()];
 if(family==='hybrid')unique=unique.filter(m=>m.keys.some(k=>k.startsWith('z'))&&m.keys.some(k=>ECOM_KEYS.includes(k)));
 const full=unique.map(model=>({model,metrics:countRank(train,model,keys,h,true)})).sort((a,b)=>directionObjective(b.metrics)-directionObjective(a.metrics)||a.model.mentalCost-b.model.mentalCost);
 return {family,tested:seen.size,counts,leaders:full.slice(0,6),bySize:[2,3,4,5].map(n=>full.find(r=>r.model.terms.length===n)).filter(Boolean)};
}
export function scaleFor(rows,predict){
 let xx=0,xy=0,n=0;
 for(const p of rows){const s=predict(p);for(let i=0;i<s.length;i++){if(p.candidates[i].mate!=null||Math.abs(s[i])>=1e5||!Number.isFinite(s[i]))continue;const y=reference(p.candidates[i],p.side);xx+=s[i]*s[i]/s.length;xy+=s[i]*y/s.length;n++}}
 return {scale:xx?Math.max(0,Math.min(20,xy/xx)):0,n};
}
export function magnitude(rows,predict,scale){
 let abs=0,sq=0,n=0,roots=0;
 for(const p of rows){const scores=predict(p);let a=0,b=0,k=0;for(let i=0;i<scores.length;i++){if(p.candidates[i].mate!=null||Math.abs(scores[i])>=1e5||!Number.isFinite(scores[i]))continue;const e=100*(scores[i]*scale-reference(p.candidates[i],p.side));a+=Math.abs(e);b+=e*e;k++}if(k){abs+=a/k;sq+=b/k;roots++;n+=k}}
 return {mae:roots?abs/roots:null,rmse:roots?Math.sqrt(sq/roots):null,n,roots};
}
export function metrics(rows,m,keys,h,scale){const f=pred(m,keys,h);return {...summarize(rows,f),magnitude:magnitude(rows,f,scale)}}
export function chooseModels(train,val,keys,h){
 const searches=FAMILIES.map(f=>beamMental(train,keys,h,f)),pool=[...BASE_PANEL,...searches.flatMap(r=>[...r.leaders,...r.bySize].map(x=>x.model))],models=[...new Map(pool.map(m=>[m.id,m])).values()];
 const validation=models.map(model=>{const p=pred(model,keys,h),cal=scaleFor(train,p);return {model,calibration:cal,training:metrics(train,model,keys,h,cal.scale),validation:metrics(val,model,keys,h,cal.scale)}});
 validation.sort((a,b)=>directionObjective(b.validation)-directionObjective(a.validation)||a.model.mentalCost-b.model.mentalCost||a.model.id.localeCompare(b.model.id));
 const selections={};for(const f of FAMILIES){const a=validation.filter(r=>r.model.family===f);if(a.length)selections[f]={direction:a[0].model.id,module:a.slice().sort((x,y)=>(x.validation.magnitude.mae??Infinity)-(y.validation.magnitude.mae??Infinity)||x.model.mentalCost-y.model.mentalCost)[0].model.id}}
 const chosen=new Set([...BASE_PANEL.map(m=>m.id),...Object.values(selections).flatMap(x=>[x.direction,x.module])]);
 for(const n of [2,3,4,5]){const r=validation.find(r=>FAMILIES.includes(r.model.family)&&r.model.terms.length===n);if(r)chosen.add(r.model.id)}
 return {h,searches:searches.map(({family,tested,counts})=>({family,tested,counts})),selections,finalists:validation.filter(r=>chosen.has(r.model.id))};
}
export function manualBreakdown(board,model){
 const f=featureVector(board,model.keys),mat=matrixMental(board,true);
 return {score:model.terms.reduce((s,t)=>s+t.a*f[t.key],0),terms:model.terms.map(t=>({key:t.key,weight:t.a,difference:f[t.key],contribution:t.a*f[t.key],white:mat.white.values[t.key]??null,black:mat.black.values[t.key]??null})),matrix:mat};
}
export function encodedPred(p,m,keys,h){return predictEncoded(p,compiled(m,keys),h)}
export function lateConsensus(p,models,keys,h){return rankConsensus(models.map(m=>encodedPred(p,m,keys,h)))}
export function fixedAblations(m){return m.terms.filter(t=>!['x13','zMaterial'].includes(t.key)).map(t=>mentalModel(m.id+'-omit-'+t.key,m.terms.filter(x=>x.key!==t.key),'ablation',{parent:m.id,omitted:t.key}))}

// Demonstration seeds, not selected or evaluated by the official experiment.
export const MENTAL_EXAMPLES=[
 mentalModel('Ejemplo MAT',TERMS(['zMaterial','zCenter','zRook'],[1,1/4,1/4]),'demonstration'),
 mentalModel('Ejemplo GRAPH',TERMS(['zMaterial','zChain','zLoose'],[1,1/8,-1/2]),'demonstration'),
 mentalModel('Ejemplo HYBRID',TERMS(['x13','y21','zCenter','zKing'],[1,-1/4,1/4,1/8]),'demonstration')
];
