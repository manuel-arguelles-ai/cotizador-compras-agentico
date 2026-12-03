import type { LineaCotizada } from "../tipos.js";

/** Fila leída por código, sin modelo. Sirve para contrastar lo que extrajo el agente (decisión D03). */
export interface FilaCruda {
  descripcion: string;
  precio: number;
  /** null si el encabezado no dice si el precio incluye IGV. */
  incluyeIgv: boolean | null;
  stock: number | null;
}

/** Lee un CSV de cotización: detecta el separador («,» o «;») y la coma decimal, y ubica columnas por su nombre. */
export function leerFilasCsv(texto: string): FilaCruda[] {
  const lineas = texto.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  const cab = lineas.shift();
  if (!cab) return [];
  const sep = cab.includes(";") ? ";" : ",";
  const decimalComa = sep === ";";
  const cols = cab.split(sep).map((c) => c.trim().toLowerCase());
  const col = (re: RegExp) => cols.findIndex((c) => re.test(c));
  const iDesc = col(/descripcion|producto/), iPrecio = col(/precio/), iStock = col(/stock|disponible/);
  if (iDesc < 0 || iPrecio < 0) throw new Error("CSV sin columnas reconocibles de descripción y precio");
  const nombrePrecio = cols[iPrecio]!;
  const incluyeIgv = /sin_?igv/.test(nombrePrecio) ? false : /(inc|con)_?igv|incl/.test(nombrePrecio) ? true : null;
  const num = (s: string) => Number((decimalComa ? s.replace(",", ".") : s).trim());

  return lineas.map((l) => {
    const c = l.split(sep);
    const precio = num(c[iPrecio] ?? "");
    if (!Number.isFinite(precio)) throw new Error(`Precio ilegible en la fila: ${l}`);
    const stock = iStock >= 0 && (c[iStock] ?? "").trim() !== "" ? num(c[iStock]!) : null;
    return { descripcion: (c[iDesc] ?? "").trim(), precio, incluyeIgv, stock };
  });
}

/** Devuelve los desacuerdos entre dos lecturas independientes del mismo documento (agente vs lectura directa, u OCR vs visión). Vacío = coinciden. */
export function contrastar(lineas: LineaCotizada[], filas: FilaCruda[]): string[] {
  const out: string[] = [];
  if (lineas.length !== filas.length) out.push(`La primera lectura extrajo ${lineas.length} líneas y la segunda ${filas.length}`);
  for (const f of filas) {
    const l = lineas.find((x) => Math.abs(x.precio_publicado - f.precio) < 1e-9 && (f.stock === null || x.stock === f.stock));
    if (!l) out.push(`Sin coincidencia para «${f.descripcion}» (precio ${f.precio}, stock ${f.stock})`);
    else if (f.incluyeIgv !== null && l.precio_incluye_igv !== f.incluyeIgv) {
      out.push(`IGV distinto en «${f.descripcion}»: la primera lectura dice ${l.precio_incluye_igv ? "incluido" : "no incluido"} y la segunda dice ${f.incluyeIgv ? "incluido" : "no incluido"}`);
    }
  }
  return out;
}
