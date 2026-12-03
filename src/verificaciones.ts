import type { ItemSolicitado, LineaCotizada } from "./tipos.js";

/** Unidades de peso o volumen (también pegadas a un número: «25kg»). */
const MASA = /(?:^|[^a-záéíóúñ])(kg|kgs|kilos?|kilogramos?|g|gr|grs|gramos?|l|lt|lts|litros?|ml|gal[oó]n|galones)(?![a-záéíóúñ])/i;
const esMasa = (t: string) => MASA.test(t);
const PALABRAS: [RegExp, number][] = [[/\bdocenas?\b/i, 12], [/\bcientos?\b/i, 100], [/\bmillar(es)?\b/i, 1000]];

/** Números de un texto, con coma o punto decimal («2,5» → 2.5). */
const numeros = (t: string) => (t.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", ".")));

/**
 * Comprueba el factor de conversión que propuso el agente (cuántas unidades pedidas trae una unidad de venta).
 * El agente lo propone, pero un factor mal puesto cambia la cantidad comprada sin que ninguna cifra se vea rara.
 * Devuelve el motivo de la duda, o null si el factor se puede justificar con el texto. Reglas:
 *  - el factor es un entero positivo;
 *  - peso o volumen solo se cubre con peso o volumen (no se cubren kg con «unidades», ni al revés);
 *  - factor 1: la presentación no trae un número distinto de lo pedido («caja x 100» frente a «caja de 100» vale;
 *    «caja x 12» cuando se piden unidades, no);
 *  - factor > 1: es un número del texto de la oferta o de su cita (sin contar el precio), «docena» (12), «ciento» (100), «millar» (1000), o el cociente
 *    entre un número de la oferta y uno de lo pedido («fardo de 100» / «paquete de 10» = 10).
 * Una equivalencia que no pasa queda «dudosa»: la decide una persona (D06), que ve el factor en el comparativo.
 */
export function verificarFactor(it: ItemSolicitado, l: LineaCotizada, factor: number): string | null {
  if (!Number.isInteger(factor) || factor <= 0) return `el factor ${String(factor).replace(".", ",")} no es un número entero de unidades pedidas`;
  const textoOferta = `${l.descripcion} ${l.unidad_venta}`;
  const pideMasa = esMasa(it.unidad);
  if (pideMasa && !esMasa(textoOferta)) return `se pide en «${it.unidad}» y la oferta no dice su peso o volumen`;
  if (!pideMasa && esMasa(l.unidad_venta)) return `se pide en «${it.unidad}» y la oferta se vende por peso o volumen («${l.unidad_venta}»)`;

  const enPedido = numeros(`${it.especificacion} ${it.unidad}`);
  if (factor === 1) {
    const sueltos = numeros(l.unidad_venta).filter((n) => n !== 1 && !enPedido.includes(n));
    return sueltos.length ? `factor 1, pero la presentación «${l.unidad_venta}» trae ${sueltos.join(", ")} y eso no está en lo pedido` : null;
  }
  // También cuenta la cita: es texto literal del documento, ya verificado. Sus precios no cuentan como presentación.
  const precios = new Set([l.precio_publicado]);
  const enOferta = [...numeros(textoOferta), ...numeros(l.cita).filter((n) => !precios.has(n))];
  const posibles = new Set<number>(enOferta);
  for (const [re, n] of PALABRAS) if (re.test(`${textoOferta} ${l.cita}`)) posibles.add(n);
  for (const a of enOferta) for (const b of enPedido) if (b > 0 && a % b === 0) posibles.add(a / b);
  return posibles.has(factor) ? null : `factor ${factor}: no sale del texto de la oferta («${l.descripcion}» · «${l.unidad_venta}»)`;
}
