// Reportes de ventas y caja de un período, cada uno con su CSV. Funciones puras que reusan los documentos y las definiciones de
// `resumirPeriodo` (fuente única): la cifra del Tablero, la suma de las filas del reporte y la columna del CSV coinciden para el
// mismo período. Montos en centavos, siempre por moneda y sin convertir. Sin datos personales del cliente (ni `cliente`, ni
// `deudor`, ni teléfonos): los lectores no los copian y las filas no los tienen.
import type { MovimientoCaja } from './caja.js';
import { resumirDepositos, sumarPorTipo, tipoDeMovimiento, type MontoPorTipo, type ResumenDepositos } from './tipos-caja.js';
import type { CobroCredito } from './creditos.js';
import { aCsv, type CeldaCsv } from './csv.js';
import type { EstadoMulta, Multa } from './multas.js';
import { ErrorPos } from './errores.js';
import { enteroDe, leerTurno, ordenarMonedas, textoDe } from './lectura.js';
import { resumirPeriodo, type AnulacionPeriodo, type EntradaResumenPeriodo } from './resumen-periodo.js';
import { leerAnulacion } from './reporte.js';
import { MEDIOS_PAGO, MONEDA_ISO, ORDEN_MONEDAS_POR_OMISION, ORIGEN_WHATSAPP, type MedioPago, type MontosPorMoneda, type TurnoPos, type VentaPos } from './tipos.js';

type Datos = Readonly<Record<string, unknown>>;
const corrupto = (que: string): ErrorPos => new ErrorPos('dato-corrupto', `Documento inválido: ${que}`);
const esObjeto = (x: unknown): x is Datos => typeof x === 'object' && x !== null && !Array.isArray(x);
const monto = (centavos: number): CeldaCsv => ({ centavos });
const fechaUtc = (ms: number): string => new Date(ms).toISOString();
const MS_DIA = 86_400_000;

/** Rótulo de los reportes por categoría y marca: se agrupan con la categoría y la marca de HOY, no las de la fecha de la venta. */
export const NOTA_CATEGORIA_VIGENTE = 'según la categoría y marca vigentes';
export const SIN_CATEGORIA = 'Sin categoría';
export const SIN_MARCA = 'Sin marca';

const ordenDe = (monedas: readonly string[]): ((m: string) => number) => (m) => monedas.indexOf(m);
const textoOrden = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// ================================================================================================================
// Ventas por vendedor, caja, turno o moneda
// ================================================================================================================

export type AgrupacionVentas = 'vendedor' | 'caja' | 'turno' | 'moneda';

export interface FilaVentas {
  readonly clave: string;
  readonly moneda: string;
  /** Ventas creadas en el período. */
  readonly ventas: number;
  readonly bruto: number;
  readonly descuentos: number;
  readonly total: number;
  /** Ventas anuladas EN el período (por fecha de anulación), asignadas a la clave de la venta original. */
  readonly anulado: number;
  readonly neto: number;
}

export interface TotalVentas {
  readonly ventas: number;
  readonly bruto: number;
  readonly descuentos: number;
  readonly total: number;
  readonly anulado: number;
  readonly neto: number;
}

export interface ReporteVentas {
  readonly agrupacion: AgrupacionVentas;
  readonly monedas: readonly string[];
  readonly filas: readonly FilaVentas[];
  readonly totales: Readonly<Record<string, TotalVentas>>;
}

const claveDe = (v: VentaPos, a: AgrupacionVentas): string => (a === 'vendedor' ? v.cajeroUid : a === 'caja' ? v.cajaId : a === 'turno' ? v.turnoId : v.moneda);

export function reporteVentas(entrada: EntradaResumenPeriodo, agrupacion: AgrupacionVentas): ReporteVentas {
  const mapa = new Map<string, { clave: string; moneda: string; ventas: number; bruto: number; total: number; anulado: number }>();
  const de = (clave: string, moneda: string): { clave: string; moneda: string; ventas: number; bruto: number; total: number; anulado: number } => {
    const k = `${moneda}\u0000${clave}`;
    let x = mapa.get(k);
    if (x === undefined) {
      x = { clave, moneda, ventas: 0, bruto: 0, total: 0, anulado: 0 };
      mapa.set(k, x);
    }
    return x;
  };
  for (const v of entrada.ventasCreadas) {
    const x = de(claveDe(v, agrupacion), v.moneda);
    x.ventas += 1;
    x.bruto += v.subtotal;
    x.total += v.total;
  }
  for (const v of entrada.ventasAnuladas) de(claveDe(v, agrupacion), v.moneda).anulado += v.total;
  const monedas = ordenarMonedas([...mapa.values()].map((x) => x.moneda), entrada.declaradas ?? ORDEN_MONEDAS_POR_OMISION);
  const orden = ordenDe(monedas);
  const filas = [...mapa.values()]
    .sort((a, b) => orden(a.moneda) - orden(b.moneda) || textoOrden(a.clave, b.clave))
    .map((x): FilaVentas => ({ clave: x.clave, moneda: x.moneda, ventas: x.ventas, bruto: x.bruto, descuentos: x.bruto - x.total, total: x.total, anulado: x.anulado, neto: x.total - x.anulado }));
  const totales: Record<string, TotalVentas> = {};
  for (const f of filas) {
    const t = (totales[f.moneda] ??= { ventas: 0, bruto: 0, descuentos: 0, total: 0, anulado: 0, neto: 0 });
    totales[f.moneda] = { ventas: t.ventas + f.ventas, bruto: t.bruto + f.bruto, descuentos: t.descuentos + f.descuentos, total: t.total + f.total, anulado: t.anulado + f.anulado, neto: t.neto + f.neto };
  }
  return { agrupacion, monedas, filas, totales };
}

const ROTULO_AGRUPACION: Readonly<Record<AgrupacionVentas, string>> = { vendedor: 'Vendedor', caja: 'Caja', turno: 'Turno', moneda: 'Moneda' };

export function csvReporteVentas(r: ReporteVentas): string {
  return aCsv(
    [ROTULO_AGRUPACION[r.agrupacion], 'Moneda', 'Ventas', 'Venta bruta', 'Descuentos', 'Total vendido', 'Anulado', 'Neto'],
    r.filas.map((f) => [f.clave, f.moneda, f.ventas, monto(f.bruto), monto(f.descuentos), monto(f.total), monto(f.anulado), monto(f.neto)]),
  );
}

// ================================================================================================================
// Cobrado por medio
// ================================================================================================================

export interface FilaMedio {
  readonly clave: MedioPago;
  readonly moneda: string;
  readonly cobrado: number;
  /** Presente en las filas de pedidos de WhatsApp; sin él, la fila es de caja. */
  readonly origen?: typeof ORIGEN_WHATSAPP;
}

export interface ReporteMedios {
  readonly agrupacion: 'medio';
  readonly monedas: readonly string[];
  readonly filas: readonly FilaMedio[];
  readonly totales: Readonly<Record<string, { readonly cobrado: number }>>;
}

/** Cobrado por medio y moneda: sale de `resumirPeriodo` (la misma fórmula del Tablero y del arqueo). */
export function reporteMedios(entrada: EntradaResumenPeriodo): ReporteMedios {
  const resumen = resumirPeriodo(entrada);
  const filas: FilaMedio[] = [];
  const totales: Record<string, { cobrado: number }> = {};
  for (const m of resumen.monedas) {
    const c = resumen.porMoneda[m]?.cobradoPorMedio;
    let suma = 0;
    for (const medio of MEDIOS_PAGO) {
      const cobrado = c?.[medio] ?? 0;
      filas.push({ clave: medio, moneda: m, cobrado });
      suma += cobrado;
    }
    const w = resumen.porMoneda[m]?.whatsapp;
    if (w !== undefined) {
      for (const medio of ['efectivo', 'qr', 'transferencia'] as const) {
        filas.push({ clave: medio, moneda: m, cobrado: w[medio], origen: ORIGEN_WHATSAPP });
        suma += w[medio];
      }
    }
    totales[m] = { cobrado: suma };
  }
  return { agrupacion: 'medio', monedas: resumen.monedas, filas, totales };
}

export function csvReporteMedios(r: ReporteMedios): string {
  return aCsv(['Medio de pago', 'Moneda', 'Cobrado'], r.filas.map((f) => [f.origen === undefined ? f.clave : `${f.clave} (WhatsApp)`, f.moneda, monto(f.cobrado)]));
}

// ================================================================================================================
// Productos, categorías y marcas
// ================================================================================================================

export type AgrupacionProductos = 'producto' | 'categoria' | 'marca';
export type CatalogoReporte = Readonly<Record<string, { readonly categoria: string | null; readonly marca: string | null }>>;

export interface FilaProducto {
  readonly clave: string;
  /** Solo en el reporte por producto. */
  readonly productoId: string | null;
  readonly nombre: string;
  readonly moneda: string;
  /** Unidades vendidas menos las de ventas anuladas en el período. */
  readonly unidades: number;
  /** Importe neto de descuento: Σ por moneda == neto del resumen. */
  readonly importe: number;
}

export interface ReporteProductos {
  readonly agrupacion: AgrupacionProductos;
  readonly monedas: readonly string[];
  readonly filas: readonly FilaProducto[];
  readonly totales: Readonly<Record<string, { readonly unidades: number; readonly importe: number }>>;
  /** Presente en categoría y marca. */
  readonly nota?: string;
}

/**
 * Reparte `total` (entero, puede ser negativo) en proporción a `pesos` (enteros no negativos) con el método del mayor resto: la suma de
 * lo repartido es exactamente `total`. Si todos los pesos son 0, todo va a la primera posición.
 */
export function repartirEnCentavos(total: number, pesos: readonly number[]): number[] {
  if (pesos.length === 0) return [];
  const suma = pesos.reduce((s, p) => s + BigInt(p), 0n);
  if (suma === 0n) return pesos.map((_, i) => (i === 0 ? total : 0));
  const signo = total < 0 ? -1 : 1;
  const abs = BigInt(Math.abs(total));
  const partes = pesos.map((p, i) => ({ i, base: (abs * BigInt(p)) / suma, resto: (abs * BigInt(p)) % suma }));
  let faltan = Number(abs - partes.reduce((s, x) => s + x.base, 0n));
  for (const x of [...partes].sort((a, b) => (a.resto === b.resto ? a.i - b.i : a.resto > b.resto ? -1 : 1))) {
    if (faltan === 0) break;
    x.base += 1n;
    faltan -= 1;
  }
  return partes.map((x) => signo * Number(x.base));
}

interface ImporteLinea {
  readonly productoId: string;
  readonly nombre: string;
  readonly unidades: number;
  readonly importe: number;
}

/** Importe de cada línea de una venta: cantidad × precio unitario menos su parte del descuento; Σ importe == venta.total exacto. */
export function importesDeVenta(v: VentaPos): ImporteLinea[] {
  if (v.lineas.length === 0) return [{ productoId: '', nombre: 'Sin detalle de líneas', unidades: 0, importe: v.total }];
  const brutos = v.lineas.map((l) => l.cantidad * l.precioUnitario);
  const descuento = brutos.reduce((s, b) => s + b, 0) - v.total;
  const partes = repartirEnCentavos(descuento, brutos);
  return v.lineas.map((l, i) => ({ productoId: l.productoId, nombre: l.nombre, unidades: l.cantidad, importe: (brutos[i] ?? 0) - (partes[i] ?? 0) }));
}

export function reporteProductos(entrada: EntradaResumenPeriodo, agrupacion: AgrupacionProductos, catalogo?: CatalogoReporte): ReporteProductos {
  const mapa = new Map<string, { clave: string; productoId: string | null; nombre: string; moneda: string; unidades: number; importe: number }>();
  const claveYNombre = (l: ImporteLinea): { clave: string; nombre: string } => {
    if (agrupacion === 'producto') return { clave: l.productoId, nombre: l.nombre };
    const c = catalogo?.[l.productoId];
    const valor = agrupacion === 'categoria' ? c?.categoria : c?.marca;
    const clave = valor === undefined || valor === null || valor.trim() === '' ? (agrupacion === 'categoria' ? SIN_CATEGORIA : SIN_MARCA) : valor;
    return { clave, nombre: clave };
  };
  const sumar = (v: VentaPos, signo: 1 | -1): void => {
    for (const l of importesDeVenta(v)) {
      const { clave, nombre } = claveYNombre(l);
      const k = `${v.moneda}\u0000${clave}`;
      let x = mapa.get(k);
      if (x === undefined) {
        x = { clave, productoId: agrupacion === 'producto' ? l.productoId : null, nombre, moneda: v.moneda, unidades: 0, importe: 0 };
        mapa.set(k, x);
      }
      x.unidades += signo * l.unidades;
      x.importe += signo * l.importe;
    }
  };
  for (const v of entrada.ventasCreadas) sumar(v, 1);
  for (const v of entrada.ventasAnuladas) sumar(v, -1);
  const monedas = ordenarMonedas([...mapa.values()].map((x) => x.moneda), entrada.declaradas ?? ORDEN_MONEDAS_POR_OMISION);
  const orden = ordenDe(monedas);
  const filas = [...mapa.values()].sort((a, b) => orden(a.moneda) - orden(b.moneda) || b.importe - a.importe || textoOrden(a.clave, b.clave));
  const totales: Record<string, { unidades: number; importe: number }> = {};
  for (const f of filas) {
    const t = (totales[f.moneda] ??= { unidades: 0, importe: 0 });
    t.unidades += f.unidades;
    t.importe += f.importe;
  }
  return { agrupacion, monedas, filas, totales, ...(agrupacion === 'producto' ? {} : { nota: NOTA_CATEGORIA_VIGENTE }) };
}

export function csvReporteProductos(r: ReporteProductos): string {
  if (r.agrupacion === 'producto') {
    return aCsv(['Producto (código)', 'Producto', 'Moneda', 'Unidades', 'Importe'], r.filas.map((f) => [f.productoId, f.nombre, f.moneda, f.unidades, monto(f.importe)]));
  }
  const rotulo = r.agrupacion === 'categoria' ? 'Categoría' : 'Marca';
  return aCsv([`${rotulo} (${NOTA_CATEGORIA_VIGENTE})`, 'Moneda', 'Unidades', 'Importe'], r.filas.map((f) => [f.clave, f.moneda, f.unidades, monto(f.importe)]));
}

// ================================================================================================================
// Agrupaciones de ventas: un solo punto de entrada
// ================================================================================================================

export type AgrupacionReporte = AgrupacionVentas | 'medio' | AgrupacionProductos;
export const AGRUPACIONES_REPORTE: readonly AgrupacionReporte[] = ['vendedor', 'caja', 'turno', 'moneda', 'medio', 'producto', 'categoria', 'marca'];
export type ReporteAgrupado = ReporteVentas | ReporteMedios | ReporteProductos;

export function reporteAgrupado(entrada: EntradaResumenPeriodo, agrupacion: AgrupacionReporte, catalogo?: CatalogoReporte): ReporteAgrupado {
  if (agrupacion === 'medio') return reporteMedios(entrada);
  if (agrupacion === 'producto' || agrupacion === 'categoria' || agrupacion === 'marca') return reporteProductos(entrada, agrupacion, catalogo);
  return reporteVentas(entrada, agrupacion);
}

const esProductos = (r: ReporteAgrupado): r is ReporteProductos => r.agrupacion === 'producto' || r.agrupacion === 'categoria' || r.agrupacion === 'marca';

export function csvReporteAgrupado(r: ReporteAgrupado): string {
  if (r.agrupacion === 'medio') return csvReporteMedios(r as ReporteMedios);
  return esProductos(r) ? csvReporteProductos(r) : csvReporteVentas(r as ReporteVentas);
}

// ================================================================================================================
// Anulaciones
// ================================================================================================================

/** Anulación con el detalle que guarda el documento (`anulaciones/{ventaId}`). */
export interface AnulacionDetalle extends AnulacionPeriodo {
  readonly ventaId: string;
  readonly motivo: string;
  readonly motivoAprobador: string;
  readonly solicitadoPor: string;
  readonly aprobadoPor: string;
}

export function leerAnulacionDetalle(d: Datos | undefined): AnulacionDetalle {
  const base = leerAnulacion(d);
  const x = d as Datos;
  return {
    ...base, creadoEnMs: enteroDe(x, 'creadoEnMs'), ventaId: textoDe(x, 'ventaId'), motivo: typeof x['motivo'] === 'string' ? x['motivo'] : '',
    motivoAprobador: typeof x['motivoAprobador'] === 'string' ? x['motivoAprobador'] : '', solicitadoPor: textoDe(x, 'solicitadoPor'), aprobadoPor: textoDe(x, 'aprobadoPor'),
  };
}

export interface FilaAnulacion {
  readonly ventaId: string;
  /** `serie-número`; vacío si la venta no vino en la lectura. */
  readonly recibo: string;
  readonly moneda: string;
  readonly total: number;
  readonly motivo: string;
  readonly solicitadoPor: string;
  readonly aprobadoPor: string;
  readonly motivoAprobador: string;
  readonly creadoEnMs: number;
  readonly reembolsos: Readonly<Record<MedioPago, number>>;
  readonly creditoCancelado: number;
}

export interface ReporteAnulaciones {
  readonly monedas: readonly string[];
  readonly filas: readonly FilaAnulacion[];
  readonly totales: Readonly<Record<string, { readonly cantidad: number; readonly total: number }>>;
}

export function reporteAnulaciones(entrada: { readonly anulaciones: readonly AnulacionDetalle[]; readonly ventasAnuladas: readonly VentaPos[]; readonly declaradas?: readonly string[] }): ReporteAnulaciones {
  const ventas = new Map(entrada.ventasAnuladas.map((v) => [v.ventaId, v]));
  const filas = [...entrada.anulaciones]
    .sort((a, b) => a.creadoEnMs - b.creadoEnMs || textoOrden(a.ventaId, b.ventaId))
    .map((a): FilaAnulacion => {
      const v = ventas.get(a.ventaId);
      const reembolsos: Record<MedioPago, number> = { efectivo: 0, qr: 0, transferencia: 0, credito: 0 };
      for (const r of a.reembolsos) reembolsos[r.medio] += r.monto;
      return {
        ventaId: a.ventaId, recibo: v === undefined ? '' : `${v.serie}-${v.receiptNo}`, moneda: a.moneda,
        total: v?.total ?? a.reembolsos.reduce((s, r) => s + r.monto, 0) + a.creditoCancelado, motivo: a.motivo, solicitadoPor: a.solicitadoPor,
        aprobadoPor: a.aprobadoPor, motivoAprobador: a.motivoAprobador, creadoEnMs: a.creadoEnMs, reembolsos, creditoCancelado: a.creditoCancelado,
      };
    });
  const monedas = ordenarMonedas(filas.map((f) => f.moneda), entrada.declaradas ?? ORDEN_MONEDAS_POR_OMISION);
  const totales: Record<string, { cantidad: number; total: number }> = {};
  for (const m of monedas) {
    const de = filas.filter((f) => f.moneda === m);
    totales[m] = { cantidad: de.length, total: de.reduce((s, f) => s + f.total, 0) };
  }
  return { monedas, filas, totales };
}

export function csvReporteAnulaciones(r: ReporteAnulaciones): string {
  return aCsv(
    ['Fecha y hora (UTC)', 'Recibo', 'Moneda', 'Total anulado', 'Motivo', 'Solicitado por', 'Aprobado por', 'Motivo del aprobador', 'Devuelto en efectivo', 'Devuelto por QR', 'Devuelto por transferencia', 'Crédito cancelado'],
    r.filas.map((f) => [fechaUtc(f.creadoEnMs), f.recibo, f.moneda, monto(f.total), f.motivo, f.solicitadoPor, f.aprobadoPor, f.motivoAprobador, monto(f.reembolsos.efectivo), monto(f.reembolsos.qr), monto(f.reembolsos.transferencia), monto(f.creditoCancelado)]),
  );
}

// ================================================================================================================
// Descuentos
// ================================================================================================================

export interface FilaDescuento {
  readonly ventaId: string;
  readonly recibo: string;
  readonly cajeroUid: string;
  readonly moneda: string;
  readonly subtotal: number;
  /** subtotal − total: la misma definición del resumen. */
  readonly descuento: number;
  readonly motivo: string;
  /** `null` si el descuento estuvo dentro del tope del rol (sin aprobación). */
  readonly aprobadoPor: string | null;
  readonly estado: VentaPos['estado'];
  readonly creadoEnMs: number;
}

export interface ReporteDescuentos {
  readonly monedas: readonly string[];
  readonly filas: readonly FilaDescuento[];
  readonly totales: Readonly<Record<string, { readonly cantidad: number; readonly descuento: number }>>;
}

export function reporteDescuentos(ventasCreadas: readonly VentaPos[], declaradas: readonly string[] = ORDEN_MONEDAS_POR_OMISION): ReporteDescuentos {
  const filas = ventasCreadas
    .filter((v) => (v.descuento?.monto ?? 0) > 0)
    .sort((a, b) => a.creadoEnMs - b.creadoEnMs || textoOrden(a.ventaId, b.ventaId))
    .map((v): FilaDescuento => ({
      ventaId: v.ventaId, recibo: `${v.serie}-${v.receiptNo}`, cajeroUid: v.cajeroUid, moneda: v.moneda, subtotal: v.subtotal, descuento: v.subtotal - v.total,
      motivo: v.descuento?.motivo ?? '', aprobadoPor: v.descuento?.aprobadoPor ?? null, estado: v.estado, creadoEnMs: v.creadoEnMs,
    }));
  const monedas = ordenarMonedas(filas.map((f) => f.moneda), declaradas);
  const totales: Record<string, { cantidad: number; descuento: number }> = {};
  for (const m of monedas) {
    const de = filas.filter((f) => f.moneda === m);
    totales[m] = { cantidad: de.length, descuento: de.reduce((s, f) => s + f.descuento, 0) };
  }
  return { monedas, filas, totales };
}

export function csvReporteDescuentos(r: ReporteDescuentos): string {
  return aCsv(
    ['Fecha y hora (UTC)', 'Recibo', 'Vendedor', 'Moneda', 'Subtotal', 'Descuento', 'Motivo', 'Aprobado por', 'Estado de la venta'],
    r.filas.map((f) => [fechaUtc(f.creadoEnMs), f.recibo, f.cajeroUid, f.moneda, monto(f.subtotal), monto(f.descuento), f.motivo, f.aprobadoPor ?? 'Dentro del tope del rol', f.estado]),
  );
}

// ================================================================================================================
// Cierres de turno
// ================================================================================================================

export interface TurnoCerrado extends TurnoPos {
  readonly cerradoEnMs: number;
  readonly esperado: MontosPorMoneda;
  readonly contado: MontosPorMoneda;
  readonly diferencia: MontosPorMoneda;
}

function montosGuardados(x: unknown, que: string): MontosPorMoneda {
  if (x === undefined) return {};
  if (!esObjeto(x)) throw corrupto(que);
  const r: Record<string, number> = {};
  for (const [k, v] of Object.entries(x)) {
    if (!MONEDA_ISO.test(k)) throw corrupto(`${que}: moneda «${k}»`);
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw corrupto(`${que}.${k}`);
    r[k] = v;
  }
  return r;
}

/** Turno cerrado (`cerrado` o `cerrado_forzado`) con su arqueo guardado. */
export function leerTurnoCerrado(d: Datos | undefined, declaradas: readonly string[] = ORDEN_MONEDAS_POR_OMISION): TurnoCerrado {
  const t = leerTurno(d, declaradas);
  const x = d as Datos;
  if (t.estado === 'abierto') throw corrupto('el turno no está cerrado');
  return {
    ...t, cerradoEnMs: enteroDe(x, 'cerradoEnMs'), esperado: montosGuardados(x['esperado'], 'esperado'), contado: montosGuardados(x['contado'], 'contado'),
    diferencia: montosGuardados(x['diferencia'], 'diferencia'),
    ...(typeof x['cerradoPor'] === 'string' ? { cerradoPor: x['cerradoPor'] } : {}), ...(typeof x['motivoCierre'] === 'string' ? { motivoCierre: x['motivoCierre'] } : {}),
  };
}

export interface FilaCierre {
  readonly turnoId: string;
  readonly cajaId: string;
  readonly cajeroUid: string;
  readonly estado: 'cerrado' | 'cerrado_forzado';
  readonly abiertoEnMs: number;
  readonly cerradoEnMs: number;
  readonly moneda: string;
  readonly apertura: number;
  readonly esperado: number;
  readonly contado: number;
  /** Contado − esperado: faltante negativo, sobrante positivo. */
  readonly diferencia: number;
  readonly cerradoPor: string | null;
  readonly motivoCierre: string | null;
}

export interface TotalCierre {
  readonly turnos: number;
  /** Suma de las diferencias negativas (≤ 0). */
  readonly faltante: number;
  /** Suma de las diferencias positivas (≥ 0). */
  readonly sobrante: number;
  readonly diferencia: number;
}

export interface ReporteCierres {
  readonly monedas: readonly string[];
  readonly filas: readonly FilaCierre[];
  readonly totales: Readonly<Record<string, TotalCierre>>;
}

export function reporteCierres(turnos: readonly TurnoCerrado[], declaradas: readonly string[] = ORDEN_MONEDAS_POR_OMISION): ReporteCierres {
  const filas: FilaCierre[] = [];
  const todas = new Set<string>();
  const ordenados = [...turnos].sort((a, b) => a.cerradoEnMs - b.cerradoEnMs || textoOrden(a.turnoId, b.turnoId));
  for (const t of ordenados) {
    const monedas = ordenarMonedas([...Object.keys(t.apertura), ...Object.keys(t.esperado), ...Object.keys(t.contado), ...Object.keys(t.diferencia)], declaradas);
    for (const m of monedas) {
      todas.add(m);
      filas.push({
        turnoId: t.turnoId, cajaId: t.cajaId, cajeroUid: t.cajeroUid, estado: t.estado === 'cerrado_forzado' ? 'cerrado_forzado' : 'cerrado', abiertoEnMs: t.abiertoEnMs,
        cerradoEnMs: t.cerradoEnMs, moneda: m, apertura: t.apertura[m] ?? 0, esperado: t.esperado[m] ?? 0, contado: t.contado[m] ?? 0, diferencia: t.diferencia[m] ?? 0,
        cerradoPor: t.cerradoPor ?? null, motivoCierre: t.motivoCierre ?? null,
      });
    }
  }
  const monedas = ordenarMonedas(todas, declaradas);
  const totales: Record<string, TotalCierre> = {};
  for (const m of monedas) {
    const de = filas.filter((f) => f.moneda === m);
    totales[m] = {
      turnos: de.length, faltante: de.reduce((s, f) => s + Math.min(f.diferencia, 0), 0), sobrante: de.reduce((s, f) => s + Math.max(f.diferencia, 0), 0), diferencia: de.reduce((s, f) => s + f.diferencia, 0),
    };
  }
  return { monedas, filas, totales };
}

export function csvReporteCierres(r: ReporteCierres): string {
  return aCsv(
    ['Turno', 'Caja', 'Vendedor', 'Tipo de cierre', 'Abierto (UTC)', 'Cerrado (UTC)', 'Moneda', 'Apertura', 'Esperado', 'Contado', 'Diferencia', 'Cerrado por', 'Motivo del cierre'],
    r.filas.map((f) => [
      f.turnoId, f.cajaId, f.cajeroUid, f.estado === 'cerrado_forzado' ? 'Cierre forzado' : 'Cierre normal', fechaUtc(f.abiertoEnMs), fechaUtc(f.cerradoEnMs), f.moneda,
      monto(f.apertura), monto(f.esperado), monto(f.contado), monto(f.diferencia), f.cerradoPor, f.motivoCierre,
    ]),
  );
}

// ================================================================================================================
// Caja: ingresos, egresos y cobros de crédito
// ================================================================================================================

export type TipoMovimientoReporte = 'ingreso' | 'egreso' | 'cobro-credito';

export interface FilaCaja {
  /** Instante del movimiento, en milisegundos. */
  readonly fecha: number;
  readonly turnoId: string;
  readonly tipo: TipoMovimientoReporte;
  readonly moneda: string;
  readonly monto: number;
  /** Solo en los cobros de crédito. */
  readonly medio: MedioPago | null;
  readonly motivo: string;
  readonly comprobante: string | null;
  readonly registradoPor: string;
  /** Id del movimiento (para anular un depósito); `null` en los cobros de crédito. */
  readonly movimientoId: string | null;
  /** Tipo del catálogo; «Sin tipo» en los documentos anteriores. `null` en los cobros de crédito. */
  readonly categoriaId: string | null;
  readonly categoria: string | null;
  /** Solo en un depósito. */
  readonly banco: string | null;
  readonly estado: 'vigente' | 'anulado';
  /** Anulación (solo en un depósito anulado). */
  readonly anulacion: { readonly por: string; readonly motivo: string; readonly enMs: number; readonly efectoCaja: 'contramovimiento' | 'ninguno' } | null;
  /** Depósito que anula (en su contramovimiento), contramovimiento que lo anuló (en el depósito) o multa que salda (en su pago). */
  readonly referencia: string | null;
}

interface TotalTipo {
  readonly cantidad: number;
  readonly monto: number;
  readonly porTipo: Readonly<Record<string, MontoPorTipo>>;
}

export interface TotalCaja {
  readonly ingresos: TotalTipo;
  readonly egresos: TotalTipo;
  readonly cobrosCredito: { readonly cantidad: number; readonly monto: number };
  readonly depositos: ResumenDepositos;
}

export interface ReporteCaja {
  readonly monedas: readonly string[];
  readonly filas: readonly FilaCaja[];
  readonly totales: Readonly<Record<string, TotalCaja>>;
}

export function reporteCaja(entrada: { readonly movimientos: readonly MovimientoCaja[]; readonly cobros: readonly CobroCredito[]; readonly declaradas?: readonly string[] }): ReporteCaja {
  const filas: FilaCaja[] = [
    ...entrada.movimientos.map((m): FilaCaja => {
      const t = tipoDeMovimiento(m);
      return {
        fecha: m.creadoEnMs, turnoId: m.turnoId, tipo: m.tipo, moneda: m.moneda, monto: m.monto, medio: null, motivo: m.motivo, comprobante: m.comprobante ?? null, registradoPor: m.registradoPor,
        movimientoId: m.requestId, categoriaId: t.id, categoria: t.nombre, banco: m.banco ?? null, estado: m.anulacion !== undefined ? 'anulado' : 'vigente',
        anulacion: m.anulacion === undefined ? null : { por: m.anulacion.por, motivo: m.anulacion.motivo, enMs: m.anulacion.enMs, efectoCaja: m.anulacion.efectoCaja },
        referencia: m.anulaA ?? m.anulacion?.contramovimientoId ?? m.multaId ?? null,
      };
    }),
    ...entrada.cobros.map((c): FilaCaja => ({
      fecha: c.creadoEnMs, turnoId: c.turnoId, tipo: 'cobro-credito', moneda: c.moneda, monto: c.monto, medio: c.medio, motivo: '', comprobante: null, registradoPor: c.registradoPor,
      movimientoId: null, categoriaId: null, categoria: null, banco: null, estado: 'vigente', anulacion: null, referencia: null,
    })),
  ].sort((a, b) => a.fecha - b.fecha || textoOrden(a.tipo, b.tipo) || textoOrden(a.turnoId, b.turnoId) || a.monto - b.monto);
  const monedas = ordenarMonedas(filas.map((f) => f.moneda), entrada.declaradas ?? ORDEN_MONEDAS_POR_OMISION);
  const totales: Record<string, TotalCaja> = {};
  for (const m of monedas) {
    const suma = (tipo: TipoMovimientoReporte): { cantidad: number; monto: number } => {
      const de = filas.filter((f) => f.moneda === m && f.tipo === tipo);
      return { cantidad: de.length, monto: de.reduce((s, f) => s + f.monto, 0) };
    };
    const conTipo = (tipo: 'ingreso' | 'egreso'): TotalTipo => {
      const porTipo: Record<string, { nombre: string; cantidad: number; monto: number }> = {};
      for (const f of filas) if (f.moneda === m && f.tipo === tipo && f.categoriaId !== null) sumarPorTipo(porTipo, { categoriaId: f.categoriaId, categoriaNombre: f.categoria ?? undefined, monto: f.monto });
      return { ...suma(tipo), porTipo };
    };
    const depositos = filas.filter((f) => f.moneda === m && f.categoriaId !== null).map((f) => ({ tipo: f.tipo, categoriaId: f.categoriaId ?? undefined, monto: f.monto, ...(f.estado === 'anulado' ? { anulacion: true } : {}) }));
    totales[m] = { ingresos: conTipo('ingreso'), egresos: conTipo('egreso'), cobrosCredito: suma('cobro-credito'), depositos: resumirDepositos(depositos) };
  }
  return { monedas, filas, totales };
}

const ROTULO_TIPO_CAJA: Readonly<Record<TipoMovimientoReporte, string>> = { ingreso: 'Ingreso', egreso: 'Egreso', 'cobro-credito': 'Cobro de crédito' };

export function csvReporteCaja(r: ReporteCaja): string {
  return aCsv(
    ['Fecha y hora (UTC)', 'Turno', 'Tipo', 'Tipo de movimiento', 'Moneda', 'Monto', 'Medio', 'Banco', 'Motivo', 'Comprobante', 'Estado', 'Referencia', 'Registrado por'],
    r.filas.map((f) => [
      fechaUtc(f.fecha), f.turnoId, ROTULO_TIPO_CAJA[f.tipo], f.categoria, f.moneda, monto(f.monto), f.medio, f.banco, f.motivo, f.comprobante,
      f.estado === 'anulado' ? 'Anulado' : 'Vigente', f.referencia, f.registradoPor,
    ]),
  );
}

// ================================================================================================================
// Créditos pendientes
// ================================================================================================================

/** Crédito (`tenants/{t}/creditos/{ventaId}`) sin el nombre del deudor: el reporte no lo lleva. */
export interface CreditoReporte {
  readonly ventaId: string;
  readonly estado: string;
  readonly moneda: string;
  readonly monto: number;
  readonly cobrado: number;
  readonly saldo: number;
  /** `null`: los créditos anteriores al 04/11/2026 no guardan quién los otorgó. */
  readonly cajeroUid: string | null;
  readonly creadoEnMs: number;
}

export function leerCreditoReporte(d: Datos | undefined): CreditoReporte {
  if (!esObjeto(d)) throw corrupto('crédito');
  const moneda = d['moneda'];
  if (typeof moneda !== 'string' || !MONEDA_ISO.test(moneda)) throw corrupto('moneda del crédito');
  return {
    ventaId: textoDe(d, 'ventaId'), estado: textoDe(d, 'estado'), moneda, monto: enteroDe(d, 'monto'), cobrado: enteroDe(d, 'cobrado'), saldo: enteroDe(d, 'saldo'),
    cajeroUid: typeof d['cajeroUid'] === 'string' && d['cajeroUid'] !== '' ? d['cajeroUid'] : null, creadoEnMs: enteroDe(d, 'creadoEnMs'),
  };
}

export type TramoCredito = '0-30' | '31-60' | '61-90' | '>90';
export const TRAMOS_CREDITO: readonly TramoCredito[] = ['0-30', '31-60', '61-90', '>90'];
export const tramoDe = (dias: number): TramoCredito => (dias <= 30 ? '0-30' : dias <= 60 ? '31-60' : dias <= 90 ? '61-90' : '>90');

export interface FilaCredito {
  readonly ventaId: string;
  readonly moneda: string;
  readonly monto: number;
  readonly cobrado: number;
  readonly saldo: number;
  /** `null`: los créditos anteriores al 04/11/2026 no guardan quién los otorgó. */
  readonly cajeroUid: string | null;
  readonly creadoEnMs: number;
  /** Días completos desde que se otorgó (no negativo). */
  readonly diasDeAntiguedad: number;
  readonly tramo: TramoCredito;
}

export interface ReporteCreditos {
  readonly monedas: readonly string[];
  readonly filas: readonly FilaCredito[];
  /** Por moneda: saldo y cantidad por tramo de antigüedad, más el total. */
  readonly totales: Readonly<Record<string, { readonly cantidad: number; readonly saldo: number; readonly tramos: Readonly<Record<TramoCredito, { readonly cantidad: number; readonly saldo: number }>> }>>;
}

export function reporteCreditos(creditos: readonly CreditoReporte[], ahoraMs: number, declaradas: readonly string[] = ORDEN_MONEDAS_POR_OMISION): ReporteCreditos {
  const filas = creditos
    .filter((c) => c.estado === 'pendiente' && c.saldo > 0)
    .sort((a, b) => a.creadoEnMs - b.creadoEnMs || textoOrden(a.ventaId, b.ventaId))
    .map((c): FilaCredito => {
      const dias = Math.max(0, Math.floor((ahoraMs - c.creadoEnMs) / MS_DIA));
      return { ventaId: c.ventaId, moneda: c.moneda, monto: c.monto, cobrado: c.cobrado, saldo: c.saldo, cajeroUid: c.cajeroUid, creadoEnMs: c.creadoEnMs, diasDeAntiguedad: dias, tramo: tramoDe(dias) };
    });
  const monedas = ordenarMonedas(filas.map((f) => f.moneda), declaradas);
  const totales: Record<string, { cantidad: number; saldo: number; tramos: Record<TramoCredito, { cantidad: number; saldo: number }> }> = {};
  for (const m of monedas) {
    const tramos: Record<TramoCredito, { cantidad: number; saldo: number }> = { '0-30': { cantidad: 0, saldo: 0 }, '31-60': { cantidad: 0, saldo: 0 }, '61-90': { cantidad: 0, saldo: 0 }, '>90': { cantidad: 0, saldo: 0 } };
    let cantidad = 0;
    let saldo = 0;
    for (const f of filas) {
      if (f.moneda !== m) continue;
      tramos[f.tramo].cantidad += 1;
      tramos[f.tramo].saldo += f.saldo;
      cantidad += 1;
      saldo += f.saldo;
    }
    totales[m] = { cantidad, saldo, tramos };
  }
  return { monedas, filas, totales };
}

export function csvReporteCreditos(r: ReporteCreditos): string {
  return aCsv(
    ['Venta', 'Moneda', 'Monto del crédito', 'Cobrado', 'Saldo', 'Vendedor', 'Otorgado (UTC)', 'Días de antigüedad', 'Tramo (días)'],
    r.filas.map((f) => [f.ventaId, f.moneda, monto(f.monto), monto(f.cobrado), monto(f.saldo), f.cajeroUid ?? '', fechaUtc(f.creadoEnMs), f.diasDeAntiguedad, f.tramo]),
  );
}

// ================================================================================================================
// Multas (por fecha de imposición, con el estado vigente)
// ================================================================================================================

export interface FilaMulta {
  readonly multaId: string;
  /** Instante en que se impuso, en milisegundos (el período se mide por él). */
  readonly fecha: number;
  readonly vendedorUid: string;
  readonly moneda: string;
  readonly monto: number;
  readonly motivo: string;
  readonly estado: EstadoMulta;
  readonly impuestaPor: string;
  /** Cuándo se pagó o se anuló, según el estado vigente; `null` si sigue pendiente. */
  readonly pagadaEnMs: number | null;
  readonly anuladaEnMs: number | null;
}

export interface CantidadMontoMulta {
  readonly cantidad: number;
  readonly monto: number;
}

/** Totales de un vendedor en una moneda: lo impuesto en el período y cómo está hoy. `impuestas` = pagadas + pendientes + anuladas. */
export interface TotalMultasVendedor {
  readonly vendedorUid: string;
  readonly moneda: string;
  readonly impuestas: CantidadMontoMulta;
  readonly pagadas: CantidadMontoMulta;
  readonly pendientes: CantidadMontoMulta;
  readonly anuladas: CantidadMontoMulta;
}

export interface ReporteMultas {
  readonly monedas: readonly string[];
  readonly filas: readonly FilaMulta[];
  readonly totales: readonly TotalMultasVendedor[];
}

/** Reporte de las multas impuestas en el período (el borde las lee por `creadoEnMs`), con su estado vigente. */
export function reporteMultas(multas: readonly Multa[], declaradas: readonly string[] = ORDEN_MONEDAS_POR_OMISION): ReporteMultas {
  const filas = multas
    .map((m): FilaMulta => ({
      multaId: m.multaId, fecha: m.creadoEnMs, vendedorUid: m.vendedorUid, moneda: m.moneda, monto: m.monto, motivo: m.motivo, estado: m.estado, impuestaPor: m.impuestaPor,
      pagadaEnMs: m.pago?.enMs ?? null, anuladaEnMs: m.anulacion?.enMs ?? null,
    }))
    .sort((a, b) => a.fecha - b.fecha || textoOrden(a.multaId, b.multaId));
  const monedas = ordenarMonedas(filas.map((f) => f.moneda), declaradas);
  const indice = ordenDe(monedas);
  const vendedores = [...new Set(filas.map((f) => f.vendedorUid))].sort(textoOrden);
  const totales: TotalMultasVendedor[] = [];
  for (const moneda of monedas) {
    for (const vendedorUid of vendedores) {
      const de = filas.filter((f) => f.moneda === moneda && f.vendedorUid === vendedorUid);
      if (de.length === 0) continue;
      const suma = (estado?: EstadoMulta): CantidadMontoMulta => {
        const x = estado === undefined ? de : de.filter((f) => f.estado === estado);
        return { cantidad: x.length, monto: x.reduce((s, f) => s + f.monto, 0) };
      };
      totales.push({ vendedorUid, moneda, impuestas: suma(), pagadas: suma('pagada'), pendientes: suma('pendiente'), anuladas: suma('anulada') });
    }
  }
  totales.sort((a, b) => indice(a.moneda) - indice(b.moneda) || textoOrden(a.vendedorUid, b.vendedorUid));
  return { monedas, filas, totales };
}

const ROTULO_ESTADO_MULTA: Readonly<Record<EstadoMulta, string>> = { pendiente: 'Pendiente', pagada: 'Pagada', anulada: 'Anulada' };

export function csvReporteMultas(r: ReporteMultas): string {
  return aCsv(
    ['Impuesta (UTC)', 'Multa', 'Persona multada', 'Moneda', 'Monto', 'Estado', 'Motivo', 'Impuesta por', 'Pagada (UTC)', 'Anulada (UTC)'],
    r.filas.map((f) => [
      fechaUtc(f.fecha), f.multaId, f.vendedorUid, f.moneda, monto(f.monto), ROTULO_ESTADO_MULTA[f.estado], f.motivo, f.impuestaPor,
      f.pagadaEnMs === null ? null : fechaUtc(f.pagadaEnMs), f.anuladaEnMs === null ? null : fechaUtc(f.anuladaEnMs),
    ]),
  );
}
