import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ejecutar, enTransaccion, evento, uno, type Db } from "../db/db.js";
import { soles } from "../normalizar.js";
import { huellaDe } from "../ordenes.js";
import type { LineaCotizada } from "../tipos.js";
import { lineasComprador, obtenerComprador, type Comprador } from "./comprador.js";
import { guardarEnCatalogo } from "./catalogo.js";
import { estadoSolicitud, type OrdenGuardada } from "./gold.js";

export interface Veredicto { ok: boolean; motivo?: string }

/**
 * Reglas de aprobación (decisiones D06, D11 y D25). La interfaz usa esta misma función para deshabilitar el botón,
 * pero quien manda es el servidor: `aprobarOrden` la vuelve a ejecutar y no confía en lo que diga el cliente.
 */
export function puedeAprobar(db: Db, a: { solicitudId: string; ordenCodigo: string; usuarioId: string; conformidad: boolean }): Veredicto & { orden?: OrdenGuardada } {
  const usuario = uno<{ id: string; nombre: string; rol: string }>(db, "SELECT id, nombre, rol FROM usuario WHERE id=?", a.usuarioId);
  if (!usuario) return { ok: false, motivo: `Usuario desconocido: ${a.usuarioId}` };
  const estado = estadoSolicitud(db, a.solicitudId);
  const orden = estado.ordenes.find((o) => o.codigo === a.ordenCodigo);
  if (!orden) return { ok: false, motivo: `No existe una orden vigente ${a.ordenCodigo}` };
  if (orden.aprobada) return { ok: false, motivo: `${a.ordenCodigo} ya fue aprobada por ${orden.aprobada.por}` };
  if (estado.dudas.length > 0) return { ok: false, motivo: `Falta resolver ${estado.dudas.length} equivalencia(s) dudosa(s)` };
  if (estado.sinProponer > 0) return { ok: false, motivo: `Hay ${estado.sinProponer} línea(s) sin equivalencia propuesta` };
  if (estado.sinCobertura.length > 0) return { ok: false, motivo: `Sin oferta equivalente para: ${estado.sinCobertura.join(", ")}` };
  if (usuario.rol !== "jefe") return { ok: false, motivo: "Solo el Jefe de compras puede aprobar" };
  const decidio = uno(db, `SELECT 1 FROM equivalencia e JOIN linea l ON l.id=e.linea_id JOIN documento d ON d.id=l.documento_id
                           WHERE d.solicitud_id=? AND e.decidido_por=? LIMIT 1`, a.solicitudId, a.usuarioId);
  if (decidio) return { ok: false, motivo: "Quien resolvió las equivalencias no puede aprobar la misma compra (segregación de funciones)" };
  if (!a.conformidad) return { ok: false, motivo: "Falta marcar la conformidad (la orden queda final y no se puede deshacer)" };
  // Integridad: el contenido guardado debe producir la huella guardada (detecta ediciones directas a la base).
  const huella = huellaDe({ proveedorId: orden.proveedor.id, lineas: orden.lineas, subtotalCents: orden.subtotalCents, igvCents: orden.igvCents, totalCents: orden.totalCents });
  if (huella !== orden.huella) return { ok: false, motivo: `${a.ordenCodigo}: el contenido no coincide con su huella (fue modificado). Recalcula.` };
  return { ok: true, orden };
}

export function aprobarOrden(db: Db, a: { solicitudId: string; ordenCodigo: string; usuarioId: string; conformidad: boolean; salidaDir?: string }): { archivoCorreo: string } {
  const v = puedeAprobar(db, a);
  if (!v.ok || !v.orden) throw new Error(v.motivo ?? "No se puede aprobar");
  const orden = v.orden;
  const nombre = uno<{ nombre: string }>(db, "SELECT nombre FROM usuario WHERE id=?", a.usuarioId)!.nombre;
  return enTransaccion(db, () => {
    ejecutar(db, "INSERT INTO aprobacion(orden_id, usuario_id, huella, aprobada_en) VALUES (?,?,?,?)", orden.dbId, a.usuarioId, orden.huella, new Date().toISOString());
    evento(db, { solicitud: a.solicitudId, actor: "persona", usuario: a.usuarioId, paso: "aprobacion", detalle: `${nombre} aprobó ${orden.codigo} por ${soles(orden.totalCents)}`, entrada: orden.huella });
    // Aprobar una orden también valida las equivalencias que la sustentan: pasan al catálogo reutilizable
    // (sin pisar lo que una persona ya hubiera decidido a mano).
    for (const l of orden.lineas) {
      // La línea comprada se identifica por descripción, presentación y producto pedido, con equivalencia final «equivalente»:
      // un proveedor puede ofrecer el mismo producto en dos presentaciones con factores distintos.
      const f = uno<{ datos: string; factor: number | null }>(db, `SELECT l.datos, e.factor FROM linea l JOIN documento d ON d.id=l.documento_id JOIN equivalencia e ON e.linea_id=l.id
        WHERE d.solicitud_id=? AND d.proveedor_id=? AND json_extract(l.datos,'$.descripcion')=? AND json_extract(l.datos,'$.unidad_venta')=?
          AND e.codigo_solicitud=? AND e.veredicto_final='equivalente' ORDER BY l.id LIMIT 1`, a.solicitudId, l.proveedor, l.descripcion, l.unidadVenta, l.codigoSolicitud);
      if (f) guardarEnCatalogo(db, { solicitudId: a.solicitudId, codigo: l.codigoSolicitud, proveedorId: l.proveedor, linea: JSON.parse(f.datos) as LineaCotizada,
        veredicto: "equivalente", factor: f.factor, usuarioId: a.usuarioId, cuando: new Date().toISOString(), pisar: false });
    }
    const archivoCorreo = escribirCorreo(orden, nombre, a.solicitudId, a.salidaDir ?? "salida", obtenerComprador(db));
    evento(db, { solicitud: a.solicitudId, actor: "codigo", paso: "correo", detalle: `Correo simulado escrito para ${orden.proveedor.correo} (no se envió por red)`, salida: archivoCorreo });
    return { archivoCorreo };
  });
}

/** Ampliación opcional: el «envío» solo escribe un .eml. Rechaza cualquier dominio que no sea de prueba. */
function escribirCorreo(o: OrdenGuardada, aprobador: string, solicitudId: string, salidaDir: string, comprador: Comprador): string {
  if (!o.proveedor.correo.endsWith(".example.com")) throw new Error("Seguridad: solo se permiten correos de prueba (.example.com)");
  const dir = join(salidaDir, "outbox");
  mkdirSync(dir, { recursive: true });
  const detalle = o.lineas.map((l) => `- ${l.descripcion}: ${l.cantidadVenta} x ${l.unidadVenta} a ${soles(l.precioNetoCents)} = ${soles(l.subtotalCents)}`).join("\n");
  const cuerpo = [
    `To: ${o.proveedor.correo}`, `Subject: Orden de compra N.º ${o.numero} - ${comprador.razonSocial}`, "",
    `Estimado/a ${o.proveedor.contacto}:`, "", "Adjuntamos la orden de compra aprobada:", detalle, "",
    `Subtotal ${soles(o.subtotalCents)} | IGV ${soles(o.igvCents)} | Total ${soles(o.totalCents)}`,
    `Plazo de entrega: ${o.proveedor.plazo_entrega}. Forma de pago: ${o.proveedor.forma_pago}.`, "",
    `Comprador: ${lineasComprador(comprador).join(" | ")}`, `Aprobada por: ${aprobador} · huella ${o.huella.slice(0, 12)}…`, "(Correo simulado: no se envió por red.)",
  ].join("\n");
  const archivo = join(dir, `${solicitudId}-${o.codigo}.eml`);
  writeFileSync(archivo, cuerpo);
  return archivo;
}
