import { createHash } from "node:crypto";
import { basename, extname } from "node:path";
import { contrastar, leerFilasCsv, type FilaCruda } from "../lectura/csv.js";
import { herramientasReales, type Herramientas } from "../lectura/herramientas.js";
import { ejecutar, enTransaccion, evento, todos, uno, type Db } from "../db/db.js";
import { comoAgente, type Agente, type Imagen, type Llm } from "../agente/index.js";
import { conTraza } from "./uso.js";
import type { LineaCotizada } from "../tipos.js";

export type Formato = "csv" | "txt" | "pdf" | "imagen";
const MAX_BYTES = 8 * 1024 * 1024;

const startsWith = (b: Buffer, ...bytes: number[]) => bytes.every((x, i) => b[i] === x);
/** Tipo real según los primeros bytes (no se confía en la extensión). */
export function mimeDe(b: Buffer): string | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (startsWith(b, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (startsWith(b, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** Detecta el formato por extensión y, para PDF e imágenes, comprueba que el contenido corresponda. Lo desconocido se rechaza. */
export function detectarFormato(archivo: string, bytes?: Buffer): Formato {
  const ext = extname(archivo).toLowerCase();
  const formato: Formato | null = ext === ".csv" ? "csv" : ext === ".txt" ? "txt" : ext === ".pdf" ? "pdf" : [".png", ".jpg", ".jpeg", ".webp"].includes(ext) ? "imagen" : null;
  if (!formato) throw new Error(`Formato no soportado: «${ext || archivo}». Se leen .csv, .txt, .pdf, .png, .jpg y .webp.`);
  if (bytes && (formato === "pdf" || formato === "imagen")) {
    const mime = mimeDe(bytes);
    if (!mime || (formato === "pdf") !== (mime === "application/pdf")) throw new Error(`El contenido de «${basename(archivo)}» no corresponde a su extensión ${ext}`);
  }
  return formato;
}

/** BRONCE: guarda el original tal cual llegó, con su huella. Si ya estaba (misma huella), no lo duplica. */
export function registrarDocumento(db: Db, a: { solicitudId: string; proveedorId: string; archivo: string; bytes: Buffer; canal?: string }): { id: number; nuevo: boolean } {
  if (a.bytes.length === 0) throw new Error(`«${basename(a.archivo)}» está vacío`);
  if (a.bytes.length > MAX_BYTES) throw new Error(`«${basename(a.archivo)}» supera el máximo de ${MAX_BYTES / 1024 / 1024} MB`);
  const formato = detectarFormato(a.archivo, a.bytes);
  const sha = createHash("sha256").update(a.bytes).digest("hex");
  const previo = uno<{ id: number }>(db, "SELECT id FROM documento WHERE solicitud_id=? AND sha256=?", a.solicitudId, sha);
  if (previo) return { id: previo.id, nuevo: false };
  return enTransaccion(db, () => {
    const r = ejecutar(db, "INSERT INTO documento(solicitud_id, proveedor_id, archivo, formato, canal, sha256, contenido, cargado_en) VALUES (?,?,?,?,?,?,?,?)",
      a.solicitudId, a.proveedorId, basename(a.archivo), formato, a.canal ?? "archivo", sha, a.bytes, new Date().toISOString());
    const id = Number(r.lastInsertRowid);
    evento(db, { solicitud: a.solicitudId, actor: "codigo", paso: "carga", detalle: `Archivo ${basename(a.archivo)} (${formato}) guardado sin cambios para ${uno<{ razon_social: string }>(db, "SELECT razon_social FROM proveedor WHERE id=?", a.proveedorId)?.razon_social ?? a.proveedorId}`, salida: sha });
    return { id, nuevo: true };
  });
}

const bytesDe = (db: Db, id: number): Buffer => {
  const d = uno<{ contenido: Uint8Array }>(db, "SELECT contenido FROM documento WHERE id=?", id);
  if (!d) throw new Error(`No existe el documento ${id}`);
  return Buffer.from(d.contenido);
};

/** Texto legible del documento: el propio archivo si es CSV/TXT; si no, el texto derivado (pdftotext u OCR). */
export function textoDocumento(db: Db, documentoId: number): string {
  const d = uno<{ formato: Formato }>(db, "SELECT formato FROM documento WHERE id=?", documentoId);
  if (!d) throw new Error(`No existe el documento ${documentoId}`);
  if (d.formato === "csv" || d.formato === "txt") return new TextDecoder("utf-8", { fatal: true }).decode(bytesDe(db, documentoId));
  const t = uno<{ texto: string }>(db, "SELECT texto FROM documento_texto WHERE documento_id=? ORDER BY id DESC LIMIT 1", documentoId);
  if (!t) throw new Error("Todavía no se extrajo el texto de este documento");
  return t.texto;
}

const guardarTexto = (db: Db, documentoId: number, metodo: "pdftotext" | "ocr", texto: string) =>
  ejecutar(db, "INSERT INTO documento_texto(documento_id, metodo, texto, creado_en) VALUES (?,?,?,?)", documentoId, metodo, texto, new Date().toISOString());

const aFila = (l: LineaCotizada): FilaCruda => ({ descripcion: l.descripcion, precio: l.precio_publicado, incluyeIgv: l.precio_incluye_igv, stock: l.stock });

interface Ctx { db: Db; agente: Agente; h: Herramientas; id: number; solicitudId: string; proveedor: "A" | "B" | "C" }

/** Pide al agente una lectura y deja sus llamadas en la traza de esta solicitud y este documento. */
const leerTexto = (c: Ctx, texto: string) => conTraza(c.db, { solicitudId: c.solicitudId, documentoId: c.id }, c.agente.leerTexto(c.proveedor, texto));
const leerImagenes = (c: Ctx, imagenes: Imagen[]) => conTraza(c.db, { solicitudId: c.solicitudId, documentoId: c.id }, c.agente.leerImagenes(c.proveedor, imagenes));
interface Lectura { lineas: LineaCotizada[]; discrepancias: string[]; metodo: string }

/** CSV: agente + lectura directa por código. TXT: solo el agente (la cita se verifica contra el texto). */
async function leerTextoPlano(c: Ctx, formato: "csv" | "txt"): Promise<Lectura> {
  const texto = textoDocumento(c.db, c.id);
  const lineas = await leerTexto(c, texto);
  return formato === "csv"
    ? { lineas, discrepancias: contrastar(lineas, leerFilasCsv(texto)), metodo: "agente + lectura directa" }
    : { lineas, discrepancias: [], metodo: "agente" };
}

/** PDF con capa de texto: se extrae el texto. Si es un escaneo (sin texto), se trata como imagen. */
async function leerPdf(c: Ctx): Promise<Lectura> {
  const bytes = bytesDe(c.db, c.id);
  const texto = await c.h.pdfTexto(bytes);
  if (texto.trim().length >= 40) {
    guardarTexto(c.db, c.id, "pdftotext", texto);
    return { lineas: await leerTexto(c, texto), discrepancias: [], metodo: "PDF con texto (pdftotext) + agente" };
  }
  return leerConDobleExtraccion(c, await c.h.pdfAImagenes(bytes));
}

/** Imagen o PDF escaneado: OCR + agente (cita verificada contra el texto del OCR) frente al modelo de visión. */
async function leerConDobleExtraccion(c: Ctx, imagenes: Imagen[]): Promise<Lectura> {
  // Antes del OCR y de cualquier llamada al modelo: sin visión no se gasta nada.
  if (!(await c.agente.puedeVerImagenes())) throw new Error(`Para leer imágenes hace falta un modelo con visión; «${c.agente.nombre}» no la tiene`);
  const ocr = (await Promise.all(imagenes.map((i) => c.h.ocr(i)))).join("\n\n");
  if (ocr.trim() === "") throw new Error("El OCR no encontró texto en el documento");
  guardarTexto(c.db, c.id, "ocr", ocr);
  const [porOcr, porVision] = await Promise.all([leerTexto(c, ocr), leerImagenes(c, imagenes)]);
  return { lineas: porOcr, discrepancias: contrastar(porOcr, porVision.map(aFila)), metodo: "doble extracción (OCR + agente, y modelo de visión)" };
}

export interface ResultadoLectura { lineas: number; discrepancias: string[]; reutilizada: boolean }

/**
 * SILVER: lleva el documento al contrato común (cada línea con su cita verificada contra el texto).
 * Siempre hay DOS lecturas independientes y, ante cualquier desacuerdo, se detiene salvo que una persona lo acepte (D03, D19):
 *   CSV  → agente + lectura directa por código.
 *   TXT / PDF con texto → una sola lectura (la cita se verifica contra el texto).
 *   Imagen / PDF escaneado → OCR + agente, contra el modelo de visión.
 */
export async function leerDocumento(db: Db, agenteOModelo: Agente | Llm, documentoId: number, opciones: { aceptarDiscrepancias?: boolean; herramientas?: Herramientas } = {}): Promise<ResultadoLectura> {
  const doc = uno<{ solicitud_id: string; proveedor_id: "A" | "B" | "C"; formato: Formato; archivo: string; sha256: string }>(
    db, "SELECT solicitud_id, proveedor_id, formato, archivo, sha256 FROM documento WHERE id=?", documentoId);
  if (!doc) throw new Error(`No existe el documento ${documentoId}`);
  const existentes = uno<{ n: number }>(db, "SELECT COUNT(*) n FROM linea WHERE documento_id=?", documentoId)!.n;
  if (existentes > 0) return { lineas: existentes, discrepancias: [], reutilizada: true };

  const h = opciones.herramientas ?? herramientasReales;
  const agente = comoAgente(agenteOModelo);
  const ctx: Ctx = { db, agente, h, id: documentoId, solicitudId: doc.solicitud_id, proveedor: doc.proveedor_id };
  const { lineas, discrepancias, metodo } =
    doc.formato === "csv" || doc.formato === "txt" ? await leerTextoPlano(ctx, doc.formato)
    : doc.formato === "pdf" ? await leerPdf(ctx)
    : await leerConDobleExtraccion(ctx, [{ mime: mimeDe(bytesDe(db, documentoId))!, bytes: bytesDe(db, documentoId) }]);

  if (discrepancias.length > 0) {
    evento(db, { solicitud: doc.solicitud_id, actor: "codigo", paso: "contraste", detalle: `${doc.archivo}: ${discrepancias.length} discrepancia(s): ${discrepancias.join(" | ")}`, entrada: doc.sha256 });
    if (!opciones.aceptarDiscrepancias) throw new Error(`Discrepancias entre las dos lecturas de ${doc.archivo}:\n- ${discrepancias.join("\n- ")}`);
  } else if (doc.formato === "csv" || doc.formato === "imagen" || (doc.formato === "pdf" && metodo.startsWith("doble"))) {
    evento(db, { solicitud: doc.solicitud_id, actor: "codigo", paso: "contraste", detalle: `${doc.archivo}: las dos lecturas coinciden`, entrada: doc.sha256 });
  }

  enTransaccion(db, () => {
    lineas.forEach((l, idx) => ejecutar(db, "INSERT INTO linea(documento_id, idx, datos) VALUES (?,?,?)", documentoId, idx, JSON.stringify(l)));
    evento(db, { solicitud: doc.solicitud_id, actor: "agente", paso: "lectura", detalle: `${doc.archivo}: ${lineas.length} líneas extraídas con cita verificada · método: ${metodo} (modelo ${agente.nombre})`, entrada: doc.sha256 });
  });
  return { lineas: lineas.length, discrepancias, reutilizada: false };
}

export interface LineaGuardada { id: number; documentoId: number; proveedor: "A" | "B" | "C"; datos: LineaCotizada }
export function lineasDe(db: Db, solicitudId: string): LineaGuardada[] {
  return todos<{ id: number; documento_id: number; proveedor_id: "A" | "B" | "C"; datos: string }>(
    db, "SELECT l.id, l.documento_id, d.proveedor_id, l.datos FROM linea l JOIN documento d ON d.id=l.documento_id WHERE d.solicitud_id=? ORDER BY l.id", solicitudId,
  ).map((r) => ({ id: r.id, documentoId: r.documento_id, proveedor: r.proveedor_id, datos: JSON.parse(r.datos) as LineaCotizada }));
}
