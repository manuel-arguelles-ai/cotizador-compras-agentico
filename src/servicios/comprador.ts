import { ejecutar, uno, type Db } from "../db/db.js";

/** La empresa que compra (en los ejemplos: Distribuciones Altamira S.A.C., ficticia). Un solo registro; de aquí salen todas las órdenes y documentos. */
export interface Comprador {
  razonSocial: string; ruc: string; direccion: string; contacto: string; correo: string; telefono: string;
  actualizadoEn: string | null; actualizadoPor: string | null;
}

export type DatosComprador = Pick<Comprador, "razonSocial" | "ruc" | "direccion" | "contacto" | "correo" | "telefono">;

const LIMITE = 200;

/** Solo el administrador ve y edita los datos de la empresa. */
export function esAdmin(db: Db, usuarioId: string): boolean {
  return uno<{ rol: string }>(db, "SELECT rol FROM usuario WHERE id=?", usuarioId)?.rol === "admin";
}

export function obtenerComprador(db: Db): Comprador {
  const r = uno<{ razon_social: string; ruc: string; direccion: string; contacto: string; correo: string; telefono: string; actualizado_en: string | null; actualizado_por: string | null }>(
    db, "SELECT razon_social, ruc, direccion, contacto, correo, telefono, actualizado_en, actualizado_por FROM comprador WHERE id=1");
  return r
    ? { razonSocial: r.razon_social, ruc: r.ruc, direccion: r.direccion, contacto: r.contacto, correo: r.correo, telefono: r.telefono, actualizadoEn: r.actualizado_en, actualizadoPor: r.actualizado_por }
    : { razonSocial: "", ruc: "", direccion: "", contacto: "", correo: "", telefono: "", actualizadoEn: null, actualizadoPor: null };
}

/** Valida los datos y devuelve los errores en español (vacío = válidos). */
export function validarComprador(d: DatosComprador): string[] {
  const e: string[] = [];
  if (!d.razonSocial.trim()) e.push("Falta la razón social de la empresa");
  if (d.ruc.trim() && !/^\d{11}$/.test(d.ruc.trim())) e.push("El RUC debe tener 11 dígitos");
  if (d.correo.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.correo.trim())) e.push("El correo no parece válido");
  for (const k of ["razonSocial", "ruc", "direccion", "contacto", "correo", "telefono"] as const) if (d[k].length > LIMITE) e.push(`«${k}» supera ${LIMITE} caracteres`);
  return e;
}

export function guardarComprador(db: Db, d: DatosComprador, usuarioId: string): void {
  const usuario = uno<{ nombre: string }>(db, "SELECT nombre FROM usuario WHERE id=?", usuarioId);
  if (!usuario) throw new Error("Usuario desconocido");
  if (!esAdmin(db, usuarioId)) throw new Error("Solo el administrador puede cambiar los datos de la empresa");
  const errores = validarComprador(d);
  if (errores.length) throw new Error(errores.join(". "));
  ejecutar(db, `INSERT INTO comprador(id, razon_social, ruc, direccion, contacto, correo, telefono, actualizado_en, actualizado_por) VALUES (1,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET razon_social=excluded.razon_social, ruc=excluded.ruc, direccion=excluded.direccion, contacto=excluded.contacto, correo=excluded.correo, telefono=excluded.telefono, actualizado_en=excluded.actualizado_en, actualizado_por=excluded.actualizado_por`,
  d.razonSocial.trim(), d.ruc.trim(), d.direccion.trim(), d.contacto.trim(), d.correo.trim(), d.telefono.trim(), new Date().toISOString(), usuario.nombre);
}

/** Líneas de texto con los datos que estén llenos (no se inventa lo que falta). */
export function lineasComprador(c: Comprador): string[] {
  return [c.razonSocial, c.ruc && `RUC ${c.ruc}`, c.direccion, [c.contacto, c.correo, c.telefono].filter(Boolean).join(" · ")].filter(Boolean) as string[];
}
