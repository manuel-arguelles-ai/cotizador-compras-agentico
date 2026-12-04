import { ejecutar, todos, uno, type Db } from "../db/db.js";
import { normalizar } from "../normalizar.js";
import type { ItemSolicitado, LineaCotizada } from "../tipos.js";

export { normalizar };

/**
 * Identidad de un producto pedido: producto + especificación + unidad. El código de la solicitud (SOL-001, P04…)
 * NO sirve de llave: solo significa algo dentro de su propia solicitud.
 */
export const claveProducto = (it: Pick<ItemSolicitado, "producto" | "especificacion" | "unidad">) =>
  normalizar(`${it.producto} | ${it.especificacion} | ${it.unidad}`);

export interface EntradaCatalogo {
  proveedorId: string; descripcion: string; unidadVenta: string;
  producto: string; especificacion: string; unidad: string;
  veredicto: "equivalente" | "no_equivalente"; factor: number | null;
  aprobadoPor: string; aprobadoEn: string;
  /** Solicitud en la que se validó (null en entradas anteriores a este dato). */
  solicitudId: string | null;
}

/**
 * Llave de la línea del proveedor: descripción + presentación (unidad de venta), ambas normalizadas.
 * Dos presentaciones del mismo producto («paquete» y «caja de 10 paquetes») traen factores distintos: son entradas distintas.
 */
type LineaCatalogo = Pick<LineaCotizada, "descripcion" | "unidad_venta">;

/**
 * Guarda en el catálogo una equivalencia que una persona validó (decidió ella o la aprobó el Jefe).
 * `pisar`: una decisión explícita reemplaza a la anterior; una aprobación de orden no pisa lo que ya había.
 */
export function guardarEnCatalogo(db: Db, a: { solicitudId: string; codigo: string; proveedorId: string; linea: LineaCatalogo;
  veredicto: "equivalente" | "no_equivalente"; factor: number | null; usuarioId: string; cuando: string; pisar: boolean }): void {
  const it = uno<ItemSolicitado>(db, "SELECT codigo, producto, especificacion, cantidad, unidad FROM solicitud_item WHERE solicitud_id=? AND codigo=?", a.solicitudId, a.codigo);
  if (!it) return;
  const sql = `INSERT INTO catalogo_equivalencia(proveedor_id, descripcion_norm, unidad_venta_norm, producto_clave, descripcion, unidad_venta, producto, especificacion, unidad, veredicto, factor, aprobado_por, aprobado_en, solicitud_id)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)` + (a.pisar
    ? ` ON CONFLICT(proveedor_id, descripcion_norm, unidad_venta_norm, producto_clave) DO UPDATE SET veredicto=excluded.veredicto, factor=excluded.factor, unidad_venta=excluded.unidad_venta, aprobado_por=excluded.aprobado_por, aprobado_en=excluded.aprobado_en, solicitud_id=excluded.solicitud_id`
    : ` ON CONFLICT(proveedor_id, descripcion_norm, unidad_venta_norm, producto_clave) DO NOTHING`);
  ejecutar(db, sql, a.proveedorId, normalizar(a.linea.descripcion), normalizar(a.linea.unidad_venta), claveProducto(it), a.linea.descripcion, a.linea.unidad_venta, it.producto, it.especificacion, it.unidad,
    a.veredicto, a.factor, a.usuarioId, a.cuando, a.solicitudId);
}

/**
 * ¿Ya hay una decisión humana para esta línea del proveedor (misma descripción y misma presentación) frente a alguno de los productos de ESTA solicitud?
 * Solo cuenta si el producto pedido es el mismo (producto, especificación y unidad). Si hay una equivalente y otra no, gana la equivalente.
 */
export function buscarEnCatalogo(db: Db, proveedorId: string, linea: LineaCatalogo, items: ItemSolicitado[]):
  { codigo: string; veredicto: "equivalente" | "no_equivalente"; factor: number | null; nombre: string; aprobadoEn: string; solicitudId: string | null } | undefined {
  const filas = todos<{ producto_clave: string; veredicto: "equivalente" | "no_equivalente"; factor: number | null; nombre: string; aprobado_en: string; solicitud_id: string | null }>(
    db, `SELECT c.producto_clave, c.veredicto, c.factor, u.nombre, c.aprobado_en, c.solicitud_id FROM catalogo_equivalencia c JOIN usuario u ON u.id=c.aprobado_por
         WHERE c.proveedor_id=? AND c.descripcion_norm=? AND c.unidad_venta_norm=?`, proveedorId, normalizar(linea.descripcion), normalizar(linea.unidad_venta));
  const coinciden = filas.flatMap((f) => items.filter((it) => claveProducto(it) === f.producto_clave).map((it) => ({ codigo: it.codigo, veredicto: f.veredicto, factor: f.factor, nombre: f.nombre, aprobadoEn: f.aprobado_en, solicitudId: f.solicitud_id })));
  return coinciden.find((c) => c.veredicto === "equivalente") ?? coinciden[0];
}

/** Todo el catálogo, para mostrarlo: qué producto pedido se acepta (o no) de cada proveedor y con qué conversión. */
export function listarCatalogo(db: Db): (EntradaCatalogo & { aprobadoPorNombre: string; proveedorNombre: string })[] {
  return todos<{ proveedor_id: string; descripcion: string; unidad_venta: string; producto: string; especificacion: string; unidad: string; veredicto: "equivalente" | "no_equivalente"; factor: number | null; aprobado_por: string; aprobado_en: string; nombre: string; proveedor: string; solicitud_id: string | null }>(
    db, `SELECT c.proveedor_id, p.razon_social proveedor, c.solicitud_id, c.descripcion, c.unidad_venta, c.producto, c.especificacion, c.unidad, c.veredicto, c.factor, c.aprobado_por, c.aprobado_en, u.nombre
         FROM catalogo_equivalencia c JOIN usuario u ON u.id=c.aprobado_por JOIN proveedor p ON p.id=c.proveedor_id ORDER BY c.producto, c.proveedor_id, c.descripcion, c.unidad_venta`,
  ).map((r) => ({ proveedorId: r.proveedor_id, descripcion: r.descripcion, unidadVenta: r.unidad_venta, producto: r.producto, especificacion: r.especificacion, unidad: r.unidad,
    veredicto: r.veredicto, factor: r.factor, aprobadoPor: r.aprobado_por, aprobadoEn: r.aprobado_en, aprobadoPorNombre: r.nombre, proveedorNombre: r.proveedor, solicitudId: r.solicitud_id }));
}
