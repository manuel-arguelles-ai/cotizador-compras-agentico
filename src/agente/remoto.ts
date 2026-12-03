import type { ZodType } from "zod";
import { RespuestaEquivalencias, RespuestaError, RespuestaLineas } from "./contrato.js";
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
  return {
    nombre: `agente remoto (${base})`,
    // Si el agente remoto no tiene visión, lo dice en su respuesta de error.
    veImagenes: true,
    leerTexto: (proveedor, texto) => pedir("/leer-texto", { proveedor, texto }, RespuestaLineas),
    leerImagenes: (proveedor, imagenes) => pedir("/leer-imagenes", { proveedor, imagenes: imagenes.map((i) => ({ mime: i.mime, base64: i.bytes.toString("base64") })) }, RespuestaLineas),
    proponerEquivalencias: (solicitud, lineas) => pedir("/equivalencias", { solicitud, lineas }, RespuestaEquivalencias),
  };
}
