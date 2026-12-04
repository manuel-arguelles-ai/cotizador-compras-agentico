import { describe, expect, it } from "vitest";
import { aOferta, precioNetoCents } from "../src/normalizar.js";
import { mejorCompra } from "../src/optimizar.js";
import type { LineaCotizada, Oferta, ProveedorId } from "../src/tipos.js";

/** Oferta con el precio publicado tal como lo daría la cotización (con o sin IGV). */
const oferta = (proveedor: ProveedorId, base: number, precio: number, incluyeIgv: boolean, stock: number | null): Oferta =>
  aOferta({ proveedor, descripcion: `${proveedor}-${base}`, unidad_venta: "u", unidades_base_por_unidad_venta: base, precio_publicado: precio,
    precio_incluye_igv: incluyeIgv, stock, cita: "x" } as LineaCotizada, "X");

describe("D07 · redondeo: solo se redondea el subtotal de la línea, nunca el precio unitario", () => {
  it("100 unidades a S/ 4,78 con IGV cuestan S/ 405,08 sin IGV (no 405,00)", () => {
    const [l] = mejorCompra(100, [oferta("B", 1, 4.78, true, null)]);
    expect(l!.subtotalCents).toBe(40508);
  });
  it("10.000 unidades a S/ 1,00 con IGV cuestan S/ 8.474,58 sin IGV (no 8.500,00)", () => {
    const [l] = mejorCompra(10_000, [oferta("B", 1, 1.0, true, null)]);
    expect(l!.subtotalCents).toBe(847458);
  });
  it("el precio unitario que se muestra sigue redondeado al céntimo", () => {
    expect(precioNetoCents({ precio_publicado: 4.78, precio_incluye_igv: true })).toBe(405);
  });
  it("compara con el precio exacto: 3,54 con IGV (3,00) le gana a 3,01 sin IGV", () => {
    const r = mejorCompra(10, [oferta("A", 1, 3.01, false, null), oferta("B", 1, 3.54, true, null)]);
    expect(r.map((l) => l.proveedor)).toEqual(["B"]);
  });
});

describe("D08 · el optimizador escala", () => {
  const ofertas = (n: number) => [oferta("A", 1, 15.0, false, null), oferta("B", 1, 17.582, true, Math.floor(n / 2)), oferta("C", 10, 148.0, false, null)];
  it("2.000 unidades en menos de 1 s (holgado: es una cota, no un benchmark)", () => {
    const t = performance.now();
    mejorCompra(2_000, ofertas(2_000));
    expect(performance.now() - t).toBeLessThan(1_000);
  });
  it("10.000 unidades en menos de 10 s", () => {
    const t = performance.now();
    mejorCompra(10_000, ofertas(10_000));
    expect(performance.now() - t).toBeLessThan(10_000);
  });
});

describe("D08 · desempates", () => {
  it("a igual costo gana el que deja menos sobrante", () => {
    // 10 unidades: una caja de 12 a 120 (2 de sobrante) o 10 sueltas a 12 (sin sobrante): ambas cuestan 120.
    const r = mejorCompra(10, [oferta("A", 12, 120, false, null), oferta("B", 1, 12, false, null)]);
    expect(r.map((l) => [l.proveedor, l.cantidadVenta])).toEqual([["B", 10]]);
  });
  it("a igual costo y sobrante gana la compra con menos proveedores", () => {
    // 4 unidades a 10 c/u en A (stock 4) o en B (stock 2) + C (stock 2): mismo costo, uno solo es mejor.
    const r = mejorCompra(4, [oferta("B", 1, 10, false, 2), oferta("C", 1, 10, false, 2), oferta("A", 1, 10, false, 4)]);
    expect(r.map((l) => l.proveedor)).toEqual(["A"]);
  });
  it("a igual en todo gana la primera oferta (el cálculo las ordena por plazo de entrega)", () => {
    const r = mejorCompra(5, [oferta("C", 1, 10, false, null), oferta("A", 1, 10, false, null)]);
    expect(r.map((l) => l.proveedor)).toEqual(["C"]);
  });
  it("un factor que no es entero no se compra a ciegas: falla con un mensaje claro", () => {
    expect(() => mejorCompra(10, [oferta("A", 2.5, 10, false, null)])).toThrow(/factor/i);
  });
});

/** Generador con semilla fija (mulberry32): mismos casos en cada corrida. */
function azar(semilla: number) {
  let a = semilla;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Búsqueda exhaustiva: prueba todas las combinaciones de presentaciones. Lenta pero obviamente correcta. */
function exhaustiva(demanda: number, ofs: Oferta[]): { costo118: number; sobrante: number } | null {
  let mejor: { costo118: number; sobrante: number } | null = null;
  const topes = ofs.map((o) => Math.min(o.stock ?? Infinity, Math.ceil(demanda / o.baseXVenta)));
  const k = ofs.map(() => 0);
  for (;;) {
    const unidades = k.reduce((a, n, i) => a + n * ofs[i]!.baseXVenta, 0);
    if (unidades >= demanda) {
      const costo118 = k.reduce((a, n, i) => a + n * ofs[i]!.precioNeto118!, 0);
      const sobrante = unidades - demanda;
      if (!mejor || costo118 < mejor.costo118 || (costo118 === mejor.costo118 && sobrante < mejor.sobrante)) mejor = { costo118, sobrante };
    }
    let i = 0;
    while (i < k.length && k[i] === topes[i]) k[i++] = 0;
    if (i === k.length) return mejor;
    k[i]!++;
  }
}

describe("D08 · el optimizador da lo mismo que probar todas las combinaciones (300 casos con semilla fija)", () => {
  it("mismo costo mínimo y mismo sobrante; respeta stock y presentaciones; cubre la cantidad", () => {
    const r = azar(20261203);
    const provs = ["A", "B", "C"] as const;
    for (let caso = 0; caso < 300; caso++) {
      const demanda = 1 + Math.floor(r() * 40);
      const n = 1 + Math.floor(r() * 3);
      const ofs = Array.from({ length: n }, (_, i) =>
        oferta(provs[i]!, 1 + Math.floor(r() * 12), Math.round((1 + r() * 60) * 100) / 100, r() < 0.4, r() < 0.4 ? null : Math.floor(r() * 15)));
      const esperado = exhaustiva(demanda, ofs);
      if (!esperado) {
        expect(() => mejorCompra(demanda, ofs), `caso ${caso}`).toThrow(/Stock insuficiente/);
        continue;
      }
      const compra = mejorCompra(demanda, ofs);
      const costo118 = compra.reduce((a, l) => a + l.cantidadVenta * ofs.find((o) => o.proveedor === l.proveedor)!.precioNeto118!, 0);
      const unidades = compra.reduce((a, l) => a + l.cantidadBase, 0);
      expect(costo118, `caso ${caso}: costo`).toBe(esperado.costo118);
      expect(unidades - demanda, `caso ${caso}: sobrante`).toBe(esperado.sobrante);
      for (const l of compra) {
        const o = ofs.find((x) => x.proveedor === l.proveedor)!;
        expect(l.cantidadBase, `caso ${caso}: presentación cerrada`).toBe(l.cantidadVenta * o.baseXVenta);
        if (o.stock !== null) expect(l.cantidadVenta, `caso ${caso}: stock`).toBeLessThanOrEqual(o.stock);
      }
    }
  });
});
