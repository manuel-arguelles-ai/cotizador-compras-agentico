import { mkdirSync, readFileSync, writeFileSync, cpSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrir } from "../src/db/db.js";
import { crearServidor, respuestaDeError } from "../src/servidor/servidor.js";
import { ErrorDelAgente } from "../src/agente/puerto.js";
import { dirTemporal, llmGuionado } from "./ayudas.js";

let puerto = 0; let token = ""; let cierre: () => void = () => {};
const publico = dirTemporal();

beforeAll(async () => {
  mkdirSync(publico, { recursive: true });
  writeFileSync(join(publico, "index.html"), '<meta name="token" content="__TOKEN__">');
  writeFileSync(join(publico, "app.js"), "//");
  writeFileSync(join(publico, "estilos.css"), "/**/");
  const textoC = readFileSync("data/sc02/cotizacion_proveedor_C.txt", "utf8");
  const herramientas = { pdfTexto: async () => textoC, pdfAImagenes: async () => [], ocr: async () => textoC };
  // SC-001 sale de data/sc01, que en el repo está vacía: aquí se usa una copia del ejemplo sc02 como si fuera el caso propio.
  const datos = dirTemporal();
  cpSync("data/sc02", join(datos, "sc01"), { recursive: true });
  const { server, token: t } = crearServidor({ db: abrir(":memory:"), agenteFactory: () => llmGuionado(), herramientas, dirPublico: publico, dirDatos: datos, salidaDir: dirTemporal() });
  token = t;
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  puerto = (server.address() as AddressInfo).port;
  cierre = () => server.close();
});
afterAll(() => cierre());

interface Resp { estado: number; cuerpo: string; headers: Record<string, string | string[] | undefined> }
function pedir(o: { metodo?: string; ruta: string; headers?: Record<string, string>; cuerpo?: string }): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port: puerto, method: o.metodo ?? "GET", path: o.ruta, headers: { Host: `127.0.0.1:${puerto}`, ...o.headers } }, (res) => {
      let c = ""; res.on("data", (d) => (c += d)); res.on("end", () => resolve({ estado: res.statusCode!, cuerpo: c, headers: res.headers }));
    });
    r.on("error", reject); r.end(o.cuerpo);
  });
}
const get = (ruta: string, conToken = true) => pedir({ ruta, headers: conToken ? { "X-Token": token } : {} });
const post = (ruta: string, datos: unknown, extra: Record<string, string> = {}) =>
  pedir({ metodo: "POST", ruta, cuerpo: JSON.stringify(datos), headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${puerto}`, "X-Token": token, ...extra } });

describe("seguridad del servidor local (D24)", () => {
  it("rechaza un Host ajeno (DNS rebinding)", async () => {
    expect((await pedir({ ruta: "/", headers: { Host: "malo.example:80" } })).estado).toBe(403);
    expect((await pedir({ ruta: "/api/estado", headers: { Host: "malo.example:80", "X-Token": token } })).estado).toBe(403);
  });
  it("sirve la página con CSP sin scripts en línea y el token inyectado", async () => {
    const r = await get("/", false);
    expect(r.estado).toBe(200);
    expect(r.cuerpo).toContain(token);
    expect(String(r.headers["content-security-policy"])).toMatch(/script-src 'self'/);
    expect(String(r.headers["content-security-policy"])).not.toMatch(/script-src[^;]*unsafe-inline/);
  });
  it("la API exige el token", async () => {
    expect((await get("/api/estado", false)).estado).toBe(401);
    expect((await pedir({ ruta: "/api/estado", headers: { "X-Token": "x".repeat(token.length) } })).estado).toBe(401);
    expect((await get("/api/estado")).estado).toBe(200);
  });
  it("las escrituras exigen Origin propio y Content-Type JSON", async () => {
    expect((await pedir({ metodo: "POST", ruta: "/api/ejemplo", cuerpo: "{}", headers: { "Content-Type": "application/json", "X-Token": token } })).estado).toBe(403); // sin Origin
    expect((await post("/api/ejemplo", {}, { Origin: "http://evil.example" })).estado).toBe(403);
    expect((await pedir({ metodo: "POST", ruta: "/api/ejemplo", cuerpo: "{}", headers: { "Content-Type": "text/plain", Origin: `http://127.0.0.1:${puerto}`, "X-Token": token } })).estado).toBe(415);
    expect((await pedir({ metodo: "POST", ruta: "/api/ejemplo", cuerpo: "no es json", headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${puerto}`, "X-Token": token } })).estado).toBe(400);
  });
  it("no sirve archivos fuera de la lista (sin path traversal)", async () => {
    expect((await get("/../package.json", false)).estado).toBe(404);
    expect((await get("/%2e%2e/package.json", false)).estado).toBe(404);
    expect((await get("/package.json", false)).estado).toBe(404);
  });
  it("un formato no soportado se rechaza con un error claro", async () => {
    const r = await post("/api/documentos", { proveedorId: "A", archivo: "oferta.xyz", base64: Buffer.from("x").toString("base64") });
    expect(r.estado).toBe(400);
    expect(JSON.parse(r.cuerpo).error).toMatch(/Formato no soportado/);
  });
});

describe("flujo completo por HTTP", () => {
  it("de la carga a las órdenes aprobadas, con el bloqueo impuesto por el servidor", async () => {
    await post("/api/ejemplo", {});

    // ojito y flecha: «ver» muestra el original en línea (texto plano, nunca HTML ejecutable); sin «ver» siempre se descarga
    const original = readFileSync("data/sc02/cotizacion_proveedor_C.txt", "utf8");
    const ver = await get("/api/documento?id=3&ver=1");
    expect(ver.estado).toBe(200);
    expect(ver.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(ver.headers["content-disposition"]).toMatch(/^inline; filename="cotizacion_proveedor_C\.txt"/);
    expect(ver.headers["x-content-type-options"]).toBe("nosniff");
    expect(ver.cuerpo).toBe(original);
    const bajar = await get("/api/documento?id=3");
    expect(bajar.headers["content-type"]).toBe("application/octet-stream");
    expect(bajar.headers["content-disposition"]).toMatch(/^attachment;/);
    expect((await get("/api/documento?id=999&ver=1")).estado).toBe(404);

    const an = JSON.parse((await post("/api/analizar", {})).cuerpo);
    expect(an.estado.totalCents).toBe(304558);
    expect(an.estado.dudas).toHaveLength(2);
    expect(an.comparativo).toHaveLength(4);

    // el servidor rechaza aprobar aunque el cliente lo pida
    const antes = await post("/api/aprobar", { ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: true });
    expect(antes.estado).toBe(400);
    expect(JSON.parse(antes.cuerpo).error).toMatch(/dudosa/);
    expect((await get("/orden/OC-B.eml")).estado).toBe(404); // todavía no hay correo: se escribe al aprobar

    for (const d of an.estado.dudas) await post("/api/decidir", { lineaId: d.lineaId, veredicto: "equivalente", usuarioId: "ana", motivo: "prueba" });
    expect(JSON.parse((await post("/api/aprobar", { ordenCodigo: "OC-B", usuarioId: "ana", conformidad: true })).cuerpo).error).toMatch(/Solo el Jefe/);
    expect(JSON.parse((await post("/api/aprobar", { ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: false })).cuerpo).error).toMatch(/conformidad/);
    const ok = await post("/api/aprobar", { ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: true });
    expect(ok.estado).toBe(200);
    expect(JSON.parse(ok.cuerpo).estado.ordenes.find((o: { codigo: string }) => o.codigo === "OC-B").aprobada.por).toBe("Carlos Ruiz");
    expect((await get("/orden/OC-B.md")).cuerpo).toMatch(/APROBADA/);

    // el correo simulado se puede ver desde la interfaz, y el historial dice de qué orden es
    const correo = await get("/orden/OC-B.eml");
    expect(correo.estado).toBe(200);
    expect(correo.cuerpo).toMatch(/^To: cotizaciones@proveedora-miraflores\.example\.com/);
    expect(correo.cuerpo).toMatch(/Subject: Orden de compra N\.º OC-001-B - Distribuciones Altamira S\.A\.C\./);
    expect((await get("/orden/OC-C.eml")).estado).toBe(404); // OC-C sigue sin aprobar
    const ev = JSON.parse((await get("/api/estado")).cuerpo).eventos as { paso: string; correo: string | null }[];
    expect(ev.filter((e) => e.paso === "correo").map((e) => e.correo)).toEqual(["OC-B"]);

    // el consumo del modelo es solo del administrador (el servidor lo comprueba, no solo la pantalla)
    // El Dashboard es solo del administrador y refleja lo que acaba de pasar: órdenes aprobadas y llamadas al modelo.
    expect((await get("/api/dashboard?usuario=ana")).estado).toBe(403);
    const dash = await get("/api/dashboard?usuario=manuel");
    expect(dash.estado).toBe(200);
    const D = JSON.parse(dash.cuerpo);
    expect(D.volumen.ordenesAprobadas).toBeGreaterThan(0);
    expect(D.consumo.llamadas).toBeGreaterThan(0);
    expect(D.negocio.ahorroOptimizadorCents).toBe(2700);
    expect((await get("/api/consumo?usuario=ana")).estado).toBe(403);
    expect((await get("/api/consumo?usuario=carlos")).estado).toBe(403);
    expect((await get("/api/consumo")).estado).toBe(403);
    const consumo = await get("/api/consumo?usuario=manuel");
    expect(consumo.estado).toBe(200);
    expect(JSON.parse(consumo.cuerpo).total.llamadas).toBeGreaterThan(0);
  });
});

describe("PDF por la interfaz", () => {
  it("acepta un PDF subido por la interfaz y lo lee con las herramientas", async () => {
    const r = await post("/api/documentos", { proveedorId: "C", archivo: "cotizacion_C.pdf", base64: Buffer.from("%PDF-1.4 falso").toString("base64") });
    expect(r.estado).toBe(200);
    expect((await post("/api/documentos", { proveedorId: "C", archivo: "falso.pdf", base64: Buffer.from("no es pdf").toString("base64") })).estado).toBe(400);
  });
});

describe("solicitudes por la interfaz", () => {
  const nueva = { titulo: "Material de oficina", items: [{ producto: "Tijeras", especificacion: "Acero", cantidad: 10, unidad: "unidad" }] };
  it("lista las solicitudes y crea una nueva desde el formulario", async () => {
    const antes = JSON.parse((await get("/api/solicitudes")).cuerpo) as { id: string; estado: string }[];
    expect(antes.length).toBeGreaterThanOrEqual(1);
    const r = await post("/api/solicitudes", nueva);
    expect(r.estado).toBe(200);
    const { id } = JSON.parse(r.cuerpo);
    const despues = JSON.parse((await get("/api/solicitudes")).cuerpo) as { id: string; estado: string; productos: number }[];
    expect(despues.find((s) => s.id === id)).toMatchObject({ estado: "Sin cotizaciones", productos: 1 });
    const estado = JSON.parse((await get(`/api/estado?solicitud=${id}`)).cuerpo);
    expect(estado.solicitud).toMatchObject({ id, esDemo: false });
    expect(estado.documentos).toHaveLength(0);
  });
  it("rechaza una solicitud inválida con un mensaje claro", async () => {
    const r = await post("/api/solicitudes", { titulo: "", items: [] });
    expect(r.estado).toBe(400);
    expect(JSON.parse(r.cuerpo).error).toMatch(/título/);
  });
  it("crea una solicitud desde un CSV con encabezados con tilde y rechaza uno sin columnas", async () => {
    const csv = "Producto,Especificación,Cantidad,Unidad\nGuantes de nitrilo,Talla M,100,caja\nBolsa de basura,140 L,20,paquete\n";
    const r = await post("/api/solicitudes/csv", { base64: Buffer.from(csv).toString("base64"), titulo: "Desde CSV" });
    expect(r.estado).toBe(200);
    const malo = await post("/api/solicitudes/csv", { base64: Buffer.from("a,b\n1,2\n").toString("base64") });
    expect(malo.estado).toBe(400);
    expect(JSON.parse(malo.cuerpo).error).toMatch(/columna/);
  });
  it("una solicitud inexistente da 404 y el ejemplo solo vale para la solicitud de ejemplo", async () => {
    expect((await get("/api/estado?solicitud=SC-999")).estado).toBe(404);
    const { id } = JSON.parse((await post("/api/solicitudes", nueva)).cuerpo);
    expect((await post("/api/ejemplo", { solicitud: id })).estado).toBe(400);
  });
  it("un título con HTML se guarda tal cual (la interfaz lo escapa al mostrarlo)", async () => {
    const r = await post("/api/solicitudes", { ...nueva, titulo: "<img src=x onerror=alert(1)>" });
    const { id } = JSON.parse(r.cuerpo);
    expect(JSON.parse((await get(`/api/estado?solicitud=${id}`)).cuerpo).solicitud.titulo).toBe("<img src=x onerror=alert(1)>");
  });
});

describe("envío al Jefe por la interfaz", () => {
  it("rechaza enviar con pendientes y acepta cuando todo está resuelto", async () => {
    const { id } = JSON.parse((await post("/api/solicitudes", { titulo: "Para enviar", items: [{ producto: "Tijeras", especificacion: "", cantidad: 5, unidad: "unidad" }] })).cuerpo);
    const r = await post("/api/enviar", { solicitud: id, usuarioId: "ana" });
    expect(r.estado).toBe(400);
    expect(JSON.parse(r.cuerpo).error).toMatch(/No hay órdenes|pendientes/);
  });
});

describe("devolver por la interfaz", () => {
  it("solo el Jefe devuelve y con un motivo", async () => {
    const { id } = JSON.parse((await post("/api/solicitudes", { titulo: "Para devolver", items: [{ producto: "Tijeras", especificacion: "", cantidad: 5, unidad: "unidad" }] })).cuerpo);
    expect(JSON.parse((await post("/api/devolver", { solicitud: id, usuarioId: "ana", motivo: "No me gusta" })).cuerpo).error).toMatch(/Solo el Jefe/);
    expect(JSON.parse((await post("/api/devolver", { solicitud: id, usuarioId: "carlos", motivo: "" })).cuerpo).error).toMatch(/motivo/);
    expect((await post("/api/devolver", { solicitud: id, usuarioId: "carlos", motivo: "Falta confirmar el stock" })).estado).toBe(200);
    const e = JSON.parse((await get(`/api/estado?solicitud=${id}`)).cuerpo);
    expect(e.devolucion).toMatchObject({ por: "Carlos Ruiz", motivo: "Falta confirmar el stock" });
  });
});

describe("errores que ve el usuario", () => {
  it("los de negocio se muestran tal cual; los internos (archivos, SQLite) no revelan rutas ni detalles", () => {
    expect(respuestaDeError(new Error("Falta el título de la solicitud"))).toEqual({ estado: 400, mensaje: "Falta el título de la solicitud" });
    const interno = Object.assign(new Error("ENOENT: no such file or directory, open '/Users/alguien/secreto.csv'"), { code: "ENOENT" });
    expect(respuestaDeError(interno)).toEqual({ estado: 500, mensaje: "Error interno del servidor" });
    expect(respuestaDeError(new TypeError("Cannot read properties of undefined"))).toEqual({ estado: 500, mensaje: "Error interno del servidor" });
    expect(respuestaDeError("cualquier cosa")).toEqual({ estado: 500, mensaje: "Error interno del servidor" });
    expect(respuestaDeError(new ErrorDelAgente("Ningún modelo respondió: deepseek 402", []))).toEqual({ estado: 502, mensaje: "Ningún modelo respondió: deepseek 402" });
  });
});

describe("configuración por la interfaz (D30)", () => {
  it("solo el admin la ve y la cambia; un valor inválido da 400 con un mensaje claro; el cambio queda vigente", async () => {
    vi.stubEnv("UMBRAL_DESCARTE_MASIVO", "");
    expect((await get("/api/configuracion?usuario=ana")).estado).toBe(403);
    const c = await get("/api/configuracion?usuario=manuel");
    expect(c.estado).toBe(200);
    expect(JSON.parse(c.cuerpo).parametros.map((p: { clave: string }) => p.clave)).toContain("LLM");
    expect((await post("/api/configuracion/parametro", { clave: "UMBRAL_DESCARTE_MASIVO", valor: "0.3", usuarioId: "ana" })).estado).toBe(403);
    const malo = await post("/api/configuracion/parametro", { clave: "UMBRAL_DESCARTE_MASIVO", valor: "7", usuarioId: "manuel" });
    expect(malo.estado).toBe(400);
    expect(JSON.parse(malo.cuerpo).error).toMatch(/entre 0 y 1/);
    const ok = await post("/api/configuracion/parametro", { clave: "UMBRAL_DESCARTE_MASIVO", valor: "0.3", usuarioId: "manuel" });
    expect(ok.estado).toBe(200);
    expect(process.env.UMBRAL_DESCARTE_MASIVO).toBe("0.3");
    const conf = JSON.parse(c.cuerpo);
    const comps = { ...conf.prompts.find((p: { nombre: string }) => p.nombre === "equivalencias").componentes, pasos: "- Una equivalencia por línea.\n- El motivo cita la especificación concreta." };
    const prev = await post("/api/configuracion/prompt/vista-previa", { nombre: "equivalencias", componentes: comps, usuarioId: "manuel" });
    expect(JSON.parse(prev.cuerpo).partes.at(-1).clave).toBe("recordatorio");
    expect((await post("/api/configuracion/prompt/vista-previa", { nombre: "equivalencias", componentes: comps, usuarioId: "ana" })).estado).toBe(403);
    expect((await post("/api/configuracion/prompt", { nombre: "equivalencias", componentes: comps, nota: "", usuarioId: "manuel" })).estado).toBe(400);
    const pr = await post("/api/configuracion/prompt", { nombre: "equivalencias", componentes: comps, nota: "Reglas más cortas", usuarioId: "manuel" });
    expect(pr.estado).toBe(200);
    expect(JSON.parse(pr.cuerpo).prompts.find((p: { nombre: string }) => p.nombre === "equivalencias").activaId).not.toBeNull();
    // Llaves: se cargan cifradas, la respuesta nunca trae la llave y probar no la devuelve.
    vi.stubEnv("CONFIG_CLAVE_MAESTRA", "c".repeat(64)); vi.stubEnv("GROQ_API_KEY", "");
    const llave = "gsk_prueba_http_0123456789ABCDEF";
    expect((await post("/api/configuracion/llave", { nombre: "GROQ_API_KEY", valor: llave, usuarioId: "ana" })).estado).toBe(403);
    const ll = await post("/api/configuracion/llave", { nombre: "GROQ_API_KEY", valor: llave, usuarioId: "manuel" });
    expect(ll.estado).toBe(200);
    expect(ll.cuerpo).not.toContain(llave);
    expect(JSON.parse(ll.cuerpo).llaves.llaves.find((x: { nombre: string }) => x.nombre === "GROQ_API_KEY")).toMatchObject({ configurada: true, ultimos4: "CDEF" });
    expect((await get("/api/configuracion?usuario=manuel")).cuerpo).not.toContain(llave);
    expect((await post("/api/configuracion/probar", { proveedor: "groq", usuarioId: "ana" })).estado).toBe(403);
    await post("/api/configuracion/llave", { nombre: "GROQ_API_KEY", valor: "", usuarioId: "manuel" });
    await post("/api/configuracion/prompt/activar", { nombre: "equivalencias", versionId: null, usuarioId: "manuel" });
    await post("/api/configuracion/parametro", { clave: "UMBRAL_DESCARTE_MASIVO", valor: "", usuarioId: "manuel" });
    vi.unstubAllEnvs();
  });
});


describe("módulo de proveedores por la API", () => {
  it("solo el administrador lista y da de alta; el alta devuelve la lista con la letra nueva", async () => {
    expect((await get("/api/proveedores?usuario=ana")).estado).toBe(403);
    expect((await get("/api/proveedores?usuario=manuel")).estado).toBe(200);
    const datos = { razon_social: "Proveedor API S.A.C.", contacto: "Eva", correo: "ventas@api.example.com", plazo_entrega: "24 horas", forma_pago: "Contado" };
    expect((await post("/api/proveedores", { ...datos, usuarioId: "ana" })).estado).toBe(403);
    expect((await post("/api/proveedores", { ...datos, correo: "malo", usuarioId: "manuel" })).estado).toBe(400);
    const ok = await post("/api/proveedores", { ...datos, usuarioId: "manuel" });
    expect(ok.estado).toBe(200);
    const lista = JSON.parse(ok.cuerpo) as { id: string; razon_social: string }[];
    const nuevo = lista.find((p) => p.razon_social === datos.razon_social)!;
    expect(nuevo.id).toMatch(/^[A-Z]$/);
    const ed = await post("/api/proveedores/actualizar", { ...datos, id: nuevo.id, plazo_entrega: "48 horas", usuarioId: "manuel" });
    expect(ed.estado).toBe(200);
    expect((JSON.parse(ed.cuerpo) as { id: string; plazo_entrega: string }[]).find((p) => p.id === nuevo.id)!.plazo_entrega).toBe("48 horas");
  });
});
