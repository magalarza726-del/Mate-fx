import {METHODS,evaluateMethod,methodConfig,cleanData} from '../../nprimos/investigation-core.mjs';
import {seeded,metrics} from './research-core.mjs';
import {consecutivePairs,normalizeDepth,trainingScales,statistics,fitCombination,combinations,redundant,featureName,featureDescription,mentalCost} from './mental-sweep.mjs';
export {METHODS};
const finite=v=>Number.isFinite(v)&&Math.abs(v)<1e12;
export function boundedSample(rows,n){return rows.length<=n?rows.slice():Array.from({length:n},(_,i)=>rows[Math.floor(i*(rows.length-1)/Math.max(1,n-1))])}
export function curvePoints(points,limit=128){
 const a=cleanData(points.filter(p=>p.every(finite)));if(a.length<=limit)return a;
 // Equal-sized ordered bins of distinct inputs. Used only to build basis curves.
 return Array.from({length:limit},(_,i)=>{const b=a.slice(Math.floor(i*a.length/limit),Math.floor((i+1)*a.length/limit));return [b.reduce((s,p)=>s+p[0],0)/b.length,b.reduce((s,p)=>s+p[1],0)/b.length]});
}
export function scoreSeries(rows,predict,mode='module',depth=1){
 const direction=mode==='direction',target=direction?consecutivePairs(rows,depth):rows;
 return scoreTarget(target,predict,direction);
}
export function scoreTarget(target,predict,direction){
 let valid=0,yy=0,pp=0,yp=0,ae=0,se=0,correct=0,active=0,activeCorrect=0,flat=0,flatCorrect=0;
 const bucket=x=>Math.abs(x)<=.1?0:Math.sign(x);
 for(const r of target){let p=predict(r);if(direction){const q=predict(r.previous);p=finite(p)&&finite(q)?p-q:NaN}if(finite(p))valid++;else p=0;
 const y=r.y,e=y-p;yy+=y*y;pp+=p*p;yp+=y*p;ae+=Math.abs(e);se+=e*e;const a=bucket(y),b=bucket(p);correct+=Number(a===b);if(a){active++;activeCorrect+=Number(a===b)}else{flat++;flatCorrect+=Number(!b)}}
 const n=target.length;return {n,coverage:n?valid/n:0,rmse:n?Math.sqrt(se/n):null,mae:n?ae/n:null,shapeError:yy?Math.sqrt(se/yy):null,cosine:yy&&pp?yp/Math.sqrt(yy*pp):null,directionAccuracy:n?correct/n:null,nonzeroDirectionAccuracy:active?activeCorrect/active:null,flatAccuracy:flat?flatCorrect/flat:null};
}
function scaleFor(target,predict,direction){let xy=0,xx=0;for(const r of target){let p=predict(r);if(direction){const q=predict(r.previous);p=finite(p)&&finite(q)?p-q:NaN}if(finite(p)){xy+=p*r.y;xx+=p*p}}return xx?xy/xx:NaN}
const evalSafe=(f,x)=>{if(!finite(x))return NaN;try{const p=f(x);return finite(p)?p:NaN}catch{return NaN}};
export async function fitBasis(method,rows,j,config,checkpoint=async()=>{}){
 const direction=config.researchMode==='direction',h=normalizeDepth(config.depth);
 const target=boundedSample(direction?consecutivePairs(rows,h):rows,2048);
 // Train-only targets: original levels and, for direction, endpoint contrasts.
 const points=boundedSample(rows,4096).map(r=>[r.x[j],r.y]);
 const datasets=[curvePoints(points)];
 if(direction)datasets.push(curvePoints(target.flatMap(r=>[[r.previous.x[j],-r.y/2],[r.x[j],r.y/2]])));
 let best=null;const opts=methodConfig({n:config.iterations,decimals:config.decimals??3,magnitude:9999,objective:'rmse',degree:2,knots:8,validation:0});
 for(let k=0;k<datasets.length;k++){const original=datasets[k];if(original.length<3)continue;
 const positiveX=['logarithmic','power','sqrt','bound_logarithmic','bound_power'].includes(method.id),positiveY=['exponential','power','envelope'].includes(method.id),minX=original[0][0],minY=Math.min(...original.map(p=>p[1]));
 const inputShift=positiveX&&minX<=0?1-minX:0,outputShift=positiveY&&minY<=0?1-minY:0,train=original.map(([x,y])=>[x+inputShift,y+outputShift]);
 const rng=seeded((config.seed||28411)+j*37+k*13),session={};
 const budget=method.type==='direct'?1:config.iterations;
 for(let it=1;it<=budget;it++){try{const fit=evaluateMethod(method.id,train,train,opts,rng,it,session);if(!fit)continue;const predictor=x=>{if(!finite(x))return NaN;const p=evalSafe(fit.predictor,x+inputShift);return finite(p)?p-outputShift:NaN},raw=r=>predictor(r.x[j]),s=direction?scaleFor(target,raw,true):1;if(!finite(s)||!s)continue;const metric=scoreTarget(target,r=>raw(r)*s,direction);if(metric.coverage>=.9&&Number.isFinite(metric.rmse)&&(!best||metric.rmse<best.score)){best={score:metric.rmse,latex:fit.latex,ztex:fit.ztex,complexity:fit.complexity,construction:k?'contrastes de extremos':'niveles',inputShift,outputShift,bounds:fit.bounds,predict:predictor,scale:s};session.elite=fit}}catch{}
 if(it%8===0)await checkpoint();
 }}
 return best;
}
export function projectBasis(rows,bases){return rows.map(r=>({...r,x:bases.map(({index,basis})=>evalSafe(basis.predict,r.x[index]))}))}
export function basisTarget(rows,config){return config.researchMode==='direction'?consecutivePairs(rows,config.depth).map(r=>({...r,x:r.x.map((v,i)=>finite(v)&&finite(r.previous.x[i])?v-r.previous.x[i]:NaN)})):rows}
const nameOf=k=>featureName(k);
export function fitAdditive(train,val,bases,indices,config){
 const a=basisTarget(train,config),b=basisTarget(val,config);if(!a.length||!b.length)return null;
 const scales=trainingScales(a,bases.length),tr=statistics(a,scales),va=statistics(b,scales);
 return fitCombination(tr,va,indices,scales,config.researchMode);
}
export function fitPrepared(tr,va,scales,indices,config){return fitCombination(tr,va,indices,scales,config.researchMode)}
export function makeModel(group,method,bases,indices,fit){
 const chosen=indices.map(i=>bases[i]),keys=chosen.map(b=>group.keys[b.index]),components=chosen.map((b,i)=>({key:keys[i],name:nameOf(keys[i]),definition:featureDescription(keys[i]),coefficient:fit.coeff[i+1],latex:b.basis.latex,ztex:b.basis.ztex,complexity:b.basis.complexity,construction:b.basis.construction,inputShift:b.basis.inputShift,outputShift:b.basis.outputShift,bounds:b.basis.bounds}));
 const formula='F = '+[...(fit.coeff[0]?[String(fit.coeff[0])]:[]),...components.map((b,i)=>'('+b.coefficient+') g'+(i+1)+'('+b.key+')')].join(' + ');
 return {groupId:group.id,kind:group.kind,rule:group.rule,orientation:group.orientation,method:method.id,methodName:method.name,keys,names:keys.map(nameOf),components,formula,coeff:fit.coeff,validationRMSE:fit.validationRMSE,trainRMSE:fit.trainRMSE,validationCoverage:fit.validationCoverage,mentalCost:keys.reduce((s,k)=>s+mentalCost(k),0),complexity:components.reduce((s,c)=>s+(c.complexity||0),0)};
}
export function evaluateAdditive(model,rows,bases,indices,config){
 const predict=r=>{let v=model.coeff[0];for(let i=0;i<indices.length;i++){const x=r.x[indices[i]];if(!finite(x))return NaN;v+=model.coeff[i+1]*x}return v};
 return scoreSeries(rows,predict,config.researchMode,config.depth);
}
export async function classicMethods(game,methods,config,checkpoint,progress){
 const rows=game.positions.filter(p=>Number.isFinite(p.cp)&&p.mate==null).map(p=>({gameId:game.id,ply:p.ply,y:p.cp/100,x:[p.ply]}));
 if(rows.length<3)throw Error('La partida no tiene suficientes evaluaciones numéricas.');
 const result=[];for(const method of methods){const b=await fitBasis(method,rows,0,config,checkpoint);if(b){const predict=r=>evalSafe(b.predict,r.ply)*b.scale,metric=scoreSeries(rows,predict,config.researchMode,config.depth);result.push({method:method.id,methodName:method.name,status:'ok',keys:['ply'],names:['Número de semijugada'],formula:'F = '+b.scale+' × g(t)',components:[{key:'ply',name:'Número de semijugada',coefficient:b.scale,latex:b.latex,ztex:b.ztex,construction:b.construction,inputShift:b.inputShift,outputShift:b.outputShift,bounds:b.bounds}],complexity:b.complexity,descriptive:metric,series:rows.map(r=>({ply:r.ply,stockfish:r.y,predicted:finite(predict(r))?predict(r):null}))})}else result.push({method:method.id,methodName:method.name,status:'Sin ajuste válido',keys:['ply'],names:['Número de semijugada']});progress(method.id);await checkpoint()}
 return result;
}
