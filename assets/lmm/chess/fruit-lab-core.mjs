import {sameEngine,validateScore} from './corpus-integrity.mjs';
export const MODEL_NAMES={original:'Fruit 2.1',exact:'Fruit-FX Exact',unified:'Fruit-FX Unified'};
export const MODEL_KEYS=Object.keys(MODEL_NAMES);
export function validateFruitManifest(m,official){
 if(m?.schema!=='fruitfx-results-v1'||m.config?.perspective!=='white'||!sameEngine(m.config.stockfish,official.engine)||m.config.nodes!==official.engine.nodes)throw Error('Motor, presupuesto o esquema incompatible con el corpus');
 const entries=new Map(official.games.map(g=>[g.id,g]));const ids=new Set();
 if(!Array.isArray(m.games)||!m.games.length||m.complete&&m.games.length!==official.games.length)throw Error('Manifiesto Fruit-FX incompleto');
 let n=0;
 for(const g of m.games){if(ids.has(g.id)||entries.get(g.id)?.plies!==g.plies||!/^[a-f0-9]{64}$/.test(g.sourceSha256))throw Error('Partida Fruit-FX incompatible');ids.add(g.id);n+=g.plies+1}
 if(n!==m.positions||!/^[a-f0-9]{64}$/.test(m.config.corpusManifestSha256))throw Error('Identidad Fruit-FX incorrecta');
 return m;
}
export function joinFruitGame(g,d,m){
 const entry=m.games.find(x=>x.id===g.id);
 if(!entry||d?.schema!=='fruitfx-game-v1'||d.id!==g.id||d.corpusManifestSha256!==m.config.corpusManifestSha256||d.sourceSha256!==entry.sourceSha256||d.positions?.length!==g.positions.length)throw Error('Resultado Fruit-FX no coincide con la partida');
 return g.positions.map((p,i)=>{
  const r=d.positions[i];
  if(p.ply!==r.ply||p.fen!==r.fen)throw Error('FEN o semijugada incompatible');
  for(const k of MODEL_KEYS){const s=r.scores?.[k];if(!s)throw Error('Falta un motor');validateScore(s);if(!Number.isInteger(s.nodes)||s.nodes<0||!Number.isInteger(s.depth)||s.depth<0)throw Error('Búsqueda inválida')}
  const a=r.scores.original,b=r.scores.exact;
  for(const field of ['cp','mate','staticCp','depth','nodes','move','bound'])if((a[field]??null)!==(b[field]??null))throw Error('Equivalencia Exact no verificada');
  return {...p,fruit:r.scores,trace:r.staticTrace};
 });
}
export function scoreString(s){if(!s)return '—';if(s.mate===0&&s.winner)return 'Mate '+s.winner;if(Number.isInteger(s.mate))return 'M'+(s.mate>0?'+':'')+s.mate;if(Number.isFinite(s.cp))return (s.cp/100).toFixed(2);return '—'}
export function metricsForGame(rows,key){
 const a=rows.filter(r=>Number.isFinite(r.cp)&&Number.isFinite(r.fruit[key].cp)&&!r.fruit[key].bound);
 if(!a.length)return {n:0};
 const x=a.map(r=>r.cp/100),y=a.map(r=>r.fruit[key].cp/100),d=x.map((v,i)=>Math.abs(v-y[i])).sort((a,b)=>a-b),mean=v=>v.reduce((s,n)=>s+n,0)/v.length,xx=mean(x),yy=mean(y);
 const c=x.reduce((s,v,i)=>s+(v-xx)*(y[i]-yy),0),q=x.reduce((s,v)=>s+(v-xx)**2,0)*y.reduce((s,v)=>s+(v-yy)**2,0);
 return {n:a.length,mae:mean(d),medianAE:(d[Math.floor((d.length-1)/2)]+d[Math.floor(d.length/2)])/2,rmse:Math.sqrt(mean(d.map(v=>v*v))),pearson:q?c/Math.sqrt(q):null,sign:mean(x.map((v,i)=>Number(Math.sign(v)===Math.sign(y[i]))))};
}
