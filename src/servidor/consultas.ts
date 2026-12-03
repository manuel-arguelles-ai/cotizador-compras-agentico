import { aOferta } from "../normalizar.js";
import { calcularCompra } from "../calculo.js";
import { todos, uno, type Db } from "../db/db.js";
import type { LineaCompra, LineaCotizada } from "../tipos.js";
import { puedeAprobar, type Veredicto } from "../servicios/aprobacion.js";
import { textoDocumento } from "../servicios/documentos.js";
import { cargarContexto, estadoSolicitud, type EstadoSolicitud } from "../servicios/gold.js";
import { obtenerComprador, type Comprador } from "../servicios/comprador.js";
import { devolucionVigente, envioVigente, type Devolucion, type Envio } from "../servicios/revision.js";

export interface FilaComparativo {
  proveedor: string; descripcion: string; unidadVenta: string; precioPorBaseCents: number;
  /** Cuántas unidades pedidas trae una unidad de venta (para que la persona verifique la conversión). */
  factor: number;
  stock: number | null; entrega: string; pago: string; vigencia: string | null; decision: string; motivo: string; usada: boolean;
  /** ¿Es el producto pedido? Sí / No / duda (aún sin decidir). Es la columna explícita; el color solo acompaña. */
  equivalente: "si" | "no" | "duda";
}
export interface BloqueComparativo {
  codigo: string; producto: string; cantidad: number; unidad: string;
  filas: FilaComparativo[]; compra: LineaCompra[]; subtotalCents: number; motivoReparto: string | null;
}

/** Comparativo por producto, en la misma unidad. Todo sale del código determinista. */
export function comparativo(db: Db, solicitudId: string): BloqueComparativo[] {
  const c = cargarContexto(db, solicitudId);
  const lineas = c.lineas.map((l) => l.datos);
  const calc = calcularCompra(c.items, lineas, c.equiv, c.proveedores);
  return c.items.map((it) => {
    const compra = calc.compras.filter((x) => x.codigoSolicitud === it.codigo);
    const filas: FilaComparativo[] = [];
    c.equiv.forEach((e, i) => {
      if (e.codigo_solicitud !== it.codigo) return;
      const l = lineas[i]!;
      const o = aOferta(l, it.codigo, e.unidades_pedidas_por_unidad_venta);
      const prov = c.proveedores.find((p) => p.id === l.proveedor)!;
      const usada = compra.find((x) => x.proveedor === l.proveedor && x.descripcion === l.descripcion);
      const decision = usada
        ? `usa ${usada.cantidadVenta} ${usada.unidadVenta}${l.stock !== null && usada.cantidadVenta === l.stock ? " (agota su stock)" : ""}`
        : e.veredicto === "dudoso" ? "excluida: dudosa" : e.veredicto === "no_equivalente" ? "no equivalente" : "no se compra: sale más barato con otras ofertas";
      filas.push({ proveedor: l.proveedor, descripcion: l.descripcion, unidadVenta: l.unidad_venta, precioPorBaseCents: Math.round(o.precioNetoCents / o.baseXVenta), factor: o.baseXVenta,
        stock: l.stock, entrega: prov.plazo_entrega, pago: prov.forma_pago, vigencia: l.vigencia ?? null, decision, motivo: e.motivo, usada: !!usada, equivalente: e.veredicto === "equivalente" ? "si" : e.veredicto === "no_equivalente" ? "no" : "duda" });
    });
    filas.sort((a, b) => Number(b.usada) - Number(a.usada) || a.precioPorBaseCents - b.precioPorBaseCents);
    let motivoReparto: string | null = null;
    if (compra.length > 1) {
      const agota = filas.find((f) => f.usada && f.decision.includes("agota su stock"));
      const nombre = (id: string) => c.proveedores.find((p) => p.id === id)?.razon_social ?? id;
      const otros = compra.filter((x) => x.proveedor !== agota?.proveedor).map((x) => nombre(x.proveedor)).join(" y ");
      motivoReparto = agota ? `Se reparte porque ${nombre(agota.proveedor)} agota su stock (${agota.stock}) y ${otros} completa el resto.` : "Se reparte entre varios proveedores porque sale más barato (presentaciones cerradas).";
    }
    return { codigo: it.codigo, producto: it.producto, cantidad: it.cantidad, unidad: it.unidad, filas, compra, subtotalCents: compra.reduce((a, x) => a + x.subtotalCents, 0), motivoReparto };
  });
}

export function documentos(db: Db, solicitudId: string) {
  return todos<{ id: number; archivo: string; formato: string; canal: string; proveedor_id: string; razon_social: string; sha256: string; cargado_en: string; lineas: number }>(
    db, `SELECT d.id, d.archivo, d.formato, d.canal, d.proveedor_id, p.razon_social, d.sha256, d.cargado_en,
                (SELECT COUNT(*) FROM linea l WHERE l.documento_id=d.id) lineas
         FROM documento d JOIN proveedor p ON p.id=d.proveedor_id WHERE d.solicitud_id=? ORDER BY d.proveedor_id`, solicitudId,
  ).map((d) => ({ id: d.id, archivo: d.archivo, formato: d.formato, canal: d.canal, proveedorId: d.proveedor_id, razonSocial: d.razon_social, huella: d.sha256.slice(0, 12), cargadoEn: d.cargado_en, lineas: d.lineas }));
}

export function equivalenciasDetalle(db: Db, solicitudId: string) {
  return todos<{ id: number; datos: string; proveedor_id: string; archivo: string; codigo_solicitud: string | null; veredicto_agente: string; veredicto_final: string; motivo_agente: string; origen: string; decidido_en: string | null; motivo_humano: string | null; decidor: string | null }>(
    db, `SELECT l.id, l.datos, d.proveedor_id, d.archivo, e.codigo_solicitud, e.veredicto_agente, e.veredicto_final, e.motivo_agente, e.origen,
                e.decidido_en, e.motivo_humano, u.nombre decidor
         FROM linea l JOIN documento d ON d.id=l.documento_id LEFT JOIN equivalencia e ON e.linea_id=l.id LEFT JOIN usuario u ON u.id=e.decidido_por
         WHERE d.solicitud_id=? ORDER BY l.id`, solicitudId,
  ).map((r) => {
    const l = JSON.parse(r.datos) as LineaCotizada;
    return { lineaId: r.id, proveedor: r.proveedor_id, archivo: r.archivo, descripcion: l.descripcion, unidadVenta: l.unidad_venta, codigoSolicitud: r.codigo_solicitud,
      veredictoAgente: r.veredicto_agente, veredictoFinal: r.veredicto_final ?? "dudoso", motivo: r.motivo_agente ?? "Sin proponer", origen: r.origen ?? "sin proponer",
      decididoPor: r.decidor, decididoEn: r.decidido_en, motivoHumano: r.motivo_humano };
  });
}

/** El consumo del modelo es solo del administrador. Eventos antiguos lo traían al final del texto («… · 3,316 tokens · 1 llamada(s) · USD 0.002»); como el historial no se edita, se quita al leerlo. */
export const sinConsumo = (detalle: string) => detalle.replace(/ · [\d.,]+ tokens · \d+ llamada\(s\)(?:, \d+ reintento\(s\))?(?: · USD [\d.]+)?$/, "");

export function eventos(db: Db, solicitudId: string) {
  return todos<{ ts: string; actor: string; usuario_id: string | null; paso: string; detalle: string; huella_salida: string | null }>(
    db, "SELECT ts, actor, usuario_id, paso, detalle, huella_salida FROM evento WHERE solicitud_id=? ORDER BY id", solicitudId,
  ).map((e) => ({ ts: e.ts, actor: e.actor, usuario: e.usuario_id, paso: e.paso, detalle: sinConsumo(e.detalle),
    /** En el evento «correo», la orden cuyo .eml se escribió (para poder abrirlo desde el historial). */
    correo: e.paso === "correo" ? e.huella_salida?.match(/-(OC-[A-Z])\.eml$/)?.[1] ?? null : null }));
}

/** Texto original y cita de una línea, para que la persona vea de dónde salió. */
export function origenDeLinea(db: Db, lineaId: number) {
  const r = uno<{ datos: string; archivo: string; documento_id: number; proveedor_id: string; formato: string }>(
    db, "SELECT l.datos, d.archivo, l.documento_id, d.proveedor_id, d.formato FROM linea l JOIN documento d ON d.id=l.documento_id WHERE l.id=?", lineaId);
  if (!r) return null;
  const l = JSON.parse(r.datos) as LineaCotizada;
  // Para PDF e imágenes se muestra el texto derivado (pdftotext u OCR), que es contra el que se verificó la cita.
  return { archivo: r.archivo, formato: r.formato, proveedor: r.proveedor_id, cita: l.cita, texto: textoDocumento(db, r.documento_id).slice(0, 20000) };
}

export interface EstadoCompleto {
  solicitud: { id: string; titulo: string; esDemo: boolean };
  items: ReturnType<typeof cargarContexto>["items"];
  proveedores: ReturnType<typeof cargarContexto>["proveedores"];
  usuarios: { id: string; nombre: string; rol: string }[];
  comprador: Comprador;
  documentos: ReturnType<typeof documentos>;
  equivalencias: ReturnType<typeof equivalenciasDetalle>;
  comparativo: BloqueComparativo[];
  estado: EstadoSolicitud;
  /** Para cada orden y usuario: si podría aprobar (con la conformidad marcada) y, si no, por qué. */
  puede: Record<string, Record<string, Veredicto>>;
  eventos: ReturnType<typeof eventos>;
  /** Si el analista ya envió la solicitud al Jefe (y nada cambió desde entonces). */
  envio: Envio | null;
  /** Si el Jefe devolvió la solicitud y el analista aún no la reenvió. */
  devolucion: Devolucion | null;
  /** Por orden: lo que el Jefe debería saber antes de aprobar (dudas que alguien aceptó, stock sin confirmar). */
  puntos: Record<string, string[]>;
}

export function estadoCompleto(db: Db, solicitudId: string, esDemo = false): EstadoCompleto {
  const solicitud = uno<{ id: string; titulo: string }>(db, "SELECT id, titulo FROM solicitud WHERE id=?", solicitudId);
  if (!solicitud) throw new Error(`No existe la solicitud ${solicitudId}`);
  const c = cargarContexto(db, solicitudId);
  const usuarios = todos<{ id: string; nombre: string; rol: string }>(db, "SELECT id, nombre, rol FROM usuario ORDER BY id");
  const estado = estadoSolicitud(db, solicitudId);
  const puede: EstadoCompleto["puede"] = {};
  for (const o of estado.ordenes) {
    puede[o.codigo] = {};
    for (const u of usuarios) {
      const { ok, motivo } = puedeAprobar(db, { solicitudId, ordenCodigo: o.codigo, usuarioId: u.id, conformidad: true });
      puede[o.codigo]![u.id] = { ok, motivo };
    }
  }
  return { solicitud: { ...solicitud, esDemo }, items: c.items, proveedores: c.proveedores, usuarios, comprador: obtenerComprador(db), documentos: documentos(db, solicitudId), equivalencias: equivalenciasDetalle(db, solicitudId),
    comparativo: comparativo(db, solicitudId), estado, puede, eventos: eventos(db, solicitudId), envio: envioVigente(db, solicitudId), devolucion: devolucionVigente(db, solicitudId), puntos: puntosDeRevision(db, solicitudId, estado) };
}

export interface ResumenSolicitud { id: string; titulo: string; creadaEn: string; productos: number; cotizaciones: number; estado: string; totalCents: number }

/** Lista de solicitudes con un estado entendible para quien no conoce el sistema. */
export function listarSolicitudes(db: Db): ResumenSolicitud[] {
  return todos<{ id: string; titulo: string; creada_en: string }>(db, "SELECT id, titulo, creada_en FROM solicitud ORDER BY id DESC").map((s) => {
    const productos = uno<{ n: number }>(db, "SELECT COUNT(*) n FROM solicitud_item WHERE solicitud_id=?", s.id)!.n;
    const docs = documentos(db, s.id);
    const e = estadoSolicitud(db, s.id);
    const aprobadas = e.ordenes.filter((o) => o.aprobada).length;
    const estado = docs.length === 0 ? "Sin cotizaciones"
      : docs.some((d) => d.lineas === 0) ? "Cotizaciones por leer"
      : e.dudas.length > 0 ? `${e.dudas.length} duda(s) por decidir`
      : e.sinCobertura.length > 0 ? "Productos sin oferta equivalente"
      : e.ordenes.length > 0 && aprobadas === e.ordenes.length ? "Aprobada"
      : aprobadas > 0 ? `Aprobada en parte (${aprobadas}/${e.ordenes.length})`
      : envioVigente(db, s.id) ? "Enviada al Jefe para aprobar"
      : "Lista para aprobar";
    return { id: s.id, titulo: s.titulo, creadaEn: s.creada_en, productos, cotizaciones: docs.length, estado, totalCents: e.totalCents };
  });
}


/** Para cada orden: qué dudas aceptó una persona (con su motivo) y qué líneas tienen stock sin confirmar. */
export function puntosDeRevision(db: Db, solicitudId: string, estado: EstadoSolicitud): Record<string, string[]> {
  const filas = todos<{ proveedor_id: string; datos: string; veredicto_agente: string; veredicto_final: string; motivo_humano: string | null; decidor: string | null }>(
    db, `SELECT d.proveedor_id, l.datos, e.veredicto_agente, e.veredicto_final, e.motivo_humano, u.nombre decidor
         FROM linea l JOIN documento d ON d.id=l.documento_id JOIN equivalencia e ON e.linea_id=l.id LEFT JOIN usuario u ON u.id=e.decidido_por
         WHERE d.solicitud_id=?`, solicitudId);
  const salida: Record<string, string[]> = {};
  for (const o of estado.ordenes) {
    const puntos: string[] = [];
    for (const l of o.lineas) {
      const f = filas.find((x) => x.proveedor_id === l.proveedor && (JSON.parse(x.datos) as LineaCotizada).descripcion === l.descripcion);
      if (!f) continue;
      if (f.veredicto_agente === "dudoso" && f.veredicto_final === "equivalente" && f.decidor) {
        puntos.push(`«${l.descripcion}» era dudosa para el sistema y ${f.decidor} la aceptó${f.motivo_humano ? `: «${f.motivo_humano}»` : " sin dar motivo"}.`);
      }
      if ((JSON.parse(f.datos) as LineaCotizada).stock === null) {
        puntos.push(`${o.proveedor.razon_social} no declaró stock de «${l.descripcion}»: se asume que alcanza. Confírmalo antes de aprobar.`);
      }
    }
    salida[o.codigo] = puntos;
  }
  return salida;
}
