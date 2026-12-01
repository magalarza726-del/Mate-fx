import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from '../assets/lmm/chess/research-core.mjs';
import {PANEL,staticValue,depthRanking,replay} from '../assets/lmm/chess/depth-search.mjs';
import {leafUtility} from '../assets/lmm/chess/selection-h2.mjs';
const uci=m=>m.from+m.to+(m.promotion||'');
const fen='4k3/8/8/3p4/4Q3/8/8/4K3 b - - 0 1';
function brute(board,depth,side,model){
 if(board.isCheckmate())return board.turn()==='w'?-side*1e6:side*1e6;
 if(board.isStalemate()||board.isInsufficientMaterial())return 0;
 if(!depth)return side*staticValue(board,model);
 const max=(board.turn()==='w'?1:-1)===side,values=[];
 for(const m of board.moves({verbose:true})){board.move(m);try{values.push(brute(board,depth-1,side,model))}finally{board.undo()}}
 return max?Math.max(...values):Math.min(...values);
}
test('material and Frobenius use exact original conventions',()=>{const b=new Chess(fen);assert.equal(staticValue(b,PANEL[0]),8);assert.ok(Math.abs(staticValue(b,PANEL[1])-(Math.sqrt(97)-Math.sqrt(17)))<1e-10)});
test('full-root alpha beta agrees with public exhaustive search H1-H3',()=>{
 const b=new Chess(fen),moves=b.moves({verbose:true}),keys=moves.map(uci),count=new Map([[b.fen().split(' ').slice(0,4).join(' '),1]]);
 const r=depthRanking(b,count,keys,PANEL[0],3,100000);
 assert.equal(r.achieved,3);
 for(let h=1;h<=3;h++){const expected=moves.map(m=>{b.move(m);try{return brute(b,h-1,-1,PANEL[0])}finally{b.undo()}});assert.deepEqual(r.completed[h-1].scores.map(x=>x||0),expected.map(x=>x||0))}
 assert.equal(b.fen(),fen);
});
test('H5 completes on a tiny tree, retains all root moves',()=>{
 const b=new Chess('8/8/8/8/8/8/2k5/K7 w - - 0 1'),keys=b.moves({verbose:true}).map(uci),c=new Map([[b.fen().split(' ').slice(0,4).join(' '),1]]);
 assert.ok(keys.length);const r=depthRanking(b,c,keys,PANEL[0],5,100000);assert.equal(r.achieved,5);assert.ok(r.completed.every(v=>v.scores.every(s=>s===0)));
});
test('budget exhaustion returns previous complete depth only and restores position',()=>{
 const b=new Chess(),keys=b.moves({verbose:true}).map(uci),f=b.fen(),c=new Map([[f.split(' ').slice(0,4).join(' '),1]]);
 const r=depthRanking(b,c,keys,PANEL[0],5,25);assert.equal(r.achieved,1);assert.equal(r.attempts[1].complete,false);assert.equal(r.completed.length,1);assert.equal(b.fen(),f);
});
test('PGN replay preserves root side and canonical history',()=>{const {board,counts}=replay('1. e4 e5 2. Nf3 Nc6 *',3);assert.equal(board.turn(),'b');assert.equal([...counts.values()].reduce((a,b)=>a+b,0),4)});
test('all fixed models finite',()=>{const b=new Chess();for(const m of PANEL)assert.ok(Number.isFinite(staticValue(b,m)),m.id)});
