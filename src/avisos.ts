import { FACTOR_IGV } from "./normalizar.js";
import type { Equivalencia, Oferta } from "./tipos.js";

/** Aviso visible para quien revisa: no bloquea por sí mismo, pero pide mirar antes de aprobar. */
export interface Aviso { codigo: "precio_anomalo" | "descarte_masivo" | "respuesta_de_respaldo"; detalle: string }
export interface OfertaAnomala { oferta: Oferta; motivo: string }

const umbral = (nombre: string, porDefecto: number) => {
  const v = Number(process.env[nombre]);
  return Number.isFinite(v) && v > 0 && v <= 1 ? v : porDefecto;
};

/** Precio sin IGV por unidad PEDIDA, en soles (con decimales): lo que se compara entre ofertas. */
const porUnidad = (o: Oferta) => (o.precioNeto118 ?? o.precioNetoCents * FACTOR_IGV) / FACTOR_IGV / 100 / o.baseXVenta;
/** Punto decimal, como el resto de la interfaz (S/ 1,240.00); mínimo 2 y hasta 4 decimales (0.0012 no puede verse como 0.00). */
const mostrar = (x: number) => { const t = x.toFixed(4).replace(/0+$/, ""); const [e, d = ""] = t.split("."); return `${e}.${d.padEnd(2, "0")}`; };
const mediana = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

/**
 * Precio anómalo: una oferta cuyo precio por unidad pedida queda por debajo de UMBRAL_PRECIO_ANOMALO (0,5 por defecto)
 * veces la mediana de las DEMÁS ofertas equivalentes del mismo producto no entra a la compra y se lista con su motivo.
 * Es el control contra un precio de trampa que la cita literal no frena (el texto sí está en el documento).
 * Con una sola oferta no hay referencia y no se marca. Con 2 o 3 proveedores la mediana es frágil: por eso se lista.
 */
export function detectarAnomalas(ofertas: Oferta[]): { validas: Oferta[]; anomalas: OfertaAnomala[] } {
  const u = umbral("UMBRAL_PRECIO_ANOMALO", 0.5);
  const validas: Oferta[] = [], anomalas: OfertaAnomala[] = [];
  ofertas.forEach((o, i) => {
    const otras = ofertas.filter((x, j) => j !== i && x.codigoSolicitud === o.codigoSolicitud).map(porUnidad);
    const precio = porUnidad(o);
    if (otras.length > 0 && precio < u * mediana(otras)) {
      anomalas.push({ oferta: o, motivo: `S/ ${mostrar(precio)} por unidad sin IGV, por debajo del ${Math.round(u * 100)} % de la mediana de las demás ofertas (S/ ${mostrar(mediana(otras))})` });
    } else validas.push(o);
  });
  return { validas, anomalas };
}

/** Descarte masivo: si el agente dejó fuera (no equivalente o dudosa) UMBRAL_DESCARTE_MASIVO (0,4) o más de las líneas, se avisa. */
export function avisoDescarteMasivo(equiv: Equivalencia[]): string | null {
  if (equiv.length === 0) return null;
  const fuera = equiv.filter((e) => e.veredicto !== "equivalente").length;
  if (fuera / equiv.length < umbral("UMBRAL_DESCARTE_MASIVO", 0.4)) return null;
  return `El agente descartó o dejó en duda ${fuera} de ${equiv.length} líneas (${Math.round((100 * fuera) / equiv.length)} %). Revisa los descartes antes de aprobar: puede que haya leído mal las cotizaciones.`;
}
