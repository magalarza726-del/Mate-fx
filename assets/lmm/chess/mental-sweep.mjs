import {MATRIX_RULES,PROPERTIES,VARIABLES,MULTIVARIATE_PARAMETERS,matrices,matrixPair,allProperties,chessVariables,metrics,splitGames,partitionPositions} from './research-core.mjs';
export const RULE_NAMES={material:'Material',control:'Control de casillas',combined:'Material + control',mobility:'Movilidad',threats:'Amenazas de captura',protection:'Protección',kingDistance:'Distancia al rey rival',kingMobility:'Movilidad del rey',territory:'Control territorial'};
const propNames={determinant:'Determinante',rank:'Rango',trace:'Traza (suma de la diagonal)',frobenius:'Norma de Frobenius',condition:'Número de condición',pseudoDeterminant:'Pseudodeterminante',lambdaMax:'Radio espectral aproximado',sigmaMinPositive:'Valor singular mínimo positivo',sigmaMax:'Valor singular máximo'};
export function featureName(k){return propNames[k]||(/^sigma[1-8]$/.test(k)?'Valor singular '+k.slice(5):MULTIVARIATE_PARAMETERS.find(x=>x.id===k)?.name||({K:'Energía cinética',U:'Energía potencial',E:'Energía total (K+U)'}[k])||k)}
export function featureDescription(k){const descriptions={determinant:'Determinante de la matriz 8 × 8.',rank:'Número de filas o columnas linealmente independientes.',trace:'Suma de las ocho entradas de la diagonal principal.',frobenius:'Raíz cuadrada de la suma de los cuadrados de las 64 entradas.',condition:'Cociente entre el mayor y el menor valor singular positivo; indefinido cuando no hay valores positivos.',pseudoDeterminant:'Producto de los valores singulares positivos según la convención de OmegaZero.',lambdaMax:'Estimación del radio espectral mediante el algoritmo de OmegaZero.',sigmaMax:'Mayor valor singular.',sigmaMinPositive:'Menor valor singular positivo.',K:'Diferencia de energía cinética entre blancas y negras según OmegaZero.',U:'Diferencia de energía potencial entre blancas y negras según OmegaZero.',E:'Diferencia de energía total entre blancas y negras; E = K + U.'};return MULTIVARIATE_PARAMETERS.find(x=>x.id===k)?.description||descriptions[k]||(/^sigma[1-8]$/.test(k)?'Valor singular en orden descendente, posición '+k.slice(5)+'.':featureName(k))}
export function mentalCost(k){if(k==='trace'||['x3','x7','x10','x12','x13','x14','x15','x17','x19'].includes(k))return 1;if(['rank','frobenius','x2','x6','x8','x9','x11','x16','x18','x20','x24'].includes(k))return 2;if(['x1','x4','x5','x21','x22','x23','K','U','E'].includes(k))return 3;return 4}
export function* combinations(n,k,start=0,prefix=[]){if(!k){yield prefix;return}for(let i=start;i<=n-k;i++)yield* combinations(n,k-1,i+1,[...prefix,i])}
export function choose(n,k){let v=1;for(let i=1;i<=k;i++)v=v*(n-i+1)/i;return Math.round(v)}
export function groupsFor(scope='both',perspective='both'){
 const groups=[];if(scope!=='variables')for(const rule of MATRIX_RULES)for(const orientation of perspective==='both'?['signed','difference']:[perspective==='difference'?'difference':'signed'])groups.push({id:rule+':'+orientation,kind:'matrix',rule,orientation,keys:PROPERTIES});
 if(scope!=='matrix')groups.push({id:'ecom',kind:'variables',keys:VARIABLES});return groups;
}
export function featuresFor(fen,g){
 if(g.kind==='variables')return chessVariables(fen,true);
 if(g.orientation==='difference'){const {white,black}=matrixPair(fen,g.rule),w=allProperties(white),b=allProperties(black);return Object.fromEntries(g.keys.map(k=>[k,w[k]-b[k]]))}
 return allProperties(matrices(fen,g.rule));
}
export function partitionAllGames(games){const groups=splitGames(games),rows=partitionPositions(groups);return {groups,rows}}
const finite=x=>Number.isFinite(x)&&Math.abs(x)<1e120;
export function trainingScales(rows,n){
 return Array.from({length:n},(_,j)=>{let max=0;for(const r of rows){const x=r.x[j];if(finite(x))max=Math.max(max,Math.abs(x))}if(!max)return 1;let s=0,count=0;for(const r of rows){const x=r.x[j];if(finite(x)){s+=(x/max)**2;count++}}return max*Math.sqrt(s/Math.max(1,count))||1})
}
function blank(p){return {n:0,y2:0,xy:new Float64Array(p),xx:new Float64Array(p*p)}}
export function statistics(rows,scales){
 const n=scales.length,p=n+1,blocks=new Map();let y2=0;
 for(const row of rows){let mask=0;const x=new Float64Array(p);x[0]=1;const inds=[0];
  for(let i=0;i<n;i++){const v=row.x[i];if(finite(v)&&finite(v/scales[i])){mask|=1<<i;x[i+1]=v/scales[i];inds.push(i+1)}}
  let b=blocks.get(mask);if(!b){b=blank(p);blocks.set(mask,b)}b.n++;b.y2+=row.y*row.y;y2+=row.y*row.y;
  for(const i of inds){b.xy[i]+=x[i]*row.y;for(const j of inds)b.xx[i*p+j]+=x[i]*x[j]}
 }return {n:rows.length,y2,blocks,p};
}
export function subsetStats(stats,indices){
 const mask=indices.reduce((m,i)=>m|(1<<i),0),ix=[0,...indices.map(i=>i+1)],p=ix.length,o=blank(p);
 for(const [k,b] of stats.blocks){if((k&mask)!==mask)continue;o.n+=b.n;o.y2+=b.y2;for(let i=0;i<p;i++){o.xy[i]+=b.xy[ix[i]];for(let j=0;j<p;j++)o.xx[i*p+j]+=b.xx[ix[i]*stats.p+ix[j]]}}
 return {...o,total:stats.n,allY2:stats.y2,p};
}
function solve(s,intercept){const ids=Array.from({length:s.p},(_,i)=>i).slice(intercept?0:1),n=ids.length;
 const a=ids.map(i=>[...ids.map(j=>s.xx[i*s.p+j]),s.xy[i]]);
 for(let i=0;i<n;i++){let k=i;for(let j=i+1;j<n;j++)if(Math.abs(a[j][i])>Math.abs(a[k][i]))k=j;[a[i],a[k]]=[a[k],a[i]];const q=a[i][i];if(!Number.isFinite(q)||Math.abs(q)<1e-9*Math.max(1,s.n))return null;for(let j=i;j<=n;j++)a[i][j]/=q;for(let k=0;k<n;k++)if(k!==i){const f=a[k][i];for(let j=i;j<=n;j++)a[k][j]-=f*a[i][j]}}
 const coeff=a.map(r=>r[n]);return intercept?coeff:[0,...coeff];
}
// Missing properties are explicitly assigned a neutral prediction (zero), not silently removed from RMSE.
export function loss(s,c){let e=s.y2;for(let i=0;i<c.length;i++){e-=2*c[i]*s.xy[i];for(let j=0;j<c.length;j++)e+=c[i]*c[j]*s.xx[i*s.p+j]}return Math.max(0,e)+Math.max(0,s.allY2-s.y2)}
function grid(v){if(!Number.isFinite(v)||v===0)return [];const a=Math.abs(v),exp=Math.floor(Math.log10(a)),out=[];for(let e=Math.max(-15,exp-1);e<=Math.min(6,exp+1);e++)for(const m of [1,2,2.5,5]){const x=Number((Math.sign(v)*m*10**e).toPrecision(3));if(Math.abs(x)<=1e6)out.push(x)}return [...new Set(out)].sort((a,b)=>Math.abs(a-v)-Math.abs(b-v)).slice(0,4)}
export function fitCombination(train,val,indices,scales,mode='module'){
 const t=subsetStats(train,indices),v=subsetStats(val,indices);if(t.n<=indices.length+1||v.n<1||t.n/t.total<.9||v.n/v.total<.9)return {status:'cobertura insuficiente',trainCoverage:t.n/t.total,validationCoverage:v.n/v.total};
 let best=null;const s=[1,...indices.map(i=>scales[i])];
 for(const intercept of mode==='direction'?[false]:[false,true]){
  const fit=solve(t,intercept);if(!fit)continue;
  const raw=fit.map((x,i)=>x/s[i]);const grids=raw.map((x,i)=>i===0?(intercept?[0,Math.round(x*4)/4,Math.floor(x*4)/4,Math.ceil(x*4)/4]:[0]):grid(x));
  if(grids.some(a=>!a.length))continue;
  const norm=c=>c.map((x,i)=>x*s[i]);let coeff=grids.map(a=>a[0]);
  for(let pass=0;pass<3;pass++)for(let i=0;i<coeff.length;i++){let score=Infinity,bestValue=coeff[i];for(const q of grids[i]){coeff[i]=q;const e=loss(t,norm(coeff));if(e<score){score=e;bestValue=q}}coeff[i]=bestValue}
  if(coeff.slice(1).some(x=>!x)||!coeff.every(Number.isFinite))continue;
  const n=norm(coeff),rmse=Math.sqrt(loss(v,n)/v.total),trainRMSE=Math.sqrt(loss(t,n)/t.total);
  if(Number.isFinite(rmse)&&(!best||rmse<best.validationRMSE-1e-12||Math.abs(rmse-best.validationRMSE)<=1e-12&&coeff[0]===0))best={status:'ok',coeff,validationRMSE:rmse,trainRMSE,trainCoverage:t.n/t.total,validationCoverage:v.n/v.total};
 }return best||{status:'constante, colineal o coeficiente nulo',trainCoverage:t.n/t.total,validationCoverage:v.n/v.total};
}
export function expression(keys,coeff,group){const name=k=>group.kind==='matrix'?(group.orientation==='difference'?'Δ':'')+({determinant:'det',trace:'tr',frobenius:'normF',lambdaMax:'rho'}[k]||k)+'(A)':k;let s=coeff[0]?String(coeff[0]):'';for(let i=0;i<keys.length;i++){const v=coeff[i+1],a=Math.abs(v),term=(a===1?'':a+' × ')+name(keys[i]);s+=(s?(v<0?' − ':' + '):v<0?'−':'')+term}return 'S = '+(s||'0')}
export function predictSweep(model,features){let v=model.coeff[0];for(let i=0;i<model.keys.length;i++){const x=features[model.keys[i]];if(!finite(x))return null;v+=model.coeff[i+1]*x}return finite(v)?v:null}
export function evaluateSweep(model,rows,keys){let valid=0;const ix=model.keys.map(k=>keys.indexOf(k)),predict=r=>{let v=model.coeff[0];for(let i=0;i<ix.length;i++){const x=r.x[ix[i]];if(!finite(x))return 0;v+=model.coeff[i+1]*x}if(!finite(v))return 0;valid++;return v};const m=metrics(rows,predict);return {...m,featureCoverage:valid/rows.length}}
export function redundant(keys){return keys.includes('sigma1')&&keys.includes('sigmaMax')||['K','U','E'].every(k=>keys.includes(k))}
export function mentalComplexity(keys,coeff){return keys.reduce((s,k)=>s+mentalCost(k),0)+coeff.slice(1).reduce((s,v)=>s+(Math.abs(v)===1?0:1)+(Math.abs(v)<.01||Math.abs(v)>100?2:0),0)+(coeff[0]?1:0)}
export function compare(a,b){return a.validationRMSE-b.validationRMSE||a.mentalCost-b.mentalCost||a.formula.localeCompare(b.formula)}

export const researchMode=m=>m==='direction'?'direction':'module';
export const modeName=m=>researchMode(m)==='direction'?'Dirección de Stockfish':'Módulo de Stockfish';
// Only consecutive half-moves of the same game, after filtering mates and shared FENs.
export const normalizeDepth=h=>Number(h)===2?2:1;
export function consecutivePairs(rows,depth=1){
 const h=normalizeDepth(depth),out=[];let window=[];
 for(const r of rows){
  const prev=window.at(-1);
  if(!Number.isInteger(r.ply)||!Number.isFinite(r.y)){window=[];continue}
  if(prev&&(prev.gameId!==r.gameId||r.ply!==prev.ply+1))window=[];
  window.push(r);if(window.length>h+1)window.shift();
  if(window.length===h+1){const previous=window[0];out.push({...r,y:r.y-previous.y,previous})}
 }return out;
}
export function differenceRows(rows,depth=1){return consecutivePairs(rows,depth).map(r=>({...r,x:r.x.map((x,i)=>finite(x)&&finite(r.previous.x[i])?x-r.previous.x[i]:NaN)}))}
export function normalizedError(rmse,reference){return Number.isFinite(rmse)&&reference>0?rmse/reference:null}
export function directionMetrics(model,rows,keys){
 const ix=model.keys.map(k=>keys.indexOf(k)),actual=[],pred=[];let valid=0,sign=0,nonzero=0,nonzeroSign=0,flat=0,flatHit=0,yy=0,pp=0,yp=0;
 for(const r of rows){let p=0,ok=true;for(let i=0;i<ix.length;i++){const x=r.x[ix[i]];if(!finite(x)){ok=false;break}p+=model.coeff[i+1]*x}
 if(!finite(p))ok=false;if(ok)valid++;else p=0;
 const y=r.y;actual.push(y);pred.push(p);yy+=y*y;pp+=p*p;yp+=y*p;
 // A tenth of a pawn is the explicit deadband for directional agreement.
 const bucket=x=>Math.abs(x)<=.1?0:Math.sign(x),a=bucket(y),b=bucket(p);
 sign+=Number(a===b);if(a){nonzero++;nonzeroSign+=Number(a===b)}else{flat++;flatHit+=Number(!b)}
 }
 let j=0;const result=metrics(rows,()=>pred[j++],true);
 return {...result,featureCoverage:rows.length?valid/rows.length:0,shapeError:yy?Math.sqrt(actual.reduce((s,y,i)=>s+(y-pred[i])**2,0)/yy):null,cosine:yy&&pp?yp/Math.sqrt(yy*pp):null,directionAccuracy:rows.length?sign/rows.length:null,nonzeroDirectionAccuracy:nonzero?nonzeroSign/nonzero:null,flatAccuracy:flat?flatHit/flat:null,deadband:.1,nonzeroCount:nonzero,flatCount:flat};
}
