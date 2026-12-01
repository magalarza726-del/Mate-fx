import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {groupsFor,featuresFor,featureName,mentalCost,combinations,redundant} from '../assets/lmm/chess/mental-sweep.mjs';
import {splitGames,seeded} from '../assets/lmm/chess/research-core.mjs';
import {METHODS,fitBasis} from '../assets/lmm/chess/lmm-approximation.mjs';
import {corpusIdentity,validateOfficialManifest,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {summarize,compareRank,material} from '../assets/lmm/chess/selection-ranking.mjs';
import {leafUtility,minimax,paretoFront,pairwiseCoefficients} from '../assets/lmm/chess/selection-h2.mjs';
const root='assets/lmm/chess/corpus/',work='work/selection-h2/';
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest),groups=groupsFor();
const methods=[{id:'raw-linear',name:'Lineal directo'},...METHODS],methodIds=methods.map(m=>m.id);
const config={researchMode:'selection',depth:2,maxVariables:3,iterations:4,seed:28411,shortlist:6,screenPerOrder:3,featureCatalog:'ecom-24',objective:'pairwise-logistic/material-worst proxy training; full minimax validation and test; Pareto validation'};
const finite=x=>Number.isFinite(x)&&Math.abs(x)<1e100;
const mode=process.argv[2];
await mkdir(work,{recursive:true});
if(mode==='partition'){
 await write(work+'partitions.json',Object.fromEntries(Object.entries(splitGames(manifest.games)).map(([k,v])=>[k,v.map(x=>x.id)])));
}else if(mode==='merge'){
 const all=await Promise.all(groups.map((g,i)=>read(work+'rank-'+i+'.json'))),first=all[0];
 for(let i=0;i<all.length;i++){const r=all[i];if(r.group!==groups[i].id||r.corpusIdentity!==identity||stableJson(r.partitionIds)!==stableJson(first.partitionIds)||stableJson(r.reference)!==stableJson(first.reference)||stableJson(r.methods)!==stableJson(methodIds)||stableJson(r.config)!==stableJson(config))throw Error('Inconsistent group '+i)}
 const rows=all.flatMap(r=>r.leaders).sort((a,b)=>compareRank(a.validation,b.validation)||a.mentalCost-b.mentalCost);
 const best=[];for(const kind of ['matrix','variables'])for(let k=1;k<=3;k++)best.push({kind,k,leaders:rows.filter(x=>x.kind===kind&&x.k===k).slice(0,5)});
 const pareto=paretoFront(rows).sort((a,b)=>compareRank(a.validation,b.validation)||a.mentalCost-b.mentalCost);
 const output={schema:'lmm-selection-h2',config,corpusIdentity:identity,reference:first.reference,counts:first.counts,baseline:first.baseline,prior:all.find(r=>r.group==='ecom')?.prior,methods:methodIds,groups:all.map(r=>({id:r.group,tested:r.tested,valid:r.valid,fullMinimax:r.fullMinimax,failedBases:r.failedBases})),tested:all.reduce((s,r)=>s+r.tested,0),valid:all.reduce((s,r)=>s+r.valid,0),fullMinimax:all.reduce((s,r)=>s+r.fullMinimax,0),best,pareto,leaders:rows,generatedAt:new Date().toISOString()};
 await write(root+'selection-h2-summary.json',output);
 const csv=x=>'"'+String(x??'').replaceAll('"','""')+'"',metrics=['top1','top3','top5','spearman','kendall','cpLoss','coverage','mateMiss','cpPositions'];
 const headers=['group','method','k','variables','formula','complexity','mentalCost','pareto','components',...metrics.map(x=>'validation_'+x),...metrics.map(x=>'test_'+x)];
 const ps=new Set(pareto);
 await writeFile(work+'ranking.csv','\uFEFF'+[headers,...rows.map(r=>[r.group,r.method,r.k,r.keys.join('+'),r.formula,r.complexity,r.mentalCost,ps.has(r),JSON.stringify(r.components),...metrics.map(k=>r.validation[k]),...metrics.map(k=>r.test[k])])].map(r=>r.map(csv).join(';')).join('\n'));
 console.log('COMPLETE',JSON.stringify({tested:output.tested,valid:output.valid,fullMinimax:output.fullMinimax,pareto:pareto.length,best:best.map(x=>({kind:x.kind,k:x.k,leader:x.leaders[0]}))}));
}else{
 const i=Number(process.argv[3]),g=groups[i];if(!g)throw Error('Unknown group');
 const d=await read(work+'h2.json');if(d.schema!=='lmm-h2-dataset'||stableJson(d.reference.sha256)!==stableJson(manifest.engine.sha256)||d.reference.nodesPerMove!==20000)throw Error('Wrong dataset');
 const parts=d.parts,official=splitGames(manifest.games),partitionIds=Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,v.map(x=>x.id)]));
 for(const [k,v] of Object.entries(partitionIds)){const ids=new Set(official[k].map(x=>x.id));if(new Set(v).size!==v.length||v.some(id=>!ids.has(id)))throw Error('Split mismatch')}
 const baseline=Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,{random:summarize(v,p=>p.candidates.map(()=>0)),materialH1:summarize(v,p=>p.candidates.map(c=>leafUtility(c.child,p.side,material(c.child.fen)))),...(k==='train'?{}:{materialH2:summarize(v,p=>p.candidates.map(c=>minimax(c.replies,p.side,l=>material(l.fen))))}),historical:summarize(v,p=>p.candidates.map(c=>c.uci===p.played?1:0))}]));
 const rows=[];let prior=null;
 for(const [name,positions] of Object.entries(parts)){
  const cache=new Map();let n=0;
  function extract(l){if(l.x)return;const key=l.fen.split(' ').slice(0,4).join(' ');let x=cache.get(key);if(!x){try{const f=featuresFor(l.fen,g);x=g.keys.map(k=>f[k])}catch{x=g.keys.map(()=>NaN)}cache.set(key,x)}l.x=x}
  for(const p of positions){
   for(const c of p.candidates){extract(c.proxy);for(const l of c.replies)extract(l);if(g.id==='ecom')extract(c.child)}
   if(name==='train'){const cp=p.candidates.filter(c=>c.mate==null);const mean=cp.length?cp.reduce((s,c)=>s+c.cp/100,0)/cp.length:0;for(const c of cp)rows.push({x:c.proxy.x,y:c.cp/100-mean})}
   if(++n%25===0)console.log('features',g.id,name,n,positions.length,cache.size);
  }
 }
 if(g.id==='ecom'){const a=g.keys.indexOf('x13'),b=g.keys.indexOf('x9'),f=l=>l.x[a]-.190/.435*l.x[b];prior=Object.fromEntries(['validation','test'].map(k=>[k,{h1:summarize(parts[k],p=>p.candidates.map(c=>leafUtility(c.child,p.side,f(c.child)))),h2:summarize(parts[k],p=>p.candidates.map(c=>minimax(c.replies,p.side,f)))}]))}
 const leaders=[];let tested=0,valid=0,failedBases=0,fullMinimax=0;
 const predicted=(l,ix,coeff)=>{let s=0;for(let j=0;j<ix.length;j++)s+=l.z[ix[j]]*coeff[j];return s};
 const proxyPredict=(p,ix,coeff)=>p.candidates.map(c=>leafUtility(c.proxy,p.side,predicted(c.proxy,ix,coeff)));
 const fullPredict=(p,ix,coeff)=>p.candidates.map(c=>minimax(c.replies,p.side,l=>predicted(l,ix,coeff)));
 for(const method of methods){
  const bases=[];for(let j=0;j<g.keys.length;j++){const b=method.id==='raw-linear'?{predict:x=>x,latex:'x',complexity:1,inputShift:0,outputShift:0}:await fitBasis(method,rows,j,{...config,researchMode:'module'});if(b)bases.push({index:j,basis:b});else failedBases++}
  if(!bases.length)continue;
  // First project only material-worst proxies; full leaf projection after screening.
  const project=l=>{l.z=bases.map(b=>{try{const v=b.basis.predict(l.x[b.index]);return finite(v)?v:NaN}catch{return NaN}})};
  for(const name of ['train','validation'])for(const p of parts[name])for(const c of p.candidates)project(c.proxy);
  const singles=[],orders=[];
  function candidate(ix){
   tested++;const keys=ix.map(k=>g.keys[bases[k].index]);if(redundant(keys))return null;
   const coeff=pairwiseCoefficients(parts.train,ix,seeded,config.seed);if(!coeff)return null;
   const val=summarize(parts.validation,p=>proxyPredict(p,ix,coeff),true);if(val.coverage<.9)return null;
   valid++;return {ix,coeff,keys,validation:val,complexity:ix.reduce((s,j)=>s+(bases[j].basis.complexity||1),0),mentalCost:keys.reduce((s,k)=>s+mentalCost(k),0)};
  }
  // Screen distinct leaders by Top 1, Top 3, Kendall, and loss, then exact minimax.
  function screen(rs){
   const rankings=[(a,b)=>compareRank(a.validation,b.validation), (a,b)=>b.validation.top3-a.validation.top3, (a,b)=>b.validation.kendall-a.validation.kendall, (a,b)=>(a.validation.cpLoss??Infinity)-(b.validation.cpLoss??Infinity)];
   const set=new Set();for(const rank of rankings)for(const e of rs.slice().sort(rank).slice(0,config.screenPerOrder))set.add(e);return [...set]
  }
  for(let j=0;j<bases.length;j++){const c=candidate([j]);if(c)singles.push(c)}
  orders.push(screen(singles));
  const short=singles.slice().sort((a,b)=>compareRank(a.validation,b.validation)).slice(0,config.shortlist).map(x=>x.ix[0]);
  for(let k=2;k<=Math.min(config.maxVariables,short.length);k++){const rs=[];for(const c of combinations(short.length,k)){const r=candidate(c.map(j=>short[j]));if(r)rs.push(r)}orders.push(screen(rs))}
  // Only project the coordinates used by shortlisted functions; all replies are evaluated.
  const candidates=orders.flat(),used=new Set(candidates.flatMap(c=>c.ix));
  const projectLeaf=l=>{const z=[];for(const j of used){const b=bases[j];try{const v=b.basis.predict(l.x[b.index]);z[j]=finite(v)?v:NaN}catch{z[j]=NaN}}l.z=z};
  for(const name of ['validation','test'])for(const p of parts[name])for(const c of p.candidates)for(const l of c.replies)projectLeaf(l);
  const survivors=[];
  for(const order of orders){
   const evaluated=[];for(const r of order){fullMinimax++;const validation=summarize(parts.validation,p=>fullPredict(p,r.ix,r.coeff));if(validation.coverage>=.9)evaluated.push({...r,proxyValidation:r.validation,validation})}
   if(evaluated.length){const best=evaluated.slice().sort((a,b)=>compareRank(a.validation,b.validation))[0];survivors.push(...new Set([best,...paretoFront(evaluated)]))}
  }
  for(const r of survivors){
   const components=r.ix.map((j,k)=>{const b=bases[j].basis;return {key:r.keys[k],name:featureName(r.keys[k]),coefficient:r.coeff[k],latex:b.latex,ztex:b.ztex,inputShift:b.inputShift,outputShift:b.outputShift,complexity:b.complexity}});
   leaders.push({group:g.id,kind:g.kind,k:r.keys.length,method:method.id,methodName:method.name,keys:r.keys,components,formula:'F = '+components.map((b,i)=>'('+b.coefficient+') g'+(i+1)+'('+b.key+')').join(' + '),complexity:r.complexity,mentalCost:r.mentalCost,proxyValidation:r.proxyValidation,validation:r.validation,test:summarize(parts.test,p=>fullPredict(p,r.ix,r.coeff))});
  }
  console.log('METHOD',g.id,method.id,'screened',tested,'minimax',fullMinimax,'leaders',leaders.length);
 }
 await write(work+'rank-'+i+'.json',{config,group:g.id,corpusIdentity:identity,partitionIds,counts:d.counts,reference:d.reference,baseline,prior,methods:methodIds,tested,valid,fullMinimax,failedBases,leaders});
 console.log('DONE',g.id,tested,valid,fullMinimax,leaders.length);
}
