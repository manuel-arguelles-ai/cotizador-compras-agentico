import type { ZodType } from "zod";
import { RespuestaEquivalencias, RespuestaError, RespuestaLineas, RespuestaSalud } from "./contrato.js";
import { ErrorDelAgente, type Agente, type ConLlamadas } from "./puerto.js";

/**
 * Cliente del agente que corre en otra máquina (`npm run agente`). La webapp lo usa igual que al agente local.
 * Todo lo que vuelve se valida otra vez con zod: la webapp no confía en lo que llega por la red.
 */
export function crearAgenteRemoto(o: { url: string; token: string; timeoutMs?: number; permitirHttp?: boolean }): Agente {
  const base = o.url.replace(/\/+$/, "");
  // El token viaja en cada pedido: sin cifrar solo dentro de esta máquina, o si se autoriza a propósito (red privada).
  const u = new URL(base);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && (local || o.permitirHttp))) {
    throw new Error(`AGENTE_URL debe usar https:// para un agente en otra máquina (${u.host}); en una red privada de confianza, AGENTE_PERMITIR_HTTP=1`);
  }
  const pedir = async <T>(ruta: string, cuerpo: unknown, esquema: ZodType<ConLlamadas<T>>): Promise<ConLlamadas<T>> => {
    let r: Response;
    try {
      r = await fetch(`${base}${ruta}`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${o.token}` },
        body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(o.timeoutMs ?? 300_000),
      });
    } catch (e) {
      throw new ErrorDelAgente(`No se pudo contactar al agente en ${base}: ${(e as Error).name === "TimeoutError" ? "no respondió a tiempo" : "error de red"}`, []);
    }
    const datos: unknown = await r.json().catch(() => null);
    if (r.ok) {
      const v = esquema.safeParse(datos);
      if (!v.success) throw new ErrorDelAgente(`El agente en ${base} devolvió una respuesta que no cumple el contrato`, []);
      return v.data;
    }
    const e = RespuestaError.safeParse(datos);
    throw new ErrorDelAgente(e.success ? e.data.error : `El agente en ${base} respondió ${r.status}`, e.success ? e.data.llamadas : []);
  };
  // Si ve imágenes depende de los modelos configurados allá: se pregunta a su `/salud` una vez y se guarda la respuesta.
  // Un fallo no se guarda, para volver a intentar en la siguiente lectura.
  let vision: Promise<boolean> | null = null;
  const consultarVision = async (): Promise<boolean> => {
    const falla = (motivo: string) => new ErrorDelAgente(`No se pudo consultar si el agente en ${base} ve imágenes: ${motivo}`, []);
    let r: Response;
    try {
      r = await fetch(`${base}/salud`, { headers: { Authorization: `Bearer ${o.token}` }, signal: AbortSignal.timeout(Math.min(o.timeoutMs ?? 10_000, 10_000)) });
    } catch (e) {
      throw falla((e as Error).name === "TimeoutError" ? "no respondió a tiempo" : "error de red");
    }
    if (!r.ok) throw falla(`respondió ${r.status}`);
    const v = RespuestaSalud.safeParse(await r.json().catch(() => null));
    if (!v.success) throw falla("su respuesta no cumple el contrato");
    return v.data.veImagenes;
  };
  return {
    nombre: `agente remoto (${base})`,
    puedeVerImagenes: () => (vision ??= consultarVision().catch((e: unknown) => { vision = null; throw e; })),
    leerTexto: (proveedor, texto) => pedir("/leer-texto", { proveedor, texto }, RespuestaLineas),
    leerImagenes: (proveedor, imagenes) => pedir("/leer-imagenes", { proveedor, imagenes: imagenes.map((i) => ({ mime: i.mime, base64: i.bytes.toString("base64") })) }, RespuestaLineas),
    proponerEquivalencias: (solicitud, lineas) => pedir("/equivalencias", { solicitud, lineas }, RespuestaEquivalencias),
  };
}
