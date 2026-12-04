import { describe, expect, it } from "vitest";
import { LineaCotizadaSchema, PROVEEDOR_IDS } from "../src/tipos.js";
import { textosEnviables } from "../src/agente/prompts.js";

describe("cuarto proveedor (D)", () => {
  it("admite las letras A–D y rechaza otras", () => {
    expect([...PROVEEDOR_IDS]).toEqual(["A", "B", "C", "D"]);
    const base = { descripcion: "Papel", unidad_venta: "paquete", unidades_base_por_unidad_venta: 1, precio_publicado: 14.8, precio_incluye_igv: false, stock: 50, cita: "D-01,Papel,paquete,14.80,50" };
    expect(LineaCotizadaSchema.safeParse({ ...base, proveedor: "D" }).success).toBe(true);
    expect(LineaCotizadaSchema.safeParse({ ...base, proveedor: "E" }).success).toBe(false);
  });
  it("genera el texto de lectura (texto y visión) también para D", () => {
    const t = textosEnviables("extraccion");
    expect(t.filter((x) => x.etapa === "lectura")).toHaveLength(4);
    expect(t.filter((x) => x.etapa === "lectura-vision")).toHaveLength(4);
  });
});
