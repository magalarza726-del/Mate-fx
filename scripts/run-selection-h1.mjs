import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {groupsFor,featuresFor,featureName,combinations,redundant} from '../assets/lmm/chess/mental-sweep.mjs';
import {splitGames,seeded} from '../assets/lmm/chess/research-core.mjs';
import {METHODS,fitBasis} from '../assets/lmm/chess/lmm-approximation.mjs';
import {corpusIdentity,validateOfficialManifest} from '../assets/lmm/chess/corpus-integrity.mjs';
import {reference,summarize,compareRank,utility,material} from '../assets/lmm/chess/selection-ranking.mjs';
const root='assets/lmm/chess/corpus/',work='work/selection-h1/';
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest),groups=groupsFor();
await mkdir(work,{recursive:true});
const config={researchMode:'selection',depth:1,maxVariables:3,iterations:4,seed:28411,shortlist:6,objective:'pairwise-logistic-train/top1-validation'};
const finite=x=>Number.isFinite(x)&&Math.abs(x)<1e100;
const mode=process.argv[2];
if(mode==='merge'){
 const all=await Promise.all(groups.map((g,i)=>read(work+'rank-'+i+'.json'))),first=all[0];
 for(let i=0;i<all.length;i++){const r=all[i];if(r.group!==groups[i].id||r.corpusIdentity!==identity||JSON.stringify(r.partitionIds)!==JSON.stringify(first.partitionIds)||JSON.stringify(r.reference)!==JSON.stringify(first.reference)||JSON.stringify(r.methods)!==JSON.stringify(first.methods))throw Error('Inconsistent group '+i)}
 const rows=all.flatMap(r=>r.leaders).sort((a,b)=>compareRank(a.validation,b.validation)||a.complexity-b.complexity);
 const best=[];for(const kind of ['matrix','variables'])for(let k=1;k<=3;k++)best.push({kind,k,leaders:rows.filter(x=>x.kind===kind&&x.k===k).slice(0,5)});
 const output={schema:'lmm-selection-h1',config,corpusIdentity:identity,reference:first.reference,counts:first.counts,baseline:first.baseline,methods:first.methods,groups:all.map(r=>({id:r.group,tested:r.tested,valid:r.valid,failedBases:r.failedBases})),tested:all.reduce((s,r)=>s+r.tested,0),valid:all.reduce((s,r)=>s+r.valid,0),best,leaders:rows,generatedAt:new Date().toISOString()};
 await write(root+'selection-h1-summary.json',output);
 const csv=x=>'"'+String(x??'').replaceAll('"','""')+'"';
 const metrics=['top1','top3','top5','spearman','kendall','cpLoss','coverage','mateMiss'];
 const headers=['group','method','k','variables','formula','components',...metrics.map(x=>'validation_'+x),...metrics.map(x=>'test_'+x)];
 await writeFile(work+'ranking.csv','\uFEFF'+[headers,...rows.map(r=>[r.group,r.method,r.k,r.keys.join('+'),r.formula,JSON.stringify(r.components),...metrics.map(k=>r.validation[k]),...metrics.map(k=>r.test[k])])].map(r=>r.map(csv).join(';')).join('\n'));
 console.log('COMPLETE',JSON.stringify({tested:output.tested,valid:output.valid,best:best.map(x=>({kind:x.kind,k:x.k,leader:x.leaders[0]}))}));
}else{
 const i=Number(process.argv[3]),g=groups[i];if(!g)throw Error('Unknown group');
 const data=await read(work+'dataset.json');if(JSON.stringify(data.sha256)!==JSON.stringify(manifest.engine.sha256)&&Object.keys(manifest.engine.sha256).some(k=>data.sha256[k]!==manifest.engine.sha256[k]))throw Error('Wrong engine');
 const split=splitGames(manifest.games),byId=new Map(data.positions.map(p=>[p.id,p])),parts=Object.fromEntries(Object.entries(split).map(([k,v])=>[k,v.map(x=>byId.get(x.id)).filter(Boolean)]));
 const partitionIds=Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,v.map(x=>x.id)]));
 const counts=Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,{positions:v.length,moves:v.reduce((s,p)=>s+p.candidates.length,0)}]));
 const baseline=Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,{random:summarize(v,p=>p.candidates.map(()=>0)),material:summarize(v,p=>p.candidates.map(c=>utility(c,p.side,material(c.fen)))),historical:summarize(v,p=>p.candidates.map(c=>c.uci===p.played?1:0))}]));
 // Fit univariate basis shapes on training child positions only. Center numeric labels within each parent.
 const rows=[];for(const [name,positions] of Object.entries(parts)){for(const p of positions){for(const c of p.candidates){try{const f=featuresFor(c.fen,g);c.x=g.keys.map(k=>f[k])}catch{c.x=g.keys.map(()=>NaN)}}if(name==='train'){const cp=p.candidates.filter(c=>c.mate==null);const mean=cp.length?cp.reduce((s,c)=>s+c.cp/100,0)/cp.length:0;for(const c of cp)rows.push({x:c.x,y:c.cp/100-mean})}}console.log('features',g.id,name,positions.length)}
 const leaders=[];let tested=0,valid=0,failedBases=0;
 // Fit pairwise logistic loss on training only, using deterministic sampled ordered pairs.
 function fitPairwise(train,bases,ix){
   const rng=seeded(config.seed),pairs=[];
   for(const p of train){const cs=p.candidates,sorted=cs.map((c,j)=>({j,y:reference(c,p.side)})).sort((a,b)=>b.y-a.y||a.j-b.j);for(let j=0;j<Math.min(8,cs.length*2);j++){const a=j<4?sorted[0].j:Math.floor(rng()*cs.length),b=Math.floor(rng()*cs.length);if(a===b)continue;const y=Math.sign(reference(cs[a],p.side)-reference(cs[b],p.side));if(!y)continue;const x=ix.map(k=>p.side*(cs[a].z[k]-cs[b].z[k])*y);if(x.every(finite))pairs.push(x)}}
   if(pairs.length<50)return null;
   const scale=ix.map((_,j)=>Math.sqrt(pairs.reduce((s,r)=>s+r[j]*r[j],0)/pairs.length)||1);
   const w=ix.map(()=>0);
   for(let epoch=0;epoch<24;epoch++){const grad=w.map(()=>0);for(const p of pairs){let dot=0;for(let j=0;j<w.length;j++)dot+=w[j]*p[j]/scale[j];const f=1/(1+Math.exp(Math.max(-40,Math.min(40,dot))));for(let j=0;j<w.length;j++)grad[j]+=f*p[j]/scale[j]}for(let j=0;j<w.length;j++)w[j]+=.5*(grad[j]/pairs.length-.01*w[j])}
   const coeff=w.map((v,j)=>Number((v/scale[j]).toPrecision(3)));return coeff.every(finite)&&coeff.some(v=>v!==0)?coeff:null;
 }
 for(const method of [{id:'raw-linear',name:'Lineal directo'},...METHODS]){
  const bases=[];for(let j=0;j<g.keys.length;j++){let b=method.id==='raw-linear'?{predict:x=>x,latex:'x',complexity:1,inputShift:0,outputShift:0}:await fitBasis(method,rows,j,{...config,researchMode:'module'});if(b)bases.push({index:j,basis:b});else failedBases++}
  if(!bases.length)continue;
  for(const positions of [parts.train,parts.validation,parts.test])for(const p of positions)for(const c of p.candidates)c.z=bases.map(b=>{try{const v=b.basis.predict(c.x[b.index]);return finite(v)?v:NaN}catch{return NaN}});
  const predict=(p,ix,coeff)=>p.candidates.map(c=>utility(c,p.side,ix.reduce((s,k,j)=>s+c.z[k]*coeff[j],0)));
  const orders=[];const singles=[];
  function candidate(ix){tested++;const keys=ix.map(k=>g.keys[bases[k].index]);if(redundant(keys))return null;const coeff=fitPairwise(parts.train,bases,ix);if(!coeff)return null;const val=summarize(parts.validation,p=>predict(p,ix,coeff),false);if(val.coverage<.9)return null;valid++;return {ix,coeff,keys,val}}
  for(let j=0;j<bases.length;j++){const c=candidate([j]);if(c)singles.push(c)}
  singles.sort((a,b)=>compareRank(a.val,b.val));if(singles.length)orders.push(singles[0]);
  const short=singles.slice(0,config.shortlist).map(x=>x.ix[0]);
  for(let k=2;k<=Math.min(config.maxVariables,short.length);k++){let best=null;for(const c of combinations(short.length,k)){const r=candidate(c.map(j=>short[j]));if(r&&(!best||compareRank(r.val,best.val)<0))best=r}if(best)orders.push(best)}
  // Test evaluated only for preselected validation leaders; never used to select weights or methods.
  for(const r of orders){const components=r.ix.map((j,k)=>{const b=bases[j].basis;return {key:r.keys[k],name:featureName(r.keys[k]),coefficient:r.coeff[k],latex:b.latex,ztex:b.ztex,inputShift:b.inputShift,outputShift:b.outputShift,complexity:b.complexity}});
   leaders.push({group:g.id,kind:g.kind,k:r.keys.length,method:method.id,methodName:method.name,keys:r.keys,components,formula:'F = '+components.map((b,i)=>'('+b.coefficient+') g'+(i+1)+'('+b.key+')').join(' + '),complexity:components.reduce((s,b)=>s+(b.complexity||1),0),validation:summarize(parts.validation,p=>predict(p,r.ix,r.coeff)),test:summarize(parts.test,p=>predict(p,r.ix,r.coeff))})}
  console.log('METHOD',g.id,method.id,'tested',tested,'best',orders.map(r=>r.val.top1));
 }
 await write(work+'rank-'+i+'.json',{group:g.id,corpusIdentity:identity,partitionIds,counts,reference:{engine:data.engine,nodesPerMove:data.nodes,sha256:data.sha256,seed:data.seed,skipped:data.skipped.length},baseline,methods:['raw-linear',...METHODS.map(m=>m.id)],tested,valid,failedBases,leaders});
 console.log('DONE',g.id,tested,valid);
}
