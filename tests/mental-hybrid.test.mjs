import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from '../assets/lmm/chess/research-core.mjs';
import {matrixMental,MATRIX_KEYS} from '../assets/lmm/chess/mental-matrix.mjs';
import {mentalModel,manualBreakdown,BASE_PANEL,mentalKeys,beamMental,scaleFor,magnitude} from '../assets/lmm/chess/mental-hybrid.mjs';
import {makeRoot,encodedRoot,runSearch,compiled,predictEncoded,featureVector,TERMS} from '../assets/lmm/chess/ecom-lab.mjs';
test('matrix layer sums, sparse support, material and hand-counted center',()=>{
 const b=new Chess('4k3/8/8/8/3N4/8/8/4K3 w - - 0 1'),m=matrixMental(b,true);
 assert.equal(m.delta.zMaterial,3);assert.equal(m.delta.zCenter,1);assert.equal(m.delta.zLinks,0);
 for(const k of MATRIX_KEYS)for(const c of ['white','black'])assert.equal(m[c].layers[k].flat().reduce((a,x)=>a+x,0),m[c].values[k]);
 assert.equal(featureVector(b,['zMaterial','x13']).zMaterial,featureVector(b,['x13']).x13);
});
test('support pair counted once and color symmetry',()=>{
 const b=new Chess('4k3/8/8/8/3N4/1N6/8/4K3 w - - 0 1'),r=matrixMental(b,true);
 assert.equal(r.delta.zMutual,1);assert.equal(r.delta.zLinks,2);assert.equal(r.delta.zChain,2);
 const flip=new Chess('4k3/8/1n6/3n4/8/8/8/4K3 b - - 0 1'),f=matrixMental(flip).delta;
 for(const k of MATRIX_KEYS)assert.equal(r.delta[k]+f[k],0,k);
});
test('hybrid exact H1/H2 and manual breakdown',()=>{
 const b=new Chess('4k3/8/8/3p4/4Q3/8/8/4K3 b - - 0 1'),p=makeRoot(b,new Map([[b.fen().split(' ').slice(0,4).join(' '),1]])),m=mentalModel('hybrid',TERMS(['x13','y21','zKing'],[1,-.25,.125]),'hybrid');
 const r=encodedRoot(p,m.keys),f=compiled(m,m.keys),s=runSearch(p,m,2);
 for(const h of [1,2])assert.deepEqual(predictEncoded(r,f,h),s.completed[h-1].scores);
 const q=manualBreakdown(b,m);assert.equal(q.score,q.terms.reduce((a,t)=>a+t.contribution,0));
});
test('reference formulas finite; magnitude uses numeric scores only',()=>{
 const b=new Chess();b.move('e4');for(const m of BASE_PANEL)assert.ok(Number.isFinite(manualBreakdown(b,m).score));
 const rows=[{side:1,candidates:[{cp:100,mate:null},{cp:-200,mate:null}]}],f=()=>[.5,-1];
 assert.equal(scaleFor(rows,f).scale,2);assert.equal(magnitude(rows,f,2).mae,0);
});
