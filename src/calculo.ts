import { detectarAnomalas } from "./avisos.js";
import { aOferta } from "./normalizar.js";
import { mejorCompra } from "./optimizar.js";
import { generarOrdenes } from "./ordenes.js";
import type { Equivalencia, ItemSolicitado, LineaCompra, LineaCotizada, Oferta, Proveedor } from "./tipos.js";

/** Plazo que no se pudo leer: va después de cualquier plazo reconocible, sin dejar de ser un número (nunca NaN). */
export const PLAZO_DESCONOCIDO = 1_000_000;

const HORAS_POR: [RegExp, number][] = [[/^(h|hs|hr|hrs|hora|horas)$/, 1], [/^(d|dia|dias)$/, 24], [/^(sem|semana|semanas)$/, 168]];

/**
 * Plazo de entrega en horas, para desempatar (D09). «Inmediato» y «mismo día» = 0; «24 horas» = 24; «2 días» = 48; «1 semana» = 168.
 * Ignora tildes y mayúsculas. Lo que no se reconoce devuelve PLAZO_DESCONOCIDO.
 */
export function plazoEnHoras(texto: string): number {
  const t = texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (/\b(inmediat[oa]|mismo dia|hoy)\b/.test(t)) return 0;
  const m = t.match(/(\d+(?:[.,]\d+)?)\s*([a-z]+)/);
  if (!m) return PLAZO_DESCONOCIDO;
  const unidad = HORAS_POR.find(([re]) => re.test(m[2]!));
  return unidad ? Number(m[1]!.replace(",", ".")) * unidad[1] : PLAZO_DESCONOCIDO;
}

/**
 * Parte pura y determinista (sin base de datos ni modelo): de equivalencias ya decididas a compras y órdenes.
 * Solo las líneas «equivalente» entran. Si un producto se queda sin ninguna oferta que lo cubra,
 * no se compra y queda en `sinCobertura` (bloquea la aprobación).
 */
export function calcularCompra(solicitud: ItemSolicitado[], lineas: LineaCotizada[], equiv: Equivalencia[], proveedores: Proveedor[]) {
  const candidatas: Oferta[] = [];
  for (const e of equiv) {
    if (e.veredicto === "equivalente" && e.codigo_solicitud) candidatas.push(aOferta(lineas[e.indice_linea]!, e.codigo_solicitud, e.unidades_pedidas_por_unidad_venta));
  }
  // Un precio de trampa (muy por debajo de las demás ofertas del mismo producto) no entra a la compra; queda listado.
  const { validas: ofertas, anomalas } = detectarAnomalas(candidatas);
  // Desempate: entrega más rápida primero (en horas) y, a igual plazo, por id de proveedor; así el resultado no depende del orden de entrada.
  const horas = new Map<string, number>(proveedores.map((p) => [p.id, plazoEnHoras(p.plazo_entrega)]));
  const plazo = (id: string) => horas.get(id) ?? PLAZO_DESCONOCIDO;
  ofertas.sort((a, b) => plazo(a.proveedor) - plazo(b.proveedor) || (a.proveedor < b.proveedor ? -1 : a.proveedor > b.proveedor ? 1 : 0));

  const compras: LineaCompra[] = [];
  const sinCobertura: string[] = [];
  for (const it of solicitud) {
    try {
      compras.push(...mejorCompra(it.cantidad, ofertas.filter((o) => o.codigoSolicitud === it.codigo)));
    } catch {
      sinCobertura.push(it.codigo);
    }
  }
  return { ofertas, anomalas, compras, ordenes: generarOrdenes(compras, proveedores), sinCobertura };
}
