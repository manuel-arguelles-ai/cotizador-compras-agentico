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
    const r = await fetch(`${url}/leer-texto`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ proveedor: "Z", texto: "x" }) });
    expect(r.status).toBe(400);
    expect(modelo.extracciones).toBe(antes);
  });

  it("si el agente no logra una salida válida, responde 422 con las llamadas que hizo, y el cliente las conserva", async () => {
    const e = await crearAgenteRemoto({ url, token: TOKEN }).leerTexto("A", "texto sin ninguna línea de producto").then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(ErrorDelAgente);
    expect((e as ErrorDelAgente).llamadas.length).toBe(3);
  });

  it("una respuesta que no cumple el contrato se rechaza en la webapp (no confía en la red)", async () => {
    const falso = crearServidorAgente({ nombre: "x", veImagenes: false,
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
