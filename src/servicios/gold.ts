import { avisoDescarteMasivo, type Aviso } from "../avisos.js";
import { calcularCompra } from "../calculo.js";
import { ejecutar, enTransaccion, evento, todos, uno, type Db } from "../db/db.js";
import { soles } from "../normalizar.js";
import { huellaDe } from "../ordenes.js";
import type { Equivalencia, ItemSolicitado, LineaCompra, LineaCotizada, Proveedor } from "../tipos.js";
import { lineasDe, type LineaGuardada } from "./documentos.js";

export interface Contexto {
  items: ItemSolicitado[];
  proveedores: Proveedor[];
  lineas: LineaGuardada[];
  /** Equivalencias con el veredicto FINAL (lo que decidió una persona, o el agente si nadie lo cambió). Mismo orden que `lineas`. */
  equiv: Equivalencia[];
  /** Ids de líneas que todavía no tienen equivalencia propuesta. */
  sinProponer: number[];
}

export function cargarContexto(db: Db, solicitudId: string): Contexto {
  const items = todos<ItemSolicitado>(db, "SELECT codigo, producto, especificacion, cantidad, unidad FROM solicitud_item WHERE solicitud_id=? ORDER BY codigo", solicitudId);
  const proveedores = todos<Proveedor>(db, "SELECT id, razon_social, contacto, correo, plazo_entrega, forma_pago FROM proveedor ORDER BY id");
  const lineas = lineasDe(db, solicitudId);
  const filas = new Map(todos<{ linea_id: number; codigo_solicitud: string | null; veredicto_final: Equivalencia["veredicto"]; motivo_agente: string; factor: number | null }>(
    db, "SELECT linea_id, codigo_solicitud, veredicto_final, motivo_agente, factor FROM equivalencia WHERE linea_id IN (SELECT l.id FROM linea l JOIN documento d ON d.id=l.documento_id WHERE d.solicitud_id=?)", solicitudId,
  ).map((f) => [f.linea_id, f]));
  const sinProponer: number[] = [];
  const equiv = lineas.map((l, i): Equivalencia => {
    const f = filas.get(l.id);
    if (!f) { sinProponer.push(l.id); return { indice_linea: i, codigo_solicitud: null, veredicto: "dudoso", motivo: "Sin proponer" }; }
    return { indice_linea: i, codigo_solicitud: f.codigo_solicitud, veredicto: f.veredicto_final, motivo: f.motivo_agente, unidades_pedidas_por_unidad_venta: f.factor };
  });
  return { items, proveedores, lineas, equiv, sinProponer };
}

const lineasCotizadas = (c: Contexto): LineaCotizada[] => c.lineas.map((l) => l.datos);

/**
 * GOLD: recalcula la compra y las órdenes con las equivalencias vigentes. Se llama cada vez que cambia una equivalencia.
 * Si una orden no cambió (misma huella) se conserva con su aprobación; si cambió, la anterior queda sustituida
 * y la nueva nace sin aprobar. Así una aprobación nunca cubre un contenido distinto del que se aprobó.
 */
export function recalcular(db: Db, solicitudId: string): void {
  const c = cargarContexto(db, solicitudId);
  const { ordenes } = calcularCompra(c.items, lineasCotizadas(c), c.equiv, c.proveedores);
  enTransaccion(db, () => {
    const vigentes = todos<{ id: number; codigo: string; huella: string }>(db, "SELECT id, codigo, huella FROM orden WHERE solicitud_id=? AND vigente=1", solicitudId);
    const cambios: string[] = [];
    for (const o of ordenes) {
      const previa = vigentes.find((v) => v.codigo === o.id);
      if (previa?.huella === o.huella) continue;
      if (previa) ejecutar(db, "UPDATE orden SET vigente=0 WHERE id=?", previa.id);
      const r = ejecutar(db, "INSERT INTO orden(solicitud_id, codigo, proveedor_id, subtotal_cents, igv_cents, total_cents, huella, creada_en) VALUES (?,?,?,?,?,?,?,?)",
        solicitudId, o.id, o.proveedor.id, o.subtotalCents, o.igvCents, o.totalCents, o.huella, new Date().toISOString());
      const id = Number(r.lastInsertRowid);
      o.lineas.forEach((l, idx) => ejecutar(db, "INSERT INTO orden_linea(orden_id, idx, datos) VALUES (?,?,?)", id, idx, JSON.stringify(l)));
      cambios.push(`${o.id}${previa ? " (sustituye a la anterior)" : ""}`);
    }
    for (const v of vigentes) {
      if (!ordenes.some((o) => o.id === v.codigo)) { ejecutar(db, "UPDATE orden SET vigente=0 WHERE id=?", v.id); cambios.push(`${v.codigo} retirada`); }
    }
    if (cambios.length) evento(db, { solicitud: solicitudId, actor: "codigo", paso: "recalculo", detalle: `Comparativo y órdenes recalculados: ${cambios.join(", ")}` });
  });
}

export interface OrdenGuardada {
  dbId: number; codigo: string;
  /** Número de la orden tal como lo ve el proveedor: único por solicitud y proveedor (p. ej. OC-001-B). `codigo` (OC-B) es solo la clave interna. */
  numero: string; proveedor: Proveedor;
  lineas: LineaCompra[]; subtotalCents: number; igvCents: number; totalCents: number; huella: string;
  aprobada: { por: string; usuarioId: string; en: string } | null;
}

export function ordenesVigentes(db: Db, solicitudId: string): OrdenGuardada[] {
  const filas = todos<{ id: number; codigo: string; proveedor_id: string; subtotal_cents: number; igv_cents: number; total_cents: number; huella: string; usuario_id: string | null; nombre: string | null; aprobada_en: string | null }>(
    db, `SELECT o.id, o.codigo, o.proveedor_id, o.subtotal_cents, o.igv_cents, o.total_cents, o.huella, a.usuario_id, u.nombre, a.aprobada_en
         FROM orden o LEFT JOIN aprobacion a ON a.orden_id=o.id LEFT JOIN usuario u ON u.id=a.usuario_id
         WHERE o.solicitud_id=? AND o.vigente=1 ORDER BY o.codigo`, solicitudId);
  return filas.map((f) => ({
    dbId: f.id, codigo: f.codigo, numero: `OC-${solicitudId.replace(/^SC-/, "")}-${f.proveedor_id}`,
    proveedor: uno<Proveedor>(db, "SELECT id, razon_social, contacto, correo, plazo_entrega, forma_pago FROM proveedor WHERE id=?", f.proveedor_id)!,
    lineas: todos<{ datos: string }>(db, "SELECT datos FROM orden_linea WHERE orden_id=? ORDER BY idx", f.id).map((r) => JSON.parse(r.datos) as LineaCompra),
    subtotalCents: f.subtotal_cents, igvCents: f.igv_cents, totalCents: f.total_cents, huella: f.huella,
    aprobada: f.usuario_id ? { por: f.nombre!, usuarioId: f.usuario_id, en: f.aprobada_en! } : null,
  }));
}

export interface Duda { lineaId: number; proveedor: string; descripcion: string; codigoSolicitud: string | null; impacto: string }

export interface EstadoSolicitud {
  dudas: Duda[];
  sinProponer: number;
  sinCobertura: string[];
  ordenes: OrdenGuardada[];
  totalCents: number;
  /** true mientras haya dudas, líneas sin proponer o productos sin cobertura. */
  provisional: boolean;
  /** Precio anómalo o descarte masivo: no bloquean, pero quien revisa debe verlos antes de aprobar. */
  avisos: Aviso[];
}

/** Foto del estado, calculada desde la base. Incluye el impacto de cada duda (lo calcula el código). */
export function estadoSolicitud(db: Db, solicitudId: string): EstadoSolicitud {
  const c = cargarContexto(db, solicitudId);
  const lineas = lineasCotizadas(c);
  const base = calcularCompra(c.items, lineas, c.equiv, c.proveedores);
  const totalBase = base.ordenes.reduce((a, o) => a + o.totalCents, 0);

  const dudas: Duda[] = c.equiv.flatMap((e, i): Duda[] => {
    if (e.veredicto !== "dudoso" || c.sinProponer.includes(c.lineas[i]!.id)) return [];
    let impacto = "No se puede calcular: la línea no tiene un producto asociado";
    if (e.codigo_solicitud) {
      const hipotesis = c.equiv.map((x, j) => (j === i ? { ...x, veredicto: "equivalente" as const } : x));
      const alt = calcularCompra(c.items, lineas, hipotesis, c.proveedores);
      const total = alt.ordenes.reduce((a, o) => a + o.totalCents, 0);
      impacto = total === totalBase && alt.sinCobertura.length === base.sinCobertura.length ? "No cambia el resultado"
        : `Cambiaría el total de ${soles(totalBase)} a ${soles(total)}`;
    }
    return [{ lineaId: c.lineas[i]!.id, proveedor: c.lineas[i]!.proveedor, descripcion: lineas[i]!.descripcion, codigoSolicitud: e.codigo_solicitud, impacto }];
  });

  const ordenes = ordenesVigentes(db, solicitudId);
  const propuestas = c.equiv.filter((_, i) => !c.sinProponer.includes(c.lineas[i]!.id));
  const descarte = avisoDescarteMasivo(propuestas);
  const avisos: Aviso[] = [
    ...base.anomalas.map((a): Aviso => ({ codigo: "precio_anomalo", detalle: `Proveedor ${a.oferta.proveedor} · «${a.oferta.descripcion}»: ${a.motivo}. No entró a la compra.` })),
    ...(descarte ? [{ codigo: "descarte_masivo" as const, detalle: descarte }] : []),
  ];
  const respaldos = todos<{ modelo: string }>(db, "SELECT DISTINCT modelo FROM uso_llm WHERE solicitud_id=? AND ok=1 AND modelo LIKE '%(respaldo)'", solicitudId);
  if (respaldos.length) avisos.push({ codigo: "respuesta_de_respaldo", detalle: `El modelo principal falló y respondió el respaldo (${respaldos.map((r) => r.modelo.replace(" (respaldo)", "")).join(", ")}). Revisa lo leído con más cuidado.` });
  return {
    dudas, sinProponer: c.sinProponer.length, sinCobertura: base.sinCobertura, ordenes,
    totalCents: ordenes.reduce((a, o) => a + o.totalCents, 0),
    provisional: dudas.length > 0 || c.sinProponer.length > 0 || base.sinCobertura.length > 0,
    avisos,
  };
}

export { huellaDe };
