import test from 'node:test';import assert from 'node:assert/strict';
import {Chess} from '../assets/lmm/chess/research-core.mjs';
import {mk,TERMS,featureVector,makeRoot,encodedRoot,compiled,predictEncoded,runSearch,rankConsensus,cascade,ablations,candidates,frozen} from '../assets/lmm/chess/ecom-lab.mjs';
test('exact encoded H1/H2 equals full search, including terminal leaves',()=>{
 const b=new Chess('4k3/8/8/3p4/4Q3/8/8/4K3 b - - 0 1'),f=b.fen(),p=makeRoot(b,new Map([[f.split(' ').slice(0,4).join(' '),1]]));
 const m=mk('test',TERMS(['x13','x23'],[1,.125])),keys=m.keys,r=encodedRoot(p,keys),fn=compiled(m,keys),full=runSearch(p,m,2);
 for(let h=1;h<=2;h++)assert.deepEqual(predictEncoded(r,fn,h),full.completed[h-1].scores);
 assert.equal(b.fen(),f);
});
test('material weights and consensus',()=>{const b=new Chess(),f=featureVector(b,['mp','mn','mb','mr','mq']);assert.ok(Object.values(f).every(x=>x===0));assert.deepEqual(rankConsensus([[3,2,1],[1,2,3]]),[2,2,2]);const m=mk('x',TERMS(['x13','x23'],[1,.125]));assert.equal(ablations([m]).length,2)});
test('subset search and cascade obey total node cap',()=>{const b=new Chess('4k3/8/8/3p4/4Q3/8/8/4K3 b - - 0 1'),p=makeRoot(b,new Map([[b.fen().split(' ').slice(0,4).join(' '),1]])),m=mk('x',TERMS(['x13'],[1]));assert.equal(runSearch(p,m,2,10000,{moves:[p.candidates[0].uci]}).completed[0].scores.length,1);const c=cascade(p,[m,m,m,m],2000);assert.ok(c.nodes<=2000);assert.equal(c.ranking.length,p.candidates.length)});
