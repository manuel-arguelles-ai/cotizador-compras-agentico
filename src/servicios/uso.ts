import { ejecutar, todos, uno, type Db } from "../db/db.js";
import { componentesDeVersion, huellaPrompt, PROMPTS_EDITABLES, textosEnviables, type Componentes, type NombrePrompt } from "../agente/index.js";
import { ErrorDelAgente, type ConLlamadas, type Etapa, type Llamada } from "../agente/puerto.js";

export type { Etapa };

export interface Totales { llamadas: number; reintentos: number; fallidas: number; entrada: number; salida: number; cacheLectura: number; cacheEscritura: number; tokens: number; costoUsd: number | null; ms: number }
const cero = (): Totales => ({ llamadas: 0, reintentos: 0, fallidas: 0, entrada: 0, salida: 0, cacheLectura: 0, cacheEscritura: 0, tokens: 0, costoUsd: null, ms: 0 });

/**
 * Guarda en `uso_llm` las llamadas que informó el agente (solo se agrega, como el historial). El agente no toca la base:
 * devuelve sus llamadas y la webapp las registra aquí, esté el agente en este proceso o en otra máquina.
 */
export function registrarLlamadas(db: Db, ctx: { solicitudId: string; documentoId?: number }, llamadas: Llamada[]): void {
  // La traza nunca debe romper el flujo de negocio: si no se puede registrar, se avisa por consola y se sigue.
  try {
    for (const l of llamadas) {
      ejecutar(db, `INSERT INTO uso_llm(ts, solicitud_id, etapa, documento_id, modelo, reintento, ok, entrada, salida, cache_lectura, cache_escritura, costo_usd, ms, prompt_huella)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, new Date().toISOString(), ctx.solicitudId, l.etapa, ctx.documentoId ?? null, l.modelo, l.reintento ? 1 : 0, l.ok ? 1 : 0,
        l.entrada, l.salida, l.cacheLectura, l.cacheEscritura, l.costoUsd, l.ms, l.promptHuella);
    }
  } catch (e) {
    console.warn(`[uso_llm] no se pudo registrar: ${(e as Error).message}`);
  }
  registrarPromptsEnviados(db, llamadas);
}

const nombreDeEtapa = (etapa: Etapa): NombrePrompt => (etapa === "equivalencias" ? "equivalencias" : "extraccion");

/**
 * De qué salió un texto enviado: la versión recomendada del código o una versión guardada. Se rearman los textos que
 * cada candidata puede producir (proveedor A, B, C y visión) y se compara la huella. Si varias coinciden, manda la activa.
 */
function origenDe(db: Db, etapa: Etapa, huella: string): { origen: "recomendada" | "version" | null; versionId: number | null } {
  const nombre = nombreDeEtapa(etapa);
  const activa = uno<{ version_id: number | null }>(db, "SELECT version_id FROM prompt_activo WHERE nombre=?", nombre)?.version_id ?? null;
  const versiones = todos<{ id: number; texto: string }>(db, "SELECT id, texto FROM prompt_version WHERE nombre=? ORDER BY id DESC", nombre);
  const candidatas: { versionId: number | null; componentes: Componentes }[] = [
    ...versiones.filter((v) => v.id === activa), { id: null, texto: null }, ...versiones.filter((v) => v.id !== activa),
  ].map((v) => ({ versionId: v.id, componentes: v.texto === null ? PROMPTS_EDITABLES[nombre].original : componentesDeVersion(nombre, v.texto) }));
  for (const c of candidatas) {
    if (textosEnviables(nombre, c.componentes).some((t) => huellaPrompt(t.texto) === huella)) return { origen: c.versionId === null ? "recomendada" : "version", versionId: c.versionId };
  }
  return { origen: null, versionId: null };
}

/**
 * Guarda una vez por huella el texto exacto de sistema que se envió (D33), para que toda `uso_llm.prompt_huella` tenga su
 * texto. Si el texto no corresponde a su huella (un agente remoto que informa mal), no se guarda: la huella manda.
 */
function registrarPromptsEnviados(db: Db, llamadas: Llamada[]): void {
  try {
    for (const l of llamadas) {
      if (l.promptTexto === undefined) continue;
      if (huellaPrompt(l.promptTexto) !== l.promptHuella) { console.warn(`[prompt_enviado] el texto informado no corresponde a su huella ${l.promptHuella}: no se guarda`); continue; }
      if (uno(db, "SELECT 1 FROM prompt_enviado WHERE huella=?", l.promptHuella)) continue;
      const o = origenDe(db, l.etapa, l.promptHuella);
      ejecutar(db, "INSERT OR IGNORE INTO prompt_enviado(huella, etapa, texto, primera_vez, origen, version_id) VALUES (?,?,?,?,?,?)",
        l.promptHuella, l.etapa, l.promptTexto, new Date().toISOString(), o.origen, o.versionId);
    }
  } catch (e) {
    console.warn(`[prompt_enviado] no se pudo registrar: ${(e as Error).message}`);
  }
}

/** Espera al agente, registra sus llamadas (también si falló) y devuelve solo el resultado. */
export async function conTraza<T>(db: Db, ctx: { solicitudId: string; documentoId?: number }, trabajo: Promise<ConLlamadas<T>>): Promise<T> {
  try {
    const r = await trabajo;
    registrarLlamadas(db, ctx, r.llamadas);
    return r.resultado;
  } catch (e) {
    if (e instanceof ErrorDelAgente) registrarLlamadas(db, ctx, e.llamadas);
    throw e;
  }
}

export interface ConsumoSolicitud {
  total: Totales;
  porEtapa: (Totales & { etapa: string })[];
  llamadas: { id: number; ts: string; etapa: string; archivo: string | null; proveedorId: string | null; modelo: string; reintento: boolean; ok: boolean; entrada: number | null; salida: number | null; cacheLectura: number | null; cacheEscritura: number | null; costoUsd: number | null; ms: number | null; promptHuella: string | null }[];
}

type Fila = { id: number; ts: string; etapa: string; archivo: string | null; proveedor_id: string | null; modelo: string; reintento: number; ok: number; entrada: number | null; salida: number | null; cache_lectura: number | null; cache_escritura: number | null; costo_usd: number | null; ms: number | null; prompt_huella: string | null };

export function consumoDe(db: Db, solicitudId: string): ConsumoSolicitud {
  const filas = todos<Fila>(db, `SELECT u.id, u.ts, u.etapa, d.archivo, d.proveedor_id, u.modelo, u.reintento, u.ok, u.entrada, u.salida, u.cache_lectura, u.cache_escritura, u.costo_usd, u.ms, u.prompt_huella
    FROM uso_llm u LEFT JOIN documento d ON d.id=u.documento_id WHERE u.solicitud_id=? ORDER BY u.id`, solicitudId);
  const acumular = (t: Totales, f: Fila) => {
    t.llamadas++; t.reintentos += f.reintento; t.fallidas += f.ok ? 0 : 1;
    t.entrada += f.entrada ?? 0; t.salida += f.salida ?? 0; t.cacheLectura += f.cache_lectura ?? 0; t.cacheEscritura += f.cache_escritura ?? 0;
    t.tokens = t.entrada + t.salida + t.cacheLectura + t.cacheEscritura; t.ms += f.ms ?? 0;
    if (f.costo_usd != null) t.costoUsd = (t.costoUsd ?? 0) + f.costo_usd;
  };
  const total = cero(); const por = new Map<string, Totales>();
  for (const f of filas) { acumular(total, f); if (!por.has(f.etapa)) por.set(f.etapa, cero()); acumular(por.get(f.etapa)!, f); }
  return {
    total, porEtapa: [...por.entries()].map(([etapa, t]) => ({ etapa, ...t })),
    llamadas: filas.map((f) => ({ id: f.id, ts: f.ts, etapa: f.etapa, archivo: f.archivo, proveedorId: f.proveedor_id, modelo: f.modelo, reintento: !!f.reintento, ok: !!f.ok,
      entrada: f.entrada, salida: f.salida, cacheLectura: f.cache_lectura, cacheEscritura: f.cache_escritura, costoUsd: f.costo_usd, ms: f.ms, promptHuella: f.prompt_huella })),
  };
}
