import {reference,utility} from './selection-ranking.mjs';
export function leafUtility(leaf,side,value){
 if(leaf.winner===0)return 0;
 if(leaf.winner===1||leaf.winner===-1)return side*leaf.winner*1e6;
 return utility({},side,value);
}
// Exact minimax over the supplied complete reply set; a missing value invalidates the candidate.
export function minimax(leafs,side,score){
 if(!leafs.length)return NaN;
 let worst=Infinity;
 for(const leaf of leafs){const u=leafUtility(leaf,side,score(leaf));if(!Number.isFinite(u))return NaN;if(u<worst)worst=u}
 return worst;
}
const vector=e=>[e.validation.top1,e.validation.top3,e.validation.kendall,-(e.validation.cpLoss??Infinity),-(e.mentalCost??e.complexity),-e.complexity,-(e.validation.mateMiss??0),e.validation.coverage];
export function dominates(a,b){const x=vector(a),y=vector(b);return x.every((v,i)=>v>=y[i])&&x.some((v,i)=>v>y[i])}
// Same metrics and complexity: keep a deterministic representative, never consult test.
export function paretoFront(entries){
 const unique=new Map();
 for(const e of entries){const k=JSON.stringify(vector(e));if(!unique.has(k))unique.set(k,e)}
 const front=[];
 for(const e of unique.values()){if(front.some(f=>dominates(f,e)))continue;for(let j=front.length-1;j>=0;j--)if(dominates(e,front[j]))front.splice(j,1);front.push(e)}
 return front;
}
export function pairwiseCoefficients(train,ix,seeded,seed=28411){
 const rng=seeded(seed),pairs=[];
 for(const p of train){
  const cs=p.candidates,order=cs.map((c,j)=>({j,y:reference(c,p.side)})).sort((a,b)=>b.y-a.y||a.j-b.j);
  for(let j=0;j<Math.min(8,cs.length*2);j++){
   const a=j<4?order[0].j:Math.floor(rng()*cs.length),b=Math.floor(rng()*cs.length);
   if(a===b)continue;const y=Math.sign(reference(cs[a],p.side)-reference(cs[b],p.side));if(!y)continue;
   const x=ix.map(k=>p.side*(cs[a].proxy.z[k]-cs[b].proxy.z[k])*y);
   if(x.every(v=>Number.isFinite(v)&&Math.abs(v)<1e100))pairs.push(x);
  }
 }
 if(pairs.length<50)return null;
 const scale=ix.map((_,j)=>Math.sqrt(pairs.reduce((s,r)=>s+r[j]*r[j],0)/pairs.length)||1),w=ix.map(()=>0);
 for(let epoch=0;epoch<24;epoch++){
  const grad=w.map(()=>0);
  for(const p of pairs){let dot=0;for(let j=0;j<w.length;j++)dot+=w[j]*p[j]/scale[j];const f=1/(1+Math.exp(Math.max(-40,Math.min(40,dot))));for(let j=0;j<w.length;j++)grad[j]+=f*p[j]/scale[j]}
  for(let j=0;j<w.length;j++)w[j]+=.5*(grad[j]/pairs.length-.01*w[j]);
 }
 const coeff=w.map((v,j)=>Number((v/scale[j]).toPrecision(3)));
 return coeff.every(Number.isFinite)&&coeff.some(v=>v!==0)?coeff:null;
}
