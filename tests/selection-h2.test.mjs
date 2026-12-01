import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess,chessVariables,MULTIVARIATE_PARAMETERS} from '../assets/lmm/chess/research-core.mjs';
import {evaluateParameters} from '../assets/lmm/chess/omega/core/multivariateChess.js';
import {minimax,leafUtility,paretoFront,dominates} from '../assets/lmm/chess/selection-h2.mjs';
test('four new variables are finite, symmetric and preserve old ids',()=>{
 assert.equal(MULTIVARIATE_PARAMETERS.length,24);assert.equal(MULTIVARIATE_PARAMETERS[8].id,'x9');
 const f=new Chess().fen(),x=chessVariables(f);for(const k of ['x21','x22','x23','x24'])assert.equal(x[k],0,k);
 const w=evaluateParameters(f,'w');assert.equal(w.x23,20);assert.equal(w.x24,0);
});
test('attacker deficit and cheap attacker capture pressure',()=>{
 const f='4k3/8/8/3p4/4Q3/8/8/4K3 b - - 0 1';
 const w=evaluateParameters(f,'w'),b=evaluateParameters(f,'b');assert.equal(w.x9,9);assert.equal(w.x21,9);assert.equal(b.x22,8);
});
test('minimax considers all replies and both colors, terminal outcomes exact',()=>{
 const ls=[{v:7},{v:-3},{v:1}];assert.equal(minimax(ls,1,l=>l.v),-3);assert.equal(minimax(ls,-1,l=>l.v),-7);
 assert.equal(minimax([{winner:0},{v:2}],1,l=>l.v),0);assert.equal(minimax([{winner:-1},{v:2}],1,l=>l.v),-1e6);
 assert.equal(leafUtility({winner:1},-1,NaN),-1e6);assert.ok(Number.isNaN(minimax([{v:1},{v:NaN}],1,l=>l.v)));
});
test('Pareto front uses validation and complexity, not test',()=>{
 const e=(t,c,loss)=>({validation:{top1:t,top3:t,kendall:t,cpLoss:loss,coverage:1,mateMiss:0},complexity:c,mentalCost:c});
 const a=e(.3,2,20),b=e(.2,3,30),c=e(.4,5,10);assert.ok(dominates(a,b));assert.deepEqual(paretoFront([b,a,c]),[a,c]);
});
