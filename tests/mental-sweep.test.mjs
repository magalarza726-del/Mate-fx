import test from 'node:test';
import assert from 'node:assert/strict';
import {combinations,choose,groupsFor,trainingScales,statistics,subsetStats,fitCombination,loss,evaluateSweep,predictSweep,redundant,featuresFor} from '../assets/lmm/chess/mental-sweep.mjs';
import {Chess} from '../assets/lmm/chess/research-core.mjs';
test('Exact unordered combinations and all matrix orientations plus E-COM',()=>{
 assert.equal([...combinations(17,3)].length,680);assert.equal(choose(23,3),1771);
 assert.equal(groupsFor().length,19);assert.equal(groupsFor('matrix','signed').length,9);assert.equal(groupsFor('variables').length,1);
 assert.equal(groupsFor().reduce((s,g)=>s+[1,2,3].reduce((a,k)=>a+choose(g.keys.length,k),0),0),18297);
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

import {consecutivePairs,differenceRows,directionMetrics,normalizedError} from '../assets/lmm/chess/mental-sweep.mjs';
test('Direction never connects games, mates or filtered gaps',()=>{
 const rows=[{gameId:'a',ply:0,y:0,x:[0]},{gameId:'a',ply:1,y:2,x:[4]},{gameId:'a',ply:3,y:5,x:[6]},{gameId:'a',ply:4,y:4,x:[4]},{gameId:'b',ply:5,y:10,x:[20]},{gameId:'b',ply:6,y:11,x:[NaN]}];
 const d=differenceRows(rows);assert.deepEqual(d.map(r=>[r.gameId,r.ply,r.y]),[['a',1,2],['a',4,-1],['b',6,1]]);assert.deepEqual(d.slice(0,2).map(r=>r.x[0]),[4,-2]);assert.ok(Number.isNaN(d[2].x[0]));
 const m=directionMetrics({keys:['a'],coeff:[0,.5]},d,['a']);assert.equal(m.featureCoverage,2/3);assert.ok(Math.abs(m.shapeError-Math.sqrt(1/6))<1e-9);
});
test('Direction coefficients are calibrated in training; zero intercept, correct magnitude and sign',()=>{
 const rows=Array.from({length:100},(_,i)=>({gameId:'a',ply:i,y:3+i%7*.5,x:[2*(3+i%7*.5)+20]}));
 const d=differenceRows(rows),sc=trainingScales(d,1),s=statistics(d,sc),m=fitCombination(s,s,[0],sc,'direction');
 assert.deepEqual(m.coeff,[0,.5]);assert.ok(m.validationRMSE<1e-6);
 const v=directionMetrics({keys:['a'],coeff:m.coeff},d,['a']);assert.ok(v.shapeError<1e-9);assert.ok(Math.abs(v.cosine-1)<1e-9);assert.equal(v.directionAccuracy,1);
 const inverse=directionMetrics({keys:['a'],coeff:[0,-.5]},d,['a']);assert.ok(Math.abs(inverse.shapeError-2)<1e-9);assert.ok(inverse.cosine<-.99);
 assert.equal(normalizedError(2,2),1);
});

test('Depth two uses contiguous own move plus reply, never bridges excluded positions',()=>{const r=[{gameId:'a',ply:0,y:1,x:[2]},{gameId:'a',ply:1,y:3,x:[4]},{gameId:'a',ply:2,y:2,x:[6]},{gameId:'a',ply:4,y:9,x:[7]},{gameId:'a',ply:5,y:8,x:[9]},{gameId:'b',ply:6,y:4,x:[2]},{gameId:'b',ply:7,y:5,x:[1]},{gameId:'b',ply:8,y:9,x:[3]}];assert.deepEqual(differenceRows(r,2).map(x=>[x.gameId,x.ply,x.y,x.x[0]]),[['a',2,1,4],['b',8,5,1]]);assert.equal(differenceRows(r).length,5)});
