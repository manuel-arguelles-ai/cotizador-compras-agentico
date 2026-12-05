import { z } from "zod";

/** Producto pedido en la solicitud de compra. */
export interface ItemSolicitado {
  codigo: string;
  producto: string;
  especificacion: string;
  cantidad: number;
  unidad: string; // unidad base en la que se mide la cantidad (paquete, unidad, kg)
}

/**
 * Línea de una cotización, ya llevada al formato común.
 * Lo produce el AGENTE (extracción); el código la valida y calcula con ella.
 * Regla: el agente extrae HECHOS (con cita textual), nunca hace aritmética.
 */
/** Un proveedor se identifica con una letra mayúscula (A–Z): la usan los archivos `_X.`, los prompts y el código de orden `OC-X`. */
export const PROVEEDOR_IDS: readonly string[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
export type ProveedorId = string;

export const LineaCotizadaSchema = z.object({
  proveedor: z.string().regex(/^[A-Z]$/),
  descripcion: z.string().min(1).max(300),
  /** Cómo se vende: "unidad", "caja de 10 paquetes", "docena", "saco 25 kg", "kilo"... */
  unidad_venta: z.string().min(1).max(120),
  /** Cuántas unidades base (de la solicitud) trae UNA unidad de venta. Ej: caja de 10 paquetes → 10. */
  unidades_base_por_unidad_venta: z.number().positive(),
  /** Precio tal como aparece en el documento, por unidad de venta. */
  precio_publicado: z.number().positive(),
  precio_incluye_igv: z.boolean(),
  /** Stock en unidades de venta; null si el documento no lo declara. */
  stock: z.number().int().nonnegative().nullable(),
  /** Vigencia de la oferta tal como la declara el documento («15 días»); null si no la dice. */
  vigencia: z.string().nullable().optional(),
  /** Fragmento TEXTUAL copiado de la cotización que respalda esta línea. */
  cita: z.string().min(1).max(600),
});
export type LineaCotizada = z.infer<typeof LineaCotizadaSchema>;

export const ExtraccionSchema = z.object({ lineas: z.array(LineaCotizadaSchema) });

/** Decisión de equivalencia del agente para una línea cotizada. */
export const EquivalenciaSchema = z.object({
  indice_linea: z.number().int().nonnegative(),
  /** Código de la solicitud (SOL-001…) o null si no corresponde a ningún producto pedido. */
  codigo_solicitud: z.string().nullable(),
  veredicto: z.enum(["equivalente", "no_equivalente", "dudoso"]),
  motivo: z.string().min(1).max(300),
  /** Cuántas unidades PEDIDAS (la unidad de la solicitud) trae UNA unidad de venta de esta línea. Obligatorio si es equivalente o dudosa. */
  unidades_pedidas_por_unidad_venta: z.number().positive().nullable().optional(),
});
export type Equivalencia = z.infer<typeof EquivalenciaSchema>;
export const MatchSchema = z.object({ equivalencias: z.array(EquivalenciaSchema) });

export interface Proveedor {
  id: ProveedorId;
  razon_social: string;
  contacto: string;
  correo: string;
  plazo_entrega: string;
  forma_pago: string;
}

/** Oferta lista para comparar: todo en céntimos enteros y por unidad base. */
export interface Oferta {
  proveedor: Proveedor["id"];
  codigoSolicitud: string;
  descripcion: string;
  unidadVenta: string;
  baseXVenta: number;
  /** Precio SIN IGV por unidad de venta, en céntimos, redondeado: solo para mostrar. */
  precioNetoCents: number;
  /**
   * Precio SIN IGV exacto, como entero: céntimos × 118. Con él compara el optimizador y se calcula el subtotal,
   * que es lo único que se redondea (D07). Si falta, se toma `precioNetoCents × 118`.
   */
  precioNeto118?: number;
  /** Máx. de unidades de venta disponibles (null = no declarado). */
  stock: number | null;
}

export interface LineaCompra {
  proveedor: Proveedor["id"];
  codigoSolicitud: string;
  descripcion: string;
  unidadVenta: string;
  cantidadVenta: number;       // cuántas unidades de venta se compran
  cantidadBase: number;        // cuántas unidades base cubre
  precioNetoCents: number;     // por unidad de venta
  subtotalCents: number;
}
