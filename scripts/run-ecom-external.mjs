import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {replay} from '../assets/lmm/chess/depth-search.mjs';
import {search,lastScores} from '../assets/lmm/chess/ecom-v2-study.mjs';
import {summarize} from '../assets/lmm/chess/selection-ranking.mjs';
const work='work/ecom-external/',root='assets/lmm/chess/corpus/',SHARDS=8,BUDGET=100000;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
const old=validateOfficialManifest(await read(root+'manifest.json')),m=await read(work+'manifest.json'),data=await read(work+'dataset.json'),study=await read(work+'ecom-v2-summary.json');
const identity=corpusIdentity(old),names=new Set(old.games.flatMap(g=>[g.white.toLowerCase(),g.black.toLowerCase()])),ids=new Set(old.games.map(g=>g.id));
if(study.schema!=='lmm-ecom-v2'||study.corpusIdentity!==identity||data.nodes!==20000||stableJson(data.sha256)!==stableJson(old.engine.sha256)||!m.playerDisjoint||m.games.length<24||m.games.length!==data.positions.length||m.games.some(g=>ids.has(g.id)||names.has(g.white.toLowerCase())||names.has(g.black.toLowerCase())))throw Error('External provenance mismatch');
const gIds=new Set(m.games.map(g=>g.id));if(new Set(data.positions.map(p=>p.id)).size!==gIds.size||data.positions.some(p=>!gIds.has(p.id)))throw Error('External ID mismatch');
const h=Number(process.argv[3]),mode=process.argv[2],shard=Number(process.argv[4]);
function models(depth){
 const all=study.levels[depth].all;
 const chosen=[all.find(r=>r.model.profile==='v1'),...['mental','advanced','computational'].map(p=>all.find(r=>r.model.profile===p)),all.find(r=>r.model.id==='ecom-h2-2')].filter(Boolean);
 return [...new Map(chosen.map(r=>[r.model.id,r.model])).values()];
}
if(mode==='run'){
 if(![1,2,3,4].includes(h)||!Number.isInteger(shard)||shard<0||shard>=SHARDS)throw Error('Bad shard');
 const panel=models(h),rows=[];
 for(let i=shard;i<data.positions.length;i+=SHARDS){const p=data.positions[i],g=await read(work+'games/'+p.id+'.json'),r=replay(g.pgn,p.ply);if(r.board.fen()!==p.fen||p.side!==(r.board.turn()==='w'?1:-1))throw Error('Replay');const rootP={...p,replay:r},results={};for(const m of panel)results[m.id]=search(rootP,m,h,BUDGET,m.q||0);rows.push({...p,results});console.log('EXTERNAL',h,shard,p.id)}
 await write(work+'external-'+h+'-'+shard+'.json',{identity,h,shard,panel,rows});
}else if(mode==='merge'){
 const levels={};for(let depth=1;depth<=4;depth++){
 const panel=models(depth),chunks=await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'external-'+depth+'-'+i+'.json')));
 const rows=chunks.flatMap((x,i)=>{if(x.identity!==identity||x.h!==depth||x.shard!==i||stableJson(x.panel)!==stableJson(panel))throw Error('External shard');return x.rows});
 if(rows.length!==data.positions.length||new Set(rows.map(p=>p.id)).size!==rows.length||rows.some(p=>!gIds.has(p.id)))throw Error('Incomplete external');
 levels[depth]={n:rows.length,models:panel.map(m=>{const exact=rows.filter(p=>p.results[m.id].achieved===depth),predict=p=>lastScores(p,p.results[m.id]);return {model:m,operational:summarize(rows,predict),exact:exact.length?summarize(exact,predict):null,exactCount:exact.length,exactRate:exact.length/rows.length}}),baseline:{random:summarize(rows,p=>p.candidates.map(()=>0)),historical:summarize(rows,p=>p.candidates.map(c=>c.uci===p.played?1:0))}};
 }
 await write(root+'ecom-v2-external.json',{schema:'lmm-ecom-v2-external',corpusIdentity:identity,source:m.source,manifest:m,reference:{engine:data.engine,nodes:data.nodes,sha256:data.sha256},levels,generatedAt:new Date().toISOString()});console.log('EXTERNAL COMPLETE',JSON.stringify(Object.fromEntries(Object.entries(levels).map(([h,l])=>[h,l.models.map(m=>({id:m.model.id,top1:m.operational.top1,exact:m.exactRate}))]))));
}else throw Error('Mode');
