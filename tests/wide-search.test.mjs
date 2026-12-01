import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from '../assets/lmm/chess/research-core.mjs';
import {PANEL,staticValue,depthRanking} from '../assets/lmm/chess/depth-search.mjs';
import {WIDE_KEYS,wideVector,innerSplit,nextSets,WIDE_CONFIG} from '../assets/lmm/chess/wide-search.mjs';
test('24 signed features, existing evaluator exact parity and hybrid 7-variable evaluation',()=>{
 const board=new Chess('4k3/8/8/3p4/4Q3/8/8/4K3 b - - 0 1'),x=wideVector(board);
 assert.equal(WIDE_KEYS.length,24);assert.ok(x.every(Number.isFinite));assert.ok(!WIDE_KEYS.includes('x20'));
 for(const m of PANEL.filter(m=>m.kind==='ecom'))assert.ok(Math.abs(staticValue(board,m)-m.keys.reduce((s,k,i)=>s+m.coeff[i]*x[WIDE_KEYS.indexOf(k)],0))<1e-10);
 const keys=['x13','x23','x21','x9','x3','x16','frobeniusMaterial'],coeff=[1,.1,-.3,-.2,.1,.1,.2],model={kind:'ecom',keys,coeff};
 assert.ok(Math.abs(staticValue(board,model)-keys.reduce((s,k,i)=>s+coeff[i]*x[WIDE_KEYS.indexOf(k)],0))<1e-10);
 const moves=board.moves({verbose:true}).map(m=>m.from+m.to+(m.promotion||'')),history=new Map([[board.fen().split(' ').slice(0,4).join(' '),1]]);
 const r=depthRanking(board,history,moves,model,2,100000);assert.equal(r.achieved,2);assert.equal(r.completed[1].scores.length,moves.length);
});
test('beam expansions unique, up to seven distinct variables',()=>{
 let beam=[];for(let k=1;k<=7;k++){const s=nextSets(beam,24,k);assert.ok(s.length);assert.equal(new Set(s.map(x=>x.join(','))).size,s.length);assert.ok(s.every(x=>x.length===k&&new Set(x).size===k));beam=s.slice(0,3)}
 assert.equal(WIDE_CONFIG.maxVariables,7);
});
test('deterministic inner holdout never overlaps fit',()=>{
 const ps=Array.from({length:100},(_,i)=>({id:String(i)})),a=innerSplit(ps),b=innerSplit(ps.slice().reverse());
 assert.equal(a.fit.length,80);assert.equal(a.screen.length,20);assert.deepEqual(a,b);assert.equal(new Set([...a.fit,...a.screen].map(p=>p.id)).size,100);
});
