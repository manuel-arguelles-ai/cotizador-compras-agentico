import { equivalencias, extraerCotizacion, extraerCotizacionVision } from "./agente.js";
import type { Llm, RespuestaLlm } from "./llm.js";
import { huellaPrompt } from "./prompts.js";
import { ErrorDelAgente, type Agente, type ConLlamadas, type Etapa, type Imagen, type Llamada } from "./puerto.js";

/**
 * Envuelve el modelo para anotar cada llamada (también las fallidas y los reintentos) en una lista en memoria.
 * El agente no escribe en ninguna base: devuelve la lista y quien lo usa decide dónde guardarla.
 */
function conGrabadora(llm: Llm, etapaTexto: Etapa): { llm: Llm; llamadas: Llamada[] } {
  const llamadas: Llamada[] = [];
  const medida = async (etapa: Etapa, sistema: string, usuario: string, llamar: () => Promise<string | RespuestaLlm>) => {
    const t0 = performance.now();
    const anotar = (r: string | RespuestaLlm | null) => {
      const uso = r && typeof r !== "string" ? r.uso : undefined;
      llamadas.push({
        etapa, modelo: (r && typeof r !== "string" && r.modelo) || llm.nombre, reintento: usuario.includes("Tu respuesta anterior fue rechazada"), ok: r !== null,
        entrada: uso?.entrada ?? null, salida: uso?.salida ?? null, cacheLectura: uso?.cacheLectura ?? null, cacheEscritura: uso?.cacheEscritura ?? null,
        costoUsd: uso?.costoUsd ?? null, ms: Math.round(performance.now() - t0), promptHuella: huellaPrompt(sistema), promptTexto: sistema,
      });
    };
    let r: string | RespuestaLlm;
    try { r = await llamar(); } catch (e) { anotar(null); throw e; }
    anotar(r);
    return r;
  };
  return {
    llamadas,
    llm: {
      nombre: llm.nombre,
      completar: (s, u) => medida(etapaTexto, s, u, () => llm.completar(s, u)),
      ...(llm.completarConImagenes ? { completarConImagenes: (s: string, u: string, im: Imagen[]) => medida("lectura-vision", s, u, () => llm.completarConImagenes!(s, u, im)) } : {}),
    },
  };
}

async function grabando<T>(llm: Llm, etapa: Etapa, trabajo: (l: Llm) => Promise<T>): Promise<ConLlamadas<T>> {
  const g = conGrabadora(llm, etapa);
  try {
    return { resultado: await trabajo(g.llm), llamadas: g.llamadas };
  } catch (e) {
    throw new ErrorDelAgente(e instanceof Error ? e.message : String(e), g.llamadas);
  }
}

/** El agente en el mismo proceso que la webapp. */
export function crearAgenteLocal(llm: Llm): Agente {
  return {
    nombre: llm.nombre,
    puedeVerImagenes: async () => Boolean(llm.completarConImagenes),
    leerTexto: (proveedor, texto) => grabando(llm, "lectura", (l) => extraerCotizacion(l, proveedor, texto)),
    leerImagenes: (proveedor, imagenes) => grabando(llm, "lectura", (l) => extraerCotizacionVision(l, proveedor, imagenes)),
    proponerEquivalencias: (solicitud, lineas) => grabando(llm, "equivalencias", (l) => equivalencias(l, solicitud, lineas)),
  };
}
