import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { abrir, todos, uno } from "../src/db/db.js";
import { construirInforme, ordenMarkdown } from "../src/informe.js";
import { esAdmin, guardarComprador, obtenerComprador, validarComprador } from "../src/servicios/comprador.js";
import { sembrar } from "../src/servicios/base.js";
import { dirTemporal, montar } from "./ayudas.js";

const DATOS = { razonSocial: "Distribuciones Altamira S.A.C.", ruc: "20123456789", direccion: "Av. Prueba 123, Lima", contacto: "Ana Soto", correo: "compras@altamira.example.com", telefono: "" };

describe("empresa compradora", () => {
  it("se siembra con datos ficticios de Lima (el nombre y el correo vienen del caso)", () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    const c = obtenerComprador(db);
    expect(c.razonSocial).toBe("Distribuciones Altamira S.A.C.");
    expect(c.ruc).toMatch(/^\d{11}$/); expect(c.direccion).toMatch(/Lima/);
    expect(validarComprador(c)).toEqual([]);
  });
  it("volver a sembrar no pisa lo que el administrador guardó", () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    guardarComprador(db, { ...DATOS, razonSocial: "Otra S.A.", ruc: "20999999999" }, "manuel");
    sembrar(db, "data/sc02");
    expect(obtenerComprador(db).razonSocial).toBe("Otra S.A."); expect(obtenerComprador(db).ruc).toBe("20999999999");
  });
  it("valida razón social, RUC de 11 dígitos y correo", () => {
    expect(validarComprador({ ...DATOS, razonSocial: " " })).toHaveLength(1);
    expect(validarComprador({ ...DATOS, ruc: "123" })[0]).toMatch(/11 dígitos/);
    expect(validarComprador({ ...DATOS, correo: "no-es-correo" })[0]).toMatch(/correo/);
    expect(validarComprador(DATOS)).toEqual([]);
  });
  it("solo el administrador guarda; deja constancia de quién y cuándo", () => {
    const db = abrir(":memory:"); sembrar(db, "data/sc02");
    expect(esAdmin(db, "manuel")).toBe(true); expect(esAdmin(db, "ana")).toBe(false); expect(esAdmin(db, "carlos")).toBe(false);
    for (const u of ["ana", "carlos"]) expect(() => guardarComprador(db, DATOS, u)).toThrow(/administrador/);
    expect(() => guardarComprador(db, DATOS, "nadie")).toThrow(/Usuario desconocido/);
    guardarComprador(db, DATOS, "manuel");
    const c = obtenerComprador(db);
    expect(c.ruc).toBe("20123456789"); expect(c.actualizadoPor).toBe("Manuel Argüelles"); expect(c.actualizadoEn).toBeTruthy();
    expect(() => guardarComprador(db, { ...DATOS, ruc: "1" }, "manuel")).toThrow(/RUC/);
    expect(obtenerComprador(db).ruc).toBe("20123456789"); // el rechazo no pisó lo guardado
  });
  it("una base anterior (sin rol admin) se migra al abrirla, sin perder usuarios ni referencias", () => {
    const archivo = join(dirTemporal(), "vieja.db");
    const vieja = new DatabaseSync(archivo);
    vieja.exec("PRAGMA foreign_keys = ON; CREATE TABLE usuario (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, rol TEXT NOT NULL CHECK (rol IN ('analista','jefe'))); INSERT INTO usuario VALUES ('ana','Ana Soto','analista');");
    expect(() => vieja.exec("INSERT INTO usuario VALUES ('m','M','admin')")).toThrow(); // la base vieja rechaza el rol
    vieja.close();
    const db = abrir(archivo);
    sembrar(db, "data/sc02");
    expect(esAdmin(db, "manuel")).toBe(true);
    expect(uno<{ nombre: string }>(db, "SELECT nombre FROM usuario WHERE id='ana'")?.nombre).toBe("Ana Soto");
    expect(todos(db, "PRAGMA foreign_key_check")).toEqual([]);
  });
  it("el documento de la orden y el informe toman los datos guardados", async () => {
    const { db } = await montar();
    guardarComprador(db, { ...DATOS, razonSocial: "Otra Empresa S.A." }, "manuel");
    const md = ordenMarkdown(db, "SC-001", "OC-B")!;
    expect(md).toMatch(/\*\*Comprador:\*\* Otra Empresa S\.A\. · RUC 20123456789 · Av\. Prueba 123, Lima/);
    expect(md).not.toMatch(/Distribuciones Altamira/);
    expect(construirInforme(db, "SC-001")).toMatch(/Otra Empresa S\.A\./);
  });
});
