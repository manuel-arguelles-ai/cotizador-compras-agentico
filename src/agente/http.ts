import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { ZodType } from "zod";
import { PedidoEquivalencias, PedidoLeerImagenes, PedidoLeerTexto } from "./contrato.js";
import { ErrorDelAgente, type Agente } from "./puerto.js";

const MAX_CUERPO = 30 * 1024 * 1024;

/**
 * El agente como servicio aparte (`npm run agente`). No tiene base ni estado: recibe texto o imágenes, llama al modelo
 * y devuelve JSON validado con el registro de sus llamadas. Exige `Authorization: Bearer <AGENTE_TOKEN>` en todo,
 * solo acepta JSON por POST y valida cada pedido con zod. Los errores nunca devuelven claves ni rutas.
 */
export function crearServidorAgente(agente: Agente, token: string): Server {
  if (token.length < 24) throw new Error("AGENTE_TOKEN debe tener al menos 24 caracteres");
  const esperado = Buffer.from(token);
  const autorizado = (req: IncomingMessage) => {
    const h = req.headers.authorization ?? "";
    const dado = Buffer.from(h.startsWith("Bearer ") ? h.slice(7) : "");
    return dado.length === esperado.length && timingSafeEqual(dado, esperado);
  };
  const json = (res: ServerResponse, estado: number, cuerpo: unknown) => {
    res.writeHead(estado, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(JSON.stringify(cuerpo));
  };
  const leer = async <T>(req: IncomingMessage, esquema: ZodType<T>): Promise<T | null> => {
    const trozos: Buffer[] = [];
    let n = 0;
    for await (const t of req) { n += (t as Buffer).length; if (n > MAX_CUERPO) return null; trozos.push(t as Buffer); }
    try { const r = esquema.safeParse(JSON.parse(Buffer.concat(trozos).toString("utf8"))); return r.success ? r.data : null; } catch { return null; }
  };

  return createServer(async (req, res) => {
    try {
      if (!autorizado(req)) return json(res, 401, { error: "No autorizado" });
      const ruta = (req.url ?? "").split("?")[0];
      if (req.method === "GET" && ruta === "/salud") return json(res, 200, { ok: true, nombre: agente.nombre, veImagenes: await agente.puedeVerImagenes() });
      if (req.method !== "POST") return json(res, 405, { error: "Método no permitido" });
      if (!(req.headers["content-type"] ?? "").startsWith("application/json")) return json(res, 415, { error: "Solo se acepta JSON" });

      let trabajo: (() => Promise<{ resultado: unknown; llamadas: unknown[] }>) | null = null;
      if (ruta === "/leer-texto") {
        const p = await leer(req, PedidoLeerTexto);
        if (p) trabajo = () => agente.leerTexto(p.proveedor, p.texto);
      } else if (ruta === "/leer-imagenes") {
        const p = await leer(req, PedidoLeerImagenes);
        if (p) trabajo = () => agente.leerImagenes(p.proveedor, p.imagenes.map((i) => ({ mime: i.mime, bytes: Buffer.from(i.base64, "base64") })));
      } else if (ruta === "/equivalencias") {
        const p = await leer(req, PedidoEquivalencias);
        if (p) trabajo = () => agente.proponerEquivalencias(p.solicitud, p.lineas);
      } else return json(res, 404, { error: "Ruta no encontrada" });
      if (!trabajo) return json(res, 400, { error: "Pedido inválido" });

      try {
        return json(res, 200, await trabajo());
      } catch (e) {
        // El agente no pudo producir una salida válida: se informa con las llamadas que alcanzó a hacer.
        const llamadas = e instanceof ErrorDelAgente ? e.llamadas : [];
        return json(res, 422, { error: e instanceof Error ? e.message.slice(0, 1000) : "Error del agente", llamadas });
      }
    } catch {
      if (!res.headersSent) json(res, 500, { error: "Error interno del agente" });
    }
  });
}
