import {Chess} from './omega/vendor/chess.js';
import {buildPositionMatrix,algebraicProperties,identityMatrix,matrixAdd,matrixScale,matrixMultiply,matrixPower,determinant,matrixRank,frobeniusNorm,singularValues,spectralRadiusEstimate,buildTimelineFromPgn} from './omega/core/algebraicChess.js';
import {MULTIVARIATE_PARAMETERS,evaluateParameters} from './omega/core/multivariateChess.js';
import {analyzeEnergyPosition} from './omega/core/energyChess.js';
export {MULTIVARIATE_PARAMETERS,buildTimelineFromPgn,Chess};
export const MATRIX_RULES=['material','control','combined','mobility','threats','protection','kingDistance','kingMobility','territory'];
export const PROPERTIES=['determinant','rank','trace','frobenius','condition','pseudoDeterminant','lambdaMax','sigmaMinPositive','sigmaMax',...Array.from({length:8},(_,i)=>'sigma'+(i+1))];
export const VARIABLES=[...MULTIVARIATE_PARAMETERS.map(x=>x.id),'K','U','E'];
const V={p:1,n:3,b:3.25,r:5,q:9,k:4}, files='abcdefgh';
const zero=()=>Array.from({length:8},()=>Array(8).fill(0));
const pos=s=>[8-Number(s[1]),files.indexOf(s[0])];
const add=(m,s,v)=>{const [r,c]=pos(s);if(r>=0&&r<8&&c>=0&&c<8)m[r][c]+=v};
export function normalizeWeights(weights={}){const out={};for(const k of MATRIX_RULES){const v=Number(weights[k]??0);if(!Number.isFinite(v)||Math.abs(v)>100)throw Error('Peso matricial inválido: '+k);if(v!==0)out[k]=v}if(!Object.keys(out).length)throw Error('Selecciona al menos un peso distinto de cero.');return out}
export function matrices(fen,rule='combined',side=null,weights=null){
 if(rule==='custom'){let A=zero();for(const [k,v] of Object.entries(normalizeWeights(weights||{})))A=matrixAdd(A,matrixScale(matrices(fen,k,side),v));return A}
 if(!MATRIX_RULES.includes(rule))throw Error('Regla matricial desconocida');
 if(['material','control','combined'].includes(rule)){const built=buildPositionMatrix(fen,side?{color:side}:{});const A=built[rule==='combined'?'matrix':rule];return side==='b'?matrixScale(A,-1):A}
 const chess=new Chess(fen),m=zero(),pieces=chess.board().flat().filter(Boolean);
 if(rule==='kingDistance'){for(const p of pieces){if(side&&p.color!==side)continue;const k=pieces.find(q=>q.type==='k'&&q.color!==p.color);const [r,c]=pos(p.square),[a,b]=pos(k.square);add(m,p.square,(side||p.color==='w'?1:-1)*Math.max(Math.abs(r-a),Math.abs(c-b)));}return m}
 const dirs={n:[[1,2],[1,-2],[-1,2],[-1,-2],[2,1],[2,-1],[-2,1],[-2,-1]],b:[[1,1],[1,-1],[-1,1],[-1,-1]],r:[[1,0],[-1,0],[0,1],[0,-1]]};dirs.q=[...dirs.b,...dirs.r];dirs.k=dirs.q;
 for(const p of pieces){
  if(side&&p.color!==side)continue;
  const sign=side||p.color==='w'?1:-1,[r,c]=pos(p.square),d=p.color==='w'?-1:1;
  if(rule==='kingMobility'&&p.type!=='k')continue;
  if(rule==='kingMobility'||rule==='mobility'){
   // Legal for side to move; the other side uses a hypothetical turn, with en passant cleared.
   const parts=fen.split(' ');if(parts[1]!==p.color){parts[1]=p.color;parts[3]='-'}
   let moves=[];try{moves=new Chess(parts.join(' ')).moves({square:p.square,verbose:true})}catch{}
   for(const s of new Set(moves.map(v=>v.to)))add(m,s,sign);
   continue;
  }
  for(const [dr,dc] of p.type==='p'?[[d,1],[d,-1]]:dirs[p.type]){
   for(let k=1;k<=('brq'.includes(p.type)?7:1);k++){const a=r+dr*k,b=c+dc*k;if(a<0||a>7||b<0||b>7)break;const s=files[b]+(8-a),q=chess.get(s);
    if(rule==='threats'&&q&&q.color!==p.color&&q.type!=='k')add(m,s,sign*V[q.type]);
    if(rule==='protection'&&q&&q.color===p.color)add(m,s,sign);
    if(rule==='territory'&&(p.color==='w'?a<4:a>=4))add(m,s,sign);
    if(q)break;
   }
  }
 }
 return m;
}
export function property(A,key){
 switch(key){
 case 'determinant':return determinant(A);
 case 'rank':return matrixRank(A);
 case 'trace':return A.reduce((s,r,i)=>s+r[i],0);
 case 'frobenius':return frobeniusNorm(A);
 case 'lambdaMax':return spectralRadiusEstimate(A,48);
 default:{const sv=singularValues(A),active=sv.filter(v=>v>Math.max(1e-8,8*Number.EPSILON*10)*(sv[0]||1));
 if(key==='condition')return active.length?active[0]/active.at(-1):Infinity;
 if(key==='pseudoDeterminant')return active.length?Math.exp(active.reduce((a,b)=>a+Math.log(b),0)):0;
 if(key==='sigmaMinPositive')return active.at(-1)||0;
 if(key==='sigmaMax')return active[0]||0;
 if(/^sigma[1-8]$/.test(key))return sv[Number(key.slice(5))-1];
 throw Error('Propiedad desconocida '+key)}
 }
}
export function chessVariables(fen,energy=false){
 const w=evaluateParameters(fen,'w'),b=evaluateParameters(fen,'b'),diff={};
 for(const {id} of MULTIVARIATE_PARAMETERS)diff[id]=id==='x20'?w[id]:id==='x13'?w[id]:w[id]-b[id];
 if(energy)Object.assign(diff,analyzeEnergyPosition(fen).delta);
 return diff;
}
export function allProperties(matrix){const a=algebraicProperties(matrix);return Object.fromEntries(PROPERTIES.map(k=>[k,/^sigma[1-8]$/.test(k)?a.singularValues[Number(k.slice(5))-1]:a[k]]))}
export function inspect(fen,rule,weights){const matrix=matrices(fen,rule,null,weights);return {matrix,properties:allProperties(matrix),variables:chessVariables(fen,true)}}
export function matrixPair(fen,rule,weights){return {white:matrices(fen,rule,'w',weights),black:matrices(fen,rule,'b',weights)}}
function differenceProperties(w,b){const x=allProperties(w),y=allProperties(b);return Object.fromEntries(PROPERTIES.map(k=>[k,x[k]-y[k]]))}
function rowProperty(row,model,terms=null){const transform=A=>terms?transformed(A,terms):A;if(row.pair)return property(transform(row.pair.white),model.property)-property(transform(row.pair.black),model.property);return row.matrix?property(transform(row.matrix),model.property):NaN}
export function seeded(seed=28411){let a=seed>>>0;return()=>{a+=0x6D2B79F5;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296}}
export const SPLIT_SEED=28411;
export function splitGames(games,seed=SPLIT_SEED){
 const rng=seeded(seed),out={train:[],validation:[],test:[]};
 const groups=new Map();for(const g of games){const key=g.group||'unknown';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(g)}
 for(const group of groups.values()){const a=group.slice().sort((a,b)=>a.id.localeCompare(b.id));for(let i=a.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[a[i],a[j]]=[a[j],a[i]]}
 let train=Math.floor(a.length*70/100),val=Math.floor(a.length*85/100)-train;
 if(a.length>=3){train=Math.max(1,Math.min(a.length-2,train));val=Math.max(1,Math.min(a.length-train-1,val))}
 out.train.push(...a.slice(0,train));out.validation.push(...a.slice(train,train+val));out.test.push(...a.slice(train+val))}
 return out;
}
const keyFen=fen=>fen.split(' ').slice(0,4).join(' ');
export function partitionPositions(groups){
 const seen=new Set(),out={};for(const k of ['train','validation','test']){
 const rows=[];const local=new Set();
 for(const g of groups[k])for(const p of g.positions||[]){
  if(!Number.isFinite(p.cp)||p.mate!==null&&p.mate!==undefined)continue;
  const key=keyFen(p.fen);if(seen.has(key))continue;
  local.add(key);rows.push({...p,y:p.cp/100,gameId:g.id});
 }
 for(const key of local)seen.add(key);out[k]=rows}
 return out;
}
export function sample(rows,n){if(rows.length<=n)return rows.slice();return Array.from({length:n},(_,i)=>rows[Math.floor(i*(rows.length-1)/Math.max(1,n-1))])}
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
function ranks(a){const sorted=a.map((v,i)=>({v,i})).sort((a,b)=>a.v-b.v),r=Array(a.length);for(let i=0;i<sorted.length;){let j=i+1;while(j<sorted.length&&sorted[j].v===sorted[i].v)j++;for(let k=i;k<j;k++)r[sorted[k].i]=(i+j+1)/2;i=j}return r}
function correlation(a,b){const x=mean(a),y=mean(b);let c=0,d=0,e=0;for(let i=0;i<a.length;i++){const p=a[i]-x,q=b[i]-y;c+=p*q;d+=p*p;e+=q*q}return d&&e?c/Math.sqrt(d*e):null}
export function metrics(rows,predict,extended=false){
 if(!rows.length)return null;
 const y=[],p=[];let ae=0,se=0,max=0,sign=0;
 for(const r of rows){let v;try{v=predict(r)}catch{continue}if(!Number.isFinite(v)||Math.abs(v)>1e12)continue;const e=Math.abs(r.y-v);ae+=e;se+=e*e;max=Math.max(max,e);sign+=Number(Math.sign(r.y)===Math.sign(v));y.push(r.y);p.push(v)}
 if(!y.length)return null;const avg=mean(y),sst=y.reduce((s,v)=>s+(v-avg)**2,0);
 return {n:y.length,total:rows.length,coverage:y.length/rows.length,mae:ae/y.length,rmse:Math.sqrt(se/y.length),max,r2:sst?1-se/sst:null,sign:sign/y.length,...(extended?{pearson:correlation(y,p),spearman:correlation(ranks(y),ranks(p))}:{})};
}
export function prepare(rows,config){
 const energy=config.variables?.some(k=>['K','U','E'].includes(k));
 return rows.map(r=>{try{
  if(config.mode==='variables')return {...r,features:chessVariables(r.fen,energy)};
  const base=config.orientation==='difference'?{pair:matrixPair(r.fen,config.rule,config.weights)}:{matrix:matrices(r.fen,config.rule,null,config.weights)};
  return config.mode==='property'?{...r,features:{[config.property]:rowProperty(base,config)}}:{...r,...base};
 }catch{return r}});
}
const bases={linear:x=>x,square:x=>x*x,cube:x=>x*x*x,log:x=>Math.sign(x)*Math.log1p(Math.abs(x)),sqrt:x=>Math.sign(x)*Math.sqrt(Math.abs(x)),tanh:x=>Math.tanh(x),sin:x=>Math.sin(x),exp:x=>Math.exp(Math.max(-20,Math.min(20,x)))};
const rnd=(r,a)=>a[Math.floor(r()*a.length)];
const round=(v,d)=>Number(v.toFixed(d));
function solve(A,b){const n=b.length,m=A.map((r,i)=>[...r,b[i]]);for(let i=0;i<n;i++){let k=i;for(let j=i+1;j<n;j++)if(Math.abs(m[j][i])>Math.abs(m[k][i]))k=j;[m[i],m[k]]=[m[k],m[i]];const d=m[i][i];if(Math.abs(d)<1e-12)return null;for(let j=i;j<=n;j++)m[i][j]/=d;for(let k=0;k<n;k++)if(k!==i){const q=m[k][i];for(let j=i;j<=n;j++)m[k][j]-=q*m[i][j]}}return m.map(r=>r[n])}
// Coefficient estimation uses the same loss family as the search objective.
// MAE uses bounded IRLS (an approximation to least absolute deviations).
export function fitCoefficients(rows,features,config){
 const vals=rows.map(r=>[r.y,features(r)]);if(vals.some(r=>!Number.isFinite(r[0])||!r[1].every(Number.isFinite)))return null;
 const n=vals[0]?.[1].length;if(!n||vals.length<=n)return null;
 const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
 const solveWeighted=weights=>{
  const A=Array.from({length:n},()=>Array(n).fill(0)),b=Array(n).fill(0);
  for(let k=0;k<vals.length;k++){const [y,x]=vals[k],w=weights?weights[k]:1;for(let i=0;i<n;i++){b[i]+=w*x[i]*y;for(let j=0;j<n;j++)A[i][j]+=w*x[i]*x[j]}}
  for(let i=0;i<n;i++)A[i][i]+=1e-7;
  return solve(A,b);
 };
 let coeff=solveWeighted(null);if(!coeff)return null;
 const loss=q=>vals.reduce((s,[y,x])=>s+Math.abs(y-dot(q,x)),0)/vals.length;
 if(config.objective==='mae'){
  let best=coeff,bestLoss=loss(coeff);
  for(let i=0;i<12;i++){
   const eps=Math.max(1e-5,.05*Math.pow(.5,i));
   const weights=vals.map(([y,x])=>1/Math.max(eps,Math.abs(y-dot(coeff,x))));
   const next=solveWeighted(weights);if(!next||next.some(v=>!Number.isFinite(v)))break;
   const l=loss(next);if(l<bestLoss){best=next;bestLoss=l}
   const change=Math.max(...next.map((v,j)=>Math.abs(v-coeff[j])));coeff=next;if(change<1e-8)break;
  }coeff=best;
 }
 const q=coeff.map(v=>round(v,config.decimals));return q.every(v=>Number.isFinite(v)&&Math.abs(v)<=config.magnitude)?q:null;
}
const fit=fitCoefficients;
function transformed(A,terms){let B=matrixScale(identityMatrix(8),0);for(const t of terms)B=matrixAdd(B,matrixScale(t.power===0?identityMatrix(8):matrixPower(A,t.power),t.coef));return B}
function scalarTerm(r,t){const x=r.features?.[t.key];if(!Number.isFinite(x))return NaN;return bases[t.kind](x/t.scale)}
export function predict(model,r){
 if(model.mode==='transform')return model.coeff[0]+model.coeff[1]*rowProperty(r,model,model.terms)/model.scale;
 const features=model.terms.map(t=>scalarTerm(r,t));if(model.composition==='product')return model.coeff[0]+model.coeff[1]*features.reduce((a,b)=>a*b,1);
 return model.coeff[0]+features.reduce((a,b,i)=>a+model.coeff[i+1]*b,0);
}
export function candidate(train,config,rng,iteration,elite){
 const mode=config.mode,dec=config.decimals,direction=config.researchMode==='direction';
 if(mode==='transform'){
  const powers=[...new Set(Array.from({length:1+Math.floor(rng()*config.terms)},()=>Math.floor(rng()*4)))];
  const terms=iteration===0?[{power:1,coef:1}]:config.generational&&elite&&rng()<.5?elite.terms.map(t=>({...t,coef:round(t.coef*(.7+.6*rng()),dec)})):powers.map(power=>({power,coef:round((rng()*4-2)||1,dec)}));
  if(!terms.some(t=>t.coef&&t.power))return null;
  const v=train.map(r=>rowProperty(r,config,terms)-(direction?rowProperty(r.previous,config,terms):0));if(v.some(x=>!Number.isFinite(x)))return null;
  const scale=Math.max(1,...v.map(Math.abs)),map=new Map(train.map((r,i)=>[r,v[i]/scale]));
  const coeff=fit(train,r=>[direction?0:1,map.get(r)],config);return coeff?{mode,terms,property:config.property,rule:config.rule,weights:config.weights,orientation:config.orientation,coeff,scale}:null;
 }
 const keys=mode==='property'?[config.property]:config.variables;
 const terms=iteration===0?[{key:keys.includes('x13')?'x13':keys[0],kind:config.families.includes('linear')?'linear':config.families[0]}]:config.generational&&elite&&rng()<.4?elite.terms.map(t=>({...t,kind:rnd(rng,config.families)})):Array.from({length:1+Math.floor(rng()*config.terms)},()=>({key:rnd(rng,keys),kind:rnd(rng,config.families)}));
 const unique=[...new Map(terms.map(t=>[t.key+':'+t.kind,t])).values()].map(t=>({...t,scale:Math.max(1,...train.flatMap(r=>direction?[Math.abs(r.features?.[t.key]??NaN),Math.abs(r.previous?.features?.[t.key]??NaN)]:[Math.abs(r.features?.[t.key]??NaN)]))}));
 const composition=config.composition;
 const design=r=>{const f=unique.map(t=>scalarTerm(r,t));return composition==='product'?[1,f.reduce((a,b)=>a*b,1)]:[1,...f]};
 const coeff=fit(train,r=>{const a=design(r);return direction?a.map((x,i)=>x-design(r.previous)[i]):a},config);
 return coeff?{mode,terms:unique,coeff,composition,rule:config.rule,weights:config.weights,orientation:config.orientation,property:config.property}:null;
}
export function formula(m){const target=m.orientation==='difference'?'Δ'+m.property:m.property;if(m.mode==='transform')return 'F(A) = '+m.terms.map(t=>t.coef+'·'+(t.power===0?'I':'A^'+t.power)).join(' + ')+'; S = '+m.coeff[0]+' + '+m.coeff[1]+'·'+target+'(F(A))/'+m.scale;
 const t=m.terms.map(t=>t.kind+'('+(m.mode==='property'?target:t.key)+'/'+t.scale+')');
 return 'S = '+m.coeff[0]+' + '+(m.composition==='product'?m.coeff[1]+'·'+t.join('·'):t.map((s,i)=>m.coeff[i+1]+'·'+s).join(' + '))}
export function transformedSeries(model,rows){if(model.mode!=='transform')return [];
 return rows.map(r=>{const properties=r.pair?differenceProperties(transformed(r.pair.white,model.terms),transformed(r.pair.black,model.terms)):allProperties(transformed(r.matrix,model.terms));return {ply:r.ply,cp:r.cp,predicted:predict(model,r),properties}})}
export function normalizeConfig(c={}){
 const mode=['property','transform','variables'].includes(c.mode)?c.mode:'property';
 const variables=[...new Set((c.variables||VARIABLES).filter(k=>VARIABLES.includes(k)))];
 if(variables.includes('K')&&variables.includes('U')&&variables.includes('E'))variables.splice(variables.indexOf('E'),1);
 const families=[...new Set((c.families||Object.keys(bases)).filter(k=>Object.hasOwn(bases,k)))];
 const cap=(n,d,a,b)=>Math.max(a,Math.min(b,Math.trunc(Number(n)||d)));
 return {mode,researchMode:c.researchMode==='direction'?'direction':'module',depth:c.researchMode==='direction'&&Number(c.depth)===2?2:1,orientation:c.orientation==='difference'?'difference':'signed',rule:c.rule==='custom'?'custom':MATRIX_RULES.includes(c.rule)?c.rule:'combined',weights:c.rule==='custom'?normalizeWeights(c.weights):null,property:PROPERTIES.includes(c.property)?c.property:'trace',variables:variables.length?variables:['x13'],families:families.length?families:['linear'],iterations:cap(c.iterations,1000,1,10000),terms:cap(c.terms,3,1,3),splitSeed:SPLIT_SEED,decimals:Number.isInteger(+c.decimals)?Math.max(0,Math.min(6,+c.decimals)):3,magnitude:cap(c.magnitude,9999,1,999999),seed:cap(c.seed,28411,1,2147483647),generational:c.generational!==false,composition:c.composition==='product'?'product':'sum',objective:c.researchMode==='direction'||c.objective==='rmse'?'rmse':'mae'};
}

/** Métricas de referencia: constante 0, media de entrenamiento y material simple. */
export function baselines(train,rows){
 const avg=mean(train.map(r=>r.y)),sorted=train.map(r=>r.y).sort((a,b)=>a-b),mid=Math.floor(sorted.length/2),med=sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;return {zero:metrics(rows,()=>0,true),trainMean:metrics(rows,()=>avg,true),trainMedian:metrics(rows,()=>med,true),
 material:metrics(rows,r=>{const weights={p:1,n:3,b:3.25,r:5,q:9,k:0},value=f=>new Chess(f).board().flat().filter(Boolean).reduce((s,p)=>s+(p.color==='w'?1:-1)*weights[p.type],0);return value(r.fen)-(r.previous?value(r.previous.fen):0)},true)};
}
export function modelSeries(model,game){
 const rows=prepare(game.positions.map(p=>({...p,y:Number.isFinite(p.cp)?p.cp/100:null})),model.mode==='variables'?{...model,variables:model.terms.map(t=>t.key)}:model);
 return {series:rows.map(r=>{let predicted=null;try{const v=predict(model,r);if(Number.isFinite(v))predicted=v}catch{}return {ply:r.ply,cp:r.cp,mate:r.mate,predicted}}),
 transformed:model.mode==='transform'?transformedSeries(model,rows.filter(r=>r.matrix||r.pair)):[]};
}

export const MODEL_VERSION=1;
export function validateModel(input){
 const m=input?.model||input;
 if(!m||!['property','transform','variables'].includes(m.mode)||!Array.isArray(m.terms)||m.terms.length<1||m.terms.length>3||!Array.isArray(m.coeff)||m.coeff.some(x=>!Number.isFinite(x)||Math.abs(x)>1e6))throw Error('Modelo LMM inválido');
 if(m.mode!=='variables'&&(!PROPERTIES.includes(m.property)||!['custom',...MATRIX_RULES].includes(m.rule)||!['signed','difference',undefined].includes(m.orientation)))throw Error('Propiedad o matriz no admitida');
 if(m.rule==='custom')normalizeWeights(m.weights);
 if(m.mode==='transform'){if(m.coeff.length!==2||!Number.isFinite(m.scale)||m.scale<=0||m.terms.some(t=>!Number.isInteger(t.power)||t.power<0||t.power>3||!Number.isFinite(t.coef)||Math.abs(t.coef)>1e6))throw Error('Transformación no admitida')}
 else{if(!['sum','product'].includes(m.composition)||m.coeff.length!==(m.composition==='product'?2:m.terms.length+1)||m.terms.some(t=>!(m.mode==='variables'?VARIABLES.includes(t.key):t.key===m.property)||!Object.hasOwn(bases,t.kind)||!Number.isFinite(t.scale)||t.scale<=0))throw Error('Términos no admitidos')}
 return m;
}
export function evaluateModelFen(input,fen){const m=validateModel(input);const row=prepare([{fen}],m.mode==='variables'?{...m,variables:m.terms.map(t=>t.key)}:m)[0];const v=predict(m,row);if(!Number.isFinite(v)||Math.abs(v)>1e12)throw Error('Modelo no finito para esta posición');return v}
export function chooseModelMove(chess,input){const m=validateModel(input),side=chess.turn(),moves=chess.moves({verbose:true});let best=null;
 for(const move of moves){chess.move({from:move.from,to:move.to,promotion:move.promotion});let score;try{score=chess.isCheckmate()?(side==='w'?1e14:-1e14):chess.isDraw()?0:evaluateModelFen(m,chess.fen())}catch{score=null}finally{chess.undo()}
 if(score===null)continue;const utility=side==='w'?score:-score;if(!best||utility>best.utility)best={from:move.from,to:move.to,promotion:move.promotion,san:move.san,score,utility}}
 if(!best&&moves.length)throw Error('Ninguna jugada legal recibió evaluación válida');return best}

/** Macro metrics weight complete games equally, not individual positions. */
export function gameMetrics(rows,predictor){
 const groups=new Map();for(const row of rows){if(!groups.has(row.gameId))groups.set(row.gameId,[]);groups.get(row.gameId).push(row)}
 const games=[...groups].map(([id,rs])=>({id,...metrics(rs,predictor,true)}));
 const valid=games.filter(g=>Number.isFinite(g.mae));
 return {games:games.length,coveredGames:valid.length,macroMAE:valid.length?mean(valid.map(g=>g.mae)):null,macroRMSE:valid.length?mean(valid.map(g=>g.rmse)):null,worstGameMAE:valid.length?Math.max(...valid.map(g=>g.mae)):null,details:games};
}

export function prepareTarget(rows,config){if(config.researchMode!=='direction')return prepare(rows,config);const a=prepare(rows,config),b=prepare(rows.map(r=>r.previous),config);return a.map((r,i)=>({...r,previous:b[i]}))}
export function predictTarget(model,r,config){return predict(model,r)-(config.researchMode==='direction'?predict(model,r.previous):0)}
