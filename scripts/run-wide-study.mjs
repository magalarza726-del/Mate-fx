import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {splitGames} from '../assets/lmm/chess/research-core.mjs';
import {PANEL,replay,depthRanking} from '../assets/lmm/chess/depth-search.mjs';
import {WIDE_CONFIG,WIDE_KEYS,trainBeam} from '../assets/lmm/chess/wide-search.mjs';
import {summarize,positionMetrics} from '../assets/lmm/chess/selection-ranking.mjs';
import {paretoFront} from '../assets/lmm/chess/selection-h2.mjs';
const root='assets/lmm/chess/corpus/',work='work/wide-study/',cfg=WIDE_CONFIG;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest);
const mode=process.argv[2],arg=process.argv[3];
await mkdir(work,{recursive:true});
const data=await read(work+'h2.json'),official=splitGames(manifest.games);
if(data.schema!=='lmm-h2-dataset'||data.reference.nodesPerMove!==20000||stableJson(data.reference.sha256)!==stableJson(manifest.engine.sha256))throw Error('Reference mismatch');
const ids=new Set();
for(const part of ['train','validation','test']){
 const valid=new Set(official[part].map(g=>g.id)),rows=data.parts[part];
 if(rows.length!==data.counts[part].positions||rows.some(p=>!valid.has(p.id)||ids.has(p.id)||(ids.add(p.id),false)))throw Error('Partition mismatch '+part);
}
const ref={...data.reference,h2Run:46575546372};
const roots=['validation','test'].flatMap(partition=>data.parts[partition].map(p=>({id:p.id,partition,ply:p.ply,fen:p.fen,played:p.played,side:p.side,candidates:p.candidates.map(({uci,cp,mate})=>({uci,cp,mate}))})));
function validatePanel(f){
 if(f.corpusIdentity!==identity||stableJson(f.config)!==stableJson(cfg)||f.panel.length!==PANEL.length+14||stableJson(f.panel.slice(0,PANEL.length))!==stableJson(PANEL))throw Error('Bad panel');
 for(const proxy of cfg.proxies)for(let k=1;k<=cfg.maxVariables;k++){
  const m=f.panel.find(x=>x.id==='wide-'+proxy+'-'+k);
  if(!m||m.kind!=='ecom'||m.keys.length!==k||new Set(m.keys).size!==k||m.keys.some(x=>!WIDE_KEYS.includes(x))||m.coeff.length!==k||m.coeff.some(x=>!Number.isFinite(x)||x===0))throw Error('Invalid fitted model');
 }
}
if(mode==='train'){
 if(!cfg.proxies.includes(arg))throw Error('Proxy');
 const r=trainBeam(data.parts.train,arg,cfg,x=>console.log('TRAIN',JSON.stringify(x)));
 await write(work+'train-'+arg+'.json',{...r,corpusIdentity:identity,config:cfg});
}else if(mode==='panel'){
 const training=await Promise.all(cfg.proxies.map(p=>read(work+'train-'+p+'.json')));
 const trainIds=new Set(data.parts.train.map(p=>p.id));
 for(const [i,r] of training.entries()){const all=[...r.fitIds,...r.screenIds];if(r.proxy!==cfg.proxies[i]||r.corpusIdentity!==identity||stableJson(r.config)!==stableJson(cfg)||all.length!==trainIds.size||new Set(all).size!==trainIds.size||all.some(id=>!trainIds.has(id)))throw Error('Training partition mismatch')}
 const f={schema:'lmm-wide-panel',corpusIdentity:identity,config:cfg,features:WIDE_KEYS,training,panel:[...PANEL,...training.flatMap(t=>t.leaders)]};
 validatePanel(f);await write(work+'panel.json',f);
 console.log('PANEL',JSON.stringify({tested:training.reduce((s,t)=>s+t.tested,0),valid:training.reduce((s,t)=>s+t.valid,0),models:f.panel.map(m=>({id:m.id,formula:m.formula}))}));
}else if(mode==='run'){
 const shard=Number(arg);if(!Number.isInteger(shard)||shard<0||shard>=cfg.shards)throw Error('Shard');
 const f=await read(work+'panel.json');validatePanel(f);
 const rows=[];
 for(let i=shard;i<roots.length;i+=cfg.shards){
  const p=roots[i],g=await read(root+'games/'+p.id+'.json'),{board,counts}=replay(g.pgn,p.ply);
  if(board.fen()!==p.fen||p.side!==(board.turn()==='w'?1:-1))throw Error('Replay mismatch');
  const models={};
  for(const m of f.panel)models[m.id]=depthRanking(board,counts,p.candidates.map(c=>c.uci),m,cfg.depth,cfg.nodeBudgetPerIteration);
  rows.push({...p,models});
  console.log('POSITION',shard,p.id,p.partition,JSON.stringify(Object.fromEntries(f.panel.map(m=>[m.id,models[m.id].achieved]))));
 }
 await write(work+'wide-'+shard+'.json',{schema:'lmm-wide-shard',corpusIdentity:identity,config:cfg,shard,panel:f.panel,rows});
}else if(mode==='merge'){
 const f=await read(work+'panel.json');validatePanel(f);
 const shards=await Promise.all(Array.from({length:cfg.shards},(_,i)=>read(work+'wide-'+i+'.json')));
 const rows=shards.flatMap((r,i)=>{if(r.shard!==i||r.corpusIdentity!==identity||stableJson(r.config)!==stableJson(cfg)||stableJson(r.panel)!==stableJson(f.panel))throw Error('Incompatible shard');return r.rows});
 const expected=new Map(roots.map(p=>[p.id,p]));
 if(rows.length!==roots.length||new Set(rows.map(p=>p.id)).size!==roots.length)throw Error('Incomplete roots');
 for(const p of rows){
  const e=expected.get(p.id);if(!e||['fen','partition','side','ply','played'].some(k=>p[k]!==e[k])||stableJson(p.candidates)!==stableJson(e.candidates))throw Error('Root mismatch');
  for(const m of f.panel){const r=p.models[m.id];if(!r||r.achieved!==r.completed.length||r.achieved>cfg.depth||r.completed.some((v,i)=>v.depth!==i+1||!v.complete||v.scores.length!==p.candidates.length||v.scores.some(x=>!Number.isFinite(x))))throw Error('Search record')}
 }
 const score=(p,m,h)=>p.models[m.id].completed.filter(x=>x.depth<=h).at(-1)?.scores||p.candidates.map(()=>NaN);
 const cmp=(a,b)=>b.validation.fallbackMetrics.top1-a.validation.fallbackMetrics.top1||b.validation.fallbackMetrics.top3-a.validation.fallbackMetrics.top3||b.validation.fallbackMetrics.kendall-a.validation.fallbackMetrics.kendall||(a.validation.fallbackMetrics.cpLoss??Infinity)-(b.validation.fallbackMetrics.cpLoss??Infinity)||a.model.complexity-b.model.complexity||a.model.id.localeCompare(b.model.id);
 function metrics(part,m,h){
  const exact=part.filter(p=>p.models[m.id].achieved>=h);
  const efforts=part.flatMap(p=>p.models[m.id].attempts.filter(a=>a.depth<=h));
  return {positions:part.length,exactCount:exact.length,exactRate:exact.length/part.length,fallbackMetrics:summarize(part,p=>score(p,m,h)),exactMetrics:exact.length?summarize(exact,p=>score(p,m,h)):null,totalNodes:efforts.reduce((s,x)=>s+x.nodes,0),totalMs:efforts.reduce((s,x)=>s+x.ms,0),achievedCounts:Object.fromEntries(Array.from({length:h+1},(_,i)=>[i,part.filter(p=>Math.min(h,p.models[m.id].achieved)===i).length]))};
 }
 const val=rows.filter(p=>p.partition==='validation'),test=rows.filter(p=>p.partition==='test');
 const levels={};
 for(let h=1;h<=cfg.depth;h++){
  const all=f.panel.map(m=>({model:m,validation:metrics(val,m,h),test:metrics(test,m,h)})).sort(cmp);
  const bestBySize=Array.from({length:cfg.maxVariables},(_,i)=>({k:i+1,winner:all.find(r=>r.model.k===i+1)||null}));
  // Selection strictly by validation; Pareto uses validation operational metrics only.
  const pf=paretoFront(all.map(r=>({...r,validation:r.validation.fallbackMetrics,complexity:r.model.complexity,mentalCost:r.model.complexity}))).map(r=>r.model.id);
  const previous=all.filter(r=>PANEL.some(m=>m.id===r.model.id))[0],wide=all.find(r=>r.model.k);
  // Pairwise comparison of exact rankings, restricted to common completed roots.
  const common=test.filter(p=>p.models[previous.model.id].achieved>=h&&p.models[wide.model.id].achieved>=h);
  const paired={n:common.length,previous:common.length?summarize(common,p=>score(p,previous.model,h)):null,wide:common.length?summarize(common,p=>score(p,wide.model,h)):null};
  // Paired descriptive uncertainty for operational Top1 difference; position-level resampling.
  const diff=test.map(p=>positionMetrics(p,score(p,wide.model,h),false).top1-positionMetrics(p,score(p,previous.model,h),false).top1);
  let seed=28411+h;const rng=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
  const boot=Array.from({length:2000},()=>diff.reduce(s=>s+diff[Math.floor(rng()*diff.length)],0)/diff.length).sort((a,b)=>a-b);
  levels[h]={all,bestBySize,previousWinner:previous.model.id,wideWinner:wide.model.id,pareto:pf,paired,top1Difference:{estimate:diff.reduce((s,x)=>s+x,0)/diff.length,interval95:[boot[50],boot[1949]],method:'paired position bootstrap; exploratory reused test'}};
 }
 const baseline=Object.fromEntries([['validation',val],['test',test]].map(([name,part])=>[name,{random:summarize(part,p=>p.candidates.map(()=>0)),historical:summarize(part,p=>p.candidates.map(c=>c.uci===p.played?1:0))}]));
 const result={schema:'lmm-wide-study',corpusIdentity:identity,config:cfg,reference:ref,counts:data.counts,features:f.features,training:f.training,panel:f.panel,baseline,levels,generatedAt:new Date().toISOString()};
 await write(root+'selection-wide-h1-h4.json',result);
 await write(work+'wide-positions.json',{schema:'lmm-wide-positions',corpusIdentity:identity,config:cfg,rows});
 const csv=x=>'"'+String(x??'').replaceAll('"','""')+'"',ks=['top1','top3','top5','spearman','kendall','cpLoss','cpPositions','mateMiss','coverage'];
 const table=[['depth','model','variables','formula','partition','exactCount','exactRate','nodes','ms',...ks.map(k=>'operational_'+k),...ks.map(k=>'exact_'+k)]];
 for(const [h,l] of Object.entries(levels))for(const r of l.all)for(const part of ['validation','test']){const x=r[part];table.push([h,r.model.id,r.model.keys?.length||1,r.model.formula,part,x.exactCount,x.exactRate,x.totalNodes,x.totalMs,...ks.map(k=>x.fallbackMetrics[k]),...ks.map(k=>x.exactMetrics?.[k])])}
 await writeFile(work+'wide-ranking.csv','\uFEFF'+table.map(r=>r.map(csv).join(';')).join('\n'));
 console.log('COMPLETE',JSON.stringify(Object.fromEntries(Object.entries(levels).map(([h,l])=>[h,{winner:l.wideWinner,previous:l.previousWinner,difference:l.top1Difference,bySize:l.bestBySize.map(x=>({k:x.k,id:x.winner.model.id,val:x.winner.validation.fallbackMetrics.top1,test:x.winner.test.fallbackMetrics.top1,exact:x.winner.test.exactRate}))}]))));
}else throw Error('Mode');
