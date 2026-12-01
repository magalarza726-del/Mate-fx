import {MASTER_GAMES} from './omega/data/masterGames.js';
import {buildTimelineFromPgn,Chess,inspect,MATRIX_RULES,PROPERTIES,VARIABLES,MULTIVARIATE_PARAMETERS,normalizeConfig} from './research-core.mjs';
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
const active=()=>window.__gmrActiveProject?.().kind==='chess';
const project=()=>window.__gmrActiveProject?.().id||'chess';
const root=new URL('./corpus/',import.meta.url);
let index=null,selected=null,game=null,worker=null,last=null,epoch=0,loading=null,origin='pilot';
const cache=new Map();
const pilot=MASTER_GAMES.map(g=>({id:g.id,white:g.white,black:g.black,event:g.event,date:g.date,result:g.result,eco:g.eco,group:'unknown',plies:g.plies,source:g.source,pgn:g.pgn}));
function db(){return new Promise((resolve,reject)=>{const r=indexedDB.open('lmm-chess-corpus',1);r.onupgradeneeded=()=>r.result.createObjectStore('data');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function stored(key){const d=await db();return new Promise((resolve,reject)=>{const r=d.transaction('data').objectStore('data').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function storeCorpus(value){const d=await db();return new Promise((resolve,reject)=>{const t=d.transaction('data','readwrite');t.objectStore('data').put(value,'corpus');t.oncomplete=resolve;t.onerror=()=>reject(t.error)})}
function validateGame(g,complete=true){
 if(!g?.id||!g.pgn||!Array.isArray(g.positions)||!g.positions.length)throw Error('Partida inválida');
 const replay=buildTimelineFromPgn(g.pgn,g.white+' vs '+g.black);
 if(replay.positions.length!==g.positions.length)throw Error('PGN y posiciones no coinciden: '+g.id);
 for(let i=0;i<g.positions.length;i++){const p=g.positions[i];
  // Compare board, turn, castling and clocks. EP may differ by legal-capture convention.
  const canonical=f=>new Chess(f).fen();
  if(p.ply!==i||canonical(p.fen)!==canonical(replay.positions[i].fen))throw Error('Posición incorrecta: '+g.id+' / '+i);
  if(p.cp!=null&&(!Number.isFinite(p.cp)||p.mate!=null)||p.mate!=null&&!Number.isInteger(p.mate))throw Error('Evaluación inválida');
  if(complete&&p.cp==null&&p.mate==null)throw Error('Evaluación faltante en '+g.id);
 }
 return g;
}
function validateManifest(m){if(!Array.isArray(m?.games)||!m.engine?.name||!Number.isInteger(m.engine.nodes)||m.engine.nodes<=0||m.engine.perspective!=='white')throw Error('Manifiesto sin motor uniforme o perspectiva blanca');
 const ids=new Set();for(const g of m.games){if(!g.id||ids.has(g.id))throw Error('ID repetido');ids.add(g.id);const titles=[g.whiteTitle,g.blackTitle];if(g.group==='gm'&&!titles.every(t=>t==='GM')||g.group==='master'&&!titles.every(t=>['IM','FM'].includes(t))||!['gm','master'].includes(g.group))throw Error('Títulos incompatibles con grupo: '+g.id)}
 if(m.games.filter(g=>g.group==='gm').length!==700||m.games.filter(g=>g.group==='master').length!==300)throw Error('El corpus oficial requiere exactamente 700 GM y 300 IM/FM.');
 return m}
async function loadIndex(){
 if(index)return index;if(loading)return loading;
 loading=(async()=>{try{const local=await stored('corpus');if(local){validateManifest(local);origin='local';return index=local}}catch(e){console.warn(e)}
 try{const r=await fetch(new URL('manifest.json',root));if(r.ok){const raw=await r.json();if(raw.status==='pending')return index={games:pilot,engine:null};const m=validateManifest(raw);if(m.games.length){origin='packaged';return index=m}}}catch(e){console.warn(e)}
 origin='pilot';return index={games:pilot,engine:null};})().finally(()=>loading=null);return loading;
}
async function loadGame(id){
 if(cache.has(id))return cache.get(id);const m=await loadIndex(),entry=m.games.find(g=>g.id===id);if(!entry)throw Error('Partida no encontrada');
 let data;if(origin==='pilot'){const timeline=buildTimelineFromPgn(entry.pgn,entry.white+' vs '+entry.black);data={...entry,positions:timeline.positions.map(p=>({...p,cp:null,mate:null}))}}
 else if(entry.positions)data=validateGame(entry);
 else{if(!/^[a-zA-Z0-9_-]+$/.test(id))throw Error('ID inválido');const r=await fetch(new URL('games/'+id+'.json',root));if(!r.ok)throw Error('No se pudo cargar '+id);data=validateGame({...entry,...await r.json()})}
 if(origin!=='pilot'&&JSON.stringify(data.engine)!==JSON.stringify(m.engine))throw Error('Configuración de Stockfish no coincide: '+id);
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
 return origin==='pilot'?'Base piloto: 13 partidas reales de OmegaZero, sin evaluaciones ni títulos verificados. Objetivo 1.000 aún pendiente.':gm+'/700 GM · '+masters+'/300 IM/FM · '+m.engine.name+' · '+m.engine.nodes.toLocaleString()+' nodos por posición · perspectiva blanca'}
async function openData(){
 if(!active())return;const dlg=dialog('lmm-chess-data','Datos · Ajedrez'),body=section(dlg);body.replaceChildren(node('p','Cargando biblioteca…'));if(!dlg.open)dlg.showModal();
 try{const m=await loadIndex();if(!game)await startProject();if(!active())return;body.replaceChildren(node('p',summary(m),'chess-note'));
 const toolbar=node('div',undefined,'chess-controls'),q=node('input');q.placeholder='Buscar jugadores, evento, ECO…';const group=select([['all','Todas'],['gm','GM'],['master','IM/FM'],['unknown','Sin clasificar']],'all');const choices=node('select');choices.size=6;choices.style.width='100%';
 function filter(){choices.replaceChildren();for(const g of m.games.filter(g=>(group.value==='all'||g.group===group.value)&&[g.white,g.black,g.event,g.eco,g.id].join(' ').toLowerCase().includes(q.value.toLowerCase()))){const o=node('option',g.white+' — '+g.black+' · '+(g.eco||'')+' · '+(g.date||''));o.value=g.id;choices.append(o)}choices.value=selected||''}
 q.oninput=group.onchange=filter;filter();toolbar.append(q,group);body.append(toolbar,choices);
 const detail=node('section');body.append(detail);
 function render(){detail.replaceChildren();if(!game)return;const g=game;detail.append(node('h3',g.white+' — '+g.black),node('p',[g.whiteTitle,g.blackTitle,g.event,g.date,g.result,g.eco,g.source].filter(Boolean).join(' · ')));
 const actions=node('div',undefined,'chess-controls');actions.append(button('Exportar PGN',()=>download(g.id+'.pgn',g.pgn)),button('Exportar datos JSON',()=>download(g.id+'.json',g)));detail.append(actions);
 const tabs=select([['scores','Evaluaciones'],['matrix','Matrices y propiedades'],['variables','Variables E-COM']],'scores'),ply=num(0,0,g.positions.length-1),rule=select(MATRIX_RULES,'combined'),content=node('div',undefined,'chess-scroll');
 detail.append(label('Detalle',tabs),label('Semijugada a inspeccionar',ply),label('Regla matricial',rule),content);
 function show(){content.replaceChildren();const p=g.positions[Math.max(0,Math.min(g.positions.length-1,Math.trunc(+ply.value)||0))];if(tabs.value==='scores'){content.append(table(['Ply','SAN','Stockfish','Profundidad','Nodos'],g.positions.map(p=>[p.ply,p.san,score(p),p.depth,p.nodes])));return}
 try{const v=inspect(p.fen,rule.value);content.append(node('p','FEN: '+p.fen));if(tabs.value==='matrix'){content.append(table(['','a','b','c','d','e','f','g','h'],v.matrix.map((r,i)=>[8-i,...r])),table(['Propiedad','Valor'],Object.entries(v.properties)))}else content.append(table(['Variable','Valor'],Object.entries(v.variables).map(([k,x])=>[(MULTIVARIATE_PARAMETERS.find(p=>p.id===k)?.name||k)+' ('+k+')',x])))}catch(e){content.append(node('p',e.message))}}
 tabs.onchange=ply.onchange=rule.onchange=show;show()
 }
 choices.onchange=async()=>{try{await choose(choices.value);render()}catch(e){detail.replaceChildren(node('p',e.message))}};render();
 const imp=node('input');imp.type='file';imp.accept='.json,application/json';imp.onchange=async()=>{try{const m=validateManifest(JSON.parse(await imp.files[0].text()));for(const g of m.games){validateGame(g);if(JSON.stringify(g.engine)!==JSON.stringify(m.engine))throw Error('Motor no uniforme: '+g.id)}await storeCorpus(m);cache.clear();index=m;origin='local';game=null;selected=null;await startProject();await openData()}catch(e){alert('Importación rechazada: '+e.message)}};
 body.append(node('h3','Importar corpus evaluado'),node('p','Archivo corpus.json generado con el preparador de LMM. Los datos se almacenan en IndexedDB, no en localStorage.'),imp);
 }catch(e){body.replaceChildren(node('p',e.message))}
}
function plotResult(result,key='prediction'){
 if(!active()||!game||result.gameId!==game.id)return;clearModels();const calc=window.__nPrimosCalculator;if(!calc)return;
 const list=(key==='prediction'?result.series:result.transformed)?.map(p=>[p.ply,key==='prediction'?p.predicted:p.properties?.[key]]).filter(p=>p.every(Number.isFinite))||[];
 if(!list.length)return;const latex='('+ '['+list.map(p=>p[0]).join(',')+'],['+list.map(p=>Number(p[1].toPrecision(10))).join(',')+'])';
 calc.setExpression({id:'__lmm_chess_model_0',latex,secret:true,color:'#b44a3a',points:true,lines:false});
}
async function openResearch(){
 if(!active())return;const dlg=dialog('lmm-chess-research','Investigación · Ajedrez'),body=section(dlg);if(worker){if(!dlg.open)dlg.showModal();return}if(!dlg.open)dlg.showModal();body.replaceChildren();
 const m=await loadIndex();body.append(node('p',summary(m),'chess-note'));
 const mode=select([['property','Propiedad matricial: f(p(A))'],['transform','Transformación de matriz: p(F(A))'],['variables','Variables ajedrecísticas · E-COM']],'property');
 const rule=select(MATRIX_RULES,'combined'),prop=select(PROPERTIES,'trace'),iterations=num(1000,1,10000),terms=num(3,1,3),decimals=num(3,0,6),magnitude=num(9999,1,999999),seed=num(28411,1,2147483647),objective=select(['mae','rmse'],'mae'),composition=select([['sum','Suma'],['product','Producto']],'sum');
 const generational=node('input');generational.type='checkbox';generational.checked=true;
 const grid=node('div',undefined,'chess-controls');grid.append(label('Modalidad',mode),label('Matriz',rule),label('Propiedad objetivo',prop),label('Iteraciones',iterations),label('Máximo términos',terms),label('Decimales',decimals),label('Magnitud máxima',magnitude),label('Semilla',seed),label('Objetivo',objective),label('Composición',composition),label('Aprendizaje generacional',generational));body.append(grid);
 const variables=node('details');variables.append(node('summary','Variables ajedrecísticas (selección múltiple)'));const varChecks=VARIABLES.map(k=>{const x=node('input');x.type='checkbox';x.value=k;x.checked=!['K','U','E'].includes(k);variables.append(label(k+' · '+(MULTIVARIATE_PARAMETERS.find(v=>v.id===k)?.name||'Energía'),x));return x});body.append(variables);
 const families=node('details');families.append(node('summary','Familias de funciones'));const famChecks=['linear','square','cube','log','sqrt','tanh','sin','exp'].map(k=>{const x=node('input');x.type='checkbox';x.value=k;x.checked=true;families.append(label(k,x));return x});body.append(families);
 const sync=()=>{rule.disabled=prop.disabled=mode.value==='variables';variables.hidden=mode.value!=='variables';families.hidden=composition.disabled=mode.value==='transform'};mode.onchange=sync;sync();
 const status=node('p','Listo'),prog=node('progress');prog.max=1;prog.value=0;const out=node('section'),actions=node('div',undefined,'chess-controls');body.append(actions,prog,status,out);
 let runToken=0;
 const classic=button('Investigación clásica (por semijugada)',()=>{dlg.close();window.__lmmTools?.openResearch?.()});
 const pause=button('Pausar',()=>{if(worker){const p=pause.textContent==='Pausar';worker.postMessage({type:p?'pause':'resume'});pause.textContent=p?'Reanudar':'Pausar'}});
 const stop=button('Detener',()=>{runToken++;if(worker){worker.terminate();worker=null}status.textContent='Detenido';start.disabled=origin==='pilot';pause.disabled=stop.disabled=true});
 const start=button('Buscar funciones',async()=>{const token=++runToken,pid=project(),gameId=selected;start.disabled=true;stop.disabled=false;status.textContent='Cargando partidas evaluadas…';out.replaceChildren();try{
 const games=[];for(let i=0;i<m.games.length;i+=8){const batch=await Promise.all(m.games.slice(i,i+8).map(g=>loadGame(g.id)));if(token!==runToken||!active()||pid!==project())return;games.push(...batch);status.textContent='Cargadas '+games.length+'/'+m.games.length+' partidas';}
 const config=normalizeConfig({mode:mode.value,rule:rule.value,property:prop.value,iterations:+iterations.value,terms:+terms.value,decimals:+decimals.value,magnitude:+magnitude.value,seed:+seed.value,objective:objective.value,composition:composition.value,generational:generational.checked,variables:varChecks.filter(x=>x.checked).map(x=>x.value),families:famChecks.filter(x=>x.checked).map(x=>x.value)});
 worker=new Worker(new URL('./research-worker.mjs',import.meta.url),{type:'module'});pause.disabled=false;pause.textContent='Pausar';prog.max=config.iterations;prog.value=0;
 worker.onmessage=({data:d})=>{if(token!==runToken||!active()||pid!==project())return;if(d.type==='progress'){prog.value=d.done;status.textContent=d.done+'/'+d.total+' · inválidas: '+d.invalid+(d.best?' · mejor '+config.objective+' validación: '+d.best.validation[config.objective].toFixed(4):'');return}
 if(d.type==='phase'){status.textContent=d.message;return}if(d.type==='result'){last={...d.result,gameId,engine:m.engine,source:m.source};status.textContent='Búsqueda terminada · evaluación en prueba independiente';renderResult(last,out)}else status.textContent=d.message||'Detenido';worker?.terminate();worker=null;start.disabled=false;pause.disabled=stop.disabled=true};
 worker.onerror=e=>{status.textContent=e.message||'Error de worker';worker?.terminate();worker=null;start.disabled=false;pause.disabled=stop.disabled=true};
 worker.postMessage({type:'run',games,config,selectedId:gameId});
 }catch(e){status.textContent=e.message;start.disabled=false;pause.disabled=stop.disabled=true}});
 start.disabled=origin==='pilot'||m.games.length<3;pause.disabled=stop.disabled=true;classic.disabled=origin==='pilot';actions.append(classic,start,pause,stop);
 if(start.disabled)status.textContent='Importa o publica un corpus con evaluaciones reales para habilitar la búsqueda.';
 if(last&&last.projectId===project())renderResult(last,out);
}
function renderResult(result,out){
 result.projectId=project();out.replaceChildren(node('h3','Mejor función'),node('pre',result.formula),node('p','Complejidad: '+result.model.terms.length+' términos · '+(result.elapsedMs/1000).toFixed(1)+' s · búsqueda sobre muestras, métricas finales sobre conjuntos completos.'));
 const keys=['mae','rmse','max','r2','pearson','spearman','sign','coverage'];out.append(table(['Conjunto','Partidas','Posiciones',...keys],['train','validation','test'].map(k=>[k,result.groups[k].length,result[k]?.n,...keys.map(x=>Number.isFinite(result[k]?.[x])?result[k][x].toFixed(4):null)])));
 const a=node('div',undefined,'chess-controls');a.append(button('Mostrar aproximación',()=>plotResult(result)),button('Exportar modelo y métricas JSON',()=>download('lmm-chess-model.json',result)),button('Exportar informe Markdown',()=>download('lmm-chess-report.md','# LMM · Investigación de ajedrez\n\n'+result.formula+'\n\nMotor: '+result.engine.name+'; nodos: '+result.engine.nodes+'\n\n'+['train','validation','test'].map(k=>k+': '+JSON.stringify(result[k])).join('\n\n')+'\n\nConfiguración: '+JSON.stringify(result.config)+'\n\nParticiones: '+JSON.stringify(result.groups))));
 if(result.transformed?.length){const p=select(PROPERTIES,result.model.property);a.append(label('Otra propiedad de la misma F(A)',p),button('Graficar propiedad',()=>plotResult(result,p.value)),button('Exportar propiedades',()=>download('lmm-transform-properties.json',result.transformed)))}
 out.append(a);
}
window.__lmmChess={openData,openResearch};
window.addEventListener('gmr:project-switched',()=>{epoch++;if(worker){worker.terminate();worker=null}game=null;selected=null;last=null;for(const id of ['lmm-chess-data','lmm-chess-research'])if($(id)?.open)$(id).close();clearModels();if(active())startProject().catch(console.error)});
if(active())startProject().catch(console.error);
