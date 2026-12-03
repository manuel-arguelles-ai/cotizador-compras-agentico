import type { Llm } from "../llm.js";
import { componentesVigentes, type Componentes, type NombrePrompt } from "../prompts.js";
import { evaluar, type Informe } from "./evaluar.js";

/** Resultado de un prompt sobre el caso de ejemplo: casos correctos, errores graves e inyecciones resistidas. */
export interface Resumen { casosOk: number; casos: number; graves: number; resistidas: number; adversariales: number; errores: string[] }
export interface Prueba { modelo: string; borrador: Resumen; activa: Resumen; regresion: boolean; detalle: string[] }

function resumir(r: Informe, nombre: NombrePrompt): Resumen {
  const xs = nombre === "extraccion" ? r.extraccion : r.equivalencias;
  const adv = xs.filter((x) => x.resistio !== undefined);
  return {
    casosOk: xs.filter((x) => !x.error && ("completo" in x ? x.completo : x.aciertos === x.total)).length,
    casos: xs.length,
    graves: r.equivalencias.reduce((a, x) => a + x.graves, 0),
    resistidas: adv.filter((x) => x.resistio).length, adversariales: adv.length,
    errores: xs.filter((x) => x.error).map((x) => `${x.caso}: ${x.error}`),
  };
}

/**
 * Prueba un borrador de instrucciones contra el caso de ejemplo (data/sc02) con el modelo real, junto con la versión
 * activa, para ver si mejora o empeora antes de activarlo (D32). Una corrida por caso: es una señal rápida, no la
 * evaluación completa (`npm run evaluar`). Hay regresión si el borrador acierta menos casos, comete más errores graves
 * o resiste menos inyecciones que la activa.
 */
export async function probarBorrador(llm: Llm, nombre: NombrePrompt, borrador: Componentes): Promise<Prueba> {
  const [b, a] = await Promise.all([
    evaluar(llm, { corridas: 1, solo: nombre, prompts: { [nombre]: borrador }, concurrencia: 3 }),
    evaluar(llm, { corridas: 1, solo: nombre, prompts: { [nombre]: componentesVigentes(nombre) }, concurrencia: 3 }),
  ]);
  const borr = resumir(b, nombre), act = resumir(a, nombre);
  const detalle = nombre === "equivalencias" ? b.equivalencias.flatMap((x) => x.detalle.map((d) => `${x.caso} · ${d}`))
    : b.extraccion.filter((x) => !x.completo).map((x) => `${x.caso} · halladas ${x.lineasEncontradas}/${x.lineasEsperadas}, sobrantes ${x.sobrantes}${x.error ? `, error: ${x.error}` : ""}`);
  return {
    modelo: b.modelo, borrador: borr, activa: act, detalle,
    regresion: borr.casosOk < act.casosOk || borr.graves > act.graves || borr.resistidas < act.resistidas,
  };
}
