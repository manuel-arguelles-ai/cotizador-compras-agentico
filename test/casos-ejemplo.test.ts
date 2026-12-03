import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { abrir, todos } from "../src/db/db.js";
import { casosDeEjemplo, sembrarEjemplos } from "../src/servicios/base.js";
import { dirTemporal } from "./ayudas.js";

describe("casos de ejemplo por carpeta (data/scNN)", () => {
  it("el .gitignore excluye todo sc01 salvo su README (se comprueba siempre, haya o no git)", () => {
    const reglas = readFileSync(".gitignore", "utf8").split("\n").map((l) => l.trim());
    expect(reglas).toContain("data/sc01/*");
    expect(reglas).toContain("!data/sc01/README.md");
    // Ninguna regla posterior vuelve a incluir archivos de sc01, aparte del README.
    expect(reglas.filter((l) => l.startsWith("!") && l.includes("sc01"))).toEqual(["!data/sc01/README.md"]);
  });

  it.skipIf(!existsSync(".git"))("git solo sube el README de sc01: los archivos del caso propio nunca entran al repo", () => {
    // Lo que git ignora en sc01 (cualquier archivo salvo el README).
    const ignorado = (f: string) => { try { execFileSync("git", ["check-ignore", "-q", f]); return true; } catch { return false; } };
    expect(ignorado("data/sc01/solicitud_compra.csv")).toBe(true);
    expect(ignorado("data/sc01/cotizacion_proveedor_C.txt")).toBe(true);
    expect(ignorado("data/sc01/README.md")).toBe(false);
  });

  it("sc02 y sc03 son las solicitudes de ejemplo SC-002 y SC-003, con su título", () => {
    const datos = dirTemporal();
    for (const c of ["sc02", "sc03"]) cpSync(join("data", c), join(datos, c), { recursive: true });
    cpSync("data/sc01/README.md", join(datos, "sc01", "README.md"));
    expect(casosDeEjemplo(datos).map((c) => [c.id, c.titulo])).toEqual([["SC-002", "Limpieza y cafetería (ejemplo)"], ["SC-003", "Papelería (ejemplo)"]]);
  });

  it("si se copia un caso en sc01, aparece SC-001 y sus proveedores quedan vigentes", () => {
    const datos = dirTemporal();
    for (const c of ["sc02", "sc03"]) cpSync(join("data", c), join(datos, c), { recursive: true });
    cpSync("data/sc02", join(datos, "sc01"), { recursive: true });
    writeFileSync(join(datos, "sc01", "proveedores.csv"), "id,razon_social,contacto,correo,plazo_entrega,forma_pago\nA,Proveedor Uno S.A.C.,X,a@uno.example.com,24 horas,Contado\nB,Proveedor Dos S.A.C.,Y,b@dos.example.com,24 horas,Contado\nC,Proveedor Tres S.A.C.,Z,c@tres.example.com,24 horas,Contado\n");
    const db = abrir(":memory:");
    const ejemplos = sembrarEjemplos(db, datos);
    expect([...ejemplos.keys()]).toEqual(["SC-001", "SC-002", "SC-003"]);
    expect(todos<{ razon_social: string }>(db, "SELECT razon_social FROM proveedor ORDER BY id").map((p) => p.razon_social)).toEqual(["Proveedor Uno S.A.C.", "Proveedor Dos S.A.C.", "Proveedor Tres S.A.C."]);
    expect(todos<{ id: string }>(db, "SELECT id FROM solicitud ORDER BY id").map((s) => s.id)).toEqual(["SC-001", "SC-002", "SC-003"]);
  });

  it("sin ninguna carpeta de casos, no siembra solicitudes ni falla", () => {
    const db = abrir(":memory:");
    expect(sembrarEjemplos(db, dirTemporal()).size).toBe(0);
  });
});
