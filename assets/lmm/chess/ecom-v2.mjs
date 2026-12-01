// Versioned catalog. x1-x24 retain the exact old definitions; y* are experimental.
// All evaluations are white-centric differences except global phase t.
// Geometry excludes castling; geometric SEE is deliberately an approximation.
import {evaluateParameters,MULTIVARIATE_PARAMETERS} from './omega/core/multivariateChess.js';
const V={p:1,n:3,b:3.25,r:5,q:9,k:0},C={...V,k:100},PH={p:0,n:1,b:1,r:2,q:4,k:0};
const D=[[1,0],[-1,0],[0,1],[0,-1]],B=[[1,1],[1,-1],[-1,1],[-1,-1]],K=[...D,...B],N=[[1,2],[1,-2],[-1,2],[-1,-2],[2,1],[2,-1],[-2,1],[-2,-1]];
const types=['p','n','b','r','q','k'],opp=c=>c==='w'?'b':'w',dir=c=>c==='w'?1:-1,valid=(f,r)=>f>=0&&f<8&&r>=0&&r<8,ix=(f,r)=>valid(f,r)?r*8+f:-1,rel=(i,c)=>c==='w'?(i>>3)+1:8-(i>>3),dist=(a,b)=>Math.max(Math.abs((a&7)-(b&7)),Math.abs((a>>3)-(b>>3)));
const defs=[
 ['y1','Movilidad arriesgada','Destinos geométricos disponibles atacados por el rival en la posición estática',3],
 ['y2','Territorio ponderado','Casillas atacadas en mitad rival no centrales, peso 2 en últimas dos filas, 1 en las demás',3],
 ['y3','Intensidad central','Suma de atacantes geométricos propios sobre d4/e4/d5/e5',3],
 ['y4','Alcance ofensivo al rey','Suma de valor de pieza no rey por ataques al anillo enemigo dividido por 1+distancia Chebyshev',5],
 ['y5','Coordinación defensiva','Defensores geométricos propios de casillas del anillo del rey, contados por pieza',4],
 ['y6','Ganancia por intercambio','Máxima ganancia SEE geométrica de una captura enemiga, con rayos recalculados y control de rey propio; no en passant',6],
 ['y7','Jaque con apoyo','Jaque geométrico ponderado por número de piezas que atacan al rey',2],
 ['y8','Presión neta al rey','Suma de max(0, atacantes propios menos defensores enemigos) en anillo rival',4],
 ['y9','Vulnerabilidad por intercambio','Máxima ganancia SEE geométrica del rival sobre una pieza propia',6],
 ['y10','Clavadas ponderadas','Valor material de las piezas enemigas absolutamente clavadas',3],
 ['y11','Ataque múltiple de valor','Suma del segundo objetivo más valioso de cada pieza que amenaza al menos dos objetivos de mayor valor; rey como 9 solo aquí',4],
 ['y12','Escudo ampliado','Peones propios de las tres columnas próximas al rey: 2 puntos una fila delante, 1 dos filas delante',2],
 ['y14','Déficit de desarrollo','Caballos y alfiles propios en casillas iniciales de su tipo, sin identificar piezas promovidas',1],
 ['y16','Progreso seguro del peón pasado','Avance relativo del pasado más bonificación si el próximo destino está libre y no atacado',3],
 ['y17','Torres en columnas semiabiertas','Torres propias en columna sin peón propio y con al menos un peón rival',2],
 ['y18','Puesto avanzado ampliado','Caballo o alfil protegido por peón en filas relativas 4–7 sin peón rival capaz de atacarlo desde columna adyacente',3],
 ['y21','Déficit de defensa acotado','Suma del valor propio por min(2,max(0,atacantes-defensores)), excluye rey',4],
 ['y22','Ventaja barata no defendida','Suma de max(0, valor objetivo - valor atacante más barato) para objetivos no rey sin defensa geométrica',4],
 ['y23','Movilidad ponderada','Movilidad segura geométrica por tipo, pesos por defecto P=1,C=2,A=2,T=1.5,D=.5,R=.5',5],
 ['y24','Escape legal local del rey','Vecinos disponibles del rey que siguen no atacados tras simular el desplazamiento, sin enroque',3],
 ['y25','Peones conectados','Peones propios con peón aliado en columna adyacente y diferencia de fila no superior a uno',2],
 ['y26','Peones retrasados aproximados','Peón sin apoyo potencial de vecino retrasado o en misma fila, cuyo avance está libre y atacado por peón rival',3],
 ['y27','Actividad del rey','7 menos distancia al centro (mínima Chebyshev a d4/e4/d5/e5), más escape legal local',3],
 ['y28','Piezas restringidas','Piezas propias no peón/no rey con movilidad segura <=1',3],
 ['y29','Presión cuadrática','Suma de max(0, atacantes propios menos defensores enemigos)^2 en anillo rival',5],
 ...types.map((p,i)=>['s'+p,'Movilidad segura '+p,'Destinos seguros geométricos por pieza de tipo '+p+'; misma convención x23',3]),
 ['legal','Movilidad legal','Movimientos legales del bando tras ajustar turno hipotético, excluye enroque; se devuelve 0 si el rey opuesto está en jaque y el turno hipotético sería ilegal',8],
 ['safeLegal','Movilidad segura legal','Movimientos legales sin enroque que dejan el destino no atacado tras mover; se devuelve 0 si el turno hipotético sería ilegal',10]
];
export const V2_CATALOG=Object.freeze([...MULTIVARIATE_PARAMETERS.map(p=>({...p,version:1})),...defs.map(([id,name,description,cost])=>({id,name,description,cost,version:2}))]);
function attacks(b,i){
 const p=b[i];if(!p)return [];
 const f=i&7,r=i>>3,ds=p.type==='p'?[[1,dir(p.color)],[-1,dir(p.color)]]:p.type==='n'?N:p.type==='k'?K:p.type==='b'?B:p.type==='r'?D:K,sl='brq'.includes(p.type),out=[];
 for(const [df,dr] of ds)for(let n=1;n<=(sl?7:1);n++){const j=ix(f+df*n,r+dr*n);if(j<0)break;out.push(j);if(b[j])break}
 return out;
}
const ring=i=>K.map(([f,r])=>ix((i&7)+f,(i>>3)+r)).filter(j=>j>=0);
function attacked(b,j,c){return b.some((p,i)=>p?.color===c&&attacks(b,i).includes(j))}
function moved(b,i,j){const a=b.slice();const p=b[i];a[j]=p.type==='p'&&(j>>3===(p.color==='w'?7:0))?{...p,type:'q'}:p;a[i]=null;return a}
function safeMove(b,i,j){const p=b[i],a=moved(b,i,j),k=a.findIndex(q=>q?.color===p.color&&q.type==='k');return k>=0&&!attacked(a,k,opp(p.color))}
function destinations(b,i,ep,asafe){
 const p=b[i],a=attacks(b,i).filter(j=>b[j]?.color!==p.color);
 let ds;
 if(p.type!=='p')ds=a;
 else{
  const f=i&7,r=i>>3,d=dir(p.color),one=ix(f,r+d),two=ix(f,r+2*d);
  ds=a.filter(j=>b[j]?.color===opp(p.color)||j===ep);
  if(one>=0&&!b[one]){ds.push(one);if(rel(i,p.color)===2&&two>=0&&!b[two])ds.push(two)}
 }
 return asafe?ds.filter(j=>!asafe.has(j)):ds;
}
// Least valuable legal attacker SEE; stop option at every recapture.
// Board ray maps are recalculated; own king safety is checked. Does not model
// non-capture evasions, special en-passant captures or underpromotions.
export function exchange(b,target,color,limit=16){
 const victim=b[target];if(!victim||victim.color===color||victim.type==='k'||limit<=0)return 0;
 const cand=[];
 for(let i=0;i<64;i++)if(b[i]?.color===color&&attacks(b,i).includes(target)&&safeMove(b,i,target))cand.push(i);
 if(!cand.length)return 0;
 cand.sort((i,j)=>C[b[i].type]-C[b[j].type]||i-j);
 const i=cand[0],a=moved(b,i,target),promotion=V[a[target].type]-V[b[i].type];
 return Math.max(0,V[victim.type]+promotion-exchange(a,target,opp(color),limit-1));
}
const center=[27,28,35,36];
const boardArray=board=>{const b=Array(64).fill(null);for(const row of board.board())for(const p of row)if(p)b[ix('abcdefgh'.indexOf(p.square[0]),Number(p.square[1])-1)]={type:p.type,color:p.color};return b};
function localEscape(b,k,c){return ring(k).filter(j=>b[j]?.color!==c&&b[j]?.type!=='k'&&safeMove(b,k,j)).length}
function geometry(board,requested){
 const b=boardArray(board),maps=b.map((p,i)=>p?attacks(b,i):[]),count={w:Array(64).fill(0),b:Array(64).fill(0)};
 for(let i=0;i<64;i++)if(b[i])for(const j of maps[i])count[b[i].color][j]++;
 const phase=Math.min(1,b.reduce((s,p)=>s+(p?PH[p.type]:0),0)/24),ep=board.fen().split(' ')[3],epi=ep==='-'?-1:ix('abcdefgh'.indexOf(ep[0]),Number(ep[1])-1);
 const see=requested.has('y6')||requested.has('y9');
 const out={};
 for(const c of ['w','b']){
  const enemy=opp(c),own=b.map((p,i)=>p?.color===c?i:-1).filter(i=>i>=0),other=b.map((p,i)=>p?.color===enemy?i:-1).filter(i=>i>=0),king=own.find(i=>b[i].type==='k'),ek=other.find(i=>b[i].type==='k'),er=ring(ek),kr=ring(king),ac=count[c],dc=count[enemy],unsafe=new Set(dc.map((v,i)=>v?i:-1).filter(i=>i>=0));
  const pawns=own.filter(i=>b[i].type==='p'),epawns=other.filter(i=>b[i].type==='p'),sums=Object.fromEntries(types.map(p=>['s'+p,0])),safe=new Map(),all=new Map();
  const cep=board.turn()===c?epi:-1;
  for(const i of own){const a=destinations(b,i,cep);all.set(i,a.length);const n=a.filter(j=>!unsafe.has(j)).length;safe.set(i,n);sums['s'+b[i].type]+=n}
  const S=Object.values(sums).reduce((s,n)=>s+n,0),passed=i=>!epawns.some(j=>Math.abs((i&7)-(j&7))<=1&&((j>>3)-(i>>3))*dir(c)>0),protectedByPawn=i=>pawns.some(j=>maps[j].includes(i));
  const pinVals=[];for(const [df,dr] of K){let victim=-1;for(let n=1;n<8;n++){const j=ix((ek&7)+df*n,(ek>>3)+dr*n);if(j<0)break;if(!b[j])continue;if(victim<0){if(b[j].color===enemy&&b[j].type!=='k'){victim=j;continue}break}if(b[j].color===c&&(b[j].type==='q'||b[j].type===(df&&dr?'b':'r')))pinVals.push(V[b[victim].type]);break}}
  const v={
   y1:[...all.values()].reduce((a,n)=>a+n,0)-S,
   y2:ac.reduce((s,n,i)=>s+(n&&!center.includes(i)&&rel(i,c)>=5?(rel(i,c)>=7?2:1):0),0),
   y3:center.reduce((s,j)=>s+ac[j],0),
   y4:own.reduce((s,i)=>s+V[b[i].type]*maps[i].filter(j=>er.includes(j)).length/(1+dist(i,ek)),0),
   y5:kr.reduce((s,j)=>s+ac[j],0),
   y6:see?Math.max(0,...other.map(i=>exchange(b,i,c))):0,
   y7:ac[ek],
   y8:er.reduce((s,j)=>s+Math.max(0,ac[j]-dc[j]),0),
   y9:see?Math.max(0,...own.map(i=>exchange(b,i,enemy))):0,
   y10:pinVals.reduce((s,n)=>s+n,0),
   y11:own.reduce((s,i)=>{const a=maps[i].filter(j=>b[j]?.color===enemy&&(b[j].type==='k'||V[b[j].type]>V[b[i].type])).map(j=>b[j].type==='k'?9:V[b[j].type]).sort((a,b)=>b-a);return s+(a[1]||0)},0),
   y12:pawns.reduce((s,i)=>{const r=((i>>3)-(king>>3))*dir(c);return s+(Math.abs((i&7)-(king&7))<=1?(r===1?2:r===2?1:0):0)},0),
   y14:own.filter(i=>rel(i,c)===1&&((b[i].type==='n'&&[1,6].includes(i&7))||(b[i].type==='b'&&[2,5].includes(i&7)))).length,
   y16:pawns.filter(passed).reduce((s,i)=>{const j=i+8*dir(c);return s+rel(i,c)-1+Number(j>=0&&j<64&&!b[j]&&!dc[j])},0),
   y17:own.filter(i=>b[i].type==='r'&&!pawns.some(j=>(j&7)===(i&7))&&epawns.some(j=>(j&7)===(i&7))).length,
   y18:own.filter(i=>['n','b'].includes(b[i].type)&&rel(i,c)>=4&&rel(i,c)<=7&&protectedByPawn(i)&&!epawns.some(j=>Math.abs((i&7)-(j&7))===1&&((i>>3)-(j>>3))*dir(enemy)>=1)).length,
   y21:own.reduce((s,i)=>s+V[b[i].type]*Math.min(2,Math.max(0,dc[i]-ac[i])),0),
   y22:other.reduce((s,i)=>{if(b[i].type==='k'||dc[i]||!ac[i])return s;return s+Math.max(0,V[b[i].type]-Math.min(...own.filter(j=>maps[j].includes(i)).map(j=>C[b[j].type])))},0),
   y23:sums.sp+2*sums.sn+2*sums.sb+1.5*sums.sr+.5*sums.sq+.5*sums.sk,
   y24:requested.has('y24')||requested.has('y27')?localEscape(b,king,c):0,
   y25:pawns.filter(i=>pawns.some(j=>Math.abs((i&7)-(j&7))===1&&Math.abs((i>>3)-(j>>3))<=1)).length,
   y26:pawns.filter(i=>{const j=i+8*dir(c);return j>=0&&j<64&&!b[j]&&epawns.some(p=>maps[p].includes(j))&&!pawns.some(p=>Math.abs((p&7)-(i&7))===1&&((p>>3)-(i>>3))*dir(c)<=0)}).length,
   y27:7-Math.min(...center.map(j=>dist(king,j)))+(requested.has('y27')?localEscape(b,king,c):0),
   y28:own.filter(i=>!['p','k'].includes(b[i].type)&&safe.get(i)<=1).length,
   y29:er.reduce((s,j)=>s+Math.max(0,ac[j]-dc[j])**2,0),
   ...sums
  };
  // Optional true move generation on hypothetical turn. No score if board would be illegal.
  if(requested.has('legal')||requested.has('safeLegal')){
   const f=board.fen().split(' '),actual=f[1];let n=0,ns=0;
   if(!ac[ek]){
    f[1]=c;if(actual!==c)f[3]='-';
    const copy=new board.constructor(f.join(' ')),moves=copy._moves().filter(m=>!(m.flags&96));
    n=moves.length;
    if(requested.has('safeLegal'))for(const m of moves){copy._makeMove(m);try{const a=boardArray(copy),j=ix(m.to&7,7-(m.to>>4));if(!attacked(a,j,enemy))ns++}finally{copy._undoMove()}}
   }
   v.legal=n;v.safeLegal=ns;
  }
  out[c]=v;
 }
 return {phase,...out};
}
export function vectorV2(board,keys){
 const wanted=new Set(keys),out={};let w,b;
 if(keys.some(k=>/^x/.test(k))){w=evaluateParameters(board,'w');b=evaluateParameters(board,'b')}
 if(keys.some(k=>!/^x/.test(k))){const g=geometry(board,wanted);for(const k of keys)if(!/^x/.test(k))out[k]=g.w[k]-g.b[k]}
 for(const k of keys)if(/^x/.test(k))out[k]=k==='x20'?w[k]:k==='x13'?w[k]:w[k]-b[k];
 return out;
}
export function scoreV2(board,model){
 const keys=[...new Set([...model.terms.flatMap(t=>[t.key,...(t.other?[t.other]:[])]),...(model.terms.some(t=>t.form==='phase'||t.form==='interaction')?['x20']:[])])];
 const f=vectorV2(board,keys);return scoreVector(f,model);
}
export function scoreVector(f,model){
 let s=0;
 for(const t of model.terms){const x=f[t.key];let z=x;
  if(t.form==='quadratic')z=x*Math.abs(x)/(t.scale||1);
  else if(t.form==='rational')z=x/(1+Math.abs(x)/(t.scale||1));
  else if(t.form==='interaction')z=x*Math.abs(f[t.other])/(t.scale||1);
  else if(t.form==='phase')z=x*(f.x20+(1-f.x20)*(t.end??1));
  s+=t.a*z;
 }
 return s;
}
export function mentalCost(model){return model.terms.reduce((s,t)=>s+(V2_CATALOG.find(x=>x.id===t.key)?.cost||3)+(t.form==='linear'?0:3)+(Math.abs(t.a)%1===0?1:[.125,.25,.5,.75,1/3,1/6].some(x=>Math.abs(Math.abs(t.a)-x)<1e-8)?2:4),0)}

// Shared geometric primitives for the versioned mental matrix catalog.
export {boardArray,attacks,destinations,ring};
