import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { abrir, todos, uno } from "../src/db/db.js";
import { calcularCompra } from "../src/calculo.js";
import { aprobarOrden } from "../src/servicios/aprobacion.js";
import { buscarEnCatalogo, claveProducto, listarCatalogo } from "../src/servicios/catalogo.js";
import { decidirEquivalencia } from "../src/servicios/equivalencias.js";
import { estadoSolicitud } from "../src/servicios/gold.js";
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

    // mismo producto con OTRO código: se reutiliza y el código es el de la solicitud nueva
    expect(buscarEnCatalogo(db, "B", "Toalla de papel interfoliada doble hoja", [item("P01")])).toMatchObject({ codigo: "P01", veredicto: "equivalente", factor: 1, solicitudId: "SC-001" });
    // el código SOL-001 en una solicitud donde ese código es OTRO producto: no se reutiliza
    expect(buscarEnCatalogo(db, "B", "Toalla de papel interfoliada doble hoja", [item("SOL-001", { producto: "Cinta de embalaje", especificacion: "48 mm", unidad: "rollo" })])).toBeUndefined();
    // mismo producto pero otra especificación (hoja simple) u otra unidad: no se reutiliza
    expect(buscarEnCatalogo(db, "B", "Toalla de papel interfoliada doble hoja", [item("P01", { especificacion: "Hoja simple, paquete de 150 hojas" })])).toBeUndefined();
    expect(buscarEnCatalogo(db, "B", "Toalla de papel interfoliada doble hoja", [item("P01", { unidad: "caja" })])).toBeUndefined();
    // otro proveedor u otra descripción: no
    expect(buscarEnCatalogo(db, "A", "Toalla de papel interfoliada doble hoja", [item("P01")])).toBeUndefined();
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
