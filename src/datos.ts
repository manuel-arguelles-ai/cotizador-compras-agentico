import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ItemSolicitado, Proveedor } from "./tipos.js";

/** CSV mínimo con comillas. Solo para los archivos "limpios" (solicitud y proveedores); las cotizaciones las lee el agente. */
export function csv(texto: string): Record<string, string>[] {
  const filas: string[][] = [];
  let campo = "", fila: string[] = [], comillas = false;
  for (const ch of texto.replace(/^﻿/, "")) {
    if (ch === '"') comillas = !comillas;
    else if (ch === "," && !comillas) { fila.push(campo); campo = ""; }
    else if ((ch === "\n" || ch === "\r") && !comillas) { if (campo || fila.length) { fila.push(campo); filas.push(fila); fila = []; campo = ""; } }
    else campo += ch;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  const [cab, ...resto] = filas;
  if (!cab) return [];
  return resto.map((f) => Object.fromEntries(cab.map((c, i) => [c.trim(), (f[i] ?? "").trim()])));
}

export const leer = (dir: string, archivo: string) => readFileSync(join(dir, archivo), "utf8");

export function cargarSolicitud(dir: string): ItemSolicitado[] {
  return csv(leer(dir, "solicitud_compra.csv")).map((r) => ({
    codigo: r.codigo!, producto: r.producto!, especificacion: r.especificacion!, cantidad: Number(r.cantidad), unidad: r.unidad!,
  }));
}

export function cargarProveedores(dir: string): Proveedor[] {
  return csv(leer(dir, "proveedores.csv")).map((r) => r as unknown as Proveedor);
}

export interface ItemNuevo { codigo?: string; producto: string; especificacion: string; cantidad: number; unidad: string }

/** Solicitud desde un CSV con columnas producto, especificacion, cantidad, unidad (y opcionalmente codigo). Tolera tildes y mayúsculas en los encabezados. */
export function parsearSolicitudCsv(texto: string): ItemNuevo[] {
  const sinTildes = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const filas = csv(texto).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [sinTildes(k), v])));
  if (filas.length === 0) throw new Error("El CSV no tiene filas");
  for (const col of ["producto", "cantidad", "unidad"]) {
    if (!(col in filas[0]!)) throw new Error(`Al CSV le falta la columna «${col}». Columnas esperadas: producto, especificacion, cantidad, unidad`);
  }
  return filas.map((r) => ({ codigo: r.codigo || undefined, producto: r.producto ?? "", especificacion: r.especificacion ?? "", cantidad: Number(r.cantidad), unidad: r.unidad ?? "" }));
}
