import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess,seeded} from '../assets/lmm/chess/research-core.mjs';
import {featureVector} from '../assets/lmm/chess/ecom-lab.mjs';
import {mentalValue,searchMental,MODELS,PROFILES,BUDGETS} from '../assets/lmm/chess/mental-selective.mjs';
test('frozen formula equivalence across 100 legal positions',()=>{
 const b=new Chess(),rng=seeded(711);
 for(let i=0;i<100;i++){
  const f=featureVector(b,['x13','y21','y23','zRook','zOverlap','zCenter','zKing']),m=f.x13,d=f.y21,s=f.y23,k=f.zKing;
  const expected=[m,m-d/16,m+s/16-d/4,m+f.zRook/4+(f.zOverlap+f.zCenter)/16+k/2,m+s/16-d/4+k/8];
  MODELS.forEach((x,j)=>assert.equal(mentalValue(b,x),expected[j],x+' '+b.fen()));
  const moves=b.moves();if(!moves.length||b.isGameOver())b.reset();else b.move(moves[Math.floor(rng()*moves.length)]);
 }
});
test('all budgets and profiles count every static evaluation and restore board',()=>{
 const b=new Chess(),fen=b.fen(),counts=new Map([[fen.split(' ').slice(0,4).join(' '),1]]);
 for(const budget of BUDGETS)for(const profile of PROFILES){const r=searchMental(b,counts,'F11',budget,profile,7);assert.ok(r.evaluations<=budget);assert.ok(r.evaluations>0);assert.ok(r.shortlist.includes(r.uci));assert.equal(b.fen(),fen);assert.ok(r.inspections>=r.screened);assert.ok(r.ranking.every(x=>r.shortlist.includes(x.uci)));}
});
test('immediate mate survives terminal search',()=>{
 const b=new Chess('7k/8/5KQ1/8/8/8/8/8 w - - 0 1'),counts=new Map([[b.fen().split(' ').slice(0,4).join(' '),1]]),r=searchMental(b,counts,'F11',200,'select3',1);b.move({from:r.uci.slice(0,2),to:r.uci.slice(2,4)});assert.ok(b.isCheckmate());
});
