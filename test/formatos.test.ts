import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { abrir, todos, uno } from "../src/db/db.js";
import { herramientasReales, type Herramientas } from "../src/lectura/herramientas.js";
import type { Llm } from "../src/agente/llm.js";
import { sembrar } from "../src/servicios/base.js";
import { detectarFormato, leerDocumento, registrarDocumento, textoDocumento } from "../src/servicios/documentos.js";
import { lineas } from "./fixtures.js";
import { llmGuionado } from "./ayudas.js";

const S = "SC-001";
const TEXTO_C = readFileSync("data/sc02/cotizacion_proveedor_C.txt", "utf8");
const PDF = Buffer.from("%PDF-1.4\n%fake");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake")]);
const imagenFalsa = { mime: "image/png", bytes: PNG };

/** Herramientas falsas: no instalan ni ejecutan nada. */
const herramientas = (o: Partial<Herramientas> = {}): Herramientas & { llamadas: string[] } => {
  const llamadas: string[] = [];
  return { llamadas,
    pdfTexto: async () => { llamadas.push("pdfTexto"); return TEXTO_C; },
    pdfAImagenes: async () => { llamadas.push("pdfAImagenes"); return [imagenFalsa]; },
    ocr: async () => { llamadas.push("ocr"); return TEXTO_C; },
    ...o };
};
const nuevo = () => { const db = abrir(":memory:"); sembrar(db, "data/sc02", S); return db; };
const registrar = (db: ReturnType<typeof abrir>, archivo: string, bytes: Buffer) => registrarDocumento(db, { solicitudId: S, proveedorId: "C", archivo, bytes }).id;

describe("detección del formato", () => {
  it("acepta CSV, TXT, PDF e imágenes por extensión y contenido", () => {
    expect(detectarFormato("a.csv")).toBe("csv");
    expect(detectarFormato("a.TXT")).toBe("txt");
    expect(detectarFormato("a.pdf", PDF)).toBe("pdf");
    expect(detectarFormato("a.png", PNG)).toBe("imagen");
    expect(detectarFormato("a.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("imagen");
  });
  it("rechaza un archivo cuyo contenido no corresponde a su extensión", () => {
    expect(() => detectarFormato("falso.pdf", Buffer.from("no soy un pdf"))).toThrow(/no corresponde/);
    expect(() => detectarFormato("falso.png", PDF)).toThrow(/no corresponde/);
    expect(() => detectarFormato("pdf-disfrazado.png", PDF)).toThrow(/no corresponde/);
  });
  it("rechaza lo vacío, lo enorme y lo desconocido", () => {
    const db = nuevo();
    expect(() => registrar(db, "x.csv", Buffer.alloc(0))).toThrow(/vacío/);
    expect(() => registrar(db, "x.csv", Buffer.alloc(9 * 1024 * 1024, 65))).toThrow(/máximo/);
    expect(() => registrar(db, "x.exe", Buffer.from("MZ"))).toThrow(/Formato no soportado/);
  });
});

describe("PDF con texto", () => {
  it("extrae el texto, guarda el derivado y lee con una sola pasada", async () => {
    const db = nuevo(); const h = herramientas(); const llm = llmGuionado();
    const id = registrar(db, "cotizacion_C.pdf", PDF);
    const r = await leerDocumento(db, llm, id, { herramientas: h });
    expect(r.lineas).toBe(4);
    expect(h.llamadas).toEqual(["pdfTexto"]); // sin OCR ni visión
    expect(llm.lecturasVision).toBe(0);
    expect(uno<{ metodo: string }>(db, "SELECT metodo FROM documento_texto")!.metodo).toBe("pdftotext");
    expect(textoDocumento(db, id)).toContain("Desinfectante concentrado");
  });
});

describe("imagen y PDF escaneado: doble extracción (D19)", () => {
  it("lee con OCR + agente y con visión, y las dos coinciden", async () => {
    const db = nuevo(); const h = herramientas(); const llm = llmGuionado();
    const id = registrar(db, "cotizacion_C.png", PNG);
    const r = await leerDocumento(db, llm, id, { herramientas: h });
    expect(r).toMatchObject({ lineas: 4, discrepancias: [] });
    expect(h.llamadas).toEqual(["ocr"]);
    expect(llm.lecturasVision).toBe(1);
    expect(uno<{ metodo: string }>(db, "SELECT metodo FROM documento_texto")!.metodo).toBe("ocr");
    expect(todos<{ detalle: string }>(db, "SELECT detalle FROM evento WHERE paso='contraste'")[0]!.detalle).toMatch(/coinciden/);
  });

  it("un PDF sin texto se trata como imagen: páginas a PNG, OCR y visión", async () => {
    const db = nuevo(); const h = herramientas({ pdfTexto: async () => "" }); const llm = llmGuionado();
    const id = registrar(db, "escaneada.pdf", PDF);
    const r = await leerDocumento(db, llm, id, { herramientas: h });
    expect(r.lineas).toBe(4);
    expect(h.llamadas).toEqual(["pdfAImagenes", "ocr"]);
    expect(llm.lecturasVision).toBe(1);
  });

  it("si el OCR y la visión discrepan en un precio, se detiene y no guarda nada", async () => {
    const db = nuevo();
    const llm = llmGuionado();
    // La visión «lee» un stock distinto en el último renglón: una discrepancia real.
    llm.completarConImagenes = async () => JSON.stringify({ lineas: lineas.filter((l) => l.proveedor === "C").map((l, i) => (i === 3 ? { ...l, stock: 99 } : l)) });
    const id = registrar(db, "cotizacion_C.png", PNG);
    await expect(leerDocumento(db, llm, id, { herramientas: herramientas() })).rejects.toThrow(/Discrepancias/);
    expect(uno<{ n: number }>(db, "SELECT COUNT(*) n FROM linea")!.n).toBe(0);
    expect((await leerDocumento(db, llm, id, { herramientas: herramientas(), aceptarDiscrepancias: true })).discrepancias.length).toBeGreaterThan(0);
  });

  it("si el OCR no encuentra texto, falla con un mensaje claro", async () => {
    const db = nuevo();
    const id = registrar(db, "vacia.png", PNG);
    await expect(leerDocumento(db, llmGuionado(), id, { herramientas: herramientas({ ocr: async () => "  " }) })).rejects.toThrow(/OCR no encontró texto/);
  });

  it("sin un modelo con visión no intenta adivinar", async () => {
    const db = nuevo();
    const sinVision: Llm = { nombre: "solo-texto", completar: llmGuionado().completar };
    const id = registrar(db, "cotizacion_C.png", PNG);
    await expect(leerDocumento(db, sinVision, id, { herramientas: herramientas() })).rejects.toThrow(/visión/);
  });
});

describe("herramientas del sistema que faltan", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("si falta tesseract o poppler, el error dice qué instalar (no un «spawn ENOENT»)", async () => {
    vi.stubEnv("PATH", "/no-existe");
    await expect(herramientasReales.ocr({ mime: "image/png", bytes: Buffer.from("x") })).rejects.toThrow(/Falta «tesseract».*brew install tesseract tesseract-lang.*apt install tesseract-ocr tesseract-ocr-spa/);
    await expect(herramientasReales.pdfTexto(Buffer.from("%PDF-1.4"))).rejects.toThrow(/Falta «pdftotext».*poppler/);
    await expect(herramientasReales.pdfAImagenes(Buffer.from("%PDF-1.4"))).rejects.toThrow(/Falta «pdftoppm».*poppler/);
  });
});
