import {MODEL_NAMES,MODEL_KEYS,validateFruitManifest,joinFruitGame,scoreString,metricsForGame} from './fruit-lab-core.mjs';
const ROOT=new URL('./fruit-lab-data/',import.meta.url),REMOTE=new URL('https://raw.githubusercontent.com/magalarza726-del/Mate-fx/main/assets/lmm/chess/fruit-lab-data/');
const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e};
const button=(text,fn)=>{const e=node('button',text);e.type='button';e.onclick=fn;return e};
const select=(opts,value)=>{const s=node('select');for(const [v,label] of opts){const e=node('option',label);e.value=v;s.append(e)}s.value=value;return s};
const table=(head,rows)=>{const t=node('table'),h=node('tr');for(const v of head)h.append(node('th',v));t.append(h);for(const r of rows){const tr=node('tr');for(const v of r)tr.append(node('td',v??'—'));t.append(tr)}return t};
const fmt=v=>Number.isFinite(v)?v.toFixed(3):'—',pct=v=>Number.isFinite(v)?(v*100).toFixed(1)+'%':'—';
const save=(name,data,mime)=>{const u=URL.createObjectURL(new Blob([data],{type:mime}));const a=node('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
const csv=r=>r.map(x=>x.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\n');
async function get(url){const r=await fetch(url,{cache:'no-cache'});if(!r.ok)throw Error('Datos todavía no publicados');return r.json()}
async function available(official){
 const values=[];
 for(const kind of ['full','pilot'])for(const root of [ROOT,REMOTE])try{
  const base=new URL(kind+'/',root),m=validateFruitManifest(await get(new URL('manifest.json',base)),official);
  values.push({kind,base,m});break;
 }catch{}
 return values;
}
function graph(rows,key){
 const c=node('canvas');c.width=850;c.height=300;c.style.width='100%';c.style.maxWidth='850px';c.setAttribute('role','img');c.setAttribute('aria-label','Comparación de evaluaciones en peones; los mates aparecen en la tabla');
 const ctx=c.getContext('2d');if(!ctx)return c;
 const series=[['Stockfish','#2276bc',r=>r.cp],['Fruit 2.1','#bd7023',r=>r.fruit.original.cp],[MODEL_NAMES[key],'#259867',r=>r.fruit[key].cp]];
 const vals=series.flatMap(([, ,f])=>rows.map(f).filter(Number.isFinite).map(x=>x/100));
 const cap=Math.max(1,...vals.map(Math.abs)),lo=-cap,hi=cap,W=850,H=300,L=55,R=20,T=33,B=32,x=i=>L+i/(Math.max(1,rows.length-1))*(W-L-R),y=v=>T+(hi-v)/(hi-lo)*(H-T-B);
 ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);ctx.font='12px sans-serif';ctx.strokeStyle='#ddd';ctx.fillStyle='#394150';
 for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4;ctx.beginPath();ctx.moveTo(L,y(v));ctx.lineTo(W-R,y(v));ctx.stroke();ctx.fillText(v.toFixed(1),4,y(v)+4)}
 ctx.fillText('Semijugada',W/2-20,H-7);
 for(let i=0;i<=4;i++){const n=Math.round(i*(rows.length-1)/4);ctx.fillText(String(n),x(n)-8,H-19)}
 let offset=L;
 for(const [label,color,f] of series){ctx.fillStyle=color;ctx.fillRect(offset,9,14,4);ctx.fillText(label,offset+19,16);offset+=ctx.measureText(label).width+45;ctx.strokeStyle=color;ctx.lineWidth=2;ctx.beginPath();let active=false;rows.forEach((r,i)=>{const v=f(r);if(!Number.isFinite(v)){active=false;return}if(!active){ctx.moveTo(x(i),y(v/100));active=true}else ctx.lineTo(x(i),y(v/100))});ctx.stroke()}
 return c;
}
function summaryTable(m){
 return table(['Motor','N cp','MAE','Mediana','RMSE','Pearson','Signo','Signo balanceado ±0,10','Mates (exactos/ref.)','Jugada = original'],MODEL_KEYS.map(k=>{
 const r=m.metrics[k],s=r.againstStockfish;
 return [MODEL_NAMES[k],s.n,fmt(s.mae),fmt(s.medianAE),fmt(s.rmse),fmt(s.pearson),pct(s.sign),pct(s.balancedSign10),r.matchedMate+'/'+r.referenceMates,r.sameMove+'/'+r.moveCompared];
 }));
}
async function verifyBytes(base,path,expected){
 const r=await fetch(new URL(path,base),{cache:'no-cache'});if(!r.ok)throw Error('No se pudo comprobar el archivo original');
 const bytes=await r.arrayBuffer(),h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
 if(h!==expected)throw Error('Hash del corpus original no coincide');
}
const STAGE2_NAMES={original:'Fruit 2.1',unified:'Unified',no_patterns:'Sin patrones',unified_no_patterns:'Unified sin patrones',no_king:'Sin seguridad del rey',no_pawn_score:'Sin puntuación de peones',lean:'Lean (Unified sin patrones ni puntuación de peones)',fx1:'FX1 · Unified + No King',fx2:'FX2 · Unified + seguridad 50 %',fx3:'FX3 · Unified + refugio de peones',fx4:'FX4 · Unified + No King + No Patterns'};
async function renderAblationStage(section,hash,active,stage){
 const phase3=stage===3,folder="stage"+stage;
 const link=node('a','Ver simulaciones y artefactos de fase '+stage);link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-'+folder+'.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3',phase3?'Fase 3 · combinaciones de seguridad del rey':'Fase 2 · simplificación real del motor'),node('p',phase3?'FX1–FX4 y controles Unified, No King y original. Panel idéntico a fase 2; 160 aperturas nuevas de diez medias jugadas y 320 partidas por candidato.':'Siete motores; 100.000 nodos por posición. Dos conjuntos internos separados por partidas y FEN. Torneo de seis candidatos contra Fruit 2.1, 200 partidas por candidato.'),link);
 const accuracy=node('section'),tour=node('section');section.append(accuracy,tour);
 async function fetchResult(file,schema){
  for(const root of [ROOT,REMOTE])try{const d=await get(new URL(folder+'/'+file,root));if(d.schema===schema&&d.config.provenance.corpus===hash)return d}catch{}
  return null;
 }
 const interval=v=>Array.isArray(v)?v.map(fmt).join(' a '):'—';
 const assessment=await fetchResult('assessment.json','fruitfx-'+folder+'-assessment-v1');
 if(!active())return;
 if(assessment){
  for(const [split,label] of [['validation','Validación'],['test','Prueba']]){
   const x=assessment.splits[split];if(!x)continue;
   accuracy.append(node('h4',label+' · '+x.positions+' posiciones · '+x.games+' partidas · '+x.commonNumeric+' comparaciones numéricas comunes'),table(['Motor','MAE (peones)','Mediana','RMSE','Pearson','Signo','IC 95% ΔMAE vs original','Misma jugada'],Object.entries(x.metrics).map(([k,r])=>{const m=r.againstStockfish;return [STAGE2_NAMES[k]||k,fmt(m.mae),fmt(m.medianAE),fmt(m.rmse),fmt(m.pearson),pct(m.sign),interval(r.maeDeltaCI95),r.sameMove+'/'+r.moveCompared]})));
  }
  accuracy.append(node('p',assessment.warning),button('Exportar métricas fase '+stage,()=>save('fruitfx-'+folder+'-assessment.json',JSON.stringify(assessment,null,2),'application/json')));
 }else accuracy.append(node('p','Evaluación fase '+stage+': resultados verificados aún no publicados.'));
 const matches=await fetchResult('tournament.json','fruitfx-'+folder+'-tournament-v1');if(!active())return;
 const labels={superior:'Superior',noninferior:'No inferior (margen −10 Elo)',inferior:'Inferior',inconclusive:'No concluyente'};
 if(matches){
  tour.append(node('h4','Torneo ampliado · '+matches.openings+' aperturas, colores invertidos'),table(['Candidato','V','T','D','Sin resolver','Elo relativo','IC conservador de puntuación','Nodos/s candidato','Nodos/s original','Conclusión'],matches.results.map(r=>[STAGE2_NAMES[r.candidate]||r.candidate,r.wins,r.draws,r.losses,r.unresolved,fmt(r.relativeElo),r.conservativeScoreCI.map(pct).join(' a '),fmt(r.npsCandidate),fmt(r.npsOriginal),labels[r.classification]||r.classification])),node('p',matches.warning),button('Exportar torneo fase '+stage,()=>save('fruitfx-'+folder+'-tournament.json',JSON.stringify(matches,null,2),'application/json')));
 }else tour.append(node('p','Torneo ampliado: resultados verificados aún no publicados.'));
}
async function renderConfirmation(section,hash,active){
 const link=node('a','Ver simulaciones y artefactos de fase 4');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage4.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 4 · confirmación de FX3'),node('p','FX3 congelado contra Fruit 2.1. 250 aperturas nuevas de doce medias jugadas; colores invertidos, cuatro tiempos: 50, 100, 250 y 500 ms. Total: 2.000 partidas.'),link);
 let report=null;
 for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage4/tournament.json',root));if(d.schema==='fruitfx-stage4-confirmation-v1'&&d.config.provenance.corpus===hash&&d.candidate==='fx3'){report=d;break}}catch{}
 if(!active())return;
 if(!report){section.append(node('p','Confirmación: resultados verificados aún no publicados.'));return}
 const labels={superior:'Superior',noninferior:'No inferior (margen −10 Elo)',inferior:'Inferior',inconclusive:'No concluyente'};
 const rows=[['Global · primario',report.primary],...report.byTime.map(r=>[r.ms+' ms',r])];
 section.append(table(['Tiempo','Partidas','V','T','D','Sin resolver','Elo relativo','IC conservador de puntuación','Δ nodos/s','Conclusión'],rows.map(([name,r])=>[name,r.games,r.wins,r.draws,r.losses,r.unresolved,fmt(r.relativeElo),r.conservativeScoreCI.map(pct).join(' a '),Number.isFinite(r.npsChangePct)?r.npsChangePct.toFixed(2)+' %':'—',labels[r.classification]||r.classification])),node('p',report.warning),button('Exportar confirmación de FX3',()=>save('fruitfx-stage4-tournament.json',JSON.stringify(report,null,2),'application/json')));
}
async function renderStage5(section,hash,active){
 const link=node('a','Ver simulaciones de investigación fase 5');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage5.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 5 · matrices, material y fase única'),node('p','13 motores; ajuste estático exclusivamente en entrenamiento, 4.349 posiciones de comparación, 1.920 partidas contra FX3. Las variantes de fase única no mezclan apertura y final.'),link);
 const labels={original:'Fruit 2.1',fx3:'FX3',pst_round:'PST redondeada',pst_fit:'PST ajustada',pst_compact:'PST compacta',mat_classic:'Material clásico',mat_fit:'Material ajustado',terms_fit:'Multiplicadores ajustados',single_mid:'Fase única media',single_compact:'Fase única compacta',no_openfile:'Sin columnas abiertas',no_seventh:'Sin séptima fila',no_patterns:'Sin patrones'};
 async function fetchResult(file,schema){for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage5/'+file,root));if(d.schema===schema&&(!d.config||d.config.provenance.corpus===hash))return d}catch{}return null}
 const [fit,assessment,tournament]=await Promise.all([fetchResult('fit.json','fruitfx-stage5-fit-v1'),fetchResult('assessment.json','fruitfx-stage5-assessment-v1'),fetchResult('tournament.json','fruitfx-stage5-tournament-v1')]);if(!active())return;
 if(fit){
  section.append(node('h4','Ajuste en entrenamiento · '+fit.trainingPositions+' posiciones'),table(['Pieza/término','FX3','Material clásico','Material ajustado'],fit.materialNames.map((k,i)=>[k,fit.materialOriginal[i],fit.materialClassic[i],fit.materialFit[i]])),table(['Coeficiente compacto','Peso (cp)'],fit.compactFeatures.map((k,i)=>[k,fit.compactCoefficients[i]])),table(['Componente','Multiplicador ajustado'],fit.termNames.map((k,i)=>[k,fit.termFactors[i]])),node('p',fit.criterion),button('Exportar matrices y coeficientes',()=>save('fruitfx-stage5-fit.json',JSON.stringify(fit,null,2),'application/json')));
 }
 if(assessment){
  for(const [k,label] of [['validation','Validación'],['test','Prueba']]){
   const x=assessment.splits[k];section.append(node('h4',label+' · '+x.commonNumeric+' comparaciones comunes'),table(['Candidato','MAE búsqueda','MAE estática','RMSE','Pearson','Signo','Misma jugada FX3'],Object.entries(x.metrics).map(([key,r])=>[labels[key]||key,fmt(r.againstStockfish.mae),fmt(r.staticAgainstStockfish.mae),fmt(r.againstStockfish.rmse),fmt(r.againstStockfish.pearson),pct(r.againstStockfish.sign),r.sameMove+'/'+r.moveCompared])));
  }section.append(node('p',assessment.warning),button('Exportar evaluación fase 5',()=>save('fruitfx-stage5-assessment.json',JSON.stringify(assessment,null,2),'application/json')));
 }else section.append(node('p','Evaluación: resultados verificados pendientes.'));
 if(tournament){
  section.append(node('h4','Torneo contra FX3'),table(['Candidato','V','T','D','Sin resolver','Elo relativo','IC conservador','Δ nodos/s'],tournament.results.map(r=>[labels[r.candidate]||r.candidate,r.wins,r.draws,r.losses,r.unresolved,fmt(r.relativeElo),r.conservativeScoreCI.map(pct).join(' a '),fmt(r.npsChangePct)+' %'])),node('p',tournament.warning),button('Exportar torneo fase 5',()=>save('fruitfx-stage5-tournament.json',JSON.stringify(tournament,null,2),'application/json')));
 }else section.append(node('p','Torneo: resultados verificados pendientes.'));
}
async function renderStage6(section,hash,active){
 const link=node('a','Ver simulaciones de fase 6');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage6.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 6 · combinaciones y fases discretas'),node('p','13 motores, coeficientes congelados de fase 5, 4.349 posiciones y 2.400 partidas contra FX3. Dos o tres rangos sustituyen la interpolación continua en las variantes discretas.'),link);
 const labels={original:'Fruit 2.1',fx3:'FX3',pst_compact:'Compacta',terms_fit:'Rey 75 %',ck:'Compacta + rey 75 %',ck_nopat:'CK sin patrones',ck_no7:'CK sin séptima',ck_both:'CK sin patrones ni séptima',k_both:'Rey 75 % sin patrones ni séptima',phase2:'FX3 dos rangos',phase3:'FX3 tres rangos',combo_phase2:'Paquete completo · dos rangos',combo_phase3:'Paquete completo · tres rangos'};
 async function fetchResult(file,schema){for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage6/'+file,root));if(d.schema===schema&&d.config.provenance.corpus===hash)return d}catch{}return null}
 const [a,t]=await Promise.all([fetchResult('assessment.json','fruitfx-stage6-assessment-v1'),fetchResult('tournament.json','fruitfx-stage6-tournament-v1')]);if(!active())return;
 if(a){for(const [k,label] of [['validation','Validación'],['test','Prueba']]){
  const x=a.splits[k];section.append(node('h4',label+' · '+x.commonNumeric+' posiciones comunes'),table(['Candidato','MAE','RMSE','Pearson','Signo','MAE apertura','MAE medio','MAE final'],Object.entries(x.metrics).map(([key,r])=>[labels[key]||key,fmt(r.againstStockfish.mae),fmt(r.againstStockfish.rmse),fmt(r.againstStockfish.pearson),pct(r.againstStockfish.sign),fmt(r.byPhase.opening.mae),fmt(r.byPhase.middle.mae),fmt(r.byPhase.end.mae)])));
 }section.append(node('p',a.warning),button('Exportar evaluación fase 6',()=>save('fruitfx-stage6-assessment.json',JSON.stringify(a,null,2),'application/json')))}
 else section.append(node('p','Evaluación: pendiente de publicación.'));
 if(t){section.append(node('h4','Torneo contra FX3'),table(['Candidato','V','T','D','Sin resolver','Elo relativo','IC conservador','Δ nodos/s','Conclusión'],t.results.map(r=>[labels[r.candidate]||r.candidate,r.wins,r.draws,r.losses,r.unresolved,fmt(r.relativeElo),r.conservativeScoreCI.map(pct).join(' a '),fmt(r.npsChangePct)+' %',({superior:'Superior',noninferior:'No inferior',inferior:'Inferior',inconclusive:'No concluyente'})[r.classification]||r.classification])),node('p',t.warning),button('Exportar torneo fase 6',()=>save('fruitfx-stage6-tournament.json',JSON.stringify(t,null,2),'application/json')))}
 else section.append(node('p','Torneo: pendiente de publicación.'));
}
async function renderStage7(section,hash,active){
 const link=node('a','Ver simulaciones de fase 7');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage7.yml';link.target='_blank';link.rel='noopener noreferrer';
 const protocol=node('a','Protocolo y fórmulas de fase 7');protocol.href='https://github.com/magalarza726-del/Mate-fx/blob/main/scripts/fruitfx/STAGE7.md';protocol.target='_blank';protocol.rel='noopener noreferrer';
 section.append(node('h3','Fase 7 · una puntuación y parámetros simples'),node('p','13 motores; 2.631 posiciones internas nuevas para este panel y 3.840 partidas emparejadas contra FX3. La evaluación de canal único conserva reglas locales del rey y pasados sin mezclar apertura y final. La media fija y los tres rangos mantienen dos canales.'),link,node('span',' · '),protocol);
 const labels={original:'Fruit 2.1',fx3:'FX3',pst_compact:'Compacta (réplica)',phase3:'Tres rangos (réplica)',compact_phase3:'Compacta + tres rangos',pst_linear:'Matriz lineal',mat90:'Peón 0,90',mat_quarter:'Material en cuartos',mat_round:'Material redondo',fixed_mid:'Media fija · dos canales',single_local:'Canal único local',single_linear:'Canal único lineal',compact_nopat:'Compacta sin patrones'};
 async function fetchResult(file,schema){for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage7/'+file,root));if(d.schema===schema&&d.config.provenance.corpus===hash)return d}catch{}return null}
 const [a,t]=await Promise.all([fetchResult('assessment.json','fruitfx-stage7-assessment-v1'),fetchResult('tournament.json','fruitfx-stage7-tournament-v1')]);if(!active())return;
 if(a){for(const [k,label] of [['validation','Validación'],['test','Prueba']]){
  const x=a.splits[k];section.append(node('h4',label+' · '+x.commonNumeric+' posiciones comunes'),table(['Candidato','Canales','MAE búsqueda','MAE estático','RMSE','Pearson','Signo','MAE apertura','MAE medio','MAE final'],Object.entries(x.metrics).map(([key,r])=>[labels[key]||key,String(a.complexity[key].scoreChannels),fmt(r.againstStockfish.mae),fmt(r.staticAgainstStockfish.mae),fmt(r.againstStockfish.rmse),fmt(r.againstStockfish.pearson),pct(r.againstStockfish.sign),fmt(r.byPhase.opening.mae),fmt(r.byPhase.middle.mae),fmt(r.byPhase.end.mae)])));
 }section.append(node('p',a.warning),button('Exportar evaluación fase 7',()=>save('fruitfx-stage7-assessment.json',JSON.stringify(a,null,2),'application/json')))}
 else section.append(node('p','Evaluación: pendiente de publicación.'));
 if(t){section.append(node('h4','Torneo contra FX3'),table(['Candidato','V','T','D','Sin resolver','Elo relativo','IC conservador (Elo)','Δ nodos/s','Conclusión'],t.results.map(r=>[labels[r.candidate]||r.candidate,r.wins,r.draws,r.losses,r.unresolved,fmt(r.relativeElo),r.conservativeEloCI.map(fmt).join(' a '),fmt(r.npsChangePct)+' %',({superior:'Superior',noninferior:'No inferior',inferior:'Inferior',inconclusive:'No concluyente'})[r.classification]||r.classification])),node('p',t.warning),button('Exportar torneo fase 7',()=>save('fruitfx-stage7-tournament.json',JSON.stringify(t,null,2),'application/json')))}
 else section.append(node('p','Torneo: pendiente de publicación.'));
}
async function renderStage8(section,hash,active){
 const link=node('a','Ver simulaciones de fase 8');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage8.yml';link.target='_blank';link.rel='noopener noreferrer';
 const protocol=node('a','Protocolo de fase 8');protocol.href='https://github.com/magalarza726-del/Mate-fx/blob/main/scripts/fruitfx/STAGE8.md';protocol.target='_blank';protocol.rel='noopener noreferrer';
 section.append(node('h3','Fase 8 · Single Local × MAT90'),node('p','11 motores, 2.631 posiciones del panel de fase 7; 4.000 partidas a 100 y 200 ms contra FX3. Se aíslan cambios en rey, PST alfil/torre y peones pasados, con/sin peón de 0,90.'),link,node('span',' · '),protocol);
 const labels={original:'Fruit 2.1',fx3:'FX3',mat90:'MAT90',single_local:'Single Local',single_mat90:'Single + MAT90',single_guard:'Guard',single_guard90:'Guard + MAT90',single_pst:'PST',single_pst90:'PST + MAT90',single_passer:'Passer',single_passer90:'Passer + MAT90'};
 async function fetchResult(file,schema){for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage8/'+file,root));if(d.schema===schema&&d.config.provenance.corpus===hash)return d}catch{}return null}
 const [a,t]=await Promise.all([fetchResult('assessment.json','fruitfx-stage8-assessment-v1'),fetchResult('tournament.json','fruitfx-stage8-tournament-v1')]);if(!active())return;
 if(a){for(const [k,label] of [['validation','Validación'],['test','Prueba']]){
  const x=a.splits[k];section.append(node('h4',label+' · '+x.commonNumeric+' posiciones comunes'),table(['Candidato','Canales','MAE búsqueda','MAE estático','RMSE','Pearson','Signo','MAE apertura','MAE medio','MAE final'],Object.entries(x.metrics).map(([key,r])=>[labels[key]||key,String(a.complexity[key].scoreChannels),fmt(r.againstStockfish.mae),fmt(r.staticAgainstStockfish.mae),fmt(r.againstStockfish.rmse),fmt(r.againstStockfish.pearson),pct(r.againstStockfish.sign),fmt(r.byPhase.opening.mae),fmt(r.byPhase.middle.mae),fmt(r.byPhase.end.mae)])));
 }section.append(node('p',a.warning),button('Exportar evaluación fase 8',()=>save('fruitfx-stage8-assessment.json',JSON.stringify(a,null,2),'application/json')))}
 else section.append(node('p','Evaluación: pendiente de publicación.'));
 if(t){section.append(node('h4','Torneo contra FX3'),table(['Candidato','V','T','D','Sin resolver','Elo relativo','Elo 100 ms','Elo 200 ms','IC conservador (Elo)','Δ nodos/s','Conclusión'],t.results.map(r=>[labels[r.candidate]||r.candidate,r.wins,r.draws,r.losses,r.unresolved,fmt(r.relativeElo),fmt(r.byTime['100'].relativeElo),fmt(r.byTime['200'].relativeElo),r.conservativeEloCI.map(fmt).join(' a '),fmt(r.npsChangePct)+' %',({superior:'Superior',noninferior:'No inferior',inferior:'Inferior',inconclusive:'No concluyente'})[r.classification]||r.classification])),node('h4','Contrastes emparejados · diferencia en puntos contra FX3'),table(['Candidato','Referencia','Δ puntuación','IC conservador'],t.contrasts.map(r=>[labels[r.candidate],labels[r.reference],pct(r.deltaScore),r.conservativeDeltaCI.map(pct).join(' a ')])),node('p',t.warning),button('Exportar torneo fase 8',()=>save('fruitfx-stage8-tournament.json',JSON.stringify(t,null,2),'application/json')))}
 else section.append(node('p','Torneo: pendiente de publicación.'));
}
async function renderStage9(section,hash,active){
 const link=node('a','Ver simulaciones de fase 9');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage9.yml';link.target='_blank';link.rel='noopener noreferrer';
 const protocol=node('a','Protocolo, fórmulas y banco externo');protocol.href='https://github.com/magalarza726-del/Mate-fx/blob/main/scripts/fruitfx/STAGE9.md';protocol.target='_blank';protocol.rel='noopener noreferrer';
 section.append(node('h3','Fase 9 · estudio extensivo de Single Local'),node('p','16.600 partidas contra Single Local: 9.600 de cribado (100/200 ms) y 7.000 de confirmación (250/500 ms). 650 aperturas externas, ECO disjuntos. Solo la confirmación podrá recomendar la adopción de una variante.'),link,node('span',' · '),protocol);
 const labels={original:'Fruit 2.1',fx3:'FX3',single_local:'Single Local',sl1:'SL1 · movilidad unificada',sl2:'SL2 · movilidad por pares',sl3:'SL3 · refugio redondeado',sl4:'SL4 · pasados en décimos',sl5:'SL5 · peones penalización única',sl6:'SL6 · sin movilidad dama',combo:'Combinación seleccionada'};
 async function fetchResult(file,schema){for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage9/'+file,root));if(d.schema===schema&&d.config?.provenance?.corpus===hash)return d}catch{}return null}
 for(const [round,desc] of [['screen','Cribado'],['confirm','Confirmación independiente']]){
  const [a,t]=await Promise.all([fetchResult(round+'-assessment.json','fruitfx-stage9-assessment-v1'),fetchResult(round+'-tournament.json','fruitfx-stage9-tournament-v1')]);if(!active())return;
  section.append(node('h4',desc));
  if(t){const time=t.config.times;section.append(node('p',t.openings+' aperturas · '+t.ecoClusters+' códigos ECO · Elo relativo a Single Local'),table(['Candidato','V','T','D','Sin resolver','Elo','Elo '+time[0]+' ms','Elo '+time[1]+' ms','IC conservador (Elo)','Conclusión'],t.results.map(r=>[labels[r.candidate]||r.candidate,r.wins,r.draws,r.losses,r.unresolved,fmt(r.relativeElo),fmt(r.byTime[String(time[0])].relativeElo),fmt(r.byTime[String(time[1])].relativeElo),r.conservativeEloCI.map(fmt).join(' a '),({superior:'Superior',noninferior:'No inferior',inferior:'Inferior',inconclusive:'No concluyente'})[r.classification]||r.classification])),node('p',t.warning),button('Exportar torneo '+desc,()=>save('fruitfx-stage9-'+round+'-tournament.json',JSON.stringify(t,null,2),'application/json')));if(round==='screen'){let sel=null;for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage9/selection.json',root));if(d.schema==='fruitfx-stage9-selection-v1'&&d.planSha256===t.config.planSha256&&d.screenBuildSha256===t.config.buildSha256){sel=d;break}}catch{}if(!active())return;if(sel)section.append(node('p','Seleccionadas para confirmación: '+sel.selected.map(k=>labels[k]||k).join(' y ')));}}
  else section.append(node('p','Torneo: pendiente de publicación.'));
  if(a){for(const [k,label] of [['validation','Validación interna'],['test','Prueba interna']]){
   const x=a.splits[k];section.append(node('h5',label+' · '+x.commonNumeric+' posiciones numéricas comunes'),table(['Candidato','Canales','MAE búsqueda','MAE estático','RMSE','Pearson','Signo','MAE apertura','MAE medio','MAE final'],Object.entries(x.metrics).map(([key,r])=>[labels[key]||key,String(a.complexity[key]?.scoreChannels??2),fmt(r.againstStockfish.mae),fmt(r.staticAgainstStockfish.mae),fmt(r.againstStockfish.rmse),fmt(r.againstStockfish.pearson),pct(r.againstStockfish.sign),fmt(r.byPhase.opening.mae),fmt(r.byPhase.middle.mae),fmt(r.byPhase.end.mae)])));
  }section.append(node('p',a.warning),button('Exportar evaluación '+desc,()=>save('fruitfx-stage9-'+round+'-assessment.json',JSON.stringify(a,null,2),'application/json')))}
  else section.append(node('p','Evaluación: pendiente de publicación.'));
 }
}
async function renderStage10(section,hash,active){
 const link=node('a','Ejecución y resultados brutos');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage10.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 10 · precisión de decisión sin búsqueda'),node('p','Fruit 2.1, FX3, Single Local y SL6. 96 posiciones de validación y 72 de prueba, una por partida, equilibradas por fase y color. Se ordenan todas las candidatas puntuables con funciones estáticas; Stockfish MultiPV evalúa todas las legales.'),link);
 let d=null;for(const root of [ROOT,REMOTE])try{const x=await get(new URL('stage10/assessment.json',root));if(x.schema==='fruitfx-stage10-assessment-v1'&&x.config?.corpusManifestSha256===hash){d=x;break}}catch{}
 if(!active())return;
 if(!d){section.append(node('p','Simulación pendiente de publicación verificada.'));return}
 const labels={original:'Fruit 2.1',fx3:'FX3',single_local:'Single Local',sl6:'SL6'};
 section.append(node('p',d.warning));
 for(const [s,label] of [['validation','Validación'],['test','Prueba reservada']]){
  const x=d.splits[s];section.append(node('h4',label+' · '+x.validReference+'/'+x.planned+' posiciones verificadas · '+x.eligibleMoves+'/'+x.legalMoves+' candidatas puntuables'));
  section.append(table(['Modelo','Top-1 global','Top-3 global','Top-1 elegibles','Spearman','Pérdida media cp','Pérdida elegible cp','MAE raíz cp','Signo raíz','Ventaja blanca omitida'],Object.entries(x.metrics).map(([k,m])=>[labels[k]||k,pct(m.top1),pct(m.top3),pct(m.eligibleTop1),fmt(m.spearman),fmt(m.lossCp),fmt(m.eligibleLossCp),fmt(m.rootMAECp),pct(m.rootSignCorrect),pct(m.whiteAdvantageMiss)])));
  section.append(table(['Modelo','Δ pérdida cp vs FX3','IC95% exploratorio','Δ Top-1','IC95% Top-1'],Object.entries(x.pairedVsFX3).map(([k,v])=>[labels[k]||k,fmt(v.lossCp.mean),v.lossCp.ci95?.map(fmt).join(' a ')??'—',pct(v.top1.mean),v.top1.ci95?.map(pct).join(' a ')??'—'])));
  section.append(node('p','SL6 omite '+x.queenMobilityInstancesOmitted+' instancias de valoración de movilidad de dama en las candidatas estáticas; esto no mide el tiempo de cálculo humano.'));
 }
 section.append(table(['Modelo','Canales de puntuación','Familias de movilidad','Ataques de piezas al rey','Tormenta de peones'],Object.entries(d.complexity).map(([k,c])=>[labels[k]||k,c.channels,c.mobilityFamilies,c.kingAttackLoop?'Sí':'No',c.stormLoop?'Sí':'No'])),button('Exportar informe fase 10',()=>save('fruitfx-stage10-assessment.json',JSON.stringify(d,null,2),'application/json')));
}

async function renderStage11(section,hash,active){
 const link=node('a','Ver simulaciones y datos fase 11');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage11.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 11 · anticipación de una a seis semijugadas'),node('p','Mismas 168 posiciones de fase 10, con búsqueda UCI nominal. Submuestra de 48 con horizonte estricto y búsqueda selectiva 5/2. Se conserva la referencia Stockfish de fase 10.'),link);
 let d=null;for(const root of [ROOT,REMOTE])try{const x=await get(new URL('stage11/assessment.json',root));if(x.schema==='fruitfx-stage11-assessment-v1'&&x.config?.corpusManifestSha256===hash){d=x;break}}catch{}
 if(!active())return;if(!d){section.append(node('p','Simulación pendiente de publicación verificada.'));return}
 const labels={original:'Fruit 2.1',fx3:'FX3',single_local:'Single Local',sl6:'SL6'},keys=Object.keys(labels);
 section.append(node('p',d.warning));
 for(const [split,title] of [['validation','Validación'],['test','Prueba reservada']]){
  const x=d.splits[split];section.append(node('h4',title+' · '+x.nativePositions+' posiciones · '+x.strictPositions+' en horizonte estricto'));
  for(const [mode,description] of [['native','Búsqueda UCI nominal (todas)'],['strict','Horizonte estricto (submuestra)'],['nativeOnStrict','UCI nominal (misma submuestra estricta)']]){
   const series=x[mode];section.append(node('h5',description));const base=mode==='native'?x.baseline:x.strictBaseline;
   section.append(table(['Semijugadas',...keys.map(k=>labels[k]+' · pérdida cp')],[['Estática fase 10',...keys.map(k=>fmt(base[k].lossCp))],...d.config.depths.map(h=>[h,...keys.map(k=>fmt(series[k][String(h)].lossCp))])]),table(['Semijugadas',...keys.map(k=>labels[k]+' · Top-1')],[['Estática fase 10',...keys.map(k=>pct(base[k].top1))],...d.config.depths.map(h=>[h,...keys.map(k=>pct(series[k][String(h)].top1))])]));
  }
  section.append(table(['Modelo','Top-3 estricto a 6','Evaluaciones estáticas','Sustitutos material en jaque','Horizonte máximo'],keys.map(k=>[labels[k],pct(x.strict[k]['6'].top3),x.strictCounts[k].staticCalls,x.strictCounts[k].checkMaterialFallback,x.strictCounts[k].maxPly])));
  section.append(table(['Modo','Modelo','Δ pérdida cp vs FX3 a 6','IC95% exploratorio'],Object.entries(x.pairedDepth6VsFX3).flatMap(([mode,series])=>Object.entries(series).map(([k,v])=>[mode==='native'?'UCI nominal':'Estricto',labels[k],fmt(v.mean),v.ci95?.map(fmt).join(' a ')??'—']))));
 }
 section.append(button('Exportar informe fase 11',()=>save('fruitfx-stage11-assessment.json',JSON.stringify(d,null,2),'application/json')));
}



async function renderStage20(section,active){
 const link=node('a','Ver simulación de fase 20');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage20.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 20 · SLS-P15 y cálculo incremental'),node('p','Penalización única de peones (−15 por defecto), constantes de primera jugada, auditoría de actualización local y tres protocolos de hasta seis hojas. 1.920 partidas y 8.337 decisiones. El objetivo de 60 s es humano y todavía no está validado.'),link);
 const labels={human:'Jugadores humanos',sls_250ms:'SLS nativo 250 ms',p15_250ms:'SLS-P15 nativo 250 ms',p15_100ms:'SLS-P15 nativo 100 ms',sls_100ms:'SLS nativo 100 ms',p15_native2:'SLS-P15 nativo d2',guard4_p15:'Guard4 P15',static3:'Static3 · sin respuesta',verify3:'Verify3 · una respuesta',dual6:'Dual6 · hasta dos respuestas'};
 const name=k=>labels[k]||k;const bound=v=>typeof v==='number'?fmt(v):v==='negative_infinity'?'−∞':v==='positive_infinity'?'+∞':'—';
 async function report(f,schema){for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage20/'+f,root));if(d.schema===schema)return d}catch{}return null}
 const [d,t]=await Promise.all([report('decision.json','sls20-decision-v1'),report('tournament.json','sls20-tournament-v1')]);if(!active())return;
 if(d){
  const a=d.audit,x=d.constants.summary;
  section.append(node('h4','Constantes de apertura verificadas'),node('p',x.exactNaive+'/'+x.pairs+' primeras respuestas con suma ingenua exacta; MAE '+fmt(x.maeNaiveCp)+' cp, error máximo '+x.worstNaiveCp+' cp. Actualización incremental: '+x.incrementalMismatches+' discrepancias.'),
   table(['Primera jugada','Evaluación (cp)'],Object.values(d.constants.firstMoves).sort((a,b)=>b.cp-a.cp).map(r=>[r.san,r.cp])),
   node('h4','Auditoría incremental'),node('p',a.successors+' sucesores legales auditados: '+a.ordinaryVerified+' evaluaciones ordinarias exactas, '+a.exceptionVerified+' casos especiales con respaldo completo y '+a.skippedCheck+' jaques sin evaluación estática nativa.'),
   table(['Término','Recomposición completa','Actualización local','Reducción'],[['Material',a.fullMaterialTerms,a.deltaMaterialTerms],['PST',a.fullPstTerms,a.deltaPstTerms],['Actividad',a.fullActivityPieces,a.deltaActivityPieces],['Peones',a.fullPawnPieces,a.deltaPawnPieces],['Rey',a.fullKingSides,a.deltaKingSides]].map(([n,f,z])=>[n,f,z,pct(f?1-z/f:null)])));
  section.append(node('h4','Decisiones y coste mental'),node('p',d.warning));const sel=select(Object.keys(d.panels).map(k=>[k,({all:'Todas',opening:'Apertura',middle:'Medio juego',end:'Final',critical:'Críticas',other:'Otras'})[k]||k]),'all'),view=node('section');
  const show=()=>{const p=d.panels[sel.value];view.replaceChildren(table(['Método','N','Pérdida WDL','Pérdida cp','Top1','>100 cp','Mejor en candidatos','Mates omitidos'],Object.entries(p.models).map(([k,v])=>[name(k),v.n,pct(v.meanWdlLoss),fmt(v.meanCpLoss),pct(v.top1),pct(v.lossOver100),pct(v.bestRootRetained),v.matesMissed])),
   table(['Método','Hojas media','Jugadas inspeccionadas','Actividad recalculada','Peones recalculados','Fallback completo','Ply máximo'],['static3','verify3','dual6'].map(k=>{const c=p.models[k].cost;return[name(k),fmt(c.leafScores?.mean),fmt(c.movesInspected?.mean),fmt(c.deltaActivityPieces?.mean),fmt(c.deltaPawnPieces?.mean),fmt(c.exceptionFullCalls?.mean??0),c.maxPly?.max]})))};
  sel.onchange=show;section.append(sel,view);show();
  section.append(table(['Contraste exploratorio','Δ pérdida WDL','IC95'],Object.entries(d.pairedDeltaWdl).map(([k,v])=>[k.replace('_vs_',' vs '),fmt(v.mean),v.ci95.map(fmt).join(' a ')])),button('Exportar auditoría y decisiones',()=>save('fruitfx-stage20-decision.json',JSON.stringify(d,null,2),'application/json')))
 }else section.append(node('p','Auditoría y calidad de decisión: pendientes de publicación.'));
 if(t){const p=t.p15Pooled;section.append(node('h4','P15 frente a SLS · fuerza nativa'),node('p','Elo relativo '+fmt(p.relativeElo)+' · IC conservador '+p.conservativeEloCI.map(bound).join(' a ')+' · '+p.classification+' · '+p.games+' partidas.'),node('h4','Torneos'),node('p',t.warning),table(['Método','Rival','Partidas','V/T/D','No resueltas','Elo','IC conservador','Hojas/jugada'],Object.values(t.results).map(r=>[name(r.pair[0]),name(r.pair[1]),r.games,[r.wins,r.draws,r.losses].join('/'),r.unresolved,fmt(r.relativeElo),r.conservativeEloCI.map(bound).join(' a '),fmt(r.cost[r.pair[0]].perMove.leafScores)])),button('Exportar torneo',()=>save('fruitfx-stage20-tournament.json',JSON.stringify(t,null,2),'application/json')))}
 else section.append(node('p','Torneo pendiente de publicación.'));
}

async function renderStage19(section,active){
 const link=node('a','Ver simulaciones de fase 19');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage19.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 19 · Búsqueda humana con SLS'),node('p','Evaluación SLS congelada; se simplifica cómo elegir y verificar variantes. 1.440 partidas, 120 aperturas, 10.719 decisiones sobre 1.191 posiciones. La carga mental se aproxima por posiciones puntuadas, evaluaciones completas, filtros y piezas inspeccionadas.'),link);
 const names={human:'Jugadores humanos',static1:'SLS sin búsqueda',legacy4:'Prefiltro anterior · 4',line4:'Line4 · una línea',guard4:'Guard4 · doble respuesta rival',adaptive6:'Adaptive6 · táctica hasta 6',native2:'SLS nativo · d2',native4:'SLS nativo · d4',native6:'SLS nativo · d6',native250ms:'SLS nativo · 250 ms'};
 const name=k=>names[k]||k;const bound=v=>typeof v==='number'?fmt(v):v==='negative_infinity'?'−∞':v==='positive_infinity'?'+∞':'—';
 async function report(file,schema){for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage19/'+file,root));if(d.schema===schema)return d}catch{}return null}
 const [d,t]=await Promise.all([report('decision.json','fruitfx-stage19-decision-v1'),report('tournament.json','fruitfx-stage19-tournament-v1')]);if(!active())return;
 if(d){
  section.append(node('h4','Calidad de decisión frente a Stockfish'),node('p',d.warning));
  const sel=select(Object.keys(d.panels).map(k=>[k,({all:'Todas',opening:'Apertura',middle:'Medio juego',end:'Final',inCheck:'En jaque',notInCheck:'Sin jaque'})[k]||k]),'all'),view=node('section');
  const show=()=>{const p=d.panels[sel.value];view.replaceChildren(table(['Método','N','Pérdida WDL','Pérdida cp','Mediana cp','>100 cp','Top1','Mates omitidos'],Object.entries(p.models).map(([k,v])=>[name(k),v.positions,pct(v.meanWdlLoss),fmt(v.meanCpLoss),fmt(v.medianCpLoss),pct(v.lossOver100Cp),pct(v.top1),v.matesMissed])),
   table(['Método','Posiciones puntuadas (media)','SLS completas','P90 SLS','Filtros','Piezas inspecc.','Máx. ply','Mejor retenida raíz'],Object.entries(p.models).filter(([k,v])=>v.cost&&v.cost.scored).map(([k,v])=>[name(k),fmt(v.cost.scored.mean),fmt(v.cost.fullStaticCalls?.mean),fmt(v.cost.fullStaticCalls?.p90),fmt(v.cost.cheapScreens?.mean),fmt(v.cost.threatenedPieces?.mean),v.cost.maxPly?.max,pct(v.retainedRootBestRetained)])),
   table(['Método','Reducción evaluaciones completas','Δ WDL vs prefiltro anterior','IC95 (Δ WDL)'],Object.entries(p.vsLegacy4).map(([k,v])=>[name(k),pct(v.fullStaticReduction),fmt(v.playerPairedWdlDelta),v.ci95?.map(fmt).join(' a ')])))};
  sel.onchange=show;section.append(sel,view);show();
  section.append(node('h4','Equivalencia descriptiva de calidad de decisión (no Elo FIDE competitivo)'),table(['Método','Estimación','Estado','IC95'],Object.entries(d.equivalence).map(([k,v])=>[name(k),v.elo==null?(v.bound==null?'—':(v.status==='below_observed_range'?'menor que ':'mayor que ')+Math.round(v.bound)):Math.round(v.elo),v.status,v.ci95?.map(Math.round).join(' a ')])),button('Exportar decisiones y costes',()=>save('fruitfx-stage19-decision.json',JSON.stringify(d,null,2),'application/json')));
 }else section.append(node('p','Resultados de decisiones pendientes.'));
 if(t){section.append(node('h4','Torneo de métodos selectivos'),node('p',t.warning),table(['Método','Rival','Partidas','V/T/D','Sin resolver','Elo relativo','IC conservador','Clasificación','Eval. SLS/jugada'],Object.values(t.results).map(r=>[name(r.pair[0]),name(r.pair[1]),r.games,[r.wins,r.draws,r.losses].join('/'),r.unresolved,fmt(r.relativeElo),r.conservativeEloCI.map(bound).join(' a '),r.classification,fmt(r.cost[r.pair[0]].perMove.fullStaticCalls)])),button('Exportar torneo',()=>save('fruitfx-stage19-tournament.json',JSON.stringify(t,null,2),'application/json')))}
 else section.append(node('p','Torneo pendiente de publicación.'));
}

async function renderStage18(section,active){
 const link=node('a','Ver ejecución y artefactos de fase 18');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage18.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 18 · Confirmación de Single Local reducido'),node('p','Candidato congelado: sin patrones especiales ni PST de dama. 4.320 partidas a 250/500 ms y 14.292 decisiones sobre 1.191 posiciones de prueba. Margen de no inferioridad −10 Elo de motor.'),link);
 const names={single_local:'Single Local',patterns__pst_q:'Sin patrones + PST dama',patterns:'Sin patrones',pst_q:'Sin PST dama'};
 const name=a=>{const m=a.match(/^(.*)_(static1|250ms|500ms)$/);return m?(names[m[1]]||m[1])+' · '+m[2]:names[a]||a};
 async function fetchReport(file,schema){for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage18/'+file,root));if(d.schema===schema)return d}catch{}return null}
 const [d,t]=await Promise.all([fetchReport('decision.json','fruitfx-stage18-decision-v1'),fetchReport('tournament.json','fruitfx-stage18-tournament-v1')]);
 if(!active())return;
 if(t){const bound=v=>typeof v==='number'?fmt(v):v==='negative_infinity'?'−∞':v==='positive_infinity'?'+∞':'—';
 section.append(node('h4','Fuerza competitiva'),node('p',t.warning),table(['Variante','Partidas','V/T/D','Sin resolver','Elo relativo','IC conservador','Clasificación'],Object.entries(t.models).map(([k,x])=>{const r=x.pooled;return[name(k),r.games,[r.wins,r.draws,r.losses].join('/'),r.unresolved,fmt(r.relativeElo),r.conservativeEloCI.map(bound).join(' a '),r.classification]})),table(['Variante','Tiempo ms','Elo relativo','IC conservador'],Object.entries(t.models).flatMap(([k,x])=>Object.entries(x.byTime).map(([ms,r])=>[name(k),ms,fmt(r.relativeElo),r.conservativeEloCI.map(bound).join(' a ')]))),button('Exportar torneo fase 18',()=>save('fruitfx-stage18-tournament.json',JSON.stringify(t,null,2),'application/json')))}
 else section.append(node('p','Torneo pendiente de publicación verificada.'));
 if(d){section.append(node('h4','Calidad de decisión'),node('p',d.warning));const sel=select(Object.keys(d.panels).map(k=>[k,k]),'all'),view=node('section');const show=()=>{const p=d.panels[sel.value];view.replaceChildren(table(['Modelo','N','Pérdida WDL','Pérdida cp','Top1','Mates omitidos'],Object.entries(p.models).map(([k,v])=>[name(k),v.positions,pct(v.meanWdlLoss),fmt(v.meanCpLoss),pct(v.top1),v.matesMissed])),table(['Modelo','Δ pérdida WDL vs SL','IC95','Misma jugada'],Object.entries(p.pairedVsControl).map(([k,v])=>[name(k),pct(v.delta),v.ci95.map(pct).join(' a '),pct(v.sameMove)])))};section.append(sel,view,button('Exportar decisiones fase 18',()=>save('fruitfx-stage18-decision.json',JSON.stringify(d,null,2),'application/json')));sel.onchange=show;show()}
 else section.append(node('p','Evaluación de decisiones pendiente de publicación verificada.'));
}

async function renderStage17(section,active){
 const link=node('a','Ver simulación y artefactos de fase 17');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage17.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 17 · Importancia de variables y matrices de Single Local'),node('p','52 ablaciones: 10 individuales y 42 pares no redundantes. 3.116 posiciones de fase 16; 8.320 partidas emparejadas a 100 ms contra Single Local congelado. Elo relativo de motor, no FIDE.'),link);
 const names={material:'Material',pst:'PST total',pawns:'Estructura de peones',activity:'Actividad',king:'Rey',passer:'Pasados',patterns:'Patrones',pst_p:'PST peón',pst_n:'PST caballo',pst_q:'PST dama'};
 const label=ids=>ids.map(k=>names[k]||k).join(' + ');
 async function fetchReport(file,schema){for(const root of [ROOT,REMOTE])try{const d=await get(new URL('stage17/'+file,root));if(d.schema===schema)return d}catch{}return null}
 const [w,t]=await Promise.all([fetchReport('weights.json','fruitfx-stage17-weights-v1'),fetchReport('tournament.json','fruitfx-stage17-tournament-v1')]);
 if(!active())return;
 if(w){
  section.append(node('h4','Peso estático y efecto de omitir términos'),node('p',w.valid+' / '+w.planned+' posiciones con traza completa; '+w.verifiedPerVariant+' verificaciones nativas por variante. '+w.warning));
  const selector=select(Object.keys(w.panels).map(k=>[k,k==='all'?'Todas las posiciones':k]),'all'),view=node('section');
  const show=()=>{const a=w.panels[selector.value];view.replaceChildren(table(['Componente','Media |cp|','Peso relativo dentro de grupo','Frecuencia no nula'],Object.entries(a.features).map(([k,v])=>[names[k],fmt(v.meanAbsCp),pct(v.shareWithinGroup),pct(v.activationRate)])),table(['Omisión','MAE cp','RMSE cp','Sesgo cp','Cambio de signo'],Object.values(a.ablations).map(r=>[label(r.omitted),fmt(r.maeCp),fmt(r.rmseCp),fmt(r.biasCp),pct(r.signChanged)])))};
  section.append(selector,view,button('Exportar pesos JSON',()=>save('fruitfx-stage17-weights.json',JSON.stringify(w,null,2),'application/json')));selector.onchange=show;show();
 }else section.append(node('p','Pesos estáticos pendientes de publicación verificada.'));
 if(t){
  const bound=v=>typeof v==='number'?fmt(v):v==='negative_infinity'?'−∞':v==='positive_infinity'?'+∞':'—';
  section.append(node('h4','Elo perdido por omisión'),node('p',t.games+' partidas · '+t.openings+' aperturas; '+t.warning),table(['Omisión','Partidas','V/T/D','Sin resolver','Elo perdido','IC95 del Elo relativo','Interacción Elo'],Object.values(t.results).map(r=>[label(r.omitted),r.games,[r.wins,r.draws,r.losses].join('/'),r.unresolved,r.eloLost==null?r.boundaryStatus:fmt(r.eloLost),r.relativeEloCI95?.map(bound).join(' a ')??'—',fmt(r.extraEloLossVsAdditive)])),button('Exportar torneo JSON',()=>save('fruitfx-stage17-tournament.json',JSON.stringify(t,null,2),'application/json')));
 }else section.append(node('p','Torneo de 52 variantes en ejecución o pendiente de publicación.'));
}

async function renderStage16(section,active){
 const link=node('a','Ver ejecución y artefactos de fase 16');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage16.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 16 · FIDE multicéntrico y escalado temporal'),node('p','Olimpiada 2026, Europeo y Reykjavik 2025. Fruit 2.1, FX3 y Single Local congelados: 100, 500, 1000 y 3000 ms; referencia Stockfish profundidad 14. Sin extrapolar Elo fuera de las bandas observadas.'),link);
 let d=null;for(const root of [ROOT,REMOTE])try{const x=await get(new URL('stage16/assessment.json',root));if(x.schema==='matefx-fide-stage16-assessment-v1'&&x.config?.smoke===false&&x.panels?.pooled?.test){d=x;break}}catch{}
 if(!active())return;
 if(!d){section.append(node('p','Simulación pendiente de publicación verificada.'));return}
 const labels={original:'Fruit 2.1',fx3:'FX3',single_local:'Single Local'};
 const name=a=>a==='sf_depth6'?'Stockfish profundidad 6':a==='sf_depth10'?'Stockfish profundidad 10':a==='human'?'Humano':Object.entries(labels).reduce((s,[k,v])=>s===a&&a.startsWith(k+'_')?v+' · '+a.slice(k.length+1):s,a);
 const status={interpolated:'Dentro del rango',above_observed_range:'Por encima del rango',below_observed_range:'Por debajo del rango',flat_zero_interval:'Cruce no único',insufficient_bands:'Bandas insuficientes',unresolved:'Indeterminado'};
 const panel=select([['pooled','Tres eventos'],['samarkand2026','Samarcanda 2026'],['europe2025','Europeo 2025'],['reykjavik2025','Reykjavik 2025']],'pooled'),split=select([['test','Prueba independiente'],['train','Calibración']],'test'),view=node('section');
 section.append(node('p',d.warning),node('p',d.validReference+' / '+d.plannedPositions+' posiciones válidas. Run: '+d.config.runId),panel,split,view);
 const render=()=>{
  const v=d.panels[panel.value][split.value];view.replaceChildren(node('p',v.games+' partidas · '+v.players+' jugadores focales · '+v.valid+' posiciones válidas'));
  view.append(table(['Modelo','Elo equivalente','IC95%','Estado','Pérdida WDL','Prof. media','Nodos medios'],Object.entries(v.equivalence).map(([a,e])=>[name(a),fmt(e.elo),e.ci95?.map(fmt).join(' a ')??'—',status[e.status]+(e.bound==null?'':' · límite '+fmt(e.bound)),pct(v.metrics[a].meanWdlLoss),fmt(v.metrics[a].meanDepth),fmt(v.metrics[a].meanNodes)])));
  view.append(node('h4','Comparación pareada contra Fruit original al mismo presupuesto'),table(['Modelo','Diferencia de pérdida WDL','IC95%','Jugadores'],Object.entries(v.pairedAgainstOriginal).map(([a,e])=>[name(a),pct(e.delta),e.ci95?.map(pct).join(' a ')??'—',e.players])));
  const detail=node('details');detail.append(node('summary','Cobertura y métricas por banda FIDE'),table(['Banda FIDE','Posiciones','Jugadores','Elo medio'],Object.entries(v.bands).map(([b,m])=>[b,m.positions,m.players,fmt(m.meanRating)])),table(['Banda','Modelo','N','Pérdida WDL','Pérdida cp','Top 1'],Object.entries(v.bands).flatMap(([b,m])=>Object.entries(m.metrics).map(([a,q])=>[b,name(a),q.n,pct(q.meanWdlLoss),fmt(q.meanCpLoss),pct(q.top1)]))));view.append(detail);
 };
 panel.onchange=render;split.onchange=render;render();section.append(button('Exportar informe FIDE fase 16',()=>save('fruitfx-stage16-assessment.json',JSON.stringify(d,null,2),'application/json')));
}

async function renderStage15(section,active){
 const link=node('a','Ver ejecución y artefactos de fase 15');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage15.yml';link.target='_blank';link.rel='noopener noreferrer';
 section.append(node('h3','Fase 15 · FIDE Calibration Lab'),node('p','Olimpiada de Budapest 2024: decisiones humanas con rating estándar FIDE contrastado con la lista histórica oficial. Partidas y jugadores separados entre train y test. Calidad equivalente de decisión, no rating FIDE competitivo ni una conversión CCRL.'),link);
 let d=null;for(const root of [ROOT,REMOTE])try{const x=await get(new URL('stage15/assessment.json',root));if(x.schema==='matefx-fide-pilot-assessment-v1'&&x.config?.smoke===false&&x.splits?.test){d=x;break}}catch{}
 if(!active())return;
 if(!d){section.append(node('p','Calibración en ejecución o pendiente de publicación verificada. No se muestran estimaciones inventadas.'));return}
 const lab={original_static1:'Fruit 2.1 estática 1',original_100ms:'Fruit 2.1 · 100 ms',fx3_static1:'FX3 estática 1',fx3_100ms:'FX3 · 100 ms',single_local_static1:'Single Local estática 1',single_local_100ms:'Single Local · 100 ms',single_local_native4:'Single Local nativo 4',single_local_native6:'Single Local nativo 6',sl_prefilter2:'Single Local + prefiltro 2 estricto',sl_prefilter4:'Single Local + prefiltro 4 estricto',sl_prefilter6:'Single Local + prefiltro 6 estricto',sf_depth4:'Stockfish 18 Lite nativo 4',sf_depth6:'Stockfish 18 Lite nativo 6',human:'Humano'};
 const status={interpolated:'Dentro del rango observado',above_observed_range:'Por encima del rango',below_observed_range:'Por debajo del rango',flat_zero_interval:'Cruce no único',insufficient_bands:'Bandas insuficientes',unresolved:'Indeterminado'};
 section.append(node('p',d.warning),node('p',d.validReference+' / '+d.plannedPositions+' posiciones con referencia válida. Run: '+d.config.runId));
 for(const [sp,title] of [['test','Prueba independiente'],['train','Calibración descriptiva']]){
  const v=d.splits[sp];section.append(node('h4',title+' · '+v.games+' partidas · '+v.players+' jugadores focales'),table(['Banda FIDE','Posiciones','Partidas','Jugadores','Elo medio'],Object.entries(v.bands).map(([br,b])=>[br,b.positions,b.games,b.players,fmt(b.meanRating)])),table(['Modelo','Elo equivalente','IC95%','Estado'],Object.entries(v.equivalence).map(([a,e])=>[lab[a]||a,fmt(e.elo),e.ci95?.map(fmt).join(' a ')??'—',status[e.status]+(e.bound==null?'':' · límite '+fmt(e.bound))])));
  const detail=node('details');detail.append(node('summary','Ver calidad por banda y modelo'),table(['Banda FIDE','Modelo','N','Pérdida WDL','Pérdida cp','N cp','Top 1','Mates omitidos'],Object.entries(v.bands).flatMap(([br,b])=>Object.entries(b.metrics).map(([a,m])=>[br,lab[a]||a,m.n,pct(m.meanWdlLoss),fmt(m.meanCpLoss),m.cpN,pct(m.top1),m.mateMissed]))));section.append(detail);
 }
 section.append(button('Exportar informe FIDE fase 15',()=>save('fruitfx-stage15-assessment.json',JSON.stringify(d,null,2),'application/json')));
}

async function renderStage14(section,hash,active){
 const link=node('a','Ver ejecución y artefactos de fase 14');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage14.yml';link.target='_blank';link.rel='noopener noreferrer';section.append(node('h3','Fase 14 · Elo de Single Local + prefiltro + 4 semijugadas'),node('p','800 partidas programadas, 100 aperturas externas, ambos colores y cuatro rivales. Elo relativo a cada rival, no Elo FIDE.'),link);
 let d=null;for(const root of [ROOT,REMOTE])try{const x=await get(new URL('stage14/assessment.json',root));if(x.schema==='fruitfx-stage14-elo-v1'&&x.config?.corpusManifestSha256===hash){d=x;break}}catch{}if(!active())return;if(!d){section.append(node('p','Torneo pendiente de publicación verificada.'));return}
 const labels={static4:'Single Local estático, 4 estrictas',single_local_depth4:'Single Local nativo, profundidad 4',original_depth4:'Fruit 2.1 nativo, profundidad 4',original_100ms:'Fruit 2.1, 100 ms/jugada'};
 section.append(node('p',d.warning),table(['Rival','Partidas','V/T/D','Sin resolver','Puntuación','Elo relativo','IC95%'],d.results.map(r=>[labels[r.opponent],r.games,[r.wins,r.draws,r.losses].join('/'),r.unresolved,pct(r.scoreResolved),fmt(r.relativeElo),r.relativeEloCI95?.map(fmt).join(' a ')??'—'])),table(['Rival','Segundos/jugada candidato','Segundos/jugada rival','Evaluaciones completas candidato','Límites puntuación por censura'],d.results.map(r=>[labels[r.opponent],fmt(r.stats.prefilter4.secondsPerMove),fmt(r.stats[r.opponent].secondsPerMove),r.stats.prefilter4.fullStaticCalls??0,r.scoreBounds.map(pct).join(' a ')])),button('Exportar informe de Elo fase 14',()=>save('fruitfx-stage14-assessment.json',JSON.stringify(d,null,2),'application/json')));
}

async function renderStage13(section,hash,active){
 const link=node('a','Ver ejecución y artefactos fase 13');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage13.yml';link.target='_blank';link.rel='noopener noreferrer';section.append(node('h3','Fase 13 · Validación de 1.000 posiciones nuevas'),node('p','Single Local y políticas de fase 12 congelados; 500 posiciones de validación y 500 de prueba. Exclusión de partidas de entrenamiento y panel previo. Intervalos agrupados por partida.'),link);
 let d=null;for(const root of [ROOT,REMOTE])try{const x=await get(new URL('stage13/assessment.json',root));if(x.schema==='fruitfx-stage13-assessment-v1'&&x.config?.corpusManifestSha256===hash){d=x;break}}catch{}if(!active())return;if(!d){section.append(node('p','Simulación pendiente de publicación verificada.'));return}
 const labels={static:'Estática',forcing:'Reserva forzante',prefilter:'Prefiltro económico'};section.append(node('p',d.warning));
 for(const [s,name] of [['test','Prueba confirmatoria'],['validation','Validación'],['combined','Combinado descriptivo']]){const x=d.splits[s];section.append(node('h4',name+' · '+x.positions+' posiciones / '+x.games+' partidas'),node('p',x.validReference+' referencias válidas; retención de alguna mejor jugada por el prefiltro raíz: '+pct(x.rootBestRetained)+'.'),table(['Política','Semijugadas','Top-1','Top-3','Pérdida cp','Δ vs estática','IC95% por partida','Mates omitidos'],Object.entries(x.policies).flatMap(([k,v])=>Object.entries(v.levels).map(([h,m])=>[labels[k],h,pct(m.top1),pct(m.top3),fmt(m.lossCp),fmt(m.pairedVsStatic?.mean),m.pairedVsStatic?.ci95?.map(fmt).join(' a ')??'—',m.missWinningMate]))),table(['Política','Evaluaciones completas','Precribados','Segundos (árboles hasta 6)'],Object.entries(x.policies).map(([k,v])=>[labels[k],v.cost.fullStaticCalls??0,v.cost.cheapScreens??0,fmt(v.wallSeconds)])))}
 section.append(button('Exportar informe fase 13',()=>save('fruitfx-stage13-assessment.json',JSON.stringify(d,null,2),'application/json')));
}

async function renderStage12(section,hash,active){
 const link=node('a','Ver simulación y artefactos fase 12');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab-stage12.yml';link.target='_blank';link.rel='noopener noreferrer';section.append(node('h3','Fase 12 · selección de candidatas y evaluación incremental'),node('p','Single Local congelado: tres políticas de selección, niveles 2/4/6, 48 posiciones distintas del panel estricto anterior. Auditoría exacta de material, PST y actividad.'),link);
 let d=null;for(const root of [ROOT,REMOTE])try{const x=await get(new URL('stage12/assessment.json',root));if(x.schema==='fruitfx-stage12-assessment-v1'&&x.config?.corpusManifestSha256===hash){d=x;break}}catch{}if(!active())return;if(!d){section.append(node('p','Simulación pendiente de publicación verificada.'));return}
 section.append(node('p',d.warning));const labels={static:'Estática',forcing:'Reserva forzante',prefilter:'Prefiltro económico'};
 for(const [s,name] of [['validation','Validación'],['test','Prueba']]){const x=d.splits[s];section.append(node('h4',name+' · '+x.positions+' posiciones'),table(['Política','Semijugadas','Top-1','Top-3','Pérdida cp','Δ vs estática','IC95%'],Object.entries(x.policies).flatMap(([k,v])=>Object.entries(v.levels).map(([h,m])=>[labels[k],h,pct(m.top1),pct(m.top3),fmt(m.lossCp),fmt(m.pairedDeltaVsStaticCp),m.pairedCI95?.map(fmt).join(' a ')??'—']))),table(['Política','Evaluaciones completas','Precribados','Jaque material'],Object.entries(x.policies).map(([k,v])=>[labels[k],v.cost.fullStaticCalls??0,v.cost.cheapScreens??0,v.cost.checkFallback??0])));
 const a=x.incrementalAudit;section.append(table(['Módulo','Completo','Incremental'],[['Material',a.fullMaterialPieceTerms,a.incrementalMaterialPieceTerms],['PST',a.fullPstTerms,a.incrementalPstTerms],['Actividad',a.fullActivityPieces,a.incrementalActivityPieces]]),node('p',a.nativeVerified+' sucesoras comparadas con traza nativa; '+(a.pawnReuseVerified??0)+' reutilizaciones de estructura comprobadas.'))}
 section.append(button('Exportar informe fase 12',()=>save('fruitfx-stage12-assessment.json',JSON.stringify(d,null,2),'application/json')));
}

export async function renderFruitLab(body,{official,loadGame,selected,sourceRoot,active}){
 body.replaceChildren(node('p','Consultando resultados Fruit-FX…'));
 const initial=await available(official);if(!active())return;
 const link=node('a','Ver ejecución y artefactos en GitHub Actions');link.href='https://github.com/magalarza726-del/Mate-fx/actions/workflows/fruit-lab.yml';link.target='_blank';link.rel='noopener noreferrer';
 const note=node('p','Stockfish 18 Lite WASM del corpus; Fruit 2.1 y variantes usan adaptador común de 100.000 nodos. Mates separados; Exact conserva la fórmula; Unified es una hipótesis sin optimizar.');body.replaceChildren(note,link);
 if(!initial.length){body.append(node('p','Simulaciones pendientes. No se muestran evaluaciones inventadas.'));return}
 const source=select(initial.map(x=>[x.kind,(x.kind==='full'?'Corpus completo':'Piloto exploratorio')+' · '+x.m.games.length+' partidas'] ),initial[0].kind);
 const choice=select([],selected),variant=select([['unified',MODEL_NAMES.unified],['exact',MODEL_NAMES.exact]],'unified'),q=node('input');q.placeholder='Filtrar jugador, ECO o ID';
 const tools=node('div');tools.className='chess-controls';tools.append(node('span','Conjunto:'),source,node('span','Modificado:'),variant,q);body.append(tools,choice);
 const totals=node('section'),detail=node('section'),matches=node('section'),stage2=node('section'),stage3=node('section'),stage4=node('section'),stage5=node('section'),stage6=node('section'),stage7=node('section'),stage8=node('section'),stage9=node('section'),stage10=node('section'),stage11=node('section'),stage12=node('section'),stage13=node('section'),stage14=node('section'),stage15=node('section'),stage16=node('section'),stage17=node('section'),stage18=node('section'),stage19=node('section'),stage20=node('section');body.append(stage20,stage19,stage18,stage17,stage16,stage15,stage14,stage13,stage12,stage11,stage10,stage9,stage8,stage7,stage6,stage5,stage4,stage3,stage2,totals,detail,matches);renderStage20(stage20,active).catch(()=>{if(active())stage20.append(node('p','No se pudo cargar fase 20.'))});renderStage19(stage19,active).catch(()=>{if(active())stage19.append(node('p','No se pudo cargar fase 19.'))});renderStage18(stage18,active).catch(()=>{if(active())stage18.append(node('p','No se pudo cargar fase 18.'))});renderStage17(stage17,active).catch(()=>{if(active())stage17.append(node('p','No se pudo cargar fase 17.'))});renderStage16(stage16,active).catch(()=>{if(active())stage16.append(node('p','No se pudo cargar fase 16.'))});renderStage15(stage15,active).catch(()=>{if(active())stage15.append(node('p','No se pudo cargar la calibración FIDE.'))});renderStage14(stage14,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage14.append(node('p','No se pudo cargar el resultado de fase 14.'))});renderStage13(stage13,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage13.append(node('p','No se pudo cargar el resultado de fase 13.'))});renderStage12(stage12,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage12.append(node('p','No se pudo cargar el resultado de fase 12.'))});renderStage11(stage11,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage11.append(node('p','No se pudo cargar el resultado de fase 11.'))});renderStage10(stage10,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage10.append(node('p','No se pudo cargar el resultado de fase 10.'))});renderStage9(stage9,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage9.append(node('p','No se pudieron cargar los resultados de fase 9.'))});renderStage8(stage8,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage8.append(node('p','No se pudieron cargar los resultados de fase 8.'))});renderStage7(stage7,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage7.append(node('p','No se pudieron cargar los resultados de fase 7.'))});renderStage6(stage6,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage6.append(node('p','No se pudieron cargar los resultados de fase 6.'))});renderStage5(stage5,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage5.append(node('p','No se pudieron cargar los resultados de fase 5.'))});renderConfirmation(stage4,initial[0].m.config.corpusManifestSha256,active).catch(()=>{if(active())stage4.append(node('p','No se pudieron cargar los resultados de fase 4.'))});for(const [n,section] of [[2,stage2],[3,stage3]])renderAblationStage(section,initial[0].m.config.corpusManifestSha256,active,n).catch(()=>{if(active())section.append(node('p','No se pudieron cargar los resultados de fase '+n+'.'))});
 let state=null,epoch=0;
 function updateChoices(){
  const {m}=initial.find(x=>x.kind===source.value),ids=new Set(m.games.map(x=>x.id)),keep=choice.value||selected;
  choice.replaceChildren();
  for(const g of official.games.filter(x=>ids.has(x.id)&&[x.id,x.white,x.black,x.eco].join(' ').toLowerCase().includes(q.value.toLowerCase()))){
   const o=node('option',g.white+' — '+g.black+' · '+(g.eco||''));o.value=g.id;choice.append(o);
  }
  if([...choice.options].some(x=>x.value===keep))choice.value=keep;
 }
 function display(){
  if(!state||!active())return;
  const {g,rows}=state,key=variant.value;
  detail.replaceChildren(node('h3',g.white+' — '+g.black),graph(rows,key));
  const metrics=MODEL_KEYS.map(k=>{const s=metricsForGame(rows,k);return [MODEL_NAMES[k],s.n,fmt(s.mae),fmt(s.medianAE),fmt(s.pearson),pct(s.sign)]});
  detail.append(table(['Motor','N cp','MAE','Mediana','Pearson','Signo'],metrics));
  const headers=['Ply','SAN','Stockfish','Fruit 2.1',MODEL_NAMES[key],'Estática original','Estática modificada','Mejor jugada original','Mejor jugada modificada','Nodos original','Nodos modificado'];
  const data=rows.map(r=>[r.ply,r.san,scoreString(r),scoreString(r.fruit.original),scoreString(r.fruit[key]),Number.isFinite(r.fruit.original.staticCp)?(r.fruit.original.staticCp/100).toFixed(2):'—',Number.isFinite(r.fruit[key].staticCp)?(r.fruit[key].staticCp/100).toFixed(2):'—',r.fruit.original.move,r.fruit[key].move,r.fruit.original.nodes,r.fruit[key].nodes]);
  const scroll=node('div');scroll.className='chess-scroll';scroll.append(table(headers,data));detail.append(scroll,button('Exportar comparación CSV',()=>save(g.id+'-fruitfx.csv',csv([headers,...data]),'text/csv')),button('Exportar JSON',()=>save(g.id+'-fruitfx.json',JSON.stringify({game:g.id,rows},null,2),'application/json')));
  const p=node('input');p.type='number';p.min=0;p.max=rows.length-1;p.value=0;const trace=node('section');
  function show(){const r=rows[Math.min(rows.length-1,Math.max(0,Math.trunc(+p.value)||0))],t=r.trace;trace.replaceChildren(node('p',r.fen));if(!t||t.cp===null){trace.append(node('p','No hay evaluación estática: jaque o posición terminal.'));return}
   trace.append(node('p','Fase original: '+t.phase+'/256 · multiplicadores de tablas: '+(t.draw||[]).join('/')),table(['Componente (cp antes de fase)','Apertura','Final'],Object.entries(t.terms).map(([k,v])=>[k,...v])));
  }p.onchange=show;detail.append(node('h3','Desglose estático de Fruit original'),p,trace);show();
 }
 async function chooseGame(){
  const token=++epoch,cur=initial.find(x=>x.kind===source.value);state=null;detail.replaceChildren(node('p','Cargando y validando partida…'));
  try{if(!choice.value)throw Error('No hay partidas que coincidan');
   await verifyBytes(sourceRoot,'manifest.json',cur.m.config.corpusManifestSha256);
   const g=await loadGame(choice.value),e=cur.m.games.find(x=>x.id===g.id);
   await verifyBytes(sourceRoot,'games/'+g.id+'.json',e.sourceSha256);
   const rows=joinFruitGame(g,await get(new URL('games/'+g.id+'.json',cur.base)),cur.m);
   if(token!==epoch||!active())return;state={g,rows};display();
  }catch(e){if(token===epoch&&active())detail.replaceChildren(node('p',e.message))}
 }
 function chooseSet(){
  const cur=initial.find(x=>x.kind===source.value);totals.replaceChildren(node('h3','Resultados '+(cur.m.complete?'completos':'preliminares')+' · '+cur.m.positions.toLocaleString()+' posiciones'),summaryTable(cur.m),button('Exportar manifiesto y métricas',()=>save('fruitfx-'+cur.kind+'.json',JSON.stringify(cur.m,null,2),'application/json')));
  const diagnostic=node('section');totals.append(diagnostic);
  get(new URL('ablation.json',cur.base)).then(a=>{
    if(!active()||source.value!==cur.kind||a.schema!=='fruitfx-static-ablation-v1'||a.corpusManifestSha256!==cur.m.config.corpusManifestSha256)return;
    diagnostic.append(node('h3','Ablación estática · diagnóstico sin búsqueda'),table(['Componente omitido','MAE Fruit validación','MAE SF validación','MAE Fruit prueba'],a.results.map(x=>[x.omitted||'Ninguno',fmt(x.validation.againstFruitStatic.mae),fmt(x.validation.againstStockfishSearch.mae),fmt(x.test?.againstFruitStatic?.mae)])));
    const d=node('details');d.append(node('summary','Correlaciones entre componentes (entrenamiento)'),table(['Componente',...Object.keys(a.trainingCorrelation)],Object.entries(a.trainingCorrelation).map(([k,r])=>[k,...Object.values(r).map(fmt)])));diagnostic.append(d,node('p',a.warning));
  }).catch(()=>{if(active()&&source.value===cur.kind)diagnostic.append(node('p','Ablaciones pendientes.'))});
  updateChoices();chooseGame();
 }
 source.onchange=chooseSet;choice.onchange=chooseGame;variant.onchange=display;q.oninput=()=>{updateChoices();chooseGame()};chooseSet();
 for(const root of [ROOT,REMOTE])try{
  const t=await get(new URL('tournament.json',root));if(t.schema!=='fruitfx-tournament-v1'||t.config.corpusManifestSha256!==initial[0].m.config.corpusManifestSha256)continue;
  if(!active())return;matches.append(node('h3','Torneo piloto emparejado · '+t.config.ms+' ms/jugada'),table(['A','B','V','T','D','Sin resolver','Elo relativo A−B'],t.results.map(r=>[MODEL_NAMES[r.a]||r.a,MODEL_NAMES[r.b]||r.b,r.wins,r.draws,r.losses,r.unresolved,fmt(r.relativeElo)])),node('p',t.warning));return;
 }catch{}
 if(active())matches.append(node('p','Torneo: resultados aún no publicados.'));
}
