import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {METHODS} from '../assets/lmm/chess/lmm-approximation.mjs';
import {groupsFor,partitionAllGames,choose} from '../assets/lmm/chess/mental-sweep.mjs';
import {validateOfficialManifest,validateGameMetadata,validateScore,corpusIdentity,stableJson,sameEngine} from '../assets/lmm/chess/corpus-integrity.mjs';
const root=new URL('../assets/lmm/chess/corpus/',import.meta.url),manifest=validateOfficialManifest(JSON.parse(await readFile(new URL('manifest.json',root),'utf8')));
const identity=corpusIdentity(manifest),groups=groupsFor(),dir='work/lmm-direction-h1',methodIds=METHODS.map(m=>m.id),mode=process.argv[2]||'run';
await mkdir(dir,{recursive:true});
const config={researchMode:'direction',depth:1,line:'universal',scope:'both',perspective:'both',maxVariables:3,iterations:8,methods:methodIds,seed:28411,exhaustive:true};
if(mode==='merge'){
 const results=[];for(let i=0;i<groups.length;i++)results.push(JSON.parse(await readFile(dir+'/'+i+'.json','utf8')));
 const first=results[0];for(let i=0;i<results.length;i++){const r=results[i];if(r.schema!=='lmm-chess-approximations'||r.totalGames!==1000||r.corpusIdentity!==identity||!sameEngine(r.engine,manifest.engine)||stableJson(r.partitions)!==stableJson(first.partitions)||stableJson(r.counts)!==stableJson(first.counts)||r.config.depth!==1||r.config.researchMode!=='direction'||!r.config.exhaustive||r.groups.length!==1||r.groups[0].id!==groups[i].id||stableJson(r.groups[0].methods.map(m=>m.method))!==stableJson(methodIds)||r.gameId!==first.gameId)throw Error('Grupo incompatible '+i)}
 const merged={...first,config:{...config,line:'both',shortlist:27},groups:results.flatMap(r=>r.groups),classic:first.classic,tested:results.reduce((s,r)=>s+r.tested,0),generatedAt:new Date().toISOString()};
 if(merged.classic.length!==47)throw Error('Curva descriptiva incompleta');
 const potential=groups.reduce((sum,g)=>sum+[1,2,3].reduce((s,k)=>s+choose(g.keys.length,k),0),0)*METHODS.length;
 const winners=merged.groups.flatMap(g=>g.methods.flatMap(m=>m.orders.filter(o=>o.best).map(o=>({group:g.id,kind:g.kind,method:m.method,methodName:m.methodName,k:o.k,...o.best,series:undefined}))));
 const compact=winners.map(e=>({group:e.group,kind:e.kind,method:e.method,methodName:e.methodName,k:e.k,keys:e.keys,names:e.names,formula:e.formula,components:e.components,complexity:e.complexity,mentalCost:e.mentalCost,validation:e.metrics.validation,test:e.metrics.test}));
 const rank=(a,b)=>a.validation.shapeError-b.validation.shapeError||a.complexity-b.complexity;
 const top=[];for(const kind of ['matrix','variables'])for(let k=1;k<=3;k++)top.push({kind,k,leaders:compact.filter(e=>e.kind===kind&&e.k===k).sort(rank).slice(0,5)});
 const perMethod=METHODS.map(m=>({id:m.id,name:m.name,groups:merged.groups.filter(g=>g.methods.find(x=>x.method===m.id)?.orders.some(o=>o.best)).length,best:compact.filter(e=>e.method===m.id).sort(rank)[0]||null}));
 const valid=merged.groups.reduce((s,g)=>s+g.methods.reduce((a,m)=>a+m.orders.reduce((n,o)=>n+(o.valid||0),0),0),0);
 const summary={schema:'lmm-direction-h1-summary',config:merged.config,engine:merged.engine,source:merged.source,counts:merged.counts,baseline:merged.baseline,totalGames:1000,potential,tested:merged.tested,valid,failedBasis:merged.groups.reduce((s,g)=>s+g.methods.reduce((n,m)=>n+m.failedFeatures.length,0),0),top,perMethod,classic:merged.classic.map(e=>({method:e.method,methodName:e.methodName,status:e.status,descriptive:e.descriptive,formula:e.formula})),gameId:merged.gameId,generatedAt:merged.generatedAt};
 await writeFile(new URL('approx-direction-h1.json',root),JSON.stringify(merged));await writeFile(new URL('approx-direction-h1-summary.json',root),JSON.stringify(summary));
 const esc=x=>'"'+String(x??'').replaceAll('"','""')+'"';
 const rows=[['grupo','método','variables','nombres','función','componentes','RMSE validación','error forma validación','RMSE prueba','error forma prueba','coseno prueba','dirección no estable prueba','cobertura prueba','complejidad'],...compact.sort(rank).map(e=>[e.group,e.methodName,e.keys.join('+'),e.names.join('+'),e.formula,JSON.stringify(e.components),e.validation.rmse,e.validation.shapeError,e.test.rmse,e.test.shapeError,e.test.cosine,e.test.nonzeroDirectionAccuracy,e.test.coverage,e.complexity])];
 await writeFile(dir+'/ranking.csv','\uFEFF'+rows.map(r=>r.map(esc).join(';')).join('\r\n'));
 const md=['# LMM — Dirección de Stockfish, profundidad 1','', 'Corpus: 1.000 partidas; '+Object.values(merged.counts).reduce((s,v)=>s+v.targets,0)+' transiciones.', 'Métodos: 47; combinaciones teóricas: '+potential+'; revisadas: '+merged.tested+'; válidas: '+valid+'.','', 'Las funciones universales dependen únicamente de la posición actual. Ajuste de bases univariables sobre muestras de entrenamiento, combinación aditiva con coeficientes redondeados, selección en validación y prueba por partidas. Las combinaciones que requieren bases no válidas no se ajustan. El error normalizado de forma de una predicción nula es 1. La curva descriptiva no es prueba independiente.',''];
 for(const block of top){md.push('## '+block.kind+' / '+block.k+' variable(s)','');for(const e of block.leaders){md.push('- '+e.group+' · '+e.methodName+' · '+e.formula+' · '+e.names.join(', ')+' · forma validación '+e.validation.shapeError.toFixed(6)+' · prueba '+e.test.shapeError.toFixed(6));for(const c of e.components)md.push('  - '+c.key+' = '+c.name+'; '+c.latex+'; '+(c.ztex||'')+'; desplazamientos '+c.inputShift+', '+c.outputShift+'; peso '+c.coefficient);}}
 md.push('','## Partida descriptiva '+summary.gameId,'');for(const e of summary.classic)md.push('- '+e.methodName+': '+e.status+(e.descriptive?' · forma '+e.descriptive.shapeError?.toFixed(6):''));
 await writeFile(dir+'/informe.md',md.join('\n'));console.log('COMPLETE',JSON.stringify({potential,tested:merged.tested,valid,top:top.map(x=>({kind:x.kind,k:x.k,best:x.leaders[0]&&{method:x.leaders[0].method,keys:x.leaders[0].keys,validation:x.leaders[0].validation.shapeError,test:x.leaders[0].test.shapeError}}))}));
}else{
 const i=Number(process.argv[3]);if(!Number.isInteger(i)||!groups[i])throw Error('Grupo inválido');
 const games=[];for(let j=0;j<manifest.games.length;j+=24)games.push(...await Promise.all(manifest.games.slice(j,j+24).map(async entry=>{const g=validateGameMetadata(entry,JSON.parse(await readFile(new URL('games/'+entry.id+'.json',root),'utf8')),manifest.engine);g.positions.forEach(validateScore);return g})));
 const split=partitionAllGames(games),selectedGame=split.groups.test[0];if(!selectedGame)throw Error('Sin partida de prueba');
 let result=null,error=null,last=0;globalThis.self={postMessage(d){if(d.type==='result')result=d.result;else if(d.type==='error')error=d.message;else if(d.type==='group'||Date.now()-last>20000){last=Date.now();console.log(d.type,d.message||d.id,d.done,d.total)}}};
 await import('../assets/lmm/chess/lmm-approximation-worker.mjs');
 await self.onmessage({data:{type:'run',games,selectedGame,config:{...config,groupId:groups[i].id,line:i===0?'both':'universal'}}});
 if(!result)throw Error(error||'No result');result={...result,engine:manifest.engine,source:manifest.source,origin:'packaged',corpusIdentity:identity};
 await writeFile(dir+'/'+i+'.json',JSON.stringify(result));console.log('DONE',groups[i].id,result.tested);
}
