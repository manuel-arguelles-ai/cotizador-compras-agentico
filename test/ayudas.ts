import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abrir, type Db } from "../src/db/db.js";
import type { Llm } from "../src/agente/llm.js";
import { sembrar } from "../src/servicios/base.js";
import { leerDocumento, registrarDocumento } from "../src/servicios/documentos.js";
import { proponerEquivalencias } from "../src/servicios/equivalencias.js";
import { equiv, lineas } from "./fixtures.js";
import type { ProveedorId } from "../src/tipos.js";

/** LLM falso con las respuestas correctas del caso. Cuenta cuántas líneas se le pidieron decidir. */
export function llmGuionado() {
  const r = {
    nombre: "falso", extracciones: 0, lineasConsultadas: 0, lecturasVision: 0,
    /** La visión devuelve lo mismo que el texto, salvo que una prueba la reemplace. */
    async completarConImagenes(sistema: string, usuario: string, _imagenes: unknown[]): Promise<string> { r.lecturasVision++; return r.completar(sistema, usuario); },
    async completar(_s: string, usuario: string): Promise<string> {
      const m = usuario.match(/<cotizacion proveedor="([ABCD])">/);
      if (m) { r.extracciones++; return JSON.stringify({ lineas: lineas.filter((l) => l.proveedor === m[1]) }); }
      const pedidas = JSON.parse(usuario.split("<cotizacion>\n")[1]!.split("\n</cotizacion>")[0]!) as { indice_linea: number; proveedor: string; descripcion: string }[];
      r.lineasConsultadas += pedidas.length;
      return JSON.stringify({ equivalencias: pedidas.map((p) => {
        const i = lineas.findIndex((l) => l.proveedor === p.proveedor && l.descripcion === p.descripcion);
        return { ...equiv[i]!, indice_linea: p.indice_linea };
      }) });
    },
  };
  return r satisfies Llm & Record<string, unknown>;
}

export const ARCHIVOS: [string, ProveedorId][] = [["cotizacion_proveedor_A.csv", "A"], ["cotizacion_proveedor_B.csv", "B"], ["cotizacion_proveedor_C.txt", "C"]];

/** Base en memoria con el caso completo ya leído y las equivalencias propuestas. */
export async function montar(solicitudId = "SC-001", db: Db = abrir(":memory:"), llm = llmGuionado()) {
  sembrar(db, "data/sc02", solicitudId);
  const ids = ARCHIVOS.map(([f, p]) => registrarDocumento(db, { solicitudId, proveedorId: p, archivo: f, bytes: readFileSync(join("data/sc02", f)) }).id);
  for (const id of ids) await leerDocumento(db, llm, id);
  const prop = await proponerEquivalencias(db, llm, solicitudId);
  return { db, llm, ids, prop, solicitudId };
}

export const dirTemporal = () => mkdtempSync(join(tmpdir(), "compras-"));
