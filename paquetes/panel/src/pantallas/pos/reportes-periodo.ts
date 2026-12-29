import type {
  CobroCredito, FilaAnulacionVista, FilaCajaVista, FilaCierreVista, FilaCreditoVista, FilaDescuentoVista, FilaMedioVista, FilaProductoVista, FilaVentasVista, MedioPago, MovimientoCaja,
  ReporteAnulacionesVista, ReporteCajaVista, ReporteCierresVista, ReporteCreditosVista, ReporteDescuentosVista, EstadoMultaVista, FilaMultaVista, MultaVista, ReporteMultasVista, TotalMultasVendedorVista, TotalCajaVista, TotalCierreVista, TotalCreditoVista, TotalVentasVista,
  TramoCreditoVista, TurnoPos, VentaPos, AgrupacionReporteVista,
} from '../../api/tipos.js';
import { MEDIOS_PAGO } from '../../api/tipos.js';
import { ordenarMonedas } from './arqueo.js';
import { resumirPeriodoDoble, sumarPorTipoDoble, type EntradaResumenPeriodoDoble } from './resumen-periodo.js';

// Reportes de ventas y caja de un período que calcula el doble del panel: las mismas cuentas, el mismo orden y los mismos CSV que
// `paquetes/pos/src/reportes.ts` (la prueba de `pruebas/pos` las compara con `toEqual`). El panel no importa el módulo, por eso se
// repite aquí; en producción nada de esto corre en el navegador: cada reporte y su CSV los arma el servidor.

export const NOTA_CATEGORIA_VIGENTE = 'según la categoría y marca vigentes';
export const SIN_CATEGORIA = 'Sin categoría';
export const SIN_MARCA = 'Sin marca';
const MS_DIA = 86_400_000;

const ordenDe = (monedas: readonly string[]): ((m: string) => number) => (m) => monedas.indexOf(m);
const textoOrden = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// ---- CSV: las mismas celdas y la misma neutralización que `csv.ts` del módulo ----

type CeldaCsv = string | number | boolean | { readonly centavos: number } | null | undefined;
const monto = (centavos: number): CeldaCsv => ({ centavos });
const fechaUtc = (ms: number): string => new Date(ms).toISOString();

function formatoMonto(centavos: number): string {
  const a = Math.abs(centavos);
  return `${centavos < 0 ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}
function celdaCsv(v: CeldaCsv): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return formatoMonto(v.centavos);
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
}
function aCsv(encabezados: readonly string[], filas: readonly (readonly CeldaCsv[])[]): string {
  return [encabezados, ...filas].map((f) => f.map(celdaCsv).join(',')).join('\r\n') + '\r\n';
}

// ---- Ventas por vendedor, caja, turno o moneda ----

export type AgrupacionVentasDoble = 'vendedor' | 'caja' | 'turno' | 'moneda';

export interface ReporteVentasDoble {
  readonly agrupacion: AgrupacionVentasDoble;
  readonly monedas: readonly string[];
  readonly filas: readonly FilaVentasVista[];
  readonly totales: Readonly<Record<string, TotalVentasVista>>;
}

const claveDe = (v: VentaPos, a: AgrupacionVentasDoble): string => (a === 'vendedor' ? v.cajeroUid : a === 'caja' ? v.cajaId : a === 'turno' ? v.turnoId : v.moneda);

export function reporteVentasDoble(entrada: EntradaResumenPeriodoDoble, agrupacion: AgrupacionVentasDoble): ReporteVentasDoble {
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
  const monedas = ordenarMonedas([...mapa.values()].map((x) => x.moneda), entrada.declaradas);
  const orden = ordenDe(monedas);
  const filas = [...mapa.values()]
    .sort((a, b) => orden(a.moneda) - orden(b.moneda) || textoOrden(a.clave, b.clave))
    .map((x): FilaVentasVista => ({ clave: x.clave, moneda: x.moneda, ventas: x.ventas, bruto: x.bruto, descuentos: x.bruto - x.total, total: x.total, anulado: x.anulado, neto: x.total - x.anulado }));
  const totales: Record<string, TotalVentasVista> = {};
  for (const f of filas) {
    const t = (totales[f.moneda] ??= { ventas: 0, bruto: 0, descuentos: 0, total: 0, anulado: 0, neto: 0 });
    totales[f.moneda] = { ventas: t.ventas + f.ventas, bruto: t.bruto + f.bruto, descuentos: t.descuentos + f.descuentos, total: t.total + f.total, anulado: t.anulado + f.anulado, neto: t.neto + f.neto };
  }
  return { agrupacion, monedas, filas, totales };
}

const ROTULO_AGRUPACION: Readonly<Record<AgrupacionVentasDoble, string>> = { vendedor: 'Vendedor', caja: 'Caja', turno: 'Turno', moneda: 'Moneda' };

export function csvReporteVentasDoble(r: ReporteVentasDoble): string {
  return aCsv(
    [ROTULO_AGRUPACION[r.agrupacion], 'Moneda', 'Ventas', 'Venta bruta', 'Descuentos', 'Total vendido', 'Anulado', 'Neto'],
    r.filas.map((f) => [f.clave, f.moneda, f.ventas, monto(f.bruto), monto(f.descuentos), monto(f.total), monto(f.anulado), monto(f.neto)]),
  );
}

// ---- Cobrado por medio ----

export interface ReporteMediosDoble {
  readonly agrupacion: 'medio';
  readonly monedas: readonly string[];
  readonly filas: readonly FilaMedioVista[];
  readonly totales: Readonly<Record<string, { readonly cobrado: number }>>;
}

export function reporteMediosDoble(entrada: EntradaResumenPeriodoDoble): ReporteMediosDoble {
  const resumen = resumirPeriodoDoble(entrada);
  const filas: FilaMedioVista[] = [];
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
        filas.push({ clave: medio, moneda: m, cobrado: w[medio], origen: 'whatsapp' });
        suma += w[medio];
      }
    }
    totales[m] = { cobrado: suma };
  }
  return { agrupacion: 'medio', monedas: resumen.monedas, filas, totales };
}

export function csvReporteMediosDoble(r: ReporteMediosDoble): string {
  return aCsv(['Medio de pago', 'Moneda', 'Cobrado'], r.filas.map((f) => [f.origen === undefined ? f.clave : `${f.clave} (WhatsApp)`, f.moneda, monto(f.cobrado)]));
}

// ---- Productos, categorías y marcas ----

export type AgrupacionProductosDoble = 'producto' | 'categoria' | 'marca';
export type CatalogoReporteDoble = Readonly<Record<string, { readonly categoria: string | null; readonly marca: string | null }>>;

export interface ReporteProductosDoble {
  readonly agrupacion: AgrupacionProductosDoble;
  readonly monedas: readonly string[];
  readonly filas: readonly FilaProductoVista[];
  readonly totales: Readonly<Record<string, { readonly unidades: number; readonly importe: number }>>;
  readonly nota?: string;
}

/** Reparte `total` en proporción a `pesos` con el método del mayor resto: la suma de lo repartido es exactamente `total`. */
export function repartirEnCentavosDoble(total: number, pesos: readonly number[]): number[] {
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

interface ImporteLinea { readonly productoId: string; readonly nombre: string; readonly unidades: number; readonly importe: number }

function importesDeVentaDoble(v: VentaPos): ImporteLinea[] {
  if (v.lineas.length === 0) return [{ productoId: '', nombre: 'Sin detalle de líneas', unidades: 0, importe: v.total }];
  const brutos = v.lineas.map((l) => l.cantidad * l.precioUnitario);
  const descuento = brutos.reduce((s, b) => s + b, 0) - v.total;
  const partes = repartirEnCentavosDoble(descuento, brutos);
  return v.lineas.map((l, i) => ({ productoId: l.productoId, nombre: l.nombre, unidades: l.cantidad, importe: (brutos[i] ?? 0) - (partes[i] ?? 0) }));
}

export function reporteProductosDoble(entrada: EntradaResumenPeriodoDoble, agrupacion: AgrupacionProductosDoble, catalogo?: CatalogoReporteDoble): ReporteProductosDoble {
  const mapa = new Map<string, { clave: string; productoId: string | null; nombre: string; moneda: string; unidades: number; importe: number }>();
  const claveYNombre = (l: ImporteLinea): { clave: string; nombre: string } => {
    if (agrupacion === 'producto') return { clave: l.productoId, nombre: l.nombre };
    const c = catalogo?.[l.productoId];
    const valor = agrupacion === 'categoria' ? c?.categoria : c?.marca;
    const clave = valor === undefined || valor === null || valor.trim() === '' ? (agrupacion === 'categoria' ? SIN_CATEGORIA : SIN_MARCA) : valor;
    return { clave, nombre: clave };
  };
  const sumar = (v: VentaPos, signo: 1 | -1): void => {
    for (const l of importesDeVentaDoble(v)) {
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
  const monedas = ordenarMonedas([...mapa.values()].map((x) => x.moneda), entrada.declaradas);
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

export function csvReporteProductosDoble(r: ReporteProductosDoble): string {
  if (r.agrupacion === 'producto') {
    return aCsv(['Producto (código)', 'Producto', 'Moneda', 'Unidades', 'Importe'], r.filas.map((f) => [f.productoId, f.nombre, f.moneda, f.unidades, monto(f.importe)]));
  }
  const rotulo = r.agrupacion === 'categoria' ? 'Categoría' : 'Marca';
  return aCsv([`${rotulo} (${NOTA_CATEGORIA_VIGENTE})`, 'Moneda', 'Unidades', 'Importe'], r.filas.map((f) => [f.clave, f.moneda, f.unidades, monto(f.importe)]));
}

export type ReporteAgrupadoDoble = ReporteVentasDoble | ReporteMediosDoble | ReporteProductosDoble;

export function reporteAgrupadoDoble(entrada: EntradaResumenPeriodoDoble, agrupacion: AgrupacionReporteVista, catalogo?: CatalogoReporteDoble): ReporteAgrupadoDoble {
  if (agrupacion === 'medio') return reporteMediosDoble(entrada);
  if (agrupacion === 'producto' || agrupacion === 'categoria' || agrupacion === 'marca') return reporteProductosDoble(entrada, agrupacion, catalogo);
  return reporteVentasDoble(entrada, agrupacion);
}

export function csvReporteAgrupadoDoble(r: ReporteAgrupadoDoble): string {
  if (r.agrupacion === 'medio') return csvReporteMediosDoble(r);
  if (r.agrupacion === 'producto' || r.agrupacion === 'categoria' || r.agrupacion === 'marca') return csvReporteProductosDoble(r);
  return csvReporteVentasDoble(r as ReporteVentasDoble);
}

// ---- Anulaciones ----

export interface AnulacionDetalleDoble {
  readonly ventaId: string;
  readonly moneda: string;
  readonly reembolsos: readonly { readonly medio: 'efectivo' | 'qr' | 'transferencia'; readonly monto: number }[];
  readonly creditoCancelado: number;
  readonly creadoEnMs: number;
  readonly motivo: string;
  readonly motivoAprobador: string;
  readonly solicitadoPor: string;
  readonly aprobadoPor: string;
}

export function reporteAnulacionesDoble(entrada: { readonly anulaciones: readonly AnulacionDetalleDoble[]; readonly ventasAnuladas: readonly VentaPos[]; readonly declaradas: readonly string[] }): Omit<ReporteAnulacionesVista, 'truncado' | 'periodo'> & { readonly monedas: readonly string[] } {
  const ventas = new Map(entrada.ventasAnuladas.map((v) => [v.ventaId, v]));
  const filas = [...entrada.anulaciones]
    .sort((a, b) => a.creadoEnMs - b.creadoEnMs || textoOrden(a.ventaId, b.ventaId))
    .map((a): FilaAnulacionVista => {
      const v = ventas.get(a.ventaId);
      const reembolsos: Record<MedioPago, number> = { efectivo: 0, qr: 0, transferencia: 0, credito: 0 };
      for (const r of a.reembolsos) reembolsos[r.medio] += r.monto;
      return {
        ventaId: a.ventaId, recibo: v === undefined ? '' : `${v.serie}-${v.receiptNo}`, moneda: a.moneda,
        total: v?.total ?? a.reembolsos.reduce((s, r) => s + r.monto, 0) + a.creditoCancelado, motivo: a.motivo, solicitadoPor: a.solicitadoPor,
        aprobadoPor: a.aprobadoPor, motivoAprobador: a.motivoAprobador, creadoEnMs: a.creadoEnMs, reembolsos, creditoCancelado: a.creditoCancelado,
      };
    });
  const monedas = ordenarMonedas(filas.map((f) => f.moneda), entrada.declaradas);
  const totales: Record<string, { cantidad: number; total: number }> = {};
  for (const m of monedas) {
    const de = filas.filter((f) => f.moneda === m);
    totales[m] = { cantidad: de.length, total: de.reduce((s, f) => s + f.total, 0) };
  }
  return { monedas, filas, totales };
}

export function csvReporteAnulacionesDoble(r: { readonly filas: readonly FilaAnulacionVista[] }): string {
  return aCsv(
    ['Fecha y hora (UTC)', 'Recibo', 'Moneda', 'Total anulado', 'Motivo', 'Solicitado por', 'Aprobado por', 'Motivo del aprobador', 'Devuelto en efectivo', 'Devuelto por QR', 'Devuelto por transferencia', 'Crédito cancelado'],
    r.filas.map((f) => [fechaUtc(f.creadoEnMs), f.recibo, f.moneda, monto(f.total), f.motivo, f.solicitadoPor, f.aprobadoPor, f.motivoAprobador, monto(f.reembolsos.efectivo), monto(f.reembolsos.qr), monto(f.reembolsos.transferencia), monto(f.creditoCancelado)]),
  );
}

// ---- Descuentos ----

export function reporteDescuentosDoble(ventasCreadas: readonly VentaPos[], declaradas: readonly string[]): Omit<ReporteDescuentosVista, 'truncado' | 'periodo'> & { readonly monedas: readonly string[] } {
  const filas = ventasCreadas
    .filter((v) => (v.descuento?.monto ?? 0) > 0)
    .sort((a, b) => a.creadoEnMs - b.creadoEnMs || textoOrden(a.ventaId, b.ventaId))
    .map((v): FilaDescuentoVista => ({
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

export function csvReporteDescuentosDoble(r: { readonly filas: readonly FilaDescuentoVista[] }): string {
  return aCsv(
    ['Fecha y hora (UTC)', 'Recibo', 'Vendedor', 'Moneda', 'Subtotal', 'Descuento', 'Motivo', 'Aprobado por', 'Estado de la venta'],
    r.filas.map((f) => [fechaUtc(f.creadoEnMs), f.recibo, f.cajeroUid, f.moneda, monto(f.subtotal), monto(f.descuento), f.motivo, f.aprobadoPor ?? 'Dentro del tope del rol', f.estado]),
  );
}

// ---- Cierres de turno ----

export function reporteCierresDoble(turnos: readonly TurnoPos[], declaradas: readonly string[]): Omit<ReporteCierresVista, 'truncado' | 'periodo'> & { readonly monedas: readonly string[] } {
  const filas: FilaCierreVista[] = [];
  const todas = new Set<string>();
  const cerrados = turnos.filter((t) => t.estado !== 'abierto');
  const ordenados = [...cerrados].sort((a, b) => (a.cerradoEnMs ?? 0) - (b.cerradoEnMs ?? 0) || textoOrden(a.turnoId, b.turnoId));
  for (const t of ordenados) {
    const esperado = t.esperado ?? {};
    const contado = t.contado ?? {};
    const diferencia = t.diferencia ?? {};
    const claves = (x: Readonly<Partial<Record<string, number>>>): string[] => Object.keys(x).filter((k) => x[k] !== undefined);
    const monedas = ordenarMonedas([...claves(t.apertura), ...claves(esperado), ...claves(contado), ...claves(diferencia)], declaradas);
    for (const m of monedas) {
      todas.add(m);
      filas.push({
        turnoId: t.turnoId, cajaId: t.cajaId, cajeroUid: t.cajeroUid, estado: t.estado === 'cerrado_forzado' ? 'cerrado_forzado' : 'cerrado', abiertoEnMs: t.abiertoEnMs,
        cerradoEnMs: t.cerradoEnMs ?? 0, moneda: m, apertura: t.apertura[m] ?? 0, esperado: esperado[m] ?? 0, contado: contado[m] ?? 0, diferencia: diferencia[m] ?? 0,
        cerradoPor: t.cerradoPor ?? null, motivoCierre: t.motivoCierre ?? null,
      });
    }
  }
  const monedas = ordenarMonedas(todas, declaradas);
  const totales: Record<string, TotalCierreVista> = {};
  for (const m of monedas) {
    const de = filas.filter((f) => f.moneda === m);
    totales[m] = { turnos: de.length, faltante: de.reduce((s, f) => s + Math.min(f.diferencia, 0), 0), sobrante: de.reduce((s, f) => s + Math.max(f.diferencia, 0), 0), diferencia: de.reduce((s, f) => s + f.diferencia, 0) };
  }
  return { monedas, filas, totales };
}

export function csvReporteCierresDoble(r: { readonly filas: readonly FilaCierreVista[] }): string {
  return aCsv(
    ['Turno', 'Caja', 'Vendedor', 'Tipo de cierre', 'Abierto (UTC)', 'Cerrado (UTC)', 'Moneda', 'Apertura', 'Esperado', 'Contado', 'Diferencia', 'Cerrado por', 'Motivo del cierre'],
    r.filas.map((f) => [
      f.turnoId, f.cajaId, f.cajeroUid, f.estado === 'cerrado_forzado' ? 'Cierre forzado' : 'Cierre normal', fechaUtc(f.abiertoEnMs), fechaUtc(f.cerradoEnMs), f.moneda,
      monto(f.apertura), monto(f.esperado), monto(f.contado), monto(f.diferencia), f.cerradoPor, f.motivoCierre,
    ]),
  );
}

// ---- Caja ----

export function reporteCajaDoble(entrada: { readonly movimientos: readonly MovimientoCaja[]; readonly cobros: readonly CobroCredito[]; readonly declaradas: readonly string[] }): Omit<ReporteCajaVista, 'truncado' | 'periodo'> & { readonly monedas: readonly string[] } {
  const filas: FilaCajaVista[] = [
    ...entrada.movimientos.map((m): FilaCajaVista => ({
      fecha: m.creadoEnMs, turnoId: m.turnoId, tipo: m.tipo, moneda: m.moneda, monto: m.monto, medio: null, motivo: m.motivo, comprobante: m.comprobante ?? null, registradoPor: m.registradoPor,
      movimientoId: m.requestId, categoriaId: m.categoriaId ?? 'sin-tipo', categoria: m.categoriaId === undefined ? 'Sin tipo' : (m.categoriaNombre ?? m.categoriaId), banco: m.banco ?? null,
      estado: m.anulacion !== undefined ? 'anulado' : 'vigente',
      anulacion: m.anulacion === undefined ? null : { por: m.anulacion.por, motivo: m.anulacion.motivo, enMs: m.anulacion.enMs, efectoCaja: m.anulacion.efectoCaja },
      referencia: m.anulaA ?? m.anulacion?.contramovimientoId ?? m.multaId ?? null,
    })),
    ...entrada.cobros.map((c): FilaCajaVista => ({
      fecha: c.creadoEnMs, turnoId: c.turnoId, tipo: 'cobro-credito', moneda: c.moneda, monto: c.monto, medio: c.medio, motivo: '', comprobante: null, registradoPor: c.registradoPor,
      movimientoId: null, categoriaId: null, categoria: null, banco: null, estado: 'vigente', anulacion: null, referencia: null,
    })),
  ].sort((a, b) => a.fecha - b.fecha || textoOrden(a.tipo, b.tipo) || textoOrden(a.turnoId, b.turnoId) || a.monto - b.monto);
  const monedas = ordenarMonedas(filas.map((f) => f.moneda), entrada.declaradas);
  const totales: Record<string, TotalCajaVista> = {};
  for (const m of monedas) {
    const suma = (tipo: FilaCajaVista['tipo']): { cantidad: number; monto: number } => {
      const de = filas.filter((f) => f.moneda === m && f.tipo === tipo);
      return { cantidad: de.length, monto: de.reduce((s, f) => s + f.monto, 0) };
    };
    const conTipo = (tipo: 'ingreso' | 'egreso'): TotalCajaVista['ingresos'] => {
      const porTipo: Record<string, { nombre: string; cantidad: number; monto: number }> = {};
      for (const f of filas) if (f.moneda === m && f.tipo === tipo && f.categoriaId !== null) sumarPorTipoDoble(porTipo, { categoriaId: f.categoriaId, categoriaNombre: f.categoria ?? undefined, monto: f.monto });
      return { ...suma(tipo), porTipo };
    };
    const depositos = filas.filter((f) => f.moneda === m && f.tipo === 'egreso' && f.categoriaId === 'deposito-banco');
    const anulados = depositos.filter((f) => f.estado === 'anulado');
    const sumaMonto = (x: readonly FilaCajaVista[]): number => x.reduce((s, f) => s + f.monto, 0);
    totales[m] = {
      ingresos: conTipo('ingreso'), egresos: conTipo('egreso'), cobrosCredito: suma('cobro-credito'),
      depositos: { cantidad: depositos.length, monto: sumaMonto(depositos), luegoAnulados: { cantidad: anulados.length, monto: sumaMonto(anulados) }, neto: sumaMonto(depositos) - sumaMonto(anulados) },
    };
  }
  return { monedas, filas, totales };
}

const ROTULO_TIPO_CAJA: Readonly<Record<FilaCajaVista['tipo'], string>> = { ingreso: 'Ingreso', egreso: 'Egreso', 'cobro-credito': 'Cobro de crédito' };

export function csvReporteCajaDoble(r: { readonly filas: readonly FilaCajaVista[] }): string {
  return aCsv(
    ['Fecha y hora (UTC)', 'Turno', 'Tipo', 'Tipo de movimiento', 'Moneda', 'Monto', 'Medio', 'Banco', 'Motivo', 'Comprobante', 'Estado', 'Referencia', 'Registrado por'],
    r.filas.map((f) => [
      fechaUtc(f.fecha), f.turnoId, ROTULO_TIPO_CAJA[f.tipo], f.categoria, f.moneda, monto(f.monto), f.medio, f.banco, f.motivo, f.comprobante,
      f.estado === 'anulado' ? 'Anulado' : 'Vigente', f.referencia, f.registradoPor,
    ]),
  );
}

// ---- Créditos pendientes ----

export interface CreditoReporteDoble {
  readonly ventaId: string;
  readonly estado: string;
  readonly moneda: string;
  readonly monto: number;
  readonly cobrado: number;
  readonly saldo: number;
  readonly cajeroUid: string | null;
  readonly creadoEnMs: number;
}

export const TRAMOS_CREDITO_DOBLE: readonly TramoCreditoVista[] = ['0-30', '31-60', '61-90', '>90'];
export const tramoDeDoble = (dias: number): TramoCreditoVista => (dias <= 30 ? '0-30' : dias <= 60 ? '31-60' : dias <= 90 ? '61-90' : '>90');

export function reporteCreditosDoble(creditos: readonly CreditoReporteDoble[], ahoraMs: number, declaradas: readonly string[]): Omit<ReporteCreditosVista, 'truncado'> & { readonly monedas: readonly string[] } {
  const filas = creditos
    .filter((c) => c.estado === 'pendiente' && c.saldo > 0)
    .sort((a, b) => a.creadoEnMs - b.creadoEnMs || textoOrden(a.ventaId, b.ventaId))
    .map((c): FilaCreditoVista => {
      const dias = Math.max(0, Math.floor((ahoraMs - c.creadoEnMs) / MS_DIA));
      return { ventaId: c.ventaId, moneda: c.moneda, monto: c.monto, cobrado: c.cobrado, saldo: c.saldo, cajeroUid: c.cajeroUid, creadoEnMs: c.creadoEnMs, diasDeAntiguedad: dias, tramo: tramoDeDoble(dias) };
    });
  const monedas = ordenarMonedas(filas.map((f) => f.moneda), declaradas);
  const totales: Record<string, TotalCreditoVista> = {};
  for (const m of monedas) {
    const tramos: Record<TramoCreditoVista, { cantidad: number; saldo: number }> = { '0-30': { cantidad: 0, saldo: 0 }, '31-60': { cantidad: 0, saldo: 0 }, '61-90': { cantidad: 0, saldo: 0 }, '>90': { cantidad: 0, saldo: 0 } };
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

export function csvReporteCreditosDoble(r: { readonly filas: readonly FilaCreditoVista[] }): string {
  return aCsv(
    ['Venta', 'Moneda', 'Monto del crédito', 'Cobrado', 'Saldo', 'Vendedor', 'Otorgado (UTC)', 'Días de antigüedad', 'Tramo (días)'],
    r.filas.map((f) => [f.ventaId, f.moneda, monto(f.monto), monto(f.cobrado), monto(f.saldo), f.cajeroUid ?? '', fechaUtc(f.creadoEnMs), f.diasDeAntiguedad, f.tramo]),
  );
}

// ---- Multas (por fecha de imposición, con el estado vigente) ----

export function reporteMultasDoble(multas: readonly MultaVista[], declaradas: readonly string[]): Omit<ReporteMultasVista, 'truncado' | 'periodo'> & { readonly monedas: readonly string[] } {
  const filas = multas
    .map((m): FilaMultaVista => ({
      multaId: m.multaId, fecha: m.creadoEnMs, vendedorUid: m.vendedorUid, moneda: m.moneda, monto: m.monto, motivo: m.motivo, estado: m.estado, impuestaPor: m.impuestaPor,
      pagadaEnMs: m.pago?.enMs ?? null, anuladaEnMs: m.anulacion?.enMs ?? null,
    }))
    .sort((a, b) => a.fecha - b.fecha || textoOrden(a.multaId, b.multaId));
  const monedas = ordenarMonedas(filas.map((f) => f.moneda), declaradas);
  const indice = ordenDe(monedas);
  const vendedores = [...new Set(filas.map((f) => f.vendedorUid))].sort(textoOrden);
  const totales: TotalMultasVendedorVista[] = [];
  for (const moneda of monedas) {
    for (const vendedorUid of vendedores) {
      const de = filas.filter((f) => f.moneda === moneda && f.vendedorUid === vendedorUid);
      if (de.length === 0) continue;
      const suma = (estado?: EstadoMultaVista): { cantidad: number; monto: number } => {
        const x = estado === undefined ? de : de.filter((f) => f.estado === estado);
        return { cantidad: x.length, monto: x.reduce((s, f) => s + f.monto, 0) };
      };
      totales.push({ vendedorUid, moneda, impuestas: suma(), pagadas: suma('pagada'), pendientes: suma('pendiente'), anuladas: suma('anulada') });
    }
  }
  totales.sort((a, b) => indice(a.moneda) - indice(b.moneda) || textoOrden(a.vendedorUid, b.vendedorUid));
  return { monedas, filas, totales };
}

const ROTULO_ESTADO_MULTA: Readonly<Record<EstadoMultaVista, string>> = { pendiente: 'Pendiente', pagada: 'Pagada', anulada: 'Anulada' };

export function csvReporteMultasDoble(r: { readonly filas: readonly FilaMultaVista[] }): string {
  return aCsv(
    ['Impuesta (UTC)', 'Multa', 'Persona multada', 'Moneda', 'Monto', 'Estado', 'Motivo', 'Impuesta por', 'Pagada (UTC)', 'Anulada (UTC)'],
    r.filas.map((f) => [
      fechaUtc(f.fecha), f.multaId, f.vendedorUid, f.moneda, monto(f.monto), ROTULO_ESTADO_MULTA[f.estado], f.motivo, f.impuestaPor,
      f.pagadaEnMs === null ? null : fechaUtc(f.pagadaEnMs), f.anuladaEnMs === null ? null : fechaUtc(f.anuladaEnMs),
    ]),
  );
}

// ---- Margen y utilidad (solo administrador): el mismo cálculo que `paquetes/pos/src/margen.ts` ----

export interface CostoVentaDoble {
  readonly monedaCosto: string;
  readonly costo: number;
  readonly sinCosto: number;
}
export interface FilaMargenDoble {
  readonly moneda: string;
  readonly ventas: number;
  readonly neto: number;
  readonly netoConvertido: number;
  readonly costo: number;
  readonly margen: number;
  readonly porcentaje: number;
}
export interface TotalMargenDoble {
  readonly ventas: number;
  readonly netoConvertido: number;
  readonly costo: number;
  readonly margen: number;
  readonly porcentaje: number;
}
export interface ReporteMargenDoble {
  readonly monedaCosto: string;
  readonly filas: readonly FilaMargenDoble[];
  readonly totales: TotalMargenDoble;
  readonly sinCosto: number;
  readonly ventasSinConversion: number;
  readonly avisos: readonly string[];
}

const redondear1 = (x: number): number => Math.round(x * 10) / 10;
const porcentajeDe = (margen: number, neto: number): number => (neto === 0 ? 0 : redondear1((margen / neto) * 100));
const unidadesDe = (v: VentaPos): number => v.lineas.reduce((s, l) => s + l.cantidad, 0);

/** `valor` utilizable de la cotización guardada de la venta para pasar de su moneda a `monedaCosto`, o `null`. */
function valorDeConversion(v: VentaPos, monedaCosto: string): number | null {
  const c = v.cotizacion;
  if (c === null || c.par !== `${v.moneda}/${monedaCosto}`) return null;
  return typeof c.valor === 'number' && Number.isFinite(c.valor) && c.valor > 0 ? c.valor : null;
}

const avisoSinCosto = (n: number): string => `Margen incompleto: ${n} ${n === 1 ? 'unidad sin costo cargado' : 'unidades sin costo cargado'}.`;
const avisoSinConversion = (n: number, monedaCosto: string): string =>
  `${n} ${n === 1 ? 'venta no entra al margen porque no tiene' : 'ventas no entran al margen porque no tienen'} una cotización guardada para pasar su moneda a ${monedaCosto}.`;

export function reporteMargenDoble(
  entrada: Pick<EntradaResumenPeriodoDoble, 'ventasCreadas' | 'ventasAnuladas' | 'declaradas'>,
  costos: Readonly<Record<string, CostoVentaDoble>>,
  monedaCosto: string,
): ReporteMargenDoble {
  // Una venta puede estar en las dos listas (vendida y anulada en el período): su neto y su costo se anulan.
  const ventas = new Map<string, { venta: VentaPos; creada: boolean; anulada: boolean }>();
  for (const v of entrada.ventasCreadas) ventas.set(v.ventaId, { venta: v, creada: true, anulada: false });
  for (const v of entrada.ventasAnuladas) {
    const previa = ventas.get(v.ventaId);
    if (previa === undefined) ventas.set(v.ventaId, { venta: v, creada: false, anulada: true });
    else ventas.set(v.ventaId, { ...previa, anulada: true });
  }

  const porMoneda = new Map<string, { ventas: number; neto: number; netoConvertido: number; costo: number }>();
  let sinCosto = 0;
  let ventasSinConversion = 0;
  for (const [ventaId, { venta: v, creada, anulada }] of ventas) {
    const signo = (creada ? 1 : 0) - (anulada ? 1 : 0);
    let convertido: number;
    if (v.moneda === monedaCosto) convertido = v.total;
    else {
      const valor = valorDeConversion(v, monedaCosto);
      if (valor === null) {
        if (signo !== 0) ventasSinConversion += 1;
        continue;
      }
      convertido = Math.round(v.total / valor);
    }
    const c = costos[ventaId];
    const costo = c === undefined ? 0 : Math.round(c.costo);
    const x = porMoneda.get(v.moneda) ?? { ventas: 0, neto: 0, netoConvertido: 0, costo: 0 };
    x.ventas += creada ? 1 : 0;
    x.neto += signo * v.total;
    x.netoConvertido += signo * convertido;
    x.costo += signo * costo;
    porMoneda.set(v.moneda, x);
    if (signo !== 0) sinCosto += c === undefined ? unidadesDe(v) : c.sinCosto;
  }

  const monedas = ordenarMonedas(porMoneda.keys(), entrada.declaradas);
  const filas = monedas.map((moneda): FilaMargenDoble => {
    const x = porMoneda.get(moneda) as { ventas: number; neto: number; netoConvertido: number; costo: number };
    const margen = x.netoConvertido - x.costo;
    return { moneda, ventas: x.ventas, neto: x.neto, netoConvertido: x.netoConvertido, costo: x.costo, margen, porcentaje: porcentajeDe(margen, x.netoConvertido) };
  });
  const suma = filas.reduce((t, f) => ({ ventas: t.ventas + f.ventas, netoConvertido: t.netoConvertido + f.netoConvertido, costo: t.costo + f.costo }), { ventas: 0, netoConvertido: 0, costo: 0 });
  const margenTotal = suma.netoConvertido - suma.costo;
  const totales: TotalMargenDoble = { ...suma, margen: margenTotal, porcentaje: porcentajeDe(margenTotal, suma.netoConvertido) };
  const avisos = [...(sinCosto > 0 ? [avisoSinCosto(sinCosto)] : []), ...(ventasSinConversion > 0 ? [avisoSinConversion(ventasSinConversion, monedaCosto)] : [])];
  return { monedaCosto, filas, totales, sinCosto, ventasSinConversion, avisos };
}

export function csvReporteMargenDoble(r: ReporteMargenDoble): string {
  const m = r.monedaCosto;
  return aCsv(
    ['Moneda de venta', 'Ventas', 'Neto en la moneda de venta', `Neto en ${m}`, `Costo en ${m}`, `Margen en ${m}`, '% de margen'],
    [
      ...r.filas.map((f): CeldaCsv[] => [f.moneda, f.ventas, monto(f.neto), monto(f.netoConvertido), monto(f.costo), monto(f.margen), f.porcentaje]),
      ['Total', r.totales.ventas, null, monto(r.totales.netoConvertido), monto(r.totales.costo), monto(r.totales.margen), r.totales.porcentaje],
      ...r.avisos.map((a): CeldaCsv[] => [a]),
    ],
  );
}
