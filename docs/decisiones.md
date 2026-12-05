# Decisiones

Cada decisión dice qué hice y por qué. Los comentarios del código las citan por su número (por ejemplo, «D25»).

| # | Decisión |
|---|---|
| [D01](#d01--lenguaje-y-forma) | TypeScript con Node; primero línea de comandos, después una web local sobre los mismos servicios |
| [D02](#d02--qué-hace-el-agente-y-qué-hace-el-código) | El agente interpreta; el código calcula; una persona aprueba |
| [D03](#d03--lectura-de-los-csv) | El agente lee los CSV y el código los lee también, para contrastar |
| [D04](#d04--contrato-común-y-validación) | JSON con esquema, cita textual verificada y tres intentos como máximo |
| [D05](#d05--equivalencias) | Tres veredictos: equivalente, no equivalente o dudoso, siempre con motivo |
| [D06](#d06--lo-dudoso) | Lo dudoso lo decide una persona, viendo su impacto |
| [D07](#d07--comparación-de-precios) | Precio sin IGV exacto, por unidad pedida; solo se redondea el subtotal |
| [D08](#d08--compra-de-menor-costo) | Programación dinámica exacta, con cajas cerradas y stock |
| [D09](#d09--stock-plazo-y-forma-de-pago) | Stock no declarado = disponible; el plazo, en horas, solo desempata |
| [D10](#d10--órdenes-preliminares) | Una orden por proveedor con compras, siempre en borrador |
| [D11](#d11--aprobación) | Aprobar deja registro, hora y huella; una orden cambiada pierde la aprobación |
| [D12](#d12--envío) | Envío simulado: un `.eml` y solo a dominios de prueba |
| [D13](#d13--proveedores-del-modelo-y-claves) | Proveedores en orden de respaldo; claves fuera del código |
| [D14](#d14--inyección-de-instrucciones) | El texto de un proveedor es un dato, nunca una instrucción |
| [D15](#d15--pruebas) | Pruebas sin red con un modelo falso; totales calculados a mano |
| [D16](#d16--evaluación-del-agente-real) | Un conjunto de referencia mide al agente real en varias corridas |
| [D17](#d17--plataforma) | Código propio, con el mismo diseño que tendría en una plataforma de agentes |
| [D18](#d18--capas-de-datos) | SQLite con capas bronce, silver y gold, portable a Postgres |
| [D19](#d19--formatos-de-entrada) | CSV, TXT, PDF e imagen; las imágenes se leen dos veces |
| [D20](#d20--catálogo-de-equivalencias) | Lo que valida una persona se reutiliza por producto y presentación, y se vuelve a verificar; nada se borra |
| [D21](#d21--interfaz) | La solicitud es el eje; flujo por etapas |
| [D22](#d22--hoja-de-ruta-visible) | Lo no construido se muestra plegado y marcado como pendiente |
| [D23](#d23--documento-de-la-orden) | Documento de la orden en Markdown, generado desde la base |
| [D24](#d24--seguridad-de-la-interfaz) | Servidor local con Host, Origin, token y CSP |
| [D25](#d25--quién-aprueba) | Solo el jefe aprueba y quien resolvió las dudas no aprueba esa compra |
| [D26](#d26--solicitudes-y-flujo-analista--jefe) | Solicitudes propias y flujo analista → jefe, con devolución |
| [D27](#d27--webapp-y-agente-separables) | La webapp y el agente se pueden desplegar en servidores distintos |
| [D28](#d28--datos-del-caso-fuera-del-repositorio) | Los datos de un caso real no se suben; los ejemplos son inventados |
| [D29](#d29--dashboard-de-la-solución-agéntica) | Un Dashboard para el admin con los indicadores de la solución agéntica |
| [D30](#d30--configuración-desde-el-panel-del-admin) | Parámetros y prompts se cambian desde el panel del admin, sin tocar código |
| [D31](#d31--llaves-cifradas-desde-el-panel) | Las llaves de los modelos se cargan desde el panel, cifradas y sin volver a mostrarse |
| [D32](#d32--instrucciones-del-asistente-en-9-componentes) | Las instrucciones del asistente se editan por componentes, con nota obligatoria y probadas antes de activarse |
| [D33](#d33--trazabilidad-de-prompts) | Cada llamada al modelo queda unida al texto exacto de sus instrucciones, y cada cambio de instrucciones queda en el historial |
| [D34](#d34--reutilización-del-catálogo-entre-proveedores-y-sin-bm25) | Pendiente: reutilizar texto idéntico entre proveedores solo con unidad y números exactos. BM25 descartado |
| [D35](#d35--módulo-de-proveedores) | Los proveedores se dan de alta y se editan desde el panel del admin, con letra automática A–Z que no cambia |

## D01 · Lenguaje y forma

Lo hice en TypeScript con Node: un solo lenguaje para la webapp y el agente, con el contrato de datos tipado y validado en los dos lados. Empecé por una línea de comandos, que muestra el flujo de las cotizaciones a las órdenes con poca superficie que romper. Con eso cerrado agregué una interfaz web local, con HTML y JavaScript propios y sin framework, sobre los mismos servicios: la línea de comandos sigue funcionando y las reglas viven en el servidor, no en la pantalla.

## D02 · Qué hace el agente y qué hace el código

El agente hace lo que es lenguaje: leer una cotización escrita de cualquier forma y decidir si dos descripciones son el mismo producto. Todo lo que es dinero lo hace el código: quitar el IGV, llevar todo a la misma unidad, elegir la compra más barata, los totales y las órdenes. Así cada número se puede recalcular a mano y el agente no puede equivocarse en una cuenta. Una persona aprueba al final.

## D03 · Lectura de los CSV

El agente lee las tres cotizaciones, incluidos los CSV. Para los CSV, el código además los lee directo y compara las dos lecturas: si no coinciden en un precio, una unidad o el stock, nada avanza hasta que una persona acepte la diferencia. Es una segunda lectura independiente que no depende del modelo.

## D04 · Contrato común y validación

Le pido al agente un JSON con un esquema fijo y, por cada línea, una cita copiada tal cual del documento. El código lo vuelve a validar con zod, comprueba que la cita esté en el original y que el precio aparezca dentro de la cita. Si algo falla, se le devuelve el error y se reintenta; al tercer intento se detiene. No confío en el JSON solo porque el modelo lo escribió.

## D05 · Equivalencias

El agente da uno de tres veredictos, equivalente, no equivalente o dudoso, con un motivo que cita la especificación. Dejé «dudoso» a propósito: cuando el documento no dice si una esponja trae espuma, el agente no adivina. El código comprueba que haya una respuesta por cada línea y que los productos existan en la solicitud.

## D06 · Lo dudoso

Cada duda se muestra con su impacto, que calcula el código: «no cambia el resultado» o «cambiaría el total a tanto». Aun así, la persona decide y escribe su motivo, que queda registrado y lo lee el jefe antes de aprobar. Mientras haya dudas, el comparativo dice que es provisional y no se puede aprobar. El código también deja dudosa una equivalencia cuyo factor de conversión no puede justificar con el texto (D07).

## D07 · Comparación de precios

Todo se compara por unidad pedida y sin IGV. El precio sin IGV lo guardo exacto, como un entero (céntimos por 118), y solo redondeo el subtotal de cada línea y el IGV de cada orden. Si redondeara el precio unitario, el error crecería con la cantidad: con 10.000 unidades a S/ 1,00 con IGV serían 25,42 soles de más, y hay una prueba para eso. El factor de conversión que propone el agente («caja de 10» = 10 paquetes) lo revisa el código: tiene que salir del texto de la oferta, como un número, «docena» o el cociente entre la oferta y lo pedido, y una oferta por peso no cubre unidades. Si no pasa, la línea queda dudosa.

## D08 · Compra de menor costo

Uso programación dinámica porque es exacta con cajas cerradas y stock limitado, y es corta como para explicarla y cambiarla. La tabla tiene una casilla por cada total de unidades y se llena oferta por oferta; 10.000 unidades se resuelven en milisegundos. Una prueba la compara con probar todas las combinaciones en 300 casos al azar. Divide la compra entre proveedores solo cuando sale más barato, y compra de más solo si es la opción más barata, y lo muestra. Si dos opciones cuestan lo mismo, gana la de menor sobrante, luego la de menos proveedores y luego la de menor plazo.

## D09 · Stock, plazo y forma de pago

Si un proveedor no declara stock, lo tomo como disponible y lo marco en la orden para que se confirme antes de aprobar. El plazo y la forma de pago no entran en el costo, porque busco el menor costo; el plazo solo desempata. Para desempatar, el plazo se lleva a horas: «Inmediato» o «mismo día» es 0, las horas cuentan como horas, los días ×24 y las semanas ×168, sin importar tildes ni mayúsculas; un plazo que no se entiende va al final. A igual plazo decide el id del proveedor, así el resultado no depende del orden en que llegan las ofertas. Si el crédito tuviera un valor en dinero, entraría como una columna más del costo.

## D10 · Órdenes preliminares

Genero una orden por cada proveedor que tenga compras, con subtotal, IGV y total. A un proveedor que no gana nada no se le genera una orden vacía. Todas nacen en borrador, pendientes de aprobación.

## D11 · Aprobación

Aprobar deja quién aprobó, la hora del servidor y la huella del contenido de la orden. El estado sale del registro de aprobaciones, no de un archivo que se pueda editar. Si la orden cambia, por ejemplo porque alguien decidió una duda, cambia su huella, la orden anterior queda sustituida y la nueva nace sin aprobar. Una aprobación nunca cubre un contenido distinto del que se aprobó.

## D12 · Envío

El envío es simulado: al aprobar se escribe un archivo `.eml` y no sale nada por la red. Además el código rechaza cualquier dirección que no termine en `.example.com`, por si alguien cambia un dato.

## D13 · Proveedores del modelo y claves

El modelo principal nunca queda solo. El texto lo lee DeepSeek; si falla, porque se quedó sin saldo, está caído o cortó por cuota, responde Groq, y si Groq también falla, Gemini. Las imágenes las lee Gemini y, si falla, la visión de Groq. Si no configuro nada, la cadena se arma sola con las claves que haya; el orden se cambia con variables de entorno, sin tocar código. Si respondió un respaldo, la interfaz lo avisa y la traza guarda qué modelo contestó. Si un proveedor de la lista no tiene llave, se salta con un aviso y el agente sigue con los demás; solo se detiene si ninguno tiene llave. Las claves viven en un `.env` que no se sube (en el repositorio solo está `.env.example`, sin valores) o se cargan cifradas desde el panel del administrador (D31).

## D14 · Inyección de instrucciones

El contenido de una cotización es un dato de un tercero, no una instrucción. El agente no tiene herramientas, no toca archivos ni red y solo devuelve JSON. Antes de mandarle el texto lo normalizo y le quito los caracteres invisibles, y si el proveedor escribe la etiqueta que cierra el bloque de datos, la neutralizo. Lo que devuelve se valida contra el documento, con topes de largo, y las decisiones con dinero las toma el código. Un precio de trampa, muy por debajo de las demás ofertas del mismo producto, no entra a la compra y se avisa. La etiqueta también se neutraliza en las líneas que se mandan a decidir equivalencias, porque las escribió el modelo a partir de un documento de un tercero; y las reglas editables de los prompts se revisan ya normalizadas, para que una variante en ancho completo o con caracteres invisibles no pase. Esto no hace imposible sesgar una equivalencia; por eso lo dudoso lo decide una persona.

## D15 · Pruebas

El núcleo se prueba sin modelo, con totales verificados por fuera: en el ejemplo sc02, S/ 2.581,00 sin IGV y S/ 3.045,58 con IGV, comprobados con una búsqueda exhaustiva independiente. El agente se prueba con un modelo falso al que le hago devolver respuestas malas: un precio inventado, una cita falsa, líneas omitidas, inyecciones. Las pruebas no usan red: son rápidas, repetibles y gratis. Una prueba de arquitectura cuida la frontera entre la webapp y el agente (D27).

## D16 · Evaluación del agente real

Las pruebas con un modelo falso dicen que el código hace lo que debe, pero no cuánto se equivoca el agente real. Para eso hay un conjunto de referencia: 11 casos de extracción, con formatos nuevos, separador de miles, IGV en el pie y dos inyecciones, y 2 de equivalencias. Lo corro varias veces y mido por campo. Con DeepSeek, en 3 corridas sobre una versión anterior del conjunto, acertó todo: 114 de 114 líneas, 51 de 51 equivalencias, ningún error grave y resistió las 6 inyecciones. El conjunto actual tiene la misma forma con otros productos, y su medición está pendiente. Son 13 casos: muestran consistencia en esos casos, no en cualquier cotización.

## D17 · Plataforma

Lo construí en código propio para poder probar y explicar cada pieza, y para que se ejecute con un comando. El diseño es el mismo que tendría en una plataforma de agentes con flujo de aprobación: el agente propone, el sistema calcula y una persona decide.

## D18 · Capas de datos

Separo tres capas en SQLite. Bronce guarda el archivo original sin cambios, con su huella. Silver guarda lo que el agente extrajo, ya validado, y las equivalencias. Gold guarda las órdenes y las aprobaciones. El historial y la traza del modelo solo admiten agregar: unos triggers impiden editar o borrar. Uso SQLite porque no hay que instalar nada, y el esquema pasa a Postgres sin cambios de fondo.

## D19 · Formatos de entrada

Un despachador detecta el formato por extensión y por contenido. CSV y TXT se leen directo y un PDF con texto se lee como texto. Un PDF escaneado o una foto se leen dos veces: con OCR más el agente de texto, y con un modelo de visión. Si las dos lecturas no coinciden en un precio o una cantidad, nada avanza hasta que una persona confirma. Lo probé con una cotización convertida en imagen: las dos lecturas coincidieron y el total fue el mismo.

## D20 · Catálogo de equivalencias

Lo que una persona valida, al decidir una duda o al aprobar una orden, pasa a un catálogo que se reutiliza en las cotizaciones siguientes, sin volver a preguntarle al modelo. Se reutiliza solo si el producto pedido coincide exactamente. La línea del proveedor se identifica por su descripción y su presentación: un mismo producto en «paquete» y en «caja de 10 paquetes» son dos entradas, cada una con su factor de conversión, y al aprobar se guarda la presentación que de verdad se compró. Lo que sale del catálogo pasa por la misma revisión del factor que lo que propone el agente: si el factor no se justifica con el texto de la línea nueva, la línea queda dudosa. Las líneas descartadas no se borran: quedan con su motivo y su origen.

## D21 · Interfaz

El eje de la interfaz es la solicitud de compra, no el correo del proveedor. El flujo va por etapas, de la carga a la aprobación, y en cada una se ve quién la hace: el agente, el sistema o una persona. Los colores dicen quién decidió cada equivalencia: el agente, el catálogo o una persona.

## D22 · Hoja de ruta visible

Lo que existe en una plataforma de compras y no construí se ve en un grupo plegado, en gris y marcado como pendiente, para ubicar este módulo dentro del proceso completo sin aparentar funciones que no existen. La lista va en el README.

## D23 · Documento de la orden

El documento de cada orden se genera desde la base con una plantilla Markdown y se imprime a PDF desde el navegador. Queda ligado a su estado, a quien la aprobó y a su huella.

## D24 · Seguridad de la interfaz

El servidor escucha solo en 127.0.0.1 y valida las cabeceras Host y Origin, exige un token por sesión y solo acepta peticiones JSON. Todo texto que viene del agente o de un proveedor se escapa antes de mostrarse, y la política de seguridad de contenido no permite scripts en línea. Las reglas de aprobar se exigen en el servidor, no solo en el botón.

## D25 · Quién aprueba

Solo el jefe de compras aprueba, y quien resolvió las equivalencias dudosas no puede aprobar la misma compra: lo comprueba el servidor con el rol guardado en la base, no la pantalla. Antes de aprobar se marca una conformidad que dice que la orden queda final. Lo que no tiene es inicio de sesión: el usuario se elige en un selector, así que cualquiera frente al equipo puede actuar como el jefe. Lo declaro como límite; el paso siguiente es un token por usuario o el inicio de sesión de la empresa. Pesa más desde que el administrador configura modelos, prompts y llaves desde el panel (D30, D31): por ahora lo dejo así a propósito, para la demostración, y el inicio de sesión es lo primero que va antes de usarlo con datos reales.

## D26 · Solicitudes y flujo analista → jefe

La interfaz parte de una lista de solicitudes y permite crear una nueva, a mano o desde un CSV. El analista resuelve las dudas y envía al jefe, que ve los puntos a revisar de cada orden y puede aprobar o devolver la solicitud con un motivo. Una barra de «siguiente paso» le dice a quien no conoce la herramienta qué hacer.

## D27 · Webapp y agente separables

El sistema tiene dos piezas: la **webapp**, que hace la ingesta de archivos, la base SQLite, el cálculo, la aprobación y la interfaz, y el **agente**, que habla con los modelos. El agente vive en `src/agente/`, no tiene base ni estado y no importa nada de la webapp: recibe texto o imágenes y devuelve JSON validado, junto con el registro de sus llamadas al modelo, que la webapp guarda en su traza. La webapp lo usa solo a través de una interfaz (`src/agente/puerto.ts`), y una prueba de arquitectura impide romper esa frontera. Sin configurar nada, el agente corre en el mismo proceso. Con `AGENTE_URL` y `AGENTE_TOKEN`, la webapp lo llama por HTTPS en otra máquina (`npm run agente`); el token no viaja sin cifrar fuera del equipo, salvo que lo autorice a propósito para una red privada. En ese caso, las claves de los modelos solo viven donde corre el agente, y los dos lados validan lo que reciben por la red. Si el agente ve imágenes depende de los modelos configurados donde corre: la webapp se lo pregunta a su `/salud` una vez y, antes de leer una imagen, comprueba esa capacidad; sin visión, la lectura se detiene con un mensaje claro, sin OCR y sin gastar ninguna llamada al modelo. Si `/salud` no responde, el error lo dice. Lo probé con modelos reales: el agente aparte, la webapp sin ninguna clave, y el mismo total.

## D28 · Datos del caso fuera del repositorio

Los archivos de un caso real no se suben. `data/sc01` está en el repositorio vacía, solo con un README, y git ignora todo lo que se copie ahí: si tiene archivos, aparece como la solicitud SC-001 y sus proveedores mandan. Los ejemplos que sí se suben, `data/sc02` y `data/sc03`, son inventados, con otros productos, otras cifras y una empresa y proveedores ficticios, pero con la misma forma: IGV incluido en un proveedor, venta solo por caja cerrada, stock que obliga a repartir, líneas no equivalentes y dudosas. Las pruebas, la evaluación y los documentos usan esos ejemplos, y una prueba comprueba que git nunca subiría un archivo de `sc01`.

## D29 · Dashboard de la solución agéntica

El administrador tiene un Dashboard con los indicadores que importan en una solución con un agente.
- **Autonomía:** qué parte de las equivalencias se resolvió sin intervención humana. Una duda pendiente no cuenta como resuelta por el agente.
- **Calidad:** dudas del agente, líneas que el código pasó a dudosa y lecturas con discrepancias.
- **Confiabilidad:** fallas, reintentos y cuántas veces respondió el respaldo.
- **Costo y tiempo:** tokens, costo estimado y tiempo por llamada, en mediana y p95.
- **Negocio:** compras propuestas y aprobadas, y el ahorro del optimizador frente a comprar cada producto entero al proveedor más barato que lo cubre solo.

Todo sale de lo que el sistema ya registra (equivalencias, traza del modelo, órdenes, aprobaciones e historial), sin contadores aparte que se puedan desalinear. También agrupa por modelo y por versión de prompt: la huella cambia si cambia el texto, así que se puede comparar una versión editada con la anterior (D30).

## D30 · Configuración desde el panel del admin

Lo que cambia seguido no debería exigir tocar código. El administrador tiene una sección de Configuración:
- **Parámetros:** el orden de respaldo de los modelos de texto y de visión, el modelo de cada proveedor, el tiempo máximo de Gemini y los umbrales de los avisos. Cada valor se valida antes de guardarse.
- **Prompts:** las reglas de lectura de cotizaciones y de equivalencias. Cada cambio queda como versión nueva con su huella, en un historial donde solo se agrega, y siempre se puede volver al original o a una versión anterior.

**Qué no se puede cambiar.** Las URL de los proveedores quedan fuera del panel: quien las cambie podría mandar las claves a otro servidor. Qué partes de cada prompt se editan y cuáles quedan fijas está en D32. Y las validaciones del código (esquema, citas, factor) corren igual con cualquier versión.

**Precedencia:** si una variable está fijada en el archivo `.env` del servidor, ese valor manda y el panel lo muestra bloqueado. Si no, rige el valor del panel, y si no hay ninguno, el valor por defecto. Los cambios rigen desde el siguiente análisis. Si el agente corre en otra máquina (D27), se configura allá.

## D31 · Llaves cifradas desde el panel

El administrador carga las llaves de DeepSeek, Groq y Gemini desde Configuración, sin entrar al servidor.
- **Cifrado:** se guardan en la base con AES-256-GCM. Cada llave lleva su propio vector aleatorio y su nombre como dato autenticado, así que un cifrado no se puede mover de una llave a otra, y si alguien altera la base, la llave simplemente no se aplica.
- **Clave maestra:** vive solo en el entorno del servidor (`CONFIG_CLAVE_MAESTRA`), nunca en la base. Una copia o un respaldo de la base no expone las llaves. Esto no protege si alguien controla el servidor entero, y lo declaro.
- **Nunca se muestran:** la API no devuelve una llave ni en claro ni cifrada. El panel solo dice si está configurada y sus últimos 4 caracteres, y los mensajes de error la reemplazan por `***`.
- **Probar:** un botón consulta la lista de modelos del proveedor, que no gasta tokens, para saber si la llave funciona antes de usarla.
- **Precedencia, como un coalesce:** la llave cargada en el panel manda; si no hay, rige la del `.env` del servidor. Así se cambia una llave sin entrar al servidor, y si se quita la del panel vuelve a regir la del `.env`, que queda de respaldo. Sin la clave maestra, el panel explica cómo habilitarlo y las llaves siguen en el `.env`.

## D32 · Instrucciones del asistente en 9 componentes

Cada prompt se arma con 9 componentes, en un orden fijo que pone primero lo estable: rol, objetivo, contexto, fuente, formato, paso a paso, ejemplos, delimitadores e iteración. Así el administrador encuentra qué cambiar sin leer un bloque de texto entero.
- **Qué se edita y qué no:** desde el panel se editan rol, objetivo, contexto, paso a paso, ejemplos e iteración. Fuente, formato y delimitadores los fija el sistema: ahí están la regla de que el texto del proveedor es un dato y no una instrucción, el esquema de la respuesta y la etiqueta que separa los datos. Ningún componente editable puede contener esa etiqueta, y al final va siempre un recordatorio fijo de la regla de datos.
- **Ejemplos inventados:** los ejemplos que trae el sistema usan productos que no están en el caso ni en la evaluación, para no enseñarle la respuesta al modelo.
- **Nota obligatoria:** cada versión nueva se guarda con una nota que explica el cambio. La huella sale del prompt completo, la misma que muestra el Dashboard (D29), y el historial deja comparar dos versiones línea por línea.
- **Probar antes de activar:** el botón «Probar» corre el borrador y la versión activa sobre el caso de ejemplo y marca si el borrador empeora: menos casos correctos, más errores graves o menos intentos de inyección resistidos. Activar sin probar, o con un resultado peor, pide confirmación. Si el agente corre en otra máquina (D27), la prueba se hace allá.
- **Orden de los modelos:** el respaldo de texto y de visión se ve como una lista que se reordena con subir y bajar, y se pueden agregar o quitar modelos. El panel avisa si un modelo no tiene llave o si la lista queda sin respaldo, y siempre se puede volver al orden automático.

## D33 · Trazabilidad de prompts

Con una huella sola no basta: si no está el texto, no se puede saber qué se le pidió al modelo. Por eso cada llamada queda unida al texto exacto de sus instrucciones.
- **Texto exacto:** la tabla `prompt_enviado` guarda una vez cada texto de sistema que se envió, con su huella, el paso y la fecha en que se envió por primera vez. Toda huella de `uso_llm` tiene ahí su texto. Solo se agrega: los triggers impiden editar o borrar, como en `uso_llm`.
- **Una sola huella:** es el SHA-256 del texto que se envía, recortado a 12 caracteres, y la calcula una sola función que usan el agente, el panel y el historial de versiones. La lectura cambia con la letra del proveedor y con la nota de imágenes, así que una versión produce varios textos. La huella que muestra el panel es la del texto de equivalencias o la de la lectura del proveedor A; los demás textos se enlazan a la misma versión por `version_id`.
- **De dónde salió:** al guardar un texto se reconoce si viene de la versión recomendada del código o de una versión guardada. Si el agente corre en otra máquina con otras instrucciones (D27), el texto se guarda igual, sin origen.
- **Agente remoto:** el texto viaja con cada llamada, con un tope de largo, y la webapp lo valida otra vez. Si el texto no corresponde a su huella, no se guarda; la llamada sí queda en `uso_llm`.
- **Cambios en el historial:** guardar una versión, activar otra o volver a la recomendada deja un evento con quién lo hizo, qué prompt, qué versión y su huella. `prompt_activo` solo dice qué rige hoy; el historial dice desde cuándo.

## D34 · Reutilización del catálogo entre proveedores y sin BM25

**Estado:** una parte descartada y otra pendiente; no hay cambios de código.

- **Se mantiene (D20):** primero texto exacto contra texto exacto y solo lo que no coincide pasa al modelo. La llave del catálogo incluye al proveedor.
- **Descartado: búsqueda por BM25 (u otra similitud de texto) para reutilizar o decidir equivalencias.** Mide solapamiento de palabras, y aquí lo que separa un equivalente de uno que no lo es son pocas palabras o números: 70 g y 75 g, «permanente» y «borrable», «caja de 10» y «paquete». Un falso positivo se convertiría en una compra equivocada. Además, con un catálogo de decenas de entradas sus estadísticas no sirven.
- **Pendiente (decidir cuando el catálogo crezca):** reutilizar una entrada de **otro proveedor** si la descripción normalizada, la unidad de venta y todos los números coinciden exactamente, marcándola en pantalla como «reutilizada de otro proveedor». Riesgo: dos proveedores pueden usar las mismas palabras para productos distintos. Antes de activarlo habría que agregar casos adversos a `npm run evaluar` y medir cuántas llamadas ahorra; el dashboard debería mostrar cuántas líneas se resuelven por catálogo y cuántas por modelo.

## D35 · Módulo de proveedores

Antes los proveedores salían solo del `proveedores.csv` de cada caso y el sistema asumía tres. Ahora el administrador los da de alta y los edita desde el menú **Proveedores**, sin tocar archivos.
- **Identificador:** una letra mayúscula (A–Z), asignada sola con la primera libre, hasta 26. No se puede elegir ni cambiar: la usan el código de orden `OC-X`, el catálogo de equivalencias, los archivos `_X.` y los prompts de lectura. Sigue siendo la única forma en que el agente conoce al proveedor (nunca ve su nombre).
- **Quién:** solo el administrador (igual que Empresa, D30 y D31); se vuelve a comprobar en el servidor. Quedan quién y cuándo lo tocó por última vez.
- **Validaciones:** razón social obligatoria y sin repetir (sin distinguir mayúsculas), correo con forma válida, plazo en un formato que el desempate por plazo entienda («48 horas», «3 días», «Inmediato»). La regla de seguridad de que solo se escriben correos `.example.com` sigue intacta: con otro dominio el proveedor se guarda, pero no se pueden aprobar sus órdenes.
- **Sin baja:** un proveedor con archivos, órdenes o catálogo no se borra (esas tablas son de solo agregado, D-19), y quitarlo del medio rompería el historial. Si algún día hace falta, se haría como «inactivo».
- **Los CSV de ejemplo no pisan lo editado:** al arrancar, un proveedor creado o editado en el módulo conserva sus datos; los que nunca se tocaron siguen sincronizándose con el CSV del caso.
- **Editar no rompe aprobaciones:** la huella de una orden depende del proveedor por su letra y de los importes, no de su nombre ni de su correo.
