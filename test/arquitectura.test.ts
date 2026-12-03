import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { describe, expect, it } from "vitest";

/** Todas las importaciones relativas de cada archivo de src/, resueltas a rutas dentro de src/. */
function importaciones(): { archivo: string; destino: string }[] {
  const raiz = resolve("src");
  const archivos: string[] = [];
  const recorrer = (d: string) => readdirSync(d).forEach((f) => { const p = join(d, f); statSync(p).isDirectory() ? recorrer(p) : p.endsWith(".ts") && archivos.push(p); });
  recorrer(raiz);
  return archivos.flatMap((a) => [...readFileSync(a, "utf8").matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)].map((m) => ({
    archivo: relative(raiz, a), destino: relative(raiz, resolve(dirname(a), m[1]!)).replace(/\.js$/, ".ts"),
  })));
}
const enAgente = (r: string) => r.startsWith("agente/");

describe("arquitectura: la webapp y el agente se pueden separar en dos servidores", () => {
  const imps = importaciones();

  it("el agente no importa nada de la webapp (ni base, ni servicios, ni servidor): solo su carpeta y el contrato tipos.ts", () => {
    const malas = imps.filter((i) => enAgente(i.archivo) && !enAgente(i.destino) && i.destino !== "tipos.ts");
    expect(malas).toEqual([]);
  });

  it("la webapp solo entra al agente por su interfaz (agente/index.ts o agente/puerto.ts)", () => {
    const malas = imps.filter((i) => !enAgente(i.archivo) && enAgente(i.destino) && !["agente/index.ts", "agente/puerto.ts"].includes(i.destino));
    expect(malas).toEqual([]);
  });

  it("solo el agente habla con los proveedores de modelos", () => {
    const raiz = resolve("src");
    const fuera = imps.map((i) => i.archivo).filter((a, k, xs) => xs.indexOf(a) === k && !enAgente(a))
      .filter((a) => /@anthropic-ai\/sdk|api\.deepseek|api\.groq|generativelanguage/.test(readFileSync(join(raiz, a), "utf8")));
    expect(fuera).toEqual([]);
  });
});
