import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { abrir, todos, uno } from "../src/db/db.js";
import { calcularCompra } from "../src/calculo.js";
import { aprobarOrden } from "../src/servicios/aprobacion.js";
import { buscarEnCatalogo, claveProducto, listarCatalogo } from "../src/servicios/catalogo.js";
import { decidirEquivalencia } from "../src/servicios/equivalencias.js";
import { estadoSolicitud, recalcular } from "../src/servicios/gold.js";
import type { Equivalencia, ItemSolicitado, LineaCotizada, Proveedor } from "../src/tipos.js";
import { dirTemporal, montar } from "./ayudas.js";

const proveedorC: Proveedor = { id: "C", razon_social: "Insumos Surco S.A.C.", contacto: "Elena", correo: "v@x.example.com", plazo_entrega: "48 horas", forma_pago: "Crédito 15 días" };
const bolsas: ItemSolicitado = { codigo: "P02", producto: "Bolsa para residuos negra", especificacion: "140 litros, paquete de 10 unidades", cantidad: 200, unidad: "paquete" };
// El agente de extracción no conoce lo pedido: cree que la unidad base es la bolsa suelta (100 por fardo).
const fardo: LineaCotizada = { proveedor: "C", descripcion: "Bolsas negras de residuos 140 L", unidad_venta: "fardo de 100 bolsas", unidades_base_por_unidad_venta: 100,
  precio_publicado: 58, precio_incluye_igv: false, stock: null, vigencia: null, cita: "S/ 58.00 el fardo de 100 bolsas" };
const eq = (factor?: number): Equivalencia => ({ indice_linea: 0, codigo_solicitud: "P02", veredicto: "equivalente", motivo: "ok", unidades_pedidas_por_unidad_venta: factor });

describe("conversión a la unidad PEDIDA", () => {
  it("con el factor de la equivalencia, 200 paquetes de 10 bolsas son 20 fardos de 100 (S/ 1160), no 2", () => {
    const r = calcularCompra([bolsas], [fardo], [eq(10)], [proveedorC]);
    expect(r.compras[0]).toMatchObject({ cantidadVenta: 20, cantidadBase: 200, subtotalCents: 116000 });
  });
  it("sin factor (equivalencia antigua) sigue usando lo que extrajo el agente: es justo el error que el factor corrige", () => {
    const r = calcularCompra([bolsas], [fardo], [eq(undefined)], [proveedorC]);
    expect(r.compras[0]).toMatchObject({ cantidadVenta: 2, subtotalCents: 11600 });
  });
});

describe("catálogo de equivalencias", () => {
  it("la llave es el producto pedido (producto + especificación + unidad), no el código de la solicitud", async () => {
    const { db } = await montar();
    for (const d of estadoSolicitud(db, "SC-001").dudas) decidirEquivalencia(db, { solicitudId: "SC-001", lineaId: d.lineaId, veredicto: "equivalente", usuarioId: "ana", motivo: "prueba" });
    aprobarOrden(db, { solicitudId: "SC-001", ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    const toalla = { producto: "Toalla de papel interfoliada", especificacion: "Hoja doble, paquete de 150 hojas", unidad: "paquete" };
    const item = (codigo: string, o: Partial<ItemSolicitado> = {}): ItemSolicitado => ({ codigo, cantidad: 10, ...toalla, ...o });
    const toallaB = { descripcion: "Toalla de papel interfoliada doble hoja", unidad_venta: "paquete 150 hojas" };

    // mismo producto con OTRO código: se reutiliza y el código es el de la solicitud nueva
    expect(buscarEnCatalogo(db, "B", toallaB, [item("P01")])).toMatchObject({ codigo: "P01", veredicto: "equivalente", factor: 1, solicitudId: "SC-001" });
    // el código SOL-001 en una solicitud donde ese código es OTRO producto: no se reutiliza
    expect(buscarEnCatalogo(db, "B", toallaB, [item("SOL-001", { producto: "Cinta de embalaje", especificacion: "48 mm", unidad: "rollo" })])).toBeUndefined();
    // mismo producto pero otra especificación (hoja simple) u otra unidad: no se reutiliza
    expect(buscarEnCatalogo(db, "B", toallaB, [item("P01", { especificacion: "Hoja simple, paquete de 150 hojas" })])).toBeUndefined();
    expect(buscarEnCatalogo(db, "B", toallaB, [item("P01", { unidad: "caja" })])).toBeUndefined();
    // otro proveedor u otra descripción: no
    expect(buscarEnCatalogo(db, "A", toallaB, [item("P01")])).toBeUndefined();
    expect(claveProducto(item("X"))).toBe(claveProducto(item("Y")));
  });

  it("guarda también la conversión, y la equivalencia reutilizada la hereda", async () => {
    const { db, llm } = await montar();
    for (const d of estadoSolicitud(db, "SC-001").dudas) decidirEquivalencia(db, { solicitudId: "SC-001", lineaId: d.lineaId, veredicto: "equivalente", usuarioId: "ana", motivo: "prueba" });
    const docena = listarCatalogo(db).find((e) => e.proveedorId === "C" && /Esponjas/.test(e.descripcion))!;
    expect(docena).toMatchObject({ veredicto: "equivalente", factor: 12, producto: "Esponja de cocina doble uso", aprobadoPorNombre: "Ana Soto", solicitudId: "SC-001" });
    await montar("SC-002", db, llm);
    const f = uno<{ factor: number; origen: string }>(db, `SELECT e.factor, e.origen FROM equivalencia e JOIN linea l ON l.id=e.linea_id JOIN documento d ON d.id=l.documento_id
      WHERE d.solicitud_id='SC-002' AND d.proveedor_id='C' AND json_extract(l.datos,'$.descripcion') LIKE 'Esponjas%'`)!;
    expect(f).toEqual({ factor: 12, origen: "matriz" });
    // la equivalencia reutilizada dice de qué solicitud viene
    const motivo = uno<{ motivo_humano: string }>(db, `SELECT e.motivo_humano FROM equivalencia e JOIN linea l ON l.id=e.linea_id JOIN documento d ON d.id=l.documento_id
      WHERE d.solicitud_id='SC-002' AND d.proveedor_id='C' AND json_extract(l.datos,'$.descripcion') LIKE 'Esponjas%'`)!;
    expect(motivo.motivo_humano).toMatch(/validada por Ana Soto el \d{4}-\d{2}-\d{2} en SC-001$/);
  });

  it("una decisión «no equivalente» también queda en el catálogo, sin conversión", async () => {
    const { db } = await montar();
    const d = estadoSolicitud(db, "SC-001").dudas[0]!;
    decidirEquivalencia(db, { solicitudId: "SC-001", lineaId: d.lineaId, veredicto: "no_equivalente", usuarioId: "ana", motivo: "no lo compramos" });
    const e = todos<{ veredicto: string; factor: number | null }>(db, "SELECT veredicto, factor FROM catalogo_equivalencia");
    expect(e).toEqual([{ veredicto: "no_equivalente", factor: null }]);
  });

  it("una base con el catálogo anterior (sin origen) se migra: entradas viejas sin origen, nuevas con origen", () => {
    const archivo = join(dirTemporal(), "vieja-catalogo.db");
    const vieja = new DatabaseSync(archivo);
    vieja.exec(`CREATE TABLE catalogo_equivalencia (proveedor_id TEXT NOT NULL, descripcion_norm TEXT NOT NULL, producto_clave TEXT NOT NULL, descripcion TEXT NOT NULL, unidad_venta TEXT NOT NULL,
      producto TEXT NOT NULL, especificacion TEXT NOT NULL, unidad TEXT NOT NULL, veredicto TEXT NOT NULL, factor REAL, aprobado_por TEXT NOT NULL, aprobado_en TEXT NOT NULL,
      PRIMARY KEY (proveedor_id, descripcion_norm, producto_clave));
      INSERT INTO catalogo_equivalencia VALUES ('A','x','y','Desc','caja','Prod','','u','equivalente',1,'ana','2026-12-01T00:00:00Z');`);
    vieja.close();
    const db = abrir(archivo);
    expect(todos<{ name: string }>(db, "PRAGMA table_info(catalogo_equivalencia)").map((c) => c.name)).toContain("solicitud_id");
    expect(uno<{ solicitud_id: string | null }>(db, "SELECT solicitud_id FROM catalogo_equivalencia")?.solicitud_id).toBeNull();
  });
});

describe("catálogo: la presentación es parte de la llave", () => {
  // Proveedor B ofrece la misma toalla en dos presentaciones: «paquete 150 hojas» (factor 1, ya en el caso) y «caja de 10 paquetes» (factor 10, más barata).
  const caja: LineaCotizada = { proveedor: "B", descripcion: "Toalla de papel interfoliada doble hoja", unidad_venta: "caja de 10 paquetes", unidades_base_por_unidad_venta: 10,
    precio_publicado: 59, precio_incluye_igv: true, stock: null, cita: "6;Toalla de papel interfoliada doble hoja;caja de 10 paquetes;59,00;" };
  async function conDosPresentaciones() {
    const m = await montar();
    const doc = uno<{ id: number }>(m.db, "SELECT id FROM documento WHERE solicitud_id='SC-001' AND proveedor_id='B'")!;
    const r = m.db.prepare("INSERT INTO linea(documento_id, idx, datos) VALUES (?,?,?)").run(doc.id, 99, JSON.stringify(caja));
    m.db.prepare(`INSERT INTO equivalencia(linea_id, codigo_solicitud, veredicto_agente, motivo_agente, origen, veredicto_final, factor)
      VALUES (?,?,?,?,?,?,?)`).run(Number(r.lastInsertRowid), "SOL-001", "equivalente", "prueba", "agente", "equivalente", 10);
    recalcular(m.db, "SC-001");
    for (const d of estadoSolicitud(m.db, "SC-001").dudas) decidirEquivalencia(m.db, { solicitudId: "SC-001", lineaId: d.lineaId, veredicto: "equivalente", usuarioId: "ana", motivo: "prueba" });
    return m;
  }

  it("al aprobar, el catálogo guarda el factor de la presentación realmente comprada", async () => {
    const { db } = await conDosPresentaciones();
    const oc = estadoSolicitud(db, "SC-001").ordenes.find((o) => o.codigo === "OC-B")!;
    expect(oc.lineas.find((l) => l.codigoSolicitud === "SOL-001")).toMatchObject({ unidadVenta: "caja de 10 paquetes" });
    aprobarOrden(db, { solicitudId: "SC-001", ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    const toallas = listarCatalogo(db).filter((e) => e.proveedorId === "B" && /Toalla/.test(e.descripcion));
    expect(toallas.map((e) => [e.unidadVenta, e.factor])).toEqual([["caja de 10 paquetes", 10]]);
  });

  it("las dos presentaciones quedan diferenciadas en el catálogo y cada una se reutiliza con su propio factor", async () => {
    const { db } = await conDosPresentaciones();
    const paquete = uno<{ id: number }>(db, `SELECT l.id FROM linea l JOIN documento d ON d.id=l.documento_id
      WHERE d.solicitud_id='SC-001' AND d.proveedor_id='B' AND json_extract(l.datos,'$.unidad_venta')='paquete 150 hojas'`)!;
    decidirEquivalencia(db, { solicitudId: "SC-001", lineaId: paquete.id, veredicto: "equivalente", usuarioId: "ana", motivo: "misma toalla, otro empaque" });
    aprobarOrden(db, { solicitudId: "SC-001", ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    const toallas = listarCatalogo(db).filter((e) => e.proveedorId === "B" && /Toalla/.test(e.descripcion)).map((e) => [e.unidadVenta, e.factor]);
    expect(toallas.sort()).toEqual([["caja de 10 paquetes", 10], ["paquete 150 hojas", 1]]);
    const items = todos<ItemSolicitado>(db, "SELECT codigo, producto, especificacion, cantidad, unidad FROM solicitud_item WHERE solicitud_id='SC-001'");
    expect(buscarEnCatalogo(db, "B", caja, items)).toMatchObject({ factor: 10 });
    expect(buscarEnCatalogo(db, "B", { descripcion: caja.descripcion, unidad_venta: "Paquete 150 Hojas" }, items)).toMatchObject({ factor: 1 });
    expect(buscarEnCatalogo(db, "B", { descripcion: caja.descripcion, unidad_venta: "bolsa" }, items)).toBeUndefined();
  });

  it("lo reutilizado del catálogo vuelve a pasar por la verificación del factor: si no sale del texto, queda dudoso", async () => {
    const { db, llm } = await montar();
    for (const d of estadoSolicitud(db, "SC-001").dudas) decidirEquivalencia(db, { solicitudId: "SC-001", lineaId: d.lineaId, veredicto: "equivalente", usuarioId: "ana", motivo: "prueba" });
    // Alguien dejó en el catálogo la docena de esponjas con factor 7: no sale de «docena» ni de ningún número del texto.
    db.prepare("UPDATE catalogo_equivalencia SET factor=7 WHERE proveedor_id='C' AND descripcion LIKE 'Esponjas%'").run();
    await montar("SC-002", db, llm);
    const f = uno<{ veredicto_final: string; motivo_agente: string; origen: string }>(db, `SELECT e.veredicto_final, e.motivo_agente, e.origen FROM equivalencia e JOIN linea l ON l.id=e.linea_id
      JOIN documento d ON d.id=l.documento_id WHERE d.solicitud_id='SC-002' AND d.proveedor_id='C' AND json_extract(l.datos,'$.descripcion') LIKE 'Esponjas%'`)!;
    expect(f.veredicto_final).toBe("dudoso");
    expect(f.origen).toBe("matriz");
    expect(f.motivo_agente).toMatch(/Revisión del código: factor 7/);
    // El resto de lo reutilizado sigue igual.
    const otras = todos<{ veredicto_final: string }>(db, `SELECT e.veredicto_final FROM equivalencia e JOIN linea l ON l.id=e.linea_id JOIN documento d ON d.id=l.documento_id
      WHERE d.solicitud_id='SC-002' AND e.veredicto_final='dudoso'`);
    expect(otras).toHaveLength(1);
  });

  it("una base con el catálogo sin presentación en la llave se migra sin perder entradas", () => {
    const archivo = join(dirTemporal(), "vieja-presentacion.db");
    const vieja = new DatabaseSync(archivo);
    vieja.exec(`CREATE TABLE catalogo_equivalencia (proveedor_id TEXT NOT NULL, descripcion_norm TEXT NOT NULL, producto_clave TEXT NOT NULL, descripcion TEXT NOT NULL, unidad_venta TEXT NOT NULL,
      producto TEXT NOT NULL, especificacion TEXT NOT NULL, unidad TEXT NOT NULL, veredicto TEXT NOT NULL, factor REAL, aprobado_por TEXT NOT NULL, aprobado_en TEXT NOT NULL, solicitud_id TEXT,
      PRIMARY KEY (proveedor_id, descripcion_norm, producto_clave));
      INSERT INTO catalogo_equivalencia VALUES ('A','x','y','Desc','Caja x 24','Prod','','u','equivalente',24,'ana','2026-12-01T00:00:00Z','SC-001');
      INSERT INTO catalogo_equivalencia VALUES ('A','z','y','Otra','Bolsa','Prod','','u','no_equivalente',NULL,'ana','2026-12-01T00:00:00Z',NULL);`);
    vieja.close();
    const db = abrir(archivo);
    const filas = todos<{ unidad_venta_norm: string; factor: number | null; solicitud_id: string | null }>(db, "SELECT unidad_venta_norm, factor, solicitud_id FROM catalogo_equivalencia ORDER BY descripcion_norm");
    expect(filas).toEqual([{ unidad_venta_norm: "caja x 24", factor: 24, solicitud_id: "SC-001" }, { unidad_venta_norm: "bolsa", factor: null, solicitud_id: null }]);
    const pk = todos<{ name: string; pk: number }>(db, "PRAGMA table_info(catalogo_equivalencia)").filter((c) => c.pk > 0).map((c) => c.name);
    expect(pk).toContain("unidad_venta_norm");
    db.close();
    // Abrir otra vez no repite la migración ni duplica filas.
    expect(todos(abrir(archivo), "SELECT 1 FROM catalogo_equivalencia")).toHaveLength(2);
  });
});
