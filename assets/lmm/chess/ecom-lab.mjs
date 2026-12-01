import {matrixMentalVector,MENTAL_MATRIX_CATALOG} from './mental-matrix.mjs';
import {vectorV2,scoreVector} from './ecom-v2.mjs';
import {PANEL,depthRanking,staticValue} from './depth-search.mjs';
import {rankScores,positionMetrics,summarize,reference} from './selection-ranking.mjs';
import {leafUtility,paretoFront} from './selection-h2.mjs';
import {seeded} from './research-core.mjs';
export const V={p:1,n:3,b:3.25,r:5,q:9},TERMS=(keys,coeff)=>keys.map((key,i)=>({key,a:coeff[i],form:'linear'}));
const rational=[-4,-3,-2,-1,-.75,-.5,-1/3,-.25,-.1875,-.125,-1/12,-.0625,0,.0625,1/12,.125,.1875,.25,1/3,.5,.75,1,2,3,4];
const costs={...Object.fromEntries(MENTAL_MATRIX_CATALOG.map(x=>[x.id,x.cost])),x13:1,x23:5,y23:6,x21:5,y21:5,y8:4,y25:2,y26:3,y17:2,y18:3,x20:2,y3:2,y14:1,y27:3,y16:3,y6:8,mp:1,mn:1,mb:1,mr:1,mq:1,sp:3,sn:3,sb:3,sr:3,sq:3,sk:3};
export const keysOf=m=>[...new Set(m.terms.flatMap(t=>[t.key,...(t.other?[t.other]:[]),...(t.form==='phase'?['x20']:[])]))].sort();
export function mk(id,terms,family='linear',extra={}){
 const ts=terms.filter(t=>t.a!==0).map(t=>({...t}));
 const keys=keysOf({terms:ts}),mentalCost=keys.reduce((s,k)=>s+(costs[k]||4),0)+ts.reduce((s,t)=>s+(t.form==='linear'?1:4)+(Number.isInteger(t.a)?0:rational.some(a=>Math.abs(a-t.a)<1e-8)?1:3),0);
 return {id,name:id,kind:'lab',family,terms:ts,keys,complexity:keys.length,mentalCost,formula:ts.map(t=>'('+t.a+') '+t.key+(t.form==='linear'?'':':'+t.form+JSON.stringify(Object.fromEntries(Object.entries(t).filter(([k])=>!['key','a','form'].includes(k)))))).join(' + '),...extra};
}
export function frozen(tunes){
 const ref=PANEL.find(m=>m.id==='ecom-h2-2');
 return [mk('F1',TERMS(ref.keys,ref.coeff),'frozen'),...tunes.map((t,i)=>mk('F'+(i+2),t.result.model.terms,'frozen'))];
}
export function featureVector(board,keys){
 const zs=keys.filter(k=>k.startsWith('z')),old=keys.filter(k=>!/^m[pnbrq]$/.test(k)&&!k.startsWith('z')),f=old.length?vectorV2(board,old):{};
 if(zs.length)Object.assign(f,matrixMentalVector(board,zs));
 if(keys.some(k=>/^m[pnbrq]$/.test(k))){
  const m={mp:0,mn:0,mb:0,mr:0,mq:0};
  for(const p of board.board().flat())if(p&&p.type!=='k')m['m'+p.type]+=p.color==='w'?1:-1;
  for(const k of keys)if(k in m)f[k]=m[k];
 }
 return f;
}
export function evaluator(m,cache=new Map(),sharedKeys=null){
 const keys=sharedKeys||m.keys,prefix=keys.join(',')+':';
 return board=>{const k=prefix+board.fen().split(' ').slice(0,4).join(' ');let f=cache.get(k);if(!f){f=featureVector(board,keys);if(cache.size>=30000)cache.clear();cache.set(k,f)}return scoreVector(f,m)};
}
export function normalized(m,id=m.id){const a=m.terms.find(t=>t.key==='x13'&&t.form==='linear')?.a||1;return mk(id,m.terms.map(t=>({...t,a:t.a/a})),m.family)}
export function ablations(panel){return panel.flatMap(m=>m.terms.map((t,i)=>mk(m.id+'-omit-'+t.key,m.terms.filter((_,j)=>i!==j),'ablation',{parent:m.id,omitted:t.key})))}
const nearest=x=>rational.reduce((a,b)=>Math.abs(b-x)<Math.abs(a-x)?b:a);
const terms=(k,a)=>TERMS(k,a);
export function candidates(panel){
 const norm=panel.map(m=>normalized(m)),base=norm[1],f4=norm[3],all=[...panel,mk('material',terms(['x13'],[1]),'control')];
 for(const m of norm)all.push(mk(m.id+'-rational',m.terms.map(t=>({...t,a:nearest(t.a)})),'mental'));
 // Value of pieces: pawn stays 1. Coefficients on individual counts replace x13 only.
 for(const [i,v] of [[0,[1,3,3.25,5,9]],[1,[1,3,3,5,9]],[2,[1,3.25,3.5,5,9]],[3,[1,3,3.5,5.25,9.5]],[4,[1,2.75,3.25,5.5,9.5]],[5,[1,3.5,3.5,4.75,8.75]]])
  all.push(mk('material-weights-'+i,[...terms(['mp','mn','mb','mr','mq'],v),...base.terms.filter(t=>t.key!=='x13')],'material'));
 // Phase modulation of piece values, with fixed pawn anchor.
 all.push(mk('material-phase',[...terms(['mp','mn','mb','mr','mq'],[1,3.25,3.25,4.75,9]),...base.terms.filter(t=>t.key!=='x13')].map(t=>['mn','mb','mr','mq'].includes(t.key)?{...t,form:'phase',end:{mn:.9,mb:1.1,mr:1.12,mq:1.05}[t.key]}:t),'material'));
 for(const [i,w] of [[0,[1,1,1,1,1,1]],[1,[1,2,2,1.5,.5,.5]],[2,[.5,3,3,1,.5,0]],[3,[1,1.5,1.5,2,1,.5]],[4,[1,2,1,1,.5,1]],[5,[1,1,2,1.5,.75,.5]]]){
  all.push(mk('mobility-weights-'+i,[...base.terms.filter(t=>!['y23','x23'].includes(t.key)),...terms(['sp','sn','sb','sr','sq','sk'],w.map(x=>x/16))],'mobility'));
 }
 const rng=seeded(99137);
 for(let i=0;i<12;i++){
  const w=[1,2,2,1.5,.5,.5].map(x=>Math.round(Math.max(0,x+(rng()-.5)*2)*4)/4);
  all.push(mk('mobility-sample-'+i,[...base.terms.filter(t=>!['y23','x23'].includes(t.key)),...terms(['sp','sn','sb','sr','sq','sk'],w.map(x=>x/16))],'mobility'));
  const v=[1,...[3,3.25,5,9].map(x=>Math.round((x+(rng()-.5)*1.5)*4)/4)];
  all.push(mk('material-sample-'+i,[...terms(['mp','mn','mb','mr','mq'],v),...base.terms.filter(t=>t.key!=='x13')],'material'));
 }
 all.push(mk('opening',[...terms(['x13','x23','y3','y14'],[1,.125,.25,-.25])],'opening'),
 mk('middle',f4.terms,'middle'),mk('tactical',terms(['x13','x23','y21','y8','y6'],[1,.0625,-.25,.25,.5]),'tactical'),
 mk('end',terms(['x13','x23','y27','y16','y25'],[1,.0625,.25,.25,.125]),'end'),
 mk('phase', [...terms(['x13','x23','y21'],[1,.125,-.25]),{key:'y14',a:-.25,form:'phase',end:0},{key:'y27',a:.1,form:'phase',end:4},{key:'y16',a:.125,form:'phase',end:4}],'phase'));
 for(const f of ['quadratic','rational','interaction'])all.push(mk('nonlinear-'+f,[...base.terms.filter(t=>t.key!=='y23'),{key:'y23',a:.125,form:f,scale:16,...(f==='interaction'?{other:'x13'}:{})}],'nonlinear'));
 for(const [i,w] of [[0,[.25,.25,.25,.25]],[1,[.5,.25,0,.25]],[2,[0,.5,.25,.25]],[3,[0,.25,.25,.5]]]){
  // Static blend of normalized functions; consolidate identical linear terms.
  const map=new Map();norm.forEach((m,j)=>m.terms.forEach(t=>{const k=JSON.stringify({...t,a:0});map.set(k,(map.get(k)||0)+w[j]*t.a)}));
  all.push(mk('ensemble-'+i,[...map].map(([k,a])=>({...JSON.parse(k),a})),'ensemble'));
 }
 // Bounded coordinate grid on frozen functions, and refitted ablations.
 for(const m of [...norm,...ablations(norm)]){
  if(m.family==='ablation')all.push(m);
  for(const [i,t] of m.terms.entries())for(const f of [.75,1.25]){
   if(t.key==='x13')continue;
   all.push(mk(m.id+'-refit-'+i+'-'+f,m.terms.map((x,j)=>({...x,a:j===i?Number((x.a*f).toPrecision(5)):x.a})),m.family==='ablation'?'refit-ablation':'refit',{parent:m.parent||m.id,omitted:m.omitted||null}));
  }
 }
 return [...new Map(all.map(m=>[m.id,m])).values()];
}
export function objective(m,mode='balanced'){
 if(mode==='top1')return m.top1;
 if(mode==='loss')return -(m.cpLoss??1000)-100*(m.mateMiss??0);
 return m.top1+.2*m.top3+.1*m.kendall-.0005*(m.cpLoss??400)-.1*(m.mateMiss??0);
}
export function profile(m){const n=m.complexity;return n<=2?'I':n<=4?'II':n<=7?'III':n<=10?'IV':n<=12?'V':'COM'}
const sq=i=>'abcdefgh'[i&7]+(8-(i>>4)),uci=m=>sq(m.from)+sq(m.to)+(m.promotion||''),key=b=>b.fen().split(' ').slice(0,4).join(' ');
export function makeRoot(board,counts,id='game'){
 return {id,side:board.turn()==='w'?1:-1,candidates:board._moves().map(m=>({uci:uci(m)})).sort((a,b)=>a.uci.localeCompare(b.uci)),replay:{board,counts}};
}
export function runSearch(p,m,h,budget=100000,opts={}){
 return depthRanking(p.replay.board,p.replay.counts,opts.moves||p.candidates.map(c=>c.uci),m,h,budget,{evaluate:evaluator(m,opts.cache||new Map(),opts.keys),quiescence:opts.q||0,allowSubset:!!opts.moves,extended:h>5,deadline:opts.deadline});
}
export function scoresAt(p,r,h){return r.completed.filter(x=>x.depth<=h).at(-1)?.scores||p.candidates.map(()=>NaN)}
export function encodedRoot(p,keys){
 const {board,counts}=p.replay,initial=board.fen(),c=new Map(counts),side=p.side,cache=new Map();
 const leaf=()=>{const k=key(board),ms=board._moves();let winner=null;if(!ms.length)winner=board.isCheck()?(board.turn()==='w'?-1:1):0;else if((c.get(k)||0)>=5||Number(board.fen().split(' ')[4])>=150||board.isInsufficientMaterial())winner=0;
  if(winner!==null)return {winner,z:null};
  let z=cache.get(k);if(!z){const f=featureVector(board,keys);z=keys.map(k=>f[k]);if(z.some(x=>!Number.isFinite(x)))throw Error('Invalid feature');cache.set(k,z)}return {winner:null,z};
 };
 const push=m=>{board._makeMove(m);const k=key(board);c.set(k,(c.get(k)||0)+1);return k},pop=k=>{const n=c.get(k);if(n===1)c.delete(k);else c.set(k,n-1);board._undoMove()};
 const moves=new Map(board._moves().map(m=>[uci(m),m]));
 const children=p.candidates.map(a=>{const m=moves.get(a.uci);if(!m)throw Error('Illegal root');const k=push(m);try{const child=leaf(),replies=[];if(child.winner!==null)replies.push(child);else for(const r of board._moves()){const k=push(r);try{replies.push(leaf())}finally{pop(k)}}return {...a,child,replies}}finally{pop(k)}});
 if(board.fen()!==initial||c.size!==counts.size||[...counts].some(([k,v])=>c.get(k)!==v))throw Error('Board corruption');
 return {...p,replay:undefined,candidates:children,phase:featureVector(board,['x20']).x20};
}
export function compiled(m,keys){
 const idx=new Map(keys.map((k,i)=>[k,i])),ts=m.terms.map(t=>({...t,i:idx.get(t.key),j:idx.get(t.other),phase:idx.get('x20')}));
 return z=>{let s=0;for(const t of ts){let v=z[t.i];if(t.form==='quadratic')v=v*Math.abs(v)/(t.scale||1);else if(t.form==='rational')v=v/(1+Math.abs(v)/(t.scale||1));else if(t.form==='interaction')v=v*Math.abs(z[t.j])/(t.scale||1);else if(t.form==='phase')v=v*(z[t.phase]+(1-z[t.phase])*(t.end??1));s+=t.a*v}return s};
}
export function predictEncoded(p,fn,h){
 return p.candidates.map(c=>{let v=Infinity;for(const l of h===1?[c.child]:c.replies){const u=leafUtility(l,p.side,l.winner===null?fn(l.z):0);v=Math.min(v,u)}return v});
}
export function evaluateEncoded(rows,m,keys,h){const fn=compiled(m,keys);return summarize(rows,p=>predictEncoded(p,fn,h))}
export function chooseByPhase(p,models){if(p.phase>=.8)return models.opening;if(p.phase<.35)return models.end;return models.middle}
export function rankConsensus(lists){const rs=lists.map(rankScores);return rs[0].map((_,i)=>rs.reduce((s,r)=>s+r[i],0)/rs.length)}
export function cascade(p,panel,budget=100000,depth=6){
 // Total node cap across stages, no full-depth scores are asserted for eliminated moves.
 let ids=p.candidates.map(c=>c.uci),spent=0,stages=[],rank=ids.slice();
 for(const [h,n,m] of [[1,10,panel[1]],[2,5,panel[1]],[4,2,panel[3]],[depth,1,panel[3]]]){
  if(spent>=budget||ids.length<=1)break;
  const left=budget-spent,per=Math.max(1,Math.floor(left/h));
  const r=runSearch(p,m,h,per,{moves:ids,q:0});
  const used=r.attempts.reduce((s,x)=>s+x.nodes,0);spent+=used;
  if(!r.achieved){stages.push({h,achieved:0,used,retained:ids.slice()});break}
  const s=r.completed.at(-1).scores;
  const ordered=ids.map((id,i)=>({id,v:s[i]})).sort((a,b)=>b.v-a.v||a.id.localeCompare(b.id)).map(x=>x.id);
  rank=[...ordered,...rank.filter(id=>!ids.includes(id))];
  ids=ordered.slice(0,n);stages.push({h,achieved:r.achieved,used,retained:ids.slice()});
 }
 return {nodes:spent,stages,ranking:p.candidates.map(c=>rank.length-rank.indexOf(c.uci))};
}
export function pairedInterval(rows,a,b,seed=28411){const ds=rows.map(p=>positionMetrics(p,a(p),false).top1-positionMetrics(p,b(p),false).top1),rng=seeded(seed),boot=Array.from({length:2000},()=>ds.reduce(s=>s+ds[Math.floor(rng()*ds.length)],0)/ds.length).sort((a,b)=>a-b);return {difference:ds.reduce((s,x)=>s+x,0)/ds.length,ci95:[boot[50],boot[1949]]}}
