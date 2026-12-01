import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {splitGames,seeded} from '../assets/lmm/chess/research-core.mjs';
import {replay} from '../assets/lmm/chess/depth-search.mjs';
import {deterministicSample} from '../assets/lmm/chess/ecom-v2-study.mjs';
import {mk,TERMS,frozen,candidates,ablations,encodedRoot,compiled,predictEncoded,evaluateEncoded,objective,profile,runSearch,scoresAt,rankConsensus,cascade,pairedInterval,makeRoot,featureVector,normalized} from '../assets/lmm/chess/ecom-lab.mjs';
import {summarize,positionMetrics,reference} from '../assets/lmm/chess/selection-ranking.mjs';
import {paretoFront} from '../assets/lmm/chess/selection-h2.mjs';
const root='assets/lmm/chess/corpus/',work='work/ecom-lab/',SHARDS=20,DEEP_BUDGET=30000,ADAPT_BUDGET=100000;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
await mkdir(work,{recursive:true});
const manifest=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(manifest);
const d=await read(work+'h2.json'),parts=splitGames(manifest.games);
if(d.schema!=='lmm-h2-dataset'||d.reference.nodesPerMove!==20000||stableJson(d.reference.sha256)!==stableJson(manifest.engine.sha256))throw Error('Wrong reference');
for(const k of ['train','validation','test']){const ids=new Set(parts[k].map(g=>g.id));if(d.parts[k].length!==d.counts[k].positions||new Set(d.parts[k].map(p=>p.id)).size!==d.parts[k].length||d.parts[k].some(p=>!ids.has(p.id)))throw Error('Bad partition')}
const names=['tune-4-mental.json','tune-3-advanced.json','tune-4-advanced.json'],tunes=await Promise.all(names.map(n=>read(work+n)));
if(tunes.some(t=>t.corpusIdentity!==identity||t.trainingIds.some(id=>!parts.train.some(g=>g.id===id))))throw Error('Bad tune');
const panel=frozen(tunes),models=candidates(panel),keys=[...new Set([...models.flatMap(m=>m.keys),'x20'])].sort();
const shallow=(p,partition)=>({id:p.id,group:p.group,partition,fen:p.fen,side:p.side,ply:p.ply,played:p.played,candidates:p.candidates.map(({uci,cp,mate})=>({uci,cp,mate}))});
const train=deterministicSample(d.parts.train,200,77201).map(p=>shallow(p,'train')),val=d.parts.validation.map(p=>shallow(p,'validation')),test=d.parts.test.map(p=>shallow(p,'test')),roots=[...train,...val,...test];
async function load(p){const g=await read(root+'games/'+p.id+'.json'),r=replay(g.pgn,p.ply);if(r.board.fen()!==p.fen||p.side!==(r.board.turn()==='w'?1:-1))throw Error('Replay');return {...p,replay:r}}
const mode=process.argv[2],arg=Number(process.argv[3]);
function checkedRows(chunks,expected,tag){const all=chunks.flatMap((r,i)=>{if(r.identity!==identity||r.shard!==i||r.tag!==tag)throw Error('Shard mismatch');return r.rows});const map=new Map(expected.map(p=>[p.id,p]));if(all.length!==expected.length||new Set(all.map(p=>p.id)).size!==all.length||all.some(p=>!map.has(p.id)||p.fen!==map.get(p.id).fen||p.partition!==map.get(p.id).partition))throw Error('Incomplete roots');return all}
const pick=(rows,metric='balanced')=>rows.slice().sort((a,b)=>objective(b.metrics,metric)-objective(a.metrics,metric)||a.model.mentalCost-b.model.mentalCost||a.model.id.localeCompare(b.model.id))[0];
const groupPhase=p=>p.phase>=.8?'early':p.phase>=.35?'middle':'end';
const groupMoves=p=>p.candidates.length<20?'low':p.candidates.length<35?'medium':'high';
const byGroup=(rows,predict)=>Object.fromEntries(['phase','legalMoves','material','tactics'].map((kind)=>{
 const fn=kind==='phase'?groupPhase:kind==='legalMoves'?groupMoves:kind==='material'?p=>Math.abs(p.material||0)<1?'equal':'imbalanced':p=>p.tactical?'tactical':'quiet';
 const groups={};for(const p of rows)(groups[fn(p)]??=[]).push(p);
 return [kind,Object.fromEntries(Object.entries(groups).map(([k,r])=>[k,summarize(r,predict)]))];
}));
if(mode==='encode'){
 if(!Number.isInteger(arg)||arg<0||arg>=SHARDS)throw Error('Shard');
 const rows=[];for(let i=arg;i<roots.length;i+=SHARDS){const p=await load(roots[i]),f=featureVector(p.replay.board,['x13','x7','y6']);const enc=encodedRoot(p,keys);rows.push({...enc,material:f.x13,tactical:Math.abs(f.y6)>=1||f.x7!==0});console.log('ENCODE',arg,p.id,p.partition)}
 await write(work+'encoded-'+arg+'.json',{identity,tag:'encoded',shard:arg,keys,rows});
}else if(mode==='calibrate'){
 if(![1,2].includes(arg))throw Error('Depth');
 const chunks=await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'encoded-'+i+'.json')));
 if(chunks.some(c=>stableJson(c.keys)!==stableJson(keys)))throw Error('Feature mismatch');
 const rows=checkedRows(chunks,roots,'encoded'),byId=new Map(rows.map(p=>[p.id,p])),tr=train.map(p=>byId.get(p.id)),va=val.map(p=>byId.get(p.id)),te=test.map(p=>byId.get(p.id));
 const trainRank={};for(const n of [50,100,200]){const scores=models.map(m=>({model:m,metrics:evaluateEncoded(tr.slice(0,n),m,keys,arg)}));trainRank[n]=scores;console.log('TRAIN',arg,n,JSON.stringify(pick(scores)))}
 const best=trainRank[200],ids=new Set(panel.map(m=>m.id));ids.add('material');
 for(const n of [50,100,200])for(const family of [...new Set(models.map(m=>m.family))].filter(f=>!['ablation','refit-ablation'].includes(f))){const a=trainRank[n].filter(x=>x.model.family===family);if(a.length)for(const o of ['balanced','top1','loss'])ids.add(pick(a,o).model.id)}
 for(const n of [50,100,200])for(const tier of ['I','II','III','IV','V','COM']){const a=trainRank[n].filter(x=>profile(x.model)===tier);if(a.length)ids.add(pick(a).model.id)}
 const ab=ablations(panel.map(m=>normalized(m)));
 for(const m of ab){ids.add(m.id);const r=best.filter(x=>x.model.family==='refit-ablation'&&x.model.parent===m.parent&&x.model.omitted===m.omitted);if(r.length)ids.add(pick(r).model.id)}
 const validation=best.filter(r=>ids.has(r.model.id)).map(r=>({...r,metrics:evaluateEncoded(va,r.model,keys,arg),train:r.metrics}));
 const main=validation.filter(r=>!['ablation','refit-ablation'].includes(r.model.family));
 const finalistIds=new Set([...panel.map(m=>m.id),'material']);
 for(const f of [...new Set(main.map(r=>r.model.family))]){const a=main.filter(r=>r.model.family===f);for(const o of ['balanced','top1','loss'])finalistIds.add(pick(a,o).model.id)}
 for(const tier of ['I','II','III','IV','V','COM']){const a=main.filter(r=>profile(r.model)===tier);if(a.length)finalistIds.add(pick(a).model.id)}
 const finalists=main.filter(r=>finalistIds.has(r.model.id)).map(r=>{const fn=compiled(r.model,keys),predict=p=>predictEncoded(p,fn,arg);return {model:r.model,validation:r.metrics,training:r.train,test:summarize(te,predict),groups:byGroup(te,predict),tier:profile(r.model),comparison:pairedInterval(te,predict,p=>predictEncoded(p,compiled(panel[0],keys),arg))}});
 finalists.sort((a,b)=>objective(b.validation)-objective(a.validation));
 const lookup=new Map(validation.map(r=>[r.model.id,r]));
 const ablation=ab.map(m=>{const base=lookup.get(m.parent),a=lookup.get(m.id),refits=validation.filter(r=>r.model.family==='refit-ablation'&&r.model.parent===m.parent&&r.model.omitted===m.omitted);return {parent:m.parent,omitted:m.omitted,base:base.metrics,fixed:a.metrics,refit:refits.length?{model:pick(refits).model,metrics:pick(refits).metrics}:null}});
 const fs=panel.map(m=>compiled(m,keys)),consensus=p=>rankConsensus(fs.map(fn=>predictEncoded(p,fn,arg)));
 const specialist=Object.fromEntries(['opening','middle','end','tactical'].map(f=>[f,compiled(models.find(m=>m.id===f),keys)]));
 const specialized=p=>predictEncoded(p,specialist[p.tactical?'tactical':p.phase>=.8?'opening':p.phase<.35?'end':'middle'],arg);
 const adaptive={consensus:{validation:summarize(va,consensus),test:summarize(te,consensus)},specialist:{validation:summarize(va,specialized),test:summarize(te,specialized)}};
 const bestOf=(f)=>finalists.find(r=>r.model.family===f)?.model;
 const deep=[...panel,...['material','mobility','phase','ensemble','nonlinear'].map(bestOf).filter(Boolean),mk('F4-direct-defense',normalized(panel[3]).terms.map(t=>({...t,a:t.key==='x21'?t.a*1.5:t.a})),'direct'),mk('F4-direct-mobility',normalized(panel[3]).terms.map(t=>({...t,a:t.key==='x23'?t.a*1.5:t.a})),'direct')];
 const tournament=[mk('COM0',TERMS(['mp','mn','mb','mr','mq'],[1,3,3,5,9]),'control'),...panel.map((m,i)=>({...m,id:'COM'+(i+1)})),{...(bestOf('ensemble')||panel[3]),id:'COM5'},{...(bestOf('phase')||panel[3]),id:'COM6'},{...panel[3],id:'COM7',q:2}];
 const result={identity,depth:arg,counts:{train:tr.length,validation:va.length,test:te.length},tested:models.length,training:Object.fromEntries(Object.entries(trainRank).map(([n,r])=>[n,r.slice().sort((a,b)=>objective(b.metrics)-objective(a.metrics)).slice(0,12)])),finalists,ablation,adaptive,deep,tournament,pareto:paretoFront(finalists.map(r=>({...r,complexity:r.model.complexity,mentalCost:r.model.mentalCost}))).map(r=>r.model.id)};
 await write(work+'calibration-'+arg+'.json',result);console.log('CALIBRATION',arg,JSON.stringify(finalists.slice(0,5).map(r=>({id:r.model.id,val:r.validation.top1,test:r.test.top1,loss:r.test.cpLoss}))));
}else if(mode==='deep'){
 const cal=await read(work+'calibration-2.json');if(cal.identity!==identity)throw Error('Calibration');
 const dp=[...new Map(cal.deep.map(m=>[m.id,m])).values()],sample=[...train.slice(0,100),...deterministicSample(val,50,991),...deterministicSample(test,50,991)];
 if(!Number.isInteger(arg)||arg<0||arg>=SHARDS)throw Error('Shard');
 const rows=[];for(let i=arg;i<sample.length;i+=SHARDS){const p=await load(sample[i]),f=featureVector(p.replay.board,['x20','x13','x7','y6']),results={};for(const m of dp)results[m.id]=runSearch(p,m,4,DEEP_BUDGET);
 const adapt=p.partition==='test'?{h6:cascade(p,panel,ADAPT_BUDGET,6),h7:cascade(p,panel,ADAPT_BUDGET,7),normal:runSearch(p,panel[3],4,Math.floor(ADAPT_BUDGET/4)),quiet:runSearch(p,panel[3],4,Math.floor(ADAPT_BUDGET/4),{q:2})}:null;
 const {replay:_,...r}=p;rows.push({...r,phase:f.x20,material:f.x13,tactical:Math.abs(f.y6)>=1||f.x7!==0,results,adapt});console.log('DEEP',arg,p.id,p.partition)}
 await write(work+'deep-'+arg+'.json',{identity,tag:'deep',shard:arg,models:dp,rows});
}else if(mode==='tournament'){
 const cal=await read(work+'calibration-2.json');if(cal.identity!==identity)throw Error('Calibration');
 const ms=cal.tournament,pairs=[];for(let i=0;i<ms.length;i++)for(let j=i+1;j<ms.length;j++)pairs.push([i,j]);
 if(!Number.isInteger(arg)||arg<0||arg>=pairs.length)throw Error('Pair');
 const [i,j]=pairs[arg],opening=train[arg],g=await read(root+'games/'+opening.id+'.json'),games=[];
 for(const protocol of ['depth','time'])for(const flip of [false,true]){
  const {board,counts}=replay(g.pgn,8),colors={w:ms[flip?j:i],b:ms[flip?i:j]},rng=seeded(771+arg),moves=[],effort={w:{nodes:0,ms:0,depthSum:0,n:0,fallback:0},b:{nodes:0,ms:0,depthSum:0,n:0,fallback:0}};let winner=null,reason='ply-cap';
  for(let ply=0;ply<60;ply++){
   const f=board.fen(),k=f.split(' ').slice(0,4).join(' '),legal=board._moves(),c=board.turn();
   if(!legal.length){winner=board.isCheck()?(c==='w'?'b':'w'):'draw';reason=board.isCheck()?'mate':'stalemate';break}
   if((counts.get(k)||0)>=5||Number(f.split(' ')[4])>=150||board.isInsufficientMaterial()){winner='draw';reason='automatic-draw';break}
   const p=makeRoot(board,counts),m=colors[c],start=performance.now(),r=runSearch(p,m,protocol==='depth'?2:4,protocol==='depth'?10000:100000,{q:m.q||0,...(protocol==='time'?{deadline:start+100}:{})}),s=r.completed.at(-1)?.scores;
   const ties=s?s.map((v,i)=>v===Math.max(...s)?i:-1).filter(i=>i>=0):p.candidates.map((_,i)=>i);
   const u=p.candidates[ties[Math.floor(rng()*ties.length)]].uci;
   const e=effort[c];e.nodes+=r.attempts.reduce((s,x)=>s+x.nodes,0);e.ms+=performance.now()-start;e.depthSum+=r.achieved;e.n++;e.fallback+=Number(!r.achieved);
   board.move({from:u.slice(0,2),to:u.slice(2,4),...(u[4]?{promotion:u[4]}:{})});const next=board.fen().split(' ').slice(0,4).join(' ');counts.set(next,(counts.get(next)||0)+1);moves.push(u);
  }
  if(winner===null){const f=board.fen(),k=f.split(' ').slice(0,4).join(' ');if(!board._moves().length){winner=board.isCheck()?(board.turn()==='w'?'b':'w'):'draw';reason=board.isCheck()?'mate':'stalemate'}else if((counts.get(k)||0)>=5||Number(f.split(' ')[4])>=150||board.isInsufficientMaterial()){winner='draw';reason='automatic-draw'}}
  games.push({protocol,opening:opening.id,openingPly:8,white:colors.w.id,black:colors.b.id,winner,reason,moves,effort,finalFen:board.fen()});console.log('GAME',arg,protocol,flip,winner,reason,moves.length);
 }
 await write(work+'tournament-'+arg+'.json',{identity,pair:arg,games});
}else if(mode==='merge'){
 const cal=await Promise.all([1,2].map(h=>read(work+'calibration-'+h+'.json'))),dp=[...new Map(cal[1].deep.map(m=>[m.id,m])).values()],sample=[...train.slice(0,100),...deterministicSample(val,50,991),...deterministicSample(test,50,991)];
 const chunks=await Promise.all(Array.from({length:SHARDS},(_,i)=>read(work+'deep-'+i+'.json')));if(chunks.some(r=>stableJson(r.models)!==stableJson(dp)))throw Error('Deep panel');
 const rows=checkedRows(chunks,sample,'deep'),byId=new Map(rows.map(p=>[p.id,p])),tr=train.slice(0,100).map(p=>byId.get(p.id)),va=rows.filter(p=>p.partition==='validation'),te=rows.filter(p=>p.partition==='test'),levels={};
 const predict=(p,m,h)=>scoresAt(p,p.results[m.id],h);
 for(const h of [3,4]){
  const trainRank=Object.fromEntries([50,100].map(n=>[n,dp.map(m=>({model:m,metrics:summarize(tr.slice(0,n),p=>predict(p,m,h))})).sort((a,b)=>objective(b.metrics)-objective(a.metrics))]));
  const all=dp.map(m=>{const exact=te.filter(p=>p.results[m.id].achieved>=h);return {model:m,validation:summarize(va,p=>predict(p,m,h)),test:summarize(te,p=>predict(p,m,h)),exactCount:exact.length,exact:exact.length?summarize(exact,p=>predict(p,m,h)):null,groups:byGroup(te,p=>predict(p,m,h)),comparison:pairedInterval(te,p=>predict(p,m,h),p=>predict(p,panel[0],h))}});
  const selected=Object.fromEntries([50,100].map(n=>[n,all.find(r=>r.model.id===trainRank[n][0].model.id)]));levels[h]={trainRank,selected,all};
 }
 const adaptive={};for(const k of ['h6','h7','normal','quiet']){
 const pred=p=>p.adapt[k].ranking||scoresAt(p,p.adapt[k],4);
 adaptive[k]={metrics:summarize(te,pred),nodes:te.reduce((s,p)=>s+(p.adapt[k].nodes??p.adapt[k].attempts.reduce((a,b)=>a+b.nodes,0)),0),comparison:pairedInterval(te,pred,p=>scoresAt(p,p.adapt.normal,4))};
 if(k==='h6'||k==='h7')adaptive[k].retention=[0,1,2,3].map(i=>{const available=te.filter(p=>p.adapt[k].stages[i]);return {stage:i+1,n:available.length,retainedBest:available.length?available.filter(p=>{const y=p.candidates.map(c=>reference(c,p.side)),best=Math.max(...y);return p.candidates.some((c,j)=>y[j]===best&&p.adapt[k].stages[i].retained.includes(c.uci))}).length/available.length:null}});
 }
 const games=(await Promise.all(Array.from({length:28},(_,i)=>read(work+'tournament-'+i+'.json')))).flatMap((r,i)=>{if(r.identity!==identity||r.pair!==i||r.games.length!==4)throw Error('Tournament mismatch');return r.games});
 const standings={};for(const protocol of ['depth','time'])standings[protocol]=cal[1].tournament.map(m=>{const g=games.filter(x=>x.protocol===protocol&&(x.white===m.id||x.black===m.id)),w=g.filter(x=>x.winner===(x.white===m.id?'w':'b')).length,dr=g.filter(x=>x.winner==='draw').length,l=g.filter(x=>x.winner!==null&&x.winner!=='draw'&&x.winner!==(x.white===m.id?'w':'b')).length,u=g.length-w-dr-l,e=g.map(x=>x.effort[x.white===m.id?'w':'b']);return {id:m.id,games:g.length,wins:w,draws:dr,losses:l,unresolved:u,scoreResolved:w+dr+l?(w+.5*dr)/(w+dr+l):null,meanDepth:e.reduce((s,x)=>s+x.depthSum,0)/Math.max(1,e.reduce((s,x)=>s+x.n,0)),ms:e.reduce((s,x)=>s+x.ms,0),nodes:e.reduce((s,x)=>s+x.nodes,0)}}).sort((a,b)=>(b.scoreResolved??-1)-(a.scoreResolved??-1));
 const summary={schema:'lmm-ecom-lab',corpusIdentity:identity,reference:d.reference,config:{trainShallow:[50,100,200],trainDeep:[50,100],deepValidation:50,deepTest:50,deepBudget:DEEP_BUDGET,adaptiveBudget:ADAPT_BUDGET,shards:SHARDS,gameCap:60,tournamentDepth:2,tournamentMs:100},calibration:cal,deep:levels,adaptive,tournament:{standings,games},generatedAt:new Date().toISOString()};
 await write(root+'ecom-lab-summary.json',summary);console.log('COMPLETE',JSON.stringify({calibration:cal.map(c=>({h:c.depth,tested:c.tested})),deep:Object.fromEntries(Object.entries(levels).map(([h,l])=>[h,l.selected[100].model.id])),adaptive,standings}));
}else throw Error('Mode');
