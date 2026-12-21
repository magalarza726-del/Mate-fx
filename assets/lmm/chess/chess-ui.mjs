import {METHODS as LMM_METHODS} from './lmm-approximation.mjs';
import {RULE_NAMES,featureName,featureDescription,featuresFor,predictSweep,compare,researchMode,modeName,normalizedError,normalizeDepth} from './mental-sweep.mjs';
import {sameEngine,corpusIdentity,validateOfficialManifest,validateGameMetadata,validateScore} from './corpus-integrity.mjs';
import {MASTER_GAMES} from './omega/data/masterGames.js';
import {buildTimelineFromPgn,Chess,inspect,MATRIX_RULES,PROPERTIES,VARIABLES,MULTIVARIATE_PARAMETERS,normalizeConfig,modelSeries,MODEL_VERSION} from './research-core.mjs';
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
const active=()=>window.__gmrActiveProject?.().kind==='chess';
const project=()=>window.__gmrActiveProject?.().id||'chess';
const root=new URL('./corpus/',import.meta.url);
const remoteRoot=new URL('https://raw.githubusercontent.com/magalarza726-del/Mate-fx/main/assets/lmm/chess/corpus/');
let corpusRoot=root;
let index=null,selected=null,game=null,worker=null,last=null,epoch=0,loading=null,origin='pilot',pilotScores=null,runGeneration=0,fetchingResearch=false;
const cache=new Map();
const evaluated=()=>origin==='pilot-evaluated'||origin==='local'||origin==='packaged';
const pilot=MASTER_GAMES.map(g=>({id:g.id,white:g.white,black:g.black,event:g.event,date:g.date,result:g.result,eco:g.eco,group:'unknown',plies:g.plies,source:g.source,pgn:g.pgn}));
function db(){return new Promise((resolve,reject)=>{const r=indexedDB.open('lmm-chess-corpus',1);r.onupgradeneeded=()=>r.result.createObjectStore('data');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function stored(key){const d=await db();return new Promise((resolve,reject)=>{const r=d.transaction('data').objectStore('data').get(key);r.onsuccess=()=>{d.close();resolve(r.result)};r.onerror=()=>{d.close();reject(r.error)}})}
async function storeValue(key,value){const d=await db();return new Promise((resolve,reject)=>{const t=d.transaction('data','readwrite');t.objectStore('data').put(value,key);t.oncomplete=()=>{d.close();resolve()};t.onerror=()=>{d.close();reject(t.error)}})}
const storeCorpus=value=>storeValue('corpus',value);
function validateGame(g,complete=true){
 if(!g?.id||!g.pgn||!Array.isArray(g.positions)||!g.positions.length)throw Error('Partida inválida');
 const replay=buildTimelineFromPgn(g.pgn,g.white+' vs '+g.black);
 if(replay.positions.length!==g.positions.length)throw Error('PGN y posiciones no coinciden: '+g.id);
 for(let i=0;i<g.positions.length;i++){const p=g.positions[i];
  // Compare board, turn, castling and clocks. EP may differ by legal-capture convention.
  const canonical=f=>new Chess(f).fen();
  if(p.ply!==i||canonical(p.fen)!==canonical(replay.positions[i].fen))throw Error('Posición incorrecta: '+g.id+' / '+i);
  if(p.cp!=null&&(!Number.isFinite(p.cp)||p.mate!=null)||p.mate!=null&&!Number.isInteger(p.mate))throw Error('Evaluación inválida');
  if(complete)validateScore(p);
 }
 return g;
}
const validateManifest=validateOfficialManifest;
async function loadIndex(){
 if(index)return index;if(loading)return loading;
 loading=(async()=>{try{const local=await stored('corpus');if(local){validateManifest(local);origin='local';return index=local}}catch(e){console.warn(e)}
 for(const base of [root,remoteRoot])try{const r=await fetch(new URL('manifest.json',base),{cache:'no-cache'});if(r.ok){const raw=await r.json();if(raw.status!=='pending'){const m=validateManifest(raw);if(m.games.length){corpusRoot=base;origin='packaged';return index=m}}}}catch(e){console.warn(e)}
 try{const r=await fetch(new URL('pilot-evaluated.json',root),{cache:'no-cache'});if(r.ok){const data=await r.json();
 if(data.status!=='evaluated-pilot'||!data.engine?.name||data.engine.perspective!=='white'||!Number.isInteger(data.engine.nodes)||data.engine.nodes<=0||data.games?.length!==pilot.length)throw Error('Piloto inválido');
 const scores=new Map(data.games.map(g=>[g.id,g.scores]));
 if(scores.size!==pilot.length||!pilot.every(g=>scores.get(g.id)?.length===g.plies+1&&scores.get(g.id).every(r=>Array.isArray(r)&&(Number.isFinite(r[0])&&r[1]===null||r[0]===null&&Number.isInteger(r[1])))))throw Error('Piloto incompleto');
 pilotScores=scores;origin='pilot-evaluated';return index={games:pilot,engine:data.engine,source:data.source};
 }}catch(e){console.warn(e)}
 origin='pilot';return index={games:pilot,engine:null};})().finally(()=>loading=null);return loading;
}
async function loadGame(id){
 if(cache.has(id))return cache.get(id);const m=await loadIndex(),entry=m.games.find(g=>g.id===id);if(!entry)throw Error('Partida no encontrada');
 let data;if(origin==='pilot'||origin==='pilot-evaluated'){const timeline=buildTimelineFromPgn(entry.pgn,entry.white+' vs '+entry.black);const scores=pilotScores?.get(id);data={...entry,engine:m.engine,positions:timeline.positions.map((p,i)=>{const r=scores?.[i];return {...p,cp:r?.[0]??null,mate:r?.[1]??null,depth:r?.[2]??null,nodes:r?.[3]??null,winner:r?.[4]??null,terminal:r?.[5]??false}})}}
 else if(entry.positions)data=validateGame(entry);
 else{if(!/^[a-zA-Z0-9_-]+$/.test(id))throw Error('ID inválido');const r=await fetch(new URL('games/'+id+'.json',corpusRoot));if(!r.ok)throw Error('No se pudo cargar '+id);data=validateGame(validateGameMetadata(entry,await r.json(),m.engine))}
 if(origin!=='pilot'&&!sameEngine(data.engine,m.engine))throw Error('Configuración de Stockfish no coincide: '+id);
 if(cache.size>=25)cache.delete(cache.keys().next().value);cache.set(id,data);return data;
}
const download=(name,value)=>{const u=URL.createObjectURL(new Blob([typeof value==='string'?value:JSON.stringify(value,null,2)],{type:'application/json'}));const a=node('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
function dialog(id,title){
 let el=$(id);if(el)return el;el=node('dialog');el.id=id;el.className='lmm-chess-dialog';
 const head=node('header');head.append(node('h2',title));const close=node('button','×');close.type='button';close.onclick=()=>el.close();head.append(close);el.append(head,node('section',undefined,'chess-body'));document.body.append(el);return el
}
const section=d=>d.querySelector('.chess-body');
function button(text,fn){const b=node('button',text);b.type='button';b.onclick=fn;return b}
function label(text,control){const l=node('label',text);l.append(control);return l}
function select(items,value){const s=node('select');for(const x of items){const [v,t]=Array.isArray(x)?x:[x,x];const o=node('option',t);o.value=v;s.append(o)}s.value=value;return s}
function num(v,min,max){const x=node('input');x.type='number';x.value=v;x.min=min;x.max=max;return x}
function table(headers,rows){const t=node('table'),h=node('tr');headers.forEach(x=>h.append(node('th',x)));t.append(h);for(const row of rows){const tr=node('tr');row.forEach(v=>tr.append(node('td',v==null?'—':typeof v==='number'&&!Number.isFinite(v)?String(v):String(v))));t.append(tr)}return t}
const score=p=>p.mate===0&&p.winner?'Mate · '+p.winner:p.mate!=null?'M'+(p.mate>0?'+':'')+p.mate:p.cp!=null?(p.cp/100).toFixed(2):'Sin evaluar';
function plotGame(){
 if(!active())return;
 const data=game?.positions.some(p=>Number.isFinite(p.cp))?{filename:game.id+'.csv',sheet:game.white+' vs '+game.black,headers:['Semijugada','Stockfish (peones)'],rows:game.positions.map(p=>[p.ply,p.mate==null&&Number.isFinite(p.cp)?p.cp/100:null]),xColumn:'0',yColumn:'1'}:null;
 window.dispatchEvent(new CustomEvent('lmm:chess-dataset',{detail:{dataset:data}}));
 clearModels();
}
function clearModels(){const c=window.__nPrimosCalculator;for(const e of c?.getExpressions?.()||[])if(String(e.id).startsWith('__lmm_chess_model_'))c.removeExpression({id:e.id})}
async function choose(id){const token=++epoch,pid=project();const next=await loadGame(id);if(token!==epoch||!active()||pid!==project())return;game=next;selected=id;localStorage.setItem('lmm:chess:selected:'+pid,id);plotGame()}
async function startProject(){const m=await loadIndex();if(!active())return;const id=localStorage.getItem('lmm:chess:selected:'+project());await choose(m.games.some(g=>g.id===id)?id:m.games[0]?.id)}
function summary(m){const gm=m.games.filter(g=>g.group==='gm').length,masters=m.games.filter(g=>g.group==='master').length;
 return origin==='pilot'?'Base piloto: 13 partidas reales de OmegaZero, sin evaluaciones publicadas. Objetivo 1.000 aún pendiente.':origin==='pilot-evaluated'?'Piloto experimental: 13 partidas reales · '+m.engine.name+' · '+m.engine.nodes.toLocaleString()+' nodos · no acredita cuotas GM/IM/FM. No usar para conclusiones definitivas.':gm+'/700 GM · '+masters+'/300 IM/FM · '+m.engine.name+' · '+m.engine.nodes.toLocaleString()+' nodos por posición · perspectiva blanca'}
async function refreshCorpus(){
 if(worker||fetchingResearch)throw Error('Detén la investigación antes de actualizar el corpus.');
 const pid=project();if(loading)await loading;
 // Retain imported corpus preference. Discard stale pilot index only on explicit reload.
 const prev=index,prevOrigin=origin,prevRoot=corpusRoot,prevScores=pilotScores;
 index=null;let fresh;
 try{fresh=await loadIndex()}catch(e){index=prev;origin=prevOrigin;corpusRoot=prevRoot;pilotScores=prevScores;throw e}
 if(prev&&prevOrigin==='packaged'&&origin.startsWith('pilot')){index=prev;origin=prevOrigin;corpusRoot=prevRoot;pilotScores=prevScores;throw Error('No se pudo verificar el corpus publicado; se mantiene el anterior.')}
 if(!active()||pid!==project())return;
 if(!prev||corpusIdentity(prev)!==corpusIdentity(fresh)){
  epoch++;runGeneration++;cache.clear();last=null;game=null;selected=null;clearModels();
  if($('lmm-chess-research')?.open)$('lmm-chess-research').close();
  await startProject();
 }
 await openData();
}
async function openData(){
 if(!active())return;const dlg=dialog('lmm-chess-data','Datos · Ajedrez'),body=section(dlg);body.replaceChildren(node('p','Cargando biblioteca…'));if(!dlg.open)dlg.showModal();
 try{const m=await loadIndex();if(!game)await startProject();if(!active())return;body.replaceChildren(node('p',summary(m),'chess-note'));
 const toolbar=node('div',undefined,'chess-controls'),q=node('input');q.placeholder='Buscar jugadores, evento, ECO…';const group=select([['all','Todas'],['gm','GM'],['master','IM/FM'],['unknown','Sin clasificar']],'all');const choices=node('select');choices.size=6;choices.style.width='100%';
 function filter(){choices.replaceChildren();for(const g of m.games.filter(g=>(group.value==='all'||g.group===group.value)&&[g.white,g.black,g.event,g.eco,g.id].join(' ').toLowerCase().includes(q.value.toLowerCase()))){const o=node('option',g.white+' — '+g.black+' · '+(g.eco||'')+' · '+(g.date||''));o.value=g.id;choices.append(o)}choices.value=selected||''}
 q.oninput=group.onchange=filter;filter();toolbar.append(q,group);body.append(toolbar,choices);
 const detail=node('section');body.append(detail);
 function render(){detail.replaceChildren();if(!game)return;const g=game;detail.append(node('h3',g.white+' — '+g.black),node('p',[g.whiteTitle,g.blackTitle,g.event,g.date,g.result,g.eco,g.source].filter(Boolean).join(' · ')));
 const actions=node('div',undefined,'chess-controls');actions.append(button('Exportar PGN',()=>download(g.id+'.pgn',g.pgn)),button('Exportar datos JSON',()=>download(g.id+'.json',g)),button('Comparar Fruit-FX',()=>openFruitLab()));detail.append(actions);
 const tabs=select([['scores','Evaluaciones'],['matrix','Matrices y propiedades'],['variables','Variables E-COM']],'scores'),ply=num(0,0,g.positions.length-1),rule=select(MATRIX_RULES,'combined'),content=node('div',undefined,'chess-scroll');
 detail.append(label('Detalle',tabs),label('Semijugada a inspeccionar',ply),label('Regla matricial',rule),content);
 function show(){content.replaceChildren();const p=g.positions[Math.max(0,Math.min(g.positions.length-1,Math.trunc(+ply.value)||0))];if(tabs.value==='scores'){content.append(table(['Ply','SAN','Stockfish','Profundidad','Nodos'],g.positions.map(p=>[p.ply,p.san,score(p),p.depth,p.nodes])));return}
 try{const v=inspect(p.fen,rule.value);content.append(node('p','FEN: '+p.fen));if(tabs.value==='matrix'){content.append(table(['','a','b','c','d','e','f','g','h'],v.matrix.map((r,i)=>[8-i,...r])),table(['Propiedad','Valor'],Object.entries(v.properties)))}else content.append(table(['Variable','Valor'],Object.entries(v.variables).map(([k,x])=>[(MULTIVARIATE_PARAMETERS.find(p=>p.id===k)?.name||k)+' ('+k+')',x])))}catch(e){content.append(node('p',e.message))}}
 tabs.onchange=ply.onchange=rule.onchange=show;show()
 }
 choices.onchange=async()=>{try{await choose(choices.value);render()}catch(e){detail.replaceChildren(node('p',e.message))}};render();
 const imp=node('input');imp.type='file';imp.accept='.json,application/json';imp.onchange=async()=>{try{if(worker||fetchingResearch)throw Error('Detén la investigación antes de importar.');const m=validateManifest(JSON.parse(await imp.files[0].text()));for(const g of m.games){validateGame(g);if(!sameEngine(g.engine,m.engine))throw Error('Motor no uniforme: '+g.id)}await storeCorpus(m);cache.clear();pilotScores=null;index=m;origin='local';last=null;runGeneration++;if(worker){worker.terminate();worker=null}game=null;selected=null;await startProject();await openData()}catch(e){alert('Importación rechazada: '+e.message)}};
 const update=button('Comprobar corpus actualizado',async()=>{update.disabled=true;update.textContent='Comprobando…';try{await refreshCorpus()}catch(e){alert(e.message)}finally{update.disabled=false;update.textContent='Comprobar corpus actualizado'}});
 const statusLink=node('a','Ver progreso en GitHub');statusLink.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/chess-corpus.yml';statusLink.target='_blank';statusLink.rel='noopener noreferrer';
 const info=node('div',undefined,'chess-controls');info.append(update,statusLink);body.append(info);
 body.append(node('p','Estado: '+(origin==='packaged'||origin==='local'?'corpus definitivo cargado':'piloto disponible; corpus definitivo no detectado en esta sesión')));
 body.append(node('h3','Importar corpus evaluado'),node('p','Archivo corpus.json generado con el preparador de LMM. Los datos se almacenan en IndexedDB, no en localStorage.'),imp);
 }catch(e){body.replaceChildren(node('p',e.message))}
}
function plotResult(result,key='prediction'){
 if(!active()||!game)return;clearModels();const calc=window.__nPrimosCalculator;if(!calc)return;
 const projection=result.gameId===game.id?result:modelSeries(result.model,game);
 const list=(key==='prediction'?projection.series:projection.transformed)?.map(p=>[p.ply,key==='prediction'?p.predicted:p.properties?.[key]]).filter(p=>p.every(Number.isFinite))||[];
 if(!list.length)return;const latex='('+ '['+list.map(p=>p[0]).join(',')+'],['+list.map(p=>Number(p[1].toPrecision(10))).join(',')+'])';
 calc.setExpression({id:'__lmm_chess_model_0',latex,secret:true,color:'#b44a3a',points:true,lines:false});
}
async function openAdvancedResearch(initialMode='module',initialDepth=1){
 if(!active())return;const dlg=dialog('lmm-chess-research','Investigación · Ajedrez'),body=section(dlg);if(worker||fetchingResearch){if(!dlg.open)dlg.showModal();return}if(!dlg.open)dlg.showModal();body.replaceChildren();
 const m=await loadIndex();if(!active())return;body.append(node('p',summary(m),'chess-note'),button('Volver a investigación automática',()=>openResearch(initialMode,initialDepth)));

 const target=select([['module','Módulo de Stockfish'],['direction','Dirección de Stockfish'] ],researchMode(initialMode));
 const depth=select([['1','1 · jugada propia'],['2','2 · jugada propia y respuesta'] ],String(normalizeDepth(initialDepth)));
 const mode=select([['property','Propiedad matricial: f(p(A))'],['transform','Transformación de matriz: p(F(A))'],['variables','Variables ajedrecísticas · E-COM']],'property');
 const orientation=select([['signed','Matriz firmada A'],['difference','Diferencia de propiedades blancas − negras']],'signed');
 const rule=select([...MATRIX_RULES,['custom','Personalizada · combinación ponderada']],'combined'),prop=select(PROPERTIES,'trace'),iterations=num(1000,1,10000),terms=num(3,1,3),decimals=num(3,0,6),magnitude=num(9999,1,999999),seed=num(28411,1,2147483647),objective=select(['mae','rmse'],'mae'),composition=select([['sum','Suma'],['product','Producto']],'sum');
 const generational=node('input');generational.type='checkbox';generational.checked=true;
 const grid=node('div',undefined,'chess-controls');grid.append(label('Modo de investigación',target),label('Profundidad (semijugadas)',depth),label('Modalidad',mode),label('Matriz',rule),label('Perspectiva matricial',orientation),label('Propiedad objetivo',prop),label('Iteraciones',iterations),label('Máximo términos',terms),label('Decimales',decimals),label('Magnitud máxima',magnitude),label('Semilla',seed),label('Objetivo',objective),label('Composición',composition),label('Aprendizaje generacional',generational));body.append(grid);
 const custom=node('details');custom.append(node('summary','Constructor de matriz personalizada: A = Σ wᵢ Aᵢ'));const weightInputs=Object.fromEntries(MATRIX_RULES.map(k=>{const x=num(k==='material'||k==='control'?1:0,-100,100);x.step='0.1';custom.append(label(k,x));return [k,x]}));body.append(custom);
 const variables=node('details');variables.append(node('summary','Variables ajedrecísticas (selección múltiple)'));const varChecks=VARIABLES.map(k=>{const x=node('input');x.type='checkbox';x.value=k;x.checked=!['K','U','E'].includes(k);variables.append(label(k+' · '+(MULTIVARIATE_PARAMETERS.find(v=>v.id===k)?.name||'Energía'),x));return x});body.append(variables);
 const families=node('details');families.append(node('summary','Familias de funciones'));const famChecks=['linear','square','cube','log','sqrt','tanh','sin','exp'].map(k=>{const x=node('input');x.type='checkbox';x.value=k;x.checked=true;families.append(label(k,x));return x});body.append(families);
 const sync=()=>{depth.disabled=target.value!=='direction';if(target.value==='direction')objective.value='rmse';objective.disabled=target.value==='direction';rule.disabled=prop.disabled=orientation.disabled=mode.value==='variables';custom.hidden=mode.value==='variables'||rule.value!=='custom';variables.hidden=mode.value!=='variables';families.hidden=composition.disabled=mode.value==='transform'};target.onchange=mode.onchange=rule.onchange=sync;sync();
 const status=node('p','Listo'),prog=node('progress');prog.max=1;prog.value=0;const out=node('section'),actions=node('div',undefined,'chess-controls');body.append(actions,prog,status,out);
 let runToken=runGeneration;
 const classic=button('Investigación clásica (por semijugada)',()=>{dlg.close();window.__lmmTools?.openResearch?.()});
 const pause=button('Pausar',()=>{if(worker){const p=pause.textContent==='Pausar';worker.postMessage({type:p?'pause':'resume'});pause.textContent=p?'Reanudar':'Pausar'}});
 const stop=button('Detener',()=>{runToken=++runGeneration;fetchingResearch=false;if(worker){worker.terminate();worker=null}status.textContent='Detenido';target.disabled=false;sync();start.disabled=!evaluated();pause.disabled=stop.disabled=true});
 const start=button('Buscar funciones',async()=>{const token=runToken=++runGeneration,pid=project(),gameId=selected;target.disabled=true;depth.disabled=true;start.disabled=true;stop.disabled=false;fetchingResearch=true;status.textContent='Cargando partidas evaluadas…';out.replaceChildren();try{
 const games=[];for(let i=0;i<m.games.length;i+=8){const batch=await Promise.all(m.games.slice(i,i+8).map(g=>loadGame(g.id)));if(token!==runToken||token!==runGeneration||!active()||pid!==project())return;games.push(...batch);status.textContent='Cargadas '+games.length+'/'+m.games.length+' partidas';}
 const config=normalizeConfig({researchMode:target.value,depth:+depth.value,mode:mode.value,rule:rule.value,weights:Object.fromEntries(Object.entries(weightInputs).map(([k,x])=>[k,+x.value])),orientation:orientation.value,property:prop.value,iterations:+iterations.value,terms:+terms.value,decimals:+decimals.value,magnitude:+magnitude.value,seed:+seed.value,objective:objective.value,composition:composition.value,generational:generational.checked,variables:varChecks.filter(x=>x.checked).map(x=>x.value),families:famChecks.filter(x=>x.checked).map(x=>x.value)});
 fetchingResearch=false;worker=new Worker(new URL('./research-worker.mjs',import.meta.url),{type:'module'});pause.disabled=false;pause.textContent='Pausar';prog.max=config.iterations;prog.value=0;
 worker.onmessage=({data:d})=>{if(token!==runToken||token!==runGeneration||!active()||pid!==project())return;if(d.type==='progress'){prog.value=d.done;status.textContent=d.done+'/'+d.total+' · inválidas: '+d.invalid+' · repetidas: '+(d.duplicates||0)+(d.best?' · mejor '+config.objective+' validación: '+d.best.validation[config.objective].toFixed(4):'');return}
 if(d.type==='phase'){status.textContent=d.message;return}if(d.type==='result'){last={...d.result,schema:'lmm-chess-model',version:MODEL_VERSION,perspective:'white',gameId,engine:m.engine,source:m.source,projectId:pid,origin,corpusIdentity:corpusIdentity(m)};storeValue(depthKey('model',pid,config.researchMode,config.depth),last).catch(console.warn);status.textContent='Búsqueda terminada · evaluación en prueba independiente';renderResult(last,out)}else status.textContent=d.message||'Detenido';worker?.terminate();worker=null;target.disabled=false;sync();start.disabled=false;pause.disabled=stop.disabled=true};
 worker.onerror=e=>{status.textContent=e.message||'Error de worker';worker?.terminate();worker=null;target.disabled=false;sync();start.disabled=false;pause.disabled=stop.disabled=true};
 worker.postMessage({type:'run',games,config,selectedId:gameId});
 }catch(e){if(token!==runGeneration)return;fetchingResearch=false;target.disabled=false;status.textContent=e.message;start.disabled=false;pause.disabled=stop.disabled=true}});
 start.disabled=!evaluated()||m.games.length<3;pause.disabled=stop.disabled=true;classic.disabled=!evaluated();actions.append(classic,start,pause,stop);
 if(start.disabled)status.textContent='Se requieren evaluaciones reales. El piloto se habilita cuando se publique el archivo calculado por Stockfish.';
 const restoreAdvanced=async()=>{const key=target.value,pid=project();out.replaceChildren();try{let saved=await stored(depthKey('model',pid,key,+depth.value));if(!saved&&(key==='module'||+depth.value===1))saved=await stored('model:'+pid+':'+origin+':'+key);if(!saved&&key==='module')saved=await stored('model:'+pid+':'+origin);if(saved&&researchMode(saved.config?.researchMode)===key&&normalizeDepth(saved.config?.depth)===(key==='direction'?+depth.value:1)&&sameEngine(saved.engine,m.engine)&&saved.corpusIdentity===corpusIdentity(m)&&active()&&project()===pid&&target.value===key&&!worker&&!fetchingResearch){last=saved;renderResult(saved,out)}}catch{}};target.onchange=depth.onchange=()=>{sync();restoreAdvanced()};await restoreAdvanced();
}
function renderResult(result,out){
 result.projectId=project();const direction=result.config.researchMode==='direction';out.replaceChildren(node('h3','Mejor función · '+modeName(result.config.researchMode)),node('pre',result.formula),node('p','Complejidad: '+result.model.terms.length+' términos · '+(result.elapsedMs/1000).toFixed(1)+' s · búsqueda sobre muestras, métricas finales sobre conjuntos completos.'));
 if(direction)out.append(node('p','Métricas sobre cambios ΔS y ΔF a profundidad '+normalizeDepth(result.config.depth)+' semijugada(s), no sobre niveles. Error de forma normalizado: 0 perfecto, 1 sin cambio.'));const keys=['mae','rmse','max','r2','pearson','spearman','sign','coverage',...(direction?['shapeError']:[])];out.append(table(['Conjunto','Partidas',direction?'Transiciones':'Posiciones',...keys],['train','validation','test'].map(k=>[k,result.groups[k].length,result[k]?.n,...keys.map(x=>Number.isFinite(result[k]?.[x])?result[k][x].toFixed(4):null)])));
 if(result.baselines){const names={zero:'Constante cero',trainMean:'Media de entrenamiento',trainMedian:'Mediana de entrenamiento',material:'Balance material'};const obj=result.config.objective;const ref=Object.entries(result.baselines.validation||{}).filter(([k,v])=>Number.isFinite(v?.[obj])).sort((a,b)=>a[1][obj]-b[1][obj])[0];if(ref){const improved=result.validation?.[obj]<ref[1][obj];out.append(node('p',improved?'Supera la mejor referencia en validación.':'No supera la mejor referencia en validación: '+names[ref[0]]+'. No considerar el modelo mejor solo por su complejidad.','chess-note'))}out.append(node('h3','Modelos de referencia'),table(['Modelo','MAE validación','MAE prueba','RMSE prueba','R² prueba'],Object.entries(result.baselines.test||{}).map(([k,v])=>[names[k]||k,result.baselines.validation?.[k]?.mae?.toFixed(4)??null,...['mae','rmse','r2'].map(x=>Number.isFinite(v?.[x])?v[x].toFixed(4):null)])))}
 if(result.gameMetrics){out.append(node('h3','Error por partida (peso igual)'),table(['Conjunto','Partidas','MAE macro','RMSE macro','Peor MAE'],['train','validation','test'].map(k=>{const v=result.gameMetrics[k];return [k,v?.coveredGames+'/'+v?.games,...['macroMAE','macroRMSE','worstGameMAE'].map(x=>Number.isFinite(v?.[x])?v[x].toFixed(4):null)]})),node('p','Candidatos únicos: '+result.uniqueCandidates+' · repetidos: '+result.duplicates));}
 const a=node('div',undefined,'chess-controls');const arena=node('a','Abrir Arena LMM en OmegaZero');arena.href='https://magalarza726-del.github.io/OmegaZero/lmm-arena.html';arena.target='_blank';arena.rel='noopener noreferrer';a.append(arena);a.append(button('Mostrar aproximación',()=>plotResult(result)),button('Exportar modelo y métricas JSON',()=>download('lmm-chess-model.json',result)),button('Descargar informe PDF',async()=>{try{const {exportChessPdf}=await import('./chess-report.mjs');await exportChessPdf(result)}catch(e){alert(e.message)}}),button('Exportar informe Markdown',()=>download('lmm-chess-report.md','# LMM · Investigación de ajedrez\n\n'+result.formula+'\n\nMotor: '+result.engine.name+'; nodos: '+result.engine.nodes+'\n\n'+['train','validation','test'].map(k=>k+': '+JSON.stringify(result[k])).join('\n\n')+'\n\nConfiguración: '+JSON.stringify(result.config)+'\n\nParticiones: '+JSON.stringify(result.groups))));
 if(result.model.mode==='transform'){const p=select(PROPERTIES,result.model.property);a.append(label('Otra propiedad de la misma F(A)',p),button('Graficar propiedad',()=>plotResult(result,p.value)),button('Exportar propiedades',()=>download('lmm-transform-properties.json',modelSeries(result.model,game).transformed)))}
 out.append(a);
}

const groupLabel=g=>g.kind==='variables'?'E-COM · variables ajedrecísticas':(RULE_NAMES[g.rule]||g.rule)+' · '+(g.orientation==='difference'?'Blancas − negras':'Matriz firmada');
const fmt=v=>Number.isFinite(v)?v.toFixed(4):'—';
const pct=v=>Number.isFinite(v)?(v*100).toFixed(2)+'%':'—';
const csvCell=v=>'"'+String(v??'').replaceAll('"','""')+'"';
const depthKey=(kind,pid,mode,depth)=>kind+':'+pid+':'+origin+':'+mode+':h'+(mode==='direction'?normalizeDepth(depth):1);
const isDirection=r=>researchMode(r.config?.researchMode)==='direction';
const rankValue=(e,d)=>d?e.validationShapeError:e.validationRMSE;
const modeFile=r=>isDirection(r)?'direccion':'modulo';
function sweepCSV(r){const d=isDirection(r),rows=[['Modo','Profundidad','Matriz / grupo','Perspectiva','Número de variables','Identificadores','Nombres de variables','Ecuación','Estado','RMSE entrenamiento'+(d?' Δ':''),'RMSE validación'+(d?' Δ':''),'Error forma validación','Cobertura validación','Coste mental','MAE prueba','RMSE prueba','Error forma prueba','Coseno prueba','Pearson prueba','Dirección correcta prueba','Dirección no estable prueba','Estabilidad prueba','Cobertura prueba','RMSE nivel prueba']];for(const g of r.groups)for(const o of g.orders)for(const e of o.entries)rows.push([modeName(r.config.researchMode),isDirection(r)?normalizeDepth(r.config.depth):'',groupLabel(g),g.orientation,o.k,e.keys.join(' + '),e.names.join(' + '),e.formula,e.status,e.trainRMSE,e.validationRMSE,e.validationShapeError,e.validationCoverage,e.mentalCost,e.metrics?.test?.mae,e.metrics?.test?.rmse,e.metrics?.test?.shapeError,e.metrics?.test?.cosine,e.metrics?.test?.pearson,e.metrics?.test?.directionAccuracy,e.metrics?.test?.nonzeroDirectionAccuracy,e.metrics?.test?.flatAccuracy,e.metrics?.test?.featureCoverage,e.levelMetrics?.test?.rmse]);return '\uFEFF'+rows.map(r=>r.map(csvCell).join(';')).join('\r\n')}
function sweepPlot(g,e,align=false){
 if(!game||!active())return;clearModels();const c=window.__nPrimosCalculator;if(!c)return;
 const points=[];for(const p of game.positions){try{const v=predictSweep(e,featuresFor(p.fen,{...g,keys:e.keys}));if(Number.isFinite(v))points.push([p.ply,v])}catch{}}
 if(align&&points.length){const byPly=new Map(game.positions.filter(p=>Number.isFinite(p.cp)&&p.mate==null).map(p=>[p.ply,p.cp/100]));const first=points.find(p=>byPly.has(p[0]));if(first){const shift=byPly.get(first[0])-first[1];for(const p of points)p[1]+=shift}}
 if(points.length)c.setExpression({id:'__lmm_chess_model_0',latex:'(['+points.map(p=>p[0]).join(',')+'],['+points.map(p=>Number(p[1].toPrecision(10))).join(',')+'])',secret:true,color:'#b44a3a',points:true,lines:false});
}
function renderSweep(r,out){
 const d=isDirection(r),rankLabel=d?'Error forma val.':'RMSE val.';
 out.replaceChildren(node('h3','Resultados · '+modeName(r.config.researchMode)+(d?' · profundidad '+normalizeDepth(r.config.depth):'')),node('p',r.totalGames+' partidas · '+r.totalPositions+' posiciones originales · '+r.tested+' combinaciones revisadas · '+r.valid+' válidas. Se utiliza el mismo modelo para todas las partidas.'));
 if(d)out.append(node('p','Error de forma: 0 = cambios idénticos; 1 = predictor sin cambios. Se compara ΔS con ΔF en peones. Los coeficientes ya incluyen la escala de entrenamiento; el nivel absoluto es secundario. Zona estable: ±0,10 peones.'));
 const counts=r.counts;out.append(table(['Partición','Partidas',d?'Transiciones utilizables':'Posiciones utilizables',d?'RMSE Δ referencia 0':'RMSE referencia 0'],['train','validation','test'].map(k=>[k,counts[k].games,counts[k].positions,fmt(r.baseline[k].rmse)])));
 const overall=[];for(const kind of ['matrix','variables'])for(let k=1;k<=r.config.maxVariables;k++){const a=r.groups.filter(g=>g.kind===kind).flatMap(g=>(g.orders.find(o=>o.k===k)?.leaders||[]).map(e=>({g,e}))).sort((a,b)=>compare(a.e,b.e));if(a.length)overall.push([kind==='matrix'?'Matrices':'E-COM',k,groupLabel(a[0].g),a[0].e.names.join(' + '),a[0].e.formula,fmt(rankValue(a[0].e,d)),a[0].e.mentalCost])}
 out.append(node('h3','Mejor función por cantidad de variables (según validación)'),table(['Familia','N','Construcción','Variables','Ecuación',rankLabel,'Coste'],overall));
 const controls=node('div',undefined,'chess-controls'),sel=select(r.groups.map(g=>[g.id,groupLabel(g)]),r.groups[0]?.id),order=select(Array.from({length:r.config.maxVariables},(_,i)=>[String(i+1),String(i+1)+' variable(s)']),'1');controls.append(label('Construcción',sel),label('Cantidad de variables',order));out.append(controls);const detail=node('div',undefined,'chess-scroll');out.append(detail);
 function show(){detail.replaceChildren();const g=r.groups.find(g=>g.id===sel.value),o=g?.orders.find(o=>o.k===+order.value);if(!o)return;
 detail.append(node('p',o.entries.length+' combinaciones examinadas. '+o.entries.filter(e=>e.status==='ok').length+' válidas. Los finalistas se eligieron por validación, no por prueba.'));
 for(const [i,e] of o.leaders.entries()){const box=node('section',undefined,'chess-note');box.append(node('h3',(i===0?'Mejor precisión':e.mentalRecommended?'Alternativa mental':'Finalista '+(i+1))),node('pre',e.formula),node('p',e.names.join(' + ')),node('p','Coste mental orientativo: '+e.mentalCost+' · '+rankLabel+': '+fmt(rankValue(e,d))+' · MAE '+(d?'Δ ':'')+'prueba: '+fmt(e.metrics?.test?.mae)+' · RMSE '+(d?'Δ ':'')+'prueba: '+fmt(e.metrics?.test?.rmse)+' · cobertura prueba: '+fmt((e.metrics?.test?.featureCoverage??0)*100)+'%'));
 if(d)box.append(table(['Error forma prueba','Coseno Δ','Pearson Δ','Dirección correcta','Dirección cambios >0,10','Estabilidad','RMSE nivel'],[[fmt(e.metrics?.test?.shapeError),fmt(e.metrics?.test?.cosine),fmt(e.metrics?.test?.pearson),pct(e.metrics?.test?.directionAccuracy),pct(e.metrics?.test?.nonzeroDirectionAccuracy),pct(e.metrics?.test?.flatAccuracy),fmt(e.levelMetrics?.test?.rmse)]]));
 box.append(table(['Variable','Definición'],e.keys.map(k=>[k+' · '+featureName(k),featureDescription(k)])));
 if(g.orientation==='difference')box.append(node('p','Δp(A) = p(A blancas) − p(A negras).'));
 box.append(button('Graficar función original',()=>{sweepPlot(g,e);$('lmm-chess-research')?.close()}));if(d){box.append(button('Comparar forma (alinear inicio)',()=>{sweepPlot(g,e,true);$('lmm-chess-research')?.close()}),node('p','La alineación inicial es solo visual: no cambia coeficientes, escala ni métricas.'))}detail.append(box)}
 if(!o.leaders.length)detail.append(node('p','No se encontraron modelos con coeficientes no nulos, cobertura suficiente y variables independientes.'));
 const ranking=o.entries.filter(e=>e.status==='ok').slice().sort(compare);detail.append(node('h3','Ranking de combinaciones (primeras 30)'),table(['Variables','Ecuación',rankLabel,'Coste mental'],ranking.slice(0,30).map(e=>[e.names.join(' + '),e.formula,fmt(rankValue(e,d)),e.mentalCost])));
 }sel.onchange=order.onchange=show;show();
 const actions=node('div',undefined,'chess-controls');actions.append(button('Descargar ranking completo CSV',()=>download('LMM-barrido-'+modeFile(r)+(d?'-h'+normalizeDepth(r.config.depth):'')+'.csv',sweepCSV(r))),button('Descargar resultados JSON',()=>download('LMM-barrido-'+modeFile(r)+(d?'-h'+normalizeDepth(r.config.depth):'')+'.json',r)),button('Descargar informe PDF',async()=>{try{const {exportMentalPdf}=await import('./chess-report.mjs');await exportMentalPdf(r)}catch(e){alert(e.message)}}));out.append(actions);
 out.append(node('p','La opción mental es la de menor coste heurístico entre las combinaciones que quedan a un 5% del mejor error de validación en su grupo y cantidad de variables. No es una medición de tiempo humano. El ranking completo no usa prueba para seleccionar modelos.'));
}
async function openResearch(initialMode='direction',initialDepth=1){
 if(!active())return;
 const dlg=dialog('lmm-chess-research','Investigación · Ajedrez'),body=section(dlg);
 if(worker||fetchingResearch){if(!dlg.open)dlg.showModal();return}
 if(!dlg.open)dlg.showModal();body.replaceChildren(node('p','Cargando biblioteca…'));
 try{const m=await loadIndex();if(!active())return;body.replaceChildren(node('p',summary(m),'chess-note'),node('h3','Encontrar una función universal para cálculo mental'),node('p','LMM examina todas las combinaciones de propiedades o parámetros, en orden de 1, 2, 3… variables. Ajusta los mismos coeficientes sobre todas las partidas de entrenamiento y compara en validación.'));
 const scope=select([['both','Matrices y E-COM'],['matrix','Solo matrices'],['variables','Solo E-COM']],'both'),max=select([['1','Una variable'],['2','Hasta dos'],['3','Hasta tres (recomendado)'],['4','Hasta cuatro (más costoso)']],'3');
 const research=select([['direction','Dirección de Stockfish · forma y cambios'],['module','Módulo de Stockfish · valores originales']],researchMode(initialMode));
 const depth=select([['1','1 · jugada propia (recomendado)'],['2','2 · jugada propia y respuesta rival']],String(normalizeDepth(initialDepth)));
 const opts=node('div',undefined,'chess-controls');opts.append(label('Modo de investigación',research),label('Profundidad (semijugadas)',depth),label('Qué investigar',scope),label('Número máximo de variables',max));body.append(opts);
 const nav=node('div',undefined,'chess-controls');nav.append(button('Barrido lineal exhaustivo (actual)',()=>{}),button('47 métodos LMM · matrices / E-COM / curvas',()=>openApproxResearch(research.value,+depth.value)),button('Generador avanzado y matrices personalizadas',()=>openAdvancedResearch(research.value,+depth.value)));nav.append(button('Selección de Stockfish · Ranking H1–H5',()=>openSelectionResearch()));nav.append(button('Fruit Optimization Lab',()=>openFruitLab()));nav.firstChild.disabled=true;body.append(nav);
 const advanced=node('details');advanced.append(node('summary','Opciones avanzadas'));const perspective=select([['both','Ambas perspectivas'],['signed','Matriz firmada'],['difference','Diferencia de propiedades por bando']],'both');advanced.append(label('Perspectiva matricial',perspective),button('Abrir investigación manual',()=>openAdvancedResearch(research.value,+depth.value)),button('Investigación clásica de una partida (módulo)',()=>{dlg.close();window.__lmmTools?.openResearch?.()}));body.append(advanced);
 const method=node('p');body.append(method);
 const describe=()=>{depth.disabled=research.value!=='direction';method.textContent=research.value==='direction'?'Dirección: ajustar las variaciones ΔS = S(t) − S(t−'+depth.value+') con una función universal sin constante. Ranking por error normalizado de forma. No se unen partidas ni se saltan mates/FEN excluidos.':'Módulo: método original de valores con signo; combinación lineal con o sin constante y ranking por RMSE. Se evalúan todas las posiciones numéricas utilizables.'};describe();
 const actions=node('div',undefined,'chess-controls'),progress=node('progress'),status=node('p','Listo'),out=node('section');progress.max=1;progress.value=0;body.append(actions,progress,status,out);
 let token=0;const pauseBtn=button('Pausar',()=>{if(worker){const p=pauseBtn.textContent==='Pausar';worker.postMessage({type:p?'pause':'resume'});pauseBtn.textContent=p?'Reanudar':'Pausar'}});
 const stopBtn=button('Detener',()=>{runGeneration++;fetchingResearch=false;worker?.terminate();worker=null;status.textContent='Detenido. Los resultados de esta ejecución incompleta no se guardan.';research.disabled=false;describe();run.disabled=!evaluated();pauseBtn.disabled=stopBtn.disabled=true});
 const run=button('Iniciar barrido automático',async()=>{const pid=project();token=++runGeneration;const myToken=token,config={scope:scope.value,maxVariables:+max.value,perspective:perspective.value,researchMode:research.value,depth:research.value==='direction'?+depth.value:1};
 research.disabled=true;depth.disabled=true;run.disabled=true;stopBtn.disabled=false;pauseBtn.disabled=true;fetchingResearch=true;out.replaceChildren();progress.value=0;
 try{const games=[];for(let i=0;i<m.games.length;i+=8){const batch=await Promise.all(m.games.slice(i,i+8).map(g=>loadGame(g.id)));if(myToken!==runGeneration||!active()||pid!==project())return;games.push(...batch);status.textContent='Cargando y comprobando partidas '+games.length+'/'+m.games.length}
 fetchingResearch=false;worker=new Worker(new URL('./mental-sweep-worker.mjs',import.meta.url),{type:'module'});pauseBtn.disabled=false;pauseBtn.textContent='Pausar';
 const finish=()=>{worker?.terminate();worker=null;research.disabled=false;describe();run.disabled=!evaluated();pauseBtn.disabled=stopBtn.disabled=true};
 worker.onmessage=({data:d})=>{if(myToken!==runGeneration||!active()||pid!==project())return;
 if(d.type==='phase'||d.type==='group'){progress.max=d.total||1;progress.value=d.done||0;status.textContent=d.message||'Completado: '+groupLabel(d.group);if(d.type==='group'){const g=d.group;out.append(node('h3',groupLabel(g)),table(['N','Combinaciones','Mejores variables',config.researchMode==='direction'?'Error forma validación':'RMSE validación'],g.orders.map(o=>[o.k,o.count,o.leaders[0]?.names.join(' + '),fmt(o.leaders[0]&&rankValue(o.leaders[0],config.researchMode==='direction'))])))}return}
 if(d.type==='result'){const result={...d.result,engine:m.engine,source:m.source,origin,corpusIdentity:corpusIdentity(m)};status.textContent='Barrido terminado · '+result.tested+' combinaciones';progress.value=progress.max;renderSweep(result,out);storeValue(depthKey('sweep',pid,config.researchMode,config.depth),result).catch(console.warn)}else status.textContent=d.message||'Detenido';finish()};
 worker.onerror=e=>{if(myToken!==runGeneration)return;status.textContent=e.message||'Error del proceso';finish()};
 worker.postMessage({type:'run',games,config});
 }catch(e){if(myToken!==runGeneration)return;fetchingResearch=false;research.disabled=false;status.textContent=e.message;run.disabled=false;pauseBtn.disabled=stopBtn.disabled=true}});
 run.disabled=!evaluated();pauseBtn.disabled=stopBtn.disabled=true;actions.append(run,pauseBtn,stopBtn);
 const published=button('Cargar barrido de referencia',async()=>{if(worker||fetchingResearch)return;published.disabled=true;const selectedMode=research.value,h=selectedMode==='direction'?+depth.value:1,pid=project();try{if(h===2)throw Error('No hay referencia publicada a profundidad 2. Ejecuta el barrido local.');let data=null;for(const base of [root,remoteRoot]){try{const res=await fetch(new URL(selectedMode==='direction'?'mental-direction-3.json':'mental-sweep-3.json',base),{cache:'no-cache'});if(res.ok){const value=await res.json();if(value.schema==='lmm-mental-sweep'&&researchMode(value.config?.researchMode)===selectedMode&&value.totalGames===1000&&[17041,18297].includes(value.tested)&&value.corpusIdentity===corpusIdentity(m)&&sameEngine(value.engine,m.engine)){data=value;break}}}catch{}}
 if(!data)throw Error('El barrido de referencia aún no está publicado para este corpus. Puedes ejecutar tu propio barrido.');
 if(!active()||project()!==pid||research.value!==selectedMode||+depth.value!==h&&selectedMode==='direction'||worker||fetchingResearch)return;renderSweep(data,out);status.textContent='Barrido de referencia cargado';await storeValue(depthKey('sweep',pid,selectedMode,h),data);
 }catch(e){status.textContent=e.message}finally{published.disabled=false}});
 published.disabled=origin.startsWith('pilot');actions.append(published,button('Informe conjunto disponible',async()=>{try{const h=research.value==='direction'?+depth.value:1,pid=project(),mode=research.value;let linear=await stored(depthKey('sweep',pid,mode,h));if(!linear&&h===1)linear=await stored('sweep:'+pid+':'+origin+':'+mode);if(!linear&&mode==='module')linear=await stored('sweep:'+pid+':'+origin);const approx=await stored(approxKey(pid,mode,h));const valid=r=>r&&r.corpusIdentity===corpusIdentity(m)&&sameEngine(r.engine,m.engine);if(!valid(linear)&&!valid(approx))throw Error('Ejecuta o carga primero una investigación.');const {exportApproxPdf}=await import('./chess-report.mjs');await exportApproxPdf(valid(approx)?approx:null,valid(linear)?linear:null)}catch(e){alert(e.message)}}));
 const workflowLink=node('a','Ver ejecución de referencia');const workflowUrl=()=>{workflowLink.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/'+(research.value==='direction'?'mental-direction.yml':'mental-sweep.yml')};workflowUrl();workflowLink.target='_blank';workflowLink.rel='noopener noreferrer';body.append(workflowLink);

 if(!evaluated())status.textContent='No hay evaluaciones disponibles.';
 const restore=async()=>{const selectedMode=research.value,h=selectedMode==='direction'?+depth.value:1,pid=project();out.replaceChildren();status.textContent='Listo · '+modeName(selectedMode);try{let saved=await stored(depthKey('sweep',pid,selectedMode,h));if(!saved&&h===1)saved=await stored('sweep:'+pid+':'+origin+':'+selectedMode);if(!saved&&selectedMode==='module')saved=await stored('sweep:'+pid+':'+origin);if(saved&&researchMode(saved.config?.researchMode)===selectedMode&&normalizeDepth(saved.config?.depth)===h&&saved.corpusIdentity===corpusIdentity(m)&&sameEngine(saved.engine,m.engine)&&!fetchingResearch&&!worker&&active()&&project()===pid&&research.value===selectedMode&&(selectedMode!=='direction'||+depth.value===h))renderSweep(saved,out)}catch(e){console.warn(e)}};
 research.onchange=depth.onchange=()=>{describe();workflowUrl();restore()};await restore();
 }catch(e){body.replaceChildren(node('p',e.message))}
}


const approxKey=(pid,mode,h)=>depthKey('approx',pid,mode,h);
function approxRows(r){return r.groups.flatMap(g=>g.methods.flatMap(m=>m.orders.filter(o=>o.best).map(o=>({...o.best,k:o.k,groupName:groupLabel(g)}))))}
function approxRank(e,r){return r.config.researchMode==='direction'?e.metrics?.validation?.shapeError:e.validationRMSE}
function approxCSV(r){
 const header=['Modo','Profundidad','Tipo','Construcción','Método','N','Variables','Definiciones','Ecuación','Componentes','Estado','Error validación','RMSE prueba','Error forma prueba','Coseno prueba','Cobertura prueba','RMSE descriptivo','Error forma descriptivo','Complejidad'];
 const rows=[header],prefix=[modeName(r.config.researchMode),r.config.researchMode==='direction'?r.config.depth:''];
 for(const g of r.groups)for(const m of g.methods){
 for(const key of m.failedFeatures)rows.push([...prefix,'Universal',groupLabel(g),m.methodName,1,featureName(key),featureDescription(key),'','','Sin ajuste válido']);
 for(const e of m.univariate||[]){rows.push([...prefix,'Universal',groupLabel(g),m.methodName,1,e.keys.map(featureName).join(' + '),e.keys.map(featureDescription).join(' | '),e.formula,JSON.stringify(e.components||[]),e.status||'ok',r.config.researchMode==='direction'?normalizedError(e.validationRMSE,r.baseline?.validation):e.validationRMSE,e.metrics?.test?.rmse,e.metrics?.test?.shapeError,e.metrics?.test?.cosine,e.metrics?.test?.coverage,'','',e.complexity]);}
 for(const o of m.orders.filter(o=>o.k>1)){const e=o.best;rows.push([...prefix,'Universal',groupLabel(g),m.methodName,o.k,e?.names?.join(' + '),e?.keys?.map(featureDescription).join(' | '),e?.formula,JSON.stringify(e?.components||[]),e?'ok':'Sin combinación válida',e?approxRank(e,r):null,e?.metrics?.test?.rmse,e?.metrics?.test?.shapeError,e?.metrics?.test?.cosine,e?.metrics?.test?.coverage,'','',e?.complexity]);}
 }
 for(const e of r.classic)rows.push([...prefix,'Descriptivo',r.gameId,e.methodName,1,'Semijugada','Índice temporal de la partida',e.formula,JSON.stringify(e.components||[]),e.status,'','','','','',e.descriptive?.rmse,e.descriptive?.shapeError,e.complexity]);
 return '\uFEFF'+rows.map(a=>a.map(csvCell).join(';')).join('\r\n')
}
function plotApprox(r,e,align=false){
 if(!active()||!game||game.id!==r.gameId)throw Error('Esta gráfica pertenece a otra partida. Selecciona la partida '+r.gameId+' en Datos.');
 const c=window.__nPrimosCalculator;if(!c)return;const points=(e.series||[]).filter(p=>Number.isFinite(p.predicted)).map(p=>({...p}));
 if(!points.length)throw Error('No hay puntos calculables.');
 if(align){const first=points.find(p=>Number.isFinite(p.stockfish));if(first){const shift=first.stockfish-first.predicted;for(const p of points)p.predicted+=shift}}
 // Keep existing curves so several methods may be compared at once.
 const id='__lmm_chess_model_approx_'+String(e.groupId||'classic').replace(/[^a-z0-9]/gi,'_')+'_'+e.method+'_'+(e.keys?.length||1);
 const color=['#b44a3a','#298b72','#9366aa','#d48c32','#4277a6'][[...id].reduce((s,ch)=>s+ch.charCodeAt(0),0)%5];
 c.setExpression({id,latex:'(['+points.map(p=>p.ply).join(',')+'],['+points.map(p=>Number(p.predicted.toPrecision(10))).join(',')+'])',secret:true,color,points:true,lines:false});
 $('lmm-chess-research')?.close();
}
function renderApprox(r,out){
 const direction=r.config.researchMode==='direction',rankLabel=direction?'Error forma':'RMSE';
 out.replaceChildren(node('h3','47 métodos LMM · '+modeName(r.config.researchMode)+(direction?' · h='+r.config.depth:'')),node('p','Métodos seleccionados: '+r.methods.length+' · combinaciones universales examinadas: '+r.tested+' · partida para gráficas: '+(r.gameId||'—')));
 const rows=approxRows(r),sort=(a,b)=>a.validationRMSE-b.validationRMSE,classic=r.classic.filter(e=>e.status==='ok').sort((a,b)=>(direction?a.descriptive.shapeError:a.descriptive.rmse)-(direction?b.descriptive.shapeError:b.descriptive.rmse));
 if(r.counts)out.append(table(['Conjunto','Posiciones','Objetivos','RMSE referencia 0'],Object.entries(r.counts).map(([k,v])=>[k,v.positions,v.targets,fmt(r.baseline[k])])));
 if(rows.length){const winners=[];for(const kind of ['matrix','variables'])for(let k=1;k<=r.config.maxVariables;k++){const e=rows.filter(e=>e.kind===kind&&e.k===k).sort(sort)[0];if(e)winners.push(e)}out.append(node('h3','Mejores funciones universales (validación)'),table(['Tipo','N','Construcción','Método','Variables',rankLabel+' val.',rankLabel+' prueba'],winners.map(e=>[e.kind==='matrix'?'Matrices':'E-COM',e.k,e.groupName,e.methodName,e.names.join(' + '),fmt(approxRank(e,r)),fmt(direction?e.metrics?.test?.shapeError:e.metrics?.test?.rmse)])));}
 if(r.classic.length)out.append(node('h3','Ajuste descriptivo de la partida · todos los métodos'),node('p','Se ajusta sobre la partida completa. No es una evaluación universal ni una prueba independiente.'),table(['Método','Estado',rankLabel+' descriptivo','Cobertura','Complejidad'],[...classic,...r.classic.filter(e=>e.status!=='ok')].map(e=>[e.methodName,e.status,fmt(direction?e.descriptive?.shapeError:e.descriptive?.rmse),pct(e.descriptive?.coverage),e.complexity])));
 const choices=[...(rows.length?rows.sort(sort).map((e,i)=>({id:'u'+i,e,title:e.groupName+' · '+e.methodName+' · '+e.names.join(' + ')})):[]),...classic.map((e,i)=>({id:'c'+i,e,title:'Partida · '+e.methodName}))];
 if(choices.length){const choice=select(choices.map(x=>[x.id,x.title]),choices[0].id),detail=node('section');out.append(label('Inspeccionar ecuación y variables',choice),detail);const render=()=>{const e=choices.find(x=>x.id===choice.value)?.e;if(!e)return;detail.replaceChildren(node('pre',e.formula),table(['Variable','Definición','Función base f(x)','Normalización z','Transformación de dominio','Coeficiente'],e.components.map(b=>[b.key+' · '+b.name,b.definition||'Número de semijugada',b.latex,b.ztex||'—','g(x)=f(x+'+(b.inputShift||0)+')−'+(b.outputShift||0),b.coefficient])));
 for(const b of e.components){if(b.bounds)detail.append(node('p',b.key+' · Cotas: '+(b.bounds.lowerTex||'')+' ; '+(b.bounds.upperTex||'')+' · verificadas únicamente en los datos de ajuste.'))}const metric=e.metrics?.test||e.descriptive;detail.append(node('p','RMSE: '+fmt(metric?.rmse)+' · MAE: '+fmt(metric?.mae)+' · forma: '+fmt(metric?.shapeError)+' · coseno: '+fmt(metric?.cosine)+' · cobertura: '+pct(metric?.coverage)));
 const a=node('div',undefined,'chess-controls');a.append(button('Añadir gráfica original',()=>{try{plotApprox(r,e)}catch(err){alert(err.message)}}));if(direction)a.append(button('Añadir gráfica alineada',()=>{try{plotApprox(r,e,true)}catch(err){alert(err.message)}}));a.append(button('Limpiar curvas añadidas',()=>clearModels()),button('PDF de este método',async()=>{try{const {exportApproxPdf}=await import('./chess-report.mjs');await exportApproxPdf(r,null,e.method)}catch(err){alert(err.message)}}));detail.append(a)};choice.onchange=render;render();}
 const a=node('div',undefined,'chess-controls');a.append(button('CSV de métodos y variables',()=>download('LMM-metodos-'+r.config.researchMode+'-h'+r.config.depth+'.csv',approxCSV(r))),button('JSON completo',()=>download('LMM-metodos-'+r.config.researchMode+'-h'+r.config.depth+'.json',r)),button('PDF general de métodos',async()=>{try{const {exportApproxPdf}=await import('./chess-report.mjs');await exportApproxPdf(r)}catch(e){alert(e.message)}}));out.append(a);
 out.append(node('p','Adaptación multivariable: F = b + Σ cᵢgᵢ(xᵢ). Las gᵢ se ajustan con los motores univariables originales. Se examinan todas las variables individuales; para 2–4 '+(r.config.exhaustive?'se combinan todas las bases válidas':'se combinan las seis mejores')+' por método y construcción. El barrido lineal exhaustivo sigue disponible. Los métodos sin ajuste válido se registran. Los modelos no lineales pueden ser difíciles de calcular mentalmente.'));
}
async function openApproxResearch(initialMode='direction',initialDepth=1){
 if(!active())return;const dlg=dialog('lmm-chess-research','Investigación · Ajedrez'),body=section(dlg);if(worker||fetchingResearch){if(!dlg.open)dlg.showModal();return}if(!dlg.open)dlg.showModal();body.replaceChildren(node('p','Cargando biblioteca…'));
 try{const m=await loadIndex();if(!active())return;body.replaceChildren(node('p',summary(m),'chess-note'),node('h3','Aproximaciones LMM · 47 métodos'));
 const mode=select([['direction','Dirección de Stockfish'],['module','Módulo de Stockfish']],researchMode(initialMode)),depth=select([['1','1 · jugada propia'],['2','2 · jugada propia y respuesta rival']],String(normalizeDepth(initialDepth))),line=select([['both','Funciones universales + curva de la partida'],['universal','Funciones universales de la posición'],['classic','Solo curva de la partida seleccionada']],'both'),scope=select([['both','Matrices y E-COM'],['matrix','Solo matrices'],['variables','Solo E-COM']],'both'),perspective=select([['both','Ambas perspectivas'],['signed','Matriz firmada'],['difference','Blancas − negras']],'both'),max=select(['1','2','3','4'],'3'),iterations=num(8,1,100),methods=select([['all','Todos (47)'],...LMM_METHODS.map(x=>[x.id,x.name])],'all');
 const exhaustive=node('input');exhaustive.type='checkbox';exhaustive.checked=true;
 const nav=node('div',undefined,'chess-controls');nav.append(button('Barrido lineal exhaustivo',()=>openResearch(mode.value,+depth.value)),button('47 métodos LMM (actual)',()=>{}),button('Generador avanzado',()=>openAdvancedResearch(mode.value,+depth.value)));nav.children[1].disabled=true;body.append(nav);
 const controls=node('div',undefined,'chess-controls');controls.append(label('Objetivo',mode),label('Profundidad',depth),label('Línea de investigación',line),label('Variables',scope),label('Perspectiva matricial',perspective),label('Máximo de variables',max),label('Método',methods),label('Iteraciones por método de búsqueda',iterations),label('Todas las combinaciones (más lento)',exhaustive));body.append(controls);
 body.append(node('p','Profundidad 1 es el objetivo principal. Profundidad 2 compara los extremos de una jugada y su respuesta observada, sin búsqueda futura. Las funciones universales reciben solo variables de la posición evaluada. La aproximación de curva usa la partida seleccionada, no predice posiciones desconocidas. Todos los métodos sobre el corpus completo pueden requerir mucho procesamiento. La adaptación no lineal usa hasta 128 puntos agrupados para construir cada curva base y evalúa los finalistas en las particiones completas.'));
 const status=node('p','Listo'),progress=node('progress'),out=node('section'),actions=node('div',undefined,'chess-controls');progress.max=1;progress.value=0;body.append(actions,progress,status,out);
 const fields=[mode,depth,line,scope,perspective,max,iterations,methods,exhaustive];const sync=()=>{depth.disabled=mode.value!=='direction';scope.disabled=perspective.disabled=max.disabled=exhaustive.disabled=line.value==='classic'};sync();
 const lock=v=>{for(const x of fields)x.disabled=v;if(!v)sync();for(const x of nav.children)x.disabled=v||x===nav.children[1]};
 const pause=button('Pausar',()=>{if(worker){const b=pause.textContent==='Pausar';worker.postMessage({type:b?'pause':'resume'});pause.textContent=b?'Reanudar':'Pausar'}});
 const stop=button('Detener',()=>{runGeneration++;fetchingResearch=false;worker?.terminate();worker=null;lock(false);start.disabled=!evaluated();pause.disabled=stop.disabled=true;status.textContent='Detenido. No se guardó una investigación incompleta.'});
 const restore=async()=>{const pid=project(),md=mode.value,h=md==='direction'?+depth.value:1;out.replaceChildren();status.textContent='Listo · '+modeName(md);try{const r=await stored(approxKey(pid,md,h));if(r&&r.corpusIdentity===corpusIdentity(m)&&sameEngine(r.engine,m.engine)&&active()&&pid===project()&&mode.value===md&&(md!=='direction'||+depth.value===h)&&!worker&&!fetchingResearch)renderApprox(r,out)}catch(e){console.warn(e)}};
 const start=button('Iniciar comparación de métodos',async()=>{const pid=project(),token=++runGeneration,config={researchMode:mode.value,depth:mode.value==='direction'?+depth.value:1,line:line.value,scope:scope.value,perspective:perspective.value,maxVariables:+max.value,iterations:+iterations.value,exhaustive:exhaustive.checked,methods:methods.value==='all'?LMM_METHODS.map(x=>x.id):[methods.value],seed:28411};lock(true);start.disabled=true;stop.disabled=false;pause.disabled=true;fetchingResearch=true;out.replaceChildren();progress.value=0;
 try{const chosen=await loadGame(selected||m.games[0].id),games=[];if(config.line!=='classic'){for(let i=0;i<m.games.length;i+=8){games.push(...await Promise.all(m.games.slice(i,i+8).map(g=>loadGame(g.id))));if(token!==runGeneration||!active()||pid!==project())return;status.textContent='Cargando partidas '+games.length+'/'+m.games.length;}}
 if(token!==runGeneration||!active()||pid!==project())return;
 fetchingResearch=false;worker=new Worker(new URL('./lmm-approximation-worker.mjs',import.meta.url),{type:'module'});pause.disabled=false;pause.textContent='Pausar';const finish=()=>{worker?.terminate();worker=null;lock(false);start.disabled=!evaluated();pause.disabled=stop.disabled=true};
 worker.onmessage=({data:d})=>{if(token!==runGeneration||!active()||pid!==project())return;if(d.type==='phase'||d.type==='group'){progress.max=d.total||1;progress.value=d.done||0;status.textContent=d.message||'Completado '+d.id;return}if(d.type==='result'){const r={...d.result,engine:m.engine,source:m.source,origin,corpusIdentity:corpusIdentity(m)};renderApprox(r,out);storeValue(approxKey(pid,config.researchMode,config.depth),r).catch(console.warn);status.textContent='Comparación terminada';progress.value=progress.max}else status.textContent=d.message||'Detenido';finish()};worker.onerror=e=>{if(token!==runGeneration)return;status.textContent=e.message||'Error del proceso';finish()};worker.postMessage({type:'run',games,selectedGame:chosen,config});
 }catch(e){if(token!==runGeneration)return;fetchingResearch=false;lock(false);start.disabled=!evaluated();pause.disabled=stop.disabled=true;status.textContent=e.message}});
 start.disabled=!evaluated();pause.disabled=stop.disabled=true;actions.append(start,pause,stop);
 const reference=button('Cargar investigación oficial H1 (47 métodos)',async()=>{if(worker||fetchingResearch)return;const pid=project();reference.disabled=true;try{let r=null;for(const base of [root,remoteRoot])try{const res=await fetch(new URL('approx-direction-h1.json',base),{cache:'no-cache'});if(res.ok){const x=await res.json();if(x.schema==='lmm-chess-approximations'&&x.config?.researchMode==='direction'&&x.config.depth===1&&x.config.exhaustive===true&&x.config.maxVariables===3&&x.methods?.length===47&&x.groups?.length===19&&x.groups.every(g=>g.methods?.length===47)&&x.totalGames===1000&&x.corpusIdentity===corpusIdentity(m)&&sameEngine(x.engine,m.engine)){r=x;break}}}catch{}
 if(!r)throw Error('La investigación H1 todavía no está publicada para este corpus.');
 if(!active()||pid!==project()||worker||fetchingResearch||mode.value!=='direction'||+depth.value!==1)return;
 renderApprox(r,out);await storeValue(approxKey(pid,'direction',1),r);status.textContent='Investigación oficial H1 cargada. Partida de comparación: '+r.gameId;
 }catch(e){status.textContent=e.message}finally{reference.disabled=mode.value!=='direction'||+depth.value!==1||origin.startsWith('pilot')}});
 const link=node('a','Ver progreso de la investigación H1');link.href='https://github.com/magalarza726-del/Mate-fx/actions/runs/46570711050';link.target='_blank';link.rel='noopener noreferrer';actions.append(reference,link);
 const syncReference=()=>{reference.disabled=mode.value!=='direction'||+depth.value!==1||origin.startsWith('pilot')};syncReference();
 mode.onchange=depth.onchange=()=>{sync();syncReference();restore()};line.onchange=sync;await restore();
 }catch(e){body.replaceChildren(node('p',e.message))}
}

async function openFruitLab(){
 if(!active())return;
 const dlg=dialog('lmm-fruit-lab','Fruit Optimization Lab'),body=section(dlg);
 for(const id of ['lmm-chess-data','lmm-chess-research'])if($(id)?.open)$(id).close();
 if(!dlg.open)dlg.showModal();body.replaceChildren(node('p','Cargando…'));
 try{const m=await loadIndex(),pid=project();if(origin!=='packaged')throw Error('Fruit-FX requiere el corpus oficial publicado. Actualiza Datos para consultar los resultados.');
  const {renderFruitLab}=await import('./fruit-lab-ui.mjs');
  await renderFruitLab(body,{official:m,loadGame,selected,sourceRoot:corpusRoot,active:()=>active()&&project()===pid&&dlg.open});
 }catch(e){body.replaceChildren(node('p',e.message))}
}
window.__lmmChess={openData,openResearch,openFruitLab};
window.addEventListener('gmr:project-switched',()=>{epoch++;runGeneration++;fetchingResearch=false;if(worker){worker.terminate();worker=null}game=null;selected=null;last=null;for(const id of ['lmm-chess-data','lmm-chess-research','lmm-fruit-lab'])if($(id)?.open)$(id).close();clearModels();if(active())startProject().catch(console.error)});
if(active())startProject().catch(console.error);

async function openSelectionResearch(initialDepth=2){
 if(!active())return;
 const dlg=dialog('lmm-chess-selection','Investigación · Selección de Stockfish'),body=section(dlg);
 // Close the previous research dialog before opening this one.
 const prev=$('lmm-chess-research');if(prev?.open)prev.close();
 if(!dlg.open)dlg.showModal();
 const depth=select([['1','H1 · solo jugada propia'],['2','H2 · jugada propia + peor respuesta rival'],['3','H3 · 3 semijugadas'],['4','H4 · 4 semijugadas'],['5','H5 · 5 semijugadas']],String(initialDepth));const intro=node('p');body.replaceChildren(node('h3','Ranking de todas las jugadas legales'),label('Profundidad',depth),intro);
 const actions=node('div',undefined,'chess-controls'),status=node('p','Cargando resultados…'),out=node('section');
 const workflow=node('a','Ver simulación oficial en GitHub Actions');workflow.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/lmm-selection-h1.yml';workflow.target='_blank';workflow.rel='noopener noreferrer';
 body.append(actions,workflow,status,out);
 let request=0;const reload=async()=>{const token=++request,h=+depth.value;workflow.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/'+(h>=3?'lmm-depth-study.yml':'lmm-selection-h'+h+'.yml');intro.textContent=h>=3?'H'+h+': panel fijo de evaluadores, alpha-beta de ventana completa por jugada raíz, presupuesto explícito y último ranking completo como fallback. Comparación H1–H5 sobre las mismas posiciones.':h===2?'H2: minimax sobre todas las respuestas legales del rival en validación y prueba. Entrenamiento con respuesta proxy por material, preselección y frontera de Pareto.':'H1: evaluación estática de la posición tras la jugada propia. Selección por Top 1 en validación.';out.replaceChildren();status.textContent='Consultando resultados…';try{
  const m=await loadIndex();let data=null;for(const base of [root,remoteRoot]){try{const r=await fetch(new URL('selection-h'+h+'-summary.json',base),{cache:'no-cache'});if(r.ok){const x=await r.json();if(x.schema===(h>=3?'lmm-depth-study':'lmm-selection-h'+h)&&x.config.depth===h&&x.corpusIdentity===corpusIdentity(m)){data=x;break}}}catch{}}
  if(token!==request)return;if(!data){status.textContent='La simulación aún no ha publicado resultados para este corpus. Consulta la ejecución oficial.';return}
  if(h>=3){renderDepthStudy(data,h,out,status);return}
  status.textContent='Resultado publicado · '+data.tested+' combinaciones examinadas · '+data.valid+' válidas';
  out.append(node('p',data.reference.engine+' · '+data.reference.nodesPerMove+' nodos por jugada legal · '+data.reference.skipped+' partidas excluidas por duplicación o falta de posiciones.'));
  out.append(table(['Partición','Posiciones','Jugadas legales',...(h===2?['Hojas H2']:[])],Object.entries(data.counts).map(([k,v])=>[k,v.positions,v.moves,...(h===2?[v.leaves]:[])])));if(h===2)out.append(node('p','Candidatos con minimax completo: '+data.fullMinimax+' · frontera de Pareto: '+data.pareto.length+' funciones. Pareto se calcula exclusivamente con validación.'));
  const metric=(x)=>[pct(x.top1),pct(x.top3),pct(x.top5),fmt(x.spearman),fmt(x.kendall),fmt(x.cpLoss),pct(x.coverage)];
  out.append(node('h3','Referencias en prueba'),table(['Referencia','Top 1','Top 3','Top 5','Spearman','Kendall','Pérdida cp','Cobertura'],Object.entries(data.baseline.test).map(([k,v])=>[k,...metric(v)])));
  out.append(node('h3','Mejores funciones por tipo y número de variables'),table(['Grupo','N','Método','Variables','Top 1 val.','Top 1 prueba','Top 3','Top 5','Spearman','Kendall','Pérdida cp','Cobertura'],data.best.flatMap(b=>b.leaders.slice(0,1).map(e=>[e.group,e.k,e.methodName,e.keys.join(' + '),pct(e.validation.top1),...metric(e.test)]))));
  if(h===2){out.append(node('h3','Frontera de Pareto · validación'),table(['Grupo','Método','Variables','Top1 val','Top3 val','Kendall val','Pérdida cp val','Coste mental','Complejidad','Top1 prueba'],data.pareto.map(e=>[e.group,e.methodName,e.keys.join(' + '),pct(e.validation.top1),pct(e.validation.top3),fmt(e.validation.kendall),fmt(e.validation.cpLoss),e.mentalCost,e.complexity,pct(e.test.top1)])));if(data.prior)out.append(node('h3','Función lineal previa: x13 − 0,43678 x9'),table(['Profundidad','Top 1','Top 3','Top 5','Spearman','Kendall','Pérdida cp','Cobertura'],Object.entries(data.prior.test).map(([k,v])=>[k,...metric(v)])));}for(const b of data.best){const e=b.leaders[0];if(!e)continue;out.append(node('h3',e.group+' · '+e.k+' variable(s)'),node('pre',e.formula));for(const c of e.components)out.append(node('p',c.name+' · '+c.latex+' · desplazamientos '+c.inputShift+', '+c.outputShift))}
  const exports=node('div',undefined,'chess-controls');exports.append(button('JSON resultados',()=>download('LMM-seleccion-H'+h+'.json',data)),button('CSV ranking',()=>{const esc=x=>'"'+String(x??'').replaceAll('"','""')+'"';const rows=[['grupo','método','variables','ecuación','Top1 val','Top1 prueba','Top3 prueba','Top5 prueba','Spearman','Kendall','pérdida cp','cobertura','componentes'],...data.leaders.map(e=>[e.group,e.methodName,e.keys.join('+'),e.formula,e.validation.top1,e.test.top1,e.test.top3,e.test.top5,e.test.spearman,e.test.kendall,e.test.cpLoss,e.test.coverage,JSON.stringify(e.components)])];download('LMM-seleccion-H'+h+'.csv',rows.map(r=>r.map(esc).join(';')).join('\n'))}));out.append(exports);
 }catch(e){status.textContent=e.message}};
 depth.onchange=reload;actions.append(button('Actualizar resultados',reload),button('H1–H4 · hasta 7 variables',()=>{dlg.close();openWideStudy()}),button('E-COM 2.0 · investigación',()=>{dlg.close();openEcomV2()}),button('Laboratorio E-COM · precisión y esfuerzo',()=>{dlg.close();openEcomLab()}),button('Mental Hybrid · matrices y E-COM',()=>{dlg.close();openMentalHybrid()}),button('Cálculo mental selectivo',()=>{dlg.close();openMentalSelective()}),button('Investigación final · cálculo mental',()=>{dlg.close();openMentalFinal()}),button('Volver a Dirección / Módulo',()=>{dlg.close();openResearch()}));await reload();
}

function renderDepthStudy(data,h,out,status){
 const level=data.levels[h],metric=x=>x?[pct(x.top1),pct(x.top3),pct(x.top5),fmt(x.spearman),fmt(x.kendall),fmt(x.cpLoss)]:['—','—','—','—','—','—'];
 status.textContent='H'+h+' · estudio de profundidad publicado';
 out.append(node('p',level.test.positions+' posiciones de prueba · '+level.test.legalMoves+' alternativas · '+data.config.nodeBudgetPerIteration+' nodos por iteración / posición / evaluador. Los rankings incompletos no se mezclan con los exactos.'));
 out.append(node('h3','Prueba: rendimiento operativo con fallback'),table(['Modelo','H objetivo completado','Top 1','Top 3','Top 5','Spearman','Kendall','Pérdida cp','Nodos acumulados'],level.test.models.map(m=>[m.name,pct(m.exactRate),...metric(m.fallbackMetrics),m.totalNodes])));
 out.append(node('h3','Solo posiciones completadas a H'+h),table(['Modelo','N','Top 1','Top 3','Top 5','Spearman','Kendall','Pérdida cp'],level.test.models.map(m=>[m.name,m.exactCount,...metric(m.exactMetrics)])));
 out.append(node('h3','Comparación H1–H'+h+' · Top 1 operativo'),table(['Modelo',...Object.keys(data.levels).map(k=>'H'+k)],data.config.panel.map(m=>[m.name,...Object.values(data.levels).map(l=>pct(l.test.models.find(x=>x.id===m.id).fallbackMetrics.top1))])));
 for(const m of data.config.panel)out.append(node('p',m.name+' · '+m.formula));
 out.append(button('JSON H'+h,()=>download('LMM-depth-H'+h+'.json',data)));
 const compareLink=node('a','Comparación H1–H5 completa (JSON)');compareLink.href=new URL('selection-depth-comparison.json',root).href;compareLink.target='_blank';compareLink.rel='noopener noreferrer';out.append(compareLink);
}

async function openWideStudy(){
 if(!active())return;
 const dlg=dialog('lmm-chess-wide','Investigación H1–H4 · 1 a 7 variables'),body=section(dlg),status=node('p','Cargando…'),out=node('section'),actions=node('div',undefined,'chess-controls');
 const h=select([['1','H1'],['2','H2'],['3','H3'],['4','H4']],'4'),link=node('a','Ejecución oficial de las funciones ampliadas');
 link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/lmm-wide-study.yml';link.target='_blank';link.rel='noopener noreferrer';
 body.replaceChildren(node('p','Comparación de funciones lineales de 1–7 variables E-COM y Frobenius, seleccionadas mediante búsqueda progresiva. Se preservan los seis evaluadores previos.'),label('Profundidad',h),actions,link,status,out);
 if(!dlg.open)dlg.showModal();
 let token=0;const reload=async()=>{const id=++token;out.replaceChildren();status.textContent='Consultando…';try{
  const m=await loadIndex();let d=null;for(const base of [root,remoteRoot])try{const r=await fetch(new URL('selection-wide-h1-h4.json',base),{cache:'no-cache'});if(r.ok){const v=await r.json();if(v.schema==='lmm-wide-study'&&v.config.maxVariables===7&&v.corpusIdentity===corpusIdentity(m)){d=v;break}}}catch{}
  if(id!==token)return;
  if(!d){status.textContent='Todavía no hay informe publicado. Consulta la ejecución oficial.';return}
  const l=d.levels[h.value],fmtRow=r=>[r.model.name,r.model.keys?.length||1,r.model.formula,pct(r.validation.fallbackMetrics.top1),pct(r.test.fallbackMetrics.top1),pct(r.test.fallbackMetrics.top3),pct(r.test.fallbackMetrics.top5),fmt(r.test.fallbackMetrics.kendall),fmt(r.test.fallbackMetrics.cpLoss),pct(r.test.exactRate)];
  status.textContent='Publicado · '+d.training.reduce((s,t)=>s+t.tested,0)+' combinaciones examinadas · '+d.panel.length+' evaluadores';
  const columns=['Evaluador','N','Función','Top1 val','Top1 prueba','Top3 prueba','Top5 prueba','Kendall','Pérdida cp','Profundidad completa'];
  out.append(node('h3','Mejor función por número de variables (elegida en validación)'),table(columns,l.bestBySize.filter(x=>x.winner).map(x=>fmtRow(x.winner))));
  out.append(node('h3','Todos los evaluadores (ordenados por validación)'),table(columns,l.all.map(fmtRow)));
  out.append(node('h3','Top 1 operativo H1–H4'),table(['Modelo','H1','H2','H3','H4'],d.panel.map(m=>[m.name,...[1,2,3,4].map(n=>pct(d.levels[n].all.find(r=>r.model.id===m.id).test.fallbackMetrics.top1))])));
  out.append(node('p','Diferencia Top 1 entre los mejores ampliado y previo, seleccionados en validación: '+fmt(l.top1Difference.estimate*100)+' puntos porcentuales. Intervalo bootstrap descriptivo: '+l.top1Difference.interval95.map(v=>fmt(v*100)).join(' a ')+'.'));
  out.append(node('p','Comparación exacta común: '+l.paired.n+' posiciones. Pareto (validación): '+l.pareto.join(', ')));
  out.append(button('JSON resultados',()=>download('LMM-H1-H4-7-variables.json',d)));
 }catch(e){if(id===token)status.textContent=e.message}};
 h.onchange=reload;actions.append(button('Actualizar resultados',reload),button('Volver',()=>{dlg.close();openSelectionResearch(4)}));await reload();
}

async function openEcomV2(){
 if(!active())return;
 const dlg=dialog('lmm-ecom-v2','E-COM 2.0 · investigación'),body=section(dlg),out=node('section'),status=node('p','Consultando…'),controls=node('div',undefined,'chess-controls');
 const h=select([['1','H1'],['2','H2'],['3','H3'],['4','H4']],'4'),link=node('a','Simulaciones E-COM 2.0');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/lmm-ecom-v2.yml';link.target='_blank';link.rel='noopener noreferrer';
 body.replaceChildren(node('p','Catálogo versionado, tres perfiles, ajuste directo de profundidad, quietud y ablación. Las herramientas anteriores se conservan.'),label('Profundidad',h),controls,link,status,out);if(!dlg.open)dlg.showModal();
 let seq=0;const reload=async()=>{const id=++seq;out.replaceChildren();status.textContent='Consultando…';try{
 const {V2_CATALOG}=await import('./ecom-v2.mjs');const m=await loadIndex();let d=null;for(const base of [root,remoteRoot])try{const r=await fetch(new URL('ecom-v2-summary.json',base),{cache:'no-cache'});if(r.ok){const v=await r.json();if(v.schema==='lmm-ecom-v2'&&v.corpusIdentity===corpusIdentity(m)){d=v;break}}}catch{}
 if(id!==seq)return;
 if(d){const l=d.levels[h.value];status.textContent='Resultados publicados · H'+h.value;
 const metric=(r)=>[pct(r.operational.top1),pct(r.operational.top3),pct(r.operational.top5),fmt(r.operational.kendall),fmt(r.operational.cpLoss),pct(r.exactRate)];
 out.append(table(['Modelo','Perfil','Coste estimado','Top1 validación','Top1 prueba','Top3','Top5','Kendall','Pérdida cp','H completo'],l.all.map(r=>[r.model.name,r.model.profile,r.model.mentalCost,pct(r.validation.operational.top1),...metric(r.test)])));
 for(const r of l.all.filter(x=>['mental','advanced','computational'].includes(x.model.profile)&&!x.model.q))out.append(node('h3',r.model.name),node('pre',r.model.formula));
 out.append(node('h3','Ablaciones en validación'),table(['Modelo','N','Top1 completo','Top1 sin término'],l.ablation.map(r=>[r.model.name,r.with.n,pct(r.with.operational.top1),pct(r.without.operational.top1)])),node('p','Pareto: '+l.pareto.join(', ')),node('h3','Correlaciones fuertes en entrenamiento'),table(['A','B','Pearson'],d.audit.correlations.map(r=>[r.a,r.b,fmt(r.r)])),button('Descargar JSON',()=>download('LMM-E-COM-2.0.json',d)));
 }else status.textContent='Simulación aún sin informe publicado.';
 out.append(node('h3','Catálogo de variables'),table(['ID','Nombre','Definición','Versión'],V2_CATALOG.map(x=>[x.id,x.name,x.description,x.version])));
 }catch(e){if(id===seq)status.textContent=e.message}};h.onchange=reload;controls.append(button('Actualizar',reload),button('Volver',()=>{dlg.close();openSelectionResearch(4)}));await reload();
}

async function openEcomLab(){
 if(!active())return;
 const dlg=dialog('lmm-ecom-lab','Laboratorio E-COM · precisión y esfuerzo'),body=section(dlg),out=node('section'),status=node('p','Consultando…'),controls=node('div',undefined,'chess-controls'),link=node('a','Ejecución oficial');
 link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/lmm-ecom-lab.yml';link.target='_blank';link.rel='noopener noreferrer';
 body.replaceChildren(node('p','Ablaciones fijas y reajustadas, valores materiales, movilidad por pieza, especialización, consenso, búsqueda selectiva y torneo piloto. Los resultados anteriores permanecen intactos.'),controls,link,status,out);if(!dlg.open)dlg.showModal();
 let seq=0;const reload=async()=>{const id=++seq;out.replaceChildren();status.textContent='Consultando…';try{
 const m=await loadIndex();let d=null;for(const base of [root,remoteRoot])try{const r=await fetch(new URL('ecom-lab-summary.json',base),{cache:'no-cache'});if(r.ok){const v=await r.json();if(v.schema==='lmm-ecom-lab'&&v.corpusIdentity===corpusIdentity(m)){d=v;break}}}catch{}
 if(id!==seq)return;if(!d){status.textContent='Simulaciones sin informe consolidado aún.';return}
 status.textContent='Informe publicado';
 const cols=['Modelo','Familia','Variables','Coste mental estimado','Top1 val','Top1 prueba','Top3','Top5','Kendall','Pérdida cp'];
 for(const c of d.calibration){out.append(node('h3','H'+c.depth+' · '+c.tested+' funciones'),table(cols,c.finalists.map(r=>[r.model.id,r.model.family,r.model.complexity,r.model.mentalCost,pct(r.validation.top1),pct(r.test.top1),pct(r.test.top3),pct(r.test.top5),fmt(r.test.kendall),fmt(r.test.cpLoss)])),node('p','Pareto: '+c.pareto.join(', ')),node('h4','Ablación'),table(['Modelo','Omitida','Top1 completo','Top1 fijo','Top1 reajustado'],c.ablation.map(a=>[a.parent,a.omitted,pct(a.base.top1),pct(a.fixed.top1),a.refit?pct(a.refit.metrics.top1):'—'])))}
 for(const [h,l] of Object.entries(d.deep))out.append(node('h3','H'+h+' · ajuste directo'),table(cols,l.all.map(r=>[r.model.id,r.model.family,r.model.complexity,r.model.mentalCost,pct(r.validation.top1),pct(r.test.top1),pct(r.test.top3),pct(r.test.top5),fmt(r.test.kendall),fmt(r.test.cpLoss)])),node('p','Seleccionado con 100 raíces: '+l.selected[100].model.id));
 out.append(node('h3','Búsqueda selectiva'),table(['Variante','Top1','Top3','Top5','Nodos'],Object.entries(d.adaptive).map(([k,r])=>[k,pct(r.metrics.top1),pct(r.metrics.top3),pct(r.metrics.top5),r.nodes])));
 for(const [k,s] of Object.entries(d.tournament.standings))out.append(node('h3','Torneo · '+k),table(['COM','G','V','T','D','Sin resolver','Puntuación resuelta'],s.map(r=>[r.id,r.games,r.wins,r.draws,r.losses,r.unresolved,r.scoreResolved===null?'—':pct(r.scoreResolved)])));
 out.append(button('JSON completo',()=>download('LMM-E-COM-lab.json',d)));
 }catch(e){if(id===seq)status.textContent=e.message}};controls.append(button('Actualizar',reload),button('Volver',()=>{dlg.close();openSelectionResearch(4)}));await reload();
}

async function openMentalHybrid(){
 if(!active())return;
 const dlg=dialog('lmm-mental-hybrid','LMM Mental Hybrid · matrices y E-COM'),body=section(dlg),controls=node('div',undefined,'chess-controls'),status=node('p','Consultando…'),out=node('section'),manual=node('section'),link=node('a','Simulaciones oficiales');
 link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/lmm-mental-hybrid.yml';link.target='_blank';link.rel='noopener noreferrer';
 const fen=node('textarea');fen.rows=2;fen.value=new Chess().fen();fen.placeholder='Pega la posición FEN';
 const {BASE_PANEL,MENTAL_EXAMPLES,manualBreakdown}=await import('./mental-hybrid.mjs'),{MENTAL_MATRIX_CATALOG}=await import('./mental-matrix.mjs'),{V2_CATALOG}=await import('./ecom-v2.mjs');
 const catalog=new Map(MENTAL_MATRIX_CATALOG.map(x=>[x.id,x])),ecomCatalog=new Map(V2_CATALOG.map(x=>[x.id,x])),initialModels=[...BASE_PANEL,...MENTAL_EXAMPLES],models=new Map(initialModels.map(m=>[m.id,m]));
 const choice=select(initialModels.map(m=>[m.id,m.name]),'Ejemplo HYBRID'),depth=select([['1','H1'],['2','H2'],['3','H3'],['4','H4']],'2'),mode=select([['direction','Dirección · ranking'],['module','Módulo · error calibrado']],'direction');
 const evaluate=()=>{manual.replaceChildren();try{
  const b=new Chess(fen.value.trim()),model=models.get(choice.value),r=manualBreakdown(b,model);
  manual.append(node('h3','Evaluación estática · blancas menos negras'),node('p',model.formula+' = '+fmt(r.score)),table(['Variable','Blancas','Negras','Diferencia','Coeficiente','Aporte'],r.terms.map(t=>[t.key,t.white??'—',t.black??'—',fmt(t.difference),fmt(t.weight),fmt(t.contribution)])));
  if(model.family==='demonstration')manual.append(node('p','Ejemplo ilustrativo; coeficientes aún no validados experimentalmente.'));
  for(const t of r.terms.filter(t=>ecomCatalog.has(t.key))){const x=ecomCatalog.get(t.key);manual.append(node('p',t.key+' · '+x.name+': '+(x.description||'')));}
  for(const t of r.terms.filter(t=>catalog.has(t.key))){manual.append(node('h4',catalog.get(t.key).name),node('p',catalog.get(t.key).description));for(const c of ['white','black'])manual.append(node('p',c==='white'?'Blancas':'Negras'),table(['Fila',...'abcdefgh'],r.matrix[c].layers[t.key].map((row,i)=>[8-i,...row])));}
  manual.append(node('p','Enlaces de apoyo dirigidos (sin reyes): Blancas '+r.matrix.white.edges.map(x=>x.join('→')).join(', ')+'; Negras '+r.matrix.black.edges.map(x=>x.join('→')).join(', ')+'. Las matrices son ayudas visuales; solo suma los conteos. No son una garantía táctica.'));
 }catch(e){manual.append(node('p',e.message))}};
 body.replaceChildren(node('p','Prioridad mental: material y hasta cuatro términos adicionales, coeficientes pequeños, coste ordinal. Se conservan todos los métodos anteriores.'),label('FEN para cálculo manual',fen),label('Función',choice),button('Desglosar posición',evaluate),manual,label('Profundidad',depth),label('Objetivo',mode),controls,link,status,out);
 if(!dlg.open)dlg.showModal();
 let seq=0;const reload=async()=>{const id=++seq;out.replaceChildren();status.textContent='Consultando…';try{
 const m=await loadIndex();let d=null;
 for(const base of [root,remoteRoot])try{const r=await fetch(new URL('mental-hybrid-summary.json',base),{cache:'no-cache'});if(r.ok){const v=await r.json();if(v.schema==='lmm-mental-hybrid'&&v.corpusIdentity===corpusIdentity(m)){d=v;break}}}catch{}
 if(id!==seq)return;
 if(d){
 for(const f of d.fit)for(const r of f.finalists)models.set(r.model.id,r.model);
 const old=choice.value;choice.replaceChildren(...[...models.values()].map(m=>{const o=node('option',m.id+' · '+m.formula);o.value=m.id;return o}));choice.value=models.has(old)?old:'F2';
 status.textContent='Resultados publicados';const h=Number(depth.value),f=d.fit.find(x=>x.h===h);
 if(f){
 const selected=new Set(Object.values(f.selections).map(x=>x[mode.value])),rows=f.finalists.filter(r=>selected.has(r.model.id)||r.model.family==='reference'||r.model.family==='control');
 out.append(node('h3','H'+h+' · '+mode.value),table(['Modelo','Familia','Coste','Top1 val','Top1 prueba','Top1 externa','Pérdida externa cp','MAE externa cp','Fórmula'],rows.map(r=>[r.model.id,r.model.family,r.model.mentalCost,pct(r.validation.top1),pct(r.test.top1),pct(r.external.top1),fmt(r.external.cpLoss),fmt(r.external.magnitude.mae),r.model.formula])));
 out.append(node('p','MAE: escala positiva ajustada en entrenamiento, solo alternativas con puntuación numérica. Pareto: '+f.pareto.join(', ')),node('h3','Ablación en validación'),table(['Modelo','Omitida','Top1 completo','Top1 sin término'],f.ablation.map(a=>[a.parent,a.omitted,pct(a.full.top1),pct(a.without.top1)])));
 }else{const x=d.deep[h];out.append(node('p','H'+h+' · selección previa por validación H2; sin ajuste nuevo. Resultados operativos.'+ (mode.value==='module'?' Error calibrado de Módulo solo disponible H1/H2.':'')));for(const [k,p] of Object.entries(x))out.append(node('h3',k+' · '+p.n+' posiciones'),table(['Modelo','Top1','Top3','Pérdida cp','H completo','Nodos','ms'],p.results.map(r=>[r.model.id,pct(r.operational.top1),pct(r.operational.top3),fmt(r.operational.cpLoss),r.exactCount,r.nodes,r.ms])),node('p','Consenso ordinal: '+pct(p.consensus.top1)+' Top1. Exacto común sin quietud: '+p.commonExactN));}
 out.append(button('Descargar JSON',()=>download('LMM-Mental-Hybrid.json',d)));
 }else status.textContent='Simulación sin informe consolidado todavía; el desglose de referencias está disponible.';
 out.append(node('h3','Catálogo mental de matrices y grafos'),table(['ID','Nombre','Cómo contar','Coste ordinal'],MENTAL_MATRIX_CATALOG.map(x=>[x.id,x.name,x.description,x.cost])));
 }catch(e){if(id===seq)status.textContent=e.message}};
 controls.append(button('Actualizar resultados',reload),button('Volver',()=>{dlg.close();openSelectionResearch(4)}));choice.onchange=evaluate;depth.onchange=reload;mode.onchange=reload;evaluate();await reload();
}

async function openMentalSelective(){
 if(!active())return;
 const {searchMental,MODELS,BUDGETS,PROFILES}=await import('./mental-selective.mjs');
 const dlg=dialog('lmm-mental-selective','Cálculo mental selectivo · entrenador'),body=section(dlg),fen=node('textarea'),move=node('input'),output=node('section'),report=node('section'),status=node('p','Consultando informes…');
 fen.value=new Chess().fen();fen.rows=2;move.placeholder='Tu jugada en UCI (e2e4)';
 const model=select(MODELS,'F11'),budget=select(BUDGETS.map(String),'50'),profile=select(PROFILES,'quiet3');
 const solve=()=>{output.replaceChildren();try{const b=new Chess(fen.value.trim()),k=b.fen().split(' ').slice(0,4).join(' '),r=searchMental(b,new Map([[k,1]]),model.value,Number(budget.value),profile.value,711);
 const guess=move.value.trim().toLowerCase(),m=r.ranking.find(x=>x.uci===guess);
 output.append(node('h3','Resultado del ejercicio'),node('p','Selección: '+r.uci+' · H'+r.depth+' · quietud completada: '+(r.quietCompleted?'sí':'no')),node('p','Tu respuesta: '+(guess||'sin respuesta')+(m?' · puntuación '+fmt(m.score):' · fuera del ranking final')),node('p','Evaluaciones '+r.evaluations+'/'+r.budget+' · inspecciones '+r.inspections+' · esfuerzo ordinal '+r.effort+' · candidatas examinadas '+r.screened+'/'+r.legal),table(['Jugada UCI','Evaluación'],r.ranking.map(x=>[x.uci,fmt(x.score)])),table(['H','Quietud','Ronda completa','Evaluaciones acumuladas','Candidatas'],r.trace.map(t=>[t.depth,t.quiet||0,t.complete?'Sí':'No',t.evaluations,t.ranked])));
 }catch(e){output.append(node('p',e.message))}};
 const reload=async()=>{report.replaceChildren();status.textContent='Consultando informes…';try{const m=await loadIndex();let d=null,e=null;
 for(const base of [root,remoteRoot]){try{const r=await fetch(new URL('mental-selective-summary.json',base),{cache:'no-cache'});if(r.ok){const v=await r.json();if(v.schema==='lmm-mental-selective'&&v.corpusIdentity===corpusIdentity(m))d=v}}catch{}try{const r=await fetch(new URL('mental-selective-elo-summary.json',base),{cache:'no-cache'});if(r.ok){const v=await r.json();if(v.schema==='lmm-mental-selective-elo')e=v}}catch{}}
 if(!d){status.textContent='Investigación aún sin informe consolidado';return}
 status.textContent='Informe de posiciones publicado'+(e?' · torneo publicado':' · torneo pendiente');
 const rows=d.results.filter(x=>d.winners.includes(x.id));report.append(table(['Modelo','Presupuesto','Perfil elegido en validación','Top1 interno','Top1 externo','Top3 externo','Pérdida cp','Retención','Evaluaciones','Esfuerzo'],rows.map(r=>[r.model,r.budget,r.profile,pct(r.test.top1),pct(r.external.top1),pct(r.external.top3),fmt(r.external.loss),pct(r.external.retained),fmt(r.external.evaluations),fmt(r.external.effort)])),button('JSON posiciones',()=>download('LMM-Mental-Selective.json',d)));
 if(e)report.append(node('h3','Elo nominal experimental'),table(['Configuración','Elo','V','T','D','Sin resolver','Evaluaciones','Esfuerzo'],Object.entries(e.ratings).map(([id,r])=>[id,fmt(r.eloResolved),r.wins,r.draws,r.losses,r.unresolved,fmt(r.meanEvaluations),fmt(r.meanEffort)])),button('JSON torneo',()=>download('LMM-Mental-Selective-Elo.json',e)));
 }catch(e){status.textContent=e.message}};
 const link=node('a','Ejecuciones oficiales');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/lmm-mental-selective.yml';link.target='_blank';link.rel='noopener noreferrer';
 body.replaceChildren(node('p','Ejercicio: calcula tu candidata antes de revelar el ranking. FEN aislada sin historial anterior; presupuesto estricto de evaluaciones estáticas, inspecciones separadas. Las respuestas del rival no se podan selectivamente.'),label('Posición FEN',fen),label('Función',model),label('Presupuesto',budget),label('Perfil',profile),label('Tu jugada',move),button('Comprobar',solve),output,link,status,button('Actualizar informes',reload),report,button('Volver',()=>{dlg.close();openSelectionResearch(4)}));if(!dlg.open)dlg.showModal();await reload();
}

async function openMentalFinal(){
 if(!active())return;
 const {finalSearch,MODELS,LIMITS,PROFILES}=await import('./mental-final.mjs');
 const dlg=dialog('lmm-mental-final','Investigación final · cálculo mental'),body=section(dlg),fen=node('textarea'),move=node('input'),output=node('section'),report=node('section'),status=node('p','Consultando informes…');
 fen.value=new Chess().fen();fen.rows=2;move.placeholder='Tu jugada UCI (e2e4)';
 const model=select(MODELS,'F11'),unit=select([['evaluations','Evaluaciones estáticas nuevas'],['effort','Esfuerzo ordinal total']],'evaluations'),budget=select(LIMITS.evaluations.map(String),'50'),profile=select(PROFILES,'q3');
 unit.onchange=()=>{budget.replaceChildren(...LIMITS[unit.value].map(n=>{const o=node('option',String(n));o.value=String(n);return o}));budget.value=String(unit.value==='effort'?400:50)};
 const solve=()=>{output.replaceChildren();try{
  const b=new Chess(fen.value.trim()),k=b.fen().split(' ').slice(0,4).join(' '),r=finalSearch(b,new Map([[k,1]]),{model:model.value,unit:unit.value,budget:Number(budget.value),profile:profile.value},912731);
  const guess=move.value.trim().toLowerCase(),entry=r.ranking.find(x=>x.uci===guess);
  output.append(node('h3','Resultado'),node('p','Selección: '+r.uci+' · H'+r.depth+' · quietud evaluada en al menos una candidata: '+(r.quietCompleted?'sí':'no')),node('p','Tu respuesta: '+(guess||'sin respuesta')+(entry?' · puntuación '+fmt(entry.score):' · fuera del ranking final')),node('p','Evaluaciones nuevas '+r.evaluations+' · esfuerzo '+r.effort+' · inspecciones '+r.inspections+' · reutilizaciones '+r.hits+' · cortes alfa-beta '+r.cutoffs+' · respuestas omitidas '+r.pruned),node('p','Cambios de casillas '+r.incremental.changedSquares+' · rayos recalculados '+r.incremental.rayUpdates+' · déficits recalculados '+r.incremental.deficitUpdates+' · piezas con movilidad recalculada '+r.incremental.mobilityPieces),node('p',r.unscored?'No alcanzó el presupuesto para evaluar una candidata; se muestra un movimiento legal de respaldo.':'Las rondas parciales comparan únicamente candidatas completadas al mismo nivel; el ranking no equivale al orden de todas las legales.'),table(['UCI','Puntuación'],r.ranking.map(x=>[x.uci,fmt(x.score)])),table(['H','Q','Ronda completa','Candidatas','Evaluaciones','Esfuerzo'],r.trace.map(x=>[x.depth,x.q,x.complete?'Sí':'No',x.ranked,x.evaluations,x.effort])));
 }catch(e){output.append(node('p',e.message))}};
 const reload=async()=>{report.replaceChildren();status.textContent='Consultando informes…';try{
  const manifest=await loadIndex(),identity=corpusIdentity(manifest);
  const get=async(name,schema)=>{for(const base of [root,remoteRoot])try{const r=await fetch(new URL(name,base),{cache:'no-cache'});if(r.ok){const d=await r.json();if(d.schema===schema&&(d.corpusIdentity??d.plan?.corpusIdentity)===identity)return d}}catch{}return null};
  const [d,f,e,t]=await Promise.all([get('mental-final-summary.json','lmm-mental-final'),get('mental-final-fresh-summary.json','lmm-mental-final-fresh'),get('mental-final-elo-summary.json','lmm-mental-final-elo'),get('mental-final-direct-summary.json','lmm-mental-final-direct')]);
  status.textContent=[d?'Selección publicada':'Selección pendiente',f?'Prueba nueva publicada':'Prueba nueva pendiente',e?'Elo publicado':'Elo pendiente',t?'Torneo directo publicado':'Torneo directo pendiente'].join(' · ');
  if(d){report.append(node('h3','Configuraciones congeladas en validación'),table(['Modelo','Unidad','Límite','Perfil','Top1 val','Top1 interna','Pérdida interna','Esfuerzo'],d.results.filter(x=>d.winners.includes(x.id)).map(x=>[x.model,x.unit,x.budget,x.profile,pct(x.validation.top1),pct(x.test.top1),fmt(x.test.loss),fmt(x.test.effort)])),button('Informe de selección y ablaciones',()=>download('LMM-final-selection.json',d)))}
  if(f){report.append(node('h3','Validación independiente · '+f.n+' posiciones'),table(['Modelo','Unidad','Límite','Perfil','Top1','Top3','Pérdida cp','Retención','Esfuerzo'],f.results.map(x=>[x.model,x.unit,x.budget,x.profile,pct(x.metrics.top1),pct(x.metrics.top3),fmt(x.metrics.loss),pct(x.metrics.retained),fmt(x.metrics.effort)])),button('Informe independiente',()=>download('LMM-final-fresh.json',f)))}
  if(e){report.append(node('h3','Torneo contra anclas nominales · '+e.games+' partidas'),table(['Configuración','Elo nominal','V','T','D','Sin resolver','Esfuerzo medio','Evaluaciones'],Object.entries(e.ratings).map(([id,x])=>[id,x.elo==null?'—':fmt(x.elo),x.wins,x.draws,x.losses,x.unresolved,fmt(x.mean.effort),fmt(x.mean.evaluations)])),button('Informe Elo',()=>download('LMM-final-elo.json',e)))}
  if(t){report.append(node('h3','Enfrentamientos directos · '+t.games+' partidas'),table(['Modelo A','Modelo B','Presupuesto ordinal','V A','T','D A','Sin resolver','Puntuación A'],t.results.map(x=>[x.a.model,x.b.model,x.budget,x.wins,x.draws,x.losses,x.unresolved,x.scoreResolved==null?'—':pct(x.scoreResolved)])),button('Informe directo',()=>download('LMM-final-direct.json',t)))}
 }catch(e){status.textContent=e.message}};
 const link=node('a','Ejecución científica final');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/lmm-mental-final.yml';link.target='_blank';link.rel='noopener noreferrer';
 body.replaceChildren(node('p','Funciones congeladas. Evalúa primero por tu cuenta; luego compara. FEN aislada, sin historial anterior. Esfuerzo ordinal no calibrado con humanos. Quietud limitada y poda selectiva no garantizan cálculo exhaustivo.'),label('Posición FEN',fen),label('Modelo',model),label('Unidad de presupuesto',unit),label('Presupuesto',budget),label('Perfil',profile),label('Tu jugada',move),button('Comprobar',solve),output,link,status,button('Actualizar informes',reload),report,button('Volver',()=>{dlg.close();openSelectionResearch(4)}));if(!dlg.open)dlg.showModal();await reload();
}
