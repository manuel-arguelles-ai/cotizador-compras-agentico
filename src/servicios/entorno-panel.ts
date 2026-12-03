/**
 * Qué variables de entorno puso el panel del administrador (parámetros y llaves) y cuáles vienen del servidor (.env o
 * el sistema). En los parámetros, lo que fija el servidor manda y el panel no lo pisa (D30). En las llaves es al revés,
 * como un coalesce: la del panel manda, y si no hay, rige la del servidor (D31).
 */
const puestasPorPanel = new Set<string>();

export const definidaEnEntorno = (clave: string): boolean => Boolean(process.env[clave]?.trim()) && !puestasPorPanel.has(clave);

/** Deja vigente un valor del panel, o lo quita si ya no está (sin tocar lo que fijó el servidor). */
export function ponerDesdePanel(clave: string, valor: string | undefined): void {
  if (definidaEnEntorno(clave)) return;
  if (valor) { process.env[clave] = valor; puestasPorPanel.add(clave); }
  else if (puestasPorPanel.has(clave)) { delete process.env[clave]; puestasPorPanel.delete(clave); }
}

/** Llaves del .env que una llave del panel tapó: vuelven a regir si el panel la quita (D31). */
const delServidor = new Map<string, string>();

/** La llave que trae el servidor (.env o sistema), aunque ahora rija la del panel. */
export const llaveDelServidor = (clave: string): string | undefined =>
  puestasPorPanel.has(clave) ? delServidor.get(clave) : process.env[clave]?.trim() || undefined;

/** Coalesce de una llave: la del panel si hay; si no, la del servidor; si no, ninguna. */
export function ponerLlaveDesdePanel(clave: string, valor: string | undefined): void {
  if (valor) {
    if (!puestasPorPanel.has(clave) && process.env[clave]?.trim()) delServidor.set(clave, process.env[clave]!);
    process.env[clave] = valor;
    puestasPorPanel.add(clave);
  } else if (puestasPorPanel.has(clave)) {
    const previa = delServidor.get(clave);
    if (previa) process.env[clave] = previa; else delete process.env[clave];
    puestasPorPanel.delete(clave);
    delServidor.delete(clave);
  }
}
