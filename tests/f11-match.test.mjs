import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess,seeded} from '../assets/lmm/chess/research-core.mjs';
import {vectorV2} from '../assets/lmm/chess/ecom-v2.mjs';
import {f11,bestF11} from '../assets/lmm/chess/f11-match.mjs';
test('fast F11 is exactly the frozen E-COM expression',()=>{
 const b=new Chess(),rng=seeded(775);for(let i=0;i<100;i++){const v=vectorV2(b,['x13','y21']);assert.equal(f11(b),v.x13-v.y21/16,b.fen());const ms=b.moves();if(!ms.length||b.isGameOver())b.reset();else b.move(ms[Math.floor(rng()*ms.length)])}
});
test('legal best move, capped nodes, preserved history and mate',()=>{
 const b=new Chess('7k/8/5KQ1/8/8/8/8/8 w - - 0 1'),fen=b.fen(),counts=new Map([[fen.split(' ').slice(0,4).join(' '),1]]);
 const r=bestF11(b,counts,2,0,30000,42);assert.ok(r.nodes<=30000);assert.equal(b.fen(),fen);assert.equal(r.achieved,2);b.move({from:r.uci.slice(0,2),to:r.uci.slice(2,4)});assert.ok(b.isCheckmate());
});
