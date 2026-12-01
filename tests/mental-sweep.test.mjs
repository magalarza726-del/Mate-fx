import test from 'node:test';
import assert from 'node:assert/strict';
import {combinations,choose,groupsFor,trainingScales,statistics,subsetStats,fitCombination,loss,evaluateSweep,predictSweep,redundant,featuresFor} from '../assets/lmm/chess/mental-sweep.mjs';
import {Chess} from '../assets/lmm/chess/research-core.mjs';
test('Exact unordered combinations and all matrix orientations plus E-COM',()=>{
 assert.equal([...combinations(17,3)].length,680);assert.equal(choose(23,3),1771);
 assert.equal(groupsFor().length,19);assert.equal(groupsFor('matrix','signed').length,9);assert.equal(groupsFor('variables').length,1);
 assert.equal(groupsFor().reduce((s,g)=>s+[1,2,3].reduce((a,k)=>a+choose(g.keys.length,k),0),0),17041);
 assert.ok(redundant(['K','U','E']));assert.ok(!redundant(['K','E']));assert.ok(redundant(['sigma1','sigmaMax']));
});
test('Universal exact affine model, train-only scaling, simple coefficients',()=>{
 const rows=Array.from({length:200},(_,i)=>{const x=[i%13-6,Math.floor(i/13)%11-5];return {x,y:.5*x[0]-2*x[1]+.25}});
 const train=rows.slice(0,130),val=rows.slice(130),sc=trainingScales(train,2),t=statistics(train,sc),v=statistics(val,sc);
 const m=fitCombination(t,v,[0,1],sc);assert.equal(m.status,'ok');assert.deepEqual(m.coeff,[.25,.5,-2]);assert.ok(m.validationRMSE<1e-6);
 assert.equal(predictSweep({keys:['a','b'],coeff:m.coeff},{a:2,b:1}),-.75);
 assert.ok(evaluateSweep({keys:['a','b'],coeff:m.coeff},val,['a','b']).mae<1e-9);
});
test('Missing properties penalized against zero baseline, coverage explicit',()=>{
 const rows=Array.from({length:100},(_,i)=>({x:[i===99?Infinity:i],y:i}));
 const sc=trainingScales(rows,1),s=statistics(rows,sc),m=fitCombination(s,s,[0],sc);
 assert.equal(m.validationCoverage,.99);assert.ok(Math.abs(m.validationRMSE-9.9)<1e-8);
 const r=evaluateSweep({keys:['a'],coeff:[0,1]},rows,['a']);assert.equal(r.featureCoverage,.99);assert.ok(Math.abs(r.rmse-9.9)<1e-8);
});
test('Real chess position extraction exposes all feature identifiers',()=>{
 const fen=new Chess().fen();for(const g of groupsFor()){const x=featuresFor(fen,g);assert.ok(g.keys.every(k=>Object.hasOwn(x,k)),g.id)}
});
