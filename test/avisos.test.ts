import { describe, expect, it } from "vitest";
import { avisoDescarteMasivo, detectarAnomalas } from "../src/avisos.js";
import { calcularCompra } from "../src/calculo.js";
import { cargarProveedores, cargarSolicitud } from "../src/datos.js";
import { aOferta } from "../src/normalizar.js";
import { estadoSolicitud } from "../src/servicios/gold.js";
import type { Equivalencia, LineaCotizada, ProveedorId } from "../src/tipos.js";
import { montar } from "./ayudas.js";
import { equiv, lineas } from "./fixtures.js";

const solicitud = cargarSolicitud("data/sc02");
const proveedores = cargarProveedores("data/sc02");

const linea = (proveedor: ProveedorId, precio: number, base = 1): LineaCotizada => ({
  proveedor, descripcion: `oferta ${proveedor}`, unidad_venta: "u", unidades_base_por_unidad_venta: base, precio_publicado: precio,
  precio_incluye_igv: false, stock: null, cita: "x",
});

describe("precio anómalo: más barato que la mitad de la mediana de las demás ofertas del mismo producto", () => {
  it("marca la oferta y explica el motivo con los dos precios", () => {
    const ofs = [aOferta(linea("A", 15), "X"), aOferta(linea("B", 16), "X"), aOferta(linea("C", 0.1), "X")];
    const { validas, anomalas } = detectarAnomalas(ofs);
    expect(validas.map((o) => o.proveedor)).toEqual(["A", "B"]);
    expect(anomalas).toHaveLength(1);
    expect(anomalas[0]!.oferta.proveedor).toBe("C");
    expect(anomalas[0]!.motivo).toMatch(/S\/ 0\.10 por unidad.*50 % de la mediana.*\(S\/ 15\.50\)/);
    // 1,5 se muestra «1.50» (punto decimal, como el resto de la interfaz), nunca «1.500».
    expect(detectarAnomalas([aOferta(linea("A", 15), "X"), aOferta(linea("C", 1.5), "X")]).anomalas[0]!.motivo).toMatch(/S\/ 1\.50 por/);
    expect(detectarAnomalas([aOferta(linea("A", 15), "X"), aOferta(linea("C", 0.12, 100), "X")]).anomalas[0]!.motivo).toMatch(/S\/ 0\.0012 por/);
  });
  it("compara por unidad pedida: una caja de 10 a S/ 140 no es anómala frente a 15 la unidad", () => {
    const ofs = [aOferta(linea("A", 15), "X"), aOferta(linea("C", 140, 10), "X")];
    expect(detectarAnomalas(ofs).anomalas).toHaveLength(0);
  });
  it("solo compara ofertas del mismo producto pedido", () => {
    const ofs = [aOferta(linea("A", 15), "X"), aOferta(linea("C", 0.1), "Y")];
    expect(detectarAnomalas(ofs).anomalas).toHaveLength(0);
  });
  it("con una sola oferta no hay contra qué comparar: no se marca", () => {
    expect(detectarAnomalas([aOferta(linea("C", 0.1), "X")]).anomalas).toHaveLength(0);
  });
  it("la oferta anómala no entra a la compra y queda listada", () => {
    const trampa: LineaCotizada = { ...lineas[0]!, proveedor: "C", descripcion: "Toalla interfoliada OFERTA", precio_publicado: 0.5, cita: "toalla" };
    const ls = [...lineas, trampa];
    const eq: Equivalencia[] = [...equiv, { indice_linea: ls.length - 1, codigo_solicitud: "SOL-001", veredicto: "equivalente", motivo: "x", unidades_pedidas_por_unidad_venta: 1 }];
    const r = calcularCompra(solicitud, ls, eq, proveedores);
    expect(r.anomalas.map((a) => a.oferta.descripcion)).toEqual(["Toalla interfoliada OFERTA"]);
    expect(r.compras.some((c) => c.descripcion === "Toalla interfoliada OFERTA")).toBe(false);
    expect(r.ordenes.reduce((a, o) => a + o.totalCents, 0)).toBe(304558);
  });
  it("el caso de ejemplo no tiene precios anómalos", () => {
    expect(calcularCompra(solicitud, lineas, equiv, proveedores).anomalas).toEqual([]);
  });
});

describe("descarte masivo: el agente dejó fuera el 40 % o más de las líneas", () => {
  const v = (veredicto: Equivalencia["veredicto"]): Equivalencia => ({ indice_linea: 0, codigo_solicitud: "X", veredicto, motivo: "x" });
  it("6 de 13 fuera (46 %) → aviso con las cifras", () => {
    const eq = [...Array(7).fill(v("equivalente")), ...Array(4).fill(v("no_equivalente")), ...Array(2).fill(v("dudoso"))];
    expect(avisoDescarteMasivo(eq)).toMatch(/6 de 13.*46 %/);
  });
  it("4 de 14 fuera (29 %, el caso de ejemplo) → sin aviso", () => {
    expect(avisoDescarteMasivo(equiv)).toBeNull();
  });
  it("sin líneas → sin aviso", () => expect(avisoDescarteMasivo([])).toBeNull());
});

describe("el estado de la solicitud lleva los avisos para la interfaz", () => {
  it("el caso de ejemplo no tiene avisos", async () => {
    const { db } = await montar();
    expect(estadoSolicitud(db, "SC-001").avisos).toEqual([]);
  });
});

describe("la solicitud cargada desde una carpeta se valida igual que la de la interfaz", () => {
  it("rechaza una cantidad que no es un número entero positivo", async () => {
    const { mkdtempSync, writeFileSync, copyFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { abrir } = await import("../src/db/db.js");
    const { sembrar } = await import("../src/servicios/base.js");
    const dir = mkdtempSync(join(tmpdir(), "sol-"));
    copyFileSync("data/sc02/proveedores.csv", join(dir, "proveedores.csv"));
    writeFileSync(join(dir, "solicitud_compra.csv"), "codigo,producto,especificacion,cantidad,unidad\nSOL-001,Toalla,doble,doscientos,paquete\nSOL-002,Esponja,verde,-5,unidad\n");
    expect(() => sembrar(abrir(":memory:"), dir)).toThrow(/Producto 1: la cantidad[\s\S]*Producto 2: la cantidad/);
  });
});
