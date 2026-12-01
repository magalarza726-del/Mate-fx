import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {groupsFor,choose} from '../assets/lmm/chess/mental-sweep.mjs';
import {validateOfficialManifest,validateGameMetadata,validateScore,corpusIdentity,stableJson,sameEngine} from '../assets/lmm/chess/corpus-integrity.mjs';
const root=new URL('../assets/lmm/chess/corpus/',import.meta.url),manifest=validateOfficialManifest(JSON.parse(await readFile(new URL('manifest.json',root),'utf8')));
const researchMode=process.argv[4]==='direction'?'direction':'module',filename=researchMode==='direction'?'mental-direction-3.json':'mental-sweep-3.json';
const identity=corpusIdentity(manifest),all=groupsFor(),dir='work/mental-sweep';
const mode=process.argv[2]||'run';
await mkdir(dir,{recursive:true});
if(mode==='merge'){
 const results=[];for(let i=0;i<all.length;i++)results.push(JSON.parse(await readFile(dir+'/'+i+'.json','utf8')));
 const base=results[0];for(let i=0;i<results.length;i++){const r=results[i];if(r.corpusIdentity!==identity||!sameEngine(r.engine,manifest.engine)||stableJson(r.partitions)!==stableJson(base.partitions)||r.groups.length!==1||r.groups[0].id!==all[i].id||r.config.maxVariables!==3||(r.config.researchMode||'module')!==researchMode||r.totalGames!==1000)throw Error('Incompatible result '+i)}
 const merged={...base,config:{...base.config,groupId:undefined},groups:results.flatMap(r=>r.groups),tested:results.reduce((s,r)=>s+r.tested,0),valid:results.reduce((s,r)=>s+r.valid,0),elapsedMs:results.reduce((s,r)=>s+r.elapsedMs,0),elapsedDefinition:'sum of runner milliseconds',generatedAt:new Date().toISOString()};
 if(merged.tested!==all.reduce((s,g)=>s+[1,2,3].reduce((n,k)=>n+choose(g.keys.length,k),0),0))throw Error('Incomplete sweep: '+merged.tested);
 await writeFile(new URL(filename,root),JSON.stringify(merged));console.log('MERGED',merged.tested,merged.valid);
}else{
 const i=Number(process.argv[3]??0);if(!Number.isInteger(i)||!all[i])throw Error('Unknown group index');
 const games=[];for(let j=0;j<manifest.games.length;j+=24){games.push(...await Promise.all(manifest.games.slice(j,j+24).map(async entry=>{const data=validateGameMetadata(entry,JSON.parse(await readFile(new URL('games/'+entry.id+'.json',root),'utf8')),manifest.engine);data.positions.forEach(validateScore);return data})))}
 let result=null,error=null,last=0;globalThis.self={postMessage(d){if(d.type==='result')result=d.result;else if(d.type==='error')error=d.message;else if(d.type==='group'||Date.now()-last>20000){last=Date.now();console.log(d.type,d.message||d.group?.id,d.done,d.total)}}};
 await import('../assets/lmm/chess/mental-sweep-worker.mjs');
 await self.onmessage({data:{type:'run',games,config:{scope:'both',perspective:'both',maxVariables:3,researchMode,groupId:all[i].id}}});
 if(!result)throw Error(error||'No result');result={...result,engine:manifest.engine,source:manifest.source,origin:'packaged',corpusIdentity:identity};
 await writeFile(dir+'/'+i+'.json',JSON.stringify(result));console.log('DONE',all[i].id,result.tested,result.valid);
}
