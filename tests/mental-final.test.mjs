import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess,seeded} from '../assets/lmm/chess/research-core.mjs';
import {mentalValue} from '../assets/lmm/chess/mental-selective.mjs';
import {Incremental,finalSearch,MODELS,PROFILES,LIMITS} from '../assets/lmm/chess/mental-final.mjs';
test('incremental maps are exact through moves, jumps, castling, EP, promotion, model switching',()=>{
 const rng=seeded(721),inc=new Incremental(),positions=[new Chess(),new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'),new Chess('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1'),new Chess('4k3/P7/8/8/8/8/7p/4K3 w - - 0 1')];
 for(const b of positions)for(let n=0;n<100;n++){
  for(const m of MODELS.filter(m=>m!=='F11-F12'))assert.equal(inc.evaluate(b,m),mentalValue(b,m),m+' '+b.fen());
  const ms=b.moves();if(!ms.length||b.isGameOver())break;b.move(ms[Math.floor(rng()*ms.length)]);
 }
});
test('strict caps, legal choices, board/history integrity for every profile and both budgets',()=>{
 const b=new Chess(),fen=b.fen(),counts=new Map([[fen.split(' ').slice(0,4).join(' '),1]]);
 for(const model of MODELS)for(const [unit,bs] of Object.entries(LIMITS))for(const budget of bs)for(const profile of PROFILES){
  const r=finalSearch(b,counts,{model,unit,budget,profile},9);assert.equal(b.fen(),fen);assert.equal(counts.size,1);assert.ok(b.moves({verbose:true}).some(m=>m.from+m.to+(m.promotion||'')===r.uci));
  assert.ok((unit==='evaluations'?r.evaluations:r.effort)<=budget);assert.ok(r.ranking.every(x=>r.shortlist.includes(x.uci)));
 }
});
test('mate and exact score with and without incremental updates, cache and alpha beta',()=>{
 const b=new Chess('7k/8/5KQ1/8/8/8/8/8 w - - 0 1'),k=b.fen().split(' ').slice(0,4).join(' '),c=new Map([[k,1]]);
 for(const options of [{},{incremental:false,cache:false,alphaBeta:false}]){const r=finalSearch(b,c,{model:'F11',unit:'evaluations',budget:200,profile:'q3',options},7);assert.ok(r.score>=999990);const t=new Chess(b.fen());t.move({from:r.uci.slice(0,2),to:r.uci.slice(2,4)});assert.ok(t.isCheckmate())}
});
