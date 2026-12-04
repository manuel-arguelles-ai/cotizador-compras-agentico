import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LlamadaSchema } from "../src/agente/contrato.js";
import { crearAgenteLocal } from "../src/agente/local.js";
import { fijarPrompts, PROMPTS_EDITABLES, type Componentes } from "../src/agente/prompts.js";
import type { Llamada } from "../src/agente/puerto.js";
import { abrir, ejecutar, todos, uno } from "../src/db/db.js";
import { sembrar } from "../src/servicios/base.js";
import { activarPrompt, aplicarConfiguracion, guardarPrompt, listarConfiguracion } from "../src/servicios/configuracion.js";
import { registrarLlamadas } from "../src/servicios/uso.js";
import { llmGuionado, montar } from "./ayudas.js";

const sha12 = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 12);
type Enviado = { huella: string; etapa: string; texto: string; primera_vez: string; origen: string | null; version_id: number | null };
const enviados = (db: ReturnType<typeof abrir>) => todos<Enviado>(db, "SELECT * FROM prompt_enviado ORDER BY etapa, huella");
/** Las llamadas de `uso_llm` cuya huella no tiene su texto en `prompt_enviado` (debe ser ninguna). */
const huerfanas = (db: ReturnType<typeof abrir>) => todos<{ id: number }>(db,
  "SELECT u.id FROM uso_llm u LEFT JOIN prompt_enviado p ON p.huella=u.prompt_huella WHERE p.huella IS NULL");

afterEach(() => { fijarPrompts({}); vi.restoreAllMocks(); });

describe("D33 · trazabilidad de prompts: cada llamada guarda el texto exacto de sus instrucciones", () => {
  it("tras analizar una solicitud, toda huella de uso_llm tiene su texto exacto en prompt_enviado (lectura A, B, C y equivalencias)", async () => {
    const { db } = await montar();
    expect(huerfanas(db)).toEqual([]);
    const filas = enviados(db);
    expect(filas).toHaveLength(4); // la letra del proveedor cambia el texto de la lectura: tres huellas, más la de equivalencias
    for (const f of filas) expect(sha12(f.texto)).toBe(f.huella);
    const lecturas = filas.filter((f) => f.etapa === "lectura");
    expect(lecturas.map((f) => f.texto.match(/del proveedor ([ABCD])/)![1]).sort()).toEqual(["A", "B", "C"]);
    // Sin versión guardada activa, rige la recomendada del código.
    expect(filas.every((f) => f.origen === "recomendada" && f.version_id === null)).toBe(true);
  });

  it("analizar otra solicitud con las mismas instrucciones no duplica filas", async () => {
    const db = abrir(":memory:");
    await montar("SC-001", db);
    await montar("SC-002", db);
    expect(enviados(db)).toHaveLength(4);
    expect(huerfanas(db)).toEqual([]);
  });

  it("la lectura de imágenes (visión) también queda registrada, con su nota de imágenes", async () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    const r = await crearAgenteLocal(llmGuionado()).leerImagenes("B", [{ mime: "image/png", bytes: Buffer.from("png falso") }]);
    registrarLlamadas(db, { solicitudId: "SC-001" }, r.llamadas);
    const [f] = enviados(db);
    expect(f).toMatchObject({ etapa: "lectura-vision", origen: "recomendada" });
    expect(f!.texto).toContain("## Imágenes");
    expect(f!.texto).toContain("del proveedor B");
    expect(sha12(f!.texto)).toBe(f!.huella);
    expect(huerfanas(db)).toEqual([]);
  });

  it("prompt_enviado es de solo agregado", async () => {
    const { db } = await montar();
    expect(() => ejecutar(db, "UPDATE prompt_enviado SET texto='otro'")).toThrow(/solo agregado/);
    expect(() => ejecutar(db, "DELETE FROM prompt_enviado")).toThrow(/solo agregado/);
  });

  it("con una versión guardada activa, el texto enviado se enlaza con esa versión", async () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    const c: Componentes = { ...PROMPTS_EDITABLES.extraccion.original, contexto: "Compras de oficina de una empresa ficticia." };
    const v = guardarPrompt(db, { nombre: "extraccion", componentes: c, nota: "Contexto del negocio", usuarioId: "manuel" });
    aplicarConfiguracion(db);
    await montar("SC-001", db);
    const filas = enviados(db);
    expect(filas.filter((f) => f.etapa === "lectura").every((f) => f.origen === "version" && f.version_id === v.id && f.texto.includes("empresa ficticia"))).toBe(true);
    expect(filas.find((f) => f.etapa === "equivalencias")).toMatchObject({ origen: "recomendada", version_id: null });
  });

  it("una sola definición de huella: la de prompt_version y la del panel son la del texto enviado con el proveedor A (o la de equivalencias)", async () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    const v = guardarPrompt(db, { nombre: "equivalencias", componentes: { ...PROMPTS_EDITABLES.equivalencias.original, contexto: "Contexto de prueba para la huella." }, nota: "Huella coherente", usuarioId: "manuel" });
    aplicarConfiguracion(db);
    await montar("SC-001", db);
    const huellaVersion = uno<{ huella: string }>(db, "SELECT huella FROM prompt_version WHERE id=?", v.id)!.huella;
    expect(uno(db, "SELECT 1 FROM prompt_enviado WHERE huella=? AND etapa='equivalencias' AND version_id=?", huellaVersion, v.id)).toBeTruthy();
    const extraccion = listarConfiguracion(db).prompts.find((p) => p.nombre === "extraccion")!;
    const lecturaA = enviados(db).find((f) => f.etapa === "lectura" && f.texto.includes("del proveedor A"))!;
    expect(extraccion.huellaOriginal).toBe(lecturaA.huella);
  });

  it("si el texto informado no corresponde a su huella (agente remoto alterado), no se guarda; la llamada sí", () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const base: Llamada = { etapa: "lectura", modelo: "x", reintento: false, ok: true, entrada: null, salida: null, cacheLectura: null, cacheEscritura: null, costoUsd: null, ms: 1, promptHuella: sha12("texto real") };
    registrarLlamadas(db, { solicitudId: "SC-001" }, [{ ...base, promptTexto: "otro texto" }, { ...base, promptHuella: "abcdefabcdef" }]);
    expect(todos(db, "SELECT id FROM uso_llm")).toHaveLength(2);
    expect(enviados(db)).toEqual([]);
    expect(aviso).toHaveBeenCalledWith(expect.stringMatching(/no corresponde a su huella/));
  });

  it("el contrato remoto acepta el texto del prompt con un tope de largo", () => {
    const base = { etapa: "lectura", modelo: "x", reintento: false, ok: true, entrada: null, salida: null, cacheLectura: null, cacheEscritura: null, costoUsd: null, ms: 1, promptHuella: "abc" };
    expect(LlamadaSchema.safeParse({ ...base, promptTexto: "corto" }).success).toBe(true);
    expect(LlamadaSchema.safeParse(base).success).toBe(true);
    expect(LlamadaSchema.safeParse({ ...base, promptTexto: "x".repeat(60_001) }).success).toBe(false);
  });

  it("una base creada antes de D33 recibe la tabla al abrirse", () => {
    const ruta = join(mkdtempSync(join(tmpdir(), "compras-")), "vieja.db");
    const vieja = abrir(ruta);
    vieja.exec("DROP TABLE prompt_enviado");
    vieja.close();
    const db = abrir(ruta);
    expect(uno(db, "SELECT name FROM sqlite_master WHERE type='table' AND name='prompt_enviado'")).toBeTruthy();
    expect(uno(db, "SELECT name FROM sqlite_master WHERE type='trigger' AND name='prompt_enviado_sin_delete'")).toBeTruthy();
  });
});

describe("D33 · cambiar las instrucciones deja evento en el historial", () => {
  type Ev = { solicitud_id: string; actor: string; usuario_id: string | null; paso: string; detalle: string; huella_salida: string | null };
  const eventos = (db: ReturnType<typeof abrir>) => todos<Ev>(db, "SELECT solicitud_id, actor, usuario_id, paso, detalle, huella_salida FROM evento WHERE paso='configuracion' ORDER BY id");
  const titulo = PROMPTS_EDITABLES.extraccion.titulo;

  it("guardar una versión, activar otra y volver a la recomendada dejan cada uno su evento con nombre, versión y huella", () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    const v1 = guardarPrompt(db, { nombre: "extraccion", componentes: { ...PROMPTS_EDITABLES.extraccion.original, contexto: "Primera versión de prueba." }, nota: "Primera prueba", usuarioId: "manuel" });
    const v2 = guardarPrompt(db, { nombre: "extraccion", componentes: { ...PROMPTS_EDITABLES.extraccion.original, contexto: "Segunda versión de prueba." }, nota: "Segunda prueba", usuarioId: "manuel" });
    activarPrompt(db, { nombre: "extraccion", versionId: v1.id, usuarioId: "manuel" });
    activarPrompt(db, { nombre: "extraccion", versionId: null, usuarioId: "manuel" });
    const huella = (id: number) => uno<{ huella: string }>(db, "SELECT huella FROM prompt_version WHERE id=?", id)!.huella;
    const ev = eventos(db);
    expect(ev).toHaveLength(4);
    expect(ev.every((e) => e.actor === "persona" && e.usuario_id === "manuel")).toBe(true);
    expect(ev.every((e) => e.detalle.includes(titulo))).toBe(true);
    expect(ev[0]).toMatchObject({ huella_salida: huella(v1.id) });
    expect(ev[0]!.detalle).toMatch(new RegExp(`guardó la versión #${v1.id}.*Primera prueba`));
    expect(ev[1]).toMatchObject({ huella_salida: huella(v2.id) });
    expect(ev[2]!.detalle).toMatch(new RegExp(`activó la versión #${v1.id}`));
    expect(ev[2]).toMatchObject({ huella_salida: huella(v1.id) });
    const recomendada = listarConfiguracion(db).prompts.find((p) => p.nombre === "extraccion")!.huellaOriginal;
    expect(ev[3]!.detalle).toMatch(/volvió a la versión recomendada/);
    expect(ev[3]).toMatchObject({ huella_salida: recomendada });
  });

  it("un intento rechazado (no admin o versión inexistente) no deja evento", () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    expect(() => activarPrompt(db, { nombre: "extraccion", versionId: 999, usuarioId: "manuel" })).toThrow();
    expect(() => activarPrompt(db, { nombre: "extraccion", versionId: null, usuarioId: "ana" })).toThrow(/administrador/);
    expect(eventos(db)).toEqual([]);
  });
});
