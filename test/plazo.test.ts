import { describe, expect, it } from "vitest";
import { calcularCompra, plazoEnHoras } from "../src/calculo.js";
import type { Equivalencia, ItemSolicitado, LineaCotizada, Proveedor, ProveedorId } from "../src/tipos.js";

describe("D09 · plazo de entrega normalizado a horas", () => {
  it("entiende inmediato, horas, días y semanas, con o sin tildes y mayúsculas", () => {
    expect(plazoEnHoras("Inmediato")).toBe(0);
    expect(plazoEnHoras("mismo día")).toBe(0);
    expect(plazoEnHoras("MISMO DIA")).toBe(0);
    expect(plazoEnHoras("24 horas")).toBe(24);
    expect(plazoEnHoras("48 hrs")).toBe(48);
    expect(plazoEnHoras("2 días")).toBe(48);
    expect(plazoEnHoras("3 DIAS hábiles")).toBe(72);
    expect(plazoEnHoras("1 semana")).toBe(168);
    expect(plazoEnHoras("2 semanas")).toBe(336);
    expect(plazoEnHoras("1,5 días")).toBe(36);
  });
  it("lo no reconocido va al final con un valor finito, nunca NaN", () => {
    for (const t of ["a coordinar", "", "pronto", "99"]) {
      const h = plazoEnHoras(t);
      expect(Number.isFinite(h)).toBe(true);
      expect(h).toBeGreaterThan(plazoEnHoras("52 semanas"));
    }
  });
  it("ordena: Inmediato primero, «24 horas» antes que «2 días», lo desconocido al final", () => {
    const textos = ["a coordinar", "2 días", "24 horas", "Inmediato"];
    expect([...textos].sort((a, b) => plazoEnHoras(a) - plazoEnHoras(b))).toEqual(["Inmediato", "24 horas", "2 días", "a coordinar"]);
  });
});

describe("calcularCompra · desempate por plazo, estable frente al orden de entrada", () => {
  const item: ItemSolicitado = { codigo: "P1", producto: "Guantes", especificacion: "talla M", cantidad: 10, unidad: "unidad" };
  const linea = (proveedor: ProveedorId): LineaCotizada => ({ proveedor, descripcion: `Guantes ${proveedor}`, unidad_venta: "unidad", unidades_base_por_unidad_venta: 1,
    precio_publicado: 2, precio_incluye_igv: false, stock: null, cita: "x" });
  const prov = (id: Proveedor["id"], plazo_entrega: string): Proveedor => ({ id, razon_social: id, contacto: "x", correo: "x@x.example.com", plazo_entrega, forma_pago: "Contado" });
  const eq = (i: number): Equivalencia => ({ indice_linea: i, codigo_solicitud: "P1", veredicto: "equivalente", motivo: "x", unidades_pedidas_por_unidad_venta: 1 });

  const compra = (orden: (ProveedorId)[], proveedores: Proveedor[]) => {
    const lineas = orden.map(linea);
    return calcularCompra([item], lineas, lineas.map((_, i) => eq(i)), proveedores).compras.map((c) => c.proveedor);
  };

  it("a igual costo gana la entrega «Inmediato», sin importar el orden de las ofertas", () => {
    const ps = [prov("A", "72 horas"), prov("B", "Inmediato"), prov("C", "24 horas")];
    for (const orden of [["A", "B", "C"], ["C", "B", "A"], ["B", "A", "C"], ["A", "C", "B"]] as (ProveedorId)[][]) expect(compra(orden, ps)).toEqual(["B"]);
  });
  it("«24 horas» gana a «2 días»", () => {
    const ps = [prov("A", "2 días"), prov("B", "24 horas")];
    expect(compra(["A", "B"], ps)).toEqual(["B"]);
    expect(compra(["B", "A"], ps)).toEqual(["B"]);
  });
  it("con el mismo plazo (o dos plazos ilegibles) decide el id del proveedor, no el orden de entrada", () => {
    const ps = [prov("A", "a coordinar"), prov("B", "consultar"), prov("C", "1 semana")];
    expect(compra(["B", "A"], ps)).toEqual(["A"]);
    expect(compra(["A", "B"], ps)).toEqual(["A"]);
    expect(compra(["B", "A", "C"], ps)).toEqual(["C"]);
  });
});
