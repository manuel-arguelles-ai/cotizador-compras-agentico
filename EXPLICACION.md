# Decisiones, uso de IA y limitaciones

El detalle de las 32 decisiones, cada una con su porqué, está en [`docs/decisiones.md`](docs/decisiones.md).

## Decisiones

**Reparto entre agente y código.** El agente hace lo que es lenguaje: leer una cotización y decidir si dos descripciones son el mismo producto. Todo lo que es dinero lo hace el código: quitar el IGV, pasar a la misma unidad, elegir la compra más barata, los totales y las órdenes. El precio sin IGV se guarda exacto y solo se redondea el subtotal de cada línea, así que cada cifra se puede recalcular a mano.

**Dos lecturas y una cita.** Cada línea que extrae el agente lleva una cita textual que el código busca en el documento. Un CSV se contrasta con una lectura directa por código, y una imagen se lee con OCR y con un modelo de visión. Si discrepan, nada avanza hasta que una persona lo acepte.

**Lo dudoso va a una persona.** El agente puede decir «dudoso», y el código también deja dudosa una equivalencia cuyo factor de conversión no sale del texto. Cada duda muestra su impacto, que calcula el código, y la persona decide con un motivo. Lo que una persona valida se reutiliza en las cotizaciones siguientes.

**Optimización exacta.** Programación dinámica con cajas cerradas y stock limitado, comparada con la búsqueda exhaustiva en 300 casos al azar. Un precio muy por debajo de los demás no entra a la compra y se avisa.

**Aprobación.** Solo el jefe de compras aprueba, quien resolvió las dudas no puede aprobar la misma compra, la orden queda con su huella y el servidor repite todas las reglas.

**Proveedores del modelo.** DeepSeek lee el texto; si falla responde Groq, y si Groq también falla, Gemini. Gemini lee las imágenes. Si respondió un respaldo, la interfaz lo avisa.

**Panel del administrador.** Un Dashboard con los indicadores de la solución (autonomía del agente, intervención humana, respaldos, costo y ahorro), y una Configuración para cambiar modelos, umbrales, reglas de los prompts (con versiones) y llaves cifradas sin tocar código. La regla de seguridad de los prompts y las URL de los proveedores no se editan.

**Webapp y agente separables.** La webapp (ingesta, base, cálculo, aprobación e interfaz) usa al agente solo por una interfaz. El agente no tiene base ni estado y puede correr en otra máquina con `npm run agente`; entonces las claves de los modelos solo viven ahí. Una prueba de arquitectura cuida esa frontera.

## Cómo usé la IA

Usé Claude Code para programar el prototipo, las pruebas y los mockups de la interfaz, y Codex para imágenes de referencia de la interfaz. Usé agentes simulados como «jueces» (usuarios, una jefa de compras, un desarrollador) sobre la interfaz, y una evaluación con el agente real: 13 casos en 3 corridas con DeepSeek, sin errores (sobre una versión anterior del conjunto; la nueva medición está pendiente). Lo que revisé y corregí:

- La primera instrucción de equivalencias hacía dudar al agente por la presentación (paquete x 4); la corregí porque esa conversión la calcula el código.
- La evaluación detectó que la verificación de la cita rechazaba precios con separador de miles; lo corregí.
- Para contrastar, hice una segunda implementación desde cero con especificación y pruebas primero. Al comparar las dos encontré cinco cosas que corregí aquí. El precio unitario se redondeaba antes de multiplicar, con 25 soles de error en 10.000 unidades. El optimizador tardaba 6 segundos con 2.000 unidades. Con DeepSeek, las imágenes no se podían leer. El código no revisaba el factor de conversión. Y había decisiones escritas que ya no coincidían con el código.
- No usé la API de citas del modelo porque no se combina con salida estructurada; verifico la cita en código.

## Limitaciones

No hay inicio de sesión: el usuario se elige en un selector, así que la segregación de funciones vale entre usuarios, no frente a quien controla el equipo. No hay límites por monto. El stock no declarado se asume disponible, y plazo, pago y vigencia se muestran pero no entran en el costo. Con dos o tres proveedores, la mediana que detecta precios anómalos es frágil. Groq, en su plan gratuito, corta por cuota. El agente puede variar entre corridas, y la evaluación son 13 casos. Los módulos marcados TBD en la interfaz no están construidos.
