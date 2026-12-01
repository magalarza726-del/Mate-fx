import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from '../assets/lmm/chess/research-core.mjs';
import {PROFILES,seeds,modelKeys,evaluateFactory,mutate,ablations,objective} from '../assets/lmm/chess/ecom-v2-study.mjs';
test('profiles and all proposed families produce finite scores, ablations are strict subsets',()=>{
 const b=new Chess();b.move('e4');
 for(const p of PROFILES)for(const m of seeds(p)){assert.ok(Number.isFinite(evaluateFactory(m)(b)),m.id);assert.ok(modelKeys(m).length<=8);for(const a of ablations(m)){assert.equal(a.terms.length,m.terms.length-1);assert.ok(Number.isFinite(evaluateFactory(a)(b)))}assert.ok(Number.isFinite(evaluateFactory(mutate(m,0,.5))(b)))}
});
test('objective penalizes lost coverage and errors',()=>{
 const a={operational:{top1:.4,top3:.6,kendall:.5,cpLoss:50,mateMiss:0},exactRate:1};
 assert.ok(objective(a)>objective({...a,exactRate:.5}));assert.ok(objective(a)>objective({...a,operational:{...a.operational,cpLoss:100}}));
});
