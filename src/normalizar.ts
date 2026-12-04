import type { LineaCotizada, Oferta } from "./tipos.js";

/** Texto normalizado: sin tildes, en minúsculas y sin signos. Base de las llaves del catálogo y de la lectura de plazos. */
export const normalizar = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export const IGV = 0.18;
/** 1 + IGV en centésimos (118): con él el precio sin IGV se guarda exacto como entero, sin decimales. */
export const FACTOR_IGV = Math.round((1 + IGV) * 100);

type Precio = Pick<LineaCotizada, "precio_publicado" | "precio_incluye_igv">;

/**
 * Precio sin IGV por unidad de venta, EXACTO, en céntimos × 118.
 * Ej.: S/ 4,78 con IGV = 478 / 1,18 céntimos = 47.800 / 118 → se guarda 47.800. Sin IGV, S/ 15,50 → 1.550 × 118.
 */
export function precioNeto118(l: Precio): number {
  const publicadoCents = Math.round(l.precio_publicado * 100);
  return l.precio_incluye_igv ? publicadoCents * 100 : publicadoCents * FACTOR_IGV;
}

/** Precio sin IGV por unidad de venta redondeado al céntimo. Solo para mostrar: los cálculos usan el exacto. */
export function precioNetoCents(l: Precio): number {
  return Math.round(precioNeto118(l) / FACTOR_IGV);
}

/** Subtotal de una línea: n presentaciones a un precio exacto; es el único redondeo de la línea (mitad hacia arriba). */
export const subtotalCents = (n: number, neto118: number) => Math.round((n * neto118) / FACTOR_IGV);

/** `factor`: cuántas unidades pedidas trae una unidad de venta (lo fija la equivalencia); si falta, se usa lo que extrajo el agente. */
export function aOferta(l: LineaCotizada, codigoSolicitud: string, factor?: number | null): Oferta {
  return {
    proveedor: l.proveedor,
    codigoSolicitud,
    descripcion: l.descripcion,
    unidadVenta: l.unidad_venta,
    baseXVenta: factor ?? l.unidades_base_por_unidad_venta,
    precioNetoCents: precioNetoCents(l),
    precioNeto118: precioNeto118(l),
    stock: l.stock,
  };
}

export const igvDe = (netoCents: number) => Math.round(netoCents * IGV);
export const soles = (cents: number) => `S/ ${(cents / 100).toFixed(2)}`;
