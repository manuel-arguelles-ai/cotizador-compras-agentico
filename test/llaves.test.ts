import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probarProveedor } from "../src/agente/llm.js";
import { abrir, todos, ejecutar } from "../src/db/db.js";
import { sembrar } from "../src/servicios/base.js";
import { aplicarConfiguracion } from "../src/servicios/configuracion.js";
import { guardarLlave, listarLlaves } from "../src/servicios/llaves.js";

const MAESTRA = "a".repeat(64);
const LLAVE = "gsk_prueba_0123456789abcdefWXYZ";
const nueva = () => { const db = abrir(":memory:"); sembrar(db, "data/sc02"); return db; };

beforeEach(() => { for (const v of ["DEEPSEEK_API_KEY", "GROQ_API_KEY", "GEMINI_API_KEY", "CONFIG_CLAVE_MAESTRA"]) vi.stubEnv(v, ""); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("D31 · llaves de los modelos cifradas, cargadas desde el panel del admin", () => {
  it("sin clave maestra en el entorno no se pueden guardar llaves, y el panel explica cómo habilitarlo", () => {
    const db = nueva();
    expect(listarLlaves(db).disponible).toBe(false);
    expect(() => guardarLlave(db, { nombre: "GROQ_API_KEY", valor: LLAVE, usuarioId: "manuel" })).toThrow(/CONFIG_CLAVE_MAESTRA/);
  });

  it("se guarda cifrada (la base no tiene el texto), el panel solo ve los últimos 4 caracteres y el agente la recibe al aplicar", () => {
    vi.stubEnv("CONFIG_CLAVE_MAESTRA", MAESTRA);
    const db = nueva();
    guardarLlave(db, { nombre: "GROQ_API_KEY", valor: LLAVE, usuarioId: "manuel" });
    const filas = todos<{ cifrado: Uint8Array }>(db, "SELECT cifrado FROM secreto");
    expect(Buffer.from(filas[0]!.cifrado).toString("latin1")).not.toContain(LLAVE);
    const l = listarLlaves(db).llaves.find((x) => x.nombre === "GROQ_API_KEY")!;
    expect(l).toMatchObject({ configurada: true, origen: "panel", ultimos4: "WXYZ" });
    expect(JSON.stringify(listarLlaves(db))).not.toContain(LLAVE);
    aplicarConfiguracion(db);
    expect(process.env.GROQ_API_KEY).toBe(LLAVE);
  });

  it("con otra clave maestra, o si alguien altera el cifrado en la base, la llave no se aplica (y no se cae nada)", () => {
    vi.stubEnv("CONFIG_CLAVE_MAESTRA", MAESTRA);
    const db = nueva();
    guardarLlave(db, { nombre: "GEMINI_API_KEY", valor: LLAVE, usuarioId: "manuel" });
    vi.stubEnv("CONFIG_CLAVE_MAESTRA", "b".repeat(64));
    expect(() => aplicarConfiguracion(db)).not.toThrow();
    expect(process.env.GEMINI_API_KEY ?? "").toBe("");
    vi.stubEnv("CONFIG_CLAVE_MAESTRA", MAESTRA);
    ejecutar(db, "UPDATE secreto SET cifrado=X'00' || substr(cifrado, 2) WHERE nombre='GEMINI_API_KEY'");
    expect(() => aplicarConfiguracion(db)).not.toThrow();
    expect(process.env.GEMINI_API_KEY ?? "").toBe("");
  });

  it("valida: solo las llaves conocidas, formato razonable y solo el admin", () => {
    vi.stubEnv("CONFIG_CLAVE_MAESTRA", MAESTRA);
    const db = nueva();
    expect(() => guardarLlave(db, { nombre: "PATH", valor: LLAVE, usuarioId: "manuel" })).toThrow(/no se configura/);
    expect(() => guardarLlave(db, { nombre: "GROQ_API_KEY", valor: "corta", usuarioId: "manuel" })).toThrow(/no parece/);
    expect(() => guardarLlave(db, { nombre: "GROQ_API_KEY", valor: "con espacios dentro de la llave 123", usuarioId: "manuel" })).toThrow(/no parece/);
    expect(() => guardarLlave(db, { nombre: "GROQ_API_KEY", valor: LLAVE, usuarioId: "ana" })).toThrow(/administrador/);
  });

  it("coalesce: la llave del panel manda sobre la del .env; al quitarla vuelve la del .env", () => {
    vi.stubEnv("CONFIG_CLAVE_MAESTRA", MAESTRA);
    const DEL_ENV = "sk-del-entorno-1234567890abcdef";
    vi.stubEnv("DEEPSEEK_API_KEY", DEL_ENV);
    const db = nueva();
    const ver = () => listarLlaves(db).llaves.find((x) => x.nombre === "DEEPSEEK_API_KEY")!;
    expect(ver()).toMatchObject({ configurada: true, origen: "entorno", ultimos4: null, respaldoServidor: true });
    guardarLlave(db, { nombre: "DEEPSEEK_API_KEY", valor: LLAVE, usuarioId: "manuel" });
    aplicarConfiguracion(db);
    expect(process.env.DEEPSEEK_API_KEY).toBe(LLAVE);
    expect(ver()).toMatchObject({ configurada: true, origen: "panel", ultimos4: "WXYZ", respaldoServidor: true });
    aplicarConfiguracion(db);
    expect(ver().respaldoServidor).toBe(true);
    guardarLlave(db, { nombre: "DEEPSEEK_API_KEY", valor: "", usuarioId: "manuel" });
    aplicarConfiguracion(db);
    expect(process.env.DEEPSEEK_API_KEY).toBe(DEL_ENV);
    expect(ver()).toMatchObject({ origen: "entorno", respaldoServidor: true });
  });

  it("borrar una llave del panel la quita también del proceso", () => {
    vi.stubEnv("CONFIG_CLAVE_MAESTRA", MAESTRA);
    const db = nueva();
    guardarLlave(db, { nombre: "GROQ_API_KEY", valor: LLAVE, usuarioId: "manuel" });
    aplicarConfiguracion(db);
    guardarLlave(db, { nombre: "GROQ_API_KEY", valor: "", usuarioId: "manuel" });
    aplicarConfiguracion(db);
    expect(process.env.GROQ_API_KEY ?? "").toBe("");
    expect(listarLlaves(db).llaves.find((x) => x.nombre === "GROQ_API_KEY")!.configurada).toBe(false);
  });
});

describe("D31 · probar la conexión con un proveedor (lista sus modelos, no gasta tokens)", () => {
  it("responde ok con una llave válida y un mensaje claro (sin la llave) si el proveedor la rechaza", async () => {
    vi.stubEnv("GROQ_API_KEY", LLAVE);
    const f = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: "m1" }, { id: "m2" }] }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    expect(await probarProveedor("groq")).toMatchObject({ ok: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toBe("https://api.groq.com/openai/v1/models");
    expect(init.headers.Authorization).toBe(`Bearer ${LLAVE}`);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(`invalid api key ${LLAVE}`, { status: 401 })));
    const r = await probarProveedor("groq");
    expect(r.ok).toBe(false);
    expect(r.mensaje).toMatch(/401/);
    expect(r.mensaje).not.toContain(LLAVE);
  });

  it("sin llave configurada lo dice sin llamar a nadie", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await probarProveedor("gemini")).toMatchObject({ ok: false, mensaje: expect.stringMatching(/no hay llave/i) });
    expect(f).not.toHaveBeenCalled();
  });
});
