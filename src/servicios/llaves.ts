import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ejecutar, todos, type Db } from "../db/db.js";
import { esAdmin } from "./comprador.js";
import { definidaEnEntorno } from "./entorno-panel.js";

/**
 * Llaves de los modelos que el administrador carga desde el panel (D31).
 * - Se guardan cifradas con AES-256-GCM: vector aleatorio por llave y el nombre de la llave como dato autenticado
 *   (un cifrado no se puede mover de una llave a otra). Si alguien altera la base, el descifrado falla y no se aplica.
 * - La clave maestra vive solo en el entorno (CONFIG_CLAVE_MAESTRA, 32 bytes en hex o base64), nunca en la base: una
 *   copia de la base o un respaldo filtrado no expone las llaves. No protege si alguien controla el servidor entero.
 * - Nunca se devuelven ni se registran en claro: el panel solo ve si están configuradas y sus últimos 4 caracteres.
 * - Una llave fijada en el entorno (.env) manda y el panel no la pisa.
 */
export const LLAVES = [
  { nombre: "DEEPSEEK_API_KEY", titulo: "DeepSeek", proveedor: "deepseek" },
  { nombre: "GROQ_API_KEY", titulo: "Groq", proveedor: "groq" },
  { nombre: "GEMINI_API_KEY", titulo: "Gemini", proveedor: "gemini" },
] as const;

function claveMaestra(): Buffer | null {
  const t = process.env.CONFIG_CLAVE_MAESTRA?.trim() ?? "";
  if (/^[0-9a-fA-F]{64}$/.test(t)) return Buffer.from(t, "hex");
  const b = Buffer.from(t, "base64");
  return t && b.length === 32 ? b : null;
}

export interface LlaveVisible { nombre: string; titulo: string; proveedor: string; configurada: boolean; origen: "entorno" | "panel" | "ninguna"; ultimos4: string | null; actualizadoPor: string | null; actualizadoEn: string | null }

export function listarLlaves(db: Db): { disponible: boolean; llaves: LlaveVisible[] } {
  const filas = new Map(todos<{ nombre: string; ultimos4: string; usuario: string; actualizado_en: string }>(db,
    "SELECT s.nombre, s.ultimos4, u.nombre usuario, s.actualizado_en FROM secreto s JOIN usuario u ON u.id=s.actualizado_por").map((r) => [r.nombre, r]));
  return {
    disponible: claveMaestra() !== null,
    llaves: LLAVES.map((l): LlaveVisible => {
      const f = filas.get(l.nombre);
      if (definidaEnEntorno(l.nombre)) return { nombre: l.nombre, titulo: l.titulo, proveedor: l.proveedor, configurada: true, origen: "entorno", ultimos4: null, actualizadoPor: null, actualizadoEn: null };
      return { nombre: l.nombre, titulo: l.titulo, proveedor: l.proveedor, configurada: Boolean(f), origen: f ? "panel" : "ninguna", ultimos4: f?.ultimos4 ?? null, actualizadoPor: f?.usuario ?? null, actualizadoEn: f?.actualizado_en ?? null };
    }),
  };
}

/** Guarda (cifrada) o, con valor vacío, borra una llave. */
export function guardarLlave(db: Db, a: { nombre: string; valor: string; usuarioId: string }): void {
  if (!esAdmin(db, a.usuarioId)) throw new Error("Solo el administrador puede cambiar las llaves");
  const l = LLAVES.find((x) => x.nombre === a.nombre);
  if (!l) throw new Error(`«${a.nombre}» no se configura desde el panel`);
  if (definidaEnEntorno(l.nombre)) throw new Error(`La llave de ${l.titulo} está fijada en el entorno del servidor (.env): para cambiarla desde aquí, quítala de allí`);
  const valor = a.valor.trim();
  if (!valor) { ejecutar(db, "DELETE FROM secreto WHERE nombre=?", l.nombre); return; }
  if (!/^[\x21-\x7e]{20,200}$/.test(valor)) throw new Error("Eso no parece una llave de API (20 a 200 caracteres, sin espacios)");
  const maestra = claveMaestra();
  if (!maestra) throw new Error("Para guardar llaves desde el panel, el servidor necesita CONFIG_CLAVE_MAESTRA en su .env (genérala con: openssl rand -hex 32)");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", maestra, iv);
  c.setAAD(Buffer.from(l.nombre));
  const cifrado = Buffer.concat([c.update(valor, "utf8"), c.final()]);
  ejecutar(db, "INSERT OR REPLACE INTO secreto(nombre, cifrado, iv, etiqueta, ultimos4, actualizado_por, actualizado_en) VALUES (?,?,?,?,?,?,?)",
    l.nombre, cifrado, iv, c.getAuthTag(), valor.slice(-4), a.usuarioId, new Date().toISOString());
}

/** Las llaves del panel, descifradas, para dejarlas vigentes. Las que no se pueden descifrar se omiten con un aviso sin datos. */
export function llavesDescifradas(db: Db): Map<string, string> {
  const r = new Map<string, string>();
  const filas = todos<{ nombre: string; cifrado: Uint8Array; iv: Uint8Array; etiqueta: Uint8Array }>(db, "SELECT nombre, cifrado, iv, etiqueta FROM secreto");
  if (filas.length === 0) return r;
  const maestra = claveMaestra();
  if (!maestra) { console.warn("[llaves] hay llaves guardadas en el panel, pero falta CONFIG_CLAVE_MAESTRA: no se aplican"); return r; }
  for (const f of filas) {
    try {
      const d = createDecipheriv("aes-256-gcm", maestra, Buffer.from(f.iv));
      d.setAAD(Buffer.from(f.nombre));
      d.setAuthTag(Buffer.from(f.etiqueta));
      r.set(f.nombre, Buffer.concat([d.update(Buffer.from(f.cifrado)), d.final()]).toString("utf8"));
    } catch {
      console.warn(`[llaves] no se pudo descifrar ${f.nombre} (otra clave maestra o dato alterado): no se aplica`);
    }
  }
  return r;
}
