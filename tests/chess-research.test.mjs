import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess,buildTimelineFromPgn,matrices,property,MATRIX_RULES,PROPERTIES,chessVariables,splitGames,partitionPositions,prepare,normalizeConfig,candidate,predict,metrics,seeded,transformedSeries,matrixPair,modelSeries,evaluateModelFen,chooseModelMove,fitCoefficients,gameMetrics} from '../assets/lmm/chess/research-core.mjs';
import {MASTER_GAMES} from '../assets/lmm/chess/omega/data/masterGames.js';
test('Pilot contains real legal PGNs without fabricated scores',()=>{
 assert.equal(MASTER_GAMES.length,13);
 for(const g of MASTER_GAMES){const p=buildTimelineFromPgn(g.pgn).positions;assert.equal(p.length,g.plies+1);assert.ok(p.every(r=>r.stockfish===null))}
});
test('Matrix dimensions and E-COM initial symmetry',()=>{
 const fen=new Chess().fen();
 for(const rule of MATRIX_RULES){const A=matrices(fen,rule);assert.equal(A.length,8);assert.ok(A.every(r=>r.length===8&&r.every(Number.isFinite)))}
 const A=matrices(fen,'combined');assert.ok(PROPERTIES.every(k=>typeof property(A,k)==='number'));
 const x=chessVariables(fen,true);assert.equal(x.x13,0);assert.equal(x.x20,1);assert.ok(Math.abs(x.E)<1e-9);
});
test('1000 games split with quotas and disjoint IDs',()=>{
 const games=Array.from({length:1000},(_,i)=>({id:String(i),group:i<700?'gm':'master'})),g=splitGames(games);
 assert.deepEqual([g.train.length,g.validation.length,g.test.length],[700,150,150]);assert.equal(g.train.filter(x=>x.group==='gm').length,490);
 assert.equal(new Set([...g.train,...g.validation,...g.test].map(x=>x.id)).size,1000);
});
test('Shared positions and mates excluded',()=>{
 const f=new Chess().fen(),p={fen:f,cp:20,mate:null};
 const g=partitionPositions({train:[{id:'a',positions:[p]}],validation:[{id:'b',positions:[p]}],test:[{id:'c',positions:[{...p,mate:3}]}]});
 assert.equal(g.train.length,1);assert.equal(g.validation.length,0);assert.equal(g.test.length,0);
});
test('Synthetic scalar fit and matrix transform',()=>{
 const c=normalizeConfig({mode:'variables',variables:['x13'],families:['linear'],terms:1,decimals:6});
 const rows=Array.from({length:15},(_,i)=>({y:2*i-3,features:{x13:i}}));const m=candidate(rows,c,seeded(),0,null);
 assert.ok(m);assert.ok(metrics(rows,r=>predict(m,r),true).mae<1e-5);
 const f=new Chess(),states=[];for(const san of ['e4','e5','Nf3','Nc6','Bb5','a6','Bxc6','dxc6']){f.move(san);states.push({fen:f.fen(),y:states.length,ply:states.length,cp:states.length*100})}
 const cfg=normalizeConfig({mode:'transform',rule:'combined',property:'trace',decimals:6});
 const data=prepare(states,cfg),model=candidate(data,cfg,seeded(),0,null);
 assert.ok(model);assert.equal(transformedSeries(model,data).length,data.length);
});

test('Fixed split independent of search seed, selected families honored and E redundant',()=>{
 const c=normalizeConfig({mode:'variables',seed:9,variables:['K','U','E','x13'],families:['square']});
 assert.equal(c.splitSeed,28411);assert.deepEqual(c.variables,['K','U','x13']);
 const rows=Array.from({length:12},(_,i)=>({y:i*i,features:{K:i,U:i,x13:i}}));
 const m=candidate(rows,c,seeded(),0,null);assert.equal(m.terms[0].kind,'square');
});

test('Each signed matrix is exactly white minus black; difference mode stays finite',()=>{
 const chess=new Chess();for(const san of ['e4','c5','Nf3','d6','d4','cxd4','Nxd4'])chess.move(san);
 for(const rule of MATRIX_RULES){const p=matrixPair(chess.fen(),rule),a=matrices(chess.fen(),rule);for(let i=0;i<8;i++)for(let j=0;j<8;j++)assert.ok(Math.abs(a[i][j]-(p.white[i][j]-p.black[i][j]))<1e-10,rule)}
 const c=normalizeConfig({mode:'property',rule:'material',property:'frobenius',orientation:'difference'});
 const r=prepare([{fen:chess.fen(),y:1}],c)[0];assert.ok(Number.isFinite(r.features.frobenius));
});
test('Published pilot: real-score provenance, complete replay lengths, mates distinguished',async()=>{
 const {readFile}=await import('node:fs/promises');
 const d=JSON.parse(await readFile(new URL('../assets/lmm/chess/corpus/pilot-evaluated.json',import.meta.url),'utf8'));
 assert.equal(d.engine.nodes,12000);assert.equal(d.engine.perspective,'white');
 assert.equal(d.games.reduce((a,g)=>a+g.scores.length,0),981);
 for(const g of MASTER_GAMES){const p=d.games.find(x=>x.id===g.id);assert.equal(p.scores.length,g.plies+1);assert.ok(p.scores.every(r=>Number.isFinite(r[0])&&r[1]===null||r[0]===null&&Number.isInteger(r[1])))}
});

test('Custom weights and portable model, legal move selection',()=>{
 const f=new Chess(),a=matrices(f.fen(),'custom',null,{material:2,control:.5}),m=matrices(f.fen(),'material'),q=matrices(f.fen(),'control');
 for(let i=0;i<8;i++)for(let j=0;j<8;j++)assert.ok(Math.abs(a[i][j]-2*m[i][j]-.5*q[i][j])<1e-9);
 const model={mode:'variables',terms:[{key:'x13',kind:'linear',scale:1}],coeff:[0,1],composition:'sum'};
 assert.equal(evaluateModelFen(model,f.fen()),0);const move=chooseModelMove(f,model);assert.ok(move);assert.equal(f.history().length,0);assert.ok(f.move(move.san));
 assert.throws(()=>matrices(f.fen(),'custom',null,{material:0}));assert.throws(()=>evaluateModelFen({...model,coeff:[0,Infinity]},f.fen()));
});

test('MAE robust fitting reduces absolute error on an outlier-contaminated sample',()=>{
 const rows=Array.from({length:21},(_,i)=>({y:i===20?100:2,gameId:'a'}));
 const feature=()=>[1],mae=fitCoefficients(rows,feature,{objective:'mae',decimals:6,magnitude:9999}),ls=fitCoefficients(rows,feature,{objective:'rmse',decimals:6,magnitude:9999});
 assert.ok(Math.abs(mae[0]-2)<.001);assert.ok(metrics(rows,()=>mae[0]).mae<metrics(rows,()=>ls[0]).mae);
});
test('Macro MAE weights games equally even when lengths differ',()=>{
 const rows=[{gameId:'a',y:4},...Array.from({length:9},()=>({gameId:'b',y:0}))];
 const v=gameMetrics(rows,()=>0);assert.equal(v.macroMAE,2);assert.equal(v.worstGameMAE,4);assert.equal(metrics(rows,()=>0).mae,.4);
});

import {sameEngine,corpusIdentity,validateOfficialManifest,validateGameMetadata,validateScore} from '../assets/lmm/chess/corpus-integrity.mjs';
test('Official corpus quotas, exact game metadata and stable engine identity',()=>{
 const engine={name:'Stockfish 18 Lite',nodes:100000,perspective:'white',options:{Threads:1,Hash:64}};
 const games=Array.from({length:1000},(_,i)=>({id:'game-'+i,plies:2,group:i<700?'gm':'master',white:'A',black:'B',whiteTitle:i<700?'GM':'IM',blackTitle:i<700?'GM':'FM',result:'1-0'}));
 const m={games,engine};assert.equal(validateOfficialManifest(m),m);
 assert.ok(sameEngine(engine,{options:{Hash:64,Threads:1},perspective:'white',nodes:100000,name:'Stockfish 18 Lite'}));
 assert.equal(corpusIdentity(m),corpusIdentity({...m,games:games.slice().reverse()}));
 assert.notEqual(corpusIdentity(m),corpusIdentity({...m,games:games.slice(1)}));
 assert.throws(()=>validateOfficialManifest({...m,games:games.slice(1)}));
 const g={...games[0],engine,positions:[{}, {}, {}]};assert.equal(validateGameMetadata(games[0],g,engine),g);
 assert.throws(()=>validateGameMetadata(games[0],{...g,white:'Other'},engine));
 assert.throws(()=>validateGameMetadata(games[0],{...g,id:'other'},engine));
 assert.ok(validateScore({cp:0,mate:null}));assert.ok(validateScore({cp:null,mate:0}));assert.throws(()=>validateScore({cp:null,mate:null}));assert.throws(()=>validateScore({cp:1,mate:2}));
});

import {prepareTarget,predictTarget} from '../assets/lmm/chess/research-core.mjs';
test('Advanced direction fits consecutive differences rather than levels',()=>{
 const rows=Array.from({length:20},(_,i)=>({y:2,features:{x13:i+1},previous:{features:{x13:i}}}));
 const cfg=normalizeConfig({mode:'variables',researchMode:'direction',objective:'rmse',variables:['x13'],families:['linear'],decimals:6});const model=candidate(rows,cfg,seeded(),0,null);
 assert.ok(model);assert.equal(model.coeff[0],0);assert.ok(Math.abs(predictTarget(model,rows[0],cfg)-2)<1e-5);
});

test('Advanced direction uses differences of nonlinear transformed endpoints',()=>{
 const rows=Array.from({length:20},(_,i)=>({y:2*((i+1)**2-i**2),features:{x13:i+1},previous:{features:{x13:i}}}));
 const cfg=normalizeConfig({mode:'variables',researchMode:'direction',variables:['x13'],families:['square'],decimals:6});
 const model=candidate(rows,cfg,seeded(),0,null);assert.ok(model);assert.equal(model.coeff[0],0);assert.equal(model.terms[0].kind,'square');
 assert.ok(metrics(rows,r=>predictTarget(model,r,cfg)).rmse<.001);
});
