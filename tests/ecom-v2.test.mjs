import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from '../assets/lmm/chess/research-core.mjs';
import {PANEL,depthRanking} from '../assets/lmm/chess/depth-search.mjs';
import {V2_CATALOG,vectorV2,scoreV2,scoreVector,exchange} from '../assets/lmm/chess/ecom-v2.mjs';
test('new definitions finite; original variables preserved, weighted mobility coherent',()=>{
 const b=new Chess(),keys=V2_CATALOG.map(x=>x.id),v=vectorV2(b,keys);
 assert.equal(v.x13,0);assert.equal(v.x20,1);assert.ok(keys.every(k=>Number.isFinite(v[k])));
 b.move('e4');const x=vectorV2(b,keys);
 assert.ok(Math.abs(x.x23-['sp','sn','sb','sr','sq','sk'].reduce((s,k)=>s+x[k],0))<1e-10);
 assert.equal(x.y1,x.x1-x.x23);
 assert.equal(x.y23,x.sp+2*x.sn+2*x.sb+1.5*x.sr+.5*x.sq+.5*x.sk);
});
test('SEE simple capture, protected equal exchange',()=>{
 const b=Array(64).fill(null);b[0]={type:'k',color:'w'};b[63]={type:'k',color:'b'};b[27]={type:'q',color:'b'};b[18]={type:'p',color:'w'};
 assert.equal(exchange(b,27,'w'),9);
 b[36]={type:'p',color:'b'};assert.equal(exchange(b,27,'w'),8);
});
test('nonlinear families are color antisymmetric; phase global',()=>{
 const m={terms:[{key:'x13',a:1,form:'linear'},{key:'x23',a:.125,form:'quadratic',scale:8},{key:'y8',a:.25,form:'rational',scale:3},{key:'y27',a:.5,form:'phase',end:2},{key:'x13',other:'x23',a:.25,form:'interaction',scale:8}]};
 const a={x13:2,x23:3,y8:4,y27:-1,x20:.4},b=Object.fromEntries(Object.entries(a).map(([k,v])=>[k,k==='x20'?v:-v]));
 assert.equal(scoreVector(a,m),-scoreVector(b,m));
});
test('quiet search counts extensions, restores board, no change by default',()=>{
 const b=new Chess('4k3/8/8/3p4/4Q3/8/8/4K3 b - - 0 1'),f=b.fen(),moves=b.moves({verbose:true}).map(m=>m.from+m.to+(m.promotion||'')),history=new Map([[f.split(' ').slice(0,4).join(' '),1]]);
 const a=depthRanking(b,history,moves,PANEL[0],2,100000),z=depthRanking(b,history,moves,PANEL[0],2,100000,{quiescence:0});
 assert.deepEqual(a.completed.map(x=>x.scores),z.completed.map(x=>x.scores));
 const q=depthRanking(b,history,moves,PANEL[0],2,100000,{quiescence:2});
 assert.equal(q.achieved,2);assert.ok(q.completed[1].qnodes>0);assert.equal(b.fen(),f);
 const m={terms:[{key:'x13',a:1,form:'linear'},{key:'y23',a:.125,form:'linear'}]};assert.ok(Number.isFinite(scoreV2(b,m)));
});
