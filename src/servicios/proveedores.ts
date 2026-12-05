import { ejecutar, todos, uno, type Db } from "../db/db.js";
import { PLAZO_DESCONOCIDO, plazoEnHoras } from "../calculo.js";
import { PROVEEDOR_IDS, type Proveedor } from "../tipos.js";
import { esAdmin } from "./comprador.js";

/** Un proveedor tal como lo ve el módulo: sus datos, cuánto se usa y quién lo tocó por última vez. */
export interface ProveedorFicha extends Proveedor {
  documentos: number; ordenes: number; catalogo: number;
  actualizadoEn: string | null; actualizadoPor: string | null;
}
export type DatosProveedor = Pick<Proveedor, "razon_social" | "contacto" | "correo" | "plazo_entrega" | "forma_pago">;

const LIMITE = 120;

export function listarProveedores(db: Db): ProveedorFicha[] {
  return todos<{ id: string; razon_social: string; contacto: string; correo: string; plazo_entrega: string; forma_pago: string; actualizado_en: string | null; actualizado_por: string | null; documentos: number; ordenes: number; catalogo: number }>(db,
    `SELECT p.id, p.razon_social, p.contacto, p.correo, p.plazo_entrega, p.forma_pago, p.actualizado_en, p.actualizado_por,
       (SELECT COUNT(*) FROM documento d WHERE d.proveedor_id=p.id) AS documentos,
       (SELECT COUNT(*) FROM orden o WHERE o.proveedor_id=p.id) AS ordenes,
       (SELECT COUNT(*) FROM catalogo_equivalencia c WHERE c.proveedor_id=p.id) AS catalogo
     FROM proveedor p ORDER BY p.id`)
    .map((r) => ({ id: r.id, razon_social: r.razon_social, contacto: r.contacto, correo: r.correo, plazo_entrega: r.plazo_entrega, forma_pago: r.forma_pago,
      documentos: r.documentos, ordenes: r.ordenes, catalogo: r.catalogo, actualizadoEn: r.actualizado_en, actualizadoPor: r.actualizado_por }));
}

/** Valida los datos y devuelve los errores en español (vacío = válidos). `idActual` es el proveedor que se edita (para no chocar consigo mismo). */
export function validarProveedor(db: Db, d: DatosProveedor, idActual?: string): string[] {
  const e: string[] = [];
  const razon = d.razon_social.trim();
  if (!razon) e.push("Falta la razón social del proveedor");
  else if (todos<{ id: string; razon_social: string }>(db, "SELECT id, razon_social FROM proveedor").some((p) => p.id !== idActual && p.razon_social.trim().toLowerCase() === razon.toLowerCase())) e.push("Ya existe un proveedor con esa razón social");
  if (!d.correo.trim()) e.push("Falta el correo del proveedor");
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.correo.trim())) e.push("El correo no parece válido");
  if (d.plazo_entrega.trim() && plazoEnHoras(d.plazo_entrega) === PLAZO_DESCONOCIDO) e.push("El plazo de entrega no se entiende: escribe, por ejemplo, «48 horas», «3 días» o «Inmediato»");
  for (const k of ["razon_social", "contacto", "correo", "plazo_entrega", "forma_pago"] as const) if (d[k].length > LIMITE) e.push(`«${k}» supera ${LIMITE} caracteres`);
  return e;
}

function exigirAdmin(db: Db, usuarioId: string): string {
  const usuario = uno<{ nombre: string }>(db, "SELECT nombre FROM usuario WHERE id=?", usuarioId);
  if (!usuario) throw new Error("Usuario desconocido");
  if (!esAdmin(db, usuarioId)) throw new Error("Solo el administrador puede cambiar los proveedores");
  return usuario.nombre;
}

const limpio = (d: DatosProveedor): DatosProveedor => ({ razon_social: d.razon_social.trim(), contacto: d.contacto.trim(), correo: d.correo.trim(), plazo_entrega: d.plazo_entrega.trim(), forma_pago: d.forma_pago.trim() });

/** Da de alta un proveedor con la primera letra libre (A–Z). Devuelve su ficha. */
export function crearProveedor(db: Db, d: DatosProveedor, usuarioId: string): ProveedorFicha {
  const nombre = exigirAdmin(db, usuarioId);
  const errores = validarProveedor(db, d);
  if (errores.length) throw new Error(errores.join(". "));
  const usadas = new Set(todos<{ id: string }>(db, "SELECT id FROM proveedor").map((p) => p.id));
  const id = PROVEEDOR_IDS.find((l) => !usadas.has(l));
  if (!id) throw new Error(`Ya hay ${PROVEEDOR_IDS.length} proveedores: es el máximo (una letra por proveedor)`);
  const c = limpio(d);
  ejecutar(db, "INSERT INTO proveedor(id, razon_social, contacto, correo, plazo_entrega, forma_pago, actualizado_en, actualizado_por) VALUES (?,?,?,?,?,?,?,?)",
    id, c.razon_social, c.contacto, c.correo, c.plazo_entrega, c.forma_pago, new Date().toISOString(), nombre);
  return listarProveedores(db).find((p) => p.id === id)!;
}

/** Cambia los datos de un proveedor. La letra no cambia: las órdenes, el catálogo y los documentos ya la usan. */
export function actualizarProveedor(db: Db, id: string, d: DatosProveedor, usuarioId: string): ProveedorFicha {
  const nombre = exigirAdmin(db, usuarioId);
  if (!uno(db, "SELECT 1 FROM proveedor WHERE id=?", id)) throw new Error(`No existe el proveedor ${id}`);
  const errores = validarProveedor(db, d, id);
  if (errores.length) throw new Error(errores.join(". "));
  const c = limpio(d);
  ejecutar(db, "UPDATE proveedor SET razon_social=?, contacto=?, correo=?, plazo_entrega=?, forma_pago=?, actualizado_en=?, actualizado_por=? WHERE id=?",
    c.razon_social, c.contacto, c.correo, c.plazo_entrega, c.forma_pago, new Date().toISOString(), nombre, id);
  return listarProveedores(db).find((p) => p.id === id)!;
}
