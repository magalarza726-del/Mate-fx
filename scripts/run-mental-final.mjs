import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {replay} from '../assets/lmm/chess/depth-search.mjs';
import {splitGames,seeded} from '../assets/lmm/chess/research-core.mjs';
import {reference} from '../assets/lmm/chess/selection-ranking.mjs';
import {searchMental} from '../assets/lmm/chess/mental-selective.mjs';
import {finalSearch,MODELS,LIMITS,PROFILES,COST} from '../assets/lmm/chess/mental-final.mjs';
const root='assets/lmm/chess/corpus/',work='work/mental-final/',fresh='work/mental-final-fresh/',SHARDS=24,FRESH_SHARDS=12;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
await mkdir(work,{recursive:true});
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest),mode=process.argv[2],arg=Number(process.argv[3]);
const config=(model,unit,budget,profile,options)=>({model,unit,budget,profile,id:[model,unit,budget,profile,...(options?[Object.keys(options).join('+')]:[])].join('-'),...(options?{options}:{})});
const base=MODELS.flatMap(m=>Object.entries(LIMITS).flatMap(([u,bs])=>bs.flatMap(b=>PROFILES.map(p=>config(m,u,b,p)))));
const ablations=MODELS.flatMap(m=>[50,200].flatMap(b=>[{cache:false},{alphaBeta:false},{incremental:false},{partial:false}].map(o=>config(m,'evaluations',b,'q3',o))));
const controls=[config('F11','evaluations',100,'legacy-quiet3'),config('F11','evaluations',200,'legacy-quiet3'),config('F2','evaluations',200,'legacy-quiet5'),config('F12','evaluations',200,'legacy-quiet5')];
const all=[...base,...ablations,...controls],map=new Map(all.map(c=>[c.id,c]));
function verifyLabel(d,nodes){if(d.nodes!==nodes||stableJson(d.sha256)!==stableJson(manifest.engine.sha256))throw Error('Label identity mismatch')}
async function oldRoots(){
 const d=await read(work+'h2.json'),e=await read(work+'external/dataset.json'),split=splitGames(manifest.games);
 if(d.schema!=='lmm-h2-dataset'||d.reference.nodesPerMove!==20000||stableJson(d.reference.sha256)!==stableJson(manifest.engine.sha256))throw Error('Internal reference mismatch');verifyLabel(e,20000);
 for(const k of ['validation','test']){const ids=new Set(split[k].map(g=>g.id));if(d.parts[k].length!==d.counts[k].positions||new Set(d.parts[k].map(p=>p.id)).size!==d.parts[k].length||d.parts[k].some(p=>!ids.has(p.id)))throw Error('Partition mismatch')}
 return [...['validation','test'].flatMap(k=>d.parts[k].map(p=>({...p,partition:k}))),...e.positions.map(p=>({...p,partition:'external'}))];
}
async function freshRoots(){
 const d=await read(fresh+'dataset.json'),m=await read(fresh+'manifest.json'),old=await read(work+'external/manifest.json');
 verifyLabel(d,100000);
 const ids=new Set([...manifest.games,...old.games].map(g=>g.id)),names=new Set([...manifest.games,...old.games].flatMap(g=>[g.white.toLowerCase(),g.black.toLowerCase()]));
 if(!m.excludesPreviousExternal||!m.playerDisjoint||m.games.length!==d.positions.length||m.games.length<80||m.games.some(g=>ids.has(g.id)||names.has(g.white.toLowerCase())||names.has(g.black.toLowerCase()))||new Set(d.positions.map(p=>p.id)).size!==m.games.length||d.positions.some(p=>!m.games.some(g=>g.id===p.id)))throw Error('Fresh corpus mismatch');
 return d.positions.map(p=>({...p,partition:'fresh'}));
}
function metric(p,r){
 const y=new Map(p.candidates.map(c=>[c.uci,reference(c,p.side)])),best=Math.max(...y.values()),v=y.get(r.uci);
 if(v===undefined||r.ranking.some(x=>!y.has(x.uci)))throw Error('Illegal prediction');
 const cp=p.candidates.find(c=>c.uci===r.uci).mate==null&&p.candidates.some(c=>y.get(c.uci)===best&&c.mate==null)?100*(best-v):null;
 return {top1:Number(v===best),top3:Number(r.ranking.slice(0,3).some(x=>y.get(x.uci)===best)),retained:Number(r.shortlist.some(x=>y.get(x)===best)),loss:cp,mateMiss:best>1e5?Number(v<1e5):null,mateError:Number(best>1e5&&v<1e5),evaluations:r.evaluations,inspections:r.inspections,nodes:r.nodes,effort:r.effort,depth:r.depth,quiet:Number(r.quietCompleted),screenCoverage:r.screened/r.legal,unscored:Number(r.unscored),hits:r.hits||0,cutoffs:r.cutoffs||0,pruned:r.pruned||0,partialRounds:r.partialRounds||0,changedSquares:r.incremental?.changedSquares||0,rayUpdates:r.incremental?.rayUpdates||0,deficitUpdates:r.incremental?.deficitUpdates||0,mobilityPieces:r.incremental?.mobilityPieces||0};
}
function aggregate(rows){
 if(!rows.length)throw Error('Empty group');
 const out={n:rows.length};for(const k of Object.keys(rows[0])){const a=rows.map(r=>r[k]).filter(x=>x!==null);out[k]=a.length?a.reduce((s,x)=>s+x,0)/a.length:null;if(k==='loss')out.cpN=a.length;if(k==='mateMiss')out.mateN=a.length}return out;
}
// Mate miss penalty uses frequency in full validation, not one rare mate dominating.
const objective=r=>r.top1+.2*r.top3-.0005*(r.loss??400)-.1*r.mateError;
function bootstrap(rows,a,b){
 const rng=seeded(901),top=rows.map(r=>r.results[a].top1-r.results[b].top1),loss=rows.filter(r=>r.results[a].loss!=null&&r.results[b].loss!=null).map(r=>r.results[a].loss-r.results[b].loss);
 const interval=x=>{if(!x.length)return null;const reps=[];for(let j=0;j<2000;j++){let s=0;for(let i=0;i<x.length;i++)s+=x[Math.floor(rng()*x.length)];reps.push(s/x.length)}reps.sort((a,b)=>a-b);return {difference:x.reduce((s,v)=>s+v,0)/x.length,n:x.length,ci95:[reps[50],reps[1949]]}};
 return {top1:interval(top),loss:interval(loss)};
}
async function evaluate(roots,configs,shards,prefix){
 if(!Number.isInteger(arg)||arg<0||arg>=shards)throw Error('Shard');
 const rows=[];for(let i=arg;i<roots.length;i+=shards){
  const p=roots[i],dir=p.partition==='fresh'?fresh:p.partition==='external'?work+'external/':root,g=await read(dir+'games/'+p.id+'.json'),r=replay(g.pgn,p.ply);
  if(r.board.fen()!==p.fen||r.board.turn()!==(p.side===1?'w':'b'))throw Error('Replay mismatch');
  const result={};for(const c of configs){
   const s=c.profile.startsWith('legacy-')?searchMental(r.board,r.counts,c.model,c.budget,c.profile.slice(7),711+i):finalSearch(r.board,r.counts,c,711+i);
   if((c.unit==='evaluations'?s.evaluations:s.effort)>c.budget)throw Error('Budget violation');
   result[c.id]=metric(p,s);
  }
  rows.push({id:p.id,partition:p.partition,results:result});console.log('ROOT',prefix,arg,p.id,p.partition);
 }
 await write(work+prefix+'-'+arg+'.json',{identity,shard:arg,rows});
}
async function mergeRows(roots,configs,n,prefix){
 const chunks=await Promise.all(Array.from({length:n},(_,i)=>read(work+prefix+'-'+i+'.json'))),rows=chunks.flatMap((x,i)=>{if(x.identity!==identity||x.shard!==i)throw Error('Shard identity');return x.rows});
 const expect=new Set(roots.map(p=>p.partition+':'+p.id));
 if(rows.length!==roots.length||new Set(rows.map(p=>p.partition+':'+p.id)).size!==expect.size||rows.some(p=>!expect.has(p.partition+':'+p.id)||Object.keys(p.results).length!==configs.length||configs.some(c=>!p.results[c.id])))throw Error('Coverage mismatch');return rows;
}
if(mode==='run')await evaluate(await oldRoots(),all,SHARDS,'old');
else if(mode==='merge'){
 const rows=await mergeRows(await oldRoots(),all,SHARDS,'old'),parts=['validation','test','external'];
 const results=all.map(c=>({...c,...Object.fromEntries(parts.map(k=>[k,aggregate(rows.filter(p=>p.partition===k).map(p=>p.results[c.id]))]))}));
 const winners=[];for(const model of MODELS)for(const [unit,bs] of Object.entries(LIMITS))for(const budget of bs){
  // F11 quiet priority: non-quiet profiles are ablation/control, not eligible.
  const a=results.filter(r=>r.model===model&&r.unit===unit&&r.budget===budget&&!r.options&&!r.profile.startsWith('legacy-')&&(model!=='F11'||r.profile.startsWith('q')));
  a.sort((a,b)=>objective(b.validation)-objective(a.validation)||a.validation.effort-b.validation.effort||a.id.localeCompare(b.id));winners.push(a[0].id);
 }
 const panel=results.filter(r=>winners.includes(r.id)&&(r.unit==='evaluations'?[50,200].includes(r.budget):[400,1600].includes(r.budget))).map(r=>r.id).concat(controls.map(c=>c.id));
 if(panel.length!==28)throw Error('Tournament panel');
 const eligible=results.filter(r=>!r.options&&!r.profile.startsWith('legacy-'));
 const pareto=eligible.filter(a=>!eligible.some(b=>b.validation.top1>=a.validation.top1&&b.validation.loss<=a.validation.loss&&b.validation.effort<=a.validation.effort&&(b.validation.top1>a.validation.top1||b.validation.loss<a.validation.loss||b.validation.effort<a.validation.effort))).map(x=>x.id);
 const ablation=ablations.map(c=>({id:c.id,base:config(c.model,c.unit,c.budget,c.profile).id,comparison:Object.fromEntries(parts.map(k=>[k,bootstrap(rows.filter(p=>p.partition===k),c.id,config(c.model,c.unit,c.budget,c.profile).id)]))}));
 const summary={schema:'lmm-mental-final',corpusIdentity:identity,config:{models:MODELS,limits:LIMITS,profiles:PROFILES,cost:COST,configurations:all.length,referenceNodes:20000,counts:Object.fromEntries(parts.map(k=>[k,rows.filter(p=>p.partition===k).length]))},winners,panel,pareto,results,ablation};
 await write(root+'mental-final-summary.json',summary);await write(work+'old-position-metrics.json',rows);
 console.log('FROZEN PANEL',JSON.stringify(panel));
}else if(mode==='fresh'||mode==='fresh-merge'){
 const s=await read(root+'mental-final-summary.json');if(s.schema!=='lmm-mental-final'||s.corpusIdentity!==identity)throw Error('Frozen summary mismatch');
 const configs=[...new Set([...s.winners,...controls.map(c=>c.id)])].map(id=>map.get(id));if(configs.some(x=>!x))throw Error('Unknown frozen model');
 const roots=await freshRoots();
 if(mode==='fresh')await evaluate(roots,configs,FRESH_SHARDS,'fresh');
 else{
  const rows=await mergeRows(roots,configs,FRESH_SHARDS,'fresh'),results=configs.map(c=>({...c,metrics:aggregate(rows.map(p=>p.results[c.id]))}));
  const baseline=s.winners.map(id=>map.get(id)).filter(c=>c.model==='F11');
  const paired=results.filter(r=>!r.profile.startsWith('legacy-')).map(r=>{const b=baseline.find(c=>c.unit===r.unit&&c.budget===r.budget);return {id:r.id,baseline:b.id,...bootstrap(rows,r.id,b.id)}});
  await write(root+'mental-final-fresh-summary.json',{schema:'lmm-mental-final-fresh',corpusIdentity:identity,referenceNodes:100000,n:roots.length,results,paired,manifest:await read(fresh+'manifest.json')});
  await write(work+'fresh-position-metrics.json',rows);
 }
}else throw Error('Mode');
