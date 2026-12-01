import {groupsFor,choose,combinations,featureName,featuresFor,partitionAllGames,trainingScales,statistics,fitCombination,expression,mentalComplexity,compare,redundant,evaluateSweep,researchMode,consecutivePairs,differenceRows,directionMetrics,normalizedError,normalizeDepth} from './mental-sweep.mjs';
let pause=false,stop=false,running=false;const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function checkpoint(){await sleep(0);while(pause&&!stop)await sleep(80);if(stop)throw Error('Detenido')}
self.onmessage=async({data:d})=>{
 if(d.type==='pause'){pause=true;return}if(d.type==='resume'){pause=false;return}if(d.type==='stop'){stop=true;return}if(d.type!=='run'||running)return;
 running=true;pause=stop=false;
 try{
 const started=performance.now(),max=Math.max(1,Math.min(4,Math.trunc(d.config.maxVariables)||3)),families=groupsFor(d.config.scope,d.config.perspective).filter(g=>!d.config.groupId||g.id===d.config.groupId),{groups,rows}=partitionAllGames(d.games);
 if(!families.length)throw Error('Grupo de barrido desconocido');
 if(Object.values(rows).some(r=>!r.length))throw Error('No hay suficientes posiciones en las tres particiones.');
 const mode=researchMode(d.config.researchMode),direction=mode==='direction',depth=direction?normalizeDepth(d.config.depth):1,targetRows=direction?Object.fromEntries(Object.entries(rows).map(([k,r])=>[k,consecutivePairs(r,depth)])):rows;
 if(Object.values(targetRows).some(r=>!r.length||direction&&!r.some(x=>x.y!==0)))throw Error('No hay variaciones consecutivas suficientes en las tres particiones.');
 const total=families.reduce((s,g)=>s+Array.from({length:max},(_,i)=>choose(g.keys.length,i+1)).reduce((a,b)=>a+b,0),0);
 const result={schema:'lmm-mental-sweep',version:direction?2:1,config:{...d.config,researchMode:mode,depth,maxVariables:max,objective:direction?'normalized difference RMSE':'RMSE',family:direction?'linear without intercept, rounded mental coefficients':'linear affine, rounded mental coefficients'},counts:Object.fromEntries(Object.entries(targetRows).map(([k,r])=>[k,{positions:r.length,games:groups[k].length,sourcePositions:rows[k].length,coveredGames:new Set(r.map(x=>x.gameId)).size}])),partitions:Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.map(g=>g.id)])),baseline:Object.fromEntries(Object.entries(targetRows).map(([k,r])=>[k,{rmse:Math.sqrt(r.reduce((s,x)=>s+x.y*x.y,0)/r.length),mae:r.reduce((s,x)=>s+Math.abs(x.y),0)/r.length}])),totalPositions:d.games.reduce((s,g)=>s+g.positions.length,0),totalGames:d.games.length,groups:[],tested:0,valid:0};
 for(let gi=0;gi<families.length;gi++){
  const g=families[gi],data={};
  // The same position may occur many times inside a split: reuse extracted features, never scores.
  const cache=new Map();
  for(const [split,rs] of Object.entries(rows)){
   const a=[];for(let i=0;i<rs.length;i++){const r=rs[i];let x=cache.get(r.fen);if(!x){try{const v=featuresFor(r.fen,g);x=g.keys.map(k=>v[k])}catch{x=g.keys.map(()=>NaN)}cache.set(r.fen,x)}a.push({y:r.y,x,gameId:r.gameId,ply:r.ply});
   if(i%128===0){self.postMessage({type:'phase',message:'Matriz / grupo '+(gi+1)+'/'+families.length+' · '+g.id+' · '+split+' '+i+'/'+rs.length,done:result.tested,total});await checkpoint()}}
   data[split]=a;
  }
  cache.clear();const target=direction?Object.fromEntries(Object.entries(data).map(([k,r])=>[k,differenceRows(r,depth)])):data;const scales=trainingScales(target.train,g.keys.length),train=statistics(target.train,scales),val=statistics(target.validation,scales);
  const group={id:g.id,kind:g.kind,rule:g.rule,orientation:g.orientation,orders:[]};
  for(let k=1;k<=max;k++){
   const entries=[];for(const indices of combinations(g.keys.length,k)){const keys=indices.map(i=>g.keys[i]);let c=redundant(keys)?{status:'redundancia conocida'}:fitCombination(train,val,indices,scales,mode);
    const entry={keys,names:keys.map(featureName),...c};if(c.status==='ok'){if(direction){entry.trainShapeError=normalizedError(c.trainRMSE,result.baseline.train.rmse);entry.validationShapeError=normalizedError(c.validationRMSE,result.baseline.validation.rmse)}entry.formula=expression(keys,c.coeff,g);entry.mentalCost=mentalComplexity(keys,c.coeff);result.valid++}
    entries.push(entry);result.tested++;if(result.tested%128===0){self.postMessage({type:'phase',message:g.id+' · '+k+' variables · '+result.tested+'/'+total+' combinaciones',done:result.tested,total});await checkpoint()}
   }
   const valid=entries.filter(e=>e.status==='ok').sort(compare),leaders=valid.slice(0,3);
   const mental=valid.filter(e=>e.validationRMSE<=valid[0].validationRMSE*1.05+1e-12).sort((a,b)=>a.mentalCost-b.mentalCost||compare(a,b))[0];if(mental&&!leaders.includes(mental))leaders.push(mental);if(mental)mental.mentalRecommended=true;
   // Hold-out never ranks candidates. Only preselected leaders receive test metrics.
   for(const e of leaders){const model={...g,...e};e.metrics=Object.fromEntries(Object.entries(target).map(([s,r])=>[s,direction?directionMetrics(model,r,g.keys):evaluateSweep(model,r,g.keys)]));if(direction)e.levelMetrics=Object.fromEntries(Object.entries(data).map(([s,r])=>[s,evaluateSweep(model,r,g.keys)]))}
   group.orders.push({k,entries,leaders});
  }
  result.groups.push(group);self.postMessage({type:'group',group:{...group,orders:group.orders.map(o=>({k:o.k,count:o.entries.length,leaders:o.leaders}))},done:result.tested,total});await checkpoint();
 }
 result.elapsedMs=performance.now()-started;self.postMessage({type:'result',result});
 }catch(e){self.postMessage({type:stop?'stopped':'error',message:e.message})}finally{running=false}
};
