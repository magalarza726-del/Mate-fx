import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {replay} from '../assets/lmm/chess/depth-search.mjs';
import {splitGames} from '../assets/lmm/chess/research-core.mjs';
import {reference} from '../assets/lmm/chess/selection-ranking.mjs';
import {searchMental,MODELS,BUDGETS,PROFILES,COST} from '../assets/lmm/chess/mental-selective.mjs';
const root='assets/lmm/chess/corpus/',work='work/mental-selective/',SHARDS=20;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
await mkdir(work,{recursive:true});
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest),d=await read(work+'h2.json'),e=await read(work+'external/dataset.json'),parts=splitGames(manifest.games);
if(d.schema!=='lmm-h2-dataset'||d.reference.nodesPerMove!==20000||e.nodes!==20000||stableJson(d.reference.sha256)!==stableJson(manifest.engine.sha256)||stableJson(e.sha256)!==stableJson(manifest.engine.sha256))throw Error('Reference mismatch');
for(const k of ['validation','test']){const ids=new Set(parts[k].map(g=>g.id));if(d.parts[k].length!==d.counts[k].positions||new Set(d.parts[k].map(p=>p.id)).size!==d.parts[k].length||d.parts[k].some(p=>!ids.has(p.id)))throw Error('Partition mismatch')}
const roots=[...['validation','test'].flatMap(k=>d.parts[k].map(p=>({...p,partition:k}))),...e.positions.map(p=>({...p,partition:'external'}))];
const configs=MODELS.flatMap(model=>BUDGETS.flatMap(budget=>PROFILES.map(profile=>({model,budget,profile,id:[model,budget,profile].join('-')}))));
const mode=process.argv[2],arg=Number(process.argv[3]);
function metric(p,r){
 const y=new Map(p.candidates.map(c=>[c.uci,reference(c,p.side)])),best=Math.max(...y.values()),v=y.get(r.uci);
 if(v===undefined||r.evaluations>r.budget||r.ranking.some(x=>!y.has(x.uci)))throw Error('Invalid search result');
 const cp=p.candidates.find(c=>c.uci===r.uci).mate==null&&p.candidates.filter(c=>y.get(c.uci)===best).some(c=>c.mate==null)?100*(best-v):null;
 return {top1:Number(v===best),top3:Number(r.ranking.slice(0,3).some(x=>y.get(x.uci)===best)),retained:Number(r.shortlist.some(x=>y.get(x)===best)),loss:cp,mateMiss:best>1e5?Number(v<1e5):null,evaluations:r.evaluations,nodes:r.nodes,inspections:r.inspections,effort:r.effort,depth:r.depth,quiet:Number(r.quietCompleted),screenCoverage:r.screened/r.legal,shortlist:r.shortlist.length};
}
function aggregate(rows){
 const fields=Object.keys(rows[0]),out={n:rows.length};
 for(const k of fields){const a=rows.map(r=>r[k]).filter(x=>x!==null);out[k]=a.length?a.reduce((s,x)=>s+x,0)/a.length:null;if(k==='loss')out.cpN=a.length}
 return out;
}
if(mode==='run'){
 if(!Number.isInteger(arg)||arg<0||arg>=SHARDS)throw Error('Shard');
 const rows=[];
 for(let i=arg;i<roots.length;i+=SHARDS){const p=roots[i],g=await read((p.partition==='external'?work+'external/':root)+'games/'+p.id+'.json'),r=replay(g.pgn,p.ply);
  if(r.board.fen()!==p.fen)throw Error('Replay mismatch');
  const result={};for(const c of configs){const s=searchMental(r.board,r.counts,c.model,c.budget,c.profile,711+i);result[c.id]=metric(p,s)}
  rows.push({id:p.id,partition:p.partition,results:result});console.log('ROOT',arg,p.id,p.partition);
 }
 await write(work+'shard-'+arg+'.json',{identity,shard:arg,rows});
}else if(mode==='merge'){
 const chunks=await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'shard-'+i+'.json')));
 const rows=chunks.flatMap((x,i)=>{if(x.identity!==identity||x.shard!==i)throw Error('Shard identity');return x.rows});
 const expected=new Set(roots.map(p=>p.partition+':'+p.id));if(rows.length!==roots.length||new Set(rows.map(p=>p.partition+':'+p.id)).size!==expected.size||rows.some(p=>!expected.has(p.partition+':'+p.id)||Object.keys(p.results).length!==configs.length))throw Error('Missing roots/configurations');
 const results=configs.map(c=>({...c,cost:COST[c.model],...Object.fromEntries(['validation','test','external'].map(k=>[k,aggregate(rows.filter(p=>p.partition===k).map(p=>p.results[c.id]))]))}));
 const objective=r=>r.top1+.2*r.top3-.0005*(r.loss??400)-.1*(r.mateMiss??0);
 const winners=MODELS.flatMap(m=>BUDGETS.map(b=>results.filter(r=>r.model===m&&r.budget===b).sort((a,b)=>objective(b.validation)-objective(a.validation)||a.validation.effort-b.validation.effort)[0].id));
 const pareto=results.filter(a=>!results.some(b=>b.validation.top1>=a.validation.top1&&b.validation.loss<=a.validation.loss&&b.validation.effort<=a.validation.effort&&(b.validation.top1>a.validation.top1||b.validation.loss<a.validation.loss||b.validation.effort<a.validation.effort))).map(x=>x.id);
 const summary={schema:'lmm-mental-selective',corpusIdentity:identity,config:{models:MODELS,budgets:BUDGETS,profiles:PROFILES,cost:COST,counts:Object.fromEntries(['validation','test','external'].map(k=>[k,rows.filter(p=>p.partition===k).length]))},results,winners,pareto};
 await write(root+'mental-selective-summary.json',summary);await write(work+'position-metrics.json',rows);
}else throw Error('Mode');
