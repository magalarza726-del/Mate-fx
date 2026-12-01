// Mental-first matrix catalog: all features reduce to counts or weighted sums.
import {boardArray,attacks,destinations,ring} from './ecom-v2.mjs';
const V={p:1,n:3,b:3.25,r:5,q:9,k:0},opp=c=>c==='w'?'b':'w',rank=i=>(i>>3)+1,rel=(i,c)=>c==='w'?rank(i):9-rank(i),file=i=>i&7,sq=i=>'abcdefgh'[file(i)]+rank(i);
const center=i=>file(i)>=2&&file(i)<=5&&rank(i)>=3&&rank(i)<=6;
export const MENTAL_MATRIX_CATALOG=Object.freeze([
 {id:'zMaterial',name:'Material matricial',cost:1,group:'matrix',description:'Suma de valores de las piezas propias: P=1,C=3,A=3.25,T=5,D=9,R=0; equivale a x13.'},
 {id:'zCenter',name:'Menores en el centro ampliado',cost:2,group:'matrix',description:'Cuenta caballos y alfiles propios dentro de c3–f6.'},
 {id:'zRook',name:'Torres en séptima',cost:1,group:'matrix',description:'Cuenta torres propias en la séptima fila relativa.'},
 {id:'zSpace',name:'Espacio exclusivo avanzado',cost:5,group:'matrix',description:'Cuenta casillas en mitad rival atacadas por al menos una pieza propia y ninguna rival; incluye casillas ocupadas.'},
 {id:'zOverlap',name:'Control central coordinado',cost:4,group:'matrix',description:'Cuenta casillas de c3–f6 con al menos dos atacantes propios y más atacantes propios que rivales.'},
 {id:'zKing',name:'Concentración junto al rey',cost:3,group:'matrix',description:'Cuenta vecinos del rey rival con al menos dos atacantes propios y superioridad numérica sobre defensores geométricos rivales.'},
 {id:'zSupport',name:'Piezas menores y mayores apoyadas',cost:3,group:'graph',description:'Cuenta caballos, alfiles, torres y damas propias defendidas geométricamente por al menos una pieza propia, incluido el rey.'},
 {id:'zMutual',name:'Pares con defensa mutua',cost:3,group:'graph',description:'Cuenta parejas no ordenadas de piezas propias no rey que se atacan geométricamente entre sí (cada pareja una vez).'},
 {id:'zChain',name:'Piezas de enlace',cost:4,group:'graph',description:'Cuenta piezas propias no rey defendidas por otra pieza no rey y que defienden al menos otra pieza no rey.'},
 {id:'zLinks',name:'Enlaces de apoyo',cost:4,group:'graph',description:'Cuenta relaciones dirigidas entre piezas propias no rey: origen defiende destino. Cada dirección cuenta por separado.'},
 {id:'zActivity',name:'Piezas activas',cost:4,group:'matrix',description:'Cuenta caballos, alfiles, torres y damas propias con al menos tres destinos geométricos disponibles no atacados por el rival en el tablero actual.'},
 {id:'zLoose',name:'Piezas indefensas atacadas',cost:3,group:'graph',description:'Cuenta piezas propias no rey atacadas por el rival y sin defensor geométrico propio, sin ponderar su valor.'}
]);
export const MATRIX_KEYS=MENTAL_MATRIX_CATALOG.map(x=>x.id);
const newMap=()=>Array(64).fill(0);
export function matrixMental(board,details=false){
 const b=boardArray(board),maps=b.map((p,i)=>p?attacks(b,i):[]),counts={w:newMap(),b:newMap()};
 for(let i=0;i<64;i++)if(b[i])for(const j of maps[i])counts[b[i].color][j]++;
 const sides={};
 for(const c of ['w','b']){
  const enemy=opp(c),own=b.map((p,i)=>p?.color===c?i:-1).filter(i=>i>=0),nonking=own.filter(i=>b[i].type!=='k'),minorMajor=own.filter(i=>'nbrq'.includes(b[i].type)),a=counts[c],d=counts[enemy],ek=b.findIndex(p=>p?.color===enemy&&p.type==='k');
  const layers=Object.fromEntries(MATRIX_KEYS.map(k=>[k,newMap()])),edges=[];
  for(const i of own){
   const p=b[i];layers.zMaterial[i]=V[p.type];
   layers.zCenter[i]=Number('nb'.includes(p.type)&&center(i));
   layers.zRook[i]=Number(p.type==='r'&&rel(i,c)===7);
   if(p.type!=='k'){
    layers.zLoose[i]=Number(d[i]>0&&a[i]===0);
    for(const j of maps[i])if(b[j]?.color===c&&b[j].type!=='k')edges.push([i,j]);
   }
  }
  const edgeSet=new Set(edges.map(([i,j])=>i*64+j)),incoming=new Set(edges.map(e=>e[1])),outgoing=new Set(edges.map(e=>e[0]));
  for(const [i,j] of edges){layers.zLinks[i]++;if(i<j&&edgeSet.has(j*64+i))layers.zMutual[i]++}
  for(const i of nonking)layers.zChain[i]=Number(incoming.has(i)&&outgoing.has(i));
  for(const i of minorMajor){
   layers.zSupport[i]=Number(a[i]>0);
   layers.zActivity[i]=Number(destinations(b,i,-1).filter(j=>d[j]===0).length>=3);
  }
  const kr=new Set(ring(ek));
  for(let i=0;i<64;i++){
   layers.zSpace[i]=Number(rel(i,c)>=5&&a[i]>0&&d[i]===0);
   layers.zOverlap[i]=Number(center(i)&&a[i]>=2&&a[i]>d[i]);
   layers.zKing[i]=Number(kr.has(i)&&a[i]>=2&&a[i]>d[i]);
  }
  const values=Object.fromEntries(MATRIX_KEYS.map(k=>[k,layers[k].reduce((s,x)=>s+x,0)]));
  sides[c]={values,...(details?{layers:Object.fromEntries(MATRIX_KEYS.map(k=>[k,Array.from({length:8},(_,r)=>layers[k].slice((7-r)*8,(8-r)*8))])),attack:Array.from({length:8},(_,r)=>a.slice((7-r)*8,(8-r)*8)),edges:edges.map(e=>e.map(sq))}:{})};
 }
 const delta=Object.fromEntries(MATRIX_KEYS.map(k=>[k,sides.w.values[k]-sides.b.values[k]]));
 return {delta,...(details?{white:sides.w,black:sides.b}: {})};
}
export function matrixMentalVector(board,keys=MATRIX_KEYS){const d=matrixMental(board).delta;return Object.fromEntries(keys.map(k=>[k,d[k]]))}
