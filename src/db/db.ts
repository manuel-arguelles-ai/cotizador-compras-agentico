import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { normalizar } from "../normalizar.js";
import { ESQUEMA } from "./esquema.js";

export type Db = DatabaseSync;

/** Abre (o crea) la base y aplica el esquema. Usa SQLite integrado en Node: no hay nada que compilar. */
export function abrir(ruta: string = process.env.DB_PATH ?? "salida/compras.db"): Db {
  if (ruta !== ":memory:") mkdirSync(dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(ESQUEMA);
  migrarRolAdmin(db);
  migrarFactor(db);
  migrarOrigenCatalogo(db);
  migrarPresentacionCatalogo(db);
  migrarNotaPrompt(db);
  migrarProveedorEditable(db);
  return db;
}

/** Bases creadas antes de la conversión por producto pedido: la tabla `equivalencia` no tiene la columna `factor`. */
function migrarFactor(db: Db): void {
  const cols = db.prepare("PRAGMA table_info(equivalencia)").all() as { name: string }[];
  if (cols.length > 0 && !cols.some((c) => c.name === "factor")) db.exec("ALTER TABLE equivalencia ADD COLUMN factor REAL");
}

/** Bases creadas antes de registrar el origen: el catálogo no tiene la columna `solicitud_id` (las entradas viejas quedan sin origen). */
function migrarOrigenCatalogo(db: Db): void {
  const cols = db.prepare("PRAGMA table_info(catalogo_equivalencia)").all() as { name: string }[];
  if (cols.length > 0 && !cols.some((c) => c.name === "solicitud_id")) db.exec("ALTER TABLE catalogo_equivalencia ADD COLUMN solicitud_id TEXT");
}

/**
 * Bases creadas antes de que la presentación entrara a la llave del catálogo: se reconstruye la tabla con `unidad_venta_norm`
 * en la llave primaria. Cada fila vieja conserva todos sus datos y recibe la presentación normalizada que ya tenía guardada.
 */
function migrarPresentacionCatalogo(db: Db): void {
  const cols = db.prepare("PRAGMA table_info(catalogo_equivalencia)").all() as { name: string }[];
  if (cols.length === 0 || cols.some((c) => c.name === "unidad_venta_norm")) return;
  // Como en el procedimiento oficial de SQLite para cambiar una tabla: sin revisar llaves foráneas mientras se copia (se copian las filas tal cual).
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    enTransaccion(db, () => copiarCatalogoConPresentacion(db));
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

function copiarCatalogoConPresentacion(db: Db): void {
  const datos = ["proveedor_id", "descripcion_norm", "producto_clave", "descripcion", "unidad_venta", "producto", "especificacion", "unidad", "veredicto", "factor", "aprobado_por", "aprobado_en", "solicitud_id"];
  db.exec("ALTER TABLE catalogo_equivalencia RENAME TO catalogo_sin_presentacion");
  db.exec(ESQUEMA); // solo crea lo que falta: la tabla con la llave nueva
  const insertar = db.prepare(`INSERT INTO catalogo_equivalencia(unidad_venta_norm, ${datos.join(", ")}) VALUES (?${",?".repeat(datos.length)})`);
  for (const f of db.prepare(`SELECT ${datos.join(", ")} FROM catalogo_sin_presentacion`).all() as Record<string, SQLInputValue>[]) {
    insertar.run(normalizar(String(f.unidad_venta)), ...datos.map((c) => f[c] ?? null));
  }
  db.exec("DROP TABLE catalogo_sin_presentacion");
}

/** Bases creadas antes de la nota de cambio de las instrucciones (D32). */
function migrarNotaPrompt(db: Db): void {
  const cols = db.prepare("PRAGMA table_info(prompt_version)").all() as { name: string }[];
  if (cols.length > 0 && !cols.some((c) => c.name === "nota")) db.exec("ALTER TABLE prompt_version ADD COLUMN nota TEXT");
}

/** El módulo de proveedores marca quién y cuándo editó o creó cada uno; así el arranque no pisa lo editado con los CSV de ejemplo. */
function migrarProveedorEditable(db: Db): void {
  const cols = db.prepare("PRAGMA table_info(proveedor)").all() as { name: string }[];
  if (cols.length > 0 && !cols.some((c) => c.name === "actualizado_en")) db.exec("ALTER TABLE proveedor ADD COLUMN actualizado_en TEXT; ALTER TABLE proveedor ADD COLUMN actualizado_por TEXT");
}

/** Bases creadas antes del rol «admin» tienen un CHECK que lo rechaza: se reconstruye la tabla `usuario` (procedimiento oficial de SQLite). */
function migrarRolAdmin(db: Db): void {
  const def = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='usuario'").get() as { sql: string } | undefined;
  if (!def || def.sql.includes("'admin'")) return;
  db.exec(`PRAGMA foreign_keys = OFF; BEGIN;
    CREATE TABLE usuario_nuevo (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, rol TEXT NOT NULL CHECK (rol IN ('analista','jefe','admin')));
    INSERT INTO usuario_nuevo SELECT id, nombre, rol FROM usuario;
    DROP TABLE usuario; ALTER TABLE usuario_nuevo RENAME TO usuario; COMMIT; PRAGMA foreign_keys = ON;`);
}

export function enTransaccion<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export const uno = <T>(db: Db, sql: string, ...p: SQLInputValue[]): T | undefined =>
  db.prepare(sql).get(...p) as unknown as T | undefined;
export const todos = <T>(db: Db, sql: string, ...p: SQLInputValue[]): T[] =>
  db.prepare(sql).all(...p) as unknown as T[];
export const ejecutar = (db: Db, sql: string, ...p: SQLInputValue[]) => db.prepare(sql).run(...p);

export function evento(
  db: Db,
  e: { solicitud: string; actor: "agente" | "codigo" | "persona"; usuario?: string | null; paso: string; detalle: string; entrada?: string; salida?: string },
): void {
  ejecutar(
    db,
    "INSERT INTO evento(solicitud_id, ts, actor, usuario_id, paso, detalle, huella_entrada, huella_salida) VALUES (?,?,?,?,?,?,?,?)",
    e.solicitud, new Date().toISOString(), e.actor, e.usuario ?? null, e.paso, e.detalle, e.entrada ?? null, e.salida ?? null,
  );
}
