import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess,buildTimelineFromPgn,matrices,property,MATRIX_RULES,PROPERTIES,chessVariables,splitGames,partitionPositions,prepare,normalizeConfig,candidate,predict,metrics,seeded,transformedSeries} from '../assets/lmm/chess/research-core.mjs';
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
