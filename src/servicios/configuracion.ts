import { createHash } from "node:crypto";
import { fijarPrompts, PROMPTS_EDITABLES, type NombrePrompt } from "../agente/index.js";
import { ejecutar, enTransaccion, todos, uno, type Db } from "../db/db.js";
import { esAdmin } from "./comprador.js";
import { definidaEnEntorno, ponerDesdePanel } from "./entorno-panel.js";
import { llavesDescifradas, LLAVES } from "./llaves.js";

/**
 * Configuración que el administrador cambia desde el panel, sin tocar código (D30).
 * Precedencia: si la variable está definida en el entorno (o en .env), el entorno manda; si no, el valor del panel;
 * si no, el valor por defecto. Solo se pueden cambiar los parámetros de esta lista: las URL de los proveedores quedan
 * fuera a propósito (cambiarlas podría mandar las claves a otro servidor).
 */
interface Parametro { clave: string; titulo: string; descripcion: string; defecto: string; validar: (v: string) => string }

const PROVEEDORES_TEXTO = ["deepseek", "groq", "gemini"];
const PROVEEDORES_VISION = ["gemini", "groq"];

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
  { clave: "LLM", titulo: "Modelos de texto, en orden de respaldo", descripcion: "Si el primero falla, responde el siguiente. Vacío: se arma solo con las claves que haya (DeepSeek → Groq → Gemini).", defecto: "", validar: listaDe(PROVEEDORES_TEXTO) },
  { clave: "LLM_VISION", titulo: "Modelos de visión, en orden de respaldo", descripcion: "Quién lee las cotizaciones en imagen. Vacío: Gemini y luego Groq, según sus claves.", defecto: "", validar: listaDe(PROVEEDORES_VISION) },
  { clave: "DEEPSEEK_MODEL", titulo: "Modelo de DeepSeek", descripcion: "Nombre del modelo en la API de DeepSeek.", defecto: "deepseek-flash", validar: modelo },
  { clave: "GROQ_MODEL", titulo: "Modelo de texto de Groq", descripcion: "Nombre del modelo de texto en Groq.", defecto: "openai/gpt-oss-120b", validar: modelo },
  { clave: "GROQ_VISION_MODEL", titulo: "Modelo de visión de Groq", descripcion: "Respaldo para leer imágenes.", defecto: "qwen/qwen3.8-27b", validar: modelo },
  { clave: "GEMINI_MODEL", titulo: "Modelo de Gemini", descripcion: "Lee imágenes y es el último respaldo de texto.", defecto: "gemini-flash-lite-latest", validar: modelo },
  { clave: "GEMINI_TIMEOUT_S", titulo: "Tiempo máximo de Gemini (segundos)", descripcion: "Pasado este tiempo, se prueba el siguiente proveedor.", defecto: "60", validar: segundos },
  { clave: "UMBRAL_PRECIO_ANOMALO", titulo: "Umbral de precio anómalo", descripcion: "Una oferta por debajo de esta fracción de la mediana de las demás no entra a la compra y se avisa.", defecto: "0.5", validar: fraccion },
  { clave: "UMBRAL_DESCARTE_MASIVO", titulo: "Umbral de descarte masivo", descripcion: "Si el agente descarta o deja en duda esta fracción de las líneas o más, se avisa.", defecto: "0.4", validar: fraccion },
];


function exigirAdmin(db: Db, usuarioId: string) {
  if (!esAdmin(db, usuarioId)) throw new Error("Solo el administrador puede cambiar la configuración");
}

export interface ParametroVisible { clave: string; titulo: string; descripcion: string; valor: string; defecto: string; origen: "entorno" | "panel" | "defecto"; actualizadoPor: string | null; actualizadoEn: string | null }
export interface VersionPrompt { id: number; huella: string; texto: string; creadoPor: string; creadoEn: string }
export interface PromptVisible { nombre: NombrePrompt; titulo: string; descripcion: string; original: string; texto: string; activaId: number | null; versiones: VersionPrompt[] }

export function listarConfiguracion(db: Db): { parametros: ParametroVisible[]; prompts: PromptVisible[] } {
  const guardados = new Map(todos<{ clave: string; valor: string; nombre: string; actualizado_en: string }>(db,
    "SELECT p.clave, p.valor, u.nombre, p.actualizado_en FROM parametro p JOIN usuario u ON u.id=p.actualizado_por").map((r) => [r.clave, r]));
  const parametros = PARAMETROS.map((p): ParametroVisible => {
    const g = guardados.get(p.clave);
    const origen = definidaEnEntorno(p.clave) ? "entorno" : g ? "panel" : "defecto";
    const valor = origen === "entorno" ? process.env[p.clave]!.trim() : g ? g.valor : p.defecto;
    return { clave: p.clave, titulo: p.titulo, descripcion: p.descripcion, valor, defecto: p.defecto, origen, actualizadoPor: g?.nombre ?? null, actualizadoEn: g?.actualizado_en ?? null };
  });
  const prompts = (Object.keys(PROMPTS_EDITABLES) as NombrePrompt[]).map((nombre): PromptVisible => {
    const activa = uno<{ version_id: number | null }>(db, "SELECT version_id FROM prompt_activo WHERE nombre=?", nombre);
    const versiones = todos<{ id: number; huella: string; texto: string; nombre_u: string; creado_en: string }>(db,
      "SELECT v.id, v.huella, v.texto, u.nombre nombre_u, v.creado_en FROM prompt_version v JOIN usuario u ON u.id=v.creado_por WHERE v.nombre=? ORDER BY v.id DESC", nombre)
      .map((v) => ({ id: v.id, huella: v.huella, texto: v.texto, creadoPor: v.nombre_u, creadoEn: v.creado_en }));
    const activaId = activa?.version_id ?? null;
    const p = PROMPTS_EDITABLES[nombre];
    return { nombre, titulo: p.titulo, descripcion: p.descripcion, original: p.original, texto: versiones.find((v) => v.id === activaId)?.texto ?? p.original, activaId, versiones };
  });
  return { parametros, prompts };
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

function validarPrompt(nombre: string, texto: string): asserts nombre is NombrePrompt {
  if (!Object.hasOwn(PROMPTS_EDITABLES, nombre)) throw new Error(`No existe el prompt «${nombre}»`);
  if (texto.length < 40) throw new Error("Las reglas deben tener al menos 40 caracteres");
  if (texto.length > 8000) throw new Error("Las reglas no pueden superar 8000 caracteres");
  // Se revisa sobre el texto normalizado: el modelo lee igual «＜/cotizacion＞» (ancho completo) o con invisibles en medio.
  const normal = texto.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, "");
  if (/<\s*\/?\s*cotizacion/i.test(normal)) throw new Error("Las reglas no pueden contener la etiqueta <cotizacion>: es la que separa los datos del proveedor");
}

/** Guarda una versión nueva de las reglas de un prompt y la deja activa. */
export function guardarPrompt(db: Db, a: { nombre: NombrePrompt; texto: string; usuarioId: string }): { id: number } {
  exigirAdmin(db, a.usuarioId);
  const texto = a.texto.replace(/\r\n/g, "\n").trim();
  validarPrompt(a.nombre, texto);
  return enTransaccion(db, () => {
    const ahora = new Date().toISOString();
    const r = ejecutar(db, "INSERT INTO prompt_version(nombre, texto, huella, creado_por, creado_en) VALUES (?,?,?,?,?)",
      a.nombre, texto, createHash("sha256").update(texto).digest("hex").slice(0, 12), a.usuarioId, ahora);
    const id = Number(r.lastInsertRowid);
    ejecutar(db, "INSERT OR REPLACE INTO prompt_activo(nombre, version_id, cambiado_por, cambiado_en) VALUES (?,?,?,?)", a.nombre, id, a.usuarioId, ahora);
    return { id };
  });
}

/** Activa una versión guardada, o el original del código con versionId null. */
export function activarPrompt(db: Db, a: { nombre: NombrePrompt; versionId: number | null; usuarioId: string }): void {
  exigirAdmin(db, a.usuarioId);
  if (!Object.hasOwn(PROMPTS_EDITABLES, a.nombre)) throw new Error(`No existe el prompt «${a.nombre}»`);
  if (a.versionId !== null && !Number.isInteger(a.versionId)) throw new Error("No existe esa versión de este prompt");
  if (a.versionId !== null && !uno(db, "SELECT 1 FROM prompt_version WHERE id=? AND nombre=?", a.versionId, a.nombre)) throw new Error("No existe esa versión de este prompt");
  ejecutar(db, "INSERT OR REPLACE INTO prompt_activo(nombre, version_id, cambiado_por, cambiado_en) VALUES (?,?,?,?)", a.nombre, a.versionId, a.usuarioId, new Date().toISOString());
}

/**
 * Deja vigente lo guardado: los parámetros pasan al entorno del proceso (sin pisar lo que fijó el entorno) y las reglas
 * activas pasan al agente. Se llama al arrancar y después de cada cambio. Afecta al agente que corre en este proceso;
 * un agente remoto (AGENTE_URL) se configura en su propia máquina.
 */
export function aplicarConfiguracion(db: Db): void {
  const guardados = new Map(todos<{ clave: string; valor: string }>(db, "SELECT clave, valor FROM parametro").map((r) => [r.clave, r.valor]));
  for (const p of PARAMETROS) ponerDesdePanel(p.clave, guardados.get(p.clave));
  // Las llaves cifradas del panel (D31): si no se pueden descifrar, simplemente no se aplican.
  const llaves = llavesDescifradas(db);
  for (const l of LLAVES) ponerDesdePanel(l.nombre, llaves.get(l.nombre));
  const activos: Partial<Record<NombrePrompt, string>> = {};
  for (const r of todos<{ nombre: NombrePrompt; texto: string }>(db,
    "SELECT a.nombre, v.texto FROM prompt_activo a JOIN prompt_version v ON v.id=a.version_id")) activos[r.nombre] = r.texto;
  fijarPrompts(activos);
}
