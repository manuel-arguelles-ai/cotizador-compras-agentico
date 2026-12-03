import { describe, expect, it } from "vitest";
import { ejecutar, todos } from "../src/db/db.js";
import { equivalencias, extraerCotizacion } from "../src/agente/agente.js";
import { afterEach, vi } from "vitest";
import { crearLlm, esPicoDeepseek, usoDeepseek, type RespuestaLlm } from "../src/agente/llm.js";
import { consumoDe, registrarLlamadas } from "../src/servicios/uso.js";
import { crearAgenteLocal } from "../src/agente/local.js";
import { sembrar } from "../src/servicios/base.js";
import { abrir } from "../src/db/db.js";
import { estadoCompleto, sinConsumo } from "../src/servidor/consultas.js";
import { lineas } from "./fixtures.js";
import { llmGuionado, montar } from "./ayudas.js";


const conUso = (uso = { entrada: 100, salida: 50, cacheLectura: 1000, cacheEscritura: 200, costoUsd: 0.01 }) => {
  const llm = llmGuionado();
  const original = llm.completar.bind(llm);
  (llm as { completar: unknown }).completar = async (s: string, u: string): Promise<RespuestaLlm> => ({ texto: await original(s, u), uso });
  return llm;
};

describe("consumo del modelo (trazabilidad)", () => {

  it("cada etapa se registra aparte, con totales por etapa y por llamada", async () => {
    const { db } = await montar("SC-001", abrir(":memory:"), conUso() as never);
    const c = consumoDe(db, "SC-001");
    expect(c.porEtapa.map((e) => e.etapa).sort()).toEqual(["equivalencias", "lectura"]);
    const lectura = c.porEtapa.find((e) => e.etapa === "lectura")!;
    expect(lectura.llamadas).toBe(3); // un documento por proveedor
    expect(lectura).toMatchObject({ entrada: 300, salida: 150, cacheLectura: 3000, cacheEscritura: 600, tokens: 4050 });
    expect(c.total.llamadas).toBe(4);
    expect(c.total.costoUsd).toBeCloseTo(0.04, 5);
    expect(c.llamadas.every((l) => l.promptHuella?.length === 12 && l.modelo === "falso")).toBe(true);
    expect(c.llamadas.filter((l) => l.etapa === "lectura").map((l) => l.archivo).sort()).toEqual(["cotizacion_proveedor_A.csv", "cotizacion_proveedor_B.csv", "cotizacion_proveedor_C.txt"]);
  });

  it("el consumo NO aparece en el historial (es solo para el administrador, en la pestaña Consumo)", async () => {
    const { db } = await montar("SC-001", abrir(":memory:"), conUso() as never);
    const eventos = todos<{ detalle: string }>(db, "SELECT detalle FROM evento");
    expect(eventos.length).toBeGreaterThan(4);
    for (const e of eventos) expect(e.detalle).not.toMatch(/tokens|USD|llamada\(s\)/);
  });

  it("los eventos antiguos que traían tokens al final se muestran sin ellos", () => {
    expect(sinConsumo("Equivalencias propuestas (modelo deepseek:deepseek-flash): 9 equivalentes, 2 no equivalentes, 1 dudosas · 3,316 tokens · 1 llamada(s) · USD 0.002"))
      .toBe("Equivalencias propuestas (modelo deepseek:deepseek-flash): 9 equivalentes, 2 no equivalentes, 1 dudosas");
    expect(sinConsumo("a.csv: 4 líneas · método: agente (modelo x) · 1,392 tokens · 2 llamada(s), 1 reintento(s)")).toBe("a.csv: 4 líneas · método: agente (modelo x)");
    expect(sinConsumo("Carlos Ruiz aprobó OC-B por S/ 1146.00")).toBe("Carlos Ruiz aprobó OC-B por S/ 1146.00");
  });

  it("un reintento queda marcado y cuenta como llamada aparte (así se ve cuánto cuesta que el agente se equivoque)", async () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    let n = 0;
    const falso = { nombre: "falso", async completar(_s: string, u: string): Promise<RespuestaLlm> {
      n++;
      const uso = { entrada: 10, salida: 5, cacheLectura: 0, cacheEscritura: 0, costoUsd: null };
      if (n === 1) return { texto: "no es json", uso };
      const pedidas = JSON.parse(u.split("<cotizacion>\n")[1]!.split("\n</cotizacion>")[0]!) as { indice_linea: number }[];
      return { texto: JSON.stringify({ equivalencias: pedidas.map((p) => ({ indice_linea: p.indice_linea, codigo_solicitud: null, veredicto: "no_equivalente", motivo: "x" })) }), uso };
    } };
    const r = await crearAgenteLocal(falso).proponerEquivalencias([{ codigo: "SOL-001", producto: "x", especificacion: "", cantidad: 1, unidad: "u" }], lineas.slice(0, 1));
    expect(r.llamadas.map((l) => [l.etapa, l.reintento, l.ok, l.entrada, l.salida])).toEqual([["equivalencias", false, true, 10, 5], ["equivalencias", true, true, 10, 5]]);
    registrarLlamadas(db, { solicitudId: "SC-001" }, r.llamadas);
    expect(consumoDe(db, "SC-001").total).toMatchObject({ llamadas: 2, reintentos: 1, fallidas: 0, tokens: 30 });
    expect(todos<{ reintento: number }>(db, "SELECT reintento FROM uso_llm ORDER BY id").map((r) => r.reintento)).toEqual([0, 1]);
  });

  it("si el proveedor no informa tokens (agente falso o texto plano), igual queda la llamada, sin inventar cifras", async () => {
    const { db } = await montar();
    const c = consumoDe(db, "SC-001");
    expect(c.total).toMatchObject({ llamadas: 4, tokens: 0, costoUsd: null });
  });

  it("el registro es de solo agregado y un fallo al registrar no rompe la lectura", async () => {
    const { db } = await montar();
    expect(() => ejecutar(db, "UPDATE uso_llm SET entrada=1")).toThrow(/solo agregado/);
    expect(() => ejecutar(db, "DELETE FROM uso_llm")).toThrow(/solo agregado/);
    const roto = abrir(":memory:"); sembrar(roto, "data/sc02");
    roto.exec("DROP TRIGGER uso_llm_sin_update; DROP TRIGGER uso_llm_sin_delete; DROP TABLE uso_llm");
    const r = await crearAgenteLocal(llmGuionado()).proponerEquivalencias([{ codigo: "SOL-001", producto: "x", especificacion: "", cantidad: 1, unidad: "u" }], lineas.slice(0, 1)).catch(() => null);
    expect(() => registrarLlamadas(roto, { solicitudId: "SC-001" }, r?.llamadas ?? [])).not.toThrow();
  });

  it("el estado de la solicitud no cambia por registrar el consumo (mismo total)", async () => {
    const { db } = await montar();
    expect(estadoCompleto(db, "SC-001").estado.totalCents).toBe(304558);
  });
});

describe("DeepSeek: consumo y costo estimado", () => {
  const martesPico = new Date("2026-12-01T07:00:00Z"), martesValle = new Date("2026-12-01T12:00:00Z"), sabado = new Date("2026-12-05T07:00:00Z");
  it("el pico es de lunes a viernes de 01 a 04 y de 06 a 10 UTC; lo demás es valle", () => {
    expect([martesPico, new Date("2026-12-01T01:00:00Z"), new Date("2026-12-01T09:59:00Z")].map(esPicoDeepseek)).toEqual([true, true, true]);
    expect([martesValle, new Date("2026-12-01T04:00:00Z"), new Date("2026-12-01T10:00:00Z"), sabado].map(esPicoDeepseek)).toEqual([false, false, false, false]);
  });
  it("mapea acierto/fallo de caché y salida, y el valle cuesta la mitad que el pico", () => {
    const u = { prompt_cache_hit_tokens: 1000, prompt_cache_miss_tokens: 2000, completion_tokens: 500 };
    expect(usoDeepseek(u, martesPico)).toEqual({ entrada: 2000, salida: 500, cacheLectura: 1000, cacheEscritura: 0, costoUsd: (1000 * 0.006 + 2000 * 0.3 + 500 * 1.2) / 1e6 });
    expect(usoDeepseek(u, martesValle).costoUsd).toBeCloseTo(usoDeepseek(u, martesPico).costoUsd! / 2, 10);
    expect(usoDeepseek({ prompt_tokens: 66, completion_tokens: 48 }, martesValle)).toMatchObject({ entrada: 66, cacheLectura: 0, salida: 48 });
  });
  describe("proveedor", () => {
    afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
    it("sin clave en el entorno no arranca, y el mensaje no la pide en el código", () => {
      vi.stubEnv("LLM", "deepseek"); vi.stubEnv("DEEPSEEK_API_KEY", "");
      expect(() => crearLlm()).toThrow(/ningún modelo de la lista tiene llave \(deepseek\)/i);
    });
    it("pide JSON, manda la clave solo en la cabecera y devuelve texto + uso; un error HTTP no filtra la clave", async () => {
      vi.stubEnv("LLM", "deepseek"); vi.stubEnv("DEEPSEEK_API_KEY", "clave-de-prueba-123");
      const f = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 66, completion_tokens: 48 } }), { status: 200 }));
      vi.stubGlobal("fetch", f);
      const llm = crearLlm();
      expect(llm.nombre).toBe("deepseek:deepseek-flash");
      const r = (await llm.completar("sistema JSON", "usuario")) as RespuestaLlm;
      expect(r.texto).toBe('{"ok":true}'); expect(r.uso).toMatchObject({ entrada: 66, salida: 48 });
      const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
      expect(url).toBe("https://api.deepseek.com/chat/completions");
      expect(init.headers.Authorization).toBe("Bearer clave-de-prueba-123");
      expect(init.body).not.toContain("clave-de-prueba-123");
      expect(JSON.parse(init.body)).toMatchObject({ model: "deepseek-flash", temperature: 0, response_format: { type: "json_object" } });
      vi.stubGlobal("fetch", vi.fn(async () => new Response("saldo insuficiente", { status: 402 })));
      await expect(crearLlm().completar("s", "u")).rejects.toThrow(/402: saldo insuficiente/);
    });
  });
});
