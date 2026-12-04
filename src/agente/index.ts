import { crearLlm, type Llm } from "./llm.js";
import { crearAgenteLocal } from "./local.js";
import type { Agente } from "./puerto.js";
import { crearAgenteRemoto } from "./remoto.js";

export type { Agente, Etapa, Imagen, Llamada } from "./puerto.js";
export type { Llm } from "./llm.js";
export { ErrorDelAgente } from "./puerto.js";
export { armarPrompt, COMPONENTES, componentesDeVersion, huellaPrompt, textosEnviables, componentesVigentes, fijarPrompts, partesDelPrompt, PROMPTS_EDITABLES, validarComponentes, type Componentes, type NombrePrompt } from "./prompts.js";
export type { Prueba } from "./evaluacion/probar.js";
import { probarBorrador } from "./evaluacion/probar.js";
import type { Componentes, NombrePrompt } from "./prompts.js";

/** Prueba un borrador de instrucciones con los modelos configurados (agente local), frente a la versión activa (D32). */
export const probarInstrucciones = (nombre: NombrePrompt, borrador: Componentes) => probarBorrador(crearLlm(), nombre, borrador);
export { probarProveedor } from "./llm.js";

/**
 * Cómo se conecta la webapp con el agente, sin cambiar código:
 *  - sin AGENTE_URL: el agente corre en el mismo proceso (lo más simple para una sola máquina);
 *  - con AGENTE_URL (y AGENTE_TOKEN): el agente corre aparte, con `npm run agente`, en esta u otra máquina.
 * En el segundo caso, las claves de los modelos solo viven donde corre el agente.
 */
export function crearAgente(env: Record<string, string | undefined> = process.env): Agente {
  const url = env.AGENTE_URL?.trim();
  if (!url) return crearAgenteLocal(crearLlm());
  const token = env.AGENTE_TOKEN?.trim();
  if (!token) throw new Error("Con AGENTE_URL hace falta AGENTE_TOKEN (el mismo que usa el agente)");
  return crearAgenteRemoto({ url, token, permitirHttp: env.AGENTE_PERMITIR_HTTP === "1" });
}

/** Acepta un agente o, por comodidad (pruebas, evaluación), un modelo directo, que se envuelve como agente local. */
export const comoAgente = (x: Agente | Llm): Agente => ("leerTexto" in x ? x : crearAgenteLocal(x));
