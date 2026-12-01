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

test('Positive-domain methods support signed evaluation via train-only translations',async()=>{
 const rows=Array.from({length:24},(_,i)=>({gameId:'a',ply:i,y:i/8-2,x:[i-12]}));
 for(const id of ['exponential','logarithmic','power']){
 const b=await fitBasis(METHODS.find(m=>m.id===id),rows,0,{researchMode:'module',depth:1,iterations:2});assert.ok(b,id);
 assert.ok(rows.every(r=>Number.isFinite(b.predict(r.x[0]))),id);
 }
});
test('Every original method is attempted on a real official corpus game',async()=>{
 const {readFile}=await import('node:fs/promises');
 const root=new URL('../assets/lmm/chess/corpus/',import.meta.url),m=JSON.parse(await readFile(new URL('manifest.json',root),'utf8'));
 const game=JSON.parse(await readFile(new URL('games/'+m.games[0].id+'.json',root),'utf8'));
 const r=await classicMethods(game,METHODS,{researchMode:'direction',depth:1,iterations:2},async()=>{},()=>{});
 assert.equal(r.length,47);assert.equal(new Set(r.map(x=>x.method)).size,47);assert.ok(r.filter(x=>x.status==='ok').length>=20);
 console.log('REAL_LMM_METHODS',JSON.stringify({game:game.id,valid:r.filter(x=>x.status==='ok').length,invalid:r.filter(x=>x.status!=='ok').map(x=>x.method)}));
});
test('Worker integrates universal and descriptive approaches at depth one',async()=>{
 const {readFile}=await import('node:fs/promises');
 const root=new URL('../assets/lmm/chess/corpus/',import.meta.url),m=JSON.parse(await readFile(new URL('manifest.json',root),'utf8'));
 const games=await Promise.all(m.games.filter(x=>x.group==='gm').slice(0,12).map(async g=>JSON.parse(await readFile(new URL('games/'+g.id+'.json',root),'utf8'))));
 let result,error;globalThis.self={postMessage(d){if(d.type==='result')result=d.result;if(d.type==='error')error=d.message}};
 try{await import('../assets/lmm/chess/lmm-approximation-worker.mjs');await self.onmessage({data:{type:'run',games,selectedGame:games[0],config:{researchMode:'direction',depth:1,line:'both',scope:'variables',perspective:'signed',maxVariables:2,methods:['linear'],iterations:1}}});
 assert.ok(result,error);assert.equal(result.groups.length,1);assert.equal(result.classic.length,1);assert.ok(result.groups[0].methods[0].orders.some(o=>o.best?.metrics?.test?.n>0));assert.equal(result.config.depth,1);
 console.log('REAL_LMM_UNIVERSAL',JSON.stringify({games:result.totalGames,combinations:result.tested,best:result.groups[0].methods[0].orders.map(o=>({k:o.k,keys:o.best?.keys,validation:o.best?.metrics?.validation?.shapeError,test:o.best?.metrics?.test?.shapeError}))}));
 }finally{delete globalThis.self}
});
