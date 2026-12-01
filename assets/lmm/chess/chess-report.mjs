let loading;
async function ctor(){if(globalThis.jspdf?.jsPDF)return globalThis.jspdf.jsPDF;loading??=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=new URL('../../shared/vendor/jspdf.umd.min.js',import.meta.url).href;s.onload=()=>globalThis.jspdf?.jsPDF?resolve(globalThis.jspdf.jsPDF):reject(Error('PDF no disponible'));s.onerror=()=>reject(Error('No se pudo cargar el generador PDF'));document.head.append(s)}).catch(e=>{loading=null;throw e});return loading}
const ascii=s=>String(s??'—').replaceAll('Δ','Delta ').replaceAll('·','*').replaceAll('−','-').replaceAll('Σ','sum').replaceAll('²','^2').replaceAll('∞','infinito');
export async function exportChessPdf(r){
 const PDF=await ctor(),p=new PDF({unit:'mm',format:'a4'});let y=25,page=1;
 const header=()=>{p.setFillColor(22,44,64);p.rect(0,0,210,15,'F');p.setFontSize(10);p.setTextColor(255);p.text('LMM / LABORATORIO MATEMATICO DE MIGUEL',15,10);p.setTextColor(38,52,64)};
 header();const ensure=h=>{if(y+h>280){p.addPage();page++;header();y=25}};
 const txt=(s,size=10,bold=false)=>{p.setFont('helvetica',bold?'bold':'normal');p.setFontSize(size);const lines=p.splitTextToSize(ascii(s),180);for(const l of lines){ensure(5);p.text(l,15,y);y+=5}y+=2};
 const title=s=>{ensure(14);y+=3;txt(s,13,true)};
 txt('Informe de investigación ajedrecística',18,true);txt('Modelo simbólico / evaluación Stockfish / perspectiva blanca');
 txt('Corpus: '+(r.origin||'no especificado')+' | Motor: '+r.engine?.name+' | Nodos: '+r.engine?.nodes);
 txt('Fuente: '+(r.source||'no indicada')+' | Partida visualizada: '+r.gameId);
 if(r.origin?.includes('pilot'))txt('PILOTO EXPLORATORIO: no permite conclusiones definitivas.');
 title('1. Ecuación y configuración');txt(r.formula,11,true);txt(JSON.stringify(r.model));txt(JSON.stringify(r.config));
 title('2. Método de evaluación');txt('Partición por partidas, semilla fija. Posiciones compartidas entre conjuntos excluidas; mates separados de regresión en centipeones. La búsqueda usa muestras; métricas finales sobre conjuntos filtrados. Prueba no utilizada para seleccionar candidatos.');
 txt('Iteraciones inválidas: '+r.invalid+' | Tiempo (s): '+(r.elapsedMs/1000).toFixed(2)+' | Muestra: '+JSON.stringify(r.searchSample));
 title('3. Resultados');const fields=['mae','rmse','max','r2','pearson','spearman','sign','coverage'];for(const k of ['train','validation','test']){txt(k+' | Partidas: '+r.groups[k].length+' | Posiciones: '+r[k]?.n,11,true);txt(fields.map(f=>f+': '+(Number.isFinite(r[k]?.[f])?r[k][f].toFixed(5):'N/A')).join(' | '))}
 if(r.gameMetrics){txt('Métricas macro (cada partida tiene el mismo peso):',11,true);for(const [k,v] of Object.entries(r.gameMetrics))txt(k+' | partidas: '+v.coveredGames+'/'+v.games+' | MAE macro: '+v.macroMAE?.toFixed(5)+' | RMSE macro: '+v.macroRMSE?.toFixed(5)+' | peor MAE: '+v.worstGameMAE?.toFixed(5));txt('Candidatos únicos: '+r.uniqueCandidates+' | repetidos: '+r.duplicates)}
 title('4. Comparación con referencias');for(const [k,v] of Object.entries(r.baselines?.test||{}))txt(k+' | MAE: '+v?.mae?.toFixed(5)+' | RMSE: '+v?.rmse?.toFixed(5));
 const series=(r.series||[]).filter(x=>Number.isFinite(x.predicted)||Number.isFinite(x.cp));if(series.length){title('5. Curva de evaluación');ensure(80);const xs=series.map(x=>x.ply),ys=series.flatMap(x=>[Number.isFinite(x.cp)?x.cp/100:null,x.predicted]).filter(Number.isFinite),xmin=Math.min(...xs),xmax=Math.max(...xs),ymin=Math.min(0,...ys),ymax=Math.max(0,...ys),X=x=>20+(x-xmin)/(xmax-xmin||1)*165,Y=v=>y+60-(v-ymin)/(ymax-ymin||1)*55;p.setDrawColor(180);p.rect(20,y+5,165,55);
 for(const [key,col] of [['cp',[38,114,190]],['predicted',[171,74,48]]]){p.setDrawColor(...col);let prev=null;for(const v of series){const z=key==='cp'?(Number.isFinite(v.cp)?v.cp/100:null):v.predicted;if(!Number.isFinite(z)){prev=null;continue}if(prev)p.line(X(prev[0]),Y(prev[1]),X(v.ply),Y(z));prev=[v.ply,z]}}y+=66;txt('Azul: Stockfish; rojo: modelo. Eje horizontal: semijugada; vertical: peones. Mates: sin valor numérico.')}
 title('6. Reproducibilidad');for(const k of ['train','validation','test'])txt(k+': '+r.groups[k].join(', '),8);txt('Advertencia: el ajuste de una evaluación estática no equivale a fuerza de juego. Repetir sobre corpus externo antes de conclusiones.');
 for(let i=1;i<=p.getNumberOfPages();i++){p.setPage(i);p.setFontSize(8);p.setTextColor(110);p.text('LMM | '+i+' / '+p.getNumberOfPages(),195,290,{align:'right'})}p.save('LMM-investigacion-ajedrez.pdf')
}
