import { detectarAnomalas } from "./avisos.js";
import { aOferta } from "./normalizar.js";
import { mejorCompra } from "./optimizar.js";
import { generarOrdenes } from "./ordenes.js";
import type { Equivalencia, ItemSolicitado, LineaCompra, LineaCotizada, Oferta, Proveedor } from "./tipos.js";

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
  // Desempate estable: entrega más rápida primero.
  const plazo = (id: string) => parseInt(proveedores.find((p) => p.id === id)?.plazo_entrega ?? "999", 10);
  ofertas.sort((a, b) => plazo(a.proveedor) - plazo(b.proveedor));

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
