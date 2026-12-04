import { armarPrompt, COMPONENTES, componentesDeVersion, fijarPrompts, huellaPrompt, textosEnviables, partesDelPrompt, PROMPTS_EDITABLES, validarComponentes, type Componentes, type NombrePrompt } from "../agente/index.js";
import { ejecutar, enTransaccion, evento, todos, uno, type Db } from "../db/db.js";
import { esAdmin } from "./comprador.js";
import { definidaEnEntorno, ponerDesdePanel, ponerLlaveDesdePanel } from "./entorno-panel.js";
import { llavesDescifradas, LLAVES } from "./llaves.js";

/**
 * Configuración que el administrador cambia desde el panel, sin tocar código (D30).
 * Precedencia: si la variable está definida en el entorno (o en .env), el entorno manda; si no, el valor del panel;
 * si no, el valor por defecto. Solo se pueden cambiar los parámetros de esta lista: las URL de los proveedores quedan
 * fuera a propósito (cambiarlas podría mandar las claves a otro servidor).
 */
type Grupo = "modelos" | "avisos" | "avanzado";
type Tipo = "lista" | "modelo" | "fraccion" | "segundos";
interface Parametro { clave: string; titulo: string; descripcion: string; defecto: string; validar: (v: string) => string; grupo: Grupo; tipo: Tipo; proveedor?: string }

export const PROVEEDORES_TEXTO = ["deepseek", "groq", "gemini"];
export const PROVEEDORES_VISION = ["gemini", "groq"];

function listaDe(permitidos: string[]) {
  return (v: string) => {
    const xs = v.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (xs.length === 0) throw new Error("Indica al menos un proveedor");
    for (const x of xs) if (!permitidos.includes(x)) throw new Error(`Proveedor desconocido: «${x}» (usa ${permitidos.join(", ")})`);
    if (new Set(xs).size !== xs.length) throw new Error("Hay un proveedor repetido");
    return xs.join(",");
  };
}
const modelo = (v: string) => {
  const t = v.trim();
  if (!/^[A-Za-z0-9._:/-]{1,80}$/.test(t)) throw new Error("No parece un nombre de modelo (letras, números, punto, guion, dos puntos o barra; máximo 80)");
  return t;
};
const fraccion = (v: string) => {
  const n = Number(v.trim().replace(",", "."));
  if (!Number.isFinite(n) || n <= 0 || n > 1) throw new Error("Debe ser un número entre 0 y 1 (por ejemplo 0.5)");
  return String(n);
};
const segundos = (v: string) => {
  const n = Number(v.trim());
  if (!Number.isInteger(n) || n < 5 || n > 300) throw new Error("Debe ser un número entero de segundos entre 5 y 300");
  return String(n);
};

export const PARAMETROS: Parametro[] = [
  { clave: "LLM", grupo: "modelos", tipo: "lista", titulo: "Modelos de texto, en orden de respaldo", descripcion: "Si el primero falla, responde el siguiente. Vacío: se arma solo con las llaves que haya (DeepSeek → Groq → Gemini).", defecto: "", validar: listaDe(PROVEEDORES_TEXTO) },
  { clave: "LLM_VISION", grupo: "modelos", tipo: "lista", titulo: "Modelos de visión, en orden de respaldo", descripcion: "Quién lee las cotizaciones en imagen. Vacío: Gemini y luego Groq, según sus llaves.", defecto: "", validar: listaDe(PROVEEDORES_VISION) },
  { clave: "DEEPSEEK_MODEL", grupo: "modelos", tipo: "modelo", proveedor: "deepseek", titulo: "Modelo de DeepSeek", descripcion: "Nombre del modelo en la API de DeepSeek.", defecto: "deepseek-flash", validar: modelo },
  { clave: "GROQ_MODEL", grupo: "modelos", tipo: "modelo", proveedor: "groq", titulo: "Modelo de texto de Groq", descripcion: "Nombre del modelo de texto en Groq.", defecto: "openai/gpt-oss-120b", validar: modelo },
  { clave: "GROQ_VISION_MODEL", grupo: "modelos", tipo: "modelo", proveedor: "groq-vision", titulo: "Modelo de visión de Groq", descripcion: "Respaldo para leer imágenes.", defecto: "qwen/qwen3.8-27b", validar: modelo },
  { clave: "GEMINI_MODEL", grupo: "modelos", tipo: "modelo", proveedor: "gemini", titulo: "Modelo de Google Gemini", descripcion: "Lee imágenes y es el último respaldo de texto.", defecto: "gemini-flash-lite-latest", validar: modelo },
  { clave: "UMBRAL_PRECIO_ANOMALO", grupo: "avisos", tipo: "fraccion", titulo: "Precio sospechosamente bajo", descripcion: "Una oferta por debajo de este porcentaje del precio típico de las demás no entra a la compra y se avisa.", defecto: "0.5", validar: fraccion },
  { clave: "UMBRAL_DESCARTE_MASIVO", grupo: "avisos", tipo: "fraccion", titulo: "Demasiadas líneas descartadas", descripcion: "Si el asistente descarta o deja en duda este porcentaje de las líneas o más, se avisa para revisar.", defecto: "0.4", validar: fraccion },
  { clave: "GEMINI_TIMEOUT_S", grupo: "avanzado", tipo: "segundos", titulo: "Tiempo máximo de espera de Google Gemini", descripcion: "Pasado este tiempo, se prueba el siguiente modelo.", defecto: "60", validar: segundos },
];


function exigirAdmin(db: Db, usuarioId: string) {
  if (!esAdmin(db, usuarioId)) throw new Error("Solo el administrador puede cambiar la configuración");
}

export interface ParametroVisible { clave: string; titulo: string; descripcion: string; grupo: Grupo; tipo: Tipo; proveedor: string | null; valor: string; defecto: string; origen: "entorno" | "panel" | "defecto"; actualizadoPor: string | null; actualizadoEn: string | null }
export interface VersionPrompt { id: number; huella: string; componentes: Componentes; nota: string | null; creadoPor: string; creadoEn: string }
export interface PromptVisible { nombre: NombrePrompt; titulo: string; descripcion: string; original: Componentes; componentes: Componentes; huellaOriginal: string; partesSistema: { clave: string; titulo: string; texto: string }[]; activaId: number | null; versiones: VersionPrompt[] }
/** Una lista de modelos en orden de respaldo: la personalizada o, si no hay, la automática (los que tienen llave). */
export interface ListaModelos { clave: "LLM" | "LLM_VISION"; permitidos: string[]; orden: string[]; automatico: boolean; fijado: boolean; conLlave: string[] }

const VAR_LLAVE: Record<string, string> = { deepseek: "DEEPSEEK_API_KEY", groq: "GROQ_API_KEY", gemini: "GEMINI_API_KEY" };
const tieneLlave = (p: string) => Boolean(process.env[VAR_LLAVE[p]!]?.trim());
/**
 * Huella que se muestra y se guarda en `prompt_version` (D33): la del primer texto que se envía con esos componentes,
 * es decir, el de equivalencias o el de extracción del proveedor A. Las variantes B, C y visión tienen su propia huella
 * en `prompt_enviado`, enlazada a la misma versión por `version_id`.
 */
const huellaDe = (nombre: NombrePrompt, c: Componentes) => huellaPrompt(textosEnviables(nombre, c)[0]!.texto);

export function listarConfiguracion(db: Db): { parametros: ParametroVisible[]; prompts: PromptVisible[]; modelos: { texto: ListaModelos; vision: ListaModelos }; componentes: typeof COMPONENTES } {
  const guardados = new Map(todos<{ clave: string; valor: string; nombre: string; actualizado_en: string }>(db,
    "SELECT p.clave, p.valor, u.nombre, p.actualizado_en FROM parametro p JOIN usuario u ON u.id=p.actualizado_por").map((r) => [r.clave, r]));
  const parametros = PARAMETROS.map((p): ParametroVisible => {
    const g = guardados.get(p.clave);
    const origen = definidaEnEntorno(p.clave) ? "entorno" : g ? "panel" : "defecto";
    const valor = origen === "entorno" ? process.env[p.clave]!.trim() : g ? g.valor : p.defecto;
    return { clave: p.clave, titulo: p.titulo, descripcion: p.descripcion, grupo: p.grupo, tipo: p.tipo, proveedor: p.proveedor ?? null, valor, defecto: p.defecto, origen, actualizadoPor: g?.nombre ?? null, actualizadoEn: g?.actualizado_en ?? null };
  });
  const prompts = (Object.keys(PROMPTS_EDITABLES) as NombrePrompt[]).map((nombre): PromptVisible => {
    const activa = uno<{ version_id: number | null }>(db, "SELECT version_id FROM prompt_activo WHERE nombre=?", nombre);
    const versiones = todos<{ id: number; huella: string; texto: string; nota: string | null; nombre_u: string; creado_en: string }>(db,
      "SELECT v.id, v.huella, v.texto, v.nota, u.nombre nombre_u, v.creado_en FROM prompt_version v JOIN usuario u ON u.id=v.creado_por WHERE v.nombre=? ORDER BY v.id DESC", nombre)
      .map((v): VersionPrompt => ({ id: v.id, huella: v.huella, componentes: componentesDeVersion(nombre, v.texto), nota: v.nota, creadoPor: v.nombre_u, creadoEn: v.creado_en }));
    const activaId = activa?.version_id ?? null;
    const p = PROMPTS_EDITABLES[nombre];
    return { nombre, titulo: p.titulo, descripcion: p.descripcion, original: p.original, huellaOriginal: huellaDe(nombre, p.original),
      partesSistema: partesDelPrompt(nombre).filter((x) => x.tipo === "sistema").map(({ clave, titulo, texto }) => ({ clave, titulo, texto })),
      componentes: versiones.find((v) => v.id === activaId)?.componentes ?? p.original, activaId, versiones };
  });
  const lista = (clave: "LLM" | "LLM_VISION", permitidos: string[]): ListaModelos => {
    const p = parametros.find((x) => x.clave === clave)!;
    const conLlave = permitidos.filter(tieneLlave);
    const personal = p.valor.split(",").map((x) => x.trim()).filter(Boolean);
    return { clave, permitidos, conLlave, fijado: p.origen === "entorno", automatico: personal.length === 0, orden: personal.length ? personal : conLlave };
  };
  return { parametros, prompts, modelos: { texto: lista("LLM", PROVEEDORES_TEXTO), vision: lista("LLM_VISION", PROVEEDORES_VISION) }, componentes: COMPONENTES };
}

/** Guarda (o, con valor null o vacío, quita) un parámetro. Valida el valor y no permite pisar lo que fija el entorno. */
export function guardarParametro(db: Db, a: { clave: string; valor: string | null; usuarioId: string }): void {
  exigirAdmin(db, a.usuarioId);
  const p = PARAMETROS.find((x) => x.clave === a.clave);
  if (!p) throw new Error(`«${a.clave}» no se configura desde el panel`);
  if (definidaEnEntorno(p.clave)) throw new Error(`«${p.titulo}» está fijado en el entorno del servidor (.env): para cambiarlo desde aquí, quítalo de allí`);
  const crudo = (a.valor ?? "").trim();
  if (!crudo) { ejecutar(db, "DELETE FROM parametro WHERE clave=?", p.clave); return; }
  const valor = p.validar(crudo);
  ejecutar(db, "INSERT OR REPLACE INTO parametro(clave, valor, actualizado_por, actualizado_en) VALUES (?,?,?,?)", p.clave, valor, a.usuarioId, new Date().toISOString());
}

const exigirPrompt = (nombre: string): void => { if (!Object.hasOwn(PROMPTS_EDITABLES, nombre)) throw new Error(`No existe el prompt «${nombre}»`); };

/** El prompt armado por partes, para la vista previa de un borrador (no guarda nada). */
export function vistaPreviaPrompt(nombre: string, componentes: unknown) {
  exigirPrompt(nombre);
  const c = validarComponentes(componentes);
  const partes = partesDelPrompt(nombre as NombrePrompt, c);
  const texto = armarPrompt(nombre as NombrePrompt, c);
  return { partes, caracteres: texto.length, tokensAprox: Math.ceil(texto.length / 4), huella: huellaDe(nombre as NombrePrompt, c) };
}

/**
 * Guarda una versión nueva de las instrucciones (sus componentes editables) y la deja activa. La nota de cambio es
 * obligatoria: dice por qué cambió, para quien revise el historial (D32). La huella es la del prompt armado completo.
 */
export function guardarPrompt(db: Db, a: { nombre: NombrePrompt; componentes: unknown; nota: string; usuarioId: string }): { id: number } {
  exigirAdmin(db, a.usuarioId);
  exigirPrompt(a.nombre);
  const c = validarComponentes(a.componentes);
  const nota = (a.nota ?? "").trim();
  if (nota.length < 5) throw new Error("Escribe en la nota qué cambiaste y por qué (al menos 5 caracteres)");
  if (nota.length > 300) throw new Error("La nota no puede superar 300 caracteres");
  return enTransaccion(db, () => {
    const ahora = new Date().toISOString();
    const huella = huellaDe(a.nombre, c);
    const r = ejecutar(db, "INSERT INTO prompt_version(nombre, texto, huella, nota, creado_por, creado_en) VALUES (?,?,?,?,?,?)",
      a.nombre, JSON.stringify(c), huella, nota, a.usuarioId, ahora);
    const id = Number(r.lastInsertRowid);
    ejecutar(db, "INSERT OR REPLACE INTO prompt_activo(nombre, version_id, cambiado_por, cambiado_en) VALUES (?,?,?,?)", a.nombre, id, a.usuarioId, ahora);
    eventoPrompt(db, a.usuarioId, `guardó la versión #${id} de «${PROMPTS_EDITABLES[a.nombre].titulo}» y quedó activa: «${nota}»`, huella);
    return { id };
  });
}

/** Activa una versión guardada, o el original del código con versionId null. */
export function activarPrompt(db: Db, a: { nombre: NombrePrompt; versionId: number | null; usuarioId: string }): void {
  exigirAdmin(db, a.usuarioId);
  exigirPrompt(a.nombre);
  if (a.versionId !== null && !Number.isInteger(a.versionId)) throw new Error("No existe esa versión de este prompt");
  const version = a.versionId === null ? null : uno<{ huella: string }>(db, "SELECT huella FROM prompt_version WHERE id=? AND nombre=?", a.versionId, a.nombre);
  if (a.versionId !== null && !version) throw new Error("No existe esa versión de este prompt");
  const titulo = PROMPTS_EDITABLES[a.nombre].titulo;
  enTransaccion(db, () => {
    ejecutar(db, "INSERT OR REPLACE INTO prompt_activo(nombre, version_id, cambiado_por, cambiado_en) VALUES (?,?,?,?)", a.nombre, a.versionId, a.usuarioId, new Date().toISOString());
    if (version) eventoPrompt(db, a.usuarioId, `activó la versión #${a.versionId} de «${titulo}»`, version.huella);
    else eventoPrompt(db, a.usuarioId, `volvió a la versión recomendada de «${titulo}»`, huellaDe(a.nombre, PROMPTS_EDITABLES[a.nombre].original));
  });
}

/**
 * Los cambios de instrucciones van al historial (D33): `prompt_activo` solo guarda el estado actual, el evento deja
 * quién cambió qué y cuándo, con la huella de lo que quedó activo. No pertenecen a una solicitud: llevan `SIN_SOLICITUD`.
 */
export const SIN_SOLICITUD = "CONFIGURACION";
function eventoPrompt(db: Db, usuarioId: string, accion: string, huella: string): void {
  const nombre = uno<{ nombre: string }>(db, "SELECT nombre FROM usuario WHERE id=?", usuarioId)?.nombre ?? usuarioId;
  evento(db, { solicitud: SIN_SOLICITUD, actor: "persona", usuario: usuarioId, paso: "configuracion", detalle: `${nombre} ${accion} (huella ${huella})`, salida: huella });
}

/**
 * Deja vigente lo guardado: los parámetros pasan al entorno del proceso (sin pisar lo que fijó el entorno) y las reglas
 * activas pasan al agente. Se llama al arrancar y después de cada cambio. Afecta al agente que corre en este proceso;
 * un agente remoto (AGENTE_URL) se configura en su propia máquina.
 */
export function aplicarConfiguracion(db: Db): void {
  const guardados = new Map(todos<{ clave: string; valor: string }>(db, "SELECT clave, valor FROM parametro").map((r) => [r.clave, r.valor]));
  for (const p of PARAMETROS) ponerDesdePanel(p.clave, guardados.get(p.clave));
  // Las llaves cifradas del panel (D31) mandan sobre las del .env; si no se pueden descifrar, rige la del servidor.
  const llaves = llavesDescifradas(db);
  for (const l of LLAVES) ponerLlaveDesdePanel(l.nombre, llaves.get(l.nombre));
  const activos: Partial<Record<NombrePrompt, Componentes>> = {};
  for (const r of todos<{ nombre: NombrePrompt; texto: string }>(db,
    "SELECT a.nombre, v.texto FROM prompt_activo a JOIN prompt_version v ON v.id=a.version_id")) activos[r.nombre] = componentesDeVersion(r.nombre, r.texto);
  fijarPrompts(activos);
}
