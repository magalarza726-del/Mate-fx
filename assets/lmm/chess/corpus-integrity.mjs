// Stable identity and strict validation for the official corpus.
export function stableJson(v){if(Array.isArray(v))return '['+v.map(stableJson).join(',')+']';if(v!==null&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stableJson(v[k])).join(',')+'}';return JSON.stringify(v)}
export function sameEngine(a,b){return !!a&&!!b&&stableJson(a)===stableJson(b)}
export function corpusIdentity(m){return stableJson({engine:m.engine,source:m.source||null,games:m.games.map(g=>[g.id,g.plies??null]).sort((a,b)=>a[0].localeCompare(b[0]))})}
export function validateOfficialManifest(m){
 if(!Array.isArray(m?.games)||m.games.length!==1000||!m.engine?.name||!Number.isInteger(m.engine.nodes)||m.engine.nodes<=0||m.engine.perspective!=='white')throw Error('Manifiesto incompleto o motor no válido');
 const ids=new Set(),counts={gm:0,master:0};for(const g of m.games){
 if(typeof g.id!=='string'||!/^[a-zA-Z0-9_-]+$/.test(g.id)||ids.has(g.id)||!Number.isInteger(g.plies)||g.plies<1)throw Error('Identificador repetido o longitud inválida');ids.add(g.id);
 const titles=[g.whiteTitle,g.blackTitle];
 if(g.group==='gm'&&titles.every(t=>t==='GM'))counts.gm++;
 else if(g.group==='master'&&titles.every(t=>['IM','FM'].includes(t)))counts.master++;
 else throw Error('Títulos incompatibles: '+g.id);
 }
 if(counts.gm!==700||counts.master!==300)throw Error('Cuotas incorrectas: '+counts.gm+' GM / '+counts.master+' IM/FM');
 return m;
}
export function validateGameMetadata(entry,data,engine){
 if(!data||data.id!==entry.id||data.plies!==entry.plies||data.positions?.length!==entry.plies+1||!sameEngine(data.engine,engine))throw Error('Archivo no coincide con manifiesto: '+entry.id);
 for(const k of ['group','white','black','whiteTitle','blackTitle','result'])if(entry[k]!==data[k])throw Error('Metadato incompatible ('+k+'): '+entry.id);
 return data;
}
export function validateScore(p){
 if((Number.isInteger(p.cp)&&p.mate==null)||(p.cp==null&&Number.isInteger(p.mate)))return true;
 throw Error('Evaluación incompleta o inválida');
}
