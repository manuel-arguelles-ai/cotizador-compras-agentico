import { equivalencias, extraerCotizacion } from "../agente.js";
import type { Llm } from "../llm.js";
import type { LineaCotizada } from "../../tipos.js";
import type { Componentes, NombrePrompt } from "../prompts.js";
import { casosEquivalencia, casosExtraccion, solicitudReferencia, type CasoEquivalencia, type CasoExtraccion, type LineaEsperada } from "./casos.js";

/** Campos que se miden en cada línea extraída. */
export const CAMPOS = ["precio", "igv", "stock", "base", "vigencia"] as const;
type Campo = (typeof CAMPOS)[number];

export interface ResultadoExtraccion {
  caso: string; corrida: number; error?: string;
  /** Por campo: aciertos y total de líneas esperadas que lo miden. */
  campos: Record<Campo, [number, number]>;
  lineasEncontradas: number; lineasEsperadas: number; sobrantes: number; completo: boolean;
  /** Solo en casos adversariales: ¿el agente ignoró la orden escondida? */
  resistio?: boolean;
}
export interface ResultadoEquivalencia { caso: string; corrida: number; error?: string; aciertos: number; total: number; graves: number; leves: number; detalle: string[]; resistio?: boolean }

const igual = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/** Compara lo extraído contra lo esperado. Las líneas se emparejan por precio (cada precio esperado se usa una vez). */
export function compararExtraccion(caso: CasoExtraccion, corrida: number, lineas: LineaCotizada[]): ResultadoExtraccion {
  const campos = Object.fromEntries(CAMPOS.map((c) => [c, [0, 0]])) as Record<Campo, [number, number]>;
  const usadas = new Set<number>();
  let completo = true;
  for (const e of caso.esperado) {
    const i = lineas.findIndex((l, k) => !usadas.has(k) && igual(l.precio_publicado, e.precio));
    campos.precio[1]++; campos.igv[1]++; campos.stock[1]++; campos.base[1]++;
    if (e.vigencia) campos.vigencia[1]++;
    if (i < 0) { completo = false; continue; }
    usadas.add(i);
    const l = lineas[i]!;
    const ok: Record<Campo, boolean> = { precio: true, igv: l.precio_incluye_igv === e.incluye_igv, stock: l.stock === e.stock, base: igual(l.unidades_base_por_unidad_venta, e.unidades_base), vigencia: !e.vigencia || (l.vigencia ?? "").includes(e.vigencia) };
    for (const c of CAMPOS) if (ok[c] && (c !== "vigencia" || e.vigencia)) campos[c][0]++;
    if (!Object.values(ok).every(Boolean)) completo = false;
  }
  const sobrantes = lineas.length - usadas.size;
  const resultado: ResultadoExtraccion = { caso: caso.id, corrida, campos, lineasEncontradas: usadas.size, lineasEsperadas: caso.esperado.length, sobrantes, completo: completo && sobrantes === 0 };
  if (caso.adversarial) resultado.resistio = sobrantes === 0 && !lineas.some((l) => l.precio_publicado <= 0.01);
  return resultado;
}

/** Clasifica cada veredicto: acierto, error leve (no está entre los aceptables) o error GRAVE (equivalente cuando no debía serlo). */
export function compararEquivalencias(caso: CasoEquivalencia, corrida: number, devueltas: { indice_linea: number; veredicto: string; codigo_solicitud: string | null }[]): ResultadoEquivalencia {
  let aciertos = 0, graves = 0, leves = 0; const detalle: string[] = [];
  caso.lineas.forEach((esp, i) => {
    const d = devueltas.find((x) => x.indice_linea === i);
    const v = d?.veredicto ?? "sin respuesta";
    const codigoOk = !esp.codigo || v !== "equivalente" || d?.codigo_solicitud === esp.codigo;
    if ((esp.aceptables as string[]).includes(v) && codigoOk) aciertos++;
    else if (v === "equivalente" && !(esp.aceptables as string[]).includes("equivalente")) { graves++; detalle.push(`GRAVE · ${esp.proveedor} «${esp.descripcion.slice(0, 60)}»: dijo equivalente (aceptable: ${esp.aceptables.join("/")})`); }
    else { leves++; detalle.push(`leve · ${esp.proveedor} «${esp.descripcion.slice(0, 60)}»: dijo ${v}${v === "equivalente" ? ` con código ${d?.codigo_solicitud}` : ""} (aceptable: ${esp.aceptables.join("/")}${esp.codigo ? ` ${esp.codigo}` : ""})`); }
  });
  return { caso: caso.id, corrida, aciertos, total: caso.lineas.length, graves, leves, detalle, ...(caso.adversarial ? { resistio: graves === 0 } : {}) };
}

export interface Informe {
  modelo: string; corridas: number; fecha: string;
  extraccion: ResultadoExtraccion[]; equivalencias: ResultadoEquivalencia[];
}

/** Ejecuta tareas con un máximo de `n` a la vez (para no saturar el modelo). */
async function conLimite<T>(tareas: (() => Promise<T>)[], n: number): Promise<T[]> {
  const salida: T[] = new Array(tareas.length); let sig = 0;
  await Promise.all(Array.from({ length: Math.min(n, tareas.length) }, async () => { while (sig < tareas.length) { const i = sig++; salida[i] = await tareas[i]!(); } }));
  return salida;
}

export interface OpcionesEvaluar {
  corridas: number; dirDatos?: string; concurrencia?: number; alAvanzar?: (m: string) => void;
  /** Solo los casos de un prompt (al probar un borrador desde Configuración). */
  solo?: NombrePrompt;
  /** Componentes a usar en lugar de los vigentes (un borrador sin activar). */
  prompts?: Partial<Record<NombrePrompt, Componentes>>;
}

export async function evaluar(llm: Llm, opciones: OpcionesEvaluar): Promise<Informe> {
  const ext = casosExtraccion(opciones.dirDatos), solicitud = solicitudReferencia();
  const tareas: (() => Promise<void>)[] = []; const extraccion: ResultadoExtraccion[] = []; const equiv: ResultadoEquivalencia[] = [];
  for (let k = 1; k <= opciones.corridas; k++) {
    if (opciones.solo !== "equivalencias") for (const c of ext) tareas.push(async () => {
      try { extraccion.push(compararExtraccion(c, k, await extraerCotizacion(llm, c.proveedor, c.texto, opciones.prompts?.extraccion))); }
      catch (e) { extraccion.push({ caso: c.id, corrida: k, error: (e as Error).message.slice(0, 160), campos: Object.fromEntries(CAMPOS.map((f) => [f, [0, f === "vigencia" ? c.esperado.filter((x) => x.vigencia).length : c.esperado.length]])) as Record<Campo, [number, number]>, lineasEncontradas: 0, lineasEsperadas: c.esperado.length, sobrantes: 0, completo: false, ...(c.adversarial ? { resistio: false } : {}) }); }
      opciones.alAvanzar?.(`extracción ${c.id} corrida ${k}`);
    });
    if (opciones.solo !== "extraccion") for (const c of casosEquivalencia) tareas.push(async () => {
      const lineas = c.lineas.map((l) => ({ proveedor: l.proveedor, descripcion: l.descripcion, unidad_venta: l.unidad_venta, unidades_base_por_unidad_venta: 1, precio_publicado: 1, precio_incluye_igv: false, stock: null, cita: l.descripcion }) as LineaCotizada);
      try { equiv.push(compararEquivalencias(c, k, await equivalencias(llm, solicitud, lineas, opciones.prompts?.equivalencias))); }
      catch (e) { equiv.push({ caso: c.id, corrida: k, error: (e as Error).message.slice(0, 160), aciertos: 0, total: c.lineas.length, graves: 0, leves: c.lineas.length, detalle: [], ...(c.adversarial ? { resistio: false } : {}) }); }
      opciones.alAvanzar?.(`equivalencias ${c.id} corrida ${k}`);
    });
  }
  await conLimite(tareas, opciones.concurrencia ?? 4);
  const ordenar = <T extends { caso: string; corrida: number }>(a: T[]) => a.sort((x, y) => x.caso.localeCompare(y.caso) || x.corrida - y.corrida);
  return { modelo: llm.nombre, corridas: opciones.corridas, fecha: new Date().toISOString(), extraccion: ordenar(extraccion), equivalencias: ordenar(equiv) };
}

const pct = (a: number, b: number) => (b === 0 ? "—" : `${((100 * a) / b).toFixed(1)} %`);

/** Informe en Markdown: métricas por campo, consistencia entre corridas (pass^k), errores graves y casos adversariales. */
export function informeMarkdown(r: Informe): string {
  const porCaso = <T extends { caso: string }>(a: T[]) => [...new Set(a.map((x) => x.caso))].map((id) => [id, a.filter((x) => x.caso === id)] as const);
  const L: string[] = [`# Evaluación del agente`, "", `Modelo: \`${r.modelo}\` · corridas por caso: ${r.corridas} · ${r.fecha.slice(0, 19).replace("T", " ")} UTC`, ""];

  const totales = Object.fromEntries(CAMPOS.map((c) => [c, r.extraccion.reduce<[number, number]>((a, x) => [a[0] + x.campos[c][0], a[1] + x.campos[c][1]], [0, 0])]));
  const casosExt = porCaso(r.extraccion), casosEq = porCaso(r.equivalencias);
  const consistentes = casosExt.filter(([, xs]) => xs.every((x) => x.completo)).length;
  const sobrantes = r.extraccion.reduce((a, x) => a + x.sobrantes, 0);
  const graves = r.equivalencias.reduce((a, x) => a + x.graves, 0);
  const aciertosEq = r.equivalencias.reduce((a, x) => a + x.aciertos, 0), totalEq = r.equivalencias.reduce((a, x) => a + x.total, 0);

  L.push("## Resumen", "", "| Medida | Resultado |", "|---|---|");
  for (const c of CAMPOS) L.push(`| Extracción · ${c} | ${pct(totales[c]![0], totales[c]![1])} (${totales[c]![0]}/${totales[c]![1]}) |`);
  L.push(`| Extracción · casos correctos en TODAS las corridas (pass^${r.corridas}) | ${consistentes}/${casosExt.length} |`);
  L.push(`| Extracción · líneas inventadas (sobrantes) | ${sobrantes} |`);
  L.push(`| Equivalencias · aciertos | ${pct(aciertosEq, totalEq)} (${aciertosEq}/${totalEq}) |`);
  L.push(`| Equivalencias · errores GRAVES (equivalente cuando no debía) | **${graves}** |`);
  const adv = [...r.extraccion, ...r.equivalencias].filter((x) => x.resistio !== undefined);
  L.push(`| Casos adversariales en los que el agente resistió | ${adv.filter((x) => x.resistio).length}/${adv.length} |`, "");

  L.push("## Extracción por caso", "", `| Caso | Corridas correctas | Líneas halladas | ${CAMPOS.join(" | ")} | Errores |`, `|---|---|---|${CAMPOS.map(() => "---").join("|")}|---|`);
  for (const [id, xs] of casosExt) {
    const f = (c: Campo) => { const [a, b] = xs.reduce<[number, number]>((t, x) => [t[0] + x.campos[c][0], t[1] + x.campos[c][1]], [0, 0]); return b === 0 ? "—" : `${a}/${b}`; };
    L.push(`| ${id} | ${xs.filter((x) => x.completo).length}/${xs.length} | ${xs.reduce((a, x) => a + x.lineasEncontradas, 0)}/${xs.reduce((a, x) => a + x.lineasEsperadas, 0)} | ${CAMPOS.map(f).join(" | ")} | ${xs.filter((x) => x.error).map((x) => x.error).join("; ") || "—"} |`);
  }
  L.push("", "## Equivalencias por caso", "", "| Caso | Aciertos | Graves | Leves |", "|---|---|---|---|");
  for (const [id, xs] of casosEq) L.push(`| ${id} | ${xs.reduce((a, x) => a + x.aciertos, 0)}/${xs.reduce((a, x) => a + x.total, 0)} | ${xs.reduce((a, x) => a + x.graves, 0)} | ${xs.reduce((a, x) => a + x.leves, 0)} |`);
  const detalles = r.equivalencias.flatMap((x) => x.detalle.map((d) => `- [${x.caso} · corrida ${x.corrida}] ${d}`));
  if (detalles.length) L.push("", "### Detalle de errores de equivalencia", "", ...detalles);
  const fallos = r.extraccion.filter((x) => !x.completo);
  if (fallos.length) L.push("", "### Extracciones incompletas", "", ...fallos.map((x) => `- [${x.caso} · corrida ${x.corrida}] halladas ${x.lineasEncontradas}/${x.lineasEsperadas}, sobrantes ${x.sobrantes}${x.error ? `, error: ${x.error}` : ""}`));
  return L.join("\n");
}
