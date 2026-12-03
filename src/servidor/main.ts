import { abrir } from "../db/db.js";
import { crearServidor } from "./servidor.js";
import { existsSync } from "node:fs";

// Claves y proveedores desde .env si existe (las variables ya definidas en el entorno mandan).
if (existsSync(".env")) process.loadEnvFile(".env");

const puerto = Number(process.env.PORT ?? 8787);
const { server } = crearServidor({ db: abrir() });
// Solo la interfaz local: nunca 0.0.0.0.
server.listen(puerto, "127.0.0.1", () => {
  console.log(`Compras Inteligentes en http://127.0.0.1:${puerto}  (solo accesible desde este equipo)`);
});
