/**
 * Esquema SQLite. Tres capas lógicas:
 *  - BRONCE: `documento` guarda el archivo original sin cambios, con su huella.
 *  - SILVER: `linea` (contrato común validado) y `equivalencia` (propuesta del agente + decisión final).
 *  - GOLD:   `orden`, `orden_linea` y `aprobacion` (lo que se decide y se firma).
 * Portable a Postgres: los JSON van en TEXT con json_valid (en Postgres serían JSONB).
 */
export const ESQUEMA = `
-- Empresa compradora: un solo registro, editable desde «Datos de la empresa». Las órdenes y documentos leen de aquí.
CREATE TABLE IF NOT EXISTS comprador (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  razon_social TEXT NOT NULL, ruc TEXT NOT NULL DEFAULT '', direccion TEXT NOT NULL DEFAULT '',
  contacto TEXT NOT NULL DEFAULT '', correo TEXT NOT NULL DEFAULT '', telefono TEXT NOT NULL DEFAULT '',
  actualizado_en TEXT, actualizado_por TEXT
);
CREATE TABLE IF NOT EXISTS usuario (
  id TEXT PRIMARY KEY, nombre TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('analista','jefe','admin'))
);
CREATE TABLE IF NOT EXISTS proveedor (
  id TEXT PRIMARY KEY, razon_social TEXT NOT NULL, contacto TEXT NOT NULL,
  correo TEXT NOT NULL, plazo_entrega TEXT NOT NULL, forma_pago TEXT NOT NULL,
  actualizado_en TEXT, actualizado_por TEXT
);
CREATE TABLE IF NOT EXISTS solicitud (
  id TEXT PRIMARY KEY, titulo TEXT NOT NULL, creada_en TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS solicitud_item (
  solicitud_id TEXT NOT NULL REFERENCES solicitud(id),
  codigo TEXT NOT NULL, producto TEXT NOT NULL, especificacion TEXT NOT NULL,
  cantidad INTEGER NOT NULL CHECK (cantidad > 0), unidad TEXT NOT NULL,
  PRIMARY KEY (solicitud_id, codigo)
);

-- BRONCE
CREATE TABLE IF NOT EXISTS documento (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  solicitud_id TEXT NOT NULL REFERENCES solicitud(id),
  proveedor_id TEXT NOT NULL REFERENCES proveedor(id),
  archivo TEXT NOT NULL, formato TEXT NOT NULL, canal TEXT NOT NULL,
  sha256 TEXT NOT NULL, contenido BLOB NOT NULL, cargado_en TEXT NOT NULL,
  UNIQUE (solicitud_id, sha256)
);

-- Texto derivado del original (pdftotext u OCR). Se guarda para poder verificar las citas y mostrar el origen.
CREATE TABLE IF NOT EXISTS documento_texto (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documento(id),
  metodo TEXT NOT NULL CHECK (metodo IN ('pdftotext','ocr')),
  texto TEXT NOT NULL, creado_en TEXT NOT NULL
);

-- SILVER
CREATE TABLE IF NOT EXISTS linea (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES documento(id),
  idx INTEGER NOT NULL,
  datos TEXT NOT NULL CHECK (json_valid(datos)),
  UNIQUE (documento_id, idx)
);
CREATE TABLE IF NOT EXISTS equivalencia (
  linea_id INTEGER PRIMARY KEY REFERENCES linea(id),
  codigo_solicitud TEXT,
  veredicto_agente TEXT NOT NULL CHECK (veredicto_agente IN ('equivalente','no_equivalente','dudoso')),
  motivo_agente TEXT NOT NULL,
  origen TEXT NOT NULL CHECK (origen IN ('agente','matriz')),
  veredicto_final TEXT NOT NULL CHECK (veredicto_final IN ('equivalente','no_equivalente','dudoso')),
  decidido_por TEXT REFERENCES usuario(id), decidido_en TEXT, motivo_humano TEXT,
  /** Cuántas unidades PEDIDAS trae una unidad de venta de esta línea (la propone el agente al comparar con la solicitud). */
  factor REAL
);
-- Catálogo de equivalencias validadas por una persona. La llave es el PRODUCTO PEDIDO (producto + especificación + unidad), no el código
-- de la solicitud, que solo vale dentro de ella. Guarda también la conversión (cuántas unidades pedidas trae una unidad de venta).
-- La línea del proveedor se identifica por descripción Y presentación: cada presentación tiene su propio factor.
CREATE TABLE IF NOT EXISTS catalogo_equivalencia (
  proveedor_id TEXT NOT NULL REFERENCES proveedor(id),
  descripcion_norm TEXT NOT NULL, unidad_venta_norm TEXT NOT NULL, producto_clave TEXT NOT NULL,
  descripcion TEXT NOT NULL, unidad_venta TEXT NOT NULL,
  producto TEXT NOT NULL, especificacion TEXT NOT NULL, unidad TEXT NOT NULL,
  veredicto TEXT NOT NULL CHECK (veredicto IN ('equivalente','no_equivalente')),
  factor REAL,
  aprobado_por TEXT NOT NULL REFERENCES usuario(id), aprobado_en TEXT NOT NULL,
  /** Solicitud en la que una persona validó esta equivalencia (para saber de dónde salió). */
  solicitud_id TEXT,
  PRIMARY KEY (proveedor_id, descripcion_norm, unidad_venta_norm, producto_clave)
);

-- GOLD
CREATE TABLE IF NOT EXISTS orden (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  solicitud_id TEXT NOT NULL REFERENCES solicitud(id),
  codigo TEXT NOT NULL, proveedor_id TEXT NOT NULL REFERENCES proveedor(id),
  subtotal_cents INTEGER NOT NULL, igv_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
  huella TEXT NOT NULL, vigente INTEGER NOT NULL DEFAULT 1, creada_en TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orden_linea (
  orden_id INTEGER NOT NULL REFERENCES orden(id), idx INTEGER NOT NULL,
  datos TEXT NOT NULL CHECK (json_valid(datos)),
  PRIMARY KEY (orden_id, idx)
);
CREATE TABLE IF NOT EXISTS aprobacion (
  orden_id INTEGER PRIMARY KEY REFERENCES orden(id),
  usuario_id TEXT NOT NULL REFERENCES usuario(id),
  huella TEXT NOT NULL, aprobada_en TEXT NOT NULL
);

-- Trazabilidad del consumo del modelo: una fila por LLAMADA (cada reintento cuenta). Solo se agrega.
CREATE TABLE IF NOT EXISTS uso_llm (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL, solicitud_id TEXT, etapa TEXT NOT NULL, documento_id INTEGER, modelo TEXT NOT NULL,
  reintento INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 1,
  entrada INTEGER, salida INTEGER, cache_lectura INTEGER, cache_escritura INTEGER, costo_usd REAL, ms INTEGER,
  prompt_huella TEXT
);
CREATE TRIGGER IF NOT EXISTS uso_llm_sin_update BEFORE UPDATE ON uso_llm
  BEGIN SELECT RAISE(ABORT, 'uso_llm es de solo agregado'); END;
CREATE TRIGGER IF NOT EXISTS uso_llm_sin_delete BEFORE DELETE ON uso_llm
  BEGIN SELECT RAISE(ABORT, 'uso_llm es de solo agregado'); END;

-- Texto exacto de las instrucciones de sistema enviadas al modelo (D33): una fila por huella, la primera vez que se envía.
-- uso_llm.prompt_huella apunta aquí. origen/version_id dicen de dónde salió el texto: la versión recomendada del código o una
-- versión guardada (NULL si no se reconoce, por ejemplo un agente remoto configurado en otra máquina). Solo se agrega.
CREATE TABLE IF NOT EXISTS prompt_enviado (
  huella TEXT PRIMARY KEY, etapa TEXT NOT NULL, texto TEXT NOT NULL, primera_vez TEXT NOT NULL,
  origen TEXT CHECK (origen IN ('recomendada','version')), version_id INTEGER REFERENCES prompt_version(id)
);
CREATE TRIGGER IF NOT EXISTS prompt_enviado_sin_update BEFORE UPDATE ON prompt_enviado
  BEGIN SELECT RAISE(ABORT, 'prompt_enviado es de solo agregado'); END;
CREATE TRIGGER IF NOT EXISTS prompt_enviado_sin_delete BEFORE DELETE ON prompt_enviado
  BEGIN SELECT RAISE(ABORT, 'prompt_enviado es de solo agregado'); END;

-- Historial: solo se agrega (los triggers impiden editar o borrar).
CREATE TABLE IF NOT EXISTS evento (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  solicitud_id TEXT NOT NULL, ts TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('agente','codigo','persona')),
  usuario_id TEXT, paso TEXT NOT NULL, detalle TEXT NOT NULL,
  huella_entrada TEXT, huella_salida TEXT
);
CREATE TRIGGER IF NOT EXISTS evento_sin_update BEFORE UPDATE ON evento
  BEGIN SELECT RAISE(ABORT, 'evento es de solo agregado'); END;
CREATE TRIGGER IF NOT EXISTS evento_sin_delete BEFORE DELETE ON evento
  BEGIN SELECT RAISE(ABORT, 'evento es de solo agregado'); END;
CREATE TRIGGER IF NOT EXISTS aprobacion_sin_update BEFORE UPDATE ON aprobacion
  BEGIN SELECT RAISE(ABORT, 'aprobacion es de solo agregado'); END;
CREATE TRIGGER IF NOT EXISTS aprobacion_sin_delete BEFORE DELETE ON aprobacion
  BEGIN SELECT RAISE(ABORT, 'aprobacion es de solo agregado'); END;

-- Configuración que el administrador cambia desde el panel (D30). Si la variable existe en el entorno, el entorno manda.
CREATE TABLE IF NOT EXISTS parametro (
  clave TEXT PRIMARY KEY, valor TEXT NOT NULL,
  actualizado_por TEXT NOT NULL REFERENCES usuario(id), actualizado_en TEXT NOT NULL
);
-- Versiones de las instrucciones editables (texto = JSON con los componentes editables, D32; nota = por qué cambió). Solo se agrega: así se sabe qué texto estuvo activo y cuándo.
CREATE TABLE IF NOT EXISTS prompt_version (
  id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, texto TEXT NOT NULL, huella TEXT NOT NULL, nota TEXT,
  creado_por TEXT NOT NULL REFERENCES usuario(id), creado_en TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS prompt_version_sin_update BEFORE UPDATE ON prompt_version
  BEGIN SELECT RAISE(ABORT, 'prompt_version es de solo agregado'); END;
CREATE TRIGGER IF NOT EXISTS prompt_version_sin_delete BEFORE DELETE ON prompt_version
  BEGIN SELECT RAISE(ABORT, 'prompt_version es de solo agregado'); END;
-- Llaves de los modelos cargadas desde el panel (D31): cifradas con AES-256-GCM y una clave maestra que vive solo en el
-- entorno (CONFIG_CLAVE_MAESTRA). Nunca se guardan ni se devuelven en claro; el panel solo ve los últimos 4 caracteres.
CREATE TABLE IF NOT EXISTS secreto (
  nombre TEXT PRIMARY KEY, cifrado BLOB NOT NULL, iv BLOB NOT NULL, etiqueta BLOB NOT NULL, ultimos4 TEXT NOT NULL,
  actualizado_por TEXT NOT NULL REFERENCES usuario(id), actualizado_en TEXT NOT NULL
);
-- Qué versión está activa por prompt (sin fila = el original del código).
CREATE TABLE IF NOT EXISTS prompt_activo (
  nombre TEXT PRIMARY KEY, version_id INTEGER REFERENCES prompt_version(id),
  cambiado_por TEXT NOT NULL REFERENCES usuario(id), cambiado_en TEXT NOT NULL
);
`;
