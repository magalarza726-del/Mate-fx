import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {splitGames} from '../assets/lmm/chess/research-core.mjs';
import {PANEL,replay} from '../assets/lmm/chess/depth-search.mjs';
import {search} from '../assets/lmm/chess/ecom-v2-study.mjs';
import {summarize,positionMetrics} from '../assets/lmm/chess/selection-ranking.mjs';
const root='assets/lmm/chess/corpus/',work='work/ecom-winners-100/',SHARDS=20,BUDGET=100000,seed='ecom100-28411:';
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
await mkdir(work,{recursive:true});
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest),data=await read(work+'h2.json'),splits=splitGames(manifest.games);
if(data.schema!=='lmm-h2-dataset'||data.reference.nodesPerMove!==20000||stableJson(data.reference.sha256)!==stableJson(manifest.engine.sha256))throw Error('Reference mismatch');
const testIds=new Set(splits.test.map(g=>g.id));
if(data.parts.test.length!==147||new Set(data.parts.test.map(p=>p.id)).size!==147||data.parts.test.some(p=>!testIds.has(p.id)))throw Error('Test partition mismatch');
const key=p=>createHash('sha256').update(seed+p.id).digest('hex');
const rows=data.parts.test.slice().sort((a,b)=>key(a).localeCompare(key(b))).slice(0,100).map(p=>({id:p.id,group:p.group,fen:p.fen,side:p.side,ply:p.ply,played:p.played,candidates:p.candidates.map(({uci,cp,mate})=>({uci,cp,mate}))}));
const sources=[['F2','tune-4-mental.json','mental-H4'],['F3','tune-3-advanced.json','advanced-H3'],['F4','tune-4-advanced.json','advanced-H4']];
const panel=[{...PANEL.find(m=>m.id==='ecom-h2-2'),id:'F1',name:'F1 original'}];
for(const [id,path,oldId] of sources){const t=await read(work+path);if(t.corpusIdentity!==identity||t.result.model.id!==oldId||t.trainingIds.some(id=>testIds.has(id)))throw Error('Wrong tune artifact');panel.push({...t.result.model,id,name:id+' '+oldId})}
const mode=process.argv[2],shard=Number(process.argv[3]);
if(mode==='run'){
 if(!Number.isInteger(shard)||shard<0||shard>=SHARDS)throw Error('Invalid shard');
 const results=[];
 for(let i=shard;i<rows.length;i+=SHARDS){
  const p=rows[i],g=await read(root+'games/'+p.id+'.json'),r=replay(g.pgn,p.ply);
  if(r.board.fen()!==p.fen||p.side!==(r.board.turn()==='w'?1:-1))throw Error('Replay mismatch');
  const models={};for(const m of panel)models[m.id]=search({...p,replay:r},m,4,BUDGET,0);
  results.push({...p,models});console.log('POSITION',shard,p.id,JSON.stringify(Object.fromEntries(panel.map(m=>[m.id,models[m.id].achieved]))));
 }
 await write(work+'winners-'+shard+'.json',{identity,shard,panel,rows:results});
}else if(mode==='merge'){
 const chunks=await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'winners-'+i+'.json')));
 const all=chunks.flatMap((c,i)=>{if(c.identity!==identity||c.shard!==i||stableJson(c.panel)!==stableJson(panel))throw Error('Shard mismatch');return c.rows});
 if(all.length!==100||new Set(all.map(p=>p.id)).size!==100)throw Error('Missing roots');
 const expected=new Map(rows.map(p=>[p.id,p]));for(const p of all){const e=expected.get(p.id);if(!e||p.fen!==e.fen||stableJson(p.candidates)!==stableJson(e.candidates))throw Error('Root mismatch')}
 const score=(p,m,h)=>p.models[m.id].completed.filter(x=>x.depth<=h).at(-1)?.scores||p.candidates.map(()=>NaN),levels={};
 for(let h=1;h<=4;h++){
  const common=all.filter(p=>panel.every(m=>p.models[m.id].achieved>=h));
  levels[h]={commonExactN:common.length,models:panel.map(m=>{const exact=all.filter(p=>p.models[m.id].achieved>=h);const efforts=all.flatMap(p=>p.models[m.id].attempts.filter(x=>x.depth<=h));return {id:m.id,operational:summarize(all,p=>score(p,m,h)),exact:exact.length?summarize(exact,p=>score(p,m,h)):null,exactCount:exact.length,commonExact:common.length?summarize(common,p=>score(p,m,h)):null,nodes:efforts.reduce((s,x)=>s+x.nodes,0),ms:efforts.reduce((s,x)=>s+x.ms,0)}})};
 }
 const baseline={random:summarize(all,p=>p.candidates.map(()=>0)),historical:summarize(all,p=>p.candidates.map(c=>c.uci===p.played?1:0))};
 const summary={schema:'lmm-ecom-winners-100',corpusIdentity:identity,reference:data.reference,seed,positions:100,legalMoves:rows.reduce((s,p)=>s+p.candidates.length,0),ids:rows.map(p=>p.id),panel,budget:BUDGET,levels,baseline};
 await write(work+'winners-summary.json',summary);await write(work+'winners-positions.json',{...summary,rows:all});console.log('RESULT',JSON.stringify(Object.fromEntries(Object.entries(levels).map(([h,l])=>[h,l.models.map(m=>({id:m.id,top1:m.operational.top1,top3:m.operational.top3,top5:m.operational.top5,cpLoss:m.operational.cpLoss,exact:m.exactCount}))]))));
}else throw Error('Mode');
