import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { evaluar, informeMarkdown } from "./evaluacion/evaluar.js";
import { crearLlm } from "./llm.js";

// `npm run evaluar -- --corridas 3`: mide al agente real con el conjunto de referencia. Es parte del agente, no de la webapp.
if (existsSync(".env")) process.loadEnvFile(".env");
const args = process.argv.slice(2);
const i = args.indexOf("--corridas");
const corridas = Number(i >= 0 ? args[i + 1] : 3);

const llm = crearLlm();
console.log(`Evaluando al agente (${llm.nombre}): 11 casos de extracción y 2 de equivalencias × ${corridas} corrida(s)…`);
const informe = await evaluar(llm, { corridas, alAvanzar: () => process.stdout.write(".") });
mkdirSync("salida", { recursive: true });
writeFileSync("salida/evaluacion.json", JSON.stringify(informe, null, 2));
writeFileSync("salida/evaluacion.md", informeMarkdown(informe));
console.log("\n\n" + informeMarkdown(informe) + "\n\nGuardado en salida/evaluacion.md y salida/evaluacion.json");
