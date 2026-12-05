import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { todos, uno, type Db } from "../db/db.js";
import { construirInforme, ordenMarkdown } from "../informe.js";
import type { Herramientas } from "../lectura/herramientas.js";
import { comoAgente, crearAgente, ErrorDelAgente, probarInstrucciones, probarProveedor, PROMPTS_EDITABLES, validarComponentes, type Agente, type Llm, type NombrePrompt } from "../agente/index.js";
import { aprobarOrden } from "../servicios/aprobacion.js";
import { estadoSolicitud } from "../servicios/gold.js";
import { crearSolicitud, sembrarEjemplos, SOLICITUD_DEMO } from "../servicios/base.js";
import { listarCatalogo } from "../servicios/catalogo.js";
import { consumoDe } from "../servicios/uso.js";
import { esAdmin, guardarComprador, obtenerComprador } from "../servicios/comprador.js";
import { actualizarProveedor, crearProveedor, listarProveedores } from "../servicios/proveedores.js";
import { calcularDashboard } from "../servicios/metricas.js";
import { activarPrompt, aplicarConfiguracion, guardarParametro, guardarPrompt, listarConfiguracion, vistaPreviaPrompt } from "../servicios/configuracion.js";
import { guardarLlave, listarLlaves } from "../servicios/llaves.js";
import { leerDocumento, mimeDe, registrarDocumento } from "../servicios/documentos.js";
import { decidirEquivalencia, proponerEquivalencias } from "../servicios/equivalencias.js";
import { parsearSolicitudCsv } from "../datos.js";
import { devolverSolicitud, enviarARevision } from "../servicios/revision.js";
import { estadoCompleto, listarSolicitudes, origenDeLinea } from "./consultas.js";

export interface OpcionesServidor {
  db: Db;
  /** Cómo obtener el agente en cada análisis (por defecto, según AGENTE_URL: en este proceso o remoto). Acepta un modelo directo (pruebas). */
  agenteFactory?: () => Agente | Llm;
  herramientas?: Herramientas;
  token?: string;
  dirDatos?: string;
  dirPublico?: string;
  salidaDir?: string;
  /** Solicitud de ejemplo que se crea al arrancar (con los datos de `dirDatos`). */
  solicitudDemo?: string;
}

const MAX_CUERPO = 12 * 1024 * 1024;
class ErrorHttp extends Error { constructor(public estado: number, mensaje: string) { super(mensaje); } }

/**
 * Qué se le muestra al usuario ante un error. Los errores de negocio (validaciones, reglas de aprobación) tienen un mensaje
 * pensado para la persona y se devuelven tal cual. Los internos (sistema de archivos, SQLite, red), que traen un `code`,
 * podrían mostrar rutas o detalles del equipo: se devuelven como «Error interno» y el detalle queda solo en la consola.
 */
export function respuestaDeError(e: unknown): { estado: number; mensaje: string } {
  if (e instanceof ErrorHttp) return { estado: e.estado, mensaje: e.message };
  // Los del agente también son propios (p. ej. «Ningún modelo respondió…») y ya llegan con las claves enmascaradas.
  if (e instanceof ErrorDelAgente) return { estado: 502, mensaje: e.message };
  if (e instanceof Error && e.constructor === Error && !("code" in e)) return { estado: 400, mensaje: e.message };
  return { estado: 500, mensaje: "Error interno del servidor" };
}

/** Solo estos archivos se sirven: no hay rutas de disco que el cliente pueda elegir. */
const ESTATICOS: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/estilos.css": ["estilos.css", "text/css; charset=utf-8"],
};

const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * Servidor local. Defensas (decisión D24):
 *  - escucha solo en 127.0.0.1 (lo fija quien lo arranca) y valida el encabezado Host (contra DNS rebinding);
 *  - las peticiones /api exigen un token por sesión y, las de escritura, Origin propio y Content-Type JSON (contra CSRF);
 *  - el JS es un archivo propio con CSP sin scripts en línea, y todo texto del agente se muestra con textContent;
 *  - las reglas de aprobación se vuelven a comprobar aquí: el botón deshabilitado no es un control.
 */
export function crearServidor(op: OpcionesServidor): { server: Server; token: string } {
  const token = op.token ?? randomBytes(24).toString("hex");
  const dirDatos = op.dirDatos ?? "data";
  // Cada carpeta data/scNN es una solicitud de ejemplo (SC-0NN) con sus archivos; sc01 es el caso propio, que no se sube.
  const ejemplos = sembrarEjemplos(op.db, dirDatos);
  const demo = op.solicitudDemo ?? [...ejemplos.keys()][0] ?? SOLICITUD_DEMO;
  // Lo que el administrador configuró en el panel (parámetros y prompts) queda vigente desde el arranque (D30).
  aplicarConfiguracion(op.db);
  const dirPublico = op.dirPublico ?? "public";
  const agenteFactory = op.agenteFactory ?? crearAgente;

  const server = createServer((req, res) => {
    manejar(req, res).catch((e: unknown) => {
      const { estado, mensaje } = respuestaDeError(e);
      if (estado === 500) console.error(`[servidor] error interno: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) json(res, estado, { error: mensaje });
      else res.end();
    });
  });

  const configuracionVisible = () => ({ ...listarConfiguracion(op.db), llaves: listarLlaves(op.db), agenteRemoto: Boolean(process.env.AGENTE_URL?.trim()) });

  const json = (res: ServerResponse, estado: number, cuerpo: unknown) => {
    res.writeHead(estado, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(JSON.stringify(cuerpo));
  };

  const hostPermitido = (req: IncomingMessage) => {
    const a = server.address();
    if (!a || typeof a === "string") return false;
    return [`127.0.0.1:${a.port}`, `localhost:${a.port}`].includes(req.headers.host ?? "");
  };

  const tokenValido = (req: IncomingMessage) => {
    const t = req.headers["x-token"];
    if (typeof t !== "string") return false;
    const a = Buffer.from(t), b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  async function cuerpoJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    const tipo = (req.headers["content-type"] ?? "").split(";")[0]!.trim();
    if (tipo !== "application/json") throw new ErrorHttp(415, "Se exige Content-Type: application/json");
    const trozos: Buffer[] = []; let n = 0;
    for await (const t of req) { n += (t as Buffer).length; if (n > MAX_CUERPO) throw new ErrorHttp(413, "Cuerpo demasiado grande"); trozos.push(t as Buffer); }
    try { const v = JSON.parse(Buffer.concat(trozos).toString("utf8")) as unknown; if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>; } catch { /* cae abajo */ }
    throw new ErrorHttp(400, "JSON inválido");
  }
  const txt = (v: unknown, nombre: string) => { if (typeof v !== "string" || v === "") throw new ErrorHttp(400, `Falta «${nombre}»`); return v; };

  async function manejar(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!hostPermitido(req)) throw new ErrorHttp(403, "Host no permitido");
    const url = new URL(req.url ?? "/", "http://localhost");
    const ruta = url.pathname;
    const metodo = req.method ?? "GET";

    // Archivos propios de la interfaz
    const est = ESTATICOS[ruta];
    if (est && metodo === "GET") {
      let cuerpo = readFileSync(join(dirPublico, est[0]), "utf8");
      if (ruta === "/") cuerpo = cuerpo.replace("__TOKEN__", token);
      res.writeHead(200, { "Content-Type": est[1], "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "X-Frame-Options": "DENY" });
      res.end(cuerpo);
      return;
    }

    if (!ruta.startsWith("/api/") && !ruta.startsWith("/orden/")) throw new ErrorHttp(404, "No encontrado");
    if (!tokenValido(req)) throw new ErrorHttp(401, "Token inválido");

    /** Solicitud sobre la que trabaja la petición: debe existir. */
    const existe = (id: unknown): string => {
      if (typeof id !== "string" || !uno(op.db, "SELECT 1 FROM solicitud WHERE id=?", id)) throw new ErrorHttp(404, "No existe esa solicitud");
      return id;
    };

    if (metodo === "GET") {
      if (ruta === "/api/solicitudes") return json(res, 200, listarSolicitudes(op.db));
      if (ruta === "/api/catalogo") return json(res, 200, listarCatalogo(op.db));
      if (ruta === "/api/proveedores") { if (!esAdmin(op.db, url.searchParams.get("usuario") ?? "")) throw new ErrorHttp(403, "Solo el administrador puede ver los proveedores"); return json(res, 200, listarProveedores(op.db)); }
      if (ruta === "/api/comprador") { if (!esAdmin(op.db, url.searchParams.get("usuario") ?? "")) throw new ErrorHttp(403, "Solo el administrador puede ver los datos de la empresa"); return json(res, 200, obtenerComprador(op.db)); }
      if (ruta === "/api/configuracion") { if (!esAdmin(op.db, url.searchParams.get("usuario") ?? "")) throw new ErrorHttp(403, "Solo el administrador puede ver la configuración"); return json(res, 200, configuracionVisible()); }
      if (ruta === "/api/dashboard") { if (!esAdmin(op.db, url.searchParams.get("usuario") ?? "")) throw new ErrorHttp(403, "Solo el administrador puede ver el dashboard"); return json(res, 200, calcularDashboard(op.db)); }
      const solicitudId = existe(url.searchParams.get("solicitud") ?? demo);
      if (ruta === "/api/consumo") { if (!esAdmin(op.db, url.searchParams.get("usuario") ?? "")) throw new ErrorHttp(403, "Solo el administrador puede ver el consumo del modelo"); return json(res, 200, consumoDe(op.db, solicitudId)); }
      if (ruta === "/api/estado") return json(res, 200, estadoCompleto(op.db, solicitudId, ejemplos.has(solicitudId)));
      if (ruta === "/api/documento") {
        // Devuelve el archivo original tal cual se subió (bronce), para que la persona lo contraste.
        const d = uno<{ archivo: string; formato: string; contenido: Uint8Array }>(op.db, "SELECT archivo, formato, contenido FROM documento WHERE id=? AND solicitud_id=?", Number(url.searchParams.get("id")), solicitudId);
        if (!d) throw new ErrorHttp(404, "Documento no encontrado");
        const nombre = d.archivo.replace(/[^A-Za-z0-9._-]/g, "_");
        const bytes = Buffer.from(d.contenido);
        // «ver»: se muestra en línea, pero SOLO con tipos que no ejecutan nada (texto plano, PDF, imagen). Todo lo demás se descarga.
        const visto = url.searchParams.get("ver") === "1"
          ? d.formato === "csv" || d.formato === "txt" ? "text/plain; charset=utf-8" : d.formato === "pdf" ? "application/pdf" : d.formato === "imagen" ? mimeDe(bytes) : null
          : null;
        res.writeHead(200, { "Content-Type": visto ?? "application/octet-stream", "Content-Disposition": `${visto ? "inline" : "attachment"}; filename="${nombre}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
        res.end(bytes);
        return;
      }
      if (ruta === "/api/origen") { const o = origenDeLinea(op.db, Number(url.searchParams.get("linea"))); if (!o) throw new ErrorHttp(404, "Línea no encontrada"); return json(res, 200, o); }
      if (ruta === "/api/informe") { res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" }); res.end(construirInforme(op.db, solicitudId)); return; }
      // Correo simulado que se le escribió al proveedor al aprobar la orden (el archivo del outbox, tal cual).
      const mc = ruta.match(/^\/orden\/(OC-[A-Z])\.eml$/);
      if (mc) {
        const orden = estadoSolicitud(op.db, solicitudId).ordenes.find((o) => o.codigo === mc[1]);
        const archivo = join(op.salidaDir ?? "salida", "outbox", `${solicitudId}-${mc[1]}.eml`);
        if (!orden?.aprobada || !existsSync(archivo)) throw new ErrorHttp(404, "Esta orden todavía no tiene correo: se escribe al aprobarla");
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        res.end(readFileSync(archivo, "utf8"));
        return;
      }
      const m = ruta.match(/^\/orden\/(OC-[A-Z])\.md$/);
      if (m) { const md = ordenMarkdown(op.db, solicitudId, m[1]!); if (!md) throw new ErrorHttp(404, "Orden no encontrada"); res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" }); res.end(md); return; }
      throw new ErrorHttp(404, "No encontrado");
    }

    if (metodo !== "POST") throw new ErrorHttp(405, "Método no permitido");
    const origen = req.headers.origin;
    const a = server.address();
    if (!a || typeof a === "string" || (origen !== `http://127.0.0.1:${a.port}` && origen !== `http://localhost:${a.port}`)) throw new ErrorHttp(403, "Origin no permitido");
    const cuerpo = await cuerpoJson(req);

    if (ruta === "/api/solicitudes") {
      const items = Array.isArray(cuerpo.items) ? cuerpo.items : [];
      const id = crearSolicitud(op.db, {
        titulo: typeof cuerpo.titulo === "string" ? cuerpo.titulo : "",
        usuarioId: typeof cuerpo.usuarioId === "string" ? cuerpo.usuarioId : undefined,
        items: items.map((x: Record<string, unknown>) => ({ producto: String(x.producto ?? ""), especificacion: String(x.especificacion ?? ""), cantidad: Number(x.cantidad), unidad: String(x.unidad ?? "") })),
      });
      return json(res, 200, { id });
    }
    if (ruta === "/api/proveedores" || ruta === "/api/proveedores/actualizar") {
      const c = (k: string) => (typeof cuerpo[k] === "string" ? (cuerpo[k] as string) : "");
      const datos = { razon_social: c("razon_social"), contacto: c("contacto"), correo: c("correo"), plazo_entrega: c("plazo_entrega"), forma_pago: c("forma_pago") };
      try {
        if (ruta === "/api/proveedores") crearProveedor(op.db, datos, txt(cuerpo.usuarioId, "usuarioId"));
        else actualizarProveedor(op.db, txt(cuerpo.id, "id"), datos, txt(cuerpo.usuarioId, "usuarioId"));
      } catch (e) { if (e instanceof ErrorHttp) throw e; throw new ErrorHttp(/administrador/.test((e as Error).message) ? 403 : 400, (e as Error).message); }
      return json(res, 200, listarProveedores(op.db));
    }
    if (ruta === "/api/comprador") {
      const c = (k: string) => (typeof cuerpo[k] === "string" ? (cuerpo[k] as string) : "");
      try { guardarComprador(op.db, { razonSocial: c("razonSocial"), ruc: c("ruc"), direccion: c("direccion"), contacto: c("contacto"), correo: c("correo"), telefono: c("telefono") }, txt(cuerpo.usuarioId, "usuarioId")); }
      catch (e) { if (e instanceof ErrorHttp) throw e; throw new ErrorHttp(/administrador/.test((e as Error).message) ? 403 : 400, (e as Error).message); }
      return json(res, 200, obtenerComprador(op.db));
    }
    if (ruta.startsWith("/api/configuracion/")) {
      // Cambios del administrador: se validan en el servicio y quedan vigentes al instante.
      const usuarioId = txt(cuerpo.usuarioId, "usuarioId");
      if (ruta === "/api/configuracion/probar") {
        if (!esAdmin(op.db, usuarioId)) throw new ErrorHttp(403, "Solo el administrador puede probar las llaves");
        const prov = txt(cuerpo.proveedor, "proveedor");
        if (!["deepseek", "groq", "gemini"].includes(prov)) throw new ErrorHttp(400, "Proveedor desconocido");
        return json(res, 200, await probarProveedor(prov as "deepseek" | "groq" | "gemini"));
      }
      const a400 = (e: unknown): never => { if (e instanceof ErrorHttp) throw e; throw new ErrorHttp(/administrador/.test((e as Error).message) ? 403 : 400, (e as Error).message); };
      if (ruta === "/api/configuracion/prompt/vista-previa") {
        if (!esAdmin(op.db, usuarioId)) throw new ErrorHttp(403, "Solo el administrador puede ver las instrucciones");
        try { return json(res, 200, vistaPreviaPrompt(txt(cuerpo.nombre, "nombre"), cuerpo.componentes)); } catch (e) { return a400(e); }
      }
      if (ruta === "/api/configuracion/prompt/probar") {
        // Prueba el borrador con los modelos reales contra el caso de ejemplo, junto con la versión activa (D32). Gasta tokens.
        if (!esAdmin(op.db, usuarioId)) throw new ErrorHttp(403, "Solo el administrador puede probar las instrucciones");
        if (process.env.AGENTE_URL?.trim()) throw new ErrorHttp(409, "El agente corre en otra máquina: las instrucciones se prueban allá");
        const nombre = txt(cuerpo.nombre, "nombre");
        if (!Object.hasOwn(PROMPTS_EDITABLES, nombre)) throw new ErrorHttp(400, `No existe el prompt «${nombre}»`);
        let borrador;
        try { borrador = validarComponentes(cuerpo.componentes); } catch (e) { return a400(e); }
        try { return json(res, 200, await probarInstrucciones(nombre as NombrePrompt, borrador)); }
        catch (e) { throw new ErrorHttp(502, `No se pudo probar con el modelo: ${(e as Error).message.slice(0, 200)}`); }
      }
      try {
        if (ruta === "/api/configuracion/parametro") guardarParametro(op.db, { clave: txt(cuerpo.clave, "clave"), valor: typeof cuerpo.valor === "string" ? cuerpo.valor : null, usuarioId });
        else if (ruta === "/api/configuracion/prompt") guardarPrompt(op.db, { nombre: txt(cuerpo.nombre, "nombre") as never, componentes: cuerpo.componentes, nota: typeof cuerpo.nota === "string" ? cuerpo.nota : "", usuarioId });
        else if (ruta === "/api/configuracion/llave") guardarLlave(op.db, { nombre: txt(cuerpo.nombre, "nombre"), valor: typeof cuerpo.valor === "string" ? cuerpo.valor : "", usuarioId });
        else if (ruta === "/api/configuracion/prompt/activar") activarPrompt(op.db, { nombre: txt(cuerpo.nombre, "nombre") as never, versionId: typeof cuerpo.versionId === "number" ? cuerpo.versionId : null, usuarioId });
        else throw new ErrorHttp(404, "Ruta no encontrada");
      } catch (e) { a400(e); }
      aplicarConfiguracion(op.db);
      return json(res, 200, configuracionVisible());
    }
    if (ruta === "/api/solicitudes/csv") {
      const texto = Buffer.from(txt(cuerpo.base64, "base64"), "base64").toString("utf8");
      const titulo = (typeof cuerpo.titulo === "string" && cuerpo.titulo.trim()) || "Solicitud cargada desde CSV";
      return json(res, 200, { id: crearSolicitud(op.db, { titulo, items: parsearSolicitudCsv(texto), usuarioId: typeof cuerpo.usuarioId === "string" ? cuerpo.usuarioId : undefined }) });
    }

    const solicitudId = existe(cuerpo.solicitud ?? demo);

    if (ruta === "/api/documentos") {
      const bytes = Buffer.from(txt(cuerpo.base64, "base64"), "base64");
      const r = registrarDocumento(op.db, { solicitudId, proveedorId: txt(cuerpo.proveedorId, "proveedorId"), archivo: txt(cuerpo.archivo, "archivo"), bytes, canal: "carga manual" });
      return json(res, 200, r);
    }
    if (ruta === "/api/ejemplo") {
      const dirEjemplo = ejemplos.get(solicitudId);
      if (!dirEjemplo) throw new ErrorHttp(400, "Esta solicitud no tiene archivos de ejemplo");
      for (const f of readdirSync(dirEjemplo).filter((x) => /^cotizacion_proveedor_[A-Z]\./.test(x)).sort()) {
        registrarDocumento(op.db, { solicitudId, proveedorId: f.match(/_([A-Z])\./)![1]!, archivo: f, bytes: readFileSync(join(dirEjemplo, f)), canal: "ejemplo" });
      }
      return json(res, 200, { ok: true });
    }
    if (ruta === "/api/analizar") {
      const agente = comoAgente(agenteFactory());
      const pendientes = todos<{ id: number }>(op.db, "SELECT d.id FROM documento d WHERE d.solicitud_id=? AND NOT EXISTS (SELECT 1 FROM linea l WHERE l.documento_id=d.id)", solicitudId);
      for (const d of pendientes) await leerDocumento(op.db, agente, d.id, { aceptarDiscrepancias: cuerpo.aceptarDiscrepancias === true, herramientas: op.herramientas });
      await proponerEquivalencias(op.db, agente, solicitudId);
      return json(res, 200, estadoCompleto(op.db, solicitudId, ejemplos.has(solicitudId)));
    }
    if (ruta === "/api/decidir") {
      if (cuerpo.veredicto !== "equivalente" && cuerpo.veredicto !== "no_equivalente") throw new ErrorHttp(400, "veredicto debe ser equivalente o no_equivalente");
      decidirEquivalencia(op.db, { solicitudId, lineaId: Number(cuerpo.lineaId), veredicto: cuerpo.veredicto, usuarioId: txt(cuerpo.usuarioId, "usuarioId"), motivo: typeof cuerpo.motivo === "string" ? cuerpo.motivo : undefined });
      return json(res, 200, estadoCompleto(op.db, solicitudId, ejemplos.has(solicitudId)));
    }
    if (ruta === "/api/enviar") {
      enviarARevision(op.db, { solicitudId, usuarioId: txt(cuerpo.usuarioId, "usuarioId") });
      return json(res, 200, estadoCompleto(op.db, solicitudId, ejemplos.has(solicitudId)));
    }
    if (ruta === "/api/devolver") {
      devolverSolicitud(op.db, { solicitudId, usuarioId: txt(cuerpo.usuarioId, "usuarioId"), motivo: typeof cuerpo.motivo === "string" ? cuerpo.motivo : "" });
      return json(res, 200, estadoCompleto(op.db, solicitudId, ejemplos.has(solicitudId)));
    }
    if (ruta === "/api/aprobar") {
      aprobarOrden(op.db, { solicitudId, ordenCodigo: txt(cuerpo.ordenCodigo, "ordenCodigo"), usuarioId: txt(cuerpo.usuarioId, "usuarioId"), conformidad: cuerpo.conformidad === true, salidaDir: op.salidaDir });
      return json(res, 200, estadoCompleto(op.db, solicitudId, ejemplos.has(solicitudId)));
    }
    throw new ErrorHttp(404, "No encontrado");
  }

  return { server, token };
}
