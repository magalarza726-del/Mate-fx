import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {validateOfficialManifest,corpusIdentity,stableJson} from '../assets/lmm/chess/corpus-integrity.mjs';
import {splitGames} from '../assets/lmm/chess/research-core.mjs';
import {replay} from '../assets/lmm/chess/depth-search.mjs';
import {mk,runSearch,scoresAt,pairedInterval} from '../assets/lmm/chess/ecom-lab.mjs';
import {summarize} from '../assets/lmm/chess/selection-ranking.mjs';
const root='assets/lmm/chess/corpus/',work='work/ecom-basal/',S=20,B=100000;
const read=async p=>JSON.parse(await readFile(p,'utf8')),write=async(p,x)=>writeFile(p,JSON.stringify(x));
await mkdir(work,{recursive:true});
const official=validateOfficialManifest(await read(root+'manifest.json')),identity=corpusIdentity(official),d=await read(work+'h2.json'),external=await read(work+'external/dataset.json'),em=await read(work+'external/manifest.json');
if(d.schema!=='lmm-h2-dataset'||d.reference.nodesPerMove!==20000||external.nodes!==20000||stableJson(d.reference.sha256)!==stableJson(official.engine.sha256)||stableJson(external.sha256)!==stableJson(official.engine.sha256))throw Error('Reference mismatch');
const testIds=new Set(splitGames(official.games).test.map(g=>g.id)),names=new Set(official.games.flatMap(g=>[g.white.toLowerCase(),g.black.toLowerCase()])),oldIds=new Set(official.games.map(g=>g.id));
if(d.parts.test.length!==147||new Set(d.parts.test.map(p=>p.id)).size!==147||d.parts.test.some(p=>!testIds.has(p.id)))throw Error('Internal partition mismatch');
if(!em.playerDisjoint||em.games.length!==80||external.positions.length!==80||em.games.some(g=>oldIds.has(g.id)||names.has(g.white.toLowerCase())||names.has(g.black.toLowerCase())))throw Error('External corpus mismatch');
const extIds=new Set(em.games.map(g=>g.id));if(new Set(external.positions.map(p=>p.id)).size!==80||external.positions.some(p=>!extIds.has(p.id)))throw Error('External ID mismatch');
const hash=p=>createHash('sha256').update('ecom100-28411:'+p.id).digest('hex');
const internal=d.parts.test.slice().sort((a,b)=>hash(a).localeCompare(hash(b)));
const rows=[...internal.map(p=>({...p,partition:'internal'})),...external.positions.map(p=>({...p,partition:'external'}))].map(p=>({id:p.id,partition:p.partition,fen:p.fen,side:p.side,ply:p.ply,played:p.played,candidates:p.candidates.map(({uci,cp,mate})=>({uci,cp,mate}))}));
const base=[{key:'x13',a:1,form:'linear'},{key:'y21',a:-.25,form:'linear'},{key:'y23',a:.125,form:'interaction',other:'x13',scale:16}];
const panel=[mk('F5',base,'nonlinear'),mk('F7',[...base,{key:'y23',a:1/128,form:'linear'}],'nonlinear')];
const mode=process.argv[2],shard=Number(process.argv[3]);
if(mode==='run'){
 if(!Number.isInteger(shard)||shard<0||shard>=S)throw Error('Shard');
 const out=[];
 for(let i=shard;i<rows.length;i+=S){const p=rows[i],g=await read((p.partition==='internal'?root:work+'external/')+'games/'+p.id+'.json'),r=replay(g.pgn,p.ply);if(r.board.fen()!==p.fen||p.side!==(r.board.turn()==='w'?1:-1))throw Error('Replay mismatch');const results={};for(const m of panel)results[m.id]=runSearch({...p,replay:r},m,4,B);out.push({...p,results});console.log('POSITION',p.partition,p.id,Object.fromEntries(panel.map(m=>[m.id,results[m.id].achieved])))}
 await write(work+'basal-'+shard+'.json',{identity,shard,panel,rows:out});
}else if(mode==='merge'){
 const out=(await Promise.all(Array.from({length:S},(_,i)=>read(work+'basal-'+i+'.json')))).flatMap((x,i)=>{if(x.identity!==identity||x.shard!==i||stableJson(x.panel)!==stableJson(panel))throw Error('Shard mismatch');return x.rows});
 const expect=new Map(rows.map(p=>[p.id,p]));if(out.length!==227||new Set(out.map(p=>p.id)).size!==227||out.some(p=>!expect.has(p.id)||p.fen!==expect.get(p.id).fen||p.partition!==expect.get(p.id).partition||stableJson(p.candidates)!==stableJson(expect.get(p.id).candidates)))throw Error('Incomplete roots');
 const subset=new Set(internal.slice(0,100).map(p=>p.id)),groups={internal100:out.filter(p=>subset.has(p.id)),internal147:out.filter(p=>p.partition==='internal'),external80:out.filter(p=>p.partition==='external')},levels={};
 for(const [g,ps] of Object.entries(groups)){levels[g]={};for(let h=1;h<=4;h++){const pred=(p,m)=>scoresAt(p,p.results[m],h),common=ps.filter(p=>panel.every(m=>p.results[m.id].achieved>=h));levels[g][h]={n:ps.length,commonExactN:common.length,models:panel.map(m=>{const exact=ps.filter(p=>p.results[m.id].achieved>=h);return {id:m.id,operational:summarize(ps,p=>pred(p,m.id)),exactCount:exact.length,commonExact:common.length?summarize(common,p=>pred(p,m.id)):null,exact:exact.length?summarize(exact,p=>pred(p,m.id)):null}}),difference:pairedInterval(ps,p=>pred(p,'F7'),p=>pred(p,'F5'))}}}
 const result={schema:'lmm-ecom-basal-interaction',corpusIdentity:identity,reference:d.reference,positions:227,config:{depths:[1,2,3,4],budgetPerIteration:B,shards:S,coefficientsFrozen:true},panel,levels};
 await write(work+'basal-summary.json',result);await write(work+'basal-positions.json',{...result,rows:out});console.log('RESULT',JSON.stringify(levels));
}else throw Error('Invalid mode');
