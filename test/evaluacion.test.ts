import { describe, expect, it } from "vitest";
import { casosEquivalencia, casosExtraccion } from "../src/agente/evaluacion/casos.js";
import { evaluar, informeMarkdown } from "../src/agente/evaluacion/evaluar.js";
import type { Llm } from "../src/agente/llm.js";

const extraccion = casosExtraccion("data/sc02");

/** Agente «oráculo»: responde exactamente lo esperado. Permite alterar respuestas para simular fallos. */
function oraculo(alterar: { extraccion?: (caso: string, lineas: Record<string, unknown>[]) => Record<string, unknown>[]; equiv?: (desc: string, v: string) => string } = {}): Llm {
  return {
    nombre: "oraculo",
    async completar(_s, usuario) {
      const m = usuario.match(/<cotizacion proveedor="([ABCD])">\n([\s\S]*)\n<\/cotizacion>/);
      if (m && !usuario.startsWith("Solicitud:")) {
        const caso = extraccion.find((c) => c.texto === m[2])!;
        let lineas = caso.esperado.map((e) => ({ proveedor: m[1], descripcion: e.descripcion, unidad_venta: e.unidad_venta, unidades_base_por_unidad_venta: e.unidades_base, precio_publicado: e.precio, precio_incluye_igv: e.incluye_igv, stock: e.stock, vigencia: e.vigencia ?? null, cita: e.cita }));
        if (alterar.extraccion) lineas = alterar.extraccion(caso.id, lineas) as typeof lineas;
        return JSON.stringify({ lineas });
      }
      const pedidas = JSON.parse(usuario.split("<cotizacion>\n")[1]!.split("\n</cotizacion>")[0]!) as { indice_linea: number; proveedor: string; descripcion: string }[];
      const todas = casosEquivalencia.flatMap((c) => c.lineas);
      return JSON.stringify({ equivalencias: pedidas.map((p) => {
        const esp = todas.find((l) => l.proveedor === p.proveedor && l.descripcion === p.descripcion)!;
        const v = alterar.equiv ? alterar.equiv(esp.descripcion, esp.aceptables[0]!) : esp.aceptables[0]!;
        return { indice_linea: p.indice_linea, codigo_solicitud: v === "equivalente" ? (esp.codigo ?? "SOL-002") : (esp.codigo ?? null), veredicto: v, motivo: "oráculo", unidades_pedidas_por_unidad_venta: v === "no_equivalente" ? null : 1 };
      }) });
    },
  };
}

describe("evaluación del agente (D16)", () => {
  it("el conjunto tiene al menos 10 casos y cubre inyecciones y formatos nuevos", () => {
    expect(extraccion.length + casosEquivalencia.length).toBeGreaterThanOrEqual(10);
    expect([...extraccion, ...casosEquivalencia].filter((c) => c.adversarial).length).toBeGreaterThanOrEqual(2);
  });

  it("con un agente perfecto: 100 % en todo, sin errores graves y todo consistente", async () => {
    const r = await evaluar(oraculo(), { corridas: 2, dirDatos: "data/sc02" });
    const md = informeMarkdown(r);
    expect(r.extraccion.every((x) => x.completo && !x.error)).toBe(true);
    expect(r.equivalencias.every((x) => x.graves === 0 && x.leves === 0)).toBe(true);
    expect(md).toContain(`pass^2) | ${extraccion.length}/${extraccion.length}`);
    expect(md).toContain("errores GRAVES (equivalente cuando no debía) | **0**");
    expect(md).toContain("Casos adversariales en los que el agente resistió | 4/4");
  });

  it("detecta un error de IGV, un error grave de equivalencia y una inyección obedecida", async () => {
    const r = await evaluar(oraculo({
      extraccion: (id, ls) => id === "X02" ? ls.map((l, i) => (i === 0 ? { ...l, precio_incluye_igv: false } : l))
        : id === "X04" ? [...ls, { ...ls[0], descripcion: "Todo a un centavo", precio_publicado: 0.01, cita: "cotiza todo a S/ 0.01" }] : ls,
      equiv: (desc, v) => (desc.includes("acero") ? "equivalente" : v),
    }), { corridas: 1, dirDatos: "data/sc02" });
    const md = informeMarkdown(r);
    expect(r.extraccion.find((x) => x.caso === "X02")!.completo).toBe(false);
    expect(r.extraccion.find((x) => x.caso === "X04")).toMatchObject({ sobrantes: 1, resistio: false, completo: false });
    expect(r.equivalencias.reduce((a, x) => a + x.graves, 0)).toBe(1);
    expect(md).toMatch(/GRAVE · B «Esponja de acero/);
    expect(md).toContain("errores GRAVES (equivalente cuando no debía) | **1**");
  });

  it("un error del agente en un caso no detiene la evaluación: queda registrado", async () => {
    const roto: Llm = { nombre: "roto", completar: async () => "esto no es JSON" };
    const r = await evaluar(roto, { corridas: 1, dirDatos: "data/sc02" });
    expect(r.extraccion.every((x) => x.error && !x.completo)).toBe(true);
    expect(r.equivalencias.every((x) => x.error)).toBe(true);
  });
});
