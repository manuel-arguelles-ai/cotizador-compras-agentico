import type { Equivalencia, ItemSolicitado, LineaCotizada } from "../tipos.js";

/**
 * Lo único que la webapp sabe del agente. El agente no guarda nada ni toca la base: recibe texto o imágenes y devuelve
 * JSON ya validado, junto con el registro de cada llamada al modelo. Quien lo usa decide qué guardar.
 * Hay dos formas de conectarse (ver `index.ts`): en el mismo proceso o por HTTP, contra `npm run agente` en otra máquina.
 */

export interface Imagen { mime: string; bytes: Buffer }

export type Etapa = "lectura" | "lectura-vision" | "equivalencias";

/** Una llamada al modelo, con lo que el proveedor informó. null = el proveedor no lo informa. */
export interface Llamada {
  etapa: Etapa;
  modelo: string;
  reintento: boolean;
  ok: boolean;
  entrada: number | null;
  salida: number | null;
  cacheLectura: number | null;
  cacheEscritura: number | null;
  costoUsd: number | null;
  ms: number;
  /** SHA-256 recortado del texto exacto de sistema enviado (`huellaPrompt`). */
  promptHuella: string;
  /** El texto exacto de sistema enviado, para guardarlo una vez por huella en `prompt_enviado` (D33). */
  promptTexto?: string;
}

export interface ConLlamadas<T> { resultado: T; llamadas: Llamada[] }

/** Error del agente: trae las llamadas que alcanzó a hacer, para que igual queden en la traza. */
export class ErrorDelAgente extends Error {
  constructor(mensaje: string, readonly llamadas: Llamada[]) { super(mensaje); this.name = "ErrorDelAgente"; }
}

export interface Agente {
  /** Modelo o modelos que usa, para mostrar («deepseek:… → groq:…», o «remoto: http://…»). */
  readonly nombre: string;
  /**
   * Si puede leer imágenes. La webapp lo pregunta ANTES de llamar a cualquier modelo: sin visión, leer una imagen falla
   * con un mensaje claro y sin gastar llamadas. El agente remoto lo consulta en su `/salud` (una vez por cliente).
   */
  puedeVerImagenes(): Promise<boolean>;
  /** Lleva el texto de una cotización al contrato común; cada línea con su cita verificada contra ese texto. */
  leerTexto(proveedor: LineaCotizada["proveedor"], texto: string): Promise<ConLlamadas<LineaCotizada[]>>;
  /** Lee la cotización directo de las imágenes (segunda lectura; se contrasta con la de OCR). */
  leerImagenes(proveedor: LineaCotizada["proveedor"], imagenes: Imagen[]): Promise<ConLlamadas<LineaCotizada[]>>;
  /** Propone a qué producto pedido corresponde cada línea, con veredicto, motivo y factor de conversión. */
  proponerEquivalencias(solicitud: ItemSolicitado[], lineas: LineaCotizada[]): Promise<ConLlamadas<Equivalencia[]>>;
}
