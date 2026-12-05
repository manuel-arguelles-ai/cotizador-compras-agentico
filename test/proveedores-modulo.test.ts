import { describe, expect, it } from "vitest";
import { abrir, uno } from "../src/db/db.js";
import { LineaCotizadaSchema, PROVEEDOR_IDS } from "../src/tipos.js";
import { textosEnviables } from "../src/agente/prompts.js";
import { sembrar } from "../src/servicios/base.js";
import { actualizarProveedor, crearProveedor, listarProveedores, validarProveedor } from "../src/servicios/proveedores.js";

const NUEVO = { razon_social: "Importadora Andina S.A.C.", contacto: "Rosa Díaz", correo: "ventas@andina.example.com", plazo_entrega: "48 horas", forma_pago: "Contado" };
const base = () => { const db = abrir(":memory:"); sembrar(db, "data/sc02"); return db; };

describe("letras de proveedor (A–Z)", () => {
  it("admite cualquier letra mayúscula y rechaza lo demás", () => {
    expect(PROVEEDOR_IDS).toHaveLength(26);
    const l = { descripcion: "Papel", unidad_venta: "paquete", unidades_base_por_unidad_venta: 1, precio_publicado: 14.8, precio_incluye_igv: false, stock: 50, cita: "D-01,Papel,paquete,14.80,50" };
    for (const p of ["A", "D", "E", "Z"]) expect(LineaCotizadaSchema.safeParse({ ...l, proveedor: p }).success).toBe(true);
    for (const p of ["a", "AA", "1", ""]) expect(LineaCotizadaSchema.safeParse({ ...l, proveedor: p }).success).toBe(false);
  });
  it("hay texto de lectura (texto y visión) para cada letra", () => {
    const t = textosEnviables("extraccion");
    expect(t.filter((x) => x.etapa === "lectura")).toHaveLength(26);
    expect(t.filter((x) => x.etapa === "lectura-vision")).toHaveLength(26);
  });
});

describe("módulo de proveedores", () => {
  it("el administrador da de alta uno con la siguiente letra libre", () => {
    const db = base();
    const n0 = listarProveedores(db).length;
    const a = crearProveedor(db, NUEVO, "manuel");
    expect(a.id).toBe(String.fromCharCode(65 + n0));
    expect(a.actualizadoPor).toBe("Manuel Argüelles");
    expect(crearProveedor(db, { ...NUEVO, razon_social: "Otra S.A." }, "manuel").id).toBe(String.fromCharCode(66 + n0));
  });
  it("solo el administrador: analista y jefe no pueden", () => {
    const db = base();
    for (const u of ["ana", "carlos"]) expect(() => crearProveedor(db, NUEVO, u)).toThrow(/administrador/);
    expect(() => crearProveedor(db, NUEVO, "nadie")).toThrow(/desconocido/);
  });
  it("valida razón social, duplicados, correo y plazo", () => {
    const db = base();
    expect(validarProveedor(db, { ...NUEVO, razon_social: " " })[0]).toMatch(/razón social/);
    expect(validarProveedor(db, { ...NUEVO, razon_social: "abastos del norte s.a.c." })[0]).toMatch(/Ya existe/);
    expect(validarProveedor(db, { ...NUEVO, correo: "x" })[0]).toMatch(/correo/);
    expect(validarProveedor(db, { ...NUEVO, plazo_entrega: "pronto" })[0]).toMatch(/plazo/);
    expect(validarProveedor(db, { ...NUEVO, plazo_entrega: "" })).toEqual([]);
    expect(validarProveedor(db, NUEVO)).toEqual([]);
  });
  it("editar no cambia la letra y permite conservar la misma razón social", () => {
    const db = base();
    const p = crearProveedor(db, NUEVO, "manuel");
    const e = actualizarProveedor(db, p.id, { ...NUEVO, plazo_entrega: "24 horas" }, "manuel");
    expect(e.id).toBe(p.id); expect(e.plazo_entrega).toBe("24 horas");
    expect(() => actualizarProveedor(db, "Z", NUEVO, "manuel")).toThrow(/No existe/);
    expect(() => actualizarProveedor(db, p.id, NUEVO, "ana")).toThrow(/administrador/);
  });
  it("volver a sembrar no pisa lo creado ni lo editado en el módulo", () => {
    const db = base();
    const p = crearProveedor(db, NUEVO, "manuel");
    actualizarProveedor(db, "A", { razon_social: "Abastos del Norte (editado)", contacto: "X", correo: "a@a.example.com", plazo_entrega: "72 horas", forma_pago: "Contado" }, "manuel");
    sembrar(db, "data/sc02");
    expect(uno<{ razon_social: string }>(db, "SELECT razon_social FROM proveedor WHERE id=?", p.id)?.razon_social).toBe(NUEVO.razon_social);
    expect(uno<{ razon_social: string }>(db, "SELECT razon_social FROM proveedor WHERE id='A'")?.razon_social).toBe("Abastos del Norte (editado)");
  });
  it("los proveedores sembrados sin editar sí se actualizan desde el CSV", () => {
    const db = base();
    db.prepare("UPDATE proveedor SET razon_social='Cambiada a mano en SQL' WHERE id='A'").run();
    sembrar(db, "data/sc02");
    expect(uno<{ razon_social: string }>(db, "SELECT razon_social FROM proveedor WHERE id='A'")?.razon_social).toBe("Abastos del Norte S.A.C.");
  });
  it("con las 26 letras ocupadas, el siguiente alta se rechaza con un mensaje claro", () => {
    const db = base();
    for (let i = listarProveedores(db).length; i < 26; i++) crearProveedor(db, { ...NUEVO, razon_social: `Proveedor ${i}` }, "manuel");
    expect(listarProveedores(db)).toHaveLength(26);
    expect(() => crearProveedor(db, { ...NUEVO, razon_social: "Uno más" }, "manuel")).toThrow(/máximo/);
  });
});
