/**
 * Qué variables de entorno puso el panel del administrador (parámetros y llaves) y cuáles vienen del servidor (.env o
 * el sistema). Lo que fija el servidor manda: el panel nunca lo pisa (D30, D31).
 */
const puestasPorPanel = new Set<string>();

export const definidaEnEntorno = (clave: string): boolean => Boolean(process.env[clave]?.trim()) && !puestasPorPanel.has(clave);

/** Deja vigente un valor del panel, o lo quita si ya no está (sin tocar lo que fijó el servidor). */
export function ponerDesdePanel(clave: string, valor: string | undefined): void {
  if (definidaEnEntorno(clave)) return;
  if (valor) { process.env[clave] = valor; puestasPorPanel.add(clave); }
  else if (puestasPorPanel.has(clave)) { delete process.env[clave]; puestasPorPanel.delete(clave); }
}
