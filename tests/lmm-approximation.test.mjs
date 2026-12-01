import test from 'node:test';
import assert from 'node:assert/strict';
import {METHODS,curvePoints,fitBasis,scoreSeries,classicMethods,fitAdditive,projectBasis} from '../assets/lmm/chess/lmm-approximation.mjs';
test('All 47 original methods are available; duplicate inputs and gaps are explicit',()=>{
 assert.equal(METHODS.length,47);assert.deepEqual(curvePoints([[1,2],[1,4],[2,5]]),[[1,3],[2,5]]);
 const r=[{gameId:'a',ply:0,y:0,x:[0]},{gameId:'a',ply:1,y:1,x:[2]},{gameId:'a',ply:2,y:3,x:[6]},{gameId:'a',ply:4,y:0,x:[0]}];
 const m=scoreSeries(r,x=>x.x[0]/2,'direction',2);assert.equal(m.n,1);assert.equal(m.shapeError,0);
});
test('Original LMM linear fit can become a current-position basis for both modes',async()=>{
 const rows=Array.from({length:30},(_,i)=>({gameId:'a',ply:i,y:2*i+1,x:[i]}));
 for(const researchMode of ['module','direction']){
 const c={researchMode,depth:1,iterations:1},b=await fitBasis(METHODS.find(m=>m.id==='linear'),rows,0,c);assert.ok(b);
 const x=projectBasis(rows,[{index:0,basis:b}]);const model=fitAdditive(x,x,[b],[0],c);assert.equal(model.status,'ok');assert.ok(model.validationRMSE<.01);
 }
});
test('Classical methods preserve descriptive status and selected-game series',async()=>{
 const game={id:'a',positions:Array.from({length:15},(_,i)=>({ply:i,cp:i*100,mate:null}))};
 const r=await classicMethods(game,METHODS.filter(m=>['linear','polynomial'].includes(m.id)),{researchMode:'direction',depth:2,iterations:1},async()=>{},()=>{});
 assert.equal(r.length,2);assert.ok(r.every(x=>x.status==='ok'&&x.descriptive.n===13&&x.series.length===15));
});
