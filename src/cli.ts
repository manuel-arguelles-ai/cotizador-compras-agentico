import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { abrir, todos } from "./db/db.js";
import { crearAgente } from "./agente/index.js";
import { construirInforme } from "./informe.js";
import { soles } from "./normalizar.js";
import { casosDeEjemplo, sembrar, SOLICITUD_DEMO } from "./servicios/base.js";
import { leerDocumento, registrarDocumento } from "./servicios/documentos.js";
import { decidirEquivalencia, proponerEquivalencias } from "./servicios/equivalencias.js";
import { aprobarOrden } from "./servicios/aprobacion.js";
import { estadoSolicitud } from "./servicios/gold.js";

// Claves y proveedores desde .env si existe (las variables ya definidas en el entorno mandan).
if (existsSync(".env")) process.loadEnvFile(".env");

const [, , cmd, ...args] = process.argv;
const opcion = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const bandera = (n: string) => args.includes(n);
// Por defecto, el primer caso de data/scNN (sc01 si pusiste ahí tu caso; si no, sc02).
const casos = casosDeEjemplo();
const solicitud = opcion("--solicitud") ?? casos[0]?.id ?? SOLICITUD_DEMO;

async function main() {
  const db = abrir();
  if (cmd === "analizar") {
    const caso = casos.find((c) => c.id === solicitud);
    const dir = opcion("--datos") ?? caso?.dir ?? "data/sc02";
    sembrar(db, dir, solicitud, caso?.titulo);
    const agente = crearAgente();
    console.log(`Agente: ${agente.nombre}\nCargando y leyendo las cotizaciones…`);
    const archivos = readdirSync(dir).filter((f) => /^cotizacion_proveedor_[ABCD]\./.test(f)).sort();
    if (archivos.length === 0) throw new Error(`No hay archivos cotizacion_proveedor_[A|B|C|D].* en ${dir}`);
    const ids = archivos.map((f) => registrarDocumento(db, { solicitudId: solicitud, proveedorId: f.match(/_([ABCD])\./)![1]!, archivo: f, bytes: readFileSync(join(dir, f)) }).id);
    for (const r of await Promise.all(ids.map((id) => leerDocumento(db, agente, id, { aceptarDiscrepancias: bandera("--aceptar-discrepancias") })))) void r;
    const { deMatriz, deAgente } = await proponerEquivalencias(db, agente, solicitud);
    console.log(`Equivalencias: ${deAgente} propuestas por el agente, ${deMatriz} reutilizadas de la matriz.`);
    const informe = construirInforme(db, solicitud);
    mkdirSync("salida", { recursive: true });
    writeFileSync("salida/informe.md", informe);
    console.log("\n" + informe + `\n\nBase: ${process.env.DB_PATH ?? "salida/compras.db"} · informe: salida/informe.md`);
  } else if (cmd === "estado") {
    const e = estadoSolicitud(db, solicitud);
    console.log(e.provisional ? "PROVISIONAL" : "DEFINITIVO");
    for (const d of e.dudas) console.log(`  duda #${d.lineaId} · ${d.proveedor} · ${d.descripcion} → ${d.impacto}`);
    for (const o of e.ordenes) console.log(`${o.codigo}  ${o.proveedor.razon_social.padEnd(32)} ${soles(o.totalCents).padStart(12)}  ${o.aprobada ? `APROBADA (${o.aprobada.por})` : "pendiente"}`);
    console.log(`Total: ${soles(e.totalCents)}`);
  } else if (cmd === "decidir") {
    const [lineaId, v] = args;
    if (!lineaId || !["si", "no"].includes(v ?? "")) throw new Error('Uso: decidir <idLinea> si|no --por ana [--motivo "…"]');
    decidirEquivalencia(db, { solicitudId: solicitud, lineaId: Number(lineaId), veredicto: v === "si" ? "equivalente" : "no_equivalente", usuarioId: opcion("--por") ?? "", motivo: opcion("--motivo") });
    console.log("Decisión registrada y compra recalculada.");
  } else if (cmd === "aprobar") {
    const codigo = args[0];
    if (!codigo) throw new Error("Uso: aprobar OC-B --por carlos --conformidad");
    const { archivoCorreo } = aprobarOrden(db, { solicitudId: solicitud, ordenCodigo: codigo, usuarioId: opcion("--por") ?? "", conformidad: bandera("--conformidad") });
    console.log(`${codigo} APROBADA. Correo simulado en ${archivoCorreo}`);
  } else if (cmd === "historial") {
    for (const e of todos<{ ts: string; actor: string; paso: string; detalle: string }>(db, "SELECT ts, actor, paso, detalle FROM evento WHERE solicitud_id=? ORDER BY id", solicitud)) console.log(`${e.ts.slice(11, 19)} [${e.actor}] ${e.paso}: ${e.detalle}`);
  } else {
    console.log('Comandos: analizar [--datos carpeta] | estado | decidir <idLinea> si|no --por ana | aprobar OC-X --por carlos --conformidad | historial   (la evaluación del agente: npm run evaluar)');
  }
}
main().catch((e) => { console.error("Error:", e instanceof Error ? e.message : e); process.exit(1); });
