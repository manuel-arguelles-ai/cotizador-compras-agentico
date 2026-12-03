/** El agente solo necesita esto: texto → texto. Sin herramientas, sin efectos secundarios. */
import type { Imagen } from "./puerto.js";
export type { Imagen };

/**
 * Lo que el agente necesita: texto → texto, y opcionalmente imágenes → texto.
 * Sin herramientas ni efectos secundarios.
 */
export interface Llm {
  nombre: string;
  completar(sistema: string, usuario: string): Promise<string | RespuestaLlm>;
  completarConImagenes?(sistema: string, usuario: string, imagenes: Imagen[]): Promise<string | RespuestaLlm>;
}

/** Tokens y costo de UNA llamada, tal como los informa el proveedor (null = el proveedor no lo informa). */
export interface Uso { entrada: number | null; salida: number | null; cacheLectura: number | null; cacheEscritura: number | null; costoUsd: number | null }
/** `modelo`: quién respondió de verdad cuando hay respaldo (p. ej. «groq:… (respaldo)»); si falta, es el modelo del envoltorio. */
export interface RespuestaLlm { texto: string; uso?: Uso; modelo?: string }
export const textoDeRespuesta = (r: string | RespuestaLlm): string => (typeof r === "string" ? r : r.texto);

/**
 * Precios de lista de `deepseek-flash` en USD por millón de tokens (https://api-docs.deepseek.com/quick_start/pricing, consultado el 1-dic-2026).
 * El valle cuesta la mitad: el pico es lunes a viernes de 01:00 a 04:00 y de 06:00 a 10:00 UTC. No se consideran los feriados chinos, que también son valle.
 */
const PRECIO_DEEPSEEK = { valle: { acierto: 0.003, fallo: 0.15, salida: 0.6 }, pico: { acierto: 0.006, fallo: 0.3, salida: 1.2 } };
export const esPicoDeepseek = (f: Date): boolean => { const d = f.getUTCDay(), h = f.getUTCHours(); return d >= 1 && d <= 5 && ((h >= 1 && h < 4) || (h >= 6 && h < 10)); };

/** `usage` de DeepSeek → nuestro formato. La salida ya incluye los tokens de razonamiento. El costo es una ESTIMACIÓN con la tarifa vigente a esa hora. */
export function usoDeepseek(u: { prompt_cache_hit_tokens?: number; prompt_cache_miss_tokens?: number; prompt_tokens?: number; completion_tokens?: number }, cuando: Date = new Date()): Uso {
  const acierto = u.prompt_cache_hit_tokens ?? 0;
  const fallo = u.prompt_cache_miss_tokens ?? Math.max(0, (u.prompt_tokens ?? 0) - acierto);
  const salida = u.completion_tokens ?? 0;
  const p = esPicoDeepseek(cuando) ? PRECIO_DEEPSEEK.pico : PRECIO_DEEPSEEK.valle;
  return { entrada: fallo, salida, cacheLectura: acierto, cacheEscritura: 0, costoUsd: (acierto * p.acierto + fallo * p.fallo + salida * p.salida) / 1e6 };
}

type Mensaje = { role: "system" | "user"; content: string | unknown[] };
const vacio = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);
const recortar = (t: string) => t.slice(0, 300);

/**
 * Cliente de una API compatible con OpenAI (DeepSeek, Groq). La clave va solo en la cabecera Authorization.
 * Si se indica `modeloVision`, también lee imágenes (se envían como data URI).
 */
function compatibleOpenAi(o: { proveedor: string; base: string; clave: string; modelo: string; modeloVision?: string; json: boolean;
  maxTokens: number; uso: (u: never) => Uso }): Llm {
  const llamar = async (modelo: string, mensajes: Mensaje[]): Promise<RespuestaLlm> => {
    const r = await fetch(`${o.base.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${o.clave}` }, signal: AbortSignal.timeout(180_000),
      // El razonamiento cuenta como salida: se deja margen para que no corte el JSON. `json_object` exige la palabra «JSON» en el prompt (ya está).
      body: JSON.stringify({ model: modelo, temperature: 0, max_tokens: o.maxTokens, ...(o.json ? { response_format: { type: "json_object" } } : {}), messages: mensajes }),
    });
    const nombre = o.proveedor === "deepseek" ? "DeepSeek" : "Groq";
    if (!r.ok) throw new Error(`${nombre} respondió ${r.status}: ${recortar(await r.text()).replaceAll(o.clave, "***")}`);
    const j = (await r.json()) as { choices?: { message?: { content?: string }; finish_reason?: string }[]; usage?: never };
    const c = j.choices?.[0];
    if (!c?.message?.content) throw new Error(`${nombre} no devolvió contenido (finish_reason: ${c?.finish_reason ?? "?"})`);
    return { texto: c.message.content, uso: j.usage ? o.uso(j.usage) : undefined, modelo: `${o.proveedor}:${modelo}` };
  };
  return {
    nombre: `${o.proveedor}:${o.modelo}`,
    completar: (sistema, usuario) => llamar(o.modelo, [{ role: "system", content: sistema }, { role: "user", content: usuario }]),
    ...(o.modeloVision ? {
      completarConImagenes: (sistema: string, usuario: string, imagenes: Imagen[]) => llamar(o.modeloVision!, [{ role: "system", content: sistema }, { role: "user", content: [
        { type: "text", text: usuario }, ...imagenes.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mime};base64,${i.bytes.toString("base64")}` } })),
      ] }]),
      nombreVision: `${o.proveedor}:${o.modeloVision}`,
    } : {}),
  };
}

/**
 * DeepSeek por su API compatible con OpenAI. Solo texto (no tiene visión).
 * La clave sale de DEEPSEEK_API_KEY (nunca del código). Modelo: DEEPSEEK_MODEL (por defecto `deepseek-flash`).
 */
function deepseek(): Llm {
  const clave = vacio(process.env.DEEPSEEK_API_KEY);
  if (!clave) throw new Error("Falta DEEPSEEK_API_KEY en el entorno");
  return compatibleOpenAi({ proveedor: "deepseek", base: vacio(process.env.DEEPSEEK_BASE_URL) ?? "https://api.deepseek.com", clave,
    modelo: vacio(process.env.DEEPSEEK_MODEL) ?? "deepseek-flash", json: true, maxTokens: 16384, uso: (u) => usoDeepseek(u) });
}

/** Groq (compatible con OpenAI): texto con GROQ_MODEL y visión con GROQ_VISION_MODEL. Sirve de respaldo de los dos. */
function groq(): Llm {
  const clave = vacio(process.env.GROQ_API_KEY);
  if (!clave) throw new Error("Falta GROQ_API_KEY en el entorno");
  return compatibleOpenAi({ proveedor: "groq", base: vacio(process.env.GROQ_BASE_URL) ?? "https://api.groq.com/openai/v1", clave,
    modelo: vacio(process.env.GROQ_MODEL) ?? "openai/gpt-oss-120b", modeloVision: vacio(process.env.GROQ_VISION_MODEL) ?? "qwen/qwen3.8-27b",
    json: true, maxTokens: 8192,
    uso: (u: { prompt_tokens?: number; completion_tokens?: number }) => ({ entrada: u.prompt_tokens ?? null, salida: u.completion_tokens ?? null, cacheLectura: null, cacheEscritura: null, costoUsd: null }) });
}

/**
 * Gemini: lee imágenes y también sirve de último respaldo para texto. POST a {base}/models/{modelo}:generateContent con la clave en la cabecera
 * x-goog-api-key (nunca en la URL) y la imagen como inline_data. Modelo: GEMINI_MODEL (por defecto `gemini-flash-lite-latest`).
 */
function gemini(): Llm {
  const claveEnv = vacio(process.env.GEMINI_API_KEY);
  if (!claveEnv) throw new Error("Falta GEMINI_API_KEY en el entorno");
  const clave: string = claveEnv;
  const base = vacio(process.env.GEMINI_BASE_URL) ?? "https://generativelanguage.googleapis.com/v1beta";
  const modelo = vacio(process.env.GEMINI_MODEL) ?? "gemini-flash-lite-latest";
  const segundos = Number(vacio(process.env.GEMINI_TIMEOUT_S) ?? 60);
  const nombre = `gemini:${modelo}`;
  return {
    nombre,
    completar: (sistema, usuario) => llamarGemini(sistema, usuario, []),
    completarConImagenes: (sistema, usuario, imagenes) => llamarGemini(sistema, usuario, imagenes),
  };
  async function llamarGemini(sistema: string, usuario: string, imagenes: Imagen[]): Promise<RespuestaLlm> {
      const r = await fetch(`${base.replace(/\/+$/, "")}/models/${encodeURIComponent(modelo)}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": clave }, signal: AbortSignal.timeout(segundos * 1000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sistema }] },
          contents: [{ role: "user", parts: [{ text: usuario }, ...imagenes.map((i) => ({ inline_data: { mime_type: i.mime, data: i.bytes.toString("base64") } }))] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      });
      if (!r.ok) throw new Error(`Gemini respondió ${r.status}: ${recortar(await r.text()).replaceAll(clave, "***")}`);
      const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } };
      const texto = (j.candidates?.[0]?.content?.parts ?? []).filter((p) => p.thought !== true && typeof p.text === "string").map((p) => p.text).join("");
      if (!texto) throw new Error("Gemini no devolvió texto (respuesta bloqueada o sin candidatos)");
      return { texto, modelo: nombre, uso: { entrada: j.usageMetadata?.promptTokenCount ?? null, salida: j.usageMetadata?.candidatesTokenCount ?? null, cacheLectura: null, cacheEscritura: null, costoUsd: null } };
  }
}

/**
 * Respaldo: prueba los modelos en orden y usa el primero que responde. Si respondió uno que no es el primero,
 * la respuesta lo dice («… (respaldo)»): queda en la traza y la interfaz lo avisa. Si fallan todos, el error nombra a cada uno.
 */
function conRespaldo(lista: { nombre: string; llamar: (...a: [string, string, Imagen[]]) => Promise<string | RespuestaLlm> }[]) {
  return async (sistema: string, usuario: string, imagenes: Imagen[]): Promise<string | RespuestaLlm> => {
    const errores: string[] = [];
    for (const [i, p] of lista.entries()) {
      try {
        const r = await p.llamar(sistema, usuario, imagenes);
        const res: RespuestaLlm = typeof r === "string" ? { texto: r } : r;
        const modelo = res.modelo ?? p.nombre;
        return { ...res, modelo: i === 0 ? modelo : `${modelo} (respaldo)` };
      } catch (e) {
        if (lista.length === 1) throw e;
        errores.push(`${p.nombre}: ${(e as Error).message}`);
      }
    }
    throw new Error(`Ningún modelo respondió:\n- ${errores.join("\n- ")}`);
  };
}

const FABRICAS: Record<string, () => Llm> = { deepseek, groq, gemini };
const CLAVES: Record<string, string> = { deepseek: "DEEPSEEK_API_KEY", groq: "GROQ_API_KEY", gemini: "GEMINI_API_KEY" };

/**
 * LLM: proveedores de texto en orden de respaldo («deepseek,groq,gemini»). Si no se indica, se arma solo con los que
 * tienen clave, en ese orden: el modelo principal siempre tiene respaldo si hay más de una clave.
 * LLM_VISION: quién lee imágenes, también en orden. Si no se indica: Gemini y luego Groq, según sus claves.
 * Si nadie tiene visión, el modelo no ofrece leer imágenes y la lectura lo dice.
 */
export function crearLlm(): Llm {
  const lista = (v: string | undefined) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const conClave = (nombres: string[]) => nombres.filter((n) => vacio(process.env[CLAVES[n]!]));
  const texto = lista(process.env.LLM);
  if (texto.length === 0) texto.push(...conClave(["deepseek", "groq", "gemini"]));
  if (texto.length === 0) throw new Error("No hay ningún modelo configurado: define DEEPSEEK_API_KEY, GROQ_API_KEY o GEMINI_API_KEY (ver .env.example)");
  const crear = (n: string) => { const f = FABRICAS[n]; if (!f) throw new Error(`LLM desconocido: ${n} (usa ${Object.keys(FABRICAS).join(", ")})`); return f(); };
  // Un proveedor de la lista sin llave se salta con un aviso: el agente sigue con los demás en vez de caerse.
  const sinLlave = texto.filter((n) => FABRICAS[n] && !vacio(process.env[CLAVES[n]!]));
  if (sinLlave.length) console.warn(`[modelos] sin llave, se omiten: ${sinLlave.join(", ")}`);
  const usables = texto.filter((n) => !sinLlave.includes(n));
  if (usables.length === 0) throw new Error(`Ningún modelo de la lista tiene llave (${texto.join(", ")}): carga al menos una en Configuración o en el .env`);
  texto.splice(0, texto.length, ...usables);
  const deTexto = texto.map(crear);

  // Visión por defecto: Gemini y luego la visión de Groq, si tienen clave.
  const nombresVision = lista(process.env.LLM_VISION);
  if (nombresVision.length === 0) nombresVision.push(...conClave(["gemini", "groq"]));
  const vision = [...new Set(nombresVision)].filter((n) => !FABRICAS[n] || vacio(process.env[CLAVES[n]!])).map((n) => deTexto[texto.indexOf(n)] ?? crear(n)).filter((l) => l.completarConImagenes);

  const completarTexto = conRespaldo(deTexto.map((l) => ({ nombre: l.nombre, llamar: (s, u) => l.completar(s, u) })));
  const completarVision = conRespaldo(vision.map((l) => ({ nombre: (l as { nombreVision?: string }).nombreVision ?? l.nombre, llamar: (s, u, im) => l.completarConImagenes!(s, u, im) })));
  return {
    nombre: deTexto.map((l) => l.nombre).join(" → "),
    completar: (s, u) => completarTexto(s, u, []),
    ...(vision.length ? { completarConImagenes: (s: string, u: string, im: Imagen[]) => completarVision(s, u, im) } : {}),
  };
}

/** Extrae el primer objeto JSON de la respuesta (tolera ```json ... ```). */
export function extraerJson(texto: string): unknown {
  const m = texto.match(/```(?:json)?\s*([\s\S]*?)```/);
  const crudo = (m ? m[1]! : texto).trim();
  const ini = crudo.indexOf("{"), fin = crudo.lastIndexOf("}");
  if (ini < 0 || fin < ini) throw new Error("La respuesta no contiene JSON");
  return JSON.parse(crudo.slice(ini, fin + 1));
}

/**
 * Prueba la llave de un proveedor pidiendo su lista de modelos: no gasta tokens. Nunca devuelve la llave, ni siquiera
 * si el proveedor la repite en su respuesta de error.
 */
export async function probarProveedor(proveedor: "deepseek" | "groq" | "gemini"): Promise<{ ok: boolean; mensaje: string }> {
  const datos = {
    deepseek: { clave: "DEEPSEEK_API_KEY", base: vacio(process.env.DEEPSEEK_BASE_URL) ?? "https://api.deepseek.com", nombre: "DeepSeek" },
    groq: { clave: "GROQ_API_KEY", base: vacio(process.env.GROQ_BASE_URL) ?? "https://api.groq.com/openai/v1", nombre: "Groq" },
    gemini: { clave: "GEMINI_API_KEY", base: vacio(process.env.GEMINI_BASE_URL) ?? "https://generativelanguage.googleapis.com/v1beta", nombre: "Gemini" },
  }[proveedor];
  if (!datos) return { ok: false, mensaje: "Proveedor desconocido" };
  const llave = vacio(process.env[datos.clave]);
  if (!llave) return { ok: false, mensaje: `No hay llave de ${datos.nombre} configurada` };
  try {
    const r = await fetch(`${datos.base.replace(/\/+$/, "")}/models`, {
      headers: proveedor === "gemini" ? { "x-goog-api-key": llave } : { Authorization: `Bearer ${llave}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) return { ok: false, mensaje: `${datos.nombre} respondió ${r.status}: ${recortar(await r.text()).replaceAll(llave, "***")}` };
    return { ok: true, mensaje: `${datos.nombre} respondió: la llave funciona` };
  } catch (e) {
    return { ok: false, mensaje: `No se pudo contactar a ${datos.nombre}: ${(e as Error).name === "TimeoutError" ? "no respondió a tiempo" : "error de red"}` };
  }
}
