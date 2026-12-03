import { describe, expect, it } from "vitest";
import { abrir, ejecutar } from "../src/db/db.js";
import { aprobarOrden } from "../src/servicios/aprobacion.js";
import { decidirEquivalencia } from "../src/servicios/equivalencias.js";
import { estadoSolicitud } from "../src/servicios/gold.js";
import { calcularDashboard } from "../src/servicios/metricas.js";
import { dirTemporal, montar } from "./ayudas.js";

const S = "SC-001";

describe("Dashboard: indicadores de la solución agéntica", () => {
  it("volumen, autonomía del agente y costo, sobre el ejemplo sc02 recién leído", async () => {
    const { db } = await montar();
    const d = calcularDashboard(db);
    expect(d.volumen).toMatchObject({ solicitudes: 1, documentos: 3, lineas: 14, ordenesVigentes: 2, ordenesAprobadas: 0 });
    expect(d.autonomia).toMatchObject({ equivalencias: 14, propuestasPorAgente: 14, reutilizadasDelCatalogo: 0, dudasPendientes: 2, decididasPorPersona: 0 });
    // Una duda pendiente no la resolvió el agente solo: la autonomía ya es 12 de 14 antes de que alguien decida.
    expect(d.autonomia.tasaAutonomia).toBeCloseTo(12 / 14, 6);
    expect(d.consumo).toMatchObject({ llamadas: 4, fallidas: 0, reintentos: 0, respaldos: 0 });
  });

  it("cuando una persona decide las dudas, la autonomía baja a 12 de 14 y queda registrado quién intervino", async () => {
    const { db } = await montar();
    for (const x of estadoSolicitud(db, S).dudas) decidirEquivalencia(db, { solicitudId: S, lineaId: x.lineaId, veredicto: "equivalente", usuarioId: "ana", motivo: "prueba" });
    const a = calcularDashboard(db).autonomia;
    expect(a).toMatchObject({ decididasPorPersona: 2, dudasPendientes: 0, sinCambioHumano: 12 });
    expect(a.tasaAutonomia).toBeCloseTo(12 / 14, 6);
  });

  it("negocio: monto vigente y aprobado, y el ahorro del optimizador frente a comprar todo al proveedor más barato que alcanza solo", async () => {
    const { db } = await montar();
    let n = calcularDashboard(db).negocio;
    expect(n).toMatchObject({ montoVigenteCents: 304558, montoAprobadoCents: 0, ahorroOptimizadorCents: 2700 });
    for (const x of estadoSolicitud(db, S).dudas) decidirEquivalencia(db, { solicitudId: S, lineaId: x.lineaId, veredicto: "equivalente", usuarioId: "ana", motivo: "prueba" });
    aprobarOrden(db, { solicitudId: S, ordenCodigo: "OC-B", usuarioId: "carlos", conformidad: true, salidaDir: dirTemporal() });
    n = calcularDashboard(db).negocio;
    expect(n.montoAprobadoCents).toBe(135228);
  });

  it("confiabilidad y prompts: cuenta respaldos, fallas y reintentos, y agrupa por versión de prompt", async () => {
    const { db } = await montar();
    const fila = (modelo: string, ok: number, reintento: number, huella: string) =>
      ejecutar(db, "INSERT INTO uso_llm(ts, solicitud_id, etapa, modelo, reintento, ok, ms, prompt_huella) VALUES (?,?,?,?,?,?,?,?)", new Date().toISOString(), S, "lectura", modelo, reintento, ok, 100, huella);
    fila("deepseek:x", 0, 0, "aaa"); fila("groq:y (respaldo)", 1, 0, "aaa"); fila("deepseek:x", 1, 1, "bbb");
    const d = calcularDashboard(db);
    expect(d.consumo).toMatchObject({ llamadas: 7, fallidas: 1, reintentos: 1, respaldos: 1 });
    expect(d.porModelo.find((m) => m.modelo === "deepseek:x")).toMatchObject({ llamadas: 2, fallidas: 1 });
    expect(d.porPrompt.find((p) => p.huella === "aaa")).toMatchObject({ llamadas: 2, fallidas: 1 });
  });

  it("sin datos no falla: todo en cero y las tasas en null", () => {
    const d = calcularDashboard(abrir(":memory:"));
    expect(d.volumen.solicitudes).toBe(0);
    expect(d.autonomia.tasaAutonomia).toBeNull();
  });
});
