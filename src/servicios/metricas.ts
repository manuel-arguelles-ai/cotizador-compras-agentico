import { calcularCompra } from "../calculo.js";
import { todos, uno, type Db } from "../db/db.js";
import { mejorCompra } from "../optimizar.js";
import { cargarContexto } from "./gold.js";

/**
 * Indicadores de la solución agéntica para el Dashboard del administrador. Todo sale de lo que ya se registra
 * (equivalencias, traza del modelo, órdenes, aprobaciones e historial): no hay contadores aparte que se puedan desalinear.
 */
export interface Dashboard {
  volumen: { solicitudes: number; documentos: number; lineas: number; ordenesVigentes: number; ordenesAprobadas: number; devoluciones: number };
  /** Cuánto decide el agente solo y cuánto interviene una persona. */
  autonomia: {
    equivalencias: number; propuestasPorAgente: number; reutilizadasDelCatalogo: number;
    dudasPendientes: number; decididasPorPersona: number; sinCambioHumano: number;
    /** Equivalencias resueltas sin intervención humana (ni decididas por una persona ni dudosas pendientes) sobre el total; null sin datos. */
    tasaAutonomia: number | null;
  };
  calidad: { dudosasDelAgente: number; revisadasPorElCodigo: number; lecturasConDiscrepancia: number };
  consumo: { llamadas: number; fallidas: number; reintentos: number; respaldos: number; tokens: number; costoUsd: number | null; msMediana: number | null; msP95: number | null };
  porModelo: { modelo: string; llamadas: number; fallidas: number; tokens: number; costoUsd: number | null; msMediana: number | null }[];
  porPrompt: { huella: string; etapa: string; llamadas: number; fallidas: number; reintentos: number }[];
  eficiencia: { horasCargaAAprobacionMediana: number | null };
  negocio: {
    montoVigenteCents: number; montoAprobadoCents: number;
    /** Sin IGV: lo que costaría comprar cada producto entero al proveedor más barato que lo cubre solo, menos la compra óptima. */
    ahorroOptimizadorCents: number;
  };
}

const cuenta = (db: Db, sql: string, ...p: (string | number)[]) => uno<{ n: number }>(db, sql, ...p)!.n;
function percentil(valores: number[], p: number): number | null {
  if (valores.length === 0) return null;
  const s = [...valores].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
}

/** Ahorro de la compra óptima frente a la alternativa simple: todo cada producto a un solo proveedor, el más barato que alcanza. */
function ahorroDe(db: Db, solicitudId: string): number {
  const c = cargarContexto(db, solicitudId);
  const { ofertas } = calcularCompra(c.items, c.lineas.map((l) => l.datos), c.equiv, c.proveedores);
  let ahorro = 0;
  for (const it of c.items) {
    const del = ofertas.filter((o) => o.codigoSolicitud === it.codigo);
    if (del.length < 2) continue;
    const costo = (os: typeof del) => { try { return mejorCompra(it.cantidad, os).reduce((a, l) => a + l.subtotalCents, 0); } catch { return null; } };
    const optimo = costo(del);
    const solos = del.map((o) => costo([o])).filter((x): x is number => x !== null);
    if (optimo !== null && solos.length) ahorro += Math.min(...solos) - optimo;
  }
  return ahorro;
}

export function calcularDashboard(db: Db): Dashboard {
  const equivalencias = cuenta(db, "SELECT COUNT(*) n FROM equivalencia");
  const decididasPorPersona = cuenta(db, "SELECT COUNT(*) n FROM equivalencia WHERE decidido_por IS NOT NULL");
  const dudasPendientes = cuenta(db, "SELECT COUNT(*) n FROM equivalencia WHERE veredicto_final='dudoso'");
  const resueltasSolas = equivalencias - decididasPorPersona - dudasPendientes;

  const usos = todos<{ modelo: string; ok: number; reintento: number; entrada: number | null; salida: number | null; cache_lectura: number | null; cache_escritura: number | null; costo_usd: number | null; ms: number | null; prompt_huella: string | null; etapa: string }>(
    db, "SELECT modelo, ok, reintento, entrada, salida, cache_lectura, cache_escritura, costo_usd, ms, prompt_huella, etapa FROM uso_llm");
  const tokens = (u: (typeof usos)[number]) => (u.entrada ?? 0) + (u.salida ?? 0) + (u.cache_lectura ?? 0) + (u.cache_escritura ?? 0);
  const costo = (us: typeof usos) => (us.some((u) => u.costo_usd != null) ? us.reduce((a, u) => a + (u.costo_usd ?? 0), 0) : null);
  const ms = (us: typeof usos) => us.filter((u) => u.ok && u.ms != null).map((u) => u.ms!);
  const agrupar = <K extends string>(clave: (u: (typeof usos)[number]) => K) => {
    const m = new Map<K, typeof usos>();
    for (const u of usos) { const k = clave(u); m.set(k, [...(m.get(k) ?? []), u]); }
    return m;
  };

  const horas = todos<{ aprobada_en: string; cargado: string | null }>(db,
    `SELECT a.aprobada_en, (SELECT MIN(d.cargado_en) FROM documento d WHERE d.solicitud_id=o.solicitud_id) cargado
       FROM aprobacion a JOIN orden o ON o.id=a.orden_id`)
    .filter((r) => r.cargado).map((r) => (Date.parse(r.aprobada_en) - Date.parse(r.cargado!)) / 3_600_000);

  const conOrdenes = todos<{ id: string }>(db, "SELECT DISTINCT solicitud_id id FROM orden WHERE vigente=1").map((r) => r.id);

  return {
    volumen: {
      solicitudes: cuenta(db, "SELECT COUNT(*) n FROM solicitud"),
      documentos: cuenta(db, "SELECT COUNT(*) n FROM documento"),
      lineas: cuenta(db, "SELECT COUNT(*) n FROM linea"),
      ordenesVigentes: cuenta(db, "SELECT COUNT(*) n FROM orden WHERE vigente=1"),
      ordenesAprobadas: cuenta(db, "SELECT COUNT(*) n FROM aprobacion a JOIN orden o ON o.id=a.orden_id WHERE o.vigente=1"),
      devoluciones: cuenta(db, "SELECT COUNT(*) n FROM evento WHERE paso='devolucion'"),
    },
    autonomia: {
      equivalencias,
      propuestasPorAgente: cuenta(db, "SELECT COUNT(*) n FROM equivalencia WHERE origen='agente'"),
      reutilizadasDelCatalogo: cuenta(db, "SELECT COUNT(*) n FROM equivalencia WHERE origen='matriz'"),
      dudasPendientes,
      decididasPorPersona,
      sinCambioHumano: resueltasSolas,
      tasaAutonomia: equivalencias ? resueltasSolas / equivalencias : null,
    },
    calidad: {
      dudosasDelAgente: cuenta(db, "SELECT COUNT(*) n FROM equivalencia WHERE veredicto_agente='dudoso'"),
      revisadasPorElCodigo: cuenta(db, "SELECT COUNT(*) n FROM equivalencia WHERE motivo_agente LIKE '%Revisión del código%'"),
      lecturasConDiscrepancia: cuenta(db, "SELECT COUNT(*) n FROM evento WHERE paso='contraste' AND detalle LIKE '%discrepancia%'"),
    },
    consumo: {
      llamadas: usos.length, fallidas: usos.filter((u) => !u.ok).length, reintentos: usos.filter((u) => u.reintento).length,
      respaldos: usos.filter((u) => u.modelo.endsWith("(respaldo)")).length, tokens: usos.reduce((a, u) => a + tokens(u), 0),
      costoUsd: costo(usos), msMediana: percentil(ms(usos), 50), msP95: percentil(ms(usos), 95),
    },
    porModelo: [...agrupar((u) => u.modelo).entries()].map(([modelo, us]) => ({
      modelo, llamadas: us.length, fallidas: us.filter((u) => !u.ok).length, tokens: us.reduce((a, u) => a + tokens(u), 0), costoUsd: costo(us), msMediana: percentil(ms(us), 50),
    })).sort((a, b) => b.llamadas - a.llamadas),
    porPrompt: [...agrupar((u) => `${u.prompt_huella ?? "—"}|${u.etapa}`).entries()].map(([k, us]) => ({
      huella: k.split("|")[0]!, etapa: k.split("|")[1]!, llamadas: us.length, fallidas: us.filter((u) => !u.ok).length, reintentos: us.filter((u) => u.reintento).length,
    })).sort((a, b) => b.llamadas - a.llamadas),
    eficiencia: { horasCargaAAprobacionMediana: percentil(horas, 50) },
    negocio: {
      montoVigenteCents: cuenta(db, "SELECT COALESCE(SUM(total_cents),0) n FROM orden WHERE vigente=1"),
      montoAprobadoCents: cuenta(db, "SELECT COALESCE(SUM(o.total_cents),0) n FROM orden o JOIN aprobacion a ON a.orden_id=o.id WHERE o.vigente=1"),
      ahorroOptimizadorCents: conOrdenes.reduce((a, id) => a + ahorroDe(db, id), 0),
    },
  };
}
