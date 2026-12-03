import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { abrir, todos } from "../src/db/db.js";
import { crearLlm, type RespuestaLlm } from "../src/agente/llm.js";
import { estadoSolicitud } from "../src/servicios/gold.js";
import { conTraza } from "../src/servicios/uso.js";
import { crearAgenteLocal } from "../src/agente/local.js";
import { montar } from "./ayudas.js";

const ok = (texto: string) => new Response(JSON.stringify({ choices: [{ message: { content: texto } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
const gemini = (texto: string) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: texto }] } }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 40 } }), { status: 200 });
const imagen = { mime: "image/png", bytes: Buffer.from("PNGFALSO") };
type Llamada = [string, { headers: Record<string, string>; body: string }];

describe("D13 · respaldo entre proveedores y visión con un proveedor real", () => {
  beforeEach(() => {
    for (const v of ["LLM", "LLM_VISION", "DEEPSEEK_API_KEY", "GROQ_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(v, "");
    vi.stubEnv("DEEPSEEK_API_KEY", "clave-deepseek-123"); vi.stubEnv("GROQ_API_KEY", "clave-groq-456");
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("LLM=deepseek,groq: si DeepSeek falla, responde Groq y la respuesta dice que fue el respaldo", async () => {
    vi.stubEnv("LLM", "deepseek,groq");
    const f = vi.fn(async (url: string) => (url.includes("deepseek") ? new Response("caído", { status: 503 }) : ok('{"ok":1}')));
    vi.stubGlobal("fetch", f);
    const r = (await crearLlm().completar("sistema JSON", "usuario")) as RespuestaLlm;
    expect(r.texto).toBe('{"ok":1}');
    expect(r.modelo).toBe("groq:openai/gpt-oss-120b (respaldo)");
    const [url, init] = f.mock.calls[1] as unknown as Llamada;
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init.headers.Authorization).toBe("Bearer clave-groq-456");
  });

  it("si el primero responde, el respaldo ni se llama", async () => {
    vi.stubEnv("LLM", "deepseek,groq");
    const f = vi.fn(async () => ok('{"ok":1}'));
    vi.stubGlobal("fetch", f);
    const r = (await crearLlm().completar("s JSON", "u")) as RespuestaLlm;
    expect(f).toHaveBeenCalledTimes(1);
    expect(r.modelo).toBe("deepseek:deepseek-flash");
  });

  it("si fallan todos, el error nombra a cada proveedor y no contiene ninguna clave", async () => {
    vi.stubEnv("LLM", "deepseek,groq");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("error", { status: 500 })));
    const e = await crearLlm().completar("s", "u").then(() => null, (x: Error) => x);
    expect(e!.message).toMatch(/deepseek.*500[\s\S]*groq.*500/);
    expect(e!.message).not.toMatch(/clave-/);
  });

  it("las imágenes las lee Gemini (clave en cabecera, nunca en la URL), aunque el texto lo haga DeepSeek", async () => {
    vi.stubEnv("LLM", "deepseek"); vi.stubEnv("GEMINI_API_KEY", "clave-gemini-789");
    const f = vi.fn(async () => gemini('{"lineas":[]}'));
    vi.stubGlobal("fetch", f);
    const llm = crearLlm();
    expect(llm.completarConImagenes).toBeDefined();
    const r = (await llm.completarConImagenes!("sistema", "lee", [imagen])) as RespuestaLlm;
    expect(r.texto).toBe('{"lineas":[]}');
    expect(r.uso).toMatchObject({ entrada: 300, salida: 40 });
    const [url, init] = f.mock.calls[0] as unknown as Llamada;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent");
    expect(url).not.toContain("clave");
    expect(init.headers["x-goog-api-key"]).toBe("clave-gemini-789");
    expect(init.body).toContain(imagen.bytes.toString("base64"));
  });

  it("si Gemini falla, la imagen la lee la visión de Groq", async () => {
    vi.stubEnv("LLM", "deepseek"); vi.stubEnv("GEMINI_API_KEY", "clave-gemini-789");
    const f = vi.fn(async (url: string) => (url.includes("googleapis") ? new Response("ocupado", { status: 503 }) : ok('{"lineas":[]}')));
    vi.stubGlobal("fetch", f);
    const r = (await crearLlm().completarConImagenes!("s", "u", [imagen])) as RespuestaLlm;
    expect(r.modelo).toBe("groq:qwen/qwen3.8-27b (respaldo)");
    const cuerpo = JSON.parse((f.mock.calls[1] as unknown as Llamada)[1].body);
    expect(JSON.stringify(cuerpo.messages)).toContain("data:image/png;base64,");
  });

  it("con LLM=deepseek,groq la imagen la lee primero Gemini; Groq queda de respaldo", async () => {
    vi.stubEnv("LLM", "deepseek,groq"); vi.stubEnv("GEMINI_API_KEY", "clave-gemini-789");
    const f = vi.fn(async () => gemini('{"lineas":[]}'));
    vi.stubGlobal("fetch", f);
    const r = (await crearLlm().completarConImagenes!("s", "u", [imagen])) as RespuestaLlm;
    expect(r.modelo).toBe("gemini:gemini-flash-lite-latest");
    expect((f.mock.calls[0] as unknown as Llamada)[0]).toContain("generativelanguage.googleapis.com");
  });

  it("sin LLM definido, el modelo principal tiene respaldo solo: DeepSeek → Groq → Gemini, según las claves que haya", () => {
    vi.stubEnv("GEMINI_API_KEY", "clave-gemini-789");
    expect(crearLlm().nombre).toBe("deepseek:deepseek-flash → groq:openai/gpt-oss-120b → gemini:gemini-flash-lite-latest");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    expect(crearLlm().nombre).toBe("groq:openai/gpt-oss-120b → gemini:gemini-flash-lite-latest");
  });

  it("si DeepSeek se queda sin saldo y Groq corta por cuota, el texto lo responde Gemini", async () => {
    vi.stubEnv("GEMINI_API_KEY", "clave-gemini-789");
    const f = vi.fn(async (url: string) =>
      url.includes("deepseek") ? new Response("Insufficient Balance", { status: 402 })
      : url.includes("groq") ? new Response("rate limit", { status: 429 })
      : gemini('{"ok":2}'));
    vi.stubGlobal("fetch", f);
    const r = (await crearLlm().completar("sistema JSON", "usuario")) as RespuestaLlm;
    expect(r.texto).toBe('{"ok":2}');
    expect(r.modelo).toBe("gemini:gemini-flash-lite-latest (respaldo)");
    const cuerpo = JSON.parse((f.mock.calls[2] as unknown as Llamada)[1].body);
    expect(cuerpo.contents[0].parts).toEqual([{ text: "usuario" }]);
    expect(cuerpo.generationConfig.responseMimeType).toBe("application/json");
  });

  it("un proveedor de la lista sin llave se salta (con aviso) y el agente sigue funcionando", () => {
    vi.stubEnv("LLM", "deepseek,groq,gemini"); vi.stubEnv("DEEPSEEK_API_KEY", "");
    expect(crearLlm().nombre).toBe("groq:openai/gpt-oss-120b");
    vi.stubEnv("LLM", "deepseek"); 
    expect(() => crearLlm()).toThrow(/ningún modelo de la lista tiene llave/i);
  });

  it("sin ninguna clave, avisa qué configurar", () => {
    vi.stubEnv("DEEPSEEK_API_KEY", ""); vi.stubEnv("GROQ_API_KEY", "");
    expect(() => crearLlm()).toThrow(/DEEPSEEK_API_KEY, GROQ_API_KEY o GEMINI_API_KEY/);
  });

  it("sin ningún proveedor con visión, el modelo no ofrece leer imágenes (y la lectura lo dice claro)", () => {
    vi.stubEnv("LLM", "deepseek"); vi.stubEnv("GROQ_API_KEY", "");
    expect(crearLlm().completarConImagenes).toBeUndefined();
  });

  it("la traza guarda qué proveedor respondió de verdad, y el estado avisa que se usó el respaldo", async () => {
    const { db } = await montar();
    const falso = { nombre: "deepseek → groq", completar: async () => ({ texto: "{}", modelo: "groq:openai/gpt-oss-120b (respaldo)" }) };
    // El agente local anota quién respondió; la webapp lo guarda al recibir el resultado (aquí falla el JSON, igual queda la traza).
    await conTraza(db, { solicitudId: "SC-001" }, crearAgenteLocal(falso).proponerEquivalencias([{ codigo: "SOL-001", producto: "x", especificacion: "", cantidad: 1, unidad: "u" }], [])).catch(() => null);
    expect(todos<{ modelo: string }>(db, "SELECT modelo FROM uso_llm ORDER BY id DESC LIMIT 1")[0]!.modelo).toBe("groq:openai/gpt-oss-120b (respaldo)");
    expect(estadoSolicitud(db, "SC-001").avisos.map((a) => a.codigo)).toContain("respuesta_de_respaldo");
  });

  it("sin respaldo usado, no hay aviso", async () => {
    const { db } = await montar();
    expect(estadoSolicitud(db, "SC-001").avisos).toEqual([]);
  });
});
