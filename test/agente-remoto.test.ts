import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearAgente } from "../src/agente/index.js";
import { crearServidorAgente } from "../src/agente/http.js";
import { crearAgenteLocal } from "../src/agente/local.js";
import { crearAgenteRemoto } from "../src/agente/remoto.js";
import { ErrorDelAgente } from "../src/agente/puerto.js";
import { abrir, todos } from "../src/db/db.js";
import type { Herramientas } from "../src/lectura/herramientas.js";
import { sembrar } from "../src/servicios/base.js";
import { leerDocumento, registrarDocumento } from "../src/servicios/documentos.js";
import { estadoSolicitud } from "../src/servicios/gold.js";
import { llmGuionado, montar } from "./ayudas.js";

const TOKEN = "token-de-prueba-del-agente-0123456789";
let servidor: Server;
let url: string;
const modelo = llmGuionado();

beforeAll(async () => {
  servidor = crearServidorAgente(crearAgenteLocal(modelo), TOKEN);
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => servidor.close(() => ok())));

describe("el agente corre como servicio aparte y la webapp lo usa por HTTP", () => {
  it("el caso completo con el agente remoto da los mismos totales, y la webapp guarda las llamadas que informa el agente", async () => {
    const { db } = await montar("SC-001", abrir(":memory:"), crearAgenteRemoto({ url, token: TOKEN }) as never);
    expect(estadoSolicitud(db, "SC-001").totalCents).toBe(304558);
    const usos = todos<{ etapa: string; modelo: string }>(db, "SELECT etapa, modelo FROM uso_llm ORDER BY id");
    expect(usos.length).toBeGreaterThanOrEqual(4);
    expect(new Set(usos.map((u) => u.etapa))).toEqual(new Set(["lectura", "equivalencias"]));
  });

  it("el texto exacto del prompt llega por HTTP y se registra en prompt_enviado (D33)", async () => {
    const { db } = await montar("SC-001", abrir(":memory:"), crearAgenteRemoto({ url, token: TOKEN }) as never);
    const huerfanas = todos(db, "SELECT u.id FROM uso_llm u LEFT JOIN prompt_enviado p ON p.huella=u.prompt_huella WHERE p.huella IS NULL");
    expect(huerfanas).toEqual([]);
    const filas = todos<{ huella: string; texto: string }>(db, "SELECT huella, texto FROM prompt_enviado");
    expect(filas).toHaveLength(4);
    for (const f of filas) expect(createHash("sha256").update(f.texto).digest("hex").slice(0, 12)).toBe(f.huella);
  });

  it("sin el token correcto, el agente no atiende", async () => {
    for (const auth of [undefined, "Bearer otro-token-cualquiera-de-igual-largo!!"]) {
      const r = await fetch(`${url}/leer-texto`, { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) }, body: "{}" });
      expect(r.status).toBe(401);
    }
  });

  it("un pedido que no cumple el contrato se rechaza sin llamar al modelo", async () => {
    const antes = modelo.extracciones;
    const r = await fetch(`${url}/leer-texto`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ proveedor: "z1", texto: "x" }) });
    expect(r.status).toBe(400);
    expect(modelo.extracciones).toBe(antes);
  });

  it("si el agente no logra una salida válida, responde 422 con las llamadas que hizo, y el cliente las conserva", async () => {
    const e = await crearAgenteRemoto({ url, token: TOKEN }).leerTexto("A", "texto sin ninguna línea de producto").then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(ErrorDelAgente);
    expect((e as ErrorDelAgente).llamadas.length).toBe(3);
  });

  it("una respuesta que no cumple el contrato se rechaza en la webapp (no confía en la red)", async () => {
    const falso = crearServidorAgente({ nombre: "x", puedeVerImagenes: async () => false,
      leerTexto: async () => ({ resultado: [{ proveedor: "A", descripcion: "", precio_publicado: -1 }] as never, llamadas: [] }),
      leerImagenes: async () => ({ resultado: [], llamadas: [] }), proponerEquivalencias: async () => ({ resultado: [], llamadas: [] }) }, TOKEN);
    await new Promise<void>((ok) => falso.listen(0, "127.0.0.1", ok));
    const u = `http://127.0.0.1:${(falso.address() as AddressInfo).port}`;
    await expect(crearAgenteRemoto({ url: u, token: TOKEN }).leerTexto("A", "x")).rejects.toThrow(/no cumple el contrato/);
    await new Promise<void>((ok) => falso.close(() => ok()));
  });

  it("el token no viaja sin cifrar a otra máquina: exige https, salvo en esta máquina o con AGENTE_PERMITIR_HTTP=1", () => {
    expect(() => crearAgenteRemoto({ url: "http://10.0.0.5:8788", token: TOKEN })).toThrow(/https/);
    expect(() => crearAgente({ AGENTE_URL: "http://agente.interno:8788", AGENTE_TOKEN: TOKEN })).toThrow(/AGENTE_PERMITIR_HTTP/);
    expect(crearAgente({ AGENTE_URL: "http://10.0.0.5:8788", AGENTE_TOKEN: TOKEN, AGENTE_PERMITIR_HTTP: "1" }).nombre).toContain("remoto");
    expect(crearAgenteRemoto({ url: "https://agente.example.com", token: TOKEN }).nombre).toContain("https://agente.example.com");
    expect(crearAgenteRemoto({ url: "http://localhost:8788", token: TOKEN }).nombre).toContain("localhost");
  });

  it("el agente no arranca con un token corto, y la webapp exige AGENTE_TOKEN si se configura AGENTE_URL", () => {
    expect(() => crearServidorAgente(crearAgenteLocal(modelo), "corto")).toThrow(/24 caracteres/);
    expect(() => crearAgente({ AGENTE_URL: url })).toThrow(/AGENTE_TOKEN/);
    expect(crearAgente({ AGENTE_URL: url, AGENTE_TOKEN: TOKEN }).nombre).toContain("remoto");
  });
});

describe("la webapp pregunta al agente remoto si ve imágenes antes de llamar a ningún modelo (D27)", () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake")]);
  const herramientas = (): Herramientas & { llamadas: string[] } => {
    const llamadas: string[] = [];
    return { llamadas, pdfTexto: async () => { llamadas.push("pdfTexto"); return ""; }, pdfAImagenes: async () => { llamadas.push("pdfAImagenes"); return []; },
      ocr: async () => { llamadas.push("ocr"); return "Toalla interfoliada de hoja doble: S/ 79.20 la caja de 12 paquetes." } };
  };
  /** Agente aparte cuyo modelo solo lee texto; cuenta los pedidos que recibe por ruta. */
  async function agenteSinVision() {
    const texto = llmGuionado();
    const sinVision = { nombre: "solo-texto", completar: texto.completar };
    const pedidos: string[] = [];
    const s = crearServidorAgente(crearAgenteLocal(sinVision), TOKEN);
    s.on("request", (req) => pedidos.push(`${req.method} ${req.url}`));
    await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
    return { texto, pedidos, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, cerrar: () => new Promise<void>((ok) => s.close(() => ok())) };
  }

  it("agente remoto sin visión: leer una imagen falla con un mensaje claro, sin OCR y sin ninguna llamada al modelo", async () => {
    const a = await agenteSinVision();
    const db = abrir(":memory:");
    sembrar(db, "data/sc02", "SC-001");
    const id = registrarDocumento(db, { solicitudId: "SC-001", proveedorId: "C", archivo: "cotizacion_C.png", bytes: PNG }).id;
    const h = herramientas();
    await expect(leerDocumento(db, crearAgenteRemoto({ url: a.url, token: TOKEN }), id, { herramientas: h })).rejects.toThrow(/visión.*no la tiene/);
    expect(a.texto.extracciones).toBe(0);
    expect(h.llamadas).toEqual([]);
    expect(todos(db, "SELECT id FROM uso_llm")).toEqual([]);
    expect(a.pedidos).toEqual(["GET /salud"]);
    await a.cerrar();
  });

  it("la capacidad se consulta una sola vez por cliente, y el agente local la informa sin red", async () => {
    const a = await agenteSinVision();
    const remoto = crearAgenteRemoto({ url: a.url, token: TOKEN });
    expect(await remoto.puedeVerImagenes()).toBe(false);
    expect(await remoto.puedeVerImagenes()).toBe(false);
    expect(a.pedidos).toEqual(["GET /salud"]);
    expect(await crearAgenteRemoto({ url, token: TOKEN }).puedeVerImagenes()).toBe(true);
    expect(await crearAgenteLocal({ nombre: "t", completar: modelo.completar }).puedeVerImagenes()).toBe(false);
    await a.cerrar();
  });

  it("si /salud no responde o no cumple el contrato, el error lo dice claro (y no queda guardado: se vuelve a intentar)", async () => {
    const a = await agenteSinVision();
    await a.cerrar();
    const caido = crearAgenteRemoto({ url: a.url, token: TOKEN });
    await expect(caido.puedeVerImagenes()).rejects.toThrow(/No se pudo consultar si el agente en .* ve imágenes/);
    await expect(caido.puedeVerImagenes()).rejects.toThrow(/No se pudo consultar/);
    await expect(crearAgenteRemoto({ url, token: "otro-token-de-prueba-cualquiera-000" }).puedeVerImagenes()).rejects.toThrow(/respondió 401/);
  });
});
