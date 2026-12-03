import { createHash } from "node:crypto";
import { igvDe } from "./normalizar.js";
import type { LineaCompra, Proveedor } from "./tipos.js";

export interface Orden {
  id: string; // OC-A, OC-B…
  proveedor: Proveedor;
  lineas: LineaCompra[];
  subtotalCents: number;
  igvCents: number;
  totalCents: number;
  /** Huella del contenido económico. Si la orden cambia, la huella cambia y la aprobación anterior ya no sirve. */
  huella: string;
}

/** JSON con claves ordenadas: la misma orden da siempre los mismos bytes. */
export function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

const VERSION_ESQUEMA = 1;
export function huellaDe(o: { proveedorId: string; lineas: LineaCompra[]; subtotalCents: number; igvCents: number; totalCents: number }): string {
  return createHash("sha256").update(canonico({ v: VERSION_ESQUEMA, ...o })).digest("hex");
}

/** Una orden por proveedor que tenga al menos una línea. */
export function generarOrdenes(compras: LineaCompra[], proveedores: Proveedor[]): Orden[] {
  const ordenes: Orden[] = [];
  for (const prov of proveedores) {
    const lineas = compras.filter((c) => c.proveedor === prov.id);
    if (lineas.length === 0) continue;
    const subtotalCents = lineas.reduce((a, l) => a + l.subtotalCents, 0);
    const igvCents = igvDe(subtotalCents);
    const totalCents = subtotalCents + igvCents;
    ordenes.push({ id: `OC-${prov.id}`, proveedor: prov, lineas, subtotalCents, igvCents, totalCents, huella: huellaDe({ proveedorId: prov.id, lineas, subtotalCents, igvCents, totalCents }) });
  }
  return ordenes;
}
