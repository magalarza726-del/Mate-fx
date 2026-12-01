import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {Chess,splitGames} from '../assets/lmm/chess/research-core.mjs';
import {replay} from '../assets/lmm/chess/depth-search.mjs';
import {V2_CATALOG,vectorV2} from '../assets/lmm/chess/ecom-v2.mjs';
import {BASES,PROFILES,deterministicSample,tune,ablations,search,lastScores,objective} from '../assets/lmm/chess/ecom-v2-study.mjs';
import {summarize,positionMetrics} from '../assets/lmm/chess/selection-ranking.mjs';
import {paretoFront} from '../assets/lmm/chess/selection-h2.mjs';
const root='assets/lmm/chess/corpus/',work='work/ecom-v2/',SHARDS=16,BUDGET=100000,TRAIN_N=12;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
await mkdir(work,{recursive:true});
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest);
const d=await read(work+'h2.json'),split=splitGames(manifest.games);
if(d.schema!=='lmm-h2-dataset'||d.reference.nodesPerMove!==20000||stableJson(d.reference.sha256)!==stableJson(manifest.engine.sha256))throw Error('Wrong reference');
for(const k of ['train','validation','test']){const ids=new Set(split[k].map(g=>g.id));if(d.parts[k].length!==d.counts[k].positions||new Set(d.parts[k].map(p=>p.id)).size!==d.parts[k].length||d.parts[k].some(p=>!ids.has(p.id)))throw Error('Invalid partition')}
const mode=process.argv[2],h=Number(process.argv[3]),arg=process.argv[4];
const shallow=(p,partition)=>({id:p.id,partition,fen:p.fen,side:p.side,ply:p.ply,played:p.played,candidates:p.candidates.map(({uci,cp,mate})=>({uci,cp,mate}))});
async function load(p){const g=await read(root+'games/'+p.id+'.json');const r=replay(g.pgn,p.ply);if(r.board.fen()!==p.fen||p.side!==(r.board.turn()==='w'?1:-1))throw Error('Replay mismatch');return {...p,replay:r}}
const training=deterministicSample(d.parts.train,TRAIN_N).map(p=>shallow(p,'train'));
const roots=['validation','test'].flatMap(k=>d.parts[k].map(p=>shallow(p,k)));
const phase=p=>{const t=vectorV2(new Chess(p.fen),['x20']).x20;return t>=.8?'early':t>=.35?'middle':'end'};
function metrics(rows,m,h){
 const a=rows.filter(p=>p.results[m.id]),exact=a.filter(p=>p.results[m.id].achieved===h),predict=p=>lastScores(p,p.results[m.id]);
 return {n:a.length,exactCount:exact.length,exactRate:a.length?exact.length/a.length:0,operational:a.length?summarize(a,predict):null,exact:exact.length?summarize(exact,predict):null,nodes:a.reduce((s,p)=>s+p.results[m.id].attempts.reduce((a,x)=>a+x.nodes,0),0),ms:a.reduce((s,p)=>s+p.results[m.id].attempts.reduce((a,x)=>a+x.ms,0),0)};
}
async function panel(depth){
 const ts=await Promise.all(PROFILES.map(p=>read(work+'tune-'+depth+'-'+p+'.json')));
 for(let i=0;i<ts.length;i++){const r=ts[i];if(r.corpusIdentity!==identity||r.h!==depth||r.profile!==PROFILES[i]||stableJson(r.trainingIds)!==stableJson(training.map(p=>p.id)))throw Error('Wrong training')}
 const tuned=ts.map(t=>t.result.model);
 return {tuned,models:[...BASES,...tuned,...tuned.map(m=>({...m,id:m.id+'-quiet',name:m.name+' + quietud',q:2})),...ablations(tuned[2])],tuning:ts};
}
if(mode==='tune'){
 if(![1,2,3,4].includes(h)||!PROFILES.includes(arg))throw Error('Invalid tune');
 const rows=await Promise.all(training.map(load)),result=tune(rows,arg,h,BUDGET,p=>console.log('TRIAL',JSON.stringify(p)));
 await write(work+'tune-'+h+'-'+arg+'.json',{corpusIdentity:identity,h,profile:arg,trainingIds:training.map(p=>p.id),result});
}else if(mode==='audit'){
 const rows=deterministicSample(d.parts.train,300).map(p=>p.fen),keys=V2_CATALOG.map(x=>x.id),features=rows.map(f=>vectorV2(new Chess(f),keys));
 const cols=Object.fromEntries(keys.map(k=>[k,features.map(x=>x[k])]));
 const stats=keys.map(k=>{const x=cols[k],mean=x.reduce((s,v)=>s+v,0)/x.length;return {key:k,mean,sd:Math.sqrt(x.reduce((s,v)=>s+(v-mean)**2,0)/x.length),min:Math.min(...x),max:Math.max(...x),zeroRate:x.filter(v=>v===0).length/x.length}});
 const correlations=[];
 for(let i=0;i<keys.length;i++)for(let j=i+1;j<keys.length;j++){const a=stats[i],b=stats[j],r=a.sd&&b.sd?cols[a.key].reduce((s,x,k)=>s+(x-a.mean)*(cols[b.key][k]-b.mean),0)/rows.length/a.sd/b.sd:null;if(r!==null&&Math.abs(r)>=.8)correlations.push({a:a.key,b:b.key,r})}
 correlations.sort((a,b)=>Math.abs(b.r)-Math.abs(a.r));
 await write(work+'audit.json',{corpusIdentity:identity,n:rows.length,catalog:V2_CATALOG,stats,correlations});
}else if(mode==='run'){
 const shard=Number(arg);if(![1,2,3,4].includes(h)||!Number.isInteger(shard)||shard<0||shard>=SHARDS)throw Error('Invalid shard');
 const f=await panel(h),out=[];
 // Ablations are evaluated only on a deterministic subset of validation.
 const abIds=new Set(deterministicSample(roots.filter(p=>p.partition==='validation'),32).map(p=>p.id));
 for(let i=shard;i<roots.length;i+=SHARDS){
  const p=await load(roots[i]),results={};for(const m of f.models){if(m.profile==='ablation'&&!abIds.has(p.id))continue;results[m.id]=search(p,m,h,BUDGET,m.q||0)}
  const {replay:_,...r}=p;out.push({...r,phase:phase(r),results});console.log('POSITION',h,shard,p.id);
 }
 await write(work+'v2-'+h+'-'+shard+'.json',{corpusIdentity:identity,h,shard,models:f.models,rows:out});
}else if(mode==='merge'){
 const audit=await read(work+'audit.json'),levels={},csv=[['depth','model','profile','partition','n','exactCount','top1','top3','top5','kendall','spearman','cpLoss','cpPositions','nodes','ms','formula']];
 for(let depth=1;depth<=4;depth++){
  const f=await panel(depth),shards=await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'v2-'+depth+'-'+i+'.json')));
  const rows=shards.flatMap((r,i)=>{if(r.corpusIdentity!==identity||r.h!==depth||r.shard!==i||stableJson(r.models)!==stableJson(f.models))throw Error('Shard mismatch');return r.rows});
  const expected=new Map(roots.map(p=>[p.id,p]));if(rows.length!==roots.length||new Set(rows.map(p=>p.id)).size!==roots.length)throw Error('Incomplete roots');
  for(const p of rows){const e=expected.get(p.id);if(!e||stableJson(p.candidates)!==stableJson(e.candidates)||p.fen!==e.fen||p.partition!==e.partition)throw Error('Root mismatch')}
  const val=rows.filter(p=>p.partition==='validation'),test=rows.filter(p=>p.partition==='test');
  const all=f.models.filter(m=>m.profile!=='ablation').map(m=>({model:m,validation:metrics(val,m,depth),test:metrics(test,m,depth),byPhase:Object.fromEntries(['early','middle','end'].map(k=>[k,metrics(test.filter(p=>p.phase===k),m,depth)]))}));
  all.sort((a,b)=>objective(b.validation)-objective(a.validation)||a.model.mentalCost-b.model.mentalCost);
  const front=paretoFront(all.map(r=>({...r,validation:r.validation.operational,complexity:r.model.complexity,mentalCost:r.model.mentalCost}))).map(r=>r.model.id);
  const ab=f.models.filter(m=>m.profile==='ablation').map(m=>{const sub=val.filter(p=>p.results[m.id]);return {model:m,without:metrics(sub,m,depth),with:metrics(sub,f.tuned[2],depth)}});
  const baseline=Object.fromEntries([['validation',val],['test',test]].map(([k,v])=>[k,{random:summarize(v,p=>p.candidates.map(()=>0)),historical:summarize(v,p=>p.candidates.map(c=>c.uci===p.played?1:0))}]));
  levels[depth]={all,pareto:front,ablation:ab,baseline,tuning:f.tuning};
  for(const r of all)for(const k of ['validation','test']){const x=r[k],m=x.operational;csv.push([depth,r.model.id,r.model.profile,k,x.n,x.exactCount,m.top1,m.top3,m.top5,m.kendall,m.spearman,m.cpLoss,m.cpPositions,x.nodes,x.ms,r.model.formula])}
 }
 const result={schema:'lmm-ecom-v2',corpusIdentity:identity,config:{depths:[1,2,3,4],budget:BUDGET,trainPositions:TRAIN_N,shards:SHARDS,quiescence:2,objective:'top1+.2top3+.1kendall-.0005cpLoss-.1mateMiss-.05(1-exactRate)'},reference:d.reference,counts:d.counts,audit,levels,generatedAt:new Date().toISOString()};
 await write(root+'ecom-v2-summary.json',result);
 const esc=x=>'"'+String(x??'').replaceAll('"','""')+'"';await writeFile(work+'ecom-v2-ranking.csv','\uFEFF'+csv.map(r=>r.map(esc).join(';')).join('\n'));
 console.log('COMPLETE',JSON.stringify(Object.fromEntries(Object.entries(levels).map(([k,v])=>[k,v.all.slice(0,3).map(r=>({id:r.model.id,val:r.validation.operational.top1,test:r.test.operational.top1}))]))));
}else throw Error('Mode');
