import type { Db } from "./db/db.js";
import { calcularCompra } from "./calculo.js";
import { soles } from "./normalizar.js";
import { cargarContexto, estadoSolicitud } from "./servicios/gold.js";
import { lineasComprador, obtenerComprador } from "./servicios/comprador.js";

/** Informe en Markdown generado solo desde la base: las cifras salen del registro, no de un modelo. */
export function construirInforme(db: Db, solicitudId: string): string {
  const c = cargarContexto(db, solicitudId);
  const lineas = c.lineas.map((l) => l.datos);
  const { ofertas, compras } = calcularCompra(c.items, lineas, c.equiv, c.proveedores);
  const estado = estadoSolicitud(db, solicitudId);
  const nombre = (id: string) => c.proveedores.find((p) => p.id === id)?.razon_social ?? id;
  const L: string[] = [`# Informe de compra · ${solicitudId} — ${obtenerComprador(db).razonSocial}`, ""];
  L.push(estado.provisional ? "> **PROVISIONAL**: hay equivalencias dudosas, líneas sin proponer o productos sin cobertura." : "> **DEFINITIVO**: no quedan dudas por resolver.", "");

  for (const it of c.items) {
    L.push(`## ${it.codigo} · ${it.producto} — ${it.cantidad} ${it.unidad} (${it.especificacion})`, "");
    L.push(`| Proveedor | Línea cotizada | ¿Equivalente? | S/ sin IGV por ${it.unidad} | Stock | Motivo |`, "|---|---|---|---|---|---|");
    c.equiv.forEach((e, i) => {
      if (e.codigo_solicitud !== it.codigo) return;
      const l = lineas[i]!;
      const o = ofertas.find((x) => x.descripcion === l.descripcion && x.proveedor === l.proveedor && x.codigoSolicitud === it.codigo);
      const unit = o ? soles(Math.round(o.precioNetoCents / o.baseXVenta)) : "—";
      L.push(`| ${nombre(l.proveedor)} | ${l.descripcion} (${l.unidad_venta}) | ${e.veredicto === "equivalente" ? "Sí" : e.veredicto === "no_equivalente" ? "No" : "Por decidir"} | ${unit} | ${l.stock ?? "no declarado"} | ${e.motivo} |`);
    });
    L.push("", "**Compra propuesta:**", "");
    const delItem = compras.filter((x) => x.codigoSolicitud === it.codigo);
    for (const x of delItem) L.push(`- ${nombre(x.proveedor)}: ${x.cantidadVenta} × ${x.unidadVenta} a ${soles(x.precioNetoCents)} = ${soles(x.subtotalCents)} (cubre ${x.cantidadBase} ${it.unidad})`);
    const cubierto = delItem.reduce((a, x) => a + x.cantidadBase, 0);
    if (cubierto > it.cantidad) L.push(`- ⚠️ Sobrecompra de ${cubierto - it.cantidad} ${it.unidad}: es la combinación más barata (presentaciones cerradas).`);
    if (delItem.length === 0) L.push("- ⛔ Sin oferta equivalente: no se compra.");
    L.push("");
  }

  if (estado.dudas.length) {
    L.push("## Dudas por resolver", "");
    for (const d of estado.dudas) L.push(`- Línea ${d.lineaId} · ${nombre(d.proveedor)} · ${d.descripcion}: ${d.impacto}.`);
    L.push("");
  }
  L.push("## Órdenes de compra", "");
  for (const o of estado.ordenes) {
    L.push(`### ${o.numero} · ${o.proveedor.razon_social} — ${o.proveedor.plazo_entrega}, ${o.proveedor.forma_pago}`, "");
    L.push("| Producto | Cant. | Unidad | P. unit. | Subtotal |", "|---|---|---|---|---|");
    for (const l of o.lineas) L.push(`| ${l.descripcion} | ${l.cantidadVenta} | ${l.unidadVenta} | ${soles(l.precioNetoCents)} | ${soles(l.subtotalCents)} |`);
    L.push("", `Subtotal ${soles(o.subtotalCents)} · IGV 18% ${soles(o.igvCents)} · **Total ${soles(o.totalCents)}** — ${o.aprobada ? `APROBADA por ${o.aprobada.por}` : "PRELIMINAR · pendiente de aprobación"} · huella ${o.huella.slice(0, 12)}…`, "");
  }
  L.push(`**Total general: ${soles(estado.totalCents)}**`);
  return L.join("\n");
}

/** Documento de UNA orden, en Markdown, generado solo desde el registro (decisión D23). Convertible a PDF con cualquier herramienta. */
export function ordenMarkdown(db: Db, solicitudId: string, codigo: string): string | null {
  const o = estadoSolicitud(db, solicitudId).ordenes.find((x) => x.codigo === codigo);
  if (!o) return null;
  const L = [
    `# Orden de compra N.º ${o.numero} — ${o.aprobada ? "APROBADA" : "PRELIMINAR (no es final)"}`, "",
    `**Comprador:** ${lineasComprador(obtenerComprador(db)).join(" · ")}`, "",
    `**Proveedor:** ${o.proveedor.razon_social} · Contacto: ${o.proveedor.contacto} (${o.proveedor.correo})`,
    `**Entrega:** ${o.proveedor.plazo_entrega} · **Pago:** ${o.proveedor.forma_pago}`, "",
    "| Producto | Cant. | Unidad | P. unit. (sin IGV) | Subtotal |", "|---|---|---|---|---|",
    ...o.lineas.map((l) => `| ${l.descripcion} | ${l.cantidadVenta} | ${l.unidadVenta} | ${soles(l.precioNetoCents)} | ${soles(l.subtotalCents)} |`), "",
    `Subtotal ${soles(o.subtotalCents)} · IGV 18 % ${soles(o.igvCents)} · **Total ${soles(o.totalCents)}**`, "",
    `**Huella:** \`${o.huella}\``,
    o.aprobada ? `**Aprobada por:** ${o.aprobada.por} el ${o.aprobada.en}` : "**Estado:** pendiente de aprobación humana",
  ];
  return L.join("\n");
}
