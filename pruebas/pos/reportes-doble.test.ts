import {
  AGRUPACIONES_REPORTE, csvReporteAgrupado, csvReporteAnulaciones, csvReporteCaja, csvReporteCierres, csvReporteCreditos, csvReporteDescuentos, reporteAgrupado, reporteAnulaciones, reporteCaja, reporteCierres,
  reporteCreditos, reporteDescuentos, repartirEnCentavos, csvReporteMargen, reporteMargen, type CostoVenta, type AnulacionDetalle, type CobroCredito, type CreditoReporte, type EntradaResumenPeriodo, type MovimientoCaja, type TurnoCerrado, type VentaPos,
} from '@novutienda/pos';
import {
  csvReporteAgrupadoDoble, csvReporteAnulacionesDoble, csvReporteCajaDoble, csvReporteCierresDoble, csvReporteCreditosDoble, csvReporteDescuentosDoble, reporteAgrupadoDoble, reporteAnulacionesDoble, reporteCajaDoble,
  reporteCierresDoble, reporteCreditosDoble, reporteDescuentosDoble, repartirEnCentavosDoble, csvReporteMargenDoble, reporteMargenDoble,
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

// Un juego con tipos: sin tipo (documento anterior), con tipo (renombrado entre dos movimientos), depósito vigente y depósito anulado con su contramovimiento.
const anulacionDep = { requestId: 'c1', por: 'sup1', rol: 'sup', motivo: 'Boleta mal', enMs: 2600, efectoCaja: 'contramovimiento', contramovimientoId: 'c1' } as const;
const juegoTipos = (): MovimientoCaja[] => [
  mov({ requestId: 'm0', tipo: 'egreso', monto: 100, creadoEnMs: 1100 }),
  mov({ requestId: 'm1', tipo: 'egreso', monto: 200, categoriaId: 'taxi', categoriaNombre: 'Taxi', creadoEnMs: 1200 }),
  mov({ requestId: 'm2', tipo: 'egreso', monto: 300, categoriaId: 'taxi', categoriaNombre: 'Transporte', creadoEnMs: 2400 }),
  mov({ requestId: 'd1', tipo: 'egreso', monto: 1000, categoriaId: 'deposito-banco', categoriaNombre: 'Depósito en banco', banco: 'Banco Unión', comprobante: 'B-1', creadoEnMs: 1300 }),
  mov({ requestId: 'd2', tipo: 'egreso', monto: 500, categoriaId: 'deposito-banco', categoriaNombre: 'Depósito en banco', banco: 'Banco Mercantil', comprobante: 'B-2', creadoEnMs: 1400, anulacion: anulacionDep }),
  mov({ requestId: 'c1', tipo: 'ingreso', monto: 500, categoriaId: 'anulacion-deposito', categoriaNombre: 'Anulación de depósito', anulaA: 'd2', creadoEnMs: 2600, motivo: 'Boleta mal' }),
  mov({ requestId: 'i0', tipo: 'ingreso', monto: 70, creadoEnMs: 1150 }),
  mov({ requestId: 'i1', tipo: 'ingreso', monto: 80, categoriaId: 'otro-ingreso', categoriaNombre: 'Otro ingreso', creadoEnMs: 1250 }),
];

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

  it('caja con tipos: porTipo, depósitos, estado, referencia y CSV iguales; el nombre del tipo es el del movimiento más reciente', () => {
    for (const movimientos of [juegoTipos(), [...juegoTipos()].reverse()]) {
      const e = { movimientos, cobros: [], declaradas: DECLARADAS };
      const doble = reporteCajaDoble(e as never);
      const modulo = reporteCaja(e);
      expect(doble).toEqual(modulo);
      expect(csvReporteCajaDoble(doble)).toBe(csvReporteCaja(modulo));
      const t = modulo.totales['BOB']!;
      expect(doble.totales['BOB']!.egresos.porTipo).toEqual(t.egresos.porTipo);
      expect(t.egresos.porTipo).toEqual({
        'sin-tipo': { nombre: 'Sin tipo', cantidad: 1, monto: 100 },
        taxi: { nombre: 'Transporte', cantidad: 2, monto: 500 },
        'deposito-banco': { nombre: 'Depósito en banco', cantidad: 2, monto: 1500 },
      });
      expect(t.ingresos.porTipo).toEqual({
        'sin-tipo': { nombre: 'Sin tipo', cantidad: 1, monto: 70 },
        'anulacion-deposito': { nombre: 'Anulación de depósito', cantidad: 1, monto: 500 },
        'otro-ingreso': { nombre: 'Otro ingreso', cantidad: 1, monto: 80 },
      });
      expect(doble.totales['BOB']!.depositos).toEqual(t.depositos);
      expect(t.depositos).toEqual({ cantidad: 2, monto: 1500, luegoAnulados: { cantidad: 1, monto: 500 }, neto: 1000 });
      const fila = (id: string) => modulo.filas.find((f) => f.movimientoId === id)!;
      expect(doble.filas.find((f) => f.movimientoId === 'd2')).toEqual(fila('d2'));
      expect(fila('d2')).toMatchObject({ estado: 'anulado', referencia: 'c1', banco: 'Banco Mercantil', categoriaId: 'deposito-banco' });
      expect(fila('d1')).toMatchObject({ estado: 'vigente', referencia: null, banco: 'Banco Unión' });
      expect(fila('c1')).toMatchObject({ estado: 'vigente', referencia: 'd2', categoriaId: 'anulacion-deposito' });
      expect(fila('m0')).toMatchObject({ categoriaId: 'sin-tipo', categoria: 'Sin tipo', estado: 'vigente', banco: null });
      const csv = csvReporteCaja(modulo);
      expect(csv).toContain('Anulado');
      expect(csv).toContain('Banco Mercantil');
      expect(csv).toContain('Sin tipo');
    }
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

  it('margen y utilidad: filas, totales, avisos y CSV, con conversión, anulaciones, ventas sin cotización y sin costo', () => {
    const cot = (par: string, valor: number): NonNullable<VentaPos['cotizacion']> => ({ cotizacionId: 'c1', par, valor, fecha: '2026-11-04', fuente: 'manual', estado: 'vigente' });
    const bob = venta({ moneda: 'BOB', total: 69600, cotizacion: cot('BOB/USD', 6.96) });
    const bobAnulada = anulada(venta({ moneda: 'BOB', total: 13920, cotizacion: cot('BOB/USD', 6.96), creadoEnMs: -1000 }));
    const usd = venta({ moneda: 'USD', total: 5000 });
    const sinCotizacion = venta({ moneda: 'ARS', total: 900000 });
    const e = { ventasCreadas: [bob, usd, sinCotizacion], ventasAnuladas: [bobAnulada], declaradas: DECLARADAS };
    const costos: Record<string, CostoVenta> = {
      [bob.ventaId]: { monedaCosto: 'USD', costo: 6000.4, sinCosto: 0 }, [usd.ventaId]: { monedaCosto: 'USD', costo: 2000, sinCosto: 3 }, [bobAnulada.ventaId]: { monedaCosto: 'USD', costo: 1000, sinCosto: 0 },
    };
    const doble = reporteMargenDoble(e as never, costos, 'USD');
    const modulo = reporteMargen(e, costos, 'USD');
    expect(doble).toEqual(modulo);
    expect(modulo.avisos).toHaveLength(2);
    expect(csvReporteMargenDoble(doble)).toBe(csvReporteMargen(modulo));
  });

  it('repartir en centavos da lo mismo', () => {
    for (const [total, pesos] of [[100, [1, 1, 1]], [-7, [3, 5]], [5, [0, 0]], [0, [2, 3]]] as const) expect(repartirEnCentavosDoble(total, pesos)).toEqual(repartirEnCentavos(total, pesos));
  });
});
