import { z } from "zod";
import { EquivalenciaSchema, LineaCotizadaSchema } from "../tipos.js";

/** Contrato HTTP entre la webapp y el agente remoto. Los dos lados lo validan: ninguno confía en lo que llega por la red. */

const MIMES = ["image/png", "image/jpeg", "image/webp"] as const;
const Proveedor = LineaCotizadaSchema.shape.proveedor;
const ItemSolicitado = z.object({
  codigo: z.string().min(1).max(40), producto: z.string().min(1).max(200), especificacion: z.string().max(400),
  cantidad: z.number().int().positive(), unidad: z.string().min(1).max(40),
});

export const PedidoLeerTexto = z.object({ proveedor: Proveedor, texto: z.string().min(1).max(2_000_000) });
export const PedidoLeerImagenes = z.object({ proveedor: Proveedor, imagenes: z.array(z.object({ mime: z.enum(MIMES), base64: z.string().min(1) })).min(1).max(10) });
export const PedidoEquivalencias = z.object({ solicitud: z.array(ItemSolicitado).min(1).max(100), lineas: z.array(LineaCotizadaSchema).min(1).max(500) });

export const LlamadaSchema = z.object({
  etapa: z.enum(["lectura", "lectura-vision", "equivalencias"]), modelo: z.string().max(200), reintento: z.boolean(), ok: z.boolean(),
  entrada: z.number().nullable(), salida: z.number().nullable(), cacheLectura: z.number().nullable(), cacheEscritura: z.number().nullable(),
  costoUsd: z.number().nullable(), ms: z.number(), promptHuella: z.string().max(64),
  // Texto exacto de sistema (D33). El tope cubre de sobra el prompt más largo que se puede armar desde el panel.
  promptTexto: z.string().max(60_000).optional(),
});
const Llamadas = z.array(LlamadaSchema).max(100);

export const RespuestaLineas = z.object({ resultado: z.array(LineaCotizadaSchema), llamadas: Llamadas });
export const RespuestaEquivalencias = z.object({ resultado: z.array(EquivalenciaSchema), llamadas: Llamadas });
export const RespuestaSalud = z.object({ ok: z.literal(true), nombre: z.string().max(400), veImagenes: z.boolean() });
export const RespuestaError = z.object({ error: z.string(), llamadas: Llamadas.default([]) });
