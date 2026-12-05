import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cargarProveedores, cargarSolicitud, type ItemNuevo } from "../datos.js";
import { ejecutar, enTransaccion, evento, todos, type Db } from "../db/db.js";

export const SOLICITUD_DEMO = "SC-001";

/** Carga datos maestros: proveedores, usuarios de prueba y la solicitud con sus ítems. Idempotente. */
/**
 * Casos de ejemplo: cada carpeta `data/scNN` con un `solicitud_compra.csv` es la solicitud SC-0NN.
 * `sc01` es el caso propio: sus archivos no se suben (ver data/sc01/README.md); `sc02` y `sc03` son casos inventados.
 */
export function casosDeEjemplo(dirDatos = "data"): { id: string; dir: string; titulo: string }[] {
  if (!existsSync(dirDatos)) return [];
  return readdirSync(dirDatos).filter((n) => /^sc\d{2}$/.test(n) && existsSync(join(dirDatos, n, "solicitud_compra.csv"))).sort().map((n) => {
    const dir = join(dirDatos, n), id = `SC-${n.slice(2).padStart(3, "0")}`;
    const archivoTitulo = join(dir, "titulo.txt");
    const titulo = existsSync(archivoTitulo) ? readFileSync(archivoTitulo, "utf8").trim().slice(0, 120) : n === "sc01" ? "Caso propio" : `Caso de ejemplo ${id}`;
    return { id, dir, titulo };
  });
}

/** Siembra todos los casos de ejemplo. Los proveedores del primero (sc01 si existe) quedan vigentes. Devuelve solicitud → carpeta. */
export function sembrarEjemplos(db: Db, dirDatos = "data"): Map<string, string> {
  const casos = casosDeEjemplo(dirDatos);
  for (const c of [...casos].reverse()) sembrar(db, c.dir, c.id, c.titulo);
  return new Map(casos.map((c) => [c.id, c.dir]));
}

export function sembrar(db: Db, dir: string, solicitudId = SOLICITUD_DEMO, titulo = "Caso de ejemplo"): void {
  // La solicitud que viene de una carpeta pasa por las mismas reglas que la creada en la interfaz (cantidad entera > 0…).
  const items = cargarSolicitud(dir);
  const errores = validarSolicitud(titulo, items);
  if (errores.length) throw new Error(`solicitud_compra.csv no es válida:\n- ${errores.join("\n- ")}`);
  enTransaccion(db, () => {
    for (const p of cargarProveedores(dir)) {
      // Lo creado o editado desde el módulo de proveedores (actualizado_en con valor) no se pisa con los CSV de ejemplo.
      ejecutar(db, `INSERT INTO proveedor(id, razon_social, contacto, correo, plazo_entrega, forma_pago) VALUES (?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET razon_social=excluded.razon_social, contacto=excluded.contacto, correo=excluded.correo, plazo_entrega=excluded.plazo_entrega, forma_pago=excluded.forma_pago WHERE proveedor.actualizado_en IS NULL`,
        p.id, p.razon_social, p.contacto, p.correo, p.plazo_entrega, p.forma_pago);
    }
    // Empresa compradora de ejemplo: todos sus datos son FICTICIOS. El administrador los cambia en «Empresa».
    // Se completan solo si nadie los ha editado: lo que el administrador guarde no se pisa.
    const [rs, ruc, direccion, contacto, correo, tel] = ["Distribuciones Altamira S.A.C.", "20555555551", "Av. Los Próceres 1250, Lima", "Mariana Quispe Rojas", "compras@altamira.example.com", "(01) 555-0199"];
    ejecutar(db, "INSERT OR IGNORE INTO comprador(id, razon_social, ruc, direccion, contacto, correo, telefono) VALUES (1,?,?,?,?,?,?)", rs, ruc, direccion, contacto, correo, tel);
    ejecutar(db, "UPDATE comprador SET ruc=?, direccion=?, contacto=?, correo=?, telefono=? WHERE id=1 AND actualizado_en IS NULL AND ruc='' AND direccion='' AND contacto='' AND telefono=''", ruc, direccion, contacto, correo, tel);
    // Usuarios de demostración: sin inicio de sesión real (límite conocido, decisión D25).
    ejecutar(db, "INSERT OR IGNORE INTO usuario(id, nombre, rol) VALUES ('ana','Ana Soto','analista')");
    ejecutar(db, "INSERT OR IGNORE INTO usuario(id, nombre, rol) VALUES ('carlos','Carlos Ruiz','jefe')");
    // El administrador configura la empresa compradora; no opera compras ni aprueba.
    ejecutar(db, "INSERT OR IGNORE INTO usuario(id, nombre, rol) VALUES ('manuel','Manuel Argüelles','admin')");
    const nueva = ejecutar(db, "INSERT OR IGNORE INTO solicitud(id, titulo, creada_en) VALUES (?,?,?)", solicitudId, titulo, new Date().toISOString());
    for (const it of items) {
      ejecutar(db, "INSERT OR IGNORE INTO solicitud_item(solicitud_id, codigo, producto, especificacion, cantidad, unidad) VALUES (?,?,?,?,?,?)",
        solicitudId, it.codigo, it.producto, it.especificacion, it.cantidad, it.unidad);
    }
    if (Number(nueva.changes) > 0) evento(db, { solicitud: solicitudId, actor: "codigo", paso: "solicitud", detalle: `Solicitud ${solicitudId} creada con sus productos` });
  });
}

const LIMITES = { titulo: 120, producto: 120, especificacion: 300, unidad: 20, maxItems: 30, maxCantidad: 1_000_000 };

/** Valida una solicitud nueva y devuelve los errores en español (vacío = válida). */
export function validarSolicitud(titulo: string, items: ItemNuevo[]): string[] {
  const e: string[] = [];
  if (!titulo.trim()) e.push("Falta el título de la solicitud");
  else if (titulo.trim().length > LIMITES.titulo) e.push(`El título supera ${LIMITES.titulo} caracteres`);
  if (items.length === 0) e.push("Agrega al menos un producto");
  if (items.length > LIMITES.maxItems) e.push(`Máximo ${LIMITES.maxItems} productos por solicitud`);
  items.forEach((it, i) => {
    const n = `Producto ${i + 1}`;
    if (!it.producto.trim()) e.push(`${n}: falta el nombre del producto`);
    else if (it.producto.trim().length > LIMITES.producto) e.push(`${n}: el nombre supera ${LIMITES.producto} caracteres`);
    if (it.especificacion.length > LIMITES.especificacion) e.push(`${n}: la especificación supera ${LIMITES.especificacion} caracteres`);
    if (!Number.isInteger(it.cantidad) || it.cantidad <= 0 || it.cantidad > LIMITES.maxCantidad) e.push(`${n}: la cantidad debe ser un número entero mayor que 0`);
    if (!it.unidad.trim()) e.push(`${n}: falta la unidad (paquete, unidad, kg…)`);
    else if (it.unidad.trim().length > LIMITES.unidad) e.push(`${n}: la unidad supera ${LIMITES.unidad} caracteres`);
  });
  return e;
}

/** Crea una solicitud de compra nueva (id SC-002, SC-003…). Los códigos de producto se asignan solos (P01, P02…) salvo que vengan válidos y sin repetir. */
export function crearSolicitud(db: Db, a: { titulo: string; items: ItemNuevo[]; usuarioId?: string }): string {
  const errores = validarSolicitud(a.titulo, a.items);
  if (errores.length) throw new Error(errores.join(". "));
  return enTransaccion(db, () => {
    const ultimo = Math.max(0, ...todos<{ id: string }>(db, "SELECT id FROM solicitud").map((r) => Number(r.id.match(/^SC-(\d+)$/)?.[1] ?? 0)));
    const id = `SC-${String(ultimo + 1).padStart(3, "0")}`;
    ejecutar(db, "INSERT INTO solicitud(id, titulo, creada_en) VALUES (?,?,?)", id, a.titulo.trim(), new Date().toISOString());
    const usados = new Set<string>();
    a.items.forEach((it, i) => {
      let codigo = it.codigo?.trim() ?? "";
      if (!/^[A-Za-z0-9-]{1,12}$/.test(codigo) || usados.has(codigo)) codigo = `P${String(i + 1).padStart(2, "0")}`;
      usados.add(codigo);
      ejecutar(db, "INSERT INTO solicitud_item(solicitud_id, codigo, producto, especificacion, cantidad, unidad) VALUES (?,?,?,?,?,?)",
        id, codigo, it.producto.trim(), it.especificacion.trim(), it.cantidad, it.unidad.trim());
    });
    evento(db, { solicitud: id, actor: "persona", usuario: a.usuarioId ?? null, paso: "solicitud", detalle: `Solicitud ${id} «${a.titulo.trim()}» creada con ${a.items.length} producto(s)` });
    return id;
  });
}
