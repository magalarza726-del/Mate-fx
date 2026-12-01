import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {splitGames,seeded} from '../assets/lmm/chess/research-core.mjs';
import {replay} from '../assets/lmm/chess/depth-search.mjs';
import {deterministicSample} from '../assets/lmm/chess/ecom-v2-study.mjs';
import {encodedRoot,compiled,predictEncoded,runSearch,scoresAt,rankConsensus,pairedInterval} from '../assets/lmm/chess/ecom-lab.mjs';
import {BASE_PANEL,FAMILIES,mentalKeys,chooseModels,metrics,magnitude,scaleFor,encodedPred,lateConsensus,fixedAblations,MAX_TERMS,MAX_COST,directionObjective} from '../assets/lmm/chess/mental-hybrid.mjs';
import {MENTAL_MATRIX_CATALOG} from '../assets/lmm/chess/mental-matrix.mjs';
import {summarize,reference} from '../assets/lmm/chess/selection-ranking.mjs';
import {paretoFront} from '../assets/lmm/chess/selection-h2.mjs';
const root='assets/lmm/chess/corpus/',work='work/mental-hybrid/',SHARDS=20,BUDGET=100000;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
await mkdir(work,{recursive:true});
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest),data=await read(work+'h2.json'),split=splitGames(manifest.games),external=await read(work+'external/dataset.json'),em=await read(work+'external/manifest.json');
if(data.schema!=='lmm-h2-dataset'||data.reference.nodesPerMove!==20000||external.nodes!==20000||stableJson(data.reference.sha256)!==stableJson(manifest.engine.sha256)||stableJson(external.sha256)!==stableJson(manifest.engine.sha256))throw Error('Reference mismatch');
for(const k of ['train','validation','test']){const ids=new Set(split[k].map(g=>g.id));if(data.parts[k].length!==data.counts[k].positions||new Set(data.parts[k].map(p=>p.id)).size!==data.parts[k].length||data.parts[k].some(p=>!ids.has(p.id)))throw Error('Partition mismatch')}
const names=new Set(manifest.games.flatMap(g=>[g.white.toLowerCase(),g.black.toLowerCase()])),oldIds=new Set(manifest.games.map(g=>g.id)),extIds=new Set(em.games.map(g=>g.id));
if(!em.playerDisjoint||em.games.length!==80||external.positions.length!==80||extIds.size!==80||new Set(external.positions.map(p=>p.id)).size!==80||external.positions.some(p=>!extIds.has(p.id))||em.games.some(g=>oldIds.has(g.id)||names.has(g.white.toLowerCase())||names.has(g.black.toLowerCase())))throw Error('External mismatch');
const shallow=(p,partition)=>({id:p.id,partition,fen:p.fen,side:p.side,ply:p.ply,played:p.played,candidates:p.candidates.map(({uci,cp,mate})=>({uci,cp,mate}))});
const tr=deterministicSample(data.parts.train,200,77201).map(p=>shallow(p,'train')),va=data.parts.validation.map(p=>shallow(p,'validation')),te=data.parts.test.map(p=>shallow(p,'test')),ex=external.positions.map(p=>shallow(p,'external')),roots=[...tr,...va,...te,...ex];
async function load(p){const g=await read((p.partition==='external'?work+'external/':root)+'games/'+p.id+'.json'),r=replay(g.pgn,p.ply);if(r.board.fen()!==p.fen||p.side!==(r.board.turn()==='w'?1:-1))throw Error('Replay mismatch');return {...p,replay:r}}
function check(chunks,expected,tag){const rows=chunks.flatMap((r,i)=>{if(r.identity!==identity||r.tag!==tag||r.shard!==i)throw Error('Shard mismatch');return r.rows}),m=new Map(expected.map(p=>[p.id,p]));if(rows.length!==expected.length||new Set(rows.map(p=>p.id)).size!==expected.length||rows.some(p=>!m.has(p.id)||p.fen!==m.get(p.id).fen||p.partition!==m.get(p.id).partition||stableJson(p.candidates.map(({uci,cp,mate})=>({uci,cp,mate})))!==stableJson(m.get(p.id).candidates)))throw Error('Root mismatch');return rows}
const mode=process.argv[2],arg=Number(process.argv[3]);
const subsets={validation:deterministicSample(va,40,711),test:deterministicSample(te,50,711),external:ex},deepRoots=Object.values(subsets).flat();
async function deepPanel(){
 const a=await read(work+'fit-2.json');if(a.identity!==identity||a.h!==2)throw Error('Fit mismatch');
 const wanted=new Set(['F1','F2','F3','F4','F9-compatible',...Object.values(a.selections).map(x=>x.direction)]);
 return a.finalists.filter(r=>wanted.has(r.model.id)).map(r=>r.model);
}
if(mode==='encode'){
 if(!Number.isInteger(arg)||arg<0||arg>=SHARDS)throw Error('Bad shard');
 const rows=[];for(let i=arg;i<roots.length;i+=SHARDS){const p=await load(roots[i]);rows.push(encodedRoot(p,mentalKeys));console.log('ENCODE',arg,p.id,p.partition)}
 await write(work+'encoded-'+arg+'.json',{identity,tag:'encoded',shard:arg,keys:mentalKeys,rows});
}else if(mode==='fit'){
 if(![1,2].includes(arg))throw Error('Depth');
 const chunks=await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'encoded-'+i+'.json')));
 if(chunks.some(c=>stableJson(c.keys)!==stableJson(mentalKeys)))throw Error('Key mismatch');
 const all=check(chunks,roots,'encoded'),byId=new Map(all.map(p=>[p.id,p])),train=tr.map(p=>byId.get(p.id)),val=va.map(p=>byId.get(p.id)),test=te.map(p=>byId.get(p.id)),ext=ex.map(p=>byId.get(p.id));
 const result=chooseModels(train,val,mentalKeys,arg),pred=(p,m)=>encodedPred(p,m,mentalKeys,arg);
 const finalists=result.finalists.map(r=>({...r,test:metrics(test,r.model,mentalKeys,arg,r.calibration.scale),external:metrics(ext,r.model,mentalKeys,arg,r.calibration.scale),internalCI:pairedInterval(test,p=>pred(p,r.model),p=>pred(p,BASE_PANEL[2])),externalCI:pairedInterval(ext,p=>pred(p,r.model),p=>pred(p,BASE_PANEL[2]))}));
 const selected=Object.values(result.selections).map(s=>finalists.find(r=>r.model.id===s.direction).model),ablation=selected.flatMap(m=>fixedAblations(m).map(a=>({parent:m.id,omitted:a.omitted,model:a,full:summarize(val,p=>pred(p,m)),without:summarize(val,p=>pred(p,a))})));
 const pair=[result.selections.ecom.direction,result.selections.matrix.direction,result.selections.graph.direction].map(id=>finalists.find(r=>r.model.id===id).model),consensus=p=>lateConsensus(p,pair,mentalKeys,arg);
 const agreement=Object.fromEntries([['validation',val],['test',test],['external',ext]].map(([k,r])=>[k,{consensus:summarize(r,consensus),complementarity:{anyBestInTop1:r.reduce((s,p)=>{const y=p.candidates.map(c=>reference(c,p.side)),best=Math.max(...y);return s+Number(pair.some(m=>{const z=pred(p,m),max=Math.max(...z);return z.some((v,i)=>v===max&&y[i]===best)}))},0)/r.length}}]));
 const front=paretoFront(finalists.filter(r=>FAMILIES.includes(r.model.family)).map(r=>({...r,complexity:r.model.complexity,mentalCost:r.model.mentalCost}))).map(r=>r.model.id);
 await write(work+'fit-'+arg+'.json',{identity,...result,finalists,ablation,agreement,pareto:front,counts:{train:train.length,validation:val.length,test:test.length,external:ext.length}});
 console.log('FIT',arg,JSON.stringify({tested:result.searches.map(x=>[x.family,x.tested]),selections:result.selections,leaders:finalists.slice(0,5).map(x=>({id:x.model.id,val:x.validation.top1,test:x.test.top1,external:x.external.top1}))}));
}else if(mode==='deep'){
 if(!Number.isInteger(arg)||arg<0||arg>=SHARDS)throw Error('Shard');
 const panel=await deepPanel(),a=await read(work+'fit-2.json'),hybrid=panel.find(m=>m.id===a.selections.hybrid.direction),quiet=[panel.find(m=>m.id==='F2'),hybrid].map(m=>({...m,id:m.id+'-quiet',q:2})),models=[...panel,...quiet],rows=[];
 for(let i=arg;i<deepRoots.length;i+=SHARDS){const p=await load(deepRoots[i]),results={};for(const m of models)results[m.id]=runSearch(p,m,4,BUDGET,{q:m.q||0});const {replay:_,...r}=p;rows.push({...r,results});console.log('DEEP',arg,p.id,p.partition)}
 await write(work+'deep-'+arg+'.json',{identity,tag:'deep',shard:arg,models,rows});
}else if(mode==='merge'){
 const fit=await Promise.all([1,2].map(h=>read(work+'fit-'+h+'.json'))),panel=await deepPanel(),hybrid=panel.find(m=>m.id===fit[1].selections.hybrid.direction),models=[...panel,...[panel.find(m=>m.id==='F2'),hybrid].map(m=>({...m,id:m.id+'-quiet',q:2}))];
 const chunks=await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'deep-'+i+'.json')));if(chunks.some(x=>stableJson(x.models)!==stableJson(models)))throw Error('Deep panel');
 const rows=check(chunks,deepRoots,'deep'),levels={};
 const pscore=(p,m,h)=>scoresAt(p,p.results[m.id],h);
 for(const h of [3,4]){
  levels[h]={};for(const k of ['validation','test','external']){
   const ps=rows.filter(p=>p.partition===k),common=ps.filter(p=>panel.every(m=>p.results[m.id].achieved>=h)),ref=panel.find(m=>m.id==='F2');
   const results=models.map(m=>{const exact=ps.filter(p=>p.results[m.id].achieved>=h),p=p=>pscore(p,m,h),eff=ps.flatMap(p=>p.results[m.id].attempts.filter(x=>x.depth<=h));return {model:m,operational:summarize(ps,p),exactCount:exact.length,exact:exact.length?summarize(exact,p):null,commonExact:common.length&&!m.q?summarize(common,p):null,comparison:pairedInterval(ps,p,p=>pscore(p,ref,h)),nodes:eff.reduce((s,x)=>s+x.nodes,0),ms:eff.reduce((s,x)=>s+x.ms,0)}});
   const members=['ecom','matrix','graph'].map(f=>panel.find(m=>m.id===fit[1].selections[f].direction)),consensus=p=>rankConsensus(members.map(m=>pscore(p,m,h)));
   levels[h][k]={n:ps.length,commonExactN:common.length,results,consensus:summarize(ps,consensus)};
  }
 }
 const summary={schema:'lmm-mental-hybrid',corpusIdentity:identity,config:{maxTerms:MAX_TERMS,maxCost:MAX_COST,train:200,validation:149,test:147,external:80,deep:{validation:40,test:50,external:80,budget:BUDGET},shards:SHARDS,quiet:2},catalog:MENTAL_MATRIX_CATALOG,reference:data.reference,fit,deep:levels,generatedAt:new Date().toISOString()};
 await write(root+'mental-hybrid-summary.json',summary);
 const csv=[['depth','partition','model','family','mentalCost','top1','top3','top5','cpLoss','exactCount','formula']];
 for(const f of fit)for(const r of f.finalists)for(const p of ['validation','test','external'])csv.push([f.h,p,r.model.id,r.model.family,r.model.mentalCost,r[p].top1,r[p].top3,r[p].top5,r[p].cpLoss,'',r.model.formula]);
 for(const [h,parts] of Object.entries(levels))for(const [p,x] of Object.entries(parts))for(const r of x.results)csv.push([h,p,r.model.id,r.model.family,r.model.mentalCost,r.operational.top1,r.operational.top3,r.operational.top5,r.operational.cpLoss,r.exactCount,r.model.formula]);
 await writeFile(work+'mental-hybrid-ranking.csv','\uFEFF'+csv.map(r=>r.map(x=>'"'+String(x??'').replaceAll('"','""')+'"').join(';')).join('\n'));
 console.log('COMPLETE',JSON.stringify(Object.fromEntries(Object.entries(levels).map(([h,p])=>[h,p.external.results.map(r=>({id:r.model.id,top1:r.operational.top1,loss:r.operational.cpLoss}))]))));
}else throw Error('Mode');
