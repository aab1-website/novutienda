import {
  AGRUPACIONES_REPORTE, csvReporteAgrupado, csvReporteAnulaciones, csvReporteCaja, csvReporteCierres, csvReporteCreditos, csvReporteDescuentos, reporteAgrupado, reporteAnulaciones, reporteCaja, reporteCierres,
  reporteCreditos, reporteDescuentos, repartirEnCentavos, type AnulacionDetalle, type CobroCredito, type CreditoReporte, type EntradaResumenPeriodo, type MovimientoCaja, type TurnoCerrado, type VentaPos,
} from '@novutienda/pos';
import {
  csvReporteAgrupadoDoble, csvReporteAnulacionesDoble, csvReporteCajaDoble, csvReporteCierresDoble, csvReporteCreditosDoble, csvReporteDescuentosDoble, reporteAgrupadoDoble, reporteAnulacionesDoble, reporteCajaDoble,
  reporteCierresDoble, reporteCreditosDoble, reporteDescuentosDoble, repartirEnCentavosDoble,
} from '@novutienda/panel/pos';
import { describe, expect, it } from 'vitest';
import { UUID } from './ayudas.js';

// Los reportes que calcula el doble del panel (el panel no importa el módulo) dan lo mismo que `reportes.ts` del módulo, filas, totales y CSV.
const DIA = 86_400_000;
const DECLARADAS = ['BOB', 'USD', 'ARS'];

let n = 0;
function venta(p: Partial<VentaPos>): VentaPos {
  n += 1;
  const total = p.total ?? 10000;
  return {
    ventaId: UUID(n), turnoId: 't1', cajaId: 'caja-1', cajeroUid: 'u1', estado: 'confirmada', moneda: 'BOB', mercado: 'BO', cotizacion: null,
    lineas: [{ productoId: 'p1', nombre: 'Producto 1', cantidad: 1, precioUnitario: p.subtotal ?? total, almacenId: 'tienda', series: [] }],
    subtotal: total, total, pagos: [{ medio: 'efectivo', moneda: p.moneda ?? 'BOB', monto: total }], serie: 'A', receiptNo: n, creadoEnMs: 1000, ...p,
  } as VentaPos;
}
const linea = (productoId: string, cantidad: number, precioUnitario: number, nombre = `Nombre ${productoId}`): VentaPos['lineas'][number] => ({ productoId, nombre, cantidad, precioUnitario, almacenId: 'tienda', series: [] });
const anulada = (v: VentaPos): VentaPos => ({ ...v, estado: 'anulada', anuladaEnMs: 5000 });
const detalle = (v: VentaPos, extra: Partial<AnulacionDetalle> = {}): AnulacionDetalle => ({
  ventaId: v.ventaId, turnoIdReembolso: 't1', moneda: v.moneda, reembolsos: [{ medio: 'efectivo', monto: v.total }], creditoCancelado: 0, creadoEnMs: 5000,
  motivo: '=Error de precio', motivoAprobador: 'Verificado, "ok"', solicitadoPor: 'u1', aprobadoPor: 'sup1', ...extra,
});
const cobro = (p: Partial<CobroCredito>): CobroCredito => ({ requestId: 'r', ventaId: 'v', turnoId: 't1', moneda: 'BOB', medio: 'efectivo', monto: 100, registradoPor: 'u1', creadoEnMs: 1500, ...p });
const mov = (p: Partial<MovimientoCaja>): MovimientoCaja => ({ requestId: 'r', tipo: 'ingreso', moneda: 'BOB', monto: 100, motivo: 'm', turnoId: 't1', registradoPor: 'u1', creadoEnMs: 1500, ...p });

function periodo(): EntradaResumenPeriodo {
  const a = venta({ cajeroUid: 'u1', turnoId: 't1', cajaId: 'c1', lineas: [linea('p1', 2, 3000), linea('p2', 1, 4000)], subtotal: 10000, total: 9500, descuento: { monto: 500, motivo: 'cliente frecuente', aprobadoPor: 'sup1' } });
  const b = venta({ cajeroUid: 'u2', turnoId: 't2', cajaId: 'c2', lineas: [linea('p1', 1, 3000)], subtotal: 3000, total: 3000, descuento: { monto: 100, motivo: 'dentro del tope' } });
  const usd = venta({ cajeroUid: 'u1', turnoId: 't1', cajaId: 'c1', moneda: 'USD', lineas: [linea('p3', 3, 500)], subtotal: 1500, total: 1500, pagos: [{ medio: 'qr', moneda: 'USD', monto: 1500 }] });
  const ars = venta({ cajeroUid: 'u2', turnoId: 't2', cajaId: 'c2', moneda: 'ARS', lineas: [linea('p4', 1, 900000)], subtotal: 900000, total: 900000, pagos: [{ medio: 'credito', moneda: 'ARS', monto: 900000 }] });
  const ayer = anulada(venta({ cajeroUid: 'u2', turnoId: 't0', cajaId: 'c2', creadoEnMs: -1000, lineas: [linea('p2', 1, 4000)], subtotal: 4000, total: 4000 }));
  const anuladaHoy = anulada(venta({ cajeroUid: 'u1', turnoId: 't1', cajaId: 'c1', lineas: [linea('p1', 1, 3000)], subtotal: 3000, total: 3000 }));
  return {
    ventasCreadas: [a, b, usd, ars, anuladaHoy], ventasAnuladas: [ayer, anuladaHoy], anulaciones: [detalle(ayer), detalle(anuladaHoy, { creadoEnMs: 4000, reembolsos: [{ medio: 'qr', monto: 1000 }, { medio: 'efectivo', monto: 2000 }] })],
    cobros: [cobro({ monto: 700, moneda: 'USD', medio: 'transferencia' }), cobro({ monto: 50 })], movimientos: [mov({ monto: 1000, comprobante: 'R-1' }), mov({ tipo: 'egreso', monto: 300 }), mov({ moneda: 'ARS', monto: 5 })],
    truncado: false, declaradas: DECLARADAS,
  };
}

const CATALOGO = { p1: { categoria: 'Cables', marca: 'Acme' }, p2: { categoria: 'Cables', marca: null }, p3: { categoria: null, marca: 'Zeta' } };

describe('reportes del doble = reportes del módulo', () => {
  const entrada = periodo();

  it.each(AGRUPACIONES_REPORTE)('ventas agrupadas por %s: filas, totales y CSV', (agrupacion) => {
    for (const catalogo of [undefined, CATALOGO]) {
      const doble = reporteAgrupadoDoble(entrada as never, agrupacion, catalogo);
      const modulo = reporteAgrupado(entrada, agrupacion, catalogo);
      expect(doble).toEqual(modulo);
      expect(csvReporteAgrupadoDoble(doble)).toBe(csvReporteAgrupado(modulo));
    }
  });

  it('anulaciones: filas, totales y CSV', () => {
    const e = { anulaciones: entrada.anulaciones as unknown as AnulacionDetalle[], ventasAnuladas: entrada.ventasAnuladas, declaradas: DECLARADAS };
    const sinVenta = { ...e, ventasAnuladas: [] };
    for (const x of [e, sinVenta]) {
      const doble = reporteAnulacionesDoble(x as never);
      const modulo = reporteAnulaciones(x);
      expect(doble).toEqual(modulo);
      expect(csvReporteAnulacionesDoble(doble)).toBe(csvReporteAnulaciones(modulo));
    }
  });

  it('descuentos: filas, totales y CSV', () => {
    const doble = reporteDescuentosDoble(entrada.ventasCreadas as never, DECLARADAS);
    const modulo = reporteDescuentos(entrada.ventasCreadas, DECLARADAS);
    expect(doble).toEqual(modulo);
    expect(modulo.filas.map((f) => f.aprobadoPor)).toContain(null);
    expect(csvReporteDescuentosDoble(doble)).toBe(csvReporteDescuentos(modulo));
  });

  it('cierres: filas, totales y CSV (solo turnos cerrados)', () => {
    const turno = (p: Partial<TurnoCerrado> & { turnoId: string }): TurnoCerrado => ({
      cajaId: 'caja-1', cajeroUid: 'u1', estado: 'cerrado', apertura: { BOB: 10000, USD: 0 }, totales: {}, abiertoEnMs: 1000, cerradoEnMs: 9000, esperado: { BOB: 50000, USD: 1000 },
      contado: { BOB: 49000, USD: 1200 }, diferencia: { BOB: -1000, USD: 200 }, cerradoPor: 'sup1', ...p,
    });
    const turnos = [turno({ turnoId: 't2', cerradoEnMs: 9500, estado: 'cerrado_forzado', motivoCierre: 'Se fue', diferencia: { BOB: 300, USD: 0 }, contado: { BOB: 50300, USD: 1000 } }), turno({ turnoId: 't1' })];
    const doble = reporteCierresDoble(turnos as never, DECLARADAS);
    const modulo = reporteCierres(turnos, DECLARADAS);
    expect(doble).toEqual(modulo);
    expect(csvReporteCierresDoble(doble)).toBe(csvReporteCierres(modulo));
    // Un turno abierto o sin cierre no entra.
    expect(reporteCierresDoble([{ ...turnos[1], estado: 'abierto' }] as never, DECLARADAS).filas).toEqual([]);
  });

  it('caja: filas, totales y CSV', () => {
    const e = { movimientos: entrada.movimientos, cobros: entrada.cobros, declaradas: DECLARADAS };
    const doble = reporteCajaDoble(e as never);
    const modulo = reporteCaja(e);
    expect(doble).toEqual(modulo);
    expect(csvReporteCajaDoble(doble)).toBe(csvReporteCaja(modulo));
  });

  it('créditos pendientes: filas, totales por tramo y CSV', () => {
    const ahora = 200 * DIA;
    const credito = (id: string, dias: number, extra: Partial<CreditoReporte> = {}): CreditoReporte => ({ ventaId: id, estado: 'pendiente', moneda: 'BOB', monto: 1000, cobrado: 0, saldo: 1000, cajeroUid: 'u1', creadoEnMs: ahora - dias * DIA, ...extra });
    const creditos = [credito('d0', 0, { saldo: 500 }), credito('d30', 30), credito('d31', 31), credito('d60', 60), credito('d61', 61), credito('d90', 90), credito('d91', 91), credito('c', 5, { estado: 'cobrado' }), credito('u', 40, { moneda: 'USD' }), credito('f', -3), credito('sin', 8, { cajeroUid: null })];
    const doble = reporteCreditosDoble(creditos, ahora, DECLARADAS);
    const modulo = reporteCreditos(creditos, ahora, DECLARADAS);
    expect(doble).toEqual(modulo);
    expect(csvReporteCreditosDoble(doble)).toBe(csvReporteCreditos(modulo));
  });

  it('repartir en centavos da lo mismo', () => {
    for (const [total, pesos] of [[100, [1, 1, 1]], [-7, [3, 5]], [5, [0, 0]], [0, [2, 3]]] as const) expect(repartirEnCentavosDoble(total, pesos)).toEqual(repartirEnCentavos(total, pesos));
  });
});
