import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {replay} from '../assets/lmm/chess/depth-search.mjs';
import {frozen,runSearch,scoresAt,pairedInterval,objective} from '../assets/lmm/chess/ecom-lab.mjs';
import {summarize} from '../assets/lmm/chess/selection-ranking.mjs';
const work='work/ecom-lab-external/',root='assets/lmm/chess/corpus/',SHARDS=16,BUDGET=100000;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
const original=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(original),m=await read(work+'manifest.json'),data=await read(work+'dataset.json');
const originalNames=new Set(original.games.flatMap(g=>[g.white.toLowerCase(),g.black.toLowerCase()])),originalIds=new Set(original.games.map(g=>g.id));
if(!m.playerDisjoint||m.games.length<24||m.games.length!==data.positions.length||data.nodes!==20000||stableJson(data.sha256)!==stableJson(original.engine.sha256)||m.games.some(g=>originalIds.has(g.id)||originalNames.has(g.white.toLowerCase())||originalNames.has(g.black.toLowerCase())))throw Error('Invalid external data');
const ids=new Set(m.games.map(g=>g.id));if(new Set(data.positions.map(p=>p.id)).size!==ids.size||data.positions.some(p=>!ids.has(p.id)))throw Error('External ID mismatch');
const tunes=await Promise.all(['tune-4-mental.json','tune-3-advanced.json','tune-4-advanced.json'].map(n=>read(work+n)));if(tunes.some(t=>t.corpusIdentity!==identity))throw Error('Tune identity');
const base=frozen(tunes),mode=process.argv[2],arg=Number(process.argv[3]),kind=process.argv[4]||'frozen';
let models=base;
if(kind==='final'){
 const lab=await read(work+'ecom-lab-summary.json');if(lab.schema!=='lmm-ecom-lab'||lab.corpusIdentity!==identity)throw Error('Lab mismatch');
 const shallow=lab.calibration.map(c=>c.finalists.slice().sort((a,b)=>objective(b.validation)-objective(a.validation))[0].model);
 const deep=Object.values(lab.deep).map(l=>Object.values(l.selected).slice().sort((a,b)=>objective(b.validation)-objective(a.validation))[0].model);
 models=[...new Map([...base,...shallow,...deep].map(x=>[x.id,x])).values()];
}
if(mode==='run'){
 if(!Number.isInteger(arg)||arg<0||arg>=SHARDS)throw Error('Bad shard');
 const rows=[];for(let i=arg;i<data.positions.length;i+=SHARDS){const p=data.positions[i],g=await read(work+'games/'+p.id+'.json'),r=replay(g.pgn,p.ply);if(r.board.fen()!==p.fen||p.side!==(r.board.turn()==='w'?1:-1))throw Error('Replay');const results={};for(const model of models)results[model.id]=runSearch({...p,replay:r},model,4,BUDGET);rows.push({...p,results});console.log('EXTERNAL',kind,arg,p.id)}
 await write(work+'external-lab-'+arg+'.json',{identity,kind,shard:arg,models,rows});
}else if(mode==='merge'){
 const rows=(await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'external-lab-'+i+'.json')))).flatMap((r,i)=>{if(r.identity!==identity||r.kind!==kind||r.shard!==i||stableJson(r.models)!==stableJson(models))throw Error('Bad shard');return r.rows});
 const expect=new Map(data.positions.map(p=>[p.id,p]));if(rows.length!==data.positions.length||new Set(rows.map(p=>p.id)).size!==rows.length||rows.some(p=>!expect.has(p.id)||p.fen!==expect.get(p.id).fen||stableJson(p.candidates)!==stableJson(expect.get(p.id).candidates)))throw Error('Incomplete external');
 const levels={};for(let h=1;h<=4;h++){
 const common=rows.filter(p=>models.every(m=>p.results[m.id].achieved>=h)),predict=(p,m)=>scoresAt(p,p.results[m.id],h);
 levels[h]={commonExactN:common.length,models:models.map(m=>{const exact=rows.filter(p=>p.results[m.id].achieved>=h);return {model:m,operational:summarize(rows,p=>predict(p,m)),exact:exact.length?summarize(exact,p=>predict(p,m)):null,exactCount:exact.length,commonExact:common.length?summarize(common,p=>predict(p,m)):null,comparison:pairedInterval(rows,p=>predict(p,m),p=>predict(p,base[0]))}})};
 }
 const summary={schema:'lmm-ecom-lab-external',corpusIdentity:identity,kind,positions:rows.length,legalMoves:rows.reduce((s,p)=>s+p.candidates.length,0),reference:{engine:data.engine,nodes:data.nodes,sha256:data.sha256},budget:BUDGET,levels,baseline:{random:summarize(rows,p=>p.candidates.map(()=>0)),historical:summarize(rows,p=>p.candidates.map(c=>c.uci===p.played?1:0))}};
 await write(root+'ecom-lab-external-'+kind+'.json',summary);console.log('EXTERNAL COMPLETE',kind,JSON.stringify(Object.fromEntries(Object.entries(levels).map(([h,l])=>[h,l.models.map(m=>({id:m.model.id,top1:m.operational.top1,loss:m.operational.cpLoss}))]))));
}else throw Error('Mode');
