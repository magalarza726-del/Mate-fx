import {normalizeConfig,splitGames,partitionPositions,sample,prepare,seeded,candidate,predict,metrics,formula,transformedSeries} from './research-core.mjs';
let paused=false,stopped=false;const tick=()=>new Promise(r=>setTimeout(r,0));
self.onmessage=async({data:d})=>{
 if(d.type==='pause'){paused=true;return}if(d.type==='resume'){paused=false;return}if(d.type==='stop'){stopped=true;return}
 if(d.type!=='run')return;
 paused=false;stopped=false;
 try{
 const c=normalizeConfig(d.config),groups=splitGames(d.games,c.seed),partition=partitionPositions(groups);
 if(Object.values(partition).some(a=>a.length<3))throw Error('Se necesitan partidas evaluadas suficientes en los tres conjuntos, sin posiciones compartidas.');
 const t=prepare(sample(partition.train,c.mode==='transform'?160:600),c),v=prepare(sample(partition.validation,c.mode==='transform'?240:1000),c),rng=seeded(c.seed);
 let best=null,invalid=0;const started=performance.now();
 for(let i=0;i<c.iterations&&!stopped;i++){
  while(paused&&!stopped)await new Promise(r=>setTimeout(r,80));if(stopped)break;
  try{const m=candidate(t,c,rng,i,best?.model);if(m){const train=metrics(t,r=>predict(m,r)),validation=metrics(v,r=>predict(m,r));if(train?.coverage===1&&validation?.coverage===1){
   const score=validation[c.objective]+.001*m.terms.length;if(!best||score<best.score)best={model:m,score,train,validation,formula:formula(m)};
  }else invalid++}else invalid++}catch{invalid++}
  if(i%10===0||i===c.iterations-1){self.postMessage({type:'progress',done:i+1,total:c.iterations,best,invalid});await tick()}
 }
 if(stopped){self.postMessage({type:'stopped'});return}if(!best)throw Error('Ninguna función válida. Cambia la propiedad, variables o familias.');
 // The held-out test never participates in candidate selection. Full partitions evaluated once.
 const result={...best,config:c,groups:Object.fromEntries(Object.entries(groups).map(([k,g])=>[k,g.map(x=>x.id)])),searchSample:{train:t.length,validation:v.length},elapsedMs:performance.now()-started,invalid};
 for(const k of ['train','validation','test']){const rows=prepare(partition[k],c);result[k]=metrics(rows,r=>predict(best.model,r),true);self.postMessage({type:'phase',message:'Evaluado conjunto '+k})}
 result.elapsedMs=performance.now()-started;
 const game=d.games.find(g=>g.id===d.selectedId);if(game){const rows=prepare(game.positions.filter(p=>Number.isFinite(p.cp)&&p.mate==null).map(p=>({...p,y:p.cp/100})),c);
 result.series=rows.map(r=>({ply:r.ply,cp:r.cp,predicted:predict(best.model,r)}));if(c.mode==='transform')result.transformed=transformedSeries(best.model,rows.filter(r=>r.matrix))}
 self.postMessage({type:'result',result});
 }catch(e){self.postMessage({type:'error',message:e.message})}
};
