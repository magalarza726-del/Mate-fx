// Ranking metrics with tie-aware random tie breaking; no mate-to-centipawn conversion.
export function reference(c,side){
 if(c.mate!=null){const m=c.mate*side;return Math.sign(m)*(1e6-Math.min(9999,Math.abs(m)))}
 return c.cp*side/100;
}
export function rankScores(a){const order=a.map((v,i)=>({v,i})).sort((x,y)=>x.v-y.v),r=Array(a.length);for(let i=0;i<order.length;){let j=i+1;while(j<order.length&&order[j].v===order[i].v)j++;for(let k=i;k<j;k++)r[order[k].i]=(i+j+1)/2;i=j}return r}
function corr(a,b){const n=a.length,ma=a.reduce((s,x)=>s+x,0)/n,mb=b.reduce((s,x)=>s+x,0)/n;let xy=0,xx=0,yy=0;for(let i=0;i<n;i++){const x=a[i]-ma,y=b[i]-mb;xy+=x*y;xx+=x*x;yy+=y*y}return xx&&yy?xy/Math.sqrt(xx*yy):0}
function hitAt(y,p,k){const best=Math.max(...y),order=p.map((v,i)=>({v,i})).sort((a,b)=>b.v-a.v);let remaining=k;for(let i=0;i<order.length&&remaining>0;){let j=i+1;while(j<order.length&&order[j].v===order[i].v)j++;const n=j-i,h=order.slice(i,j).filter(x=>y[x.i]===best).length,t=Math.min(n,remaining);if(h){let miss=1;for(let l=0;l<t;l++)miss*=Math.max(0,n-h-l)/(n-l);return 1-miss}remaining-=t;i=j}return 0}
export function positionMetrics(position,prediction,extended=true){
 const y=position.candidates.map(c=>reference(c,position.side));let coverage=prediction.every(Number.isFinite);const p=coverage?prediction.map(v=>Math.round(Math.max(-1e9,Math.min(1e9,v))*1e9)/1e9):y.map(()=>0);
 const n=y.length,best=Math.max(...y),top=Math.max(...p),chosen=p.map((v,i)=>v===top?i:-1).filter(i=>i>=0);
 const bestIsMate=position.candidates[y.indexOf(best)].mate!=null,allChosenCP=chosen.every(i=>position.candidates[i].mate==null);
 const cpLoss=!bestIsMate&&allChosenCP?chosen.reduce((s,i)=>s+100*(best-y[i]),0)/chosen.length:null;
 let concordant=0,discordant=0,tieP=0,tieY=0;
 if(extended)for(let i=0;i<n;i++)for(let j=0;j<i;j++){const a=Math.sign(y[i]-y[j]),b=Math.sign(p[i]-p[j]);if(!a&&!b)continue;if(!a)tieY++;else if(!b)tieP++;else if(a===b)concordant++;else discordant++}
 const denom=Math.sqrt((concordant+discordant+tieP)*(concordant+discordant+tieY));
 return {top1:hitAt(y,p,1),top3:hitAt(y,p,3),top5:hitAt(y,p,5),cpLoss,coverage:coverage?1:0,mateBest:bestIsMate&&best>0?1:0,mateMiss:bestIsMate&&best>0?chosen.filter(i=>y[i]<1e5).length/chosen.length:0,spearman:extended?corr(rankScores(y),rankScores(p)):null,kendall:extended?(denom?(concordant-discordant)/denom:0):null};
}
export function summarize(positions,predict,extended=true){
 let sums={top1:0,top3:0,top5:0,cpLoss:0,coverage:0,spearman:0,kendall:0,mateMiss:0},cpN=0,mateN=0;
 for(const pos of positions){const m=positionMetrics(pos,predict(pos),extended);for(const k of ['top1','top3','top5','coverage','spearman','kendall'])sums[k]+=m[k]||0;if(m.cpLoss!=null){sums.cpLoss+=m.cpLoss;cpN++}mateN+=m.mateBest;sums.mateMiss+=m.mateMiss}
 const n=positions.length;if(!n)throw Error('Empty partition');
 return {...Object.fromEntries(['top1','top3','top5','coverage','spearman','kendall'].map(k=>[k,sums[k]/n])),cpLoss:cpN?sums.cpLoss/cpN:null,cpPositions:cpN,mateMiss:mateN?sums.mateMiss/mateN:null,matePositions:mateN,n};
}
export function compareRank(a,b){return b.top1-a.top1||b.top3-a.top3||a.cpLoss-b.cpLoss||b.coverage-a.coverage}
export function material(fen){const values={p:1,n:3,b:3,r:5,q:9,k:0};return [...fen.split(' ')[0]].reduce((s,c)=>s+(values[c.toLowerCase()]||0)*(c===c.toUpperCase()?1:-1),0)}
// Static H1 evaluator, terminal results handled by chess rules.
export function utility(c,side,value){if(c.terminal==='mate')return 1e6;if(c.terminal==='draw')return 0;return Number.isFinite(value)?side*Math.max(-999,Math.min(999,value)):NaN}
