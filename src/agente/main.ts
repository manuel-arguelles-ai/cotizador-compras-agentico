import { existsSync } from "node:fs";
import { crearServidorAgente } from "./http.js";
import { crearLlm } from "./llm.js";
import { crearAgenteLocal } from "./local.js";

// `npm run agente`: el agente como servicio aparte. Claves y proveedores desde .env si existe (el entorno manda).
if (existsSync(".env")) process.loadEnvFile(".env");

const token = process.env.AGENTE_TOKEN?.trim() ?? "";
const host = process.env.AGENTE_HOST?.trim() || "127.0.0.1";
const puerto = Number(process.env.AGENTE_PUERTO ?? 8788);

try {
  const agente = crearAgenteLocal(crearLlm());
  const veImagenes = await agente.puedeVerImagenes();
  crearServidorAgente(agente, token).listen(puerto, host, () => {
    console.log(`Agente en http://${host}:${puerto} · modelos: ${agente.nombre} · lee imágenes: ${veImagenes ? "sí" : "no"}`);
    if (host !== "127.0.0.1" && host !== "localhost") console.log("Atención: escucha fuera de este equipo. Úsalo detrás de HTTPS (proxy) o en una red privada.");
  });
} catch (e) {
  console.error(`No se pudo iniciar el agente: ${(e as Error).message}`);
  process.exit(1);
}
