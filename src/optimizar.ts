import { FACTOR_IGV, subtotalCents } from "./normalizar.js";
import type { LineaCompra, Oferta } from "./tipos.js";

/**
 * Compra de costo mínimo para UN producto (programación dinámica, exacta).
 *
 * Cada oferta vende en presentaciones cerradas (p. ej. caja de 10) y puede tener stock limitado.
 * Se arma una tabla con una casilla por cada total de unidades, de 0 a «cantidad pedida + presentación más grande»:
 * en una compra óptima el sobrante nunca llega a una presentación entera, así que no hace falta mirar más allá.
 * Se recorre oferta por oferta; para cada casilla se guarda la forma más barata de llegar a ese total exacto.
 * Al final se elige, entre las casillas que cubren lo pedido, la de menor costo.
 *
 * Desempate, en este orden: menor costo, menor sobrante, menos proveedores y, si todo empata, la primera oferta
 * (el cálculo las ordena por plazo de entrega, D09). Se permite comprar de más solo si es lo más barato
 * (p. ej. un producto que solo se vende en bolsas de 15 kg) y el sobrante queda visible (cantidadBase > pedida).
 *
 * Costo: O(ofertas × casillas × presentaciones por oferta), con arreglos de números (sin copiar listas).
 */
export function mejorCompra(demanda: number, ofertas: Oferta[]): LineaCompra[] {
  if (demanda <= 0) return [];
  for (const o of ofertas) {
    if (!Number.isInteger(o.baseXVenta) || o.baseXVenta <= 0) {
      throw new Error(`Factor de conversión no entero para «${o.descripcion}» (${o.baseXVenta}): una persona debe revisarlo`);
    }
  }
  const usables = ofertas.filter((o) => o.stock === null || o.stock > 0);
  if (usables.length === 0) throw new Error(`Stock insuficiente: ningún conjunto de ofertas cubre ${demanda} unidades`);

  const neto = (o: Oferta) => o.precioNeto118 ?? o.precioNetoCents * FACTOR_IGV;
  const casillas = demanda + Math.max(...usables.map((o) => o.baseXVenta));
  const proveedores = [...new Set(usables.map((o) => o.proveedor))];
  const bits = (m: number) => { let n = 0; for (; m; m &= m - 1) n++; return n; };

  let costo = new Float64Array(casillas).fill(Infinity);
  let mascara = new Int32Array(casillas); // qué proveedores se usaron para llegar a cada casilla
  costo[0] = 0;
  const elegido: Int32Array[] = []; // por oferta: cuántas presentaciones se tomaron para llegar a cada casilla

  for (const o of usables) {
    const p = o.baseXVenta, c = neto(o), bit = 1 << proveedores.indexOf(o.proveedor);
    const tope = Math.min(o.stock ?? Infinity, Math.ceil(demanda / p));
    const nCosto = Float64Array.from(costo), nMascara = Int32Array.from(mascara), k = new Int32Array(casillas);
    for (let j = 0; j < casillas; j++) {
      if (costo[j] === Infinity) continue;
      for (let n = 1; n <= tope; n++) {
        const t = j + n * p;
        if (t >= casillas) break;
        const cc = costo[j]! + n * c, mm = mascara[j]! | bit;
        if (cc < nCosto[t]! || (cc === nCosto[t]! && bits(mm) < bits(nMascara[t]!))) { nCosto[t] = cc; nMascara[t] = mm; k[t] = n; }
      }
    }
    costo = nCosto; mascara = nMascara; elegido.push(k);
  }

  let mejor = -1;
  for (let t = demanda; t < casillas; t++) {
    if (costo[t] === Infinity) continue;
    // Recorrer de menos a más unidades desempata por menor sobrante; «menos proveedores» ya se resolvió dentro de cada casilla.
    if (mejor < 0 || costo[t]! < costo[mejor]!) mejor = t;
  }
  if (mejor < 0) throw new Error(`Stock insuficiente: ningún conjunto de ofertas cubre ${demanda} unidades`);

  const cuantas = new Array<number>(usables.length).fill(0);
  for (let i = usables.length - 1, t = mejor; i >= 0; i--) {
    cuantas[i] = elegido[i]![t]!;
    t -= cuantas[i]! * usables[i]!.baseXVenta;
  }

  return usables.flatMap((o, i) => {
    const n = cuantas[i]!;
    if (n === 0) return [];
    return [{
      proveedor: o.proveedor,
      codigoSolicitud: o.codigoSolicitud,
      descripcion: o.descripcion,
      unidadVenta: o.unidadVenta,
      cantidadVenta: n,
      cantidadBase: n * o.baseXVenta,
      precioNetoCents: o.precioNetoCents,
      subtotalCents: subtotalCents(n, neto(o)),
    }];
  });
}
