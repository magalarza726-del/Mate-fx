import {METHODS,fitBasis,projectBasis,basisTarget,fitPrepared,makeModel,evaluateAdditive,classicMethods} from './lmm-approximation.mjs';
import {groupsFor,featuresFor,partitionAllGames,trainingScales,statistics,combinations,redundant,normalizeDepth,consecutivePairs} from './mental-sweep.mjs';
let paused=false,stopped=false,running=false;const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function checkpoint(){await sleep(0);while(paused&&!stopped)await sleep(80);if(stopped)throw Error('Detenido')}
self.onmessage=async({data:d})=>{
 if(d.type==='pause'){paused=true;return}if(d.type==='resume'){paused=false;return}if(d.type==='stop'){stopped=true;return}if(d.type!=='run'||running)return;
 running=true;paused=stopped=false;try{
 const c={...d.config,researchMode:d.config.researchMode==='direction'?'direction':'module',depth:d.config.researchMode==='direction'?normalizeDepth(d.config.depth):1,iterations:Math.max(1,Math.min(100,Math.trunc(d.config.iterations)||8)),maxVariables:Math.max(1,Math.min(4,Math.trunc(d.config.maxVariables)||3)),shortlist:6};
 const methods=METHODS.filter(m=>c.methods.includes(m.id));if(!methods.length)throw Error('Selecciona al menos un método');
 const result={schema:'lmm-chess-approximations',version:1,config:c,methods:methods.map(m=>({id:m.id,name:m.name})),groups:[],classic:[],totalGames:d.games.length,gameId:d.selectedGame?.id,createdAt:new Date().toISOString(),tested:0};
 const groups=c.line==='classic'?[]:groupsFor(c.scope,c.perspective);
 const total=methods.length*(groups.length+(c.line==='universal'?0:1));let done=0;const progress=message=>self.postMessage({type:'phase',message,done,total});
 if(c.line!=='universal'){if(!d.selectedGame)throw Error('Selecciona una partida');result.classic=await classicMethods(d.selectedGame,methods,c,checkpoint,id=>{done++;progress('Curva de partida · '+id)});}
 if(groups.length){
 const split=partitionAllGames(d.games);result.partitions=Object.fromEntries(Object.entries(split.groups).map(([k,v])=>[k,v.map(g=>g.id)]));
 result.counts=Object.fromEntries(Object.entries(split.rows).map(([k,v])=>[k,{positions:v.length,targets:c.researchMode==='direction'?consecutivePairs(v,c.depth).length:v.length}]));
 result.baseline=Object.fromEntries(Object.entries(split.rows).map(([k,v])=>{const r=c.researchMode==='direction'?consecutivePairs(v,c.depth):v;return [k,Math.sqrt(r.reduce((s,p)=>s+p.y*p.y,0)/r.length)]}));
 if(Object.values(result.counts).some(x=>!x.targets))throw Error('Particiones insuficientes');
 for(const g of groups){const levels={},cache=new Map();
 for(const [splitName,rows] of Object.entries(split.rows)){const a=[];for(let i=0;i<rows.length;i++){const r=rows[i];let x=cache.get(r.fen);if(!x){try{const v=featuresFor(r.fen,g);x=g.keys.map(k=>v[k])}catch{x=g.keys.map(()=>NaN)}cache.set(r.fen,x)}a.push({gameId:r.gameId,ply:r.ply,y:r.y,x});if(i%256===0){progress(g.id+' · extrayendo '+splitName+' '+i+'/'+rows.length);await checkpoint()}}levels[splitName]=a}const selectedFeatures=d.selectedGame?.positions.map(p=>{try{return featuresFor(p.fen,g)}catch{return {}}});cache.clear();
 const group={id:g.id,kind:g.kind,rule:g.rule,orientation:g.orientation,methods:[]};
 for(const method of methods){progress(g.id+' · '+method.name);const bases=[],failed=[];
 for(let j=0;j<g.keys.length;j++){const basis=await fitBasis(method,levels.train,j,c,checkpoint);if(basis)bases.push({index:j,basis});else failed.push(g.keys[j]);await checkpoint()}
 const m={method:method.id,methodName:method.name,failedFeatures:failed,univariate:[],orders:[],tested:0};
 if(bases.length){const train=projectBasis(levels.train,bases),val=projectBasis(levels.validation,bases);
 // All single features. Multi-feature search is explicitly restricted to six best singles.
 const ranked=[];for(let i=0;i<bases.length;i++){const a=basisTarget(train.map(r=>({...r,x:[r.x[i]]})),c),b=basisTarget(val.map(r=>({...r,x:[r.x[i]]})),c),sc=trainingScales(a,1),fit=fitPrepared(statistics(a,sc),statistics(b,sc),sc,[0],c);m.tested++;if(fit.status==='ok'){const model=makeModel(g,method,bases,[i],fit);ranked.push({i,model});m.univariate.push(model)}else m.univariate.push({keys:[g.keys[bases[i].index]],status:fit.status});await checkpoint()}
 ranked.sort((a,b)=>a.model.validationRMSE-b.model.validationRMSE);const leaders=[];
 if(ranked.length){leaders.push({model:ranked[0].model,indices:[ranked[0].i]});m.orders.push({k:1,tested:bases.length,best:ranked[0].model});}
 const short=ranked.slice(0,c.shortlist).map(r=>r.i);m.shortlist=short.map(i=>g.keys[bases[i].index]);
 if(short.length>=2){const a=basisTarget(train.map(r=>({...r,x:short.map(i=>r.x[i])})),c),b=basisTarget(val.map(r=>({...r,x:short.map(i=>r.x[i])})),c),sc=trainingScales(a,short.length),ts=statistics(a,sc),vs=statistics(b,sc);
 for(let k=2;k<=Math.min(c.maxVariables,short.length);k++){let best=null,count=0;for(const ix of combinations(short.length,k)){const indices=ix.map(i=>short[i]),keys=indices.map(i=>g.keys[bases[i].index]);count++;m.tested++;if(redundant(keys))continue;const fit=fitPrepared(ts,vs,sc,ix,c);if(fit.status==='ok'){const model=makeModel(g,method,bases,indices,fit);if(!best||model.validationRMSE<best.model.validationRMSE)best={model,indices}}}m.orders.push({k,tested:count,best:best?.model??null});if(best)leaders.push(best);await checkpoint()}}
 // Holdout evaluation only after selection of winners for each method/order.
 if(leaders.length){const test=projectBasis(levels.test,bases);for(const {model,indices} of leaders){model.metrics={train:evaluateAdditive(model,train,bases,indices,c),validation:evaluateAdditive(model,val,bases,indices,c),test:evaluateAdditive(model,test,bases,indices,c)};if(d.selectedGame){model.series=d.selectedGame.positions.map((p,pi)=>{let v=model.coeff[0];try{const x=selectedFeatures[pi];for(let i=0;i<indices.length;i++){const b=bases[indices[i]],q=b.basis.predict(x[g.keys[b.index]]);if(!Number.isFinite(q)){v=NaN;break}v+=model.coeff[i+1]*q}}catch{v=NaN}return {ply:p.ply,stockfish:p.mate==null&&Number.isFinite(p.cp)?p.cp/100:null,predicted:Number.isFinite(v)?v:null}})}}}
 }result.tested+=m.tested;group.methods.push(m);done++;progress(g.id+' · '+method.name+' terminado');await checkpoint();
 }result.groups.push(group);self.postMessage({type:'group',id:g.id,done,total});}
 }
 self.postMessage({type:'result',result});
 }catch(e){self.postMessage({type:stopped?'stopped':'error',message:e.message})}finally{running=false}
};
