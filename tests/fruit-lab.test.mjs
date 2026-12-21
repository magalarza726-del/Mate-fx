import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateFruitManifest,joinFruitGame,metricsForGame,scoreString} from '../assets/lmm/chess/fruit-lab-core.mjs';
const root='assets/lmm/chess/',read=p=>JSON.parse(readFileSync(root+p,'utf8'));
test('published Fruit-FX pilot matches official corpus and Exact is equivalent',()=>{
 const official=read('corpus/manifest.json'),m=validateFruitManifest(read('fruit-lab-data/pilot/manifest.json'),official);
 assert.equal(m.games.length,12);assert.equal(m.positions,953);
 let n=0;
 for(const e of m.games){const r=joinFruitGame(read('corpus/games/'+e.id+'.json'),read('fruit-lab-data/pilot/games/'+e.id+'.json'),m);n+=r.length;assert.deepEqual(metricsForGame(r,'exact'),metricsForGame(r,'original'))}
 assert.equal(n,m.positions);assert.equal(m.metrics.exact.exactMatched,n);
});
test('reject wrong FEN or engine identity',()=>{
 const official=read('corpus/manifest.json'),m=read('fruit-lab-data/pilot/manifest.json'),e=m.games[0],g=read('corpus/games/'+e.id+'.json'),d=read('fruit-lab-data/pilot/games/'+e.id+'.json');
 d.positions[0].fen='bad';assert.throws(()=>joinFruitGame(g,d,m),/FEN/);
 m.config.stockfish.nodes=1;assert.throws(()=>validateFruitManifest(m,official),/Motor/);
 assert.equal(scoreString({cp:null,mate:4}),'M+4');
});
