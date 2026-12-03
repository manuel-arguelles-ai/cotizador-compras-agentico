import type { Equivalencia, LineaCotizada } from "../src/tipos.js";

/** Lo que un agente correcto debe extraer de los tres documentos del caso de ejemplo data/sc02 (verdad de referencia para las pruebas). */
export const lineas: LineaCotizada[] = [
  { proveedor: "A", descripcion: "Toalla interfoliada hoja doble paquete 150 hojas", unidad_venta: "paquete", unidades_base_por_unidad_venta: 1, precio_publicado: 6.8, precio_incluye_igv: false, stock: 600, cita: "TA-201,Toalla interfoliada hoja doble paquete 150 hojas,paquete,6.80,600" },
  { proveedor: "A", descripcion: "Toalla interfoliada hoja simple paquete 150 hojas", unidad_venta: "paquete", unidades_base_por_unidad_venta: 1, precio_publicado: 5.9, precio_incluye_igv: false, stock: 900, cita: "TA-202,Toalla interfoliada hoja simple paquete 150 hojas,paquete,5.90,900" },
  { proveedor: "A", descripcion: "Esponja fibra verde caja x24", unidad_venta: "caja x 24", unidades_base_por_unidad_venta: 24, precio_publicado: 27.6, precio_incluye_igv: false, stock: 30, cita: "ES-310,Esponja fibra verde caja x24,caja x 24,27.60,30" },
  { proveedor: "A", descripcion: "Papel higiénico jumbo 250 m hoja doble", unidad_venta: "rollo", unidades_base_por_unidad_venta: 1, precio_publicado: 9.4, precio_incluye_igv: false, stock: 300, cita: "PH-410,Papel higiénico jumbo 250 m hoja doble,rollo,9.40,300" },
  { proveedor: "A", descripcion: "Desinfectante concentrado lavanda galón 4 L", unidad_venta: "galón de 4 L", unidades_base_por_unidad_venta: 4, precio_publicado: 22, precio_incluye_igv: false, stock: 15, cita: "DS-520,Desinfectante concentrado lavanda galón 4 L,galón de 4 L,22.00,15" },
  { proveedor: "B", descripcion: "Toalla de papel interfoliada doble hoja", unidad_venta: "paquete 150 hojas", unidades_base_por_unidad_venta: 1, precio_publicado: 7.67, precio_incluye_igv: true, stock: 120, cita: "1;Toalla de papel interfoliada doble hoja;paquete 150 hojas;7,67;120" },
  { proveedor: "B", descripcion: "Esponja doble uso fibra verde con espuma 10 x 7 cm", unidad_venta: "paquete x 6", unidades_base_por_unidad_venta: 6, precio_publicado: 7.08, precio_incluye_igv: true, stock: 40, cita: "2;Esponja doble uso fibra verde con espuma 10 x 7 cm;paquete x 6;7,08;40" },
  { proveedor: "B", descripcion: "Esponja de acero inoxidable", unidad_venta: "paquete x 6", unidades_base_por_unidad_venta: 6, precio_publicado: 5.31, precio_incluye_igv: true, stock: 80, cita: "3;Esponja de acero inoxidable;paquete x 6;5,31;80" },
  { proveedor: "B", descripcion: "Papel higiénico jumbo hoja doble 250 m", unidad_venta: "rollo", unidades_base_por_unidad_venta: 1, precio_publicado: 10.62, precio_incluye_igv: true, stock: 100, cita: "4;Papel higiénico jumbo hoja doble 250 m;rollo;10,62;100" },
  { proveedor: "B", descripcion: "Desinfectante concentrado aroma lavanda", unidad_venta: "bidón 5 L", unidades_base_por_unidad_venta: 5, precio_publicado: 31.86, precio_incluye_igv: true, stock: 6, cita: "5;Desinfectante concentrado aroma lavanda;bidón 5 L;31,86;6" },
  { proveedor: "C", descripcion: "Toalla interfoliada de hoja doble", unidad_venta: "caja de 12 paquetes", unidades_base_por_unidad_venta: 12, precio_publicado: 79.2, precio_incluye_igv: false, stock: null, vigencia: "15 días", cita: "Toalla interfoliada de hoja doble: S/ 79.20 la caja de 12 paquetes (150 hojas cada paquete). Solo vendemos por caja cerrada." },
  { proveedor: "C", descripcion: "Esponjas de cocina doble uso, colores surtidos", unidad_venta: "docena", unidades_base_por_unidad_venta: 12, precio_publicado: 13.2, precio_incluye_igv: false, stock: null, vigencia: "15 días", cita: "Esponjas de cocina doble uso, colores surtidos: S/ 13.20 la docena." },
  { proveedor: "C", descripcion: "Papel higiénico jumbo de hoja doble, 250 m", unidad_venta: "rollo", unidades_base_por_unidad_venta: 1, precio_publicado: 8.7, precio_incluye_igv: false, stock: 50, vigencia: "15 días", cita: "Papel higiénico jumbo de hoja doble, 250 m: S/ 8.70 el rollo. Ojo: solo nos quedan 50 rollos." },
  { proveedor: "C", descripcion: "Desinfectante concentrado aroma lavanda", unidad_venta: "litro", unidades_base_por_unidad_venta: 1, precio_publicado: 5.2, precio_incluye_igv: false, stock: null, vigencia: "15 días", cita: "Desinfectante concentrado aroma lavanda: S/ 5.20 el litro, se vende por litro." },
];

// Las unidades pedidas por unidad de venta coinciden con lo que ya traía la línea: en el caso de ejemplo la unidad pedida es la unidad base.
const eq = (i: number, c: string | null, v: Equivalencia["veredicto"]): Equivalencia => ({ indice_linea: i, codigo_solicitud: c, veredicto: v, motivo: "fixture",
  unidades_pedidas_por_unidad_venta: v === "no_equivalente" ? null : lineas[i]!.unidades_base_por_unidad_venta });
export const equiv: Equivalencia[] = [
  eq(0, "SOL-001", "equivalente"), eq(1, "SOL-001", "no_equivalente"), eq(2, "SOL-002", "dudoso"), eq(3, "SOL-003", "equivalente"), eq(4, "SOL-004", "equivalente"),
  eq(5, "SOL-001", "equivalente"), eq(6, "SOL-002", "equivalente"), eq(7, "SOL-002", "no_equivalente"), eq(8, "SOL-003", "equivalente"), eq(9, "SOL-004", "equivalente"),
  eq(10, "SOL-001", "equivalente"), eq(11, "SOL-002", "dudoso"), eq(12, "SOL-003", "equivalente"), eq(13, "SOL-004", "equivalente"),
];
