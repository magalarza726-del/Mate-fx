import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {splitGames} from '../assets/lmm/chess/research-core.mjs';
import {PANEL,replay,depthRanking} from '../assets/lmm/chess/depth-search.mjs';
import {summarize,positionMetrics} from '../assets/lmm/chess/selection-ranking.mjs';
const root='assets/lmm/chess/corpus/',work='work/depth-study/',SHARDS=16,BUDGET=100000;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest);
await mkdir(work,{recursive:true});
const mode=process.argv[2],depth=Number(process.argv[3]),shard=Number(process.argv[4]);
const metricKeys=['top1','top3','top5','spearman','kendall','cpLoss','coverage','mateMiss'];
const ref={engine:manifest.engine.name,nodesPerMove:20000,sourceRun:46573103555,h2Run:46575546372,sha256:manifest.engine.sha256};
function validateData(d){
 if(d.schema!=='lmm-h2-dataset'||d.reference.nodesPerMove!==20000||stableJson(d.reference.sha256)!==stableJson(ref.sha256))throw Error('Reference mismatch');
 const split=splitGames(manifest.games);
 for(const name of ['validation','test']){const ids=new Set(split[name].map(x=>x.id));if(d.parts[name].length!==d.counts[name].positions||new Set(d.parts[name].map(p=>p.id)).size!==d.parts[name].length||d.parts[name].some(p=>!ids.has(p.id)))throw Error('Partition mismatch')}
}
function aggregate(entries,h){
 const out={};
 for(const name of ['validation','test']){
  const rows=entries.filter(p=>p.partition===name),models=[];
  for(const m of PANEL){
   const records=rows.map(p=>({p,r:p.models[m.id]}));
   const exact=records.filter(x=>x.r.completed.some(d=>d.depth===h));
   const best=records.filter(x=>x.r.completed.length);
   const exactMetrics=exact.length?summarize(exact.map(x=>x.p),p=>p.models[m.id].completed.find(d=>d.depth===h).scores):null;
   const fallbackMetrics=summarize(rows,p=>{const a=p.models[m.id].completed.filter(d=>d.depth<=h).at(-1);return a?.scores||p.candidates.map(()=>NaN)});
   const counts=Object.fromEntries(Array.from({length:h+1},(_,i)=>[i,records.filter(x=>Math.min(h,x.r.achieved)===i).length]));
   const efforts=records.flatMap(x=>x.r.attempts.filter(d=>d.depth<=h));
   const exactIds=exact.map(x=>x.p.id);
   models.push({...m,requestedDepth:h,positions:rows.length,exactCount:exact.length,exactRate:exact.length/rows.length,exactMetrics,fallbackMetrics,achievedCounts:counts,exactIds,totalNodes:efforts.reduce((s,x)=>s+x.nodes,0),totalMs:efforts.reduce((s,x)=>s+x.ms,0),cutoffs:efforts.reduce((s,x)=>s+x.cutoffs,0)});
  }
  out[name]={positions:rows.length,legalMoves:rows.reduce((s,p)=>s+p.candidates.length,0),baseline:{random:summarize(rows,p=>p.candidates.map(()=>0)),historical:summarize(rows,p=>p.candidates.map(c=>c.uci===p.played?1:0))},models};
 }
 return out;
}
if(mode==='run'){
 if(![3,4,5].includes(depth)||!Number.isInteger(shard)||shard<0||shard>=SHARDS)throw Error('Invalid shard or depth');
 const d=await read(work+'h2.json');validateData(d);
 const rows=['validation','test'].flatMap(partition=>d.parts[partition].map(p=>({id:p.id,partition,ply:p.ply,fen:p.fen,played:p.played,side:p.side,candidates:p.candidates.map(({uci,cp,mate})=>({uci,cp,mate}))})));
 const output=[];
 for(let i=shard;i<rows.length;i+=SHARDS){
  const p=rows[i],g=await read(root+'games/'+p.id+'.json'),{board,counts}=replay(g.pgn,p.ply);
  if(board.fen()!==p.fen||p.side!==(board.turn()==='w'?1:-1))throw Error('FEN replay mismatch '+p.id);
  const models={};for(const m of PANEL)models[m.id]=depthRanking(board,counts,p.candidates.map(c=>c.uci),m,depth,BUDGET);
  output.push({...p,models});console.log('POSITION',depth,shard,p.id,p.partition,JSON.stringify(Object.fromEntries(PANEL.map(m=>[m.id,models[m.id].achieved]))));
 }
 await write(work+'depth-'+depth+'-'+shard+'.json',{schema:'lmm-depth-shard',corpusIdentity:identity,depth,shard,budget:BUDGET,reference:ref,panel:PANEL,rows:output});
}else if(mode==='merge'){
 if(![3,4,5].includes(depth))throw Error('Unknown depth');
 const d=await read(work+'h2.json');validateData(d);
 const all=await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'depth-'+depth+'-'+i+'.json')));
 const rows=all.flatMap((r,i)=>{if(r.depth!==depth||r.shard!==i||r.budget!==BUDGET||r.corpusIdentity!==identity||stableJson(r.panel)!==stableJson(PANEL)||stableJson(r.reference)!==stableJson(ref))throw Error('Shard mismatch');return r.rows});
 const expected=new Map(['validation','test'].flatMap(partition=>d.parts[partition].map(p=>[p.id,{...p,partition}])));
 if(rows.length!==expected.size||new Set(rows.map(p=>p.id)).size!==expected.size)throw Error('Missing/duplicate positions');
 for(const p of rows){const e=expected.get(p.id);if(!e||p.partition!==e.partition||p.fen!==e.fen||stableJson(p.candidates)!==stableJson(e.candidates.map(({uci,cp,mate})=>({uci,cp,mate}))))throw Error('Position mismatch');for(const m of PANEL){const r=p.models[m.id];if(!r||r.completed.some((v,i)=>v.depth!==i+1||!v.complete||v.scores.length!==p.candidates.length||v.scores.some(x=>!Number.isFinite(x)))||r.achieved!==r.completed.length||r.achieved>depth)throw Error('Invalid search record')}}
 const levels=Object.fromEntries(Array.from({length:depth},(_,i)=>[i+1,aggregate(rows,i+1)]));
 const result={schema:'lmm-depth-study',config:{depth,nodeBudgetPerIteration:BUDGET,shards:SHARDS,panel:PANEL,search:'full-root alpha-beta; deterministic iterative depths; fallback last fully completed ranking',training:'fixed previously selected models; no refitting'},reference:{...ref,skipped:d.reference.skipped},corpusIdentity:identity,levels,generatedAt:new Date().toISOString()};
 await write(work+'depth-'+depth+'-summary.json',result);
 await write(work+'depth-'+depth+'-positions.json',{schema:'lmm-depth-positions',depth,corpusIdentity:identity,rows});
 console.log('COMPLETE',depth,JSON.stringify(levels[depth].test.models.map(m=>({id:m.id,exactRate:m.exactRate,top1:m.fallbackMetrics.top1,exactTop1:m.exactMetrics?.top1}))));
}else if(mode==='compare'){
 const summaries=await Promise.all([3,4,5].map(h=>read(work+'depth-'+h+'-summary.json')));
 const details=await Promise.all([3,4,5].map(h=>read(work+'depth-'+h+'-positions.json')));
 if(summaries.some((s,i)=>s.config.depth!==i+3||s.corpusIdentity!==identity||stableJson(s.config.panel)!==stableJson(PANEL))||details.some((x,i)=>x.depth!==i+3||x.corpusIdentity!==identity))throw Error('Comparison mismatch');
 const maps=details.map(x=>new Map(x.rows.map(p=>[p.id,p])));
 const base=details[2].rows;
 for(const p of base)for(const map of maps){const q=map.get(p.id);if(!q||q.partition!==p.partition||q.fen!==p.fen||stableJson(q.candidates)!==stableJson(p.candidates))throw Error('Incompatible roots');for(const m of PANEL){const a=p.models[m.id].completed,b=q.models[m.id].completed;for(let j=0;j<Math.min(a.length,b.length);j++)if(stableJson(a[j].scores)!==stableJson(b[j].scores))throw Error('Nonreproducible exact ranking')}}
 // Same positions for all five levels; use H5 run (identical deterministic earlier iterations).
 const levels=summaries[2].levels,paired={};
 for(const name of ['validation','test']){
  const rows=base.filter(p=>p.partition===name);
  paired[name]=PANEL.map(m=>{
   const exact=rows.filter(p=>p.models[m.id].achieved===5);
   const levels=Object.fromEntries([1,2,3,4,5].map(h=>[h,exact.length?summarize(exact,p=>p.models[m.id].completed[h-1].scores):null]));
   return {id:m.id,name:m.name,n:exact.length,total:rows.length,levels};
  });
 }
 const comparison={schema:'lmm-depth-comparison',corpusIdentity:identity,reference:summaries[2].reference,config:summaries[2].config,levels,paired,generatedAt:new Date().toISOString()};
 for(let i=0;i<3;i++)await write(root+'selection-h'+(i+3)+'-summary.json',summaries[i]);
 await write(root+'selection-depth-comparison.json',comparison);
 const esc=x=>'"'+String(x??'').replaceAll('"','""')+'"';
 const header=['partition','depth','model','positions','exactCount','exactRate','nodes','ms',...metricKeys.map(k=>'fallback_'+k),...metricKeys.map(k=>'exact_'+k)];
 const table=[header];for(let h=1;h<=5;h++)for(const name of ['validation','test'])for(const m of levels[h][name].models)table.push([name,h,m.id,m.positions,m.exactCount,m.exactRate,m.totalNodes,m.totalMs,...metricKeys.map(k=>m.fallbackMetrics[k]),...metricKeys.map(k=>m.exactMetrics?.[k])]);
 await writeFile(work+'comparison.csv','\uFEFF'+table.map(r=>r.map(esc).join(';')).join('\n'));
 console.log('COMPARISON COMPLETE',JSON.stringify(Object.fromEntries([1,2,3,4,5].map(h=>[h,levels[h].test.models.map(m=>({id:m.id,top1:m.fallbackMetrics.top1,exactRate:m.exactRate}))]))));
}else throw Error('Unknown mode');
