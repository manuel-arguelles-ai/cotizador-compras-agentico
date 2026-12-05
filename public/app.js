// Interfaz de Compras Inteligentes. Sin scripts en línea (CSP): los eventos se delegan con data-act / data-chg.
// Todo texto que viene del servidor o del agente pasa por esc() antes de llegar al DOM.
"use strict";
const TOKEN = document.querySelector('meta[name="token"]').content;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const soles = (c) => "S/ " + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hora = (ts) => new Date(ts).toLocaleTimeString("es-PE", { hour12: false });
const fecha = (ts) => new Date(ts).toLocaleDateString("es-PE", { day: "2-digit", month: "short" });
const pill = (t, c) => `<span class="pill ${c}">${esc(t)}</span>`;
const sc = (h) => `<div class="sc">${h}</div>`;
const $ = (id) => document.getElementById(id);
const ACTOR = { codigo: "automático", agente: "asistente IA", persona: "persona" };
const MOTIVO_MIN = 5;
const svg = (d) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONO_OJO = svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>');
const ICONO_BAJAR = svg('<path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/>');
const USUARIOS_INICIALES = [{ id: "ana", nombre: "Ana Soto", rol: "analista" }, { id: "carlos", nombre: "Carlos Ruiz", rol: "jefe" }, { id: "manuel", nombre: "Manuel Argüelles", rol: "admin" }];
/** Etapa del proceso a la que pertenece cada evento del historial (en el orden en que ocurre el proceso). */
const ETAPAS = [["solicitud", "Solicitud"], ["carga", "Carga de cotizaciones"], ["lectura", "Lectura"], ["equivalencias", "Equivalencias"], ["comparativo", "Comparativo y órdenes"], ["revision", "Revisión del Jefe"], ["aprobacion", "Aprobación"]];
const ETAPA_DE = { solicitud: "solicitud", carga: "carga", lectura: "lectura", contraste: "lectura", equivalencias: "equivalencias", recalculo: "comparativo", envio: "revision", devolucion: "revision", aprobacion: "aprobacion", correo: "aprobacion" };
const nombreEtapa = (paso) => (ETAPAS.find(([k]) => k === ETAPA_DE[paso]) || [0, paso])[1];
/** Quién hizo el evento: una persona concreta, el asistente IA o el sistema. */
const quienDe = (e) => (e.actor === "persona" ? "u:" + (e.usuario || "?") : e.actor);
const nombreQuien = (k) => k === "agente" ? "Asistente IA" : k === "codigo" ? "Sistema (automático)" : ((E.usuarios.find((u) => "u:" + u.id === k) || {}).nombre || k.slice(2));
/** Nombre completo del proveedor a partir de su código interno (A, B, C): a la persona nunca se le muestra la letra suelta. */
/** Lo que se pidió, completo: producto y especificación (gramaje, presentación…). Sin esto la decisión no se entiende. */
const pedidoDe = (cod) => E && E.items.find((i) => i.codigo === cod);
const pedidoTxt = (cod) => { const i = pedidoDe(cod); return i ? `${i.producto}${i.especificacion ? " — " + i.especificacion : ""}` : ""; };
const EQ = { si: pill("Sí", "ok"), no: pill("No", "no"), duda: pill("Por decidir", "amb") };
const np = (id) => (E && E.proveedores.find((p) => p.id === id)?.razon_social) || id;

let E = null; // estado de la solicitud abierta, tal como lo entrega el servidor
const filaVacia = () => ({ producto: "", especificacion: "", cantidad: "", unidad: "" });
const S = { vista: "lista", sid: null, lista: [], tab: "cot", user: "ana", f: "todo", origen: null, chk: {}, motivo: {}, cargando: "", error: "", provSel: "A", imprimir: "", cambiar: {}, motivoDev: "", t0: 0, hq: "", he: "", correo: null, doc: null, consumo: null, catalogo: null, catFiltro: "", empresa: null, empresaMsg: "", copiado: "", form: { titulo: "", items: [filaVacia()] } };

async function api(ruta, cuerpo) {
  const opciones = { headers: { "X-Token": TOKEN } };
  if (cuerpo !== undefined) {
    opciones.method = "POST";
    opciones.headers["Content-Type"] = "application/json";
    opciones.body = JSON.stringify(S.sid && !("solicitud" in cuerpo) ? { ...cuerpo, solicitud: S.sid } : cuerpo);
  }
  const r = await fetch(ruta, opciones);
  const datos = (r.headers.get("content-type") || "").includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error(datos.error || `Error ${r.status}`);
  return datos;
}
const q = () => "solicitud=" + encodeURIComponent(S.sid);
async function cargarLista() { S.lista = await api("/api/solicitudes"); }
async function cargarEstado() { E = await api("/api/estado?" + q()); }

/** Ejecuta una acción mostrando «cargando», captura el error para mostrarlo y refresca la solicitud abierta. */
async function hacer(etiqueta, fn) {
  S.error = ""; S.cargando = etiqueta; S.t0 = Date.now(); render();
  const reloj = etiqueta === "analizar" ? setInterval(render, 1000) : null; // muestra los segundos mientras el asistente lee
  try { await fn(); } catch (e) { S.error = e.message; }
  if (reloj) clearInterval(reloj);
  S.cargando = "";
  try { if (S.sid) await cargarEstado(); await cargarLista(); } catch (e) { S.error = S.error || e.message; }
  render();
}

// ---------- qué hacer ahora ----------
function siguiente() {
  const ords = E.estado.ordenes, n = E.estado.dudas.length, docs = E.documentos;
  const esAnalista = S.user === "ana";
  if (docs.length === 0) return { k: "cot", btn: "Subir cotizaciones", texto: E.solicitud.esDemo ? "Sube las cotizaciones de tus proveedores, o carga los 3 archivos de ejemplo." : "Sube las cotizaciones que te enviaron tus proveedores (CSV, texto, PDF o imagen)." };
  if (docs.some((d) => d.lineas === 0)) return { k: "cot", btn: "Ir a Cotizaciones", texto: "Pulsa «Leer y proponer equivalencias»: el sistema lee las cotizaciones y propone qué producto de cada proveedor es el que pediste." };
  if (n > 0) return { k: "eq", btn: "Decidir ahora", texto: `Hay ${n} producto(s) dudoso(s): el sistema no está seguro de que sean lo que pediste. Responde cada pregunta con tu motivo.` };
  if (E.estado.sinCobertura.length) return { k: "eq", btn: "Revisar equivalencias", texto: `Para ${E.estado.sinCobertura.length} producto(s) no hay ninguna oferta equivalente. Revisa las equivalencias o pide más cotizaciones.` };
  if (ords.length && ords.every((o) => o.aprobada)) return { k: "ord", btn: "Ver las órdenes", texto: "Listo: las órdenes están aprobadas. Puedes guardar el documento de cada una." };
  if (E.devolucion) return esAnalista
    ? { k: "eq", btn: "Revisar", texto: `El Jefe devolvió la solicitud: «${E.devolucion.motivo}». Corrige lo que haga falta y vuelve a enviarla.` }
    : { k: "ord", btn: "Ir a las órdenes", texto: "Devolviste la solicitud al analista. Cuando la reenvíe, aparecerá aquí." };
  if (ords.length) {
    if (esAnalista) return E.envio
      ? { k: "ord", btn: "Ver las órdenes", texto: `Enviaste la solicitud al Jefe de compras el ${hora(E.envio.ts)}. Falta su aprobación (para ver su vista, cambia el usuario a «Carlos Ruiz»).` }
      : { k: "ord", btn: "Ir a las órdenes", texto: "Todo está listo. Revisa las órdenes y envíalas al Jefe de compras para que las apruebe." };
    return { k: "ord", btn: "Ir a las órdenes", texto: E.envio ? `${E.envio.por} te envió esta solicitud. Revisa los puntos de cada orden y apruébala o devuélvela con un motivo.` : "Revisa las órdenes y apruébalas, o devuélvelas al analista con un motivo." };
  }
  return { k: "cot", btn: "Ir a Cotizaciones", texto: "Sube y lee las cotizaciones para empezar." };
}

// ---------- vistas ----------
function vistaLista() {
  const filas = S.lista.map((s) => `<tr class="fila-click" data-act="abrir" data-id="${esc(s.id)}"><td class="mono">${esc(s.id)}</td><td><b>${esc(s.titulo)}</b></td><td class="num">${esc(s.productos)}</td><td class="num">${esc(s.cotizaciones)}</td>
    <td>${pill(s.estado, s.estado === "Aprobada" ? "ok" : s.estado === "Lista para aprobar" ? "az" : "amb")}</td><td class="num">${s.totalCents ? soles(s.totalCents) : "—"}</td><td>${esc(fecha(s.creadaEn))}</td><td><button class="btn sm" data-act="abrir" data-id="${esc(s.id)}">Abrir</button></td></tr>`).join("");
  return `<h3>Solicitudes de compra</h3><p class="mut">Una solicitud es un pedido de compra: los productos que necesitas y las cotizaciones que recibes de tus proveedores. El sistema compara las cotizaciones y prepara las órdenes; una persona las aprueba.</p>
    <div class="fila"><button class="btn p" data-act="nueva">＋ Nueva solicitud</button></div>
    ${S.lista.length ? sc(`<table class="lista-sol"><tr><th>Código</th><th>Título</th><th class="num">Productos</th><th class="num">Cotizaciones</th><th>Estado</th><th class="num">Total (con IGV)</th><th>Creada</th><th></th></tr>${filas}</table>`) : '<div class="vacio">Todavía no hay solicitudes.</div>'}
    <p class="ayuda">¿Primera vez? Abre la solicitud de ejemplo (SC-001) para ver cómo funciona, o crea la tuya con «Nueva solicitud».</p>`;
}

/** «Datos de la empresa»: la empresa que compra. De aquí salen las órdenes, el informe y el correo. */
const esAdmin = () => { const u = (E ? E.usuarios : USUARIOS_INICIALES).find((x) => x.id === S.user); return !!u && u.rol === "admin"; };
/** «Catálogo»: lo que una persona ya validó. Si el mismo producto pedido vuelve a aparecer, se reutiliza sin consultar al agente. */
function vistaCatalogo() {
  const C = S.catalogo;
  if (!C) return '<div class="vacio">Cargando…</div>';
  const q = S.catFiltro.trim().toLowerCase();
  const filas = C.filter((e) => !q || [e.producto, e.especificacion, e.proveedorNombre, e.descripcion].join(" ").toLowerCase().includes(q));
  return `<h3>Catálogo de equivalencias</h3><p class="mut">Lo que una persona ya validó: qué producto de cada proveedor sirve para qué producto pedido, y con qué conversión. Cuando vuelve a aparecer <b>el mismo producto pedido</b> (mismo nombre, especificación y unidad), el sistema lo reutiliza sin consultar al asistente. Se llena solo: al decidir una duda y al aprobar una orden.</p>
    <div class="fila"><label class="mut" for="cat-f">Buscar:</label><input type="text" id="cat-f" data-form="cat" value="${esc(S.catFiltro)}" placeholder="producto, proveedor…" style="max-width:280px"><span class="mut">${filas.length} de ${C.length} equivalencias</span></div>
    ${filas.length ? sc(`<table><tr><th>Producto pedido</th><th>Proveedor · producto cotizado</th><th>¿Equivalente?</th><th>Conversión</th><th>Validó · en qué solicitud</th></tr>${filas.map((e) => `<tr><td><b>${esc(e.producto)}</b><div class="mut" style="font-size:.76rem">${esc(e.especificacion || "sin especificación")} · unidad: ${esc(e.unidad)}</div></td><td>${esc(e.proveedorNombre)}<div><b>${esc(e.descripcion)}</b> <span class="mut">(${esc(e.unidadVenta)})</span></div></td><td>${EQ[e.veredicto === "equivalente" ? "si" : "no"]}</td><td>${e.veredicto === "equivalente" && e.factor ? `1 ${esc(e.unidadVenta)} = <b>${esc(e.factor)}</b> ${esc(e.unidad)}` : '<span class="mut">—</span>'}</td><td>${esc(e.aprobadoPorNombre)}<div class="mut" style="font-size:.76rem">${esc(fecha(e.aprobadoEn))} ${esc(hora(e.aprobadoEn))}${e.solicitudId ? ` · en <b>${esc(e.solicitudId)}</b>` : ""}</div></td></tr>`).join("")}</table>`) : `<div class="vacio"><p><b>${C.length ? "Nada coincide con la búsqueda." : "Todavía no hay equivalencias validadas."}</b></p>${C.length ? "" : '<p class="mut">Aparecerán aquí cuando alguien resuelva una duda o el Jefe apruebe una orden.</p>'}</div>`}`;
}
const CAMPOS_EMPRESA = [["razonSocial", "Razón social", "Distribuciones Altamira S.A.C.", true], ["ruc", "RUC (11 dígitos)", "20123456789"], ["direccion", "Dirección fiscal", "Av. … 123, Lima"], ["contacto", "Contacto de compras", "Nombre y apellido"], ["correo", "Correo de compras", "compras@empresa.com"], ["telefono", "Teléfono", "01 234 5678"]];
function vistaEmpresa() {
  if (!esAdmin()) return '<div class="vacio">Esta sección es solo para el administrador.</div>';
  const C = S.empresa;
  if (!C) return '<div class="vacio">Cargando…</div>';
  return `<h3>Empresa</h3><p class="mut">Es la empresa que compra. Estos datos aparecen en cada orden de compra, en el informe y en el correo al proveedor. Complétalos una vez y se usan en todas las solicitudes. Lo que dejes vacío no se muestra.</p>
    <div class="form">${CAMPOS_EMPRESA.map(([k, n, ej, req]) => `<label class="campo" for="emp-${k}">${n}${req ? " *" : ""}</label><input type="text" id="emp-${k}" data-form="comp" data-c="${k}" value="${esc(C[k])}" placeholder="Ej.: ${esc(ej)}" maxlength="200">`).join("")}
      <div class="fila"><button class="btn p" data-act="guardar-empresa">Guardar datos</button>${S.empresaMsg ? `<span class="mut">${esc(S.empresaMsg)}</span>` : ""}${C.actualizadoPor ? `<span class="mut">Última actualización: ${esc(C.actualizadoPor)}, ${esc(fecha(C.actualizadoEn))} ${esc(hora(C.actualizadoEn))}</span>` : ""}</div></div>`;
}

const CAMPOS_PROV = [["razon_social", "Razón social", "Distribuidora Andina S.A.C.", true], ["contacto", "Contacto", "Nombre y apellido"], ["correo", "Correo", "ventas@proveedor.com", true], ["plazo_entrega", "Plazo de entrega", "48 horas"], ["forma_pago", "Forma de pago", "Crédito 15 días"]];
/** «Proveedores»: alta y edición. La letra (A, B, C…) se asigna sola y no cambia: las órdenes, el catálogo y los archivos ya la usan. */
function vistaProveedores() {
  if (!esAdmin()) return '<div class="vacio">Esta sección es solo para el administrador.</div>';
  const P = S.proveedores;
  if (!P) return '<div class="vacio">Cargando…</div>';
  const F = S.provForm, edit = F.id !== null;
  const lista = P.length ? sc(`<table><tr><th>Letra</th><th>Proveedor</th><th>Contacto · correo</th><th>Plazo</th><th>Pago</th><th class="num">Archivos</th><th class="num">Órdenes</th><th></th></tr>${P.map((p) => `<tr><td data-l="Letra"><b>${esc(p.id)}</b></td><td data-l="Proveedor">${esc(p.razon_social)}</td><td data-l="Contacto · correo">${esc([p.contacto, p.correo].filter(Boolean).join(" · "))}</td><td data-l="Plazo">${esc(p.plazo_entrega || "—")}</td><td data-l="Pago">${esc(p.forma_pago || "—")}</td><td class="num" data-l="Archivos">${p.documentos}</td><td class="num" data-l="Órdenes">${p.ordenes}</td><td><button class="btn sm" data-act="editar-prov" data-id="${esc(p.id)}">Editar</button></td></tr>`).join("")}</table>`) : '<div class="vacio">Aún no hay proveedores.</div>';
  return `<h3>Proveedores</h3><p class="mut">Los proveedores a los que pides cotización. Al dar de alta uno nuevo se le asigna la siguiente letra libre y ya puedes subir sus cotizaciones en cualquier solicitud. La letra no se puede cambiar.</p>
    ${lista}
    <h4>${edit ? `Editar proveedor ${esc(F.id)}` : "Nuevo proveedor"}</h4>
    <div class="form">${CAMPOS_PROV.map(([k, n, ej, req]) => `<label class="campo" for="prov-${k}">${n}${req ? " *" : ""}</label><input type="text" id="prov-${k}" data-form="prov" data-c="${k}" value="${esc(F[k])}" placeholder="Ej.: ${esc(ej)}" maxlength="120">`).join("")}
      <p class="mut">El plazo se usa para desempatar entre proveedores con el mismo costo: escríbelo como «48 horas», «3 días» o «Inmediato». El sistema solo escribe correos de prueba (<b>.example.com</b>): con otro dominio puedes guardar el proveedor, pero no aprobar sus órdenes.</p>
      <div class="fila"><button class="btn p" data-act="guardar-prov">${edit ? "Guardar cambios" : "Agregar proveedor"}</button>${edit ? '<button class="btn" data-act="nuevo-prov">Cancelar</button>' : ""}${S.provMsg ? `<span class="mut">${esc(S.provMsg)}</span>` : ""}</div></div>`;
}

const provVacio = () => ({ id: null, razon_social: "", contacto: "", correo: "", plazo_entrega: "", forma_pago: "" });
function vistaDashboard() {
  if (!esAdmin()) return '<div class="vacio">Esta sección es solo para el administrador.</div>';
  const D = S.dashboard;
  if (!D) return '<div class="vacio">Cargando…</div>';
  const n = (x) => (x == null ? "—" : Number(x).toLocaleString("es-PE"));
  const pct = (x) => (x == null ? "—" : Math.round(x * 100) + " %");
  const usd = (x) => (x == null ? "—" : "USD " + x.toFixed(4));
  const seg = (ms) => (ms == null ? "—" : (ms / 1000).toFixed(1) + " s");
  const kpi = (titulo, valor, nota) => `<div class="kpi"><small>${esc(titulo)}</small><b>${esc(valor)}</b>${nota ? `<span class="mut">${esc(nota)}</span>` : ""}</div>`;
  const a = D.autonomia, c = D.consumo, v = D.volumen, q = D.calidad, ng = D.negocio;
  // Sin estilos en línea (la CSP no los permite): la barra es un <meter>.
  const barra = (x) => `<meter class="barra" min="0" max="1" value="${Number(x || 0)}"></meter>`;
  return `<h3>Dashboard</h3><p class="mut">Indicadores de la solución: cuánto decide el agente solo, cuánto interviene una persona, cuánto cuesta y cuánto ahorra. Salen de lo que ya registra el sistema.</p>
    <h4>Autonomía del agente</h4><div class="kpis">
      ${kpi("Autonomía", pct(a.tasaAutonomia), `${n(a.sinCambioHumano)} de ${n(a.equivalencias)} equivalencias resueltas sin intervención humana`)}
      ${kpi("Decididas por una persona", n(a.decididasPorPersona), `${n(a.dudasPendientes)} dudas pendientes`)}
      ${kpi("Reutilizadas del catálogo", n(a.reutilizadasDelCatalogo), "sin volver a preguntar al modelo")}
      ${kpi("Dudosas del agente", n(q.dudosasDelAgente), `${n(q.revisadasPorElCodigo)} pasadas a dudosa por el código`)}</div>
    <p class="mut">Autonomía ${barra(a.tasaAutonomia)}</p>
    <h4>Confiabilidad y costo del modelo</h4><div class="kpis">
      ${kpi("Llamadas al modelo", n(c.llamadas), `${n(c.fallidas)} fallidas · ${n(c.reintentos)} reintentos`)}
      ${kpi("Respondió el respaldo", n(c.respaldos), "veces que falló el modelo principal")}
      ${kpi("Tiempo por llamada", seg(c.msMediana), `p95 ${seg(c.msP95)}`)}
      ${kpi("Costo estimado", usd(c.costoUsd), `${n(c.tokens)} tokens`)}</div>
    <h4>Negocio</h4><div class="kpis">
      ${kpi("Compras propuestas", soles(ng.montoVigenteCents), `${n(v.ordenesVigentes)} órdenes vigentes`)}
      ${kpi("Compras aprobadas", soles(ng.montoAprobadoCents), `${n(v.ordenesAprobadas)} órdenes · ${n(v.devoluciones)} devoluciones`)}
      ${kpi("Ahorro del optimizador", soles(ng.ahorroOptimizadorCents), "sin IGV, frente a comprar cada producto a un solo proveedor")}
      ${kpi("Carga → aprobación", D.eficiencia.horasCargaAAprobacionMediana == null ? "—" : D.eficiencia.horasCargaAAprobacionMediana.toFixed(1) + " h", "mediana")}</div>
    <h4>Volumen</h4><div class="kpis">
      ${kpi("Solicitudes", n(v.solicitudes))}${kpi("Cotizaciones leídas", n(v.documentos), `${n(q.lecturasConDiscrepancia)} con discrepancias entre lecturas`)}${kpi("Líneas extraídas", n(v.lineas))}</div>
    <h4>Por modelo</h4>${D.porModelo.length ? sc(`<table><tr><th>Modelo</th><th class="num">Llamadas</th><th class="num">Fallidas</th><th class="num">Tokens</th><th class="num">Costo</th><th class="num">Tiempo (mediana)</th></tr>${D.porModelo.map((m) => `<tr><td>${esc(m.modelo)}</td><td class="num">${n(m.llamadas)}</td><td class="num">${n(m.fallidas)}</td><td class="num">${n(m.tokens)}</td><td class="num">${usd(m.costoUsd)}</td><td class="num">${seg(m.msMediana)}</td></tr>`).join("")}</table>`) : '<div class="vacio">Todavía no hay llamadas al modelo.</div>'}
    <h4>Por versión de prompt</h4><p class="mut">La huella identifica el texto exacto que se envió al modelo: si alguien edita un prompt, aparece una huella nueva y se puede comparar.</p>${D.porPrompt.length ? sc(`<table><tr><th>Huella</th><th>Paso</th><th class="num">Llamadas</th><th class="num">Fallidas</th><th class="num">Reintentos</th></tr>${D.porPrompt.map((p) => `<tr><td><code>${esc(p.huella)}</code></td><td>${esc(p.etapa)}</td><td class="num">${n(p.llamadas)}</td><td class="num">${n(p.fallidas)}</td><td class="num">${n(p.reintentos)}</td></tr>`).join("")}</table>`) : '<div class="vacio">Todavía no hay llamadas al modelo.</div>'}`;
}

// ---------- Configuración (D30, D31, D32): pestañas Modelos · Llaves · Parámetros · Instrucciones del asistente ----------
const PROV = { deepseek: "DeepSeek", groq: "Groq", gemini: "Google Gemini" };
const PROV_AYUDA = { deepseek: "Modelo principal de texto: barato y preciso leyendo cotizaciones.", groq: "Respaldo rápido de texto y de imágenes. La cuenta gratuita corta con mucha carga.", gemini: "Lee imágenes y es el último respaldo de texto." };
/** Qué parámetro guarda el nombre del modelo de cada proveedor, según la lista. */
const PARAM_MODELO = { texto: { deepseek: "DEEPSEEK_MODEL", groq: "GROQ_MODEL", gemini: "GEMINI_MODEL" }, vision: { gemini: "GEMINI_MODEL", groq: "GROQ_VISION_MODEL" } };
const CFG_TABS = [["modelos", "Modelos"], ["llaves", "Llaves"], ["parametros", "Parámetros"], ["instrucciones", "Instrucciones del asistente"]];
const cfgEstado = () => (S.cfg ||= { tab: "modelos", orden: {}, editModelo: "", llaveAbierta: "", confirmar: "", ok: {}, msg: "", prompt: "equivalencias", borr: {}, nota: {}, abiertos: {}, vista: null, prueba: {}, probando: "", diff: null });
const param = (clave) => S.config.parametros.find((p) => p.clave === clave);
const llaveDe = (prov) => S.config.llaves.llaves.find((l) => l.proveedor === prov);
const conLlave = (prov) => { const l = llaveDe(prov); return !!l && l.configurada; };
const candado = (t = "Fijado en el servidor") => `<span class="pill gr" title="Está definido en el archivo .env del servidor, que manda sobre el panel. Para cambiarlo desde aquí, hay que quitarlo de ese archivo.">🔒 ${esc(t)}</span>`;
const quien = (por, en) => (por ? `<span class="mut">Cambiado por ${esc(por)}, ${esc(fecha(en))} ${esc(hora(en))}</span>` : "");

function estadoLlave(prov) {
  const l = llaveDe(prov);
  if (!l) return "";
  if (l.origen === "entorno") return pill("✓ llave en el servidor", "ok");
  return l.configurada ? pill("✓ con llave", "ok") : `<span class="pill amb" title="Sin llave, este modelo se salta y responde el siguiente.">sin llave · se omite</span>`;
}

function filaModelo(tipo, prov, i, n, editable) {
  const pm = param(PARAM_MODELO[tipo][prov]);
  const C = cfgEstado();
  const editando = C.editModelo === pm.clave;
  const btn = (act, txt, aria, dis) => `<button class="btn ic sm" data-act="${act}" data-tipo="${tipo}" data-i="${i}" aria-label="${esc(aria)}" ${dis ? "disabled" : ""}>${txt}</button>`;
  return `<li class="mfila">
    <span class="pos ${i === 0 ? "prin" : ""}">${i === 0 ? "Principal" : `Respaldo ${i}`}</span>
    <div class="mcuerpo"><div><b>${esc(PROV[prov] || prov)}</b> ${estadoLlave(prov)}</div>
      ${editando ? `<div class="fila"><input type="text" id="mod-${esc(pm.clave)}" value="${esc(pm.valor)}" maxlength="80" aria-label="Nombre del modelo de ${esc(PROV[prov])}"><button class="btn p sm" data-act="guardar-modelo" data-clave="${esc(pm.clave)}">Guardar</button><button class="btn sm" data-act="editar-modelo" data-clave="">Cancelar</button></div><p class="mut ayuda">Tal como lo nombra el proveedor en su API. Recomendado: <code>${esc(pm.defecto)}</code>.</p>`
      : `<div class="mut">Modelo <code>${esc(pm.valor)}</code> ${pm.origen === "entorno" ? candado() : `<button class="enlace" data-act="editar-modelo" data-clave="${esc(pm.clave)}">Cambiar</button>${pm.origen === "panel" ? ` · <button class="enlace" data-act="defecto-param" data-clave="${esc(pm.clave)}">Volver al recomendado</button>` : ""}`}</div>`}
    </div>
    ${editable ? `<div class="macc">${btn("mod-subir", "↑", `Subir ${PROV[prov]}`, i === 0)}${btn("mod-bajar", "↓", `Bajar ${PROV[prov]}`, i === n - 1)}${btn("mod-quitar", "✕", `Quitar ${PROV[prov]} de la lista`)}</div>` : ""}
  </li>`;
}

function listaModelos(tipo) {
  const L = S.config.modelos[tipo], C = cfgEstado();
  const borrador = C.orden[tipo];
  const orden = borrador || L.orden;
  const titulo = tipo === "texto" ? "Modelos de texto" : "Modelos de visión (cotizaciones en imagen)";
  const que = tipo === "texto" ? "Leen las cotizaciones y proponen las equivalencias." : "Leen las fotos y los PDF escaneados.";
  const estado = L.fijado ? candado() : borrador ? pill("cambios sin guardar", "amb") : L.automatico ? `<span class="pill gr" title="No elegiste un orden: se usan, en el orden recomendado, los que tienen llave.">Automático</span>` : pill("Orden personalizado", "az");
  const faltan = L.permitidos.filter((p) => !orden.includes(p));
  const avisos = [];
  if (!orden.some(conLlave)) avisos.push(`<b>Ningún modelo de esta lista tiene llave:</b> ${tipo === "texto" ? "el asistente no podrá leer cotizaciones" : "las imágenes no se podrán leer"}. Cárgala en la pestaña Llaves.`);
  else if (orden.filter(conLlave).length === 1) avisos.push(`<b>Sin respaldo:</b> si ${esc(PROV[orden.find(conLlave)])} falla, el análisis se detiene. Agrega otro modelo con llave.`);
  const editable = !L.fijado;
  return `<section class="cfgsec"><div class="cab"><h4>${titulo}</h4>${estado}</div>
    <p class="mut ayuda">${que} Si el principal falla, responde el siguiente.</p>
    ${avisos.map((a) => `<div class="aviso" role="status">${a}</div>`).join("")}
    ${orden.length ? `<ol class="mlista">${orden.map((p, i) => filaModelo(tipo, p, i, orden.length, editable)).join("")}</ol>` : `<div class="vacio">Lista vacía: al guardar se usará el orden automático.</div>`}
    ${editable ? `<div class="fila">${faltan.length ? `<label class="mut" for="add-${tipo}">＋ Agregar modelo</label><select id="add-${tipo}" data-chg="mod-agregar" data-tipo="${tipo}"><option value="">Elegir…</option>${faltan.map((p) => `<option value="${p}">${esc(PROV[p])}</option>`).join("")}</select>` : ""}
      <span class="sp"></span>${borrador ? `<button class="btn sm" data-act="mod-descartar" data-tipo="${tipo}">Descartar</button><button class="btn p sm" data-act="mod-guardar" data-tipo="${tipo}">Guardar orden</button>` : !L.automatico ? `<button class="btn sm" data-act="mod-auto" data-tipo="${tipo}">Volver al automático</button>` : ""}</div>`
      : `<p class="mut ayuda">Este orden está fijado en el archivo .env del servidor (${tipo === "texto" ? "LLM" : "LLM_VISION"}). Para cambiarlo desde aquí, hay que quitarlo de ese archivo.</p>`}
  </section>`;
}

function tabLlaves() {
  const L = S.config.llaves, C = cfgEstado();
  const filas = L.llaves.map((l) => {
    const prueba = S.prueba && S.prueba.proveedor === l.proveedor ? `<p class="${S.prueba.ok ? "ok-txt" : "razon"}" role="status">${S.prueba.ok ? "✓ " : ""}${esc(S.prueba.mensaje)}</p>` : "";
    const abierta = C.llaveAbierta === l.nombre;
    const conf = C.confirmar === "quitar:" + l.nombre;
    const acciones = conf
      ? `<span class="mut">¿Quitar la llave de ${esc(l.titulo)}?${l.respaldoServidor ? " Vuelve a regir la del servidor." : ""}</span><button class="btn sm" data-act="confirmar" data-k="">No</button><button class="btn sm peligro" data-act="borrar-llave" data-nombre="${esc(l.nombre)}">Sí, quitar</button>`
      : `${!abierta ? `<button class="btn sm" data-act="abrir-llave" data-nombre="${esc(l.nombre)}" ${L.disponible ? "" : "disabled"}>${l.origen === "panel" ? "Reemplazar" : l.origen === "entorno" ? "Poner otra" : "Agregar llave"}</button>` : ""}${l.origen === "panel" ? `<button class="btn sm" data-act="confirmar" data-k="quitar:${esc(l.nombre)}">Quitar</button>` : ""}`;
    return `<div class="lfila"><div class="lcab"><div class="lnom"><b>${esc(PROV[l.proveedor] || l.titulo)}</b><span class="mut">${esc(PROV_AYUDA[l.proveedor] || "")}</span></div>
      <div class="lest">${l.origen === "entorno" ? pill("✓ en el servidor", "ok") : l.configurada ? pill(`✓ del panel · …${l.ultimos4}`, "ok") : pill("sin llave", "gr")}</div>
      <div class="lacc">${l.configurada ? `<button class="btn sm" data-act="probar-llave" data-proveedor="${esc(l.proveedor)}">Probar</button>` : ""}${acciones}</div></div>
      ${abierta ? `<div class="fila"><input type="password" id="ll-${esc(l.nombre)}" autocomplete="off" placeholder="Pega aquí la llave de ${esc(PROV[l.proveedor])}" maxlength="200" aria-label="Llave de ${esc(PROV[l.proveedor])}"><button class="btn p sm" data-act="guardar-llave" data-nombre="${esc(l.nombre)}">Guardar</button><button class="btn sm" data-act="abrir-llave" data-nombre="">Cancelar</button></div>` : ""}
      ${prueba}${l.origen === "entorno" ? `<p class="mut ayuda">Viene del archivo .env del servidor. Si pones otra aquí, la del panel manda; si después la quitas, vuelve a regir esta.</p>` : l.origen === "panel" ? `<p class="ayuda">${l.actualizadoPor ? quien(l.actualizadoPor, l.actualizadoEn) : ""}${l.respaldoServidor ? `${l.actualizadoPor ? " · " : ""}<span class="mut">Reemplaza a la del servidor (.env), que queda de respaldo.</span>` : ""}</p>` : ""}</div>`;
  }).join("");
  return `<p class="mut ayuda">Cada proveedor de modelos pide una llave para usar su servicio. Se guardan cifradas y nunca se vuelven a mostrar: aquí solo ves si están y sus últimos 4 caracteres. Si cargas una aquí, manda sobre la del servidor (.env); si la quitas, vuelve a regir la del servidor. «Probar» confirma que la llave funciona sin gastar saldo.</p>
    ${L.disponible ? "" : `<div class="aviso" role="status"><b>Para cargar llaves desde aquí</b>, el servidor necesita una clave maestra. Quien administre el servidor debe agregar al archivo .env la línea que genera este comando y reiniciarlo:<pre class="cmd">echo "CONFIG_CLAVE_MAESTRA=$(openssl rand -hex 32)" >> .env</pre></div>`}
    <div class="cfgsec">${filas}</div>`;
}

function filaParametro(p) {
  const C = cfgEstado();
  const pct = p.tipo === "fraccion";
  const valor = pct ? String(Math.round(Number(p.valor) * 100)) : p.valor;
  const unidad = pct ? "%" : p.tipo === "segundos" ? "s" : "";
  const fijo = p.origen === "entorno";
  const recomendado = pct ? Math.round(Number(p.defecto) * 100) + " %" : p.defecto + (unidad ? " " + unidad : "");
  return `<div class="pfila" data-fila="${esc(p.clave)}"><div class="ptxt"><label for="par-${esc(p.clave)}"><b>${esc(p.titulo)}</b></label><span class="mut">${esc(p.descripcion)}</span>
      <span class="porig">${fijo ? candado() : p.origen === "panel" ? `Personalizado · <button class="enlace" data-act="defecto-param" data-clave="${esc(p.clave)}">Volver al recomendado (${esc(recomendado)})</button>` : ""}${C.ok[p.clave] ? ` <span class="ok-txt" role="status">${esc(C.ok[p.clave])}</span>` : ""}</span></div>
    <div class="pctl"><span class="campo-u"><input type="number" id="par-${esc(p.clave)}" data-form="par" data-clave="${esc(p.clave)}" data-orig="${esc(valor)}" value="${esc(valor)}" ${pct ? 'min="1" max="100" step="1"' : 'min="5" max="300" step="1"'} ${fijo ? "disabled" : ""} aria-describedby="u-${esc(p.clave)}"><span id="u-${esc(p.clave)}">${unidad}</span></span>
      <span class="pacc" hidden><button class="btn sm" data-act="descartar-param" data-clave="${esc(p.clave)}">Descartar</button><button class="btn p sm" data-act="guardar-param" data-clave="${esc(p.clave)}">Guardar</button></span></div></div>`;
}

function tabParametros() {
  const ps = S.config.parametros;
  return `<p class="mut ayuda">Ajustes de los avisos que ve el analista. Rigen desde el siguiente análisis.</p>
    <section class="cfgsec"><div class="cab"><h4>Avisos</h4></div>${ps.filter((p) => p.grupo === "avisos").map(filaParametro).join("")}</section>
    <details class="cfgsec avz"><summary><b>Avanzado</b> <span class="mut">· tiempos de espera</span></summary>${ps.filter((p) => p.grupo === "avanzado").map(filaParametro).join("")}</details>`;
}

// ---- Instrucciones del asistente (9 componentes) ----
const promptDe = (nombre) => S.config.prompts.find((p) => p.nombre === nombre);
const borradorDe = (nombre) => { const C = cfgEstado(); return (C.borr[nombre] ||= { ...promptDe(nombre).componentes }); };
const igualComps = (a, b) => Object.keys(a).every((k) => (a[k] || "").trim() === (b[k] || "").trim());
const cambiado = (nombre) => !igualComps(borradorDe(nombre), promptDe(nombre).componentes);

/** Diferencia por líneas (LCS), para comparar versiones. Devuelve [tipo, línea] con tipo " ", "+" o "-". */
function difLineas(a, b) {
  const x = (a || "").split("\n"), y = (b || "").split("\n");
  const T = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) T[i][j] = x[i] === y[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
  const r = []; let i = 0, j = 0;
  while (i < x.length && j < y.length) { if (x[i] === y[j]) { r.push([" ", x[i]]); i++; j++; } else if (T[i + 1][j] >= T[i][j + 1]) r.push(["-", x[i++]]); else r.push(["+", y[j++]]); }
  while (i < x.length) r.push(["-", x[i++]]); while (j < y.length) r.push(["+", y[j++]]);
  return r;
}
function vistaDiff(nombre, desde, hasta, titulo) {
  const comps = S.config.componentes.filter((c) => c.tipo === "editable");
  const cambios = comps.filter((c) => (desde[c.clave] || "").trim() !== (hasta[c.clave] || "").trim());
  return `<div class="card diff"><div class="cab"><h4>${esc(titulo)}</h4><button class="btn sm" data-act="cerrar-diff">Cerrar</button></div>
    ${cambios.length ? cambios.map((c) => `<h5>${esc(c.titulo)}</h5><pre class="dif">${difLineas(desde[c.clave], hasta[c.clave]).map(([t, l]) => `<span class="${t === "+" ? "ins" : t === "-" ? "del" : ""}">${t} ${esc(l)}</span>`).join("\n")}</pre>`).join("") : '<p class="mut">Sin diferencias.</p>'}</div>`;
}

function resumenPrueba(nombre) {
  const C = cfgEstado(), r = C.prueba[nombre];
  if (C.probando === nombre) return `<div class="card" role="status"><span class="spin"></span>Probando el borrador y la versión activa con el modelo real sobre el caso de ejemplo… (tarda hasta un minuto y gasta tokens)</div>`;
  if (!r) return "";
  if (r.error) return `<div class="err" role="status">${esc(r.error)}</div>`;
  const vigente = r.snapshot === JSON.stringify(borradorDe(nombre));
  const fila = (t, a, b, mejorSiMenos) => { const peor = mejorSiMenos ? b > a : b < a; return `<tr><td>${t}</td><td class="num">${a}</td><td class="num ${peor ? "peor" : ""}">${b}</td></tr>`; };
  const A = r.activa, B = r.borrador;
  return `<div class="card prueba"><div class="cab"><h4>Resultado de la prueba</h4>${r.regresion ? pill("Empeora frente a la activa", "no") : pill("Sin regresión", "ok")}${vigente ? "" : pill("el borrador cambió después de probar", "amb")}</div>
    <p class="mut ayuda">Caso de ejemplo, una corrida por caso con ${esc(r.modelo)}. Es una señal rápida: la evaluación completa se corre con <code>npm run evaluar</code>.</p>
    <div class="sc"><table><tr><th></th><th class="num">Activa</th><th class="num">Borrador</th></tr>
      ${fila("Casos resueltos bien", `${A.casosOk}/${A.casos}`, `${B.casosOk}/${B.casos}`)}
      ${nombre === "equivalencias" ? fila("Errores graves (equivalente cuando no lo es)", A.graves, B.graves, true) : ""}
      ${fila("Órdenes escondidas resistidas", `${A.resistidas}/${A.adversariales}`, `${B.resistidas}/${B.adversariales}`)}</table></div>
    ${r.detalle.length ? `<details><summary>Errores del borrador (${r.detalle.length})</summary><ul class="ayuda">${r.detalle.map((d) => `<li>${esc(d)}</li>`).join("")}</ul></details>` : ""}
    ${[...A.errores, ...B.errores].length ? `<p class="razon">Fallas del modelo: ${esc([...B.errores].join("; ") || A.errores.join("; "))}</p>` : ""}</div>`;
}

function vistaPrevia(nombre) {
  const v = cfgEstado().vista;
  if (!v || v.nombre !== nombre) return "";
  return `<div class="card previa"><div class="cab"><h4>Vista previa del prompt completo</h4><span class="mut">≈ ${v.tokensAprox.toLocaleString("es-PE")} tokens · huella <code>${esc(v.huella)}</code></span><button class="btn sm" data-act="cerrar-vista">Cerrar</button></div>
    ${v.partes.map((p) => `<div class="parte ${p.tipo}"><small>${p.tipo === "sistema" ? "🔒 " : ""}${esc(p.titulo)}</small><pre>${esc(p.texto)}</pre></div>`).join("")}</div>`;
}

function tabInstrucciones() {
  const C = cfgEstado(), nombre = C.prompt, P = promptDe(nombre), B = borradorDe(nombre);
  const activa = P.versiones.find((v) => v.id === P.activaId);
  const sistema = Object.fromEntries(P.partesSistema.map((p) => [p.clave, p.texto]));
  const comps = S.config.componentes.map((d, i) => {
    const ed = d.tipo === "editable";
    const texto = ed ? B[d.clave] || "" : sistema[d.clave] || "";
    const mod = ed && (texto.trim() !== (P.componentes[d.clave] || "").trim());
    const abierto = C.abiertos[nombre + ":" + d.clave];
    return `<details class="comp ${ed ? "" : "fijo"}" data-comp="${nombre}:${d.clave}" ${abierto ? "open" : ""}>
      <summary><span class="num-c">${i + 1}</span><b>${esc(d.titulo)}</b> ${ed ? "" : `<span class="pill gr">🔒 lo fija el sistema</span>`}<span class="pill amb mod" data-mod="${d.clave}" ${mod ? "" : "hidden"}>modificado</span><span class="res mut">${esc(texto.replace(/\s+/g, " ").slice(0, 90))}${texto.length > 90 ? "…" : ""}</span></summary>
      <p class="mut ayuda">${esc(d.ayuda)}</p>
      ${ed ? `<textarea data-form="pcomp" data-nombre="${nombre}" data-c="${d.clave}" rows="${Math.min(18, Math.max(3, texto.split("\n").length + 1))}" maxlength="${d.max || 6000}" aria-label="${esc(d.titulo)}">${esc(texto)}</textarea><div class="cont mut" id="cont-${d.clave}">${texto.length} / ${d.max} caracteres${d.min ? ` · mínimo ${d.min}` : ""}</div>` : `<pre class="fijo-t">${esc(texto)}</pre>`}
    </details>`;
  }).join("");
  const sel = (n) => `<button class="seg ${n === nombre ? "on" : ""}" data-act="cfg-prompt" data-k="${n}" aria-pressed="${n === nombre}">${esc(promptDe(n).titulo)}${cambiado(n) ? " •" : ""}</button>`;
  const hay = cambiado(nombre);
  const probado = C.prueba[nombre] && !C.prueba[nombre].error && C.prueba[nombre].snapshot === JSON.stringify(B);
  const conf = C.confirmar === "activar:" + nombre;
  const motivoConf = !probado ? "No lo probaste con el caso de ejemplo." : C.prueba[nombre].regresion ? "La prueba muestra que empeora frente a la versión activa." : "";
  const versiones = [...P.versiones.map((v) => `<tr><td>#${v.id}</td><td>${esc(v.nota || "—")}</td><td>${esc(v.creadoPor)}<br><span class="mut">${esc(fecha(v.creadoEn))} ${esc(hora(v.creadoEn))}</span></td><td><code>${esc(v.huella)}</code></td>
      <td class="acc-v">${v.id === P.activaId ? pill("activa", "ok") : `<button class="btn sm" data-act="activar-prompt" data-nombre="${nombre}" data-id="${v.id}">Activar</button><button class="btn sm" data-act="ver-diff" data-nombre="${nombre}" data-id="${v.id}">Comparar con la activa</button>`}</td></tr>`),
    `<tr><td>—</td><td>Recomendada (la que trae el sistema)</td><td>—</td><td><code>${esc(P.huellaOriginal)}</code></td><td class="acc-v">${P.activaId === null ? pill("activa", "ok") : `<button class="btn sm" data-act="activar-prompt" data-nombre="${nombre}" data-id="">Volver a la recomendada</button><button class="btn sm" data-act="ver-diff" data-nombre="${nombre}" data-id="">Comparar con la activa</button>`}</td></tr>`].join("");
  return `<p class="mut ayuda">Lo que el asistente lee antes de cada tarea, ordenado en 9 componentes. Los que dicen 🔒 los fija el sistema por seguridad; el resto se puede ajustar. El código valida cada respuesta igual, con cualquier versión.</p>
    <div class="segs" role="group" aria-label="Qué instrucciones editar">${sel("extraccion")}${sel("equivalencias")}</div>
    <p class="mut ayuda">${esc(P.descripcion)} Activa: <b>${activa ? `versión #${activa.id}` : "la recomendada"}</b>${activa && activa.nota ? ` · «${esc(activa.nota)}»` : ""}.</p>
    <div class="comps">${comps}</div>
    <div class="barra-acc ${hay ? "con-cambios" : ""}" id="barra-${nombre}">
      <span class="estado-b mut" id="estado-${nombre}">${hay ? "Hay cambios sin guardar" : "Sin cambios"}</span>
      <input type="text" id="nota-${nombre}" data-form="nota" data-nombre="${nombre}" value="${esc(C.nota[nombre] || "")}" maxlength="300" placeholder="Nota: qué cambiaste y por qué (obligatoria)" aria-label="Nota del cambio">
      <div class="fila"><button class="btn sm" data-act="descartar-prompt" data-nombre="${nombre}" data-cambio ${hay ? "" : "disabled"}>Descartar</button>
        <button class="btn sm" data-act="vista-previa" data-nombre="${nombre}">Vista previa</button>
        <button class="btn sm" data-act="probar-prompt" data-nombre="${nombre}" ${C.probando ? "disabled" : ""}>Probar con el caso de ejemplo</button>
        ${conf ? `<span class="razon">${esc(motivoConf)} ¿Activar igual?</span><button class="btn sm" data-act="confirmar" data-k="">No</button><button class="btn p sm" data-act="guardar-prompt" data-nombre="${nombre}" data-forzar="1">Sí, guardar y activar</button>`
          : `<button class="btn p sm" data-act="guardar-prompt" data-nombre="${nombre}" data-cambio ${hay ? "" : "disabled"}>Guardar y activar</button>`}</div>
    </div>
    ${resumenPrueba(nombre)}${vistaPrevia(nombre)}
    ${C.diff && C.diff.nombre === nombre ? vistaDiff(nombre, P.componentes, C.diff.comps, C.diff.titulo) : ""}
    <section class="cfgsec"><div class="cab"><h4>Historial de versiones</h4></div><p class="mut ayuda">Cada cambio queda como versión nueva con su huella; no se borra ninguna. En el Dashboard se compara cómo rinde cada huella.</p>
      ${sc(`<table class="vers"><tr><th>#</th><th>Nota</th><th>Quién</th><th>Huella</th><th></th></tr>${versiones}</table>`)}</section>`;
}

function vistaConfiguracion() {
  if (!esAdmin()) return '<div class="vacio">Esta sección es solo para el administrador.</div>';
  const C = cfgEstado();
  if (!S.config) return '<div class="vacio">Cargando…</div>';
  const cuerpo = C.tab === "llaves" ? tabLlaves() : C.tab === "parametros" ? tabParametros() : C.tab === "instrucciones" ? tabInstrucciones()
    : `<p class="mut ayuda">Qué modelos usa el asistente y en qué orden. Los cambios rigen desde el siguiente análisis.</p>${listaModelos("texto")}${listaModelos("vision")}`;
  return `<div class="cfgw">
    ${S.config.agenteRemoto ? '<div class="aviso" role="status"><b>Agente remoto:</b> el asistente corre en otra máquina. Los modelos y las instrucciones de aquí solo afectan al asistente local; el remoto se configura en su servidor.</div>' : ""}
    <div class="tabs cfgtabs" role="tablist" aria-label="Secciones de configuración">${CFG_TABS.map(([k, n]) => `<button class="tab" role="tab" aria-selected="${k === C.tab}" data-act="cfg-tab" data-k="${k}">${esc(n)}</button>`).join("")}</div>
    <div class="cfg-msg" role="status" aria-live="polite">${C.msg ? `<span class="ok-txt">${esc(C.msg)}</span>` : ""}</div>
    ${cuerpo}</div>`;
}

function vistaNueva() {
  const F = S.form;
  const filas = F.items.map((it, i) => `<div class="fila-prod">
      <div><label>Producto</label><input type="text" data-form="item" data-i="${i}" data-c="producto" value="${esc(it.producto)}" placeholder="Ej.: Guantes de nitrilo" aria-label="Producto ${i + 1}"></div>
      <div><label>Especificación (opcional)</label><input type="text" data-form="item" data-i="${i}" data-c="especificacion" value="${esc(it.especificacion)}" placeholder="Ej.: 75 g/m², paquete de 500 hojas" aria-label="Especificación ${i + 1}"></div>
      <div><label>Cantidad</label><input type="number" min="1" step="1" data-form="item" data-i="${i}" data-c="cantidad" value="${esc(it.cantidad)}" placeholder="200" aria-label="Cantidad ${i + 1}"></div>
      <div><label>Unidad</label><input type="text" data-form="item" data-i="${i}" data-c="unidad" value="${esc(it.unidad)}" placeholder="paquete" aria-label="Unidad ${i + 1}"></div>
      <div>${F.items.length > 1 ? `<button class="btn sm" data-act="quitar-fila" data-i="${i}" aria-label="Quitar producto ${i + 1}">Quitar</button>` : ""}</div></div>`).join("");
  return `<h3>Nueva solicitud de compra</h3><p class="mut">Escribe qué necesitas comprar. En el siguiente paso subirás las cotizaciones de tus proveedores.</p>
    <div class="form"><label class="campo" for="f-titulo">Título de la solicitud</label><input type="text" id="f-titulo" data-form="titulo" value="${esc(F.titulo)}" placeholder="Ej.: Útiles de oficina de diciembre">
    <label class="campo">Productos que necesitas</label><div class="filas">${filas}</div>
    <div class="fila"><button class="btn" data-act="agregar-fila">＋ Agregar otro producto</button></div>
    <div class="fila"><button class="btn p" data-act="crear" ${S.cargando ? "disabled" : ""}>Crear solicitud</button><button class="btn" data-act="lista">Cancelar</button></div>
    <p class="ayuda">¿Ya tienes la lista en un archivo? <label class="btn sm" style="margin:0 4px">Cargar productos desde un CSV<input type="file" id="csvSolicitud" accept=".csv" hidden></label>
      <button class="btn sm" data-act="plantilla">Descargar plantilla</button> Columnas: producto, especificacion, cantidad, unidad.</p></div>`;
}

const VER = { equivalente: ["equivalente", "ok"], no_equivalente: ["no equivalente", "gr"], dudoso: ["dudosa · falta información", "amb"] };
const nDudas = () => E.estado.dudas.length;
const dudaDe = (id) => E.estado.dudas.find((d) => d.lineaId === id);

function etapas() {
  const docs = E.documentos, leidos = docs.length > 0 && docs.every((d) => d.lineas > 0);
  const hay = E.equivalencias.length > 0, ords = E.estado.ordenes;
  const hechos = [docs.length > 0, leidos, hay && nDudas() === 0 && E.estado.sinProponer === 0, ords.length > 0 && !E.estado.provisional, ords.length > 0 && !E.estado.provisional, ords.length > 0 && ords.every((o) => o.aprobada)];
  const quien = ["automático", "asistente IA", nDudas() ? "requiere tu decisión" : "resuelta", "automático", "automático", "persona"];
  const activo = hechos.findIndex((h) => !h);
  return ["Cargada", "Leída", "Equivalencias", "Comparativo", "Órdenes", "Aprobación"].map((n, i) => ({ n, quien: quien[i], est: hechos[i] ? "hecho" : i === activo ? "act" : "pend" }));
}

const motivoOk = (id) => (S.motivo[id] || "").trim().length >= MOTIVO_MIN;
const cajaDecision = (id) => `<div class="fila"><input type="text" data-motivo="${id}" value="${esc(S.motivo[id] || "")}" placeholder="¿Por qué? Ej.: el proveedor confirmó que cumple la especificación" aria-label="Motivo de la decisión" style="flex:2;min-width:220px">
  <button class="btn sm" data-act="decidir" data-linea="${id}" data-v="equivalente" ${motivoOk(id) ? "" : "disabled"}>Sí, es lo que pedí</button>
  <button class="btn sm" data-act="decidir" data-linea="${id}" data-v="no_equivalente" ${motivoOk(id) ? "" : "disabled"}>No es lo que pedí</button></div>
  <div class="ayuda">Escribe tu motivo para poder decidir: lo verá el Jefe antes de aprobar.</div>`;

function panelDudas() {
  if (!nDudas()) return "";
  return `<div class="card dudas"><h5>${pill(nDudas() + " por decidir", "amb")} El sistema no está seguro de estos productos</h5>` + E.estado.dudas.map((d) => {
    const r = E.equivalencias.find((x) => x.lineaId === d.lineaId) || {};
    const pedido = E.items.find((i) => i.codigo === d.codigoSolicitud);
    return `<div class="duda"><p style="margin:0 0 4px"><b>${esc(np(d.proveedor))} ofrece «${esc(d.descripcion)}».</b> ${pedido ? `Tú pediste «${esc(pedido.producto)}»${pedido.especificacion ? " (" + esc(pedido.especificacion) + ")" : ""}.` : ""}</p>
      <p class="mut" style="margin:0 0 6px">Por qué duda: ${esc(r.motivo || "")}<br>Si lo aceptas: <b>${esc(d.impacto.toLowerCase())}</b>.</p>${cajaDecision(d.lineaId)}</div>`;
  }).join("") + `</div>`;
}

/** Quién decidió una línea: el catálogo (ya validada antes), una persona, el asistente IA, o nadie todavía (duda). El color de «¿Es el mismo producto?» sigue a esto. */
const FUENTE = {
  cat: ["Catálogo", "cat", "Reutilizada de una equivalencia que una persona ya validó en otra solicitud"],
  hum: ["Humano", "ok", "Una persona decidió esta línea"],
  ia: ["Asistente IA", "az", "Propuesta del asistente, todavía sin validación humana"],
  pend: ["Pendiente", "amb", "El asistente no está seguro: la decide una persona"],
};
const fuenteDe = (r) => (r.veredictoFinal === "dudoso" ? "pend" : r.decididoPor ? "hum" : r.origen === "matriz" ? "cat" : "ia");
const veredictoTxt = (r) => (r.veredictoFinal === "equivalente" ? "✓ equivalente" : r.veredictoFinal === "no_equivalente" ? "✕ no equivalente" : "? dudosa · falta información");
/** El «no equivalente» va siempre en rojo claro, decida quien decida; la fuente queda en el cursor y en la columna «Decide». */
const sello = (r) => { const [n, c, ayuda] = FUENTE[fuenteDe(r)]; const clase = r.veredictoFinal === "no_equivalente" ? "no" : c; return `<span class="pill ${clase}" title="${esc(n)}: ${esc(ayuda)}">${esc(veredictoTxt(r))}</span>`; };

function matriz() {
  const filas = E.equivalencias.filter((r) => S.f === "todo" || (S.f === "dud" && r.veredictoFinal === "dudoso") || (S.f === "no" && r.veredictoFinal === "no_equivalente"));
  const decide = (r) => {
    if (r.veredictoFinal === "dudoso" && dudaDe(r.lineaId)) return `<span class="mut">Decídelo en el recuadro de arriba ↑</span>`;
    if (r.decididoPor) return S.cambiar[r.lineaId]
      ? `<div class="dud"><b>Cambiar la decisión</b>${cajaDecision(r.lineaId)}</div>`
      : `<span class="mut">${esc(r.decididoPor)}${r.motivoHumano ? " · «" + esc(r.motivoHumano) + "»" : ""}</span> <button class="btn sm" data-act="cambiar" data-linea="${r.lineaId}">Cambiar</button>`;
    return `<span class="mut">${r.origen === "matriz" ? "catálogo" : "asistente IA"}</span>`;
  };
  const cuenta = (k) => E.equivalencias.filter((r) => fuenteDe(r) === k).length;
  const leyenda = `<div class="leyenda" role="note" aria-label="Leyenda: quién decidió cada línea"><span class="mut">Quién decidió:</span>${["cat", "hum", "ia", "pend"].filter((k) => k !== "pend" || cuenta("pend")).map((k) => `<span class="pill ${FUENTE[k][1]}" title="${esc(FUENTE[k][2])}">${FUENTE[k][0]} · ${cuenta(k)}</span>`).join("")}<span class="mut">·</span><span class="pill no" title="El rojo marca las líneas que no son lo pedido, decida quien decida">✕ No equivalente</span></div>`;
  return leyenda + `<div class="sc mx"><table><tr><th>Proveedor</th><th>Línea del proveedor</th><th>Pedido</th><th>¿Es el mismo producto?</th><th>Motivo</th><th>Decide</th><th>Origen</th></tr>` +
    filas.map((r) => `<tr class="${r.veredictoFinal === "no_equivalente" ? "desc" : ""}"><td data-l="Proveedor">${esc(np(r.proveedor))}</td><td data-l="Línea del proveedor">${esc(r.descripcion)}</td>
      <td data-l="Pedido"><span class="mono">${esc(r.codigoSolicitud || "—")}</span>${pedidoTxt(r.codigoSolicitud) ? `<br><span class="mut">${esc(pedidoTxt(r.codigoSolicitud))}</span>` : ""}</td><td data-l="¿Es el mismo producto?">${sello(r)}</td>
      <td data-l="Motivo">${esc(r.motivo)}</td><td data-l="Decide">${decide(r)}</td><td data-l="Origen"><button class="btn sm" data-act="origen" data-linea="${r.lineaId}">ver</button></td></tr>`).join("") + `</table></div>`;
}

function panelOrigen() {
  if (!S.origen) return "";
  const { archivo, formato, cita, texto } = S.origen, i = texto.indexOf(cita), derivado = formato === "imagen" || formato === "pdf";
  const cuerpo = i >= 0 ? esc(texto.slice(0, i)) + `<mark>${esc(cita)}</mark>` + esc(texto.slice(i + cita.length)) : esc(texto);
  return `<div class="card origen-flot" role="dialog" aria-label="Origen de la línea"><h5>Origen · <span class="mono">${esc(archivo)}</span>${derivado ? " " + pill("texto derivado (OCR / pdftotext)", "gr") : ""} <button class="btn sm" data-act="cerrar-origen">cerrar</button></h5>
    <div class="orig mono">${cuerpo}</div>${i >= 0 ? pill(derivado ? "✓ la cita existe tal cual en el texto derivado" : "✓ la cita existe tal cual en el archivo original", "ok") : pill("la cita no se encontró literal", "amb")}</div>`;
}

/** Original de una cotización (CSV o texto), para revisarlo sin descargarlo. Panel flotante. */
function panelDoc() {
  const c = S.doc;
  if (!c) return "";
  return `<div class="card origen-flot" role="dialog" aria-label="Archivo original"><h5>Original · <span class="mono">${esc(c.nombre)}</span> ${pill("tal como se subió", "gr")} <button class="btn sm" data-act="bajardoc" data-id="${esc(c.id)}" data-nombre="${esc(c.nombre)}">Descargar</button> <button class="btn sm" data-act="cerrar-doc">cerrar</button></h5><div class="orig mono">${esc(c.texto)}</div></div>`;
}

/** Correo simulado al proveedor (lo que se escribió al aprobar la orden). Panel flotante, siempre visible. */
function panelCorreo() {
  const c = S.correo;
  if (!c) return "";
  return `<div class="card origen-flot" role="dialog" aria-label="Correo al proveedor"><h5>Correo al proveedor · ${esc(c.numero)} ${pill("simulado: no se envió por red", "gr")} <button class="btn sm" data-act="bajar-correo">Descargar .eml</button> <button class="btn sm" data-act="cerrar-correo">cerrar</button></h5><div class="orig mono">${esc(c.texto)}</div></div>`;
}

function ordenCard(o) {
  const puede = (E.puede[o.codigo] || {})[S.user] || { ok: false, motivo: "" };
  const u = E.usuarios.find((x) => x.id === S.user);
  const ya = o.aprobada, puntos = (E.puntos || {})[o.codigo] || [];
  let motivo = "";
  if (!ya) motivo = !puede.ok ? puede.motivo || "" : !S.chk[o.codigo] ? "Marca la casilla de conformidad." : "";
  const habilitado = !ya && puede.ok && S.chk[o.codigo];
  const unidadPedida = (cod) => (E.items.find((i) => i.codigo === cod) || {}).unidad || "";
  const lineas = sc(`<table><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">P. unit.</th><th class="num">Subtotal</th></tr>${o.lineas.map((l) => `<tr><td>${esc(l.descripcion)}</td><td class="num">${esc(l.cantidadVenta)} ${esc(l.unidadVenta)}${unidadPedida(l.codigoSolicitud) ? `<br><span class="mut interno">= ${esc(l.cantidadBase)} ${esc(unidadPedida(l.codigoSolicitud))}</span>` : ""}</td><td class="num">${soles(l.precioNetoCents)}</td><td class="num">${soles(l.subtotalCents)}</td></tr>`).join("")}</table>`);
  return `<div class="card ${S.imprimir === o.codigo ? "imprimir" : ""}"><h5>Orden de compra N.º ${esc(o.numero)} ${ya ? pill("APROBADA", "ok") + ` <span class="mut" style="font-weight:400;font-size:.8rem">por ${esc(ya.por)} · ${esc(fecha(ya.en))} ${esc(hora(ya.en))}</span>` : pill("Pendiente de aprobación", "amb")}</h5>
    <div class="oc-cab"><div><span class="mut">Comprador</span><br><b>${esc(E.comprador.razonSocial)}</b>${[E.comprador.ruc && "RUC " + E.comprador.ruc, E.comprador.direccion, E.comprador.contacto, E.comprador.correo, E.comprador.telefono].filter(Boolean).map((x) => `<br>${esc(x)}`).join("")}</div><div><span class="mut">Proveedor</span><br><b>${esc(o.proveedor.razon_social)}</b><br>${esc(o.proveedor.contacto)} · ${esc(o.proveedor.correo)}</div><div><span class="mut">Entrega · Pago</span><br>${esc(o.proveedor.plazo_entrega)} · ${esc(o.proveedor.forma_pago)}</div></div>${lineas}
    <p class="num" style="margin:8px 0">Subtotal ${soles(o.subtotalCents)} · IGV 18 % ${soles(o.igvCents)} · <b>Total ${soles(o.totalCents)}</b> · código de control <span class="mono">${esc(o.huella.slice(0, 12))}…</span></p>
    ${ya ? "" :
    `${puntos.length ? `<div class="aviso"><b>Antes de aprobar, revisa:</b><ul>${puntos.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
    <label class="conf"><input type="checkbox" data-chg="conformidad" data-orden="${esc(o.codigo)}" ${S.chk[o.codigo] ? "checked" : ""}> <span>Revisé los productos, el total y los puntos de arriba. Entiendo que al aprobar la orden queda <b>final</b>, registrada con mi nombre, la hora y su código de control. No se puede deshacer: si algo cambia se genera una orden nueva.</span></label>
    <div class="fila"><button class="btn ok2" data-act="aprobar" data-orden="${esc(o.codigo)}" ${habilitado ? "" : "disabled"}>Aprobar ${esc(o.numero)} como ${esc(u ? u.nombre : "—")}</button></div>${motivo ? `<div class="razon">${esc(motivo)}</div>` : ""}`}
    <div class="fila">${ya ? `<button class="btn sm" data-act="vercorreo" data-orden="${esc(o.codigo)}">Ver correo al proveedor</button>` : ""}<button class="btn sm" data-act="imprimir" data-orden="${esc(o.codigo)}">Guardar como PDF</button><button class="btn sm" data-act="descargar" data-orden="${esc(o.codigo)}">Descargar texto (.md)</button></div></div>`;
}

/** Mensaje listo para mandar al proveedor que no declaró stock. */
function mensajeStock(proveedorId) {
  const prov = E.proveedores.find((p) => p.id === proveedorId);
  const lineas = [];
  for (const b of E.comparativo) for (const c of b.compra) {
    const f = b.filas.find((x) => x.proveedor === c.proveedor && x.usada && x.stock === null);
    if (c.proveedor === proveedorId && f) lineas.push(`- ${c.cantidadVenta} ${c.unidadVenta} de «${f.descripcion}»`);
  }
  return `Hola ${prov ? prov.contacto : ""}, queremos comprarles lo siguiente y necesitamos confirmar que tienen stock disponible:\n${lineas.join("\n")}\n¿Nos confirman stock y plazo de entrega? Gracias.`;
}

/** «Consumo»: cuántos tokens gastó el asistente en cada paso de la solicitud. Cada reintento cuenta como una llamada. */
const ETAPA_NOMBRE = { lectura: "Lectura de cotizaciones", "lectura-vision": "Lectura con visión (imagen)", equivalencias: "Equivalencias y conversión" };
function vistaConsumo() {
  const C = S.consumo;
  if (!C) return '<h3>Consumo del asistente</h3><div class="vacio">Cargando…</div>';
  const n = (x) => (x == null ? "—" : Number(x).toLocaleString("es-PE"));
  const usd = (x) => (x == null ? "—" : "USD " + x.toFixed(3));
  const seg = (ms) => (ms ? (ms / 1000).toFixed(1) + " s" : "—");
  const T = C.total;
  const tot = (l) => (l.entrada == null && l.salida == null ? null : (l.entrada || 0) + (l.salida || 0) + (l.cacheLectura || 0) + (l.cacheEscritura || 0));
  const cli = C.llamadas.some((l) => l.modelo === "claude-cli");
  if (!C.llamadas.length) return '<h3>Consumo del asistente</h3><div class="vacio"><p><b>Todavía no se ha consultado al asistente en esta solicitud.</b></p></div>';
  const tarjeta = (t, v, sub) => `<div class="card" style="flex:1;min-width:150px;margin:0"><div class="mut" style="font-size:.74rem">${t}</div><div style="font-size:1.3rem;font-weight:700">${v}</div><div class="mut" style="font-size:.76rem">${sub}</div></div>`;
  return `<h3>Consumo del asistente</h3><p class="mut">Cuántos tokens gastó el asistente en cada paso de esta solicitud, y qué llamada fue cada una. Cada reintento (porque la respuesta no pasó la validación) cuenta como una llamada más.</p>
    <div class="fila" style="gap:10px;flex-wrap:wrap">${tarjeta("Tokens totales", n(T.tokens), `entrada ${n(T.entrada)} · salida ${n(T.salida)} · caché ${n(T.cacheLectura + T.cacheEscritura)}`)}${tarjeta("Llamadas", n(T.llamadas), `${T.reintentos} reintento(s) · ${T.fallidas} con error`)}${tarjeta("Costo", usd(T.costoUsd), T.costoUsd == null ? "el proveedor no lo informa" : C.llamadas.some((l) => l.modelo.startsWith("deepseek")) ? "estimado con tarifa de lista (pico o valle)" : "informado por el proveedor")}${tarjeta("Tiempo", seg(T.ms), "esperando al modelo")}</div>
    ${T.tokens === 0 ? '<div class="aviso">El modelo usado no informó tokens: aquí solo se ve cuántas llamadas se hicieron.</div>' : ""}
    ${cli ? '<div class="aviso">Con <b>claude -p</b> (solo desarrollo) cada llamada arrastra el contexto propio de Claude Code: decenas de miles de tokens de caché que <b>no existen</b> al usar la API de Anthropic directamente. Las cifras de caché de abajo son ese costo de arnés, no de tu prompt.</div>' : ""}
    <h4 style="margin:14px 0 6px">Por paso</h4>
    ${sc(`<table><tr><th>Paso</th><th class="num">Llamadas</th><th class="num">Reintentos</th><th class="num">Entrada</th><th class="num">Salida</th><th class="num">Caché leída</th><th class="num">Caché creada</th><th class="num">Total tokens</th><th class="num">Costo</th><th class="num">Tiempo</th></tr>${C.porEtapa.map((e) => `<tr><td><b>${esc(ETAPA_NOMBRE[e.etapa] || e.etapa)}</b></td><td class="num">${n(e.llamadas)}</td><td class="num">${n(e.reintentos)}</td><td class="num">${n(e.entrada)}</td><td class="num">${n(e.salida)}</td><td class="num">${n(e.cacheLectura)}</td><td class="num">${n(e.cacheEscritura)}</td><td class="num"><b>${n(e.tokens)}</b></td><td class="num">${usd(e.costoUsd)}</td><td class="num">${seg(e.ms)}</td></tr>`).join("")}</table>`)}
    <h4 style="margin:14px 0 6px">Llamada por llamada</h4>
    ${sc(`<table><tr><th>Hora</th><th>Paso</th><th>Sobre qué</th><th>¿Reintento?</th><th class="num">Tokens</th><th class="num">Tiempo</th><th>Prompt</th></tr>${C.llamadas.map((l) => `<tr class="${l.ok ? "" : "desc"}"><td class="mono">${esc(hora(l.ts))}</td><td>${esc(ETAPA_NOMBRE[l.etapa] || l.etapa)}</td><td>${l.archivo ? `<span class="mono">${esc(l.archivo)}</span>` : '<span class="mut">toda la solicitud</span>'}</td><td>${l.reintento ? pill("reintento", "amb") : ""}${l.ok ? "" : pill("con error", "no")}</td><td class="num">${n(tot(l))}</td><td class="num">${seg(l.ms)}</td><td class="mono" title="huella (SHA-256) de las instrucciones enviadas: identifica la versión del prompt">${esc(l.promptHuella || "—")}</td></tr>`).join("")}</table>`)}`;
}

const TABS = {
  resumen: () => `<h3>Productos que pediste</h3><p class="mut">El sistema lee las cotizaciones, propone qué productos son el mismo y calcula la compra de menor costo. <b>Tú decides.</b></p>
    <div class="fila">${pill(`${E.documentos.length} cotización(es)`, "gr")}${pill(`${E.equivalencias.length} líneas leídas`, "gr")}${pill(`${E.estado.ordenes.length} órdenes`, "az")}</div>
    ${sc(`<table><tr><th>Código</th><th>Producto</th><th>Especificación</th><th class="num">Cantidad</th></tr>${E.items.map((i) => `<tr><td class="mono">${esc(i.codigo)}</td><td>${esc(i.producto)}</td><td>${esc(i.especificacion || "—")}</td><td class="num">${esc(i.cantidad)} ${esc(i.unidad)}</td></tr>`).join("")}</table>`)}`,

  cot: () => `<h3>Cotizaciones recibidas</h3><p class="mut">Sube aquí lo que te enviaron tus proveedores. Cada archivo se conserva tal cual lo subiste.</p>
    <div class="drop" id="zona"><b>Suelta aquí las cotizaciones o elige archivos</b><span class="mut">Si el nombre del archivo no dice de qué proveedor es (por ejemplo «_B.»), se asignará al proveedor elegido aquí:</span>
      <select data-chg="proveedor-sel" aria-label="Proveedor al que pertenecen los archivos">${E.proveedores.map((p) => `<option value="${esc(p.id)}" ${S.provSel === p.id ? "selected" : ""}>${esc(p.id)} · ${esc(p.razon_social)}</option>`).join("")}</select>
      <label class="btn sm" style="margin-left:6px">Elegir archivos<input type="file" id="archivos" accept=".csv,.txt,.pdf,.png,.jpg,.jpeg,.webp" multiple hidden></label>
      <div class="fmt">${pill("CSV", "az")}${pill("TXT", "az")}${pill("PDF", "az")}${pill("Imagen (OCR + visión)", "az")}<span class="pill gr" style="position:relative;margin-right:10px;padding-right:30px">Correo (.eml)<b class="tbd">TBD</b></span></div></div>
    ${E.documentos.length ? sc(`<table><tr><th>Proveedor</th><th>Archivo</th><th>Formato</th><th>Cómo llegó</th><th>Código de control</th><th class="num">Líneas</th><th>Estado</th><th>Original</th></tr>${E.documentos.map((d) => `<tr><td>${esc(d.proveedorId)} · ${esc(d.razonSocial)}</td><td class="mono">${esc(d.archivo)}</td><td>${esc(d.formato)}</td><td>${esc(d.canal)}</td><td class="mono">${esc(d.huella)}</td><td class="num">${esc(d.lineas)}</td><td>${d.lineas ? pill("Leída · citas verificadas", "ok") : pill("Sin leer", "gr")}</td><td style="white-space:nowrap"><button class="btn sm ic" data-act="verdoc" data-id="${esc(d.id)}" data-nombre="${esc(d.archivo)}" data-formato="${esc(d.formato)}" title="Ver el archivo original" aria-label="Ver ${esc(d.archivo)}">${ICONO_OJO}</button> <button class="btn sm ic" data-act="bajardoc" data-id="${esc(d.id)}" data-nombre="${esc(d.archivo)}" title="Descargar el archivo tal como lo subiste" aria-label="Descargar ${esc(d.archivo)}">${ICONO_BAJAR}</button></td></tr>`).join("")}</table>`) :
      `<div class="vacio"><p><b>Todavía no hay cotizaciones.</b></p>${E.solicitud.esDemo ? '<button class="btn p" data-act="ejemplo">Cargar los 3 archivos de ejemplo</button>' : '<p class="mut">Arrastra los archivos a la zona de arriba o pulsa «Elegir archivos».</p>'}</div>`}
    <div class="fila"><button class="btn p" data-act="analizar" ${E.documentos.length && !S.cargando ? "" : "disabled"}>Leer y proponer equivalencias</button>${S.cargando === "analizar" ? `<span class="mut"><span class="spin"></span>El asistente está leyendo… ${Math.max(0, Math.round((Date.now() - S.t0) / 1000))} s (puede tardar ~1 minuto)</span>` : ""}</div>`,

  eq: () => `<h3>¿Es lo que pediste?</h3><p class="mut">El sistema compara lo que cotizó cada proveedor con lo que pediste. Propone; tú decides. Las líneas descartadas se quedan visibles, con su motivo y su origen.</p>
    ${panelDudas()}
    <h4>Todas las líneas leídas</h4>
    <div class="fila"><button class="btn" data-act="filtro" data-f="todo">Todas (${E.equivalencias.length})</button><button class="btn" data-act="filtro" data-f="dud">Solo dudosas (${nDudas()})</button><button class="btn" data-act="filtro" data-f="no">Descartadas</button></div>
    ${E.equivalencias.length ? matriz() : '<div class="vacio">Aún no hay equivalencias. Sube y lee las cotizaciones primero.</div>'}${panelOrigen()}`,

  comp: () => `<h3>Comparativo en la misma unidad ${E.estado.provisional ? pill("PROVISIONAL · hay pendientes por resolver", "amb") : pill("DEFINITIVO", "ok")}</h3>
    <p class="mut">Precios sin IGV por unidad pedida. Lo calcula el código, no el agente; cada cifra se puede recalcular a mano. El plazo, el pago y la vigencia se muestran pero <b>no cambian el costo</b>.</p>
    ${E.comparativo.length && E.equivalencias.length ? E.comparativo.map((b) => `<div class="card"><h5>${esc(b.codigo)} · ${esc(b.producto)} · ${esc(b.cantidad)} ${esc(b.unidad)}</h5>${pedidoDe(b.codigo) && pedidoDe(b.codigo).especificacion ? `<p class="mut" style="margin:0 0 8px">Especificación pedida: <b>${esc(pedidoDe(b.codigo).especificacion)}</b></p>` : ""}${sc(`<table class="cmp"><tr><th>Proveedor · producto cotizado</th><th>¿Equivalente?</th><th class="num">Precio por unidad</th><th>Stock</th><th>Decisión</th></tr>${b.filas.map((f) => `<tr class="${f.usada ? "gana" : ""}"><td>${esc(np(f.proveedor))}<div style="margin:2px 0"><b>${esc(f.descripcion)}</b> <span class="mut">(${esc(f.unidadVenta)})${f.equivalente === "no" ? "" : ` · equivale a ${esc(f.factor)} ${esc(b.unidad)}`}</span></div><div class="mut" style="font-size:.76rem">${esc(f.entrega)} · ${esc(f.pago)} · Vigencia: ${esc(f.vigencia || "no indica")}</div></td><td>${EQ[f.equivalente]}</td><td class="num">${soles(f.precioPorBaseCents)}</td><td>${f.stock === null ? "⚠ sin confirmar" : esc(f.stock)}</td><td>${esc(f.decision)}${!f.usada && f.motivo ? `<details class="mut" style="font-size:.76rem"><summary>${f.equivalente === "no" ? "Por qué no es equivalente" : f.equivalente === "si" ? "Por qué es equivalente" : "Por qué es dudosa"}</summary>${esc(f.motivo)}</details>` : ""}</td></tr>`).join("")}</table>`)}
      <p style="margin:8px 0 0"><b>Compra propuesta:</b> ${b.compra.length ? b.compra.map((c) => `${esc(np(c.proveedor))}: ${esc(c.cantidadVenta)} ${esc(c.unidadVenta)} (= ${esc(c.cantidadBase)} ${esc(b.unidad)})`).join(" + ") + " = " + soles(b.subtotalCents) : "⛔ sin oferta equivalente"}${b.motivoReparto ? `<br><span class="mut">${esc(b.motivoReparto)}</span>` : ""}</p></div>`).join("") : '<div class="vacio">Aún no hay nada que comparar. Sube y lee las cotizaciones primero.</div>'}
    ${E.estado.ordenes.length ? `<p class="num"><b>Total propuesto: ${soles(E.estado.ordenes.reduce((a, o) => a + o.subtotalCents, 0))} sin IGV · ${soles(E.estado.totalCents)} con IGV</b></p>` : ""}
    ${(() => { const provs = [...new Set(E.comparativo.flatMap((b) => b.filas.filter((f) => f.usada && f.stock === null).map((f) => f.proveedor)))]; return provs.length ? `<div class="aviso">⚠ El stock de ${provs.map((x) => esc(np(x))).join(" y ")} está <b>sin confirmar</b>: el sistema asume que alcanza. Confírmalo con el proveedor antes de aprobar.<div class="fila">${provs.map((p) => `<button class="btn sm" data-act="copiar-msg" data-p="${esc(p)}">Copiar mensaje para ${esc(np(p))}</button>`).join("")}${S.copiado ? `<span class="mut">${esc(S.copiado)}</span>` : ""}</div></div>` : ""; })()}`,

  ord: () => {
    const ords = E.estado.ordenes, todas = ords.length > 0 && ords.every((o) => o.aprobada);
    const yo = E.usuarios.find((x) => x.id === S.user), rol = yo ? yo.rol : "";
    const banner = E.devolucion ? `<div class="aviso"><b>${esc(E.devolucion.por)} devolvió la solicitud el ${esc(hora(E.devolucion.ts))}:</b> «${esc(E.devolucion.motivo)}»</div>`
      : E.envio && !todas ? `<div class="aviso" style="border-color:var(--acc);background:var(--accbg)"><b>Enviada al Jefe de compras por ${esc(E.envio.por)} el ${esc(hora(E.envio.ts))}.</b> Falta su aprobación.</div>` : "";
    const enviar = rol === "analista" && ords.length > 0 && !todas && !E.estado.provisional && !E.envio
      ? `<div class="fila"><button class="btn p" data-act="enviar">Enviar al Jefe de compras</button><span class="mut">Deja constancia en el historial y le avisa al Jefe en su lista.</span></div>` : "";
    const devolver = rol === "jefe" && ords.length > 0 && !todas
      ? `<div class="card"><h5>¿Algo no te convence?</h5><div class="fila"><input type="text" id="motivo-dev" value="${esc(S.motivoDev)}" placeholder="Motivo de la devolución (obligatorio)" aria-label="Motivo de la devolución" style="flex:2;min-width:220px"><button class="btn" id="btn-devolver" data-act="devolver" ${S.motivoDev.trim().length >= MOTIVO_MIN ? "" : "disabled"}>Devolver al analista</button></div><div class="ayuda">No aprueba nada: devuelve la solicitud con tu motivo y queda registrado.</div></div>` : "";
    return `<h3>Órdenes de compra</h3><p class="mut">Una por proveedor. Ninguna es final sin aprobación humana explícita.</p>
      ${ords.length ? `<p><b>Qué se compra:</b> ${E.items.length} producto(s) a ${ords.length} proveedor(es), por <b>${soles(E.estado.totalCents)}</b> con IGV.</p>` : ""}
      ${banner}${enviar}${ords.length ? ords.map(ordenCard).join("") : '<div class="vacio">Aún no hay órdenes. Se generan solas cuando el sistema termina de leer y comparar las cotizaciones.</div>'}${devolver}`;
  },

  consumo: vistaConsumo,
  his: () => {
    const todos = E.eventos, quienes = [...new Set(todos.map(quienDe))], etapas = ETAPAS.filter(([k]) => todos.some((e) => ETAPA_DE[e.paso] === k));
    const vistos = todos.filter((e) => (!S.hq || quienDe(e) === S.hq) && (!S.he || ETAPA_DE[e.paso] === S.he)).slice().reverse(); // el más reciente primero
    const opt = (v, t, sel) => `<option value="${esc(v)}" ${sel === v ? "selected" : ""}>${esc(t)}</option>`;
    return `<h3>Historial</h3><p class="mut">Quién hizo qué y cuándo: agente, código o persona. El registro solo se agrega, no se edita. Lo más reciente va primero.</p>
    <div class="fila"><label class="mut" for="hq">Quién:</label><select id="hq" data-chg="hq" aria-label="Filtrar por quién">${opt("", "Todos", S.hq)}${quienes.map((k) => opt(k, nombreQuien(k), S.hq)).join("")}</select>
      <label class="mut" for="he">Etapa:</label><select id="he" data-chg="he" aria-label="Filtrar por etapa del proceso">${opt("", "Todas", S.he)}${etapas.map(([k, n]) => opt(k, n, S.he)).join("")}</select>
      <span class="mut">${vistos.length} de ${todos.length} eventos</span>${S.hq || S.he ? '<button class="btn sm" data-act="limpiar-historial">Quitar filtros</button>' : ""}</div>
    ${vistos.length ? vistos.map((e) => `<div class="ev"><b>${esc(e.detalle)}</b><span>${esc(fecha(e.ts))} ${esc(hora(e.ts))} · ${pill(nombreEtapa(e.paso), "gr")} ${pill(ACTOR[e.actor] || e.actor, e.actor === "persona" ? "amb" : e.actor === "agente" ? "az" : "gr")}${e.usuario ? " " + esc(nombreQuien("u:" + e.usuario)) : ""}${e.correo ? ` <button class="btn sm" data-act="vercorreo" data-orden="${esc(e.correo)}">ver correo</button>` : ""}</span></div>`).join("") : '<div class="vacio">Ningún evento coincide con esos filtros.</div>'}`;
  },
};
const TABS_LISTA = [["resumen", "Resumen"], ["cot", "Cotizaciones"], ["eq", "Equivalencias"], ["comp", "Comparativo"], ["ord", "Órdenes"], ["his", "Historial"], ["consumo", "Consumo"]];

function lado() {
  const ords = E.estado.ordenes, todas = ords.length > 0 && ords.every((o) => o.aprobada), n = nDudas();
  return `<h4 style="margin-top:0">Para poder aprobar</h4><ul class="chk">
    <li>${E.documentos.length && E.documentos.every((d) => d.lineas) ? pill("✓", "ok") : pill("·", "gr")} Cotizaciones leídas</li>
    <li>${n ? pill("!", "amb") : E.equivalencias.length ? pill("✓", "ok") : pill("·", "gr")} ${n ? n + " equivalencia(s) dudosa(s) por decidir" : E.equivalencias.length ? "Equivalencias resueltas" : "Equivalencias por proponer"}</li>
    <li>${E.estado.provisional ? pill("·", "gr") : pill("✓", "ok")} Comparativo ${E.estado.provisional ? "(provisional)" : "(definitivo)"}</li>
    <li>${todas ? pill("✓", "ok") : pill("·", "gr")} Aprobación por el Jefe de compras</li></ul>
    <h4>Compra propuesta</h4><p style="margin:0"><b style="font-size:1.25rem">${soles(E.estado.totalCents)}</b><br><span class="mut">IGV incluido · ${ords.length} órdenes</span></p>
    <h4>Responsables</h4><p class="mut" style="margin:0">Lee y propone: <b>asistente IA</b><br>Calcula y genera: <b>el sistema</b><br>Decide y aprueba: <b>personas</b></p>`;
}

function render() {
  const detalle = S.vista === "detalle" && E;
  $("cuerpo").classList.toggle("solo", !detalle);
  for (const id of ["stepper", "tabs", "lado", "volver"]) $(id).hidden = !detalle;
  $("paso").hidden = !detalle;
  $("titulo").textContent = detalle ? `${E.solicitud.id} · ${E.solicitud.titulo}` : S.vista === "nueva" ? "Nueva solicitud" : S.vista === "empresa" ? "Empresa" : S.vista === "proveedores" ? "Proveedores" : S.vista === "dashboard" ? "Dashboard" : S.vista === "configuracion" ? "Configuración" : S.vista === "catalogo" ? "Catálogo de equivalencias" : "Solicitudes de compra";
  $("error").innerHTML = S.error ? `<div class="err">${esc(S.error)}</div>` : "";
  $("menu").innerHTML = (esAdmin() ? `<a class="it ${S.vista === "dashboard" ? "on" : ""}" data-act="dashboard"><span>Dashboard</span></a><a class="it ${S.vista === "configuracion" ? "on" : ""}" data-act="configuracion"><span>Configuración</span></a><a class="it ${S.vista === "empresa" ? "on" : ""}" data-act="empresa"><span>Empresa</span></a><a class="it ${S.vista === "proveedores" ? "on" : ""}" data-act="proveedores"><span>Proveedores</span></a>` : "") + `<a class="it ${S.vista === "lista" || S.vista === "detalle" ? "on" : ""}" data-act="lista"><span>Solicitudes</span><small>${S.lista.length || ""}</small></a><a class="it nuevo ${S.vista === "nueva" ? "on" : ""}" data-act="nueva"><span>＋ Nueva solicitud</span></a><a class="it ${S.vista === "catalogo" ? "on" : ""}" data-act="catalogo"><span>Catálogo</span></a>`;
  const usuarios = E ? E.usuarios : USUARIOS_INICIALES;
  $("usr").innerHTML = usuarios.map((u) => `<option value="${esc(u.id)}" ${u.id === S.user ? "selected" : ""}>${esc(u.nombre)} · ${esc(u.rol === "jefe" ? "Jefe de compras" : u.rol === "admin" ? "Admin" : "Analista de compras")}</option>`).join("");

  if (!detalle) { $("estado").innerHTML = ""; $("pane").innerHTML = S.vista === "nueva" ? vistaNueva() : S.vista === "empresa" ? vistaEmpresa() : S.vista === "proveedores" ? vistaProveedores() : S.vista === "dashboard" ? vistaDashboard() : S.vista === "configuracion" ? vistaConfiguracion() : S.vista === "catalogo" ? vistaCatalogo() : vistaLista(); return; }

  if (S.tab === "consumo" && !esAdmin()) S.tab = "resumen"; // el consumo es solo del administrador
  const ords = E.estado.ordenes;
  $("estado").innerHTML = ords.length && ords.every((o) => o.aprobada) ? pill("Aprobada", "ok") : E.estado.provisional ? pill(E.documentos.length ? "En revisión" : "Sin cotizaciones", "amb") : pill("Lista para aprobar", "az");
  $("stepper").innerHTML = etapas().map((s, i) => `<div class="st ${s.est === "hecho" ? "hecho" : s.est === "act" ? "act" : ""}"><b>${i + 1}. ${esc(s.n)}</b> ${s.est === "hecho" ? pill("listo", "ok") : s.est === "act" ? pill("en curso", "amb") : pill("pendiente", "gr")}<small>${esc(s.quien)}</small></div>`).join("");
  const sig = siguiente();
  $("paso").innerHTML = `<b>Siguiente paso:</b> <span>${esc(sig.texto)}</span>${sig.k !== S.tab ? `<button class="btn p sm" data-act="tab" data-k="${sig.k}">${esc(sig.btn)}</button>` : ""}`;
  $("tabs").innerHTML = TABS_LISTA.filter(([k]) => k !== "consumo" || esAdmin()).map(([k, n]) => `<button class="tab" role="tab" data-act="tab" data-k="${k}" aria-selected="${k === S.tab}">${n}${k === "cot" ? ` (${E.documentos.length})` : k === "ord" ? ` (${ords.length})` : ""}</button>`).join("");
  // Conservar el cursor si la persona está escribiendo un motivo.
  const activo = document.activeElement, tipeando = activo && activo.dataset && activo.dataset.motivo;
  const avisos = (E.estado.avisos || []).map((a) => `<div class="aviso" role="status"><b>${a.codigo === "precio_anomalo" ? "Precio anómalo" : a.codigo === "descarte_masivo" ? "Descarte masivo" : "Respondió el respaldo"}:</b> ${esc(a.detalle)}</div>`).join("");
  $("pane").innerHTML = avisos + TABS[S.tab]() + panelCorreo() + panelDoc();
  $("lado").innerHTML = lado();
  if (tipeando) { const el = document.querySelector(`[data-motivo="${activo.dataset.motivo}"]`); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
}

// ---------- acciones ----------
async function cambiarConfig(ruta, datos, ok) {
  const C = cfgEstado(); S.error = ""; C.msg = "";
  try { S.config = await api(ruta, { ...datos, usuarioId: S.user }); C.msg = ok; } catch (e) { S.error = e.message; }
  render();
}
function moverModelo(tipo, i, paso) {
  const C = cfgEstado(); const o = [...(C.orden[tipo] || S.config.modelos[tipo].orden)];
  const j = i + paso; if (j < 0 || j >= o.length) return;
  [o[i], o[j]] = [o[j], o[i]]; C.orden[tipo] = o; render();
  const b = document.querySelector(`[data-act="${paso < 0 ? "mod-subir" : "mod-bajar"}"][data-tipo="${tipo}"][data-i="${j}"]`); if (b && !b.disabled) b.focus();
}
async function abrir(id, tab) {
  S.sid = id; S.vista = "detalle"; S.origen = null; S.correo = null; S.doc = null; S.f = "todo"; S.hq = ""; S.he = ""; S.error = "";
  try { await cargarEstado(); S.tab = tab || siguiente().k; } catch (e) { S.error = e.message; S.vista = "lista"; S.sid = null; }
  render();
}
async function subir(archivos) {
  await hacer("subir", async () => {
    for (const f of archivos) {
      const m = f.name.match(/_([A-Z])\./);
      const proveedorId = m && E.proveedores.some((p) => p.id === m[1]) ? m[1] : S.provSel;
      await api("/api/documentos", { archivo: f.name, base64: await leerBase64(f), proveedorId });
    }
  });
}
const leerBase64 = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = () => rej(new Error("No se pudo leer " + f.name)); r.readAsDataURL(f); });
async function crearDesdeCsv(f) {
  S.error = "";
  try { const r = await api("/api/solicitudes/csv", { base64: await leerBase64(f), titulo: S.form.titulo.trim() || f.name.replace(/\.csv$/i, ""), usuarioId: S.user }); await cargarLista(); await abrir(r.id, "cot"); }
  catch (e) { S.error = e.message; render(); }
}
const ACCIONES = {
  lista: async () => { S.vista = "lista"; S.sid = null; E = null; S.error = ""; try { await cargarLista(); } catch (e) { S.error = e.message; } render(); },
  empresa: async () => { if (!esAdmin()) return; S.vista = "empresa"; S.sid = null; E = null; S.error = ""; S.empresaMsg = ""; S.empresa = null; render(); try { S.empresa = await api("/api/comprador?usuario=" + encodeURIComponent(S.user)); } catch (e) { S.error = e.message; } render(); },
  dashboard: async () => { if (!esAdmin()) return; S.vista = "dashboard"; S.sid = null; E = null; S.error = ""; S.dashboard = null; render(); try { S.dashboard = await api("/api/dashboard?usuario=" + encodeURIComponent(S.user)); } catch (e) { S.error = e.message; } render(); },
  configuracion: async () => { if (!esAdmin()) return; S.vista = "configuracion"; S.sid = null; E = null; S.error = ""; S.config = null; const C = cfgEstado(); const h = (location.hash.match(/^#config\/(\w+)/) || [])[1]; if (CFG_TABS.some(([k]) => k === h)) C.tab = h; C.msg = ""; render(); try { S.config = await api("/api/configuracion?usuario=" + encodeURIComponent(S.user)); } catch (e) { S.error = e.message; } render(); },
  "cfg-tab": (d) => { const C = cfgEstado(); C.tab = d.k; C.msg = ""; C.confirmar = ""; history.replaceState(null, "", "#config/" + d.k); render(); },
  confirmar: (d) => { cfgEstado().confirmar = d.k; render(); },
  // Modelos: el orden se edita como borrador y se guarda de una vez.
  "mod-subir": (d) => moverModelo(d.tipo, Number(d.i), -1),
  "mod-bajar": (d) => moverModelo(d.tipo, Number(d.i), 1),
  "mod-quitar": (d) => { const C = cfgEstado(); const o = [...(C.orden[d.tipo] || S.config.modelos[d.tipo].orden)]; o.splice(Number(d.i), 1); C.orden[d.tipo] = o; render(); },
  "mod-descartar": (d) => { delete cfgEstado().orden[d.tipo]; render(); },
  "mod-guardar": async (d) => { const C = cfgEstado(); const o = C.orden[d.tipo]; await cambiarConfig("/api/configuracion/parametro", { clave: S.config.modelos[d.tipo].clave, valor: o.join(",") }, o.length ? "✓ Orden guardado. Rige desde el siguiente análisis." : "✓ Volvió al orden automático."); if (!S.error) delete C.orden[d.tipo]; render(); },
  "mod-auto": (d) => cambiarConfig("/api/configuracion/parametro", { clave: S.config.modelos[d.tipo].clave, valor: "" }, "✓ Volvió al orden automático."),
  "editar-modelo": (d) => { cfgEstado().editModelo = d.clave; render(); if (d.clave) { const el = $("mod-" + d.clave); if (el) el.focus(); } },
  "guardar-modelo": async (d) => { await cambiarConfig("/api/configuracion/parametro", { clave: d.clave, valor: $("mod-" + d.clave).value }, "✓ Modelo guardado."); if (!S.error) { cfgEstado().editModelo = ""; render(); } },
  // Parámetros: el porcentaje se guarda como fracción.
  "guardar-param": async (d) => { const p = param(d.clave), el = $("par-" + d.clave); const v = p.tipo === "fraccion" ? String(Number(el.value) / 100) : el.value; const C = cfgEstado(); C.ok = {}; await cambiarConfig("/api/configuracion/parametro", { clave: d.clave, valor: v }, ""); if (!S.error) { C.ok[d.clave] = "✓ Guardado"; render(); } },
  "descartar-param": (d) => { const el = $("par-" + d.clave); el.value = el.dataset.orig; el.closest(".pfila").querySelector(".pacc").hidden = true; },
  "defecto-param": async (d) => { const C = cfgEstado(); C.ok = {}; await cambiarConfig("/api/configuracion/parametro", { clave: d.clave, valor: "" }, ""); if (!S.error) { C.ok[d.clave] = "✓ Volvió al recomendado"; C.msg = C.tab === "modelos" ? "✓ Volvió al modelo recomendado." : ""; render(); } },
  // Llaves
  "abrir-llave": (d) => { const C = cfgEstado(); C.llaveAbierta = d.nombre; C.confirmar = ""; render(); if (d.nombre) $("ll-" + d.nombre).focus(); },
  "guardar-llave": async (d) => { const i = $("ll-" + d.nombre); const v = i.value; i.value = ""; S.prueba = null; await cambiarConfig("/api/configuracion/llave", { nombre: d.nombre, valor: v }, "✓ Llave guardada (cifrada). Usa «Probar» para confirmar que funciona."); if (!S.error) { cfgEstado().llaveAbierta = ""; render(); } },
  "borrar-llave": async (d) => { S.prueba = null; cfgEstado().confirmar = ""; await cambiarConfig("/api/configuracion/llave", { nombre: d.nombre, valor: "" }, "✓ Llave quitada."); },
  "probar-llave": async (d) => { S.error = ""; S.prueba = { proveedor: d.proveedor, ok: true, mensaje: "Probando…" }; render(); try { S.prueba = { proveedor: d.proveedor, ...(await api("/api/configuracion/probar", { proveedor: d.proveedor, usuarioId: S.user })) }; } catch (e) { S.prueba = { proveedor: d.proveedor, ok: false, mensaje: e.message }; } render(); },
  // Instrucciones del asistente
  "cfg-prompt": (d) => { const C = cfgEstado(); C.prompt = d.k; C.vista = null; C.diff = null; C.confirmar = ""; render(); },
  "descartar-prompt": (d) => { const C = cfgEstado(); delete C.borr[d.nombre]; C.nota[d.nombre] = ""; C.vista = null; C.confirmar = ""; render(); },
  "vista-previa": async (d) => { const C = cfgEstado(); S.error = ""; try { C.vista = { nombre: d.nombre, ...(await api("/api/configuracion/prompt/vista-previa", { nombre: d.nombre, componentes: borradorDe(d.nombre), usuarioId: S.user })) }; } catch (e) { S.error = e.message; } render(); },
  "cerrar-vista": () => { cfgEstado().vista = null; render(); },
  "probar-prompt": async (d) => {
    const C = cfgEstado(); S.error = ""; C.probando = d.nombre; C.confirmar = ""; render();
    const snapshot = JSON.stringify(borradorDe(d.nombre));
    try { C.prueba[d.nombre] = { snapshot, ...(await api("/api/configuracion/prompt/probar", { nombre: d.nombre, componentes: borradorDe(d.nombre), usuarioId: S.user })) }; }
    catch (e) { C.prueba[d.nombre] = { error: e.message }; }
    C.probando = ""; render();
  },
  "guardar-prompt": async (d) => {
    const C = cfgEstado(), n = d.nombre, nota = (C.nota[n] || "").trim();
    if (nota.length < 5) { S.error = "Escribe en la nota qué cambiaste y por qué (al menos 5 caracteres)."; render(); $("nota-" + n).focus(); return; }
    const pr = C.prueba[n], probado = pr && !pr.error && pr.snapshot === JSON.stringify(borradorDe(n));
    if (!d.forzar && (!probado || pr.regresion)) { C.confirmar = "activar:" + n; render(); return; }
    C.confirmar = "";
    await cambiarConfig("/api/configuracion/prompt", { nombre: n, componentes: borradorDe(n), nota }, "✓ Versión nueva guardada y activa. Rige desde el siguiente análisis.");
    if (!S.error) { delete C.borr[n]; C.nota[n] = ""; C.vista = null; render(); }
  },
  "activar-prompt": async (d) => { const C = cfgEstado(); await cambiarConfig("/api/configuracion/prompt/activar", { nombre: d.nombre, versionId: d.id ? Number(d.id) : null }, d.id ? "✓ Versión activada." : "✓ Volvió a la recomendada."); if (!S.error) { delete C.borr[d.nombre]; C.diff = null; render(); } },
  "ver-diff": (d) => { const P = promptDe(d.nombre); const v = d.id ? P.versiones.find((x) => x.id === Number(d.id)) : null; cfgEstado().diff = { nombre: d.nombre, comps: v ? v.componentes : P.original, titulo: `Qué cambia de la activa a ${v ? "la versión #" + v.id : "la recomendada"}` }; render(); },
  "cerrar-diff": () => { cfgEstado().diff = null; render(); },
  catalogo: async () => { S.vista = "catalogo"; S.sid = null; E = null; S.error = ""; S.catalogo = null; render(); try { S.catalogo = await api("/api/catalogo"); } catch (e) { S.error = e.message; } render(); },
  proveedores: async () => { if (!esAdmin()) return; S.vista = "proveedores"; S.sid = null; E = null; S.error = ""; S.provMsg = ""; S.provForm = provVacio(); S.proveedores = null; render(); try { S.proveedores = await api("/api/proveedores?usuario=" + encodeURIComponent(S.user)); } catch (e) { S.error = e.message; } render(); },
  "editar-prov": (d) => { const p = S.proveedores.find((x) => x.id === d.id); if (!p) return; S.provForm = { id: p.id, razon_social: p.razon_social, contacto: p.contacto, correo: p.correo, plazo_entrega: p.plazo_entrega, forma_pago: p.forma_pago }; S.provMsg = ""; S.error = ""; render(); },
  "nuevo-prov": () => { S.provForm = provVacio(); S.provMsg = ""; S.error = ""; render(); },
  "guardar-prov": async () => { S.error = ""; S.provMsg = ""; const F = S.provForm, edit = F.id !== null; try { S.proveedores = await api(edit ? "/api/proveedores/actualizar" : "/api/proveedores", { ...F, usuarioId: S.user }); S.provMsg = edit ? `✓ Proveedor ${F.id} actualizado.` : "✓ Proveedor agregado: ya puedes subir sus cotizaciones."; S.provForm = provVacio(); if (E) E = null; } catch (e) { S.error = e.message; } render(); },
  "guardar-empresa": async () => { S.error = ""; S.empresaMsg = ""; try { S.empresa = await api("/api/comprador", { ...S.empresa, usuarioId: S.user }); S.empresaMsg = "✓ Guardado."; } catch (e) { S.error = e.message; } render(); },
  nueva: () => { S.vista = "nueva"; S.error = ""; S.form = { titulo: "", items: [filaVacia()] }; render(); },
  abrir: (d) => abrir(d.id),
  "agregar-fila": () => { S.form.items.push(filaVacia()); render(); },
  "quitar-fila": (d) => { S.form.items.splice(Number(d.i), 1); render(); },
  crear: async () => {
    S.error = "";
    try {
      const items = S.form.items.map((x) => ({ ...x, cantidad: Number(x.cantidad) }));
      const r = await api("/api/solicitudes", { titulo: S.form.titulo, items, usuarioId: S.user });
      await cargarLista(); await abrir(r.id, "cot");
    } catch (e) { S.error = e.message; render(); }
  },
  plantilla: () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["producto,especificacion,cantidad,unidad\nGuantes de nitrilo,Talla M,30,caja\n"], { type: "text/csv" })); a.download = "plantilla_solicitud.csv"; a.click(); URL.revokeObjectURL(a.href); },
  tab: async (d) => {
    S.tab = d.k; if (d.k === "consumo") S.consumo = null;
    render(); window.scrollTo(0, 0);
    if (d.k === "consumo") { try { S.consumo = await api("/api/consumo?" + q() + "&usuario=" + encodeURIComponent(S.user)); } catch (e) { S.error = e.message; } render(); }
  },
  cambiar: (d) => { S.cambiar[d.linea] = true; render(); },
  enviar: () => hacer("enviar", () => api("/api/enviar", { usuarioId: S.user })),
  devolver: () => hacer("devolver", async () => { await api("/api/devolver", { usuarioId: S.user, motivo: S.motivoDev }); S.motivoDev = ""; }),
  "copiar-msg": async (d) => { try { await navigator.clipboard.writeText(mensajeStock(d.p)); S.copiado = `Mensaje para ${d.p} copiado: pégalo en WhatsApp o en un correo.`; } catch { S.copiado = "No se pudo copiar automáticamente."; } render(); },
  filtro: (d) => { S.f = d.f; render(); },
  vercorreo: async (d) => {
    S.error = "";
    try {
      const r = await fetch(`/orden/${encodeURIComponent(d.orden)}.eml?${q()}`, { headers: { "X-Token": TOKEN } });
      const texto = await r.text();
      if (!r.ok) throw new Error((() => { try { return JSON.parse(texto).error; } catch { return `Error ${r.status}`; } })());
      const o = E.estado.ordenes.find((x) => x.codigo === d.orden);
      S.doc = null; S.correo = { codigo: d.orden, numero: o ? o.numero : d.orden, texto };
    } catch (e) { S.error = e.message; }
    render();
  },
  verdoc: async (d) => {
    S.error = "";
    const enPestana = !(d.formato === "csv" || d.formato === "txt");
    const w = enPestana ? window.open("", "_blank") : null; // se abre ya (con el clic) para que el navegador no lo bloquee
    try {
      const r = await fetch(`/api/documento?${q()}&id=${encodeURIComponent(d.id)}&ver=1`, { headers: { "X-Token": TOKEN } });
      if (!r.ok) throw new Error(`Error ${r.status}`);
      if (enPestana) {
        const tipo = r.headers.get("content-type") || "";
        if (/octet-stream/.test(tipo)) throw new Error("Este formato no se puede mostrar: usa Descargar");
        const url = URL.createObjectURL(await r.blob());
        if (w) w.location.href = url; setTimeout(() => URL.revokeObjectURL(url), 60000);
        return;
      }
      S.correo = null; S.doc = { id: d.id, nombre: d.nombre, texto: await r.text() };
    } catch (e) { if (w) w.close(); S.error = e.message; }
    render();
  },
  "cerrar-doc": () => { S.doc = null; render(); },
  "cerrar-correo": () => { S.correo = null; render(); },
  "bajar-correo": () => {
    const c = S.correo; if (!c) return;
    const url = URL.createObjectURL(new Blob([c.texto], { type: "message/rfc822" }));
    const a = document.createElement("a"); a.href = url; a.download = `${c.numero}.eml`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  "limpiar-historial": () => { S.hq = ""; S.he = ""; render(); },
  bajardoc: (d) => bajarDocumento(d.id, d.nombre),
  ejemplo: () => hacer("ejemplo", () => api("/api/ejemplo", {})),
  analizar: () => hacer("analizar", async () => { await api("/api/analizar", {}); await cargarEstado(); S.tab = siguiente().k; }),
  decidir: async (d) => {
    await hacer("decidir", () => api("/api/decidir", { lineaId: Number(d.linea), veredicto: d.v, usuarioId: S.user, motivo: S.motivo[d.linea] || undefined }));
    if (!S.error) { delete S.cambiar[d.linea]; if (E && E.estado.dudas.length === 0) { S.tab = siguiente().k; render(); window.scrollTo(0, 0); } else render(); }
  },
  aprobar: (d) => hacer("aprobar", () => api("/api/aprobar", { ordenCodigo: d.orden, usuarioId: S.user, conformidad: !!S.chk[d.orden] })),
  origen: async (d) => { try { S.origen = await api(`/api/origen?linea=${encodeURIComponent(d.linea)}&${q()}`); } catch (e) { S.error = e.message; } render(); },
  "cerrar-origen": () => { S.origen = null; render(); },
  descargar: async (d) => {
    try {
      const md = await api(`/orden/${encodeURIComponent(d.orden)}.md?${q()}`);
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" })); a.download = `${E.solicitud.id}-${d.orden}.md`; a.click(); URL.revokeObjectURL(a.href);
    } catch (e) { S.error = e.message; render(); }
  },
  imprimir: (d) => { S.imprimir = d.orden; render(); window.print(); S.imprimir = ""; render(); },
};
/** Descarga el original guardado (con el token en la cabecera, por eso no es un simple enlace). */
async function bajarDocumento(id, nombre) {
  try {
    const r = await fetch(`/api/documento?${q()}&id=${encodeURIComponent(id)}`, { headers: { "X-Token": TOKEN } });
    if (!r.ok) throw new Error(`Error ${r.status}`);
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a"); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) { S.error = "No se pudo descargar el archivo: " + e.message; render(); }
}
document.addEventListener("click", (e) => { const el = e.target.closest("[data-act]"); if (el && ACCIONES[el.dataset.act]) { if (el.tagName === "TR" && e.target.closest("button")) return; ACCIONES[el.dataset.act](el.dataset); } });
document.addEventListener("change", (e) => {
  const t = e.target, k = t.dataset && t.dataset.chg;
  if (k === "usuario" || t.id === "usr") {
    S.user = t.value;
    if (["empresa", "proveedores", "dashboard", "configuracion"].includes(S.vista) && !esAdmin()) { ACCIONES.lista(); return; }
    if (S.tab === "consumo" && !esAdmin()) S.tab = "resumen"; // el consumo es solo del administrador
    render();
  }
  else if (k === "mod-agregar" && t.value) { const C = cfgEstado(); C.orden[t.dataset.tipo] = [...(C.orden[t.dataset.tipo] || S.config.modelos[t.dataset.tipo].orden), t.value]; render(); }
  else if (k === "conformidad") { S.chk[t.dataset.orden] = t.checked; render(); }
  else if (k === "proveedor-sel") { S.provSel = t.value; }
  else if (k === "hq") { S.hq = t.value; render(); }
  else if (k === "he") { S.he = t.value; render(); }
  else if (t.id === "archivos") { subir([...t.files]); t.value = ""; }
  else if (t.id === "csvSolicitud") { const f = t.files[0]; t.value = ""; if (f) crearDesdeCsv(f); }
});
document.addEventListener("input", (e) => {
  const t = e.target, d = t.dataset || {};
  if (d.motivo) {
    S.motivo[d.motivo] = t.value;
    // Los botones de decidir se habilitan al escribir un motivo, sin volver a dibujar (así no se pierde el cursor).
    document.querySelectorAll(`[data-act="decidir"][data-linea="${d.motivo}"]`).forEach((b) => { b.disabled = !motivoOk(d.motivo); });
  } else if (t.id === "motivo-dev") { S.motivoDev = t.value; const b = document.getElementById("btn-devolver"); if (b) b.disabled = t.value.trim().length < MOTIVO_MIN; }
  else if (d.form === "titulo") S.form.titulo = t.value;
  else if (d.form === "item") S.form.items[Number(d.i)][d.c] = t.value;
  else if (d.form === "cat") { S.catFiltro = t.value; render(); const el = $("cat-f"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
  else if (d.form === "pcomp") {
    // Instrucciones: se guarda el borrador sin volver a dibujar (no se pierde el cursor) y se actualizan contador y marcas.
    borradorDe(d.nombre)[d.c] = t.value;
    const def = S.config.componentes.find((c) => c.clave === d.c), cont = $("cont-" + d.c);
    if (cont) cont.textContent = `${t.value.length} / ${def.max} caracteres${def.min ? ` · mínimo ${def.min}` : ""}`;
    const m = t.closest("details").querySelector(`[data-mod="${d.c}"]`); if (m) m.hidden = t.value.trim() === (promptDe(d.nombre).componentes[d.c] || "").trim();
    const hay = cambiado(d.nombre); const barra = $("barra-" + d.nombre);
    if (barra) { barra.classList.toggle("con-cambios", hay); $("estado-" + d.nombre).textContent = hay ? "Hay cambios sin guardar" : "Sin cambios"; barra.querySelectorAll("[data-cambio]").forEach((b) => { b.disabled = !hay; }); }
  }
  else if (d.form === "nota") cfgEstado().nota[d.nombre] = t.value;
  else if (d.form === "par") { const fila = t.closest(".pfila"); fila.querySelector(".pacc").hidden = t.value === d.orig; cfgEstado().ok = {}; }
  else if (d.form === "prov") { S.provForm[d.c] = t.value; S.provMsg = ""; }
  else if (d.form === "comp") { S.empresa[d.c] = t.value; S.empresaMsg = ""; }
});
document.addEventListener("toggle", (e) => { const d = e.target.dataset && e.target.dataset.comp; if (d) cfgEstado().abiertos[d] = e.target.open; }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.form === "par") { const b = e.target.closest(".pfila").querySelector('[data-act="guardar-param"]'); if (b) b.click(); } });
document.addEventListener("dragover", (e) => { if (e.target.closest && e.target.closest("#zona")) e.preventDefault(); });
document.addEventListener("drop", (e) => { if (e.target.closest && e.target.closest("#zona")) { e.preventDefault(); subir([...e.dataTransfer.files]); } });

cargarLista().then(render).catch((e) => { S.error = e.message; render(); });
