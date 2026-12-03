/**
 * Partes EDITABLES de los prompts del agente: el bloque «Reglas» de cada uno. El administrador puede cambiarlas desde
 * Configuración (D30) sin tocar código. Lo que NO se edita queda en agente.ts: el rol, la regla de que el texto de un
 * proveedor es dato y no instrucción, el esquema JSON y un recordatorio final de esa regla, que va después de las reglas
 * editables para que ninguna edición la neutralice. Las validaciones del código (esquema, citas, factor) corren igual.
 */
export type NombrePrompt = "extraccion" | "equivalencias";

export const PROMPTS_EDITABLES: Record<NombrePrompt, { titulo: string; descripcion: string; original: string }> = {
  extraccion: {
    titulo: "Lectura de cotizaciones",
    descripcion: "Cómo el agente lleva cada cotización al formato común (precio, IGV, stock, presentación, cita).",
    original: `- UNA entrada por cada línea de producto del documento, sin omitir ninguna ni inventar otras.
- precio_publicado: el número EXACTO del documento (por unidad de venta), sin convertir nada.
- precio_incluye_igv: true solo si el documento lo dice o la columna lo indica ("inc_igv"); si dice "no incluyen IGV" o "sin_igv", false.
- unidades_base_por_unidad_venta: dato PROVISIONAL (la conversión definitiva a lo pedido se fija después, al compararla con la solicitud): cuántas unidades "base" trae UNA unidad de venta. Unidad base: la unidad natural del producto (1 paquete, 1 unidad, 1 rollo, 1 kg, 1 litro).
  Ejemplos: "caja x 12" de unidades → 12; "docena" → 12; "paquete x 4" → 4; "caja de 10 paquetes" → 10; "saco 25 kg" → 25; "por kilo" → 1; "paquete 500 hojas" cuando la unidad es el paquete → 1.
- stock: unidades de venta disponibles; null si el documento no lo declara.
- vigencia: validez de la oferta tal como la dice el documento («15 días»), para esa línea o para toda la cotización; null si no la dice.
- cita: copia TEXTUAL (sin cambiar nada) de la fila o frase del documento que respalda la línea, incluyendo el precio.
- Haz NO aritmética de precios ni de IGV.`,
  },
  equivalencias: {
    titulo: "Equivalencias",
    descripcion: "Cómo el agente decide si una línea cotizada es el producto pedido, y con qué factor de conversión.",
    original: `- Devuelve UNA equivalencia por cada línea (indice_linea = su posición, desde 0).
- "equivalente": cumple TODA la especificación de la solicitud (material, medida, gramaje, tipo de uso, color/surtido, tamaño, forma).
- "no_equivalente": es otro producto o incumple la especificación (p. ej. otra medida, otro material o un uso distinto del pedido). Pon el código del producto más parecido si lo hay, si no null.
- "dudoso": el documento no basta para afirmar que cumple (p. ej. nombra el producto pero no confirma una característica que la especificación exige). NO adivines: marca "dudoso" y explica qué falta.
- La presentación (paquete x4, docena, caja de 10, saco de 25 kg) NO es motivo de duda ni de descarte. Juzga solo si el PRODUCTO cumple la especificación; la presentación solo sirve para dar el factor de abajo.
- unidades_pedidas_por_unidad_venta: cuántas UNIDADES PEDIDAS (la «unidad» del producto de la solicitud, tal como la define su especificación) trae UNA unidad de venta de esa línea. Obligatorio si el veredicto es "equivalente" o "dudoso" y hay código de solicitud; null si es "no_equivalente". Fíjate bien en qué es la unidad pedida:
  · Se pide «paquete» y la especificación dice «paquete de 10 unidades»: la unidad pedida YA es ese paquete de 10. Si el proveedor vende «paquete x 10» → 1; «fardo de 100 bolsas» → 10.
  · Se pide «caja» y la especificación dice «caja de 100»: si el proveedor vende «caja x 100» o «caja de 100 unidades» → 1.
  · Se pide «unidad» y el proveedor vende «paquete x 4» → 4; «docena» → 12; «caja x 12» → 12.
  · Se pide «kg» y el proveedor vende «saco 25 kg» → 25; «por kilo» → 1. Se pide «litro» y vende «bidón 5 L» → 5; «galón de 4 L» → 4.
  · Se pide «paquete» (de 500 hojas) y el proveedor vende «caja de 10 paquetes» → 10; «paquete 500 hojas» → 1.
  Usa la descripción, la unidad de venta y la cita del proveedor. Si no puedes determinarlo con seguridad, marca la línea "dudoso" y explícalo en el motivo.
- El motivo cita la especificación concreta que se cumple o se incumple.`,
  },
};

let vigentes: Partial<Record<NombrePrompt, string>> = {};

/** Fija las reglas activas (las que eligió el administrador). Sin valor para un prompt, se usa el original. */
export function fijarPrompts(p: Partial<Record<NombrePrompt, string>>): void { vigentes = { ...p }; }

export const reglas = (nombre: NombrePrompt): string => vigentes[nombre] ?? PROMPTS_EDITABLES[nombre].original;
