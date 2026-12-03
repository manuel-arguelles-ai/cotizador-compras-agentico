import { evento, todos, uno, type Db } from "../db/db.js";
import { estadoSolicitud } from "./gold.js";

export interface Envio { por: string; ts: string }
export interface Devolucion { por: string; ts: string; motivo: string }

/**
 * El analista deja la solicitud lista y la envía al Jefe de compras. Solo queda constancia en el historial
 * (no hay avisos por correo): el Jefe la ve marcada como «enviada» en su lista.
 */
export function enviarARevision(db: Db, a: { solicitudId: string; usuarioId: string }): void {
  const u = uno<{ nombre: string; rol: string }>(db, "SELECT nombre, rol FROM usuario WHERE id=?", a.usuarioId);
  if (!u) throw new Error(`Usuario desconocido: ${a.usuarioId}`);
  const e = estadoSolicitud(db, a.solicitudId);
  if (e.provisional) throw new Error("Todavía hay pendientes: resuelve las equivalencias dudosas antes de enviar la solicitud al Jefe");
  if (e.ordenes.length === 0) throw new Error("No hay órdenes que enviar");
  if (e.ordenes.every((o) => o.aprobada)) throw new Error("Las órdenes ya están aprobadas");
  evento(db, { solicitud: a.solicitudId, actor: "persona", usuario: a.usuarioId, paso: "envio", detalle: `${u.nombre} envió la solicitud al Jefe de compras para su aprobación` });
}

/** El Jefe no aprueba y devuelve la solicitud al analista, con un motivo que queda registrado. */
export function devolverSolicitud(db: Db, a: { solicitudId: string; usuarioId: string; motivo: string }): void {
  const u = uno<{ nombre: string; rol: string }>(db, "SELECT nombre, rol FROM usuario WHERE id=?", a.usuarioId);
  if (!u) throw new Error(`Usuario desconocido: ${a.usuarioId}`);
  if (u.rol !== "jefe") throw new Error("Solo el Jefe de compras puede devolver una solicitud");
  const motivo = a.motivo.trim();
  if (motivo.length < 5) throw new Error("Escribe el motivo de la devolución (al menos unas palabras): es lo que verá el analista");
  const e = estadoSolicitud(db, a.solicitudId);
  if (e.ordenes.length > 0 && e.ordenes.every((o) => o.aprobada)) throw new Error("Las órdenes ya están aprobadas");
  evento(db, { solicitud: a.solicitudId, actor: "persona", usuario: a.usuarioId, paso: "devolucion", detalle: `${u.nombre} devolvió la solicitud: «${motivo}»` });
}

type Fila = { id: number; paso: string; ts: string; nombre: string | null; detalle: string };
const filasDeEnvio = (db: Db, solicitudId: string, pasos: string): Fila[] => todos<Fila>(
  db, `SELECT e.id, e.paso, e.ts, u.nombre, e.detalle FROM evento e LEFT JOIN usuario u ON u.id=e.usuario_id
       WHERE e.solicitud_id=? AND e.paso IN (${pasos}) ORDER BY e.id DESC`, solicitudId);

/**
 * Último envío vigente: si después del envío cambió algo (se recalcularon las órdenes) o el Jefe devolvió
 * la solicitud, el envío ya no corresponde a lo que verá el Jefe y se considera caducado.
 */
export function envioVigente(db: Db, solicitudId: string): Envio | null {
  const ultimo = filasDeEnvio(db, solicitudId, "'envio','recalculo','devolucion'")[0];
  return ultimo && ultimo.paso === "envio" ? { por: ultimo.nombre ?? "—", ts: ultimo.ts } : null;
}

/** La devolución sigue vigente hasta que el analista vuelva a enviar la solicitud. */
export function devolucionVigente(db: Db, solicitudId: string): Devolucion | null {
  const ultimo = filasDeEnvio(db, solicitudId, "'envio','devolucion'")[0];
  if (!ultimo || ultimo.paso !== "devolucion") return null;
  return { por: ultimo.nombre ?? "—", ts: ultimo.ts, motivo: ultimo.detalle.match(/«([\s\S]*)»$/)?.[1] ?? "" };
}
