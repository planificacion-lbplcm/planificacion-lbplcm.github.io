/* ══════════════════════════════════════════════════════════════
   LBPLCM · Planificaciones en PDF
   Crea un PDF formal por planilla, a partir de los datos guardados.
   Uso: const blob = await LBPDF.crear(fila, { ruta, docente })
        fila = { data, curso, anio, asignatura, nivel }
   ══════════════════════════════════════════════════════════════ */
window.LBPDF = (function(){
"use strict";
const BASE = (document.currentScript && document.currentScript.src || "pdf/").replace(/[^/]*$/, "");
const AZUL="#0357DD", NOCHE="#110833", AMBAR="#FFB001", LINEA="#B9C1D3", FONDO="#EEF2FA", CAB="#DDE6F7";

/* ── Recursos (se cargan una sola vez) ── */
let listo = null;
function b64(buf){ let s=""; const u=new Uint8Array(buf); for(let i=0;i<u.length;i+=32768) s+=String.fromCharCode.apply(null,u.subarray(i,i+32768)); return btoa(s); }
async function traer(n){ const r=await fetch(BASE+n); if(!r.ok) throw new Error("No se pudo cargar "+n); return b64(await r.arrayBuffer()); }
function preparar(){
  return listo || (listo = (async()=>{
    if(!window.pdfMake) await new Promise((ok,ko)=>{ const s=document.createElement("script"); s.src=BASE+"pdfmake.min.js"; s.onload=ok; s.onerror=()=>ko(new Error("No se pudo cargar el generador de PDF")); document.head.appendChild(s); });
    const N=["Montserrat-Bold.ttf","SourceSans3-Regular.ttf","SourceSans3-Bold.ttf"], A=await Promise.all(N.map(traer)), vfs={}; N.forEach((n,i)=>vfs[n]=A[i]);
    const t="SourceSans3-Regular.ttf", b="SourceSans3-Bold.ttf", m="Montserrat-Bold.ttf";
    return { vfs, sello:"data:image/png;base64,"+await traer("sello.png"), fonts:{ Texto:{normal:t,bold:b,italics:t,bolditalics:b}, Titulo:{normal:m,bold:m,italics:m,bolditalics:m} } };
  })().catch(e=>{ listo=null; throw e; }));
}

/* ── Datos fijos de cada planilla: se leen del archivo .html, sin ejecutarlo ── */
const fijos = {};
function literal(src, nombre){
  const m = new RegExp("const\\s+"+nombre+"\\s*=\\s*(?=[\\[{])").exec(src); if(!m) return null;
  let i=m.index+m[0].length, n=0; const ini=i;
  for(; i<src.length; i++){ const c=src[i];
    if(c==='"'||c==="'"||c==="`"){ for(i++; i<src.length && src[i]!==c; i++) if(src[i]==="\\") i++; }
    else if(c==="/"&&src[i+1]==="/"){ i=src.indexOf("\n",i); if(i<0) return null; }
    else if(c==="/"&&src[i+1]==="*"){ i=src.indexOf("*/",i)+1; }
    else if(c==="["||c==="{") n++;
    else if((c==="]"||c==="}") && --n===0){ i++; break; }
  }
  return new Function("return ("+src.slice(ini,i)+")")();
}
async function constantes(ruta){
  if(fijos[ruta]) return fijos[ruta];
  const r = await fetch(encodeURI(ruta)); if(!r.ok) throw new Error("No se pudo leer la planilla "+ruta);
  const s = await r.text(), K={}; ["CFG","GEN_STRATS","MODULOS","INSTRUMENTOS","ESTRATEGIAS_MARZANO","ESTRATEGIAS_PIMIENTA","OAG","OAG_PROG","SESIONES","SESIONES_EJE"].forEach(n=>K[n]=literal(s,n));
  return fijos[ruta]=K;
}

/* ── Utilidades ── */
const limpio = s => String(s==null?"":s).replace(/[\u0000-\u0008\u000B-\u001F]/g,"").trim();
const fch = f => /^\d{4}-\d{2}-\d{2}/.test(f||"") ? f.slice(0,10).split("-").reverse().join("-") : "";
const unicos = a => [...new Set(a.filter(Boolean))];
const oagTexto = (OAG,L) => (OAG||[]).map(o=>Array.isArray(o)?{l:o[0],t:o[1]}:o).filter(o=>L.includes(o.l)).map(o=>({r:[{text:o.l+" ",bold:true},o.t]}));
function unir(partes, sep){ const o=[]; partes.forEach((p,i)=>{ if(i) o.push(sep); o.push(...p.r); }); return o; }
function cuerpo(t){ const o=[]; limpio(t).split(/\n+/).filter(Boolean).forEach((l,i)=>{ if(i) o.push("\n"); const m=l.match(/^(Objetivo|Inicio|Desarrollo|Cierre|Actividad|Tarea|Evaluación|Materiales|Nota|Entrega|Indicadores|OA genéricos):/); if(m) o.push({text:m[0],bold:true}, l.slice(m[0].length)); else o.push(l); }); return o; }

/* ── Los tres formatos de planilla → un mismo modelo ── */
function deModulos(d, K, docente){                       // especialidades TP
  const est = {}; (K.ESTRATEGIAS_MARZANO||[]).forEach((e,j)=>est[j+"_marzano"]=e.label); (K.ESTRATEGIAS_PIMIENTA||[]).forEach((e,j)=>est[j+"_pimienta"]=e.label);
  const out=[];
  (d.modulos||[]).forEach((m,i)=>{
    const M=(K.MODULOS||[]).find(x=>x.id===m.id)||(K.MODULOS||[])[i]; if(!M) return;
    const ses=m.secuencias||[], obs=limpio(m.obs), q=obs.match(/Docente:\s*([^.\n]+)/), ae=M.ae.filter((_,j)=>(m.aes||[])[j]), ins=K.INSTRUMENTOS.filter((_,j)=>(m.insts||[])[j]), es=(m.estrategias||[]).map(x=>x.label);
    if(!(ses.length||ae.length||ins.length||es.length||m.rec||obs)) return;
    (m.estrategias||[]).forEach(x=>{ if(!est[x.key]) est[x.key]=x.label; });
    const oag = Array.isArray(m.oag)?m.oag:((K.OAG_PROG||{})[M.id]||[]);
    out.push({ nombre:M.nombre, docente:q?q[1].trim():docente, colRef:"AE",
      ficha:[["Objetivo de Aprendizaje",M.oa.split(/\n+/).filter(Boolean).join("\n")],
        ["Aprendizajes Esperados",unir(M.ae.map((a,j)=>ae.includes(a)?{r:[{text:`AE ${j+1}. `,bold:true},a]}:null).filter(Boolean),"\n")],
        ["OA Genéricos",unir(oagTexto(K.OAG,oag)," · ")],["Estrategias",es.join(" · ")],["Evaluación",ins.join(" · ")],["Recursos",limpio(m.rec)],
        ["Observaciones",q?obs.replace(q[0],"").replace(/^[\s.]+/,""):obs]],
      ses:ses.map((s,n)=>({n:n+1,fecha:s.fecha,horas:+s.horas||0,titulo:limpio(s.titulo),texto:cuerpo(s.obs),ref:(s.aes||[]).map(a=>a+1).join(", "),est:(s.ests||[]).map(k=>est[k]).filter(Boolean),ev:(s.insts||[]).map(k=>K.INSTRUMENTOS[k]).filter(Boolean)})) });
  });
  return out;
}
function general(d, o){                                   // partes comunes de 1° a 4° Medio
  const g=d.datosGenerales||{};
  return [{ nombre:o.nombre, docente:limpio(g.docente)||o.docente, colRef:"OA",
    ficha:[["Período escolar",limpio(g.semestre)],["Descripción",limpio(g.descripcion)],["OA Genéricos",unir(oagTexto(o.OAG,o.oag)," · ")],["Estrategias",unicos(o.est).join(" · ")],["Evaluación",unicos(o.ins).join(" · ")]],
    oas:o.oas, ses:o.ses }];
}
function deUnidades(d, K, docente, nombre){               // 1° y 2° Medio
  const C=K.CFG, act=j=>limpio((d.edicionesActividades||{})[j]!=null?d.edicionesActividades[j]:(C.actividades[j]||{}).texto).replace(/\s*\[Programa de Estudio[^\]]*\]\s*$/,""), inst=C.instrumentos.concat(d.instrumentosExtra||[]), mar=a=>(a||[]).filter(x=>x.sel!==false).map(x=>x.t);
  return general(d,{ nombre, docente, OAG:K.OAG, oag:d.oag||[], est:d.estrategias||[], ins:d.instrumentosGlobales||[],
    oas:C.sesionesEje.map((s,i)=>{ const e=(d.planillaEje||[])[i]||{}; if(e.inc===false||e.oaInc===false) return null; const u=(C.unidades||[]).find(x=>x.n===s.u);
      return { u:u?(C.unitLabel||"Unidad")+" "+u.n+" · "+u.nombre:"", oa:s.oa, texto:limpio(e.oaEdit||s.texto), ind:(e.ind||[]).map(j=>s.indicadores[j]).filter(Boolean).concat(mar(e.indAdd)), ins:(e.inst||[]).map(j=>typeof j==="number"?inst[j]:j).filter(Boolean).concat(mar(e.instAdd)), rec:limpio(e.rec), obs:limpio(e.obs) }; }).filter(Boolean),
    ses:(d.sesiones||[]).map((s,n)=>{ const ind=(s.ind||[]).map(k=>{ const [a,b]=String(k).split(":"); return ((C.actividades[a]||{}).ind||[])[b]; }).filter(Boolean).concat(mar(s.indAdd));
      const t=(s.acts||[]).map(act).concat(mar(s.actAdd)); if(ind.length) t.push("Indicadores: "+ind.join(" ")); if(limpio(s.obs)) t.push(limpio(s.obs));
      return { n:n+1, fecha:s.fecha, horas:+s.horas||0, titulo:limpio(s.titulo), texto:cuerpo(t.join("\n")), ref:unicos((s.acts||[]).map(a=>(C.actividades[a]||{}).oa)).join(", "), est:s.estr||[], ev:s.inst||[] }; }) });
}
function deEjes(d, K, docente, nombre){                   // 3° y 4° Medio, formación general
  const P={}; K.SESIONES.forEach(o=>P[o.oa_codigo+"|"+o.sesion]=o); const ed=d.oaEdits||{};
  return general(d,{ nombre, docente, OAG:K.OAG, oag:d.oagSeleccionados||[], est:d.estrategiasGlobales||[], ins:d.instrumentosGlobales||[],
    oas:K.SESIONES_EJE.map((s,i)=>{ const e=(d.planillaEje||[])[i]||{}; if(e.incl===false||e.oaOn===false) return null; const v=(x,L)=>typeof x==="number"?L[x]:x;
      return { u:[s.unidad_num,s.unidad_nombre].filter(Boolean).join(" · "), oa:s.oa_codigo, texto:limpio(e.oa||s.oa_texto), ind:(e.ind||[]).map(x=>v(x,s.indicadores)).filter(Boolean), ins:(e.inst||[]).map(x=>v(x,K.INSTRUMENTOS)).filter(Boolean), rec:limpio(e.rec), obs:limpio(e.obs) }; }).filter(Boolean),
    ses:(d.sesiones||[]).map((s,n)=>{ const sel=(s.oaSel||[]).map(String), t=[], ref=[];
      sel.forEach(k=>{ if(k.startsWith("c|")) t.push((s.oaCust||[])[+k.slice(2)]); else if(P[k]){ t.push(ed[k]||P[k].oa_texto); const m=String(P[k].oa_texto).match(/OA\s*\d+/g); ref.push(...(/^OA/.test(P[k].oa_codigo)?[P[k].oa_codigo]:m||[P[k].oa_codigo])); } });
      const ind=(s.indSel||[]).map(String).map(k=>{ const p=k.lastIndexOf("_"), a=k.slice(0,p), j=+k.slice(p+1); return a==="c"?(s.indCust||[])[j]:(P[a]?P[a].indicadores[j]:null); }).filter(Boolean);
      if(ind.length) t.push("Indicadores: "+ind.join(" ")); if(limpio(s.obs)) t.push(limpio(s.obs));
      return { n:n+1, fecha:s.fecha, horas:+s.horas||0, titulo:limpio(s.titulo), texto:cuerpo(t.filter(Boolean).join("\n")), ref:unicos(ref).join(", "), est:s.stratSel||[], ev:s.instrSel||[] }; }) });
}
function modelo(fila, K, docente){
  const d=fila.data||{}, nom=fila.asignatura||"Planificación";
  if(Array.isArray(d.modulos)&&K.MODULOS) return deModulos(d,K,docente);
  if(K.CFG) return deUnidades(d,K,docente,nom);
  if(K.SESIONES) return deEjes(d,K,docente,nom);
  return [];
}

/* ── Documento ── */
const raya = { hLineWidth:()=>.6, vLineWidth:()=>.6, hLineColor:()=>LINEA, vLineColor:()=>LINEA, paddingLeft:()=>6, paddingRight:()=>6, paddingTop:()=>3.5, paddingBottom:()=>4 };
const th = (t,c) => ({ text:t, font:"Titulo", fontSize:8, fillColor:CAB, color:NOCHE, alignment:c?"center":"left" });
const sub = t => ({ text:t, font:"Titulo", fontSize:10.5, color:AZUL, margin:[0,10,0,4], headlineLevel:1 });
const tiene = v => Array.isArray(v)?v.length>0:!!v;
const resumen = m => { const f=m.ses.map(s=>s.fecha).filter(Boolean).sort(); return { n:m.ses.length, h:m.ses.reduce((a,s)=>a+s.horas,0), p:f.length?fch(f[0])+" al "+fch(f[f.length-1]):"Sin fechas asignadas" }; };
function seccion(m, corte){
  const r=resumen(m), filas=[["Docente",m.docente],["Planificación",r.n?`${r.n} ${r.n===1?"sesión":"sesiones"} · ${r.h} horas pedagógicas · ${r.p}`:"Sin sesiones registradas"]].concat(m.ficha).filter(f=>tiene(f[1]));
  const out=[{ pageBreak:corte?"before":undefined, margin:[0,0,0,6], table:{widths:[4,"*"],body:[[{text:"",fillColor:AMBAR},{text:m.nombre,font:"Titulo",fontSize:13.5,color:"#FFFFFF",fillColor:NOCHE}]]}, layout:{hLineWidth:()=>0,vLineWidth:()=>0,paddingLeft:i=>i?8:0,paddingRight:()=>2,paddingTop:()=>5,paddingBottom:()=>6} },
    { table:{widths:[92,"*"],dontBreakRows:true,body:filas.map(f=>[{text:f[0],font:"Titulo",fontSize:8.5,fillColor:FONDO},{text:f[1]}])}, layout:raya }];
  const oas=m.oas||[];
  if(oas.length){
    const extra=oas.some(o=>o.ind.length||o.ins.length||o.rec||o.obs), B=[]; let u=null;
    B.push(extra?[th("OA",1),th("Objetivo de Aprendizaje"),th("Indicadores de evaluación"),th("Evaluación"),th("Recursos y observaciones")]:[th("OA",1),th("Objetivo de Aprendizaje")]);
    oas.forEach(o=>{ if(o.u&&o.u!==u){ u=o.u; const c=[{text:u,font:"Titulo",fontSize:8.5,fillColor:"#FFF3D6",colSpan:extra?5:2}]; while(c.length<(extra?5:2)) c.push({}); B.push(c); }
      const f=[{text:o.oa,alignment:"center",bold:true},{text:o.texto}]; if(extra) f.push({text:o.ind.join("\n")},{text:o.ins.join("; ")},{text:[o.rec,o.obs].filter(Boolean).join("\n")}); B.push(f); });
    out.push(sub("Objetivos de Aprendizaje"),{ table:{headerRows:1,dontBreakRows:true,keepWithHeaderRows:2,widths:extra?[44,"*","*",110,150]:[44,"*"],body:B}, layout:raya, fontSize:9.5 });
  }
  if(m.ses.length){
    const B=[[th("N°",1),th("Fecha",1),th("Horas",1),th("Sesión y actividades"),th(m.colRef,1),th("Estrategias"),th("Evaluación")]]; let sem=0;
    m.ses.forEach(s=>{ const q=s.fecha?(s.fecha.slice(5,10)<"07-15"?1:2):sem; if(q&&q!==sem){ sem=q; B.push([{text:q===1?"Primer semestre":"Segundo semestre",font:"Titulo",fontSize:8.5,fillColor:"#FFF3D6",colSpan:7},{},{},{},{},{},{}]); }
      B.push([{text:String(s.n),alignment:"center"},{text:fch(s.fecha)||"—",alignment:"center"},{text:String(s.horas||"—"),alignment:"center"},{text:[{text:s.titulo||"Sesión "+s.n,bold:true},...(s.texto.length?["\n"]:[]),...s.texto]},{text:s.ref||"—",alignment:"center"},{text:s.est.join("; ")},{text:s.ev.join("; ")}]); });
    out.push(sub("Secuencia de sesiones"),{ table:{headerRows:1,dontBreakRows:true,keepWithHeaderRows:2,widths:[22,56,32,"*",m.colRef==="OA"?42:30,140,104],body:B}, layout:raya, fontSize:9.5, lineHeight:1.02 });
  }
  return out;
}
function documento(fila, M, R, docente){
  const hoy=new Date().toLocaleDateString("es-CL",{day:"numeric",month:"long",year:"numeric"}), tp=Array.isArray((fila.data||{}).modulos);
  const c=[{ columns:[{image:R.sello,width:56},{width:"*",margin:[8,4,0,0],stack:[{text:"LICEO BICENTENARIO POLITÉCNICO LUIS CRUZ MARTÍNEZ",font:"Titulo",fontSize:9,color:AZUL},{text:`Planificación ${fila.anio} · ${fila.curso}`,font:"Titulo",fontSize:18},{text:`${tp?"Especialidad ":""}${fila.asignatura||""} · Puerto Natales`,fontSize:10.5}]},{width:130,margin:[0,12,0,0],alignment:"right",text:[{text:"Fecha de emisión\n",bold:true},hoy]}] },
    { canvas:[{type:"line",x1:0,y1:0,x2:940,y2:0,lineWidth:3,lineColor:AMBAR}], margin:[0,8,0,10] }];
  if(M.length>1){
    const T=M.map(resumen);
    c.push({...sub("Resumen de la planificación"),margin:[0,0,0,4]},{ table:{widths:["*",190,60,60,170],dontBreakRows:true,body:[[th("Módulo"),th("Docente"),th("Sesiones",1),th("Horas",1),th("Período")]].concat(M.map((m,i)=>[m.nombre,m.docente||"—",{text:String(T[i].n),alignment:"center"},{text:String(T[i].h),alignment:"center"},T[i].n?T[i].p:"—"]),[[{text:"Total",bold:true,fillColor:FONDO,colSpan:2},{},{text:String(T.reduce((a,x)=>a+x.n,0)),bold:true,fillColor:FONDO,alignment:"center"},{text:String(T.reduce((a,x)=>a+x.h,0)),bold:true,fillColor:FONDO,alignment:"center"},{text:"",fillColor:FONDO}]])}, layout:raya });
  }
  if(!M.length) c.push({ text:"Esta planilla todavía no tiene contenido registrado.", margin:[0,10,0,0] });
  M.forEach(m=>c.push(...seccion(m,M.length>1)));
  return { pageSize:{width:1008,height:612}, pageMargins:[34,32,34,38], info:{title:`Planificación ${fila.anio} · ${fila.asignatura||""} · ${fila.curso}`,author:docente||"LBPLCM"}, defaultStyle:{font:"Texto",fontSize:10,color:NOCHE,lineHeight:1.05}, content:c,
    pageBreakBefore:(n,sig)=>n.headlineLevel===1&&n.startPosition&&n.startPosition.top>500,
    footer:(p,t)=>({ margin:[34,10,34,0], fontSize:8, color:"#555555", columns:[{text:"Liceo Bicentenario Politécnico Luis Cruz Martínez · Puerto Natales"},{text:`Página ${p} de ${t}`,alignment:"right",bold:true}] }) };
}
async function crear(fila, o){
  o=o||{}; const [R,K]=await Promise.all([preparar(),constantes(o.ruta)]);
  const doc=documento(fila,modelo(fila,K,o.docente||""),R,o.docente);
  return new Promise((ok,ko)=>{ try{ window.pdfMake.createPdf(doc,null,R.fonts,R.vfs).getBlob(ok); }catch(e){ ko(e); } });
}
return { crear };
})();
