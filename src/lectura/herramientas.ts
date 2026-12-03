import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Imagen } from "../agente/index.js";

const ejecutarArchivo = promisify(execFile);

/** Lo que hace falta para leer PDF e imágenes. Se inyecta para poder probar sin instalar nada. */
export interface Herramientas {
  /** Texto de un PDF que tiene capa de texto (cadena vacía si es un escaneo). */
  pdfTexto(bytes: Buffer): Promise<string>;
  /** Páginas de un PDF como imágenes PNG (máximo `maxPaginas`). */
  pdfAImagenes(bytes: Buffer, maxPaginas?: number): Promise<Imagen[]>;
  /** Reconocimiento óptico de caracteres de una imagen. */
  ocr(imagen: Imagen): Promise<string>;
}

const AYUDA: Record<string, string> = {
  pdftotext: "instala poppler (macOS: brew install poppler · Debian/Ubuntu: apt install poppler-utils)",
  pdftoppm: "instala poppler (macOS: brew install poppler · Debian/Ubuntu: apt install poppler-utils)",
  tesseract: "instala tesseract con español (macOS: brew install tesseract tesseract-lang · Debian/Ubuntu: apt install tesseract-ocr tesseract-ocr-spa)",
};

/** Siempre execFile con una lista de argumentos (nunca una cadena de shell) y con tiempo máximo. */
async function correr(cmd: string, args: string[], timeoutMs = 90_000): Promise<string> {
  try {
    const { stdout } = await ejecutarArchivo(cmd, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, encoding: "utf8" });
    return stdout;
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") throw new Error(`Falta «${cmd}»: ${AYUDA[cmd] ?? "instálalo"}`);
    throw new Error(`${cmd} falló: ${(err.stderr || err.message || "").toString().slice(0, 300)}`);
  }
}

async function conCarpeta<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "compras-lectura-"));
  try { return await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

export const herramientasReales: Herramientas = {
  pdfTexto: (bytes) => conCarpeta(async (dir) => {
    const pdf = join(dir, "doc.pdf");
    writeFileSync(pdf, bytes);
    return correr("pdftotext", ["-layout", pdf, "-"]);
  }),

  pdfAImagenes: (bytes, maxPaginas = 5) => conCarpeta(async (dir) => {
    const pdf = join(dir, "doc.pdf");
    writeFileSync(pdf, bytes);
    await correr("pdftoppm", ["-r", "150", "-png", "-l", String(maxPaginas), pdf, join(dir, "pagina")]);
    const archivos = readdirSync(dir).filter((f) => /^pagina-\d+\.png$/.test(f)).sort();
    if (archivos.length === 0) throw new Error("El PDF no produjo ninguna página legible");
    return archivos.map((f) => ({ mime: "image/png", bytes: readFileSync(join(dir, f)) }));
  }),

  ocr: (imagen) => conCarpeta(async (dir) => {
    const ext = imagen.mime === "image/jpeg" ? "jpg" : imagen.mime === "image/webp" ? "webp" : "png";
    const ruta = join(dir, `imagen.${ext}`);
    writeFileSync(ruta, imagen.bytes);
    return correr("tesseract", [ruta, "stdout", "-l", process.env.OCR_LANG ?? "spa+eng", "--psm", "6"]);
  }),
};
