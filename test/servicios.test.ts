import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { abrir, ejecutar, todos, uno } from "../src/db/db.js";
import { registrarDocumento, leerDocumento } from "../src/servicios/documentos.js";
import { decidirEquivalencia, proponerEquivalencias } from "../src/servicios/equivalencias.js";
import { aprobarOrden, puedeAprobar } from "../src/servicios/aprobacion.js";
import { estadoSolicitud, ordenesVigentes } from "../src/servicios/gold.js";
import { crearSolicitud, sembrar, validarSolicitud } from "../src/servicios/base.js";
import { devolucionVigente, devolverSolicitud, enviarARevision, envioVigente } from "../src/servicios/revision.js";
import { comparativo, puntosDeRevision } from "../src/servidor/consultas.js";
import { lineas } from "./fixtures.js";
import { ARCHIVOS, dirTemporal, llmGuionado, montar } from "./ayudas.js";

const S = "SC-001";
const dudas = (db: ReturnType<typeof abrir>) => estadoSolicitud(db, S).dudas;
const resolverDudas = (db: ReturnType<typeof abrir>, por: string) => {
  for (const d of dudas(db)) decidirEquivalencia(db, { solicitudId: S, lineaId: d.lineaId, veredicto: "equivalente", usuarioId: por, motivo: "prueba" });
};
const intentar = (db: ReturnType<typeof abrir>, por: string, orden = "OC-B", conformidad = true) =>
  puedeAprobar(db, { solicitudId: S, ordenCodigo: orden, usuarioId: por, conformidad });

describe("flujo completo sobre SQLite (agente falso)", () => {
  it("guarda el original (bronce), el contrato (silver) y calcula el resultado de referencia (gold)", async () => {
    const { db, prop } = await montar();
    expect(uno<{ n: number }>(db, "SELECT COUNT(*) n FROM documento")!.n).toBe(3);
    expect(uno<{ n: number }>(db, "SELECT COUNT(*) n FROM linea")!.n).toBe(14);
    expect(prop).toEqual({ deMatriz: 0, deAgente: 14 });
    const e = estadoSolicitud(db, S);
    expect(e.ordenes.map((o) => o.codigo)).toEqual(["OC-B", "OC-C"]);
    expect(e.totalCents).toBe(304558);
    expect(e.provisional).toBe(true);
    expect(e.ordenes.every((o) => o.aprobada === null)).toBe(true); // las órdenes nacen sin aprobar
  });

  it("cada duda dice su impacto, calculado por código", async () => {
    const { db } = await montar();
    const d = dudas(db);
    expect(d).toHaveLength(2);
    expect(d.every((x) => x.impacto === "No cambia el resultado")).toBe(true);
  });

  it("cargar dos veces el mismo archivo no lo duplica ni vuelve a consultar al agente", async () => {
    const { db, llm, ids } = await montar();
    const [f, p] = ARCHIVOS[0]!;
    const otra = registrarDocumento(db, { solicitudId: S, proveedorId: p, archivo: f, bytes: readFileSync(`data/sc02/${f}`) });
    expect(otra).toEqual({ id: ids[0], nuevo: false });
    const antes = llm.extracciones;
    expect((await leerDocumento(db, llm, ids[0]!)).reutilizada).toBe(true);
    expect(llm.extracciones).toBe(antes);
  });

  it("rechaza de forma explícita un formato que no sabe leer", async () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02", S);
    expect(() => registrarDocumento(db, { solicitudId: S, proveedorId: "A", archivo: "oferta.xyz", bytes: Buffer.from("x") })).toThrow(/Formato no soportado/);
  });
});

describe("contraste con la lectura directa (D03)", () => {
  it("detiene si el agente se equivoca en el IGV, aunque la cita sea válida", async () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02", S);
    const id = registrarDocumento(db, { solicitudId: S, proveedorId: "B", archivo: "cotizacion_proveedor_B.csv", bytes: readFileSync("data/sc02/cotizacion_proveedor_B.csv") }).id;
    const malo = { ...llmGuionado(), async completar() { return JSON.stringify({ lineas: lineas.filter((l) => l.proveedor === "B").map((l) => ({ ...l, precio_incluye_igv: false })) }); } };
    await expect(leerDocumento(db, malo, id)).rejects.toThrow(/IGV distinto/);
    expect(uno<{ n: number }>(db, "SELECT COUNT(*) n FROM linea")!.n).toBe(0);
    expect((await leerDocumento(db, malo, id, { aceptarDiscrepancias: true })).discrepancias.length).toBeGreaterThan(0);
  });
});

describe("aprobación: reglas que impone el servidor", () => {
  it("no se puede aprobar mientras haya dudas", async () => {
    const { db } = await montar();
    expect(intentar(db, "carlos").motivo).toMatch(/dudosa/);
  });

  it("solo el Jefe aprueba; quien resolvió las dudas no puede aprobar; hace falta la conformidad", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    expect(intentar(db, "ana").motivo).toMatch(/Solo el Jefe/);
    expect(intentar(db, "carlos", "OC-B", false).motivo).toMatch(/conformidad/);
    expect(intentar(db, "carlos").ok).toBe(true);
  });

  it("segregación de funciones: si el Jefe resolvió las dudas, no aprueba", async () => {
    const { db } = await montar();
    resolverDudas(db, "carlos");
    expect(intentar(db, "carlos").motivo).toMatch(/segregación/);
  });

  it("aprobar escribe el correo simulado y no se puede repetir", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    const dir = dirTemporal();
    const { archivoCorreo } = aprobarOrden(db, { solicitudId: S, ordenCodigo: "OC-C", usuarioId: "carlos", conformidad: true, salidaDir: dir });
    expect(readFileSync(archivoCorreo, "utf8")).toMatch(/To: ventas@insumos-surco\.example\.com/);
    expect(intentar(db, "carlos", "OC-C").motivo).toMatch(/ya fue aprobada/);
    expect(intentar(db, "carlos", "OC-B").ok).toBe(true); // aprobar una no aprueba la otra
  });

  it("si una equivalencia cambia el contenido de una orden aprobada, la aprobación no cubre la nueva", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    aprobarOrden(db, { solicitudId: S, ordenCodigo: "OC-C", usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    const antes = ordenesVigentes(db, S).find((o) => o.codigo === "OC-C")!;
    const papelC = uno<{ id: number }>(db, "SELECT l.id FROM linea l JOIN documento d ON d.id=l.documento_id WHERE d.proveedor_id='C' AND l.datos LIKE '%jumbo de hoja doble%'")!.id;
    decidirEquivalencia(db, { solicitudId: S, lineaId: papelC, veredicto: "no_equivalente", usuarioId: "ana", motivo: "prueba" });
    const despues = ordenesVigentes(db, S).find((o) => o.codigo === "OC-C")!;
    expect(despues.huella).not.toBe(antes.huella);
    expect(despues.aprobada).toBeNull();
  });

  it("detecta una orden editada directamente en la base (huella)", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    const o = ordenesVigentes(db, S)[0]!;
    ejecutar(db, "UPDATE orden_linea SET datos=json_set(datos,'$.subtotalCents',1) WHERE orden_id=? AND idx=0", o.dbId);
    expect(intentar(db, "carlos", o.codigo).motivo).toMatch(/huella/);
  });

  it("un correo fuera de .example.com se rechaza y la aprobación se revierte", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    ejecutar(db, "UPDATE proveedor SET correo='ventas@empresa-real.com' WHERE id='B'");
    expect(() => aprobarOrden(db, { solicitudId: S, ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() })).toThrow(/Seguridad/);
    expect(uno<{ n: number }>(db, "SELECT COUNT(*) n FROM aprobacion")!.n).toBe(0);
  });
});

describe("matriz reutilizable (D20) e historial", () => {
  it("lo aprobado se reutiliza en otra solicitud sin volver a consultar esas líneas al agente", async () => {
    const { db, llm } = await montar();
    resolverDudas(db, "ana");
    aprobarOrden(db, { solicitudId: S, ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    aprobarOrden(db, { solicitudId: S, ordenCodigo: "OC-C", usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    const antes = llm.lineasConsultadas;
    const r = await montar("SC-002", db, llm);
    expect(r.prop.deMatriz).toBe(8); // 6 líneas de las órdenes aprobadas + las 2 que decidió una persona
    expect(r.prop.deAgente).toBe(6);
    expect(llm.lineasConsultadas - antes).toBe(6);
    expect(estadoSolicitud(db, "SC-002").dudas).toHaveLength(0);
    expect(estadoSolicitud(db, "SC-002").totalCents).toBe(304558);
  });

  it("el historial y las aprobaciones son de solo agregado", async () => {
    const { db } = await montar();
    expect(() => ejecutar(db, "UPDATE evento SET detalle='x'")).toThrow(/solo agregado/);
    expect(() => ejecutar(db, "DELETE FROM evento")).toThrow(/solo agregado/);
    resolverDudas(db, "ana");
    aprobarOrden(db, { solicitudId: S, ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    expect(() => ejecutar(db, "DELETE FROM aprobacion")).toThrow(/solo agregado/);
    const pasos = todos<{ actor: string; paso: string }>(db, "SELECT actor, paso FROM evento ORDER BY id");
    expect(pasos.some((e) => e.actor === "agente" && e.paso === "lectura")).toBe(true);
    expect(pasos.some((e) => e.actor === "persona" && e.paso === "aprobacion")).toBe(true);
    expect(existsSync("salida")).toBeDefined();
  });
});

describe("solicitudes nuevas", () => {
  const items = [{ producto: "Tijeras de oficina", especificacion: "Acero, 21 cm", cantidad: 30, unidad: "unidad" }, { producto: "Cinta adhesiva", especificacion: "", cantidad: 12, unidad: "rollo" }];

  it("crea una solicitud con id siguiente y códigos de producto automáticos", () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02", "SC-001");
    const id = crearSolicitud(db, { titulo: "Material de oficina", items, usuarioId: "ana" });
    expect(id).toBe("SC-002");
    expect(todos<{ codigo: string }>(db, "SELECT codigo FROM solicitud_item WHERE solicitud_id=? ORDER BY codigo", id).map((x) => x.codigo)).toEqual(["P01", "P02"]);
    expect(crearSolicitud(db, { titulo: "Otra", items })).toBe("SC-003");
    expect(todos<{ detalle: string }>(db, "SELECT detalle FROM evento WHERE solicitud_id=?", id)[0]!.detalle).toMatch(/creada con 2 producto/);
  });

  it("rechaza lo inválido con mensajes que dicen qué corregir", () => {
    expect(validarSolicitud("", items)).toContain("Falta el título de la solicitud");
    expect(validarSolicitud("x", [])).toContain("Agrega al menos un producto");
    expect(validarSolicitud("x", [{ producto: "", especificacion: "", cantidad: 0, unidad: "" }])).toEqual([
      "Producto 1: falta el nombre del producto", "Producto 1: la cantidad debe ser un número entero mayor que 0", "Producto 1: falta la unidad (paquete, unidad, kg…)"]);
    expect(validarSolicitud("x", [{ ...items[0]!, cantidad: 2.5 }])[0]).toMatch(/entero/);
    expect(validarSolicitud("x", Array.from({ length: 31 }, () => items[0]!))).toContain("Máximo 30 productos por solicitud");
    expect(() => crearSolicitud(abrir(":memory:"), { titulo: "", items })).toThrow(/título/);
  });

  it("una solicitud nueva está aislada de las demás", async () => {
    const { db } = await montar();
    const id = crearSolicitud(db, { titulo: "Vacía", items });
    const e = estadoSolicitud(db, id);
    expect(e.ordenes).toHaveLength(0);
    expect(e.totalCents).toBe(0);
    expect(estadoSolicitud(db, S).totalCents).toBe(304558);
  });
});

describe("envío al Jefe y comparativo explicado", () => {
  it("no se puede enviar con dudas pendientes; al resolverlas sí, y queda constancia", async () => {
    const { db } = await montar();
    expect(() => enviarARevision(db, { solicitudId: S, usuarioId: "ana" })).toThrow(/pendientes/);
    resolverDudas(db, "ana");
    enviarARevision(db, { solicitudId: S, usuarioId: "ana" });
    expect(envioVigente(db, S)).toMatchObject({ por: "Ana Soto" });
    expect(todos<{ detalle: string }>(db, "SELECT detalle FROM evento WHERE paso='envio'")[0]!.detalle).toMatch(/Ana Soto envió/);
  });
  it("si después del envío cambia una equivalencia, el envío caduca", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    enviarARevision(db, { solicitudId: S, usuarioId: "ana" });
    const id = uno<{ id: number }>(db, "SELECT l.id FROM linea l JOIN documento d ON d.id=l.documento_id WHERE d.proveedor_id='C' AND l.datos LIKE '%jumbo de hoja doble%'")!.id;
    decidirEquivalencia(db, { solicitudId: S, lineaId: id, veredicto: "no_equivalente", usuarioId: "ana" });
    expect(envioVigente(db, S)).toBeNull();
  });
  it("no se envía lo que ya está aprobado ni con un usuario desconocido", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    expect(() => enviarARevision(db, { solicitudId: S, usuarioId: "nadie" })).toThrow(/desconocido/);
    for (const o of ["OC-B", "OC-C"]) aprobarOrden(db, { solicitudId: S, ordenCodigo: o, usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    expect(() => enviarARevision(db, { solicitudId: S, usuarioId: "ana" })).toThrow(/ya están aprobadas/);
  });
  it("cada línea del comparativo trae el motivo por el que se usa o se descarta", async () => {
    const { db } = await montar();
    const filas = comparativo(db, S).flatMap((b) => b.filas);
    expect(filas.every((f) => f.motivo.length > 0)).toBe(true);
    expect(filas.find((f) => f.decision === "no equivalente")?.motivo).toBe("fixture");
  });
});

describe("devolver, motivo obligatorio y puntos a revisar", () => {
  it("resolver una duda exige un motivo propio; corregir una línea que no era duda no lo exige", async () => {
    const { db } = await montar();
    const d = estadoSolicitud(db, S).dudas[0]!;
    expect(() => decidirEquivalencia(db, { solicitudId: S, lineaId: d.lineaId, veredicto: "equivalente", usuarioId: "ana" })).toThrow(/motivo/);
    expect(() => decidirEquivalencia(db, { solicitudId: S, lineaId: d.lineaId, veredicto: "equivalente", usuarioId: "ana", motivo: "ok" })).toThrow(/motivo/);
    expect(() => decidirEquivalencia(db, { solicitudId: S, lineaId: d.lineaId, veredicto: "equivalente", usuarioId: "ana", motivo: "Trae espuma según el catálogo" })).not.toThrow();
  });

  it("solo el Jefe devuelve, con un motivo; la devolución queda hasta que el analista reenvía", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    enviarARevision(db, { solicitudId: S, usuarioId: "ana" });
    expect(() => devolverSolicitud(db, { solicitudId: S, usuarioId: "ana", motivo: "No me convence" })).toThrow(/Solo el Jefe/);
    expect(() => devolverSolicitud(db, { solicitudId: S, usuarioId: "carlos", motivo: " " })).toThrow(/motivo/);
    devolverSolicitud(db, { solicitudId: S, usuarioId: "carlos", motivo: "Falta confirmar el stock de C" });
    expect(devolucionVigente(db, S)).toMatchObject({ por: "Carlos Ruiz", motivo: "Falta confirmar el stock de C" });
    expect(envioVigente(db, S)).toBeNull();
    enviarARevision(db, { solicitudId: S, usuarioId: "ana" });
    expect(devolucionVigente(db, S)).toBeNull();
    expect(envioVigente(db, S)).not.toBeNull();
  });

  it("no se devuelve lo que ya está aprobado", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    for (const o of ["OC-B", "OC-C"]) aprobarOrden(db, { solicitudId: S, ordenCodigo: o, usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    expect(() => devolverSolicitud(db, { solicitudId: S, usuarioId: "carlos", motivo: "Ya no" })).toThrow(/ya están aprobadas/);
  });

  it("los puntos a revisar avisan del stock sin confirmar y de las dudas que alguien aceptó", async () => {
    const { db } = await montar();
    resolverDudas(db, "ana");
    let p = puntosDeRevision(db, S, estadoSolicitud(db, S));
    expect(p["OC-C"]!.filter((x) => /no declaró stock/.test(x))).toHaveLength(2); // toalla y desinfectante de C
    expect(p["OC-B"]).toEqual([]);
    // una línea que el agente dio por dudosa y una persona aceptó, y que termina en la orden
    const b = uno<{ id: number }>(db, "SELECT l.id FROM linea l JOIN documento d ON d.id=l.documento_id WHERE d.proveedor_id='B' AND l.datos LIKE '%con espuma%'")!.id;
    ejecutar(db, "UPDATE equivalencia SET veredicto_agente='dudoso', veredicto_final='dudoso' WHERE linea_id=?", b);
    decidirEquivalencia(db, { solicitudId: S, lineaId: b, veredicto: "equivalente", usuarioId: "ana", motivo: "El proveedor confirmó por teléfono que trae espuma" });
    p = puntosDeRevision(db, S, estadoSolicitud(db, S));
    expect(p["OC-B"]!.some((x) => /Ana Soto la aceptó: «El proveedor confirmó por teléfono que trae espuma»/.test(x))).toBe(true);
  });
});
