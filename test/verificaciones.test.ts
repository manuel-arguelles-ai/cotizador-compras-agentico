import { describe, expect, it } from "vitest";
import { cargarSolicitud } from "../src/datos.js";
import { verificarFactor } from "../src/verificaciones.js";
import { estadoSolicitud } from "../src/servicios/gold.js";
import type { ItemSolicitado, LineaCotizada } from "../src/tipos.js";
import { llmGuionado, montar } from "./ayudas.js";
import { equiv, lineas } from "./fixtures.js";

const pedido = (unidad: string, especificacion = ""): ItemSolicitado => ({ codigo: "X", producto: "p", especificacion, cantidad: 10, unidad });
const oferta = (descripcion: string, unidad_venta: string): LineaCotizada =>
  ({ proveedor: "A", descripcion, unidad_venta, unidades_base_por_unidad_venta: 1, precio_publicado: 1, precio_incluye_igv: false, stock: null, cita: "x" });

describe("D07 · el código comprueba el factor de conversión que propone el agente", () => {
  it("acepta todos los factores del caso de ejemplo", () => {
    const sol = cargarSolicitud("data/sc02");
    equiv.forEach((e, i) => {
      if (e.veredicto === "no_equivalente" || !e.codigo_solicitud) return;
      const it = sol.find((s) => s.codigo === e.codigo_solicitud)!;
      expect(verificarFactor(it, lineas[i]!, e.unidades_pedidas_por_unidad_venta!), `línea ${i}`).toBeNull();
    });
  });
  it("factor 1 con una presentación de 12 cuando se piden unidades → duda (compraría 12 veces menos)", () => {
    expect(verificarFactor(pedido("unidad"), oferta("Esponja de cocina", "caja x 12"), 1)).toMatch(/12/);
  });
  it("factor 1 vale si la presentación es la misma que la pedida («caja x 100» frente a «caja de 100»)", () => {
    expect(verificarFactor(pedido("caja", "Talla M, caja de 100 unidades"), oferta("Guantes de nitrilo talla M", "caja x 100"), 1)).toBeNull();
    expect(verificarFactor(pedido("paquete", "140 litros, paquete de 10"), oferta("Bolsa de basura 140 L", "paquete x 10"), 1)).toBeNull();
  });
  it("un factor que no aparece en el texto → duda", () => {
    expect(verificarFactor(pedido("unidad"), oferta("Esponja de cocina", "paquete x 4"), 6)).toMatch(/6/);
  });
  it("acepta docena = 12 y el cociente entre la oferta y lo pedido («fardo de 100» / «paquete de 10» = 10)", () => {
    expect(verificarFactor(pedido("unidad"), oferta("Esponjas", "docena"), 12)).toBeNull();
    expect(verificarFactor(pedido("paquete", "paquete de 10 bolsas"), oferta("Bolsas", "fardo de 100 bolsas"), 10)).toBeNull();
  });
  it("también vale el número que está en la cita del documento (el agente puede dejar la presentación como «caja» a secas)", () => {
    const c = { ...oferta("Toalla interfoliada de hoja doble", "caja"), precio_publicado: 79.2, cita: "Toalla interfoliada de hoja doble: S/ 79.20 la caja de 12 paquetes (150 hojas cada paquete)." };
    expect(verificarFactor(pedido("paquete", "Hoja doble, paquete de 150 hojas"), c, 12)).toBeNull();
    expect(verificarFactor(pedido("paquete", "Hoja doble, paquete de 150 hojas"), c, 7)).toMatch(/7/);
  });
  it("el precio de la cita no justifica un factor («S/ 24.00 la caja» no hace que la caja traiga 24)", () => {
    const c = { ...oferta("Esponja", "caja"), precio_publicado: 24, cita: "Esponja: S/ 24.00 la caja." };
    expect(verificarFactor(pedido("unidad"), c, 24)).toMatch(/24/);
  });
  it("un factor no entero → duda", () => {
    expect(verificarFactor(pedido("unidad"), oferta("Cinta", "pack x 2,5"), 2.5)).toMatch(/entero/);
  });
  it("se pide en kg y la oferta no dice peso ni volumen → duda; y al revés también", () => {
    expect(verificarFactor(pedido("kg"), oferta("Desinfectante", "caja"), 1)).toMatch(/peso o volumen/);
    expect(verificarFactor(pedido("unidad"), oferta("Desinfectante", "kilo"), 1)).toMatch(/peso o volumen/);
  });
});

describe("una equivalencia con factor no comprobable queda dudosa y la decide una persona", () => {
  it("el caso de ejemplo sigue con sus 2 dudas: el código no agrega ninguna", async () => {
    const { db } = await montar();
    expect(estadoSolicitud(db, "SC-001").dudas).toHaveLength(2);
  });
  it("si el agente da factor 1 a la caja x 24 de esponjas, la línea pasa a dudosa con el motivo del código", async () => {
    const llm = llmGuionado();
    const original = llm.completar.bind(llm);
    llm.completar = async (s: string, u: string) => {
      const r = await original(s, u);
      if (!u.includes("Líneas cotizadas")) return r;
      const j = JSON.parse(r) as { equivalencias: { indice_linea: number; veredicto: string; unidades_pedidas_por_unidad_venta: number | null }[] };
      const pedidas = JSON.parse(u.split("<cotizacion>\n")[1]!.split("\n</cotizacion>")[0]!) as { unidad_venta: string }[];
      for (const e of j.equivalencias) if (pedidas[e.indice_linea]!.unidad_venta === "caja x 24") { e.veredicto = "equivalente"; e.unidades_pedidas_por_unidad_venta = 1; }
      return JSON.stringify(j);
    };
    const { db } = await montar("SC-001", undefined, llm);
    const d = estadoSolicitud(db, "SC-001").dudas.find((x) => /caja x24/.test(x.descripcion));
    expect(d).toBeDefined();
    const fila = (await import("../src/db/db.js")).uno<{ motivo_agente: string; veredicto_agente: string }>(db,
      "SELECT e.motivo_agente, e.veredicto_agente FROM equivalencia e WHERE e.linea_id=?", d!.lineaId)!;
    expect(fila.veredicto_agente).toBe("equivalente");
    expect(fila.motivo_agente).toMatch(/Revisión del código: .*24/);
  });
});
