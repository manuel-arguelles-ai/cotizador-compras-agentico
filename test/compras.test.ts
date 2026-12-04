import { describe, expect, it } from "vitest";
import { precioNetoCents, igvDe } from "../src/normalizar.js";
import { mejorCompra } from "../src/optimizar.js";
import { calcularCompra as decidir } from "../src/calculo.js";
import { cargarProveedores, cargarSolicitud } from "../src/datos.js";
import { equiv, lineas } from "./fixtures.js";
import type { ProveedorId } from "../src/tipos.js";

const solicitud = cargarSolicitud("data/sc02");
const proveedores = cargarProveedores("data/sc02");

describe("normalización de precios", () => {
  it("quita el IGV de los precios que lo incluyen (proveedor B)", () => {
    expect(precioNetoCents({ precio_publicado: 7.67, precio_incluye_igv: true })).toBe(650);
    expect(precioNetoCents({ precio_publicado: 7.08, precio_incluye_igv: true })).toBe(600);
    expect(precioNetoCents({ precio_publicado: 31.86, precio_incluye_igv: true })).toBe(2700);
  });
  it("no toca los precios sin IGV", () => {
    expect(precioNetoCents({ precio_publicado: 6.8, precio_incluye_igv: false })).toBe(680);
  });
  it("IGV 18 % redondeado al céntimo", () => expect(igvDe(215_00)).toBe(38_70));
});

describe("optimización", () => {
  const of = (proveedor: ProveedorId, base: number, centavos: number, stock: number | null) =>
    ({ proveedor, codigoSolicitud: "X", descripcion: "x", unidadVenta: "u", baseXVenta: base, precioNetoCents: centavos, stock });

  it("respeta el stock y completa con la siguiente oferta", () => {
    const r = mejorCompra(80, [of("C", 1, 870, 50), of("B", 1, 900, 100)]);
    expect(r.find((l) => l.proveedor === "C")?.cantidadVenta).toBe(50);
    expect(r.find((l) => l.proveedor === "B")?.cantidadVenta).toBe(30);
  });
  it("respeta presentaciones cerradas (cajas de 12)", () => {
    const r = mejorCompra(240, [of("B", 1, 650, 120), of("C", 12, 7920, null)]);
    expect(r.find((l) => l.proveedor === "C")?.cantidadVenta).toBe(10);
  });
  it("compra de más solo si sale más barato (galón de 4 L vs litro suelto)", () => {
    const r = mejorCompra(40, [of("A", 4, 2200, 15), of("C", 1, 520, null)]);
    expect(r).toHaveLength(1);
    expect(r[0]!.proveedor).toBe("C");
  });
  it("falla claro si el stock no alcanza", () => {
    expect(() => mejorCompra(100, [of("A", 1, 100, 10)])).toThrow(/Stock insuficiente/);
  });
});

describe("caso completo (sin LLM): resultados de referencia", () => {
  const { compras, ordenes } = decidir(solicitud, lineas, equiv, proveedores);
  const total = (id: string) => ordenes.find((o) => o.id === id)!;

  it("genera una orden por proveedor con compras: B y C; A queda fuera", () => {
    expect(ordenes.map((o) => o.id).sort()).toEqual(["OC-B", "OC-C"]);
  });
  it("OC-B: 120 paq. de toalla + 16 paq. de esponjas + 30 rollos = S/ 1146.00 sin IGV", () => expect(total("OC-B").subtotalCents).toBe(114600));
  it("OC-C: 10 cajas de toalla + 50 rollos + 40 L de desinfectante = S/ 1435.00 sin IGV", () => expect(total("OC-C").subtotalCents).toBe(143500));
  it("total general S/ 2581.00 + IGV 464.58 = S/ 3045.58", () => {
    expect(ordenes.reduce((a, o) => a + o.subtotalCents, 0)).toBe(258100);
    expect(ordenes.reduce((a, o) => a + o.totalCents, 0)).toBe(304558);
  });
  it("cubre exactamente la cantidad pedida de cada producto", () => {
    for (const it of solicitud) expect(compras.filter((c) => c.codigoSolicitud === it.codigo).reduce((a, c) => a + c.cantidadBase, 0)).toBe(it.cantidad);
  });
  it("nunca usa la toalla de hoja simple ni la esponja de acero (no equivalentes)", () => {
    expect(compras.some((c) => /hoja simple|acero/.test(c.descripcion))).toBe(false);
  });
  it("incluir los 'dudosos' no cambiaría la compra (B sigue más barato): la duda no afecta el resultado", () => {
    const todos = equiv.map((e) => (e.veredicto === "dudoso" ? { ...e, veredicto: "equivalente" as const } : e));
    expect(decidir(solicitud, lineas, todos, proveedores).ordenes.reduce((a, o) => a + o.totalCents, 0)).toBe(304558);
  });
});
