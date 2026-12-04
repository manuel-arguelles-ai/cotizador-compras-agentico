import { ejecutar, enTransaccion, evento, todos, uno, type Db } from "../db/db.js";
import { comoAgente, type Agente, type Llm } from "../agente/index.js";
import type { ItemSolicitado, LineaCotizada } from "../tipos.js";
import { lineasDe } from "./documentos.js";
import { buscarEnCatalogo, guardarEnCatalogo } from "./catalogo.js";
import { conTraza } from "./uso.js";
import { recalcular } from "./gold.js";
import { verificarFactor } from "../verificaciones.js";

export { normalizar } from "./catalogo.js";

/**
 * Propone equivalencias. Primero reutiliza la matriz que una persona ya aprobó (sin llamar al modelo);
 * solo lo que no está en la matriz se consulta al agente.
 */
export async function proponerEquivalencias(db: Db, agenteOModelo: Agente | Llm, solicitudId: string): Promise<{ deMatriz: number; deAgente: number }> {
  const items = todos<ItemSolicitado>(db, "SELECT codigo, producto, especificacion, cantidad, unidad FROM solicitud_item WHERE solicitud_id=? ORDER BY codigo", solicitudId);
  const hechas = new Set(todos<{ linea_id: number }>(db, "SELECT linea_id FROM equivalencia").map((r) => r.linea_id));
  const pendientes = lineasDe(db, solicitudId).filter((l) => !hechas.has(l.id));

  let deMatriz = 0;
  const revisadas: string[] = [];
  const paraAgente: typeof pendientes = [];
  enTransaccion(db, () => {
    for (const l of pendientes) {
      // Solo se reutiliza si el PRODUCTO PEDIDO es el mismo (producto, especificación y unidad); el código de la solicitud no cuenta.
      const m = buscarEnCatalogo(db, l.proveedor, l.datos, items);
      if (!m) { paraAgente.push(l); continue; }
      const origen = `Catálogo: validada por ${m.nombre} el ${m.aprobadoEn.slice(0, 10)}${m.solicitudId ? ` en ${m.solicitudId}` : ""}`;
      // Lo reutilizado pasa por la misma revisión del factor que lo propuesto por el agente: si no se justifica con el texto de ESTA línea, queda dudosa.
      const item = items.find((i) => i.codigo === m.codigo);
      const duda = m.veredicto === "equivalente" && item ? verificarFactor(item, l.datos, m.factor ?? 0) : null;
      if (duda) revisadas.push(`«${l.datos.descripcion}»: ${duda}`);
      ejecutar(db, `INSERT INTO equivalencia(linea_id, codigo_solicitud, veredicto_agente, motivo_agente, origen, veredicto_final, motivo_humano, factor)
                    VALUES (?,?,?,?,?,?,?,?)`, l.id, m.codigo, m.veredicto,
        duda ? `Reutilizada del catálogo de equivalencias (${origen}) · Revisión del código: ${duda}` : "Reutilizada del catálogo de equivalencias", "matriz",
        duda ? "dudoso" : m.veredicto, duda ? null : origen, m.factor);
      deMatriz++;
    }
  });

  if (paraAgente.length > 0) {
    const agente = comoAgente(agenteOModelo);
    const propuestas = await conTraza(db, { solicitudId }, agente.proponerEquivalencias(items, paraAgente.map((l) => l.datos)));
    enTransaccion(db, () => {
      const revisadasAgente: string[] = [];
      for (const e of propuestas) {
        const l = paraAgente[e.indice_linea]!;
        // El código revisa el factor de conversión del agente; si no se puede justificar con el texto, la línea queda dudosa.
        const item = items.find((i) => i.codigo === e.codigo_solicitud);
        const duda = e.veredicto === "equivalente" && item ? verificarFactor(item, l.datos, e.unidades_pedidas_por_unidad_venta ?? 0) : null;
        if (duda) revisadasAgente.push(`«${l.datos.descripcion}»: ${duda}`);
        ejecutar(db, `INSERT INTO equivalencia(linea_id, codigo_solicitud, veredicto_agente, motivo_agente, origen, veredicto_final, factor)
                      VALUES (?,?,?,?,?,?,?)`, l.id, e.codigo_solicitud, e.veredicto, duda ? `${e.motivo} · Revisión del código: ${duda}` : e.motivo, "agente",
          duda ? "dudoso" : e.veredicto, e.unidades_pedidas_por_unidad_venta ?? null);
      }
      const n = (v: string) => propuestas.filter((e) => e.veredicto === v).length;
      evento(db, { solicitud: solicitudId, actor: "agente", paso: "equivalencias", detalle: `Equivalencias propuestas (modelo ${comoAgente(agenteOModelo).nombre}): ${n("equivalente")} equivalentes, ${n("no_equivalente")} no equivalentes, ${n("dudoso")} dudosas` });
      if (revisadasAgente.length) evento(db, { solicitud: solicitudId, actor: "codigo", paso: "equivalencias", detalle: `El código pasó a dudosa(s) ${revisadasAgente.length} equivalencia(s) por su factor de conversión: ${revisadasAgente.join(" | ")}` });
    });
  }
  if (deMatriz > 0) evento(db, { solicitud: solicitudId, actor: "codigo", paso: "equivalencias", detalle: `${deMatriz} equivalencia(s) reutilizada(s) del catálogo de equivalencias, sin consultar al agente` });
  if (revisadas.length) evento(db, { solicitud: solicitudId, actor: "codigo", paso: "equivalencias", detalle: `El código pasó a dudosa(s) ${revisadas.length} equivalencia(s) del catálogo por su factor de conversión: ${revisadas.join(" | ")}` });
  recalcular(db, solicitudId);
  return { deMatriz, deAgente: paraAgente.length };
}

export interface DecisionEquivalencia {
  solicitudId: string; lineaId: number; veredicto: "equivalente" | "no_equivalente";
  usuarioId: string; motivo?: string; codigoSolicitud?: string;
}

/** Una persona decide una equivalencia (típicamente un «dudoso»). Queda en el catálogo de equivalencias y recalcula todo. */
export function decidirEquivalencia(db: Db, d: DecisionEquivalencia): void {
  const usuario = uno<{ id: string; nombre: string }>(db, "SELECT id, nombre FROM usuario WHERE id=?", d.usuarioId);
  if (!usuario) throw new Error(`Usuario desconocido: ${d.usuarioId}`);
  const fila = uno<{ proveedor_id: string; datos: string; codigo_solicitud: string | null; solicitud_id: string; veredicto_final: string; factor: number | null }>(
    db, `SELECT d.proveedor_id, l.datos, e.codigo_solicitud, d.solicitud_id, e.veredicto_final, e.factor FROM linea l
         JOIN documento d ON d.id=l.documento_id JOIN equivalencia e ON e.linea_id=l.id WHERE l.id=?`, d.lineaId);
  if (!fila || fila.solicitud_id !== d.solicitudId) throw new Error(`La línea ${d.lineaId} no pertenece a la solicitud ${d.solicitudId} o no tiene equivalencia propuesta`);
  // Resolver una duda exige un motivo propio: es lo que el Jefe lee antes de aprobar.
  if (fila.veredicto_final === "dudoso" && (d.motivo ?? "").trim().length < 5) throw new Error("Escribe el motivo de tu decisión (al menos unas palabras): es lo que verá el Jefe al aprobar");
  const codigo = d.codigoSolicitud ?? fila.codigo_solicitud;
  if (!codigo) throw new Error("La línea no tiene un producto de la solicitud asociado: indica `codigoSolicitud`");
  if (!uno(db, "SELECT 1 FROM solicitud_item WHERE solicitud_id=? AND codigo=?", d.solicitudId, codigo)) throw new Error(`El código ${codigo} no está en la solicitud`);

  const desc = (JSON.parse(fila.datos) as LineaCotizada).descripcion;
  const ahora = new Date().toISOString();
  enTransaccion(db, () => {
    ejecutar(db, "UPDATE equivalencia SET codigo_solicitud=?, veredicto_final=?, decidido_por=?, decidido_en=?, motivo_humano=? WHERE linea_id=?",
      codigo, d.veredicto, usuario.id, ahora, d.motivo ?? null, d.lineaId);
    guardarEnCatalogo(db, { solicitudId: d.solicitudId, codigo, proveedorId: fila.proveedor_id, linea: JSON.parse(fila.datos) as LineaCotizada,
      veredicto: d.veredicto, factor: d.veredicto === "equivalente" ? fila.factor : null, usuarioId: usuario.id, cuando: ahora, pisar: true });
    evento(db, { solicitud: d.solicitudId, actor: "persona", usuario: usuario.id, paso: "equivalencias",
      detalle: `${usuario.nombre} marcó «${desc}» como ${d.veredicto === "equivalente" ? "equivalente" : "no equivalente"} de ${codigo}${d.motivo ? ` · ${d.motivo}` : ""}` });
  });
  recalcular(db, d.solicitudId);
}
