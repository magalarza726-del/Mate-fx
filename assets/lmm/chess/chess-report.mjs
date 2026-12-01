let loading;
async function ctor(){if(globalThis.jspdf?.jsPDF)return globalThis.jspdf.jsPDF;loading??=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=new URL('../../shared/vendor/jspdf.umd.min.js',import.meta.url).href;s.onload=()=>globalThis.jspdf?.jsPDF?resolve(globalThis.jspdf.jsPDF):reject(Error('PDF no disponible'));s.onerror=()=>reject(Error('No se pudo cargar el generador PDF'));document.head.append(s)}).catch(e=>{loading=null;throw e});return loading}
const ascii=s=>String(s??'—').replaceAll('Δ','Delta ').replaceAll('·','*').replaceAll('−','-').replaceAll('Σ','sum').replaceAll('²','^2').replaceAll('∞','infinito');
export async function exportChessPdf(r){
 const PDF=await ctor(),p=new PDF({unit:'mm',format:'a4'});let y=25,page=1;
 const header=()=>{p.setFillColor(22,44,64);p.rect(0,0,210,15,'F');p.setFontSize(10);p.setTextColor(255);p.text('LMM / LABORATORIO MATEMATICO DE MIGUEL',15,10);p.setTextColor(38,52,64)};
 header();const ensure=h=>{if(y+h>280){p.addPage();page++;header();y=25}};
 const txt=(s,size=10,bold=false)=>{p.setFont('helvetica',bold?'bold':'normal');p.setFontSize(size);const lines=p.splitTextToSize(ascii(s),180);for(const l of lines){ensure(5);p.text(l,15,y);y+=5}y+=2};
 const title=s=>{ensure(14);y+=3;txt(s,13,true)};
 txt('Informe de investigación ajedrecística',18,true);txt('Modelo simbólico / '+(r.config?.researchMode==='direction'?'Dirección de Stockfish (primeras diferencias)':'Módulo de Stockfish (valores con signo)')+' / perspectiva blanca');
 txt('Corpus: '+(r.origin||'no especificado')+' | Motor: '+r.engine?.name+' | Nodos: '+r.engine?.nodes);
 txt('Fuente: '+(r.source||'no indicada')+' | Partida visualizada: '+r.gameId);
 if(r.origin?.includes('pilot'))txt('PILOTO EXPLORATORIO: no permite conclusiones definitivas.');
 title('1. Ecuación y configuración');txt(r.formula,11,true);txt(JSON.stringify(r.model));txt(JSON.stringify(r.config));
 title('2. Método de evaluación');txt('Partición por partidas, semilla fija. Posiciones compartidas entre conjuntos excluidas; mates separados de regresión en centipeones. La búsqueda usa muestras; métricas finales sobre conjuntos filtrados. Prueba no utilizada para seleccionar candidatos.');
 txt('Iteraciones inválidas: '+r.invalid+' | Tiempo (s): '+(r.elapsedMs/1000).toFixed(2)+' | Muestra: '+JSON.stringify(r.searchSample));
 title('3. Resultados');const fields=['mae','rmse','max','r2','pearson','spearman','sign','coverage',...(r.config?.researchMode==='direction'?['shapeError']:[])];for(const k of ['train','validation','test']){txt(k+' | Partidas: '+r.groups[k].length+(r.config?.researchMode==='direction'?' | Transiciones: ':' | Posiciones: ')+r[k]?.n,11,true);txt(fields.map(f=>f+': '+(Number.isFinite(r[k]?.[f])?r[k][f].toFixed(5):'N/A')).join(' | '))}
 if(r.gameMetrics){txt('Métricas macro (cada partida tiene el mismo peso):',11,true);for(const [k,v] of Object.entries(r.gameMetrics))txt(k+' | partidas: '+v.coveredGames+'/'+v.games+' | MAE macro: '+v.macroMAE?.toFixed(5)+' | RMSE macro: '+v.macroRMSE?.toFixed(5)+' | peor MAE: '+v.worstGameMAE?.toFixed(5));txt('Candidatos únicos: '+r.uniqueCandidates+' | repetidos: '+r.duplicates)}
 title('4. Comparación con referencias');for(const [k,v] of Object.entries(r.baselines?.test||{}))txt(k+' | MAE: '+v?.mae?.toFixed(5)+' | RMSE: '+v?.rmse?.toFixed(5));
 const series=(r.series||[]).filter(x=>Number.isFinite(x.predicted)||Number.isFinite(x.cp));if(series.length){title('5. Curva de evaluación');ensure(80);const xs=series.map(x=>x.ply),ys=series.flatMap(x=>[Number.isFinite(x.cp)?x.cp/100:null,x.predicted]).filter(Number.isFinite),xmin=Math.min(...xs),xmax=Math.max(...xs),ymin=Math.min(0,...ys),ymax=Math.max(0,...ys),X=x=>20+(x-xmin)/(xmax-xmin||1)*165,Y=v=>y+60-(v-ymin)/(ymax-ymin||1)*55;p.setDrawColor(180);p.rect(20,y+5,165,55);
 for(const [key,col] of [['cp',[38,114,190]],['predicted',[171,74,48]]]){p.setDrawColor(...col);let prev=null;for(const v of series){const z=key==='cp'?(Number.isFinite(v.cp)?v.cp/100:null):v.predicted;if(!Number.isFinite(z)){prev=null;continue}if(prev)p.line(X(prev[0]),Y(prev[1]),X(v.ply),Y(z));prev=[v.ply,z]}}y+=66;txt('Azul: Stockfish; rojo: modelo. Eje horizontal: semijugada; vertical: peones. Mates: sin valor numérico.')}
 title('6. Reproducibilidad');for(const k of ['train','validation','test'])txt(k+': '+r.groups[k].join(', '),8);txt('Advertencia: el ajuste de una evaluación estática no equivale a fuerza de juego. Repetir sobre corpus externo antes de conclusiones.');
 for(let i=1;i<=p.getNumberOfPages();i++){p.setPage(i);p.setFontSize(8);p.setTextColor(110);p.text('LMM | '+i+' / '+p.getNumberOfPages(),195,290,{align:'right'})}p.save('LMM-investigacion-ajedrez-'+(r.config?.researchMode==='direction'?'direccion':'modulo')+'.pdf')
}

export async function exportMentalPdf(r){
 const {RULE_NAMES,featureName,featureDescription,compare,modeName,researchMode}=await import('./mental-sweep.mjs');
 const d=researchMode(r.config?.researchMode)==='direction',rankLabel=d?'Error forma val.':'RMSE val.',rank=e=>d?e.validationShapeError:e.validationRMSE;
 const PDF=await ctor(),p=new PDF({unit:'mm',format:'a4'});let y=23;
 const header=()=>{p.setFillColor(22,44,64);p.rect(0,0,210,14,'F');p.setTextColor(255);p.setFontSize(9);p.text('LMM / BARRIDO UNIVERSAL DE AJEDREZ',14,9);p.setTextColor(30,45,60)};
 header();const space=h=>{if(y+h>278){p.addPage();header();y=23}};
 function txt(s,size=10,bold=false){p.setFont('helvetica',bold?'bold':'normal');p.setFontSize(size);for(const l of p.splitTextToSize(ascii(s).replaceAll('×','*'),182)){space(5);p.text(l,14,y);y+=5}y+=2}
 const fmt=v=>Number.isFinite(v)?v.toFixed(4):'N/A';
 txt(modeName(r.config?.researchMode)+' / cálculo mental',17,true);txt(r.totalGames+' partidas; '+r.totalPositions+' posiciones originales; '+r.tested+' combinaciones examinadas; '+r.valid+' válidas.');
 txt('Motor: '+r.engine?.name+' / '+r.engine?.nodes+' nodos / perspectiva blanca. Fuente: '+r.source);
 if(r.origin?.includes('pilot'))txt('PILOTO EXPLORATORIO, no evidencia definitiva.',11,true);
 txt(d?'Método: primeras diferencias entre semijugadas consecutivas de una misma partida. Ajuste de coeficientes sin constante sobre entrenamiento; ranking por RMSE de diferencias normalizado respecto a variación cero. Escala fija para todas las partidas. No se conectan mates ni huecos. Cobertura mínima 90%; si faltan propiedades, predicción ΔF=0. Zona estable: +/-0,10 peones. El error de nivel es secundario.':'Método: todas las combinaciones hasta '+r.config.maxVariables+' variables, modelos lineales con o sin constante; coeficientes redondeados. Ajuste en entrenamiento, ranking por RMSE de validación. Prueba solo para finalistas elegidos previamente. Mates excluidos; FEN compartidos entre conjuntos excluidos. Si una propiedad no está definida, la predicción de referencia es cero y se informa la cobertura; mínimo 90% en entrenamiento y validación. Coste mental heurístico (no medido).');
 for(const [k,v] of Object.entries(r.counts))txt(k+': '+v.games+' partidas, '+v.positions+(d?' transiciones; RMSE de Delta S=0: ':' posiciones; RMSE de S=0: ')+fmt(r.baseline[k].rmse));
 txt('1. Mejores modelos por familia y número de variables',13,true);
 for(const kind of ['matrix','variables'])for(let k=1;k<=r.config.maxVariables;k++){const a=r.groups.filter(g=>g.kind===kind).flatMap(g=>(g.orders.find(o=>o.k===k)?.leaders||[]).map(e=>({g,e}))).sort((a,b)=>compare(a.e,b.e));if(!a.length)continue;const {g,e}=a[0];txt((kind==='matrix'?(RULE_NAMES[g.rule]+' / '+g.orientation):'E-COM')+' | '+k+' variables: '+e.formula,11,true);txt(e.keys.map(x=>x+' = '+featureName(x)).join('; ')+' | '+rankLabel+': '+fmt(rank(e))+' | coste: '+e.mentalCost)}
 txt('2. Resultados por construcción y número de variables',13,true);
 for(const g of r.groups){space(20);txt(g.kind==='variables'?'E-COM':RULE_NAMES[g.rule]+' / '+g.orientation,12,true);for(const o of g.orders){txt(o.k+' variable(s) / '+o.entries.length+' combinaciones / '+o.entries.filter(e=>e.status==='ok').length+' válidas',10,true);for(const e of o.leaders){txt((e.mentalRecommended?'[alternativa mental] ':'')+e.formula);txt(e.keys.map(k=>k+': '+featureName(k)).join('; '),9);txt(rankLabel+': '+fmt(rank(e))+'; MAE prueba: '+fmt(e.metrics?.test?.mae)+'; RMSE prueba: '+fmt(e.metrics?.test?.rmse)+'; cobertura prueba: '+fmt(e.metrics?.test?.featureCoverage*100)+'%; coste: '+e.mentalCost,9)} }}
 txt('3. Diccionario de variables',13,true);const keys=[...new Set(r.groups.flatMap(g=>g.orders.flatMap(o=>o.entries.flatMap(e=>e.keys))))];for(const k of keys)txt(k+' — '+featureName(k)+': '+featureDescription(k),9);
 txt('4. Reproducibilidad',13,true);txt('Semilla fija de partición: 28411. Alternativa mental: menor coste dentro del 5% del mejor error de validación del grupo. El CSV adjunto a la descarga del programa contiene todas las combinaciones, incluidas las descartadas. La prueba no debe emplearse para volver a seleccionar funciones.');
 for(let i=1;i<=p.getNumberOfPages();i++){p.setPage(i);p.setFontSize(8);p.setTextColor(105);p.text('LMM | '+i+' / '+p.getNumberOfPages(),195,290,{align:'right'})}p.save('LMM-barrido-'+(d?'direccion':'modulo')+'.pdf')
}
