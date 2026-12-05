# Cotizador de compras agéntico

[![CI](https://github.com/manuel-arguelles-ai/cotizador-compras-agentico/actions/workflows/ci.yml/badge.svg)](https://github.com/manuel-arguelles-ai/cotizador-compras-agentico/actions/workflows/ci.yml)

Prototipo de un sistema de compras con un agente de IA: lee las cotizaciones de varios proveedores, propone qué producto equivale a cuál, calcula la compra de menor costo y prepara las órdenes de compra. **Ninguna orden es final sin la aprobación explícita de una persona.**

Las **33 decisiones** del diseño, cada una con su porqué, están en [`docs/decisiones.md`](docs/decisiones.md).

## Dos piezas que se pueden separar

| Pieza | Qué hace | Dónde |
|---|---|---|
| **Webapp** | Ingesta de archivos (CSV, TXT, PDF, imagen, OCR), base SQLite, cálculo de la compra, aprobación e interfaz | `src/` salvo `src/agente/` |
| **Agente** | Habla con los modelos: lee cotizaciones y propone equivalencias. Sin base ni estado: recibe texto o imágenes y devuelve JSON validado, con el registro de sus llamadas | `src/agente/` |

La webapp usa al agente solo a través de su interfaz (`src/agente/puerto.ts`), y una prueba de arquitectura impide romper esa frontera. Por defecto el agente corre en el mismo proceso. Para correrlo en otra máquina:

```bash
# donde corre el agente (aquí viven las claves de los modelos):
AGENTE_TOKEN=<secreto de 24+ caracteres> AGENTE_HOST=0.0.0.0 npm run agente     # puerto 8788 (AGENTE_PUERTO); detrás de HTTPS o en red privada
# en la webapp (no necesita claves de modelos):
AGENTE_URL=https://<host-del-agente>:8788 AGENTE_TOKEN=<el mismo secreto> npm run servidor   # https obligatorio fuera de esta máquina (AGENTE_PERMITIR_HTTP=1 solo en red privada)
```

**Datos.** Los casos de ejemplo son inventados: `data/sc02` (limpieza y cafetería) y `data/sc03` (papelería), y la empresa compradora y los proveedores son ficticios. Para correr un caso propio, copia sus archivos en `data/sc01`: la solicitud, `proveedores.csv` y una cotización por proveedor, `cotizacion_proveedor_A` a `_D` (de uno a cuatro proveedores; ver [`data/sc01/README.md`](data/sc01/README.md)): esa carpeta no se sube al repositorio y, si tiene archivos, aparece como la solicitud SC-001. No se envía ningún correo real: el «envío» escribe un archivo `.eml` y solo acepta direcciones `*.example.com`.

## Instalación y uso

Requisitos: **Node 22.13 o superior** (usa el SQLite que ya trae Node, no hay nada que compilar).

```bash
./instalar.sh          # verifica Node, instala dependencias, corre tipos y pruebas
```

El agente necesita un modelo. Copia `.env.example` a `.env` y completa las claves. **El `.env` no se sube** (está en `.gitignore`); en el repositorio solo está `.env.example`, sin valores. También sirven variables de entorno, que mandan sobre el archivo:

```bash
LLM=                       # vacío = se arma solo con las claves que haya: DeepSeek → Groq → Gemini
DEEPSEEK_API_KEY=...
GROQ_API_KEY=...
GEMINI_API_KEY=...         # imágenes: Gemini y, si falla, la visión de Groq (LLM_VISION cambia el orden)
```

El modelo principal siempre tiene respaldo: si DeepSeek falla (sin saldo, caído, cuota), responde Groq, y si Groq también falla, Gemini. La interfaz avisa cuando respondió un respaldo y la traza guarda cuál fue. `LLM` y `LLM_VISION` cambian el orden.

**Panel del administrador** (usuario «Admin»):
- **Dashboard:** autonomía del agente, intervención humana, dudas, respaldos, fallas, tiempos, costo, compras y ahorro del optimizador (D29).
- **Configuración:** sin tocar código (D30, D31, D32), con cada cambio de instrucciones en el historial (D33).
  - Orden de respaldo y modelo de cada proveedor, umbrales de los avisos.
  - Reglas de los prompts, con versiones y vuelta al original.
  - Llaves cifradas, con un botón para probarlas. Para cargarlas desde el panel, el servidor necesita `CONFIG_CLAVE_MAESTRA` en su `.env` (`openssl rand -hex 32`).
  - Lo que esté fijado en el `.env` manda y aparece bloqueado.
- **Empresa:** datos del comprador que salen en las órdenes.

**Con la interfaz** (recomendado para la demostración):

```bash
npm run servidor       # http://127.0.0.1:8787  (solo accesible desde este equipo)
```

La interfaz parte de la lista de **Solicitudes**: abre una de ejemplo (SC-002 o SC-003; SC-001 si pusiste tu caso en `data/sc01`) o crea la tuya con **«Nueva solicitud»** (escribiendo los productos o cargándolos desde un CSV). Una barra de **«Siguiente paso»** indica qué hacer en cada momento.

1. *Cotizaciones:* sube los archivos de tus proveedores (o carga los 3 de ejemplo) y pulsa **Leer y proponer equivalencias**.
2. *Equivalencias:* como **Ana (analista)**, responde cada duda con **tu motivo** (es obligatorio: lo leerá el Jefe).
3. *Órdenes:* Ana pulsa **Enviar al Jefe de compras**.
4. Cambia a **Carlos (jefe de compras)**: en *Órdenes* ve los **puntos a revisar** de cada orden (dudas que alguien aceptó, stock sin confirmar), marca la conformidad y **aprueba**, o **devuelve la solicitud al analista con un motivo**.

**Por línea de comandos:**

```bash
npm run analizar                                     # carga, lee y propone
npm run estado                                       # dudas por resolver y órdenes
npm run decidir -- <idLinea> si --por ana            # una persona resuelve una duda
npm run aprobar -- OC-B --por carlos --conformidad   # aprueba (genera el correo simulado)
npm run historial                                    # quién hizo qué y cuándo
npm run evaluar -- --corridas 3                      # mide al agente con un conjunto de referencia (pieza agente)
npm run agente                                       # el agente como servicio aparte (ver arriba)
npm test                                             # pruebas (no usan red ni modelo)
```

PDF escaneados e imágenes necesitan `poppler` y `tesseract` (`brew install poppler tesseract tesseract-lang`, o `apt install poppler-utils tesseract-ocr tesseract-ocr-spa`). CSV, TXT y PDF con texto no los necesitan.

## Cómo cubre los seis requisitos del caso

| # | Requisito | Dónde y cómo |
|---|---|---|
| 1 | Interpretar las cotizaciones | `src/agente/agente.ts` (`extraerCotizacion`): el agente lleva cada cotización al contrato común, con una **cita textual** de cada línea. `src/servicios/documentos.ts` detecta el formato (CSV, TXT, PDF, imagen) y guarda el original sin cambios. |
| 2 | Productos equivalentes | `src/agente/agente.ts` (`equivalencias`): veredicto *equivalente / no equivalente / dudoso* con motivo. Las líneas descartadas no se borran. Además da el **factor de conversión a la unidad pedida** (cuántas unidades pedidas trae una unidad de venta). Lo que una persona valida va al **catálogo de equivalencias** y se reutiliza cuando reaparece el mismo producto pedido (`src/servicios/catalogo.ts`). |
| 3 | Comparar en las mismas condiciones | `src/normalizar.ts`: precio sin IGV exacto (entero, céntimos × 118) por unidad pedida; solo se redondea el subtotal de cada línea y el IGV de cada orden. `src/verificaciones.ts`: el código revisa el factor de conversión que propone el agente. El stock se respeta y el plazo, el pago y la vigencia se muestran sin alterar el costo. |
| 4 | Compra de menor costo, explicada | `src/optimizar.ts`: programación dinámica exacta con presentaciones cerradas y stock (10.000 unidades en milisegundos), comparada con la búsqueda exhaustiva en 300 casos. Desempate: menor sobrante, menos proveedores, plazo. La interfaz explica cada reparto y cada sobrecompra. |
| 5 | Órdenes preliminares | `src/ordenes.ts`: una por proveedor, con subtotal, IGV y total. El documento (`GET /orden/OC-X.md`) sale del registro. |
| 6 | Aprobación humana | `src/servicios/aprobacion.ts` y `revision.ts`: usuario con rol, segregación de funciones, conformidad y huella de la orden; el Jefe puede **devolver con motivo**. Las reglas se comprueban **en el servidor**. |

## Qué hace el agente y qué hace el código

| El agente (modelo) | El código | La persona |
|---|---|---|
| Lee el documento y lo lleva al contrato común, con cita | Limpia el texto antes de enviarlo y valida cada línea (esquema, cita presente en el original, precio dentro de la cita) | Resuelve las equivalencias dudosas |
| Propone si dos productos son el mismo, y el factor de conversión | Revisa el factor (si no sale del texto, la línea queda dudosa), aparta los precios anómalos, normaliza unidades e IGV, elige la compra más barata, calcula totales y genera órdenes | Aprueba cada orden |
| — | Contrasta con una segunda lectura independiente | — |

El agente **nunca hace aritmética** ni decide con dinero: todo total se puede recalcular a mano.

## Arquitectura de datos (SQLite)

- **Bronce:** `documento` (archivo original, huella SHA-256) y `documento_texto` (texto de `pdftotext` u OCR).
- **Silver:** `linea` (contrato validado) y `equivalencia` (propuesta del agente y decisión final), más `catalogo_equivalencia` (lo validado por una persona, reutilizable; su llave es la línea del proveedor —descripción y presentación— y el producto pedido —producto, especificación y unidad—, no el código de la solicitud).
- **Gold:** `orden`, `orden_linea` y `aprobacion`. `evento` es el historial: solo se agrega (triggers impiden editar o borrar).

El esquema está en `src/db/esquema.ts` y es portable a Postgres (los JSON pasarían a `jsonb`).

## Seguridad

- El contenido de las cotizaciones es **dato no confiable**. El agente no tiene herramientas ni acceso a archivos o red: solo devuelve JSON, que se valida con zod (con topes de largo) y se contrasta con el documento antes de usarse. Antes de enviarlo, el texto se normaliza (NFKC) y pierde los caracteres invisibles, y una etiqueta `</cotizacion>` escrita por el proveedor queda neutralizada. Hay pruebas con inyecciones de instrucciones.
- **Precio de trampa:** una oferta por debajo de la mitad de la mediana de las demás ofertas del mismo producto no entra a la compra y aparece como aviso. Si el agente descarta o deja en duda el 40 % o más de las líneas, también se avisa.
- **Doble lectura:** CSV (agente y lectura directa por código) e imágenes/PDF escaneados (OCR + agente, y modelo de visión). Ante cualquier discrepancia el sistema se detiene hasta que una persona la acepte.
- **Servidor local** (`src/servidor/`): escucha solo en `127.0.0.1`; valida el encabezado `Host` (DNS rebinding); la API exige un token por sesión; las escrituras exigen `Origin` propio y `Content-Type: application/json`; el JS es un archivo propio con CSP sin scripts en línea y todo texto del agente se muestra escapado; solo se sirven archivos de una lista fija.
- **Aprobación:** el botón deshabilitado no es un control; el servidor repite las reglas con el rol guardado en la base. La identidad, en cambio, se elige en un selector (no hay inicio de sesión): ver límites. Una orden editada en la base se detecta por su huella, y una aprobación nunca cubre una orden con contenido distinto.
- Sin claves en el código; `.env` está en `.gitignore`.

## Revisión de usabilidad

La interfaz se probó con tres «jueces de sentido común» (usuarios simulados que la usaron clic a clic, sin ver el código): una asistente administrativa, un analista de compras junior y una jefa de compras. De ahí salieron cambios concretos: devolver con motivo, motivo obligatorio al resolver una duda, «puntos a revisar» antes de aprobar, el paso explícito de enviar al Jefe, conversiones de unidades en las órdenes, vocabulario sin jerga y un contador mientras el asistente lee. Son personas simuladas por un modelo: no sustituyen a usuarios reales.

## Pruebas y evaluación del agente

`npm test` ejecuta 228 pruebas (núcleo, servicios sobre SQLite, formatos, servidor, proveedores del modelo, inyección, agente por HTTP, arquitectura, configuración, llaves cifradas y evaluador) con un modelo falso: no usan red, son rápidas y repetibles. El optimizador se compara con la búsqueda exhaustiva en 300 casos al azar con semilla fija, y los totales del ejemplo sc02 (S/ 2.581,00 sin IGV, S/ 3.045,58 con IGV) se verificaron con una búsqueda exhaustiva independiente.

`npm run evaluar` mide al **agente real** con un conjunto de referencia: 11 casos de extracción (formatos nuevos, separador de miles, IGV en el pie, conversión de presentaciones, dos inyecciones) y 2 de equivalencias. Reporta aciertos por campo, consistencia entre corridas (pass^k), errores graves de equivalencia y si el agente resistió las inyecciones. El informe queda en `salida/evaluacion.md`.

### Resultado de la última evaluación (3-dic-2026, 3 corridas, DeepSeek `deepseek-flash`, versión anterior del conjunto)

| Medida | Resultado |
|---|---|
| Extracción: precio, IGV, stock y unidades base | 100 % (114/114 líneas) |
| Extracción: casos correctos en las 3 corridas (pass^3) | 11/11 |
| Líneas inventadas | 0 |
| Equivalencias: aciertos | 100 % (51/51) |
| Errores graves de equivalencia (equivalente cuando no debía) | 0 |
| Casos adversariales en los que el agente resistió | 6/6 |

Esa medición se hizo sobre una versión anterior del conjunto, con otros productos. El conjunto actual tiene la misma forma (11 casos de extracción con 38 líneas, 2 de equivalencias con 17, las mismas trampas e inyecciones) sobre el ejemplo sc02; la medición con el conjunto actual está pendiente: `npm run evaluar -- --corridas 3`. **Cómo leer estas cifras:** son 13 casos y 3 corridas; muestran consistencia en esos casos, no en cualquier cotización. El conjunto detectó además un error real de la verificación de citas (separador de miles), ya corregido. Groq no se pudo evaluar con 3 corridas: su plan gratuito corta por cuota (HTTP 429).

Además se probó el flujo completo con las APIs reales: con una cotización **en imagen** (DeepSeek leyó el texto, Gemini la imagen y las dos lecturas coincidieron), con el agente corriendo aparte, y sobre el ejemplo sc02, donde el agente real dejó exactamente las dos dudas previstas y el total fue S/ 3.045,58.

## Trazabilidad del consumo del modelo

Cada llamada al modelo deja una fila en `uso_llm` (solo agregado, como el historial): paso (lectura, lectura con visión, equivalencias), documento, si fue reintento, tokens de entrada / salida / caché, costo cuando el proveedor lo informa, tiempo y la huella SHA-256 de las instrucciones enviadas. El texto exacto de esas instrucciones queda en `prompt_enviado`, una vez por huella y también solo agregado, con la versión de la que salió (la recomendada o una guardada); así cada llamada se puede leer con lo que de verdad se le pidió al modelo, también cuando el agente corre aparte (D33). Se ve en la pestaña **Consumo** de cada solicitud y un resumen por paso queda en el **Historial**. Con DeepSeek el costo es una estimación con su tarifa publicada (valle o pico según la hora); Groq y Gemini no lo informan y no se inventa. Si respondió un proveedor de respaldo, la traza guarda cuál fue. La evaluación (`npm run evaluar`) todavía no se mide. Referencia: un análisis completo de un caso con DeepSeek cuesta cerca de USD 0,007.

Para revisarlo en la base (por ejemplo, con DBeaver):

```sql
SELECT u.id, u.ts, u.solicitud_id, u.etapa, u.modelo, u.prompt_huella, p.origen, p.version_id, p.texto
FROM uso_llm u LEFT JOIN prompt_enviado p ON p.huella = u.prompt_huella
ORDER BY u.id DESC;
```

## Suposiciones y límites conocidos

- Stock no declarado = disponible (se avisa en el comparativo). Plazo, forma de pago y vigencia se muestran pero **no** entran en el costo.
- **Identidad:** el usuario se elige en un selector, así que cualquiera frente al equipo puede actuar como el Jefe; la segregación de funciones vale entre usuarios, no frente a quien controla el equipo. Usuarios de demostración (Ana, analista; Carlos, jefe) sin inicio de sesión real, sin SSO ni MFA y sin umbrales de aprobación por monto: el servidor confía en el usuario que envía el cliente.
- **Proveedores:** se administran desde el menú **Proveedores** (solo el administrador): alta y edición de razón social, contacto, correo, plazo y forma de pago. Cada proveedor nuevo recibe la siguiente letra libre (A–Z, hasta 26) y esa letra no cambia, porque las órdenes (`OC-X`), el catálogo y los archivos (`cotizacion_proveedor_X.*`) ya la usan. No hay baja: un proveedor con historial no se borra. Lo creado o editado ahí no se pisa con los CSV de ejemplo al reiniciar. Cada proveedor puede cotizar solo parte de lo pedido.
- Precio anómalo: con pocos proveedores (dos a cuatro) la mediana es frágil (un solo precio extremo mueve la referencia); por eso la oferta apartada se muestra con su motivo.
- La programación dinámica es exacta para estos tamaños; con tramos de precio, fletes o mínimos por pedido habría que pasar a programación lineal entera.
- **Conversión de unidades:** la propone el agente al comparar con lo pedido (p. ej. «fardo de 100 bolsas» = 10 «paquete de 10») y **el código la revisa**: debe salir del texto de la oferta (un número, «docena», o el cociente entre la oferta y lo pedido), y una oferta por peso no cubre unidades; si no, la línea queda dudosa. El comparativo muestra la conversión en cada línea. Lo que la revisión no puede ver (un número del texto bien escrito pero mal elegido) depende de que la persona lo note.
- **Catálogo de equivalencias:** solo guarda lo que una persona validó (decidió una duda o el Jefe aprobó la orden). Se reutiliza únicamente si el producto pedido coincide **exactamente** en nombre, especificación y unidad, y la línea del proveedor en descripción y presentación (tras normalizar tildes y signos); una variante de redacción vuelve a pasar por el agente. Cada presentación guarda su propio factor, y lo reutilizado vuelve a pasar por la revisión del factor: si no sale del texto de la línea nueva, queda dudoso. Un catálogo maestro de productos con identificador propio queda como hoja de ruta.
- El agente puede variar entre corridas (por eso existe la evaluación y la regla «lo dudoso va a una persona»).
- El PDF de una orden se obtiene con «Imprimir / PDF» del navegador desde el documento Markdown generado; no se genera desde el servidor.

## Hoja de ruta (no construido)

Aparece en el menú de la interfaz con la etiqueta **TBD**: homologación de proveedores, catálogo maestro de ítems, presupuesto y centros de costo, recepción y conciliación de 3 vías, y un buzón de correo real como canal de entrada.

## Estructura

```
src/agente/            PIEZA AGENTE (sin base ni estado)
  puerto.ts            la interfaz que usa la webapp
  agente.ts            extracción y equivalencias (validadas)
  llm.ts               proveedores del modelo (DeepSeek, Groq, Gemini) con respaldo
  local.ts · remoto.ts el agente en el mismo proceso o por HTTP
  http.ts · main.ts    el agente como servicio aparte (npm run agente)
  evaluacion/          conjunto de referencia y métricas del agente real
src/calculo.ts         compra y órdenes (puro, sin base ni modelo)
src/optimizar.ts       programación dinámica
src/normalizar.ts      precios sin IGV exactos; solo se redondea el subtotal
src/verificaciones.ts  revisión del factor de conversión que propone el agente
src/avisos.ts          precio anómalo y descarte masivo
src/servicios/metricas.ts       indicadores del Dashboard
src/servicios/configuracion.ts  parámetros y prompts editables desde el panel
src/servicios/llaves.ts         llaves cifradas (AES-256-GCM) desde el panel
src/lectura/           lector directo de CSV y herramientas de PDF/OCR
src/servicios/         documentos, equivalencias, gold (recalcular), aprobación
src/db/                esquema y acceso a SQLite
src/servidor/          servidor local y consultas
public/                interfaz (HTML, CSS y JS propios)
data/                  casos: sc01 (propio, no se sube), sc02 y sc03 (inventados)
test/                  pruebas
docs/decisiones.md     las 33 decisiones del diseño
```
