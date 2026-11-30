import {
  AGRUPACIONES_REPORTE, csvReporteAgrupado, csvReporteAnulaciones, csvReporteCaja, csvReporteCierres, csvReporteCreditos, csvReporteDescuentos, importesDeVenta, leerAnulacionDetalle, leerCreditoReporte, leerTurnoCerrado,
  repartirEnCentavos, reporteAgrupado, reporteAnulaciones, reporteCaja, reporteCierres, reporteCreditos, reporteDescuentos, reporteMedios, reporteProductos, reporteVentas, resumirPeriodo,
  type AgrupacionVentas, type AnulacionDetalle, type CobroCredito, type CreditoReporte, type EntradaResumenPeriodo, type MovimientoCaja, type ReporteVentas, type TurnoCerrado, type VentaPos,
} from '@novutienda/pos';
import { describe, expect, it } from 'vitest';
import { UUID } from './ayudas.js';

const DIA = 86_400_000;
const base: EntradaResumenPeriodo = { ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos: [], truncado: false, declaradas: ['BOB', 'USD'] };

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
const anulada = (v: VentaPos, anuladaEnMs = 5000): VentaPos => ({ ...v, estado: 'anulada', anuladaEnMs });
const detalle = (v: VentaPos, extra: Partial<AnulacionDetalle> = {}): AnulacionDetalle => ({
  ventaId: v.ventaId, turnoIdReembolso: 't1', moneda: v.moneda, reembolsos: [{ medio: 'efectivo', monto: v.total }], creditoCancelado: 0, creadoEnMs: 5000,
  motivo: 'Error de precio', motivoAprobador: 'Verificado', solicitadoPor: 'u1', aprobadoPor: 'sup1', ...extra,
});
const cobro = (p: Partial<CobroCredito>): CobroCredito => ({ requestId: 'r', ventaId: 'v', turnoId: 't1', moneda: 'BOB', medio: 'efectivo', monto: 100, registradoPor: 'u1', creadoEnMs: 1500, ...p });
const mov = (p: Partial<MovimientoCaja>): MovimientoCaja => ({ requestId: 'r', tipo: 'ingreso', moneda: 'BOB', monto: 100, motivo: 'm', turnoId: 't1', registradoPor: 'u1', creadoEnMs: 1500, ...p });

const linea = (productoId: string, cantidad: number, precioUnitario: number, nombre = productoId): VentaPos['lineas'][number] => ({ productoId, nombre, cantidad, precioUnitario, almacenId: 'tienda', series: [] });

/** Un período con dos vendedores, dos cajas, dos turnos, dos monedas y una venta de «ayer» anulada «hoy». */
function periodo(): EntradaResumenPeriodo {
  const a = venta({ cajeroUid: 'u1', turnoId: 't1', cajaId: 'c1', lineas: [linea('p1', 2, 3000), linea('p2', 1, 4000)], subtotal: 10000, total: 9500, descuento: { monto: 500, motivo: 'cliente frecuente', aprobadoPor: 'sup1' } });
  const b = venta({ cajeroUid: 'u2', turnoId: 't2', cajaId: 'c2', lineas: [linea('p1', 1, 3000)], subtotal: 3000, total: 3000 });
  const usd = venta({ cajeroUid: 'u1', turnoId: 't1', cajaId: 'c1', moneda: 'USD', lineas: [linea('p3', 3, 500)], subtotal: 1500, total: 1500 });
  const ayer = anulada(venta({ cajeroUid: 'u2', turnoId: 't0', cajaId: 'c2', creadoEnMs: -1000, lineas: [linea('p2', 1, 4000)], subtotal: 4000, total: 4000 }));
  const anuladaHoy = anulada(venta({ cajeroUid: 'u1', turnoId: 't1', cajaId: 'c1', lineas: [linea('p1', 1, 3000)], subtotal: 3000, total: 3000 }));
  return {
    ...base,
    ventasCreadas: [a, b, usd, anuladaHoy],
    ventasAnuladas: [ayer, anuladaHoy],
    anulaciones: [detalle(ayer), detalle(anuladaHoy)],
    cobros: [cobro({ monto: 700, moneda: 'USD' })],
    movimientos: [mov({ monto: 1000 }), mov({ tipo: 'egreso', monto: 300 })],
  };
}

describe('invariantes: Σ del reporte == resumen del mismo período', () => {
  const entrada = periodo();
  const resumen = resumirPeriodo(entrada);

  it.each(['vendedor', 'caja', 'turno', 'moneda'] as AgrupacionVentas[])('ventas por %s: Σ neto, total, bruto y descuentos por moneda == resumen', (agrupacion) => {
    const r = reporteVentas(entrada, agrupacion);
    for (const m of resumen.monedas) {
      const filas = r.filas.filter((f) => f.moneda === m);
      const s = (campo: 'neto' | 'total' | 'bruto' | 'descuentos' | 'anulado' | 'ventas'): number => filas.reduce((x, f) => x + f[campo], 0);
      const rm = resumen.porMoneda[m];
      expect(s('neto')).toBe(rm?.neto);
      expect(s('total')).toBe(rm?.vendido.total);
      expect(s('bruto')).toBe(rm?.vendido.bruto);
      expect(s('descuentos')).toBe(rm?.vendido.descuentos.monto);
      expect(s('anulado')).toBe(rm?.anulado.monto);
      expect(s('ventas')).toBe(rm?.vendido.cantidad);
      expect(r.totales[m]?.neto).toBe(rm?.neto);
    }
  });

  it('la venta de ayer anulada hoy resta a la clave de la venta original en cada agrupación', () => {
    const ayerNeto = (a: AgrupacionVentas, clave: string): number | undefined => reporteVentas(entrada, a).filas.find((f) => f.moneda === 'BOB' && f.clave === clave)?.neto;
    // u2/c2/t2 vendió 3000 hoy; la venta de ayer (turno t0) de u2/c2 se anuló hoy por 4000.
    expect(ayerNeto('vendedor', 'u2')).toBe(3000 - 4000);
    expect(ayerNeto('caja', 'c2')).toBe(3000 - 4000);
    expect(ayerNeto('turno', 't0')).toBe(-4000);
    const t0 = reporteVentas(entrada, 'turno').filas.find((f) => f.clave === 't0');
    expect(t0).toMatchObject({ ventas: 0, total: 0, anulado: 4000 });
    expect(ayerNeto('moneda', 'BOB')).toBe(resumen.porMoneda['BOB']?.neto);
  });

  it('dos monedas: nunca se suman y salen en el orden declarado', () => {
    const r = reporteVentas(entrada, 'moneda');
    expect(r.monedas).toEqual(['BOB', 'USD']);
    expect(r.filas.map((f) => f.moneda)).toEqual(['BOB', 'USD']);
    expect(r.totales['USD']?.total).toBe(1500);
  });

  it('cobrado por medio: cada celda == cobradoPorMedio del resumen', () => {
    const r = reporteMedios(entrada);
    for (const f of r.filas) expect(f.cobrado).toBe(resumen.porMoneda[f.moneda]?.cobradoPorMedio[f.clave]);
    expect(r.filas.filter((f) => f.moneda === 'BOB')).toHaveLength(4);
    for (const m of resumen.monedas) {
      const c = resumen.porMoneda[m]?.cobradoPorMedio;
      expect(r.totales[m]?.cobrado).toBe((c?.efectivo ?? 0) + (c?.qr ?? 0) + (c?.transferencia ?? 0) + (c?.credito ?? 0));
    }
  });

  it.each(['producto', 'categoria', 'marca'] as const)('por %s: Σ importe por moneda == neto del resumen', (agrupacion) => {
    const r = reporteProductos(entrada, agrupacion, { p1: { categoria: 'Bebidas', marca: 'X' }, p2: { categoria: null, marca: 'X' } });
    for (const m of resumen.monedas) {
      expect(r.filas.filter((f) => f.moneda === m).reduce((s, f) => s + f.importe, 0)).toBe(resumen.porMoneda[m]?.neto);
      expect(r.totales[m]?.importe).toBe(resumen.porMoneda[m]?.neto);
    }
  });

  it('descuentos: Σ descuento == resumen.vendido.descuentos.monto y cantidad == cantidad del resumen', () => {
    const r = reporteDescuentos(entrada.ventasCreadas, ['BOB', 'USD']);
    expect(r.totales['BOB']?.descuento).toBe(resumen.porMoneda['BOB']?.vendido.descuentos.monto);
    expect(r.totales['BOB']?.cantidad).toBe(resumen.porMoneda['BOB']?.vendido.descuentos.cantidad);
    expect(r.filas[0]).toMatchObject({ descuento: 500, aprobadoPor: 'sup1', motivo: 'cliente frecuente', estado: 'confirmada' });
  });

  it('descuento dentro del tope del rol: aprobadoPor null', () => {
    const r = reporteDescuentos([venta({ subtotal: 1000, total: 900, descuento: { monto: 100, motivo: 'x' } })]);
    expect(r.filas[0]?.aprobadoPor).toBeNull();
  });

  it('caja: totales por moneda y tipo == ingresos, egresos y cobrosCredito del resumen', () => {
    const r = reporteCaja(entrada);
    for (const m of resumen.monedas) {
      const rm = resumen.porMoneda[m];
      const t = r.totales[m];
      expect(t?.ingresos ?? { cantidad: 0, monto: 0 }).toEqual(rm?.ingresos);
      expect(t?.egresos ?? { cantidad: 0, monto: 0 }).toEqual(rm?.egresos);
      expect(t?.cobrosCredito ?? { cantidad: 0, monto: 0 }).toEqual(rm?.cobrosCredito);
    }
  });

  it('anulaciones: una fila por anulación con recibo, motivos y reembolsos; Σ total == anulado del resumen', () => {
    const r = reporteAnulaciones({ anulaciones: entrada.anulaciones as readonly AnulacionDetalle[], ventasAnuladas: entrada.ventasAnuladas, declaradas: ['BOB', 'USD'] });
    expect(r.filas).toHaveLength(2);
    expect(r.totales['BOB']?.total).toBe(resumen.porMoneda['BOB']?.anulado.monto);
    expect(r.totales['BOB']?.cantidad).toBe(resumen.porMoneda['BOB']?.anulado.cantidad);
    expect(r.filas[0]).toMatchObject({ motivo: 'Error de precio', solicitadoPor: 'u1', aprobadoPor: 'sup1', motivoAprobador: 'Verificado', creditoCancelado: 0 });
    expect(r.filas[0]?.recibo).toMatch(/^A-\d+$/);
    expect(r.filas[0]?.reembolsos.efectivo).toBeGreaterThan(0);
  });
});

describe('prorrateo del descuento', () => {
  it('3 líneas con un descuento que no divide exacto: Σ importe == total de la venta', () => {
    const v = venta({ lineas: [linea('a', 1, 3333), linea('b', 2, 3333), linea('c', 1, 1)], subtotal: 3333 + 6666 + 1, total: 9999 - 7 + 1, descuento: { monto: 7, motivo: 'x' } });
    // subtotal 10000, descuento 7 → total 9993.
    expect(v.subtotal - v.total).toBe(7);
    const partes = importesDeVenta(v);
    expect(partes.reduce((s, p) => s + p.importe, 0)).toBe(v.total);
    expect(partes.every((p) => Number.isInteger(p.importe))).toBe(true);
  });

  it('mayor resto: reparte los centavos sobrantes a los restos más grandes y siempre suma exacto', () => {
    expect(repartirEnCentavos(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(repartirEnCentavos(7, [3333, 6666, 1])).toEqual([2, 5, 0]);
    for (const [total, pesos] of [[1, [5, 5, 5]], [100, [1, 2, 3, 4]], [-5, [7, 3]], [0, [4, 4]], [99, [0, 0, 0]], [123456789, [99999999, 3, 77]]] as const) {
      expect(repartirEnCentavos(total, pesos).reduce((s, x) => s + x, 0)).toBe(total);
    }
  });

  it('los productos de una venta con descuento suman el neto del resumen', () => {
    const v = venta({ lineas: [linea('a', 1, 3333), linea('b', 2, 3333), linea('c', 1, 1)], subtotal: 10000, total: 9993, descuento: { monto: 7, motivo: 'x' } });
    const r = reporteProductos({ ...base, ventasCreadas: [v] }, 'producto');
    expect(r.totales['BOB']?.importe).toBe(9993);
    expect(r.totales['BOB']?.unidades).toBe(4);
  });

  it('una venta anulada en el período resta unidades e importe por fecha de anulación', () => {
    const v = venta({ lineas: [linea('a', 2, 1000), linea('b', 1, 500)], subtotal: 2500, total: 2400, descuento: { monto: 100, motivo: 'x' } });
    const hoy = reporteProductos({ ...base, ventasCreadas: [], ventasAnuladas: [anulada(v)] }, 'producto');
    expect(hoy.filas.find((f) => f.productoId === 'a')).toMatchObject({ unidades: -2 });
    expect(hoy.totales['BOB']?.importe).toBe(-2400);
  });
});

describe('categoría y marca', () => {
  const entrada: EntradaResumenPeriodo = { ...base, ventasCreadas: [venta({ lineas: [linea('p1', 1, 1000), linea('p2', 1, 2000)], subtotal: 3000, total: 3000 })] };
  it('sin mapa o con producto ausente: «Sin categoría» y «Sin marca»', () => {
    expect(reporteProductos(entrada, 'categoria').filas.map((f) => f.clave)).toEqual(['Sin categoría']);
    expect(reporteProductos(entrada, 'marca').filas.map((f) => f.clave)).toEqual(['Sin marca']);
    const r = reporteProductos(entrada, 'categoria', { p1: { categoria: 'Bebidas', marca: null } });
    expect(r.filas.map((f) => [f.clave, f.importe])).toEqual([['Sin categoría', 2000], ['Bebidas', 1000]]);
    expect(reporteProductos(entrada, 'marca', { p1: { categoria: null, marca: 'Acme' } }).filas.find((f) => f.clave === 'Acme')?.importe).toBe(1000);
  });
  it('lleva el rótulo «según la categoría y marca vigentes» en el reporte y en el CSV; el de producto no', () => {
    const r = reporteProductos(entrada, 'categoria');
    expect(r.nota).toBe('según la categoría y marca vigentes');
    expect(csvReporteAgrupado(r)).toContain('según la categoría y marca vigentes');
    expect(reporteProductos(entrada, 'producto').nota).toBeUndefined();
  });
});

describe('CSV: mismas filas, neutralizado y con la suma de la columna igual al total', () => {
  const columna = (csv: string, indice: number): number[] =>
    csv.trim().split('\r\n').slice(1).map((l) => Math.round(Number(l.split(',')[indice]) * 100));

  it.each(AGRUPACIONES_REPORTE)('agrupación %s: la columna de importes suma el neto del resumen por moneda', (agrupacion) => {
    const entrada = periodo();
    const resumen = resumirPeriodo(entrada);
    const r = reporteAgrupado(entrada, agrupacion);
    const csv = csvReporteAgrupado(r);
    const lineas = csv.trim().split('\r\n');
    expect(lineas).toHaveLength(r.filas.length + 1);
    const colMoneda = lineas[0]?.split(',').indexOf('Moneda') ?? -1;
    const colImporte = agrupacion === 'medio' ? 2 : agrupacion === 'producto' ? 4 : agrupacion === 'categoria' || agrupacion === 'marca' ? 3 : 7;
    const importes = columna(csv, colImporte);
    for (const m of resumen.monedas) {
      const suma = lineas.slice(1).reduce((s, l, i) => (l.split(',')[colMoneda] === m ? s + (importes[i] ?? 0) : s), 0);
      if (agrupacion === 'medio') {
        const c = resumen.porMoneda[m]?.cobradoPorMedio;
        expect(suma).toBe((c?.efectivo ?? 0) + (c?.qr ?? 0) + (c?.transferencia ?? 0) + (c?.credito ?? 0));
      } else {
        expect(suma).toBe(resumen.porMoneda[m]?.neto);
      }
    }
  });

  it('una celda maliciosa «=HYPERLINK(…)» sale neutralizada en cada CSV y no en las cifras', () => {
    const malo = '=HYPERLINK("http://x","clic")';
    const v = venta({ cajeroUid: malo, turnoId: '@cmd', lineas: [linea('p1', 1, 1000, '+SUMA(A1)')], subtotal: 1000, total: 900, descuento: { monto: 100, motivo: malo, aprobadoPor: '-1+1' } });
    const sinAprobar = anulada(venta({ lineas: [linea('p1', 1, 1000, '+SUMA(A1)')], subtotal: 1000, total: 1000 }));
    const e: EntradaResumenPeriodo = { ...base, ventasCreadas: [v], ventasAnuladas: [sinAprobar], anulaciones: [detalle(sinAprobar, { motivo: malo, motivoAprobador: '=1+1', solicitadoPor: '@a' })], movimientos: [mov({ motivo: malo, comprobante: '+9' })] };
    const csvs = [
      csvReporteAgrupado(reporteVentas(e, 'vendedor')), csvReporteAgrupado(reporteVentas(e, 'turno')), csvReporteAgrupado(reporteProductos(e, 'producto')),
      csvReporteAnulaciones(reporteAnulaciones({ anulaciones: e.anulaciones as AnulacionDetalle[], ventasAnuladas: e.ventasAnuladas })), csvReporteDescuentos(reporteDescuentos(e.ventasCreadas)), csvReporteCaja(reporteCaja(e)),
    ];
    for (const csv of csvs) {
      for (const celda of csv.matchAll(/(?:^|,|\r\n)("(?:[^"]|"")*"|[^,\r\n]*)/g)) {
        const t = (celda[1] ?? '').replace(/^"/, '');
        expect(/^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)).toBe(false);
      }
    }
    expect(csvs[0]).toContain(`"'=HYPERLINK(""http://x"",""clic"")"`);
    expect(csvs[4]).toContain("'-1+1");
    expect(csvs[5]).toContain("'+9");
  });

  it('encabezados en español y fecha en UTC', () => {
    const csv = csvReporteCaja(reporteCaja({ movimientos: [mov({ creadoEnMs: Date.UTC(2026, 10, 3, 14, 5) })], cobros: [cobro({ creadoEnMs: Date.UTC(2026, 10, 3, 15, 0) })] }));
    expect(csv.split('\r\n')[0]).toBe('Fecha y hora (UTC),Turno,Tipo,Tipo de movimiento,Moneda,Monto,Medio,Banco,Motivo,Comprobante,Estado,Referencia,Registrado por');
    expect(csv).toContain('2026-11-03T14:05:00.000Z,t1,Ingreso,Sin tipo,BOB,1.00,,,m,,Vigente,,u1');
    expect(csv).toContain('Cobro de crédito,,BOB,1.00,efectivo');
  });
});

describe('cierres de turno', () => {
  const turno = (p: Partial<TurnoCerrado> & { turnoId: string }): TurnoCerrado => ({
    cajaId: 'caja-1', cajeroUid: 'u1', estado: 'cerrado', apertura: { BOB: 10000, USD: 0 }, totales: {}, abiertoEnMs: 1000, cerradoEnMs: 9000, esperado: { BOB: 50000, USD: 1000 },
    contado: { BOB: 49000, USD: 1200 }, diferencia: { BOB: -1000, USD: 200 }, cerradoPor: 'sup1', ...p,
  });
  it('una fila por turno y moneda y totales de faltante, sobrante y diferencia', () => {
    const r = reporteCierres([
      turno({ turnoId: 't2', cerradoEnMs: 9500, estado: 'cerrado_forzado', motivoCierre: 'Se fue sin cerrar', diferencia: { BOB: 300, USD: 0 }, contado: { BOB: 50300, USD: 1000 } }),
      turno({ turnoId: 't1' }),
    ], ['BOB', 'USD']);
    expect(r.filas.map((f) => `${f.turnoId}/${f.moneda}`)).toEqual(['t1/BOB', 't1/USD', 't2/BOB', 't2/USD']);
    expect(r.filas[0]).toMatchObject({ apertura: 10000, esperado: 50000, contado: 49000, diferencia: -1000, estado: 'cerrado', cerradoPor: 'sup1', motivoCierre: null });
    expect(r.filas[2]).toMatchObject({ estado: 'cerrado_forzado', motivoCierre: 'Se fue sin cerrar' });
    expect(r.totales['BOB']).toEqual({ turnos: 2, faltante: -1000, sobrante: 300, diferencia: -700 });
    expect(r.totales['USD']).toEqual({ turnos: 2, faltante: 0, sobrante: 200, diferencia: 200 });
    const csv = csvReporteCierres(r);
    expect(csv).toContain('Cierre forzado');
    expect(csv.trim().split('\r\n')).toHaveLength(5);
  });
  it('leerTurnoCerrado valida y rechaza un turno abierto', () => {
    const doc = { turnoId: 't1', cajaId: 'c', cajeroUid: 'u', estado: 'cerrado', apertura: { BOB: 1 }, totales: {}, abiertoEnMs: 1, cerradoEnMs: 2, esperado: { BOB: 1 }, contado: { BOB: 1 }, diferencia: { BOB: 0 }, cerradoPor: 'x' };
    expect(leerTurnoCerrado(doc).diferencia).toEqual({ BOB: 0 });
    expect(() => leerTurnoCerrado({ ...doc, estado: 'abierto' })).toThrow();
    expect(() => leerTurnoCerrado({ ...doc, diferencia: { bob: 1 } })).toThrow();
  });
});

describe('créditos pendientes', () => {
  const ahora = 200 * DIA;
  const credito = (id: string, dias: number, extra: Partial<CreditoReporte> = {}): CreditoReporte => ({
    ventaId: id, estado: 'pendiente', moneda: 'BOB', monto: 1000, cobrado: 0, saldo: 1000, cajeroUid: 'u1', creadoEnMs: ahora - dias * DIA, ...extra,
  });
  it('tramos con fechas límite: 30, 31, 60, 61, 90 y 91 días', () => {
    const r = reporteCreditos([credito('d30', 30), credito('d31', 31), credito('d60', 60), credito('d61', 61), credito('d90', 90), credito('d91', 91), credito('d0', 0, { saldo: 500 })], ahora, ['BOB']);
    const tramo = (id: string): string | undefined => r.filas.find((f) => f.ventaId === id)?.tramo;
    expect([tramo('d0'), tramo('d30'), tramo('d31'), tramo('d60'), tramo('d61'), tramo('d90'), tramo('d91')]).toEqual(['0-30', '0-30', '31-60', '31-60', '61-90', '61-90', '>90']);
    expect(r.totales['BOB']?.tramos).toEqual({ '0-30': { cantidad: 2, saldo: 1500 }, '31-60': { cantidad: 2, saldo: 2000 }, '61-90': { cantidad: 2, saldo: 2000 }, '>90': { cantidad: 1, saldo: 1000 } });
    expect(r.totales['BOB']).toMatchObject({ cantidad: 7, saldo: 6500 });
    expect(r.filas.find((f) => f.ventaId === 'd91')?.diasDeAntiguedad).toBe(91);
  });
  it('solo pendientes con saldo > 0; por moneda; la antigüedad nunca es negativa', () => {
    const r = reporteCreditos([credito('a', 10), credito('b', 10, { saldo: 0 }), credito('c', 10, { estado: 'cobrado' }), credito('d', 10, { moneda: 'USD' }), credito('e', -3)], ahora, ['BOB', 'USD']);
    expect(r.filas.map((f) => f.ventaId).sort()).toEqual(['a', 'd', 'e']);
    expect(r.monedas).toEqual(['BOB', 'USD']);
    expect(r.filas.find((f) => f.ventaId === 'e')?.diasDeAntiguedad).toBe(0);
  });
  it('un crédito anterior al 04/11/2026 (sin cajeroUid) no rompe el reporte: vendedor null y celda vacía en el CSV', () => {
    const viejo = leerCreditoReporte({ ventaId: 'vieja', moneda: 'BOB', monto: 1000, saldo: 600, cobrado: 400, estado: 'pendiente', creadoEnMs: 1 });
    expect(viejo.cajeroUid).toBeNull();
    const r = reporteCreditos([viejo], 5 * DIA);
    expect(r.filas[0]?.cajeroUid).toBeNull();
    expect(csvReporteCreditos(r).split('\n')[1]).toMatch(/^vieja,BOB,[^,]+,[^,]+,[^,]+,,/);
  });
  it('el lector no copia el deudor y la salida no lo lleva', () => {
    const doc = { ventaId: 'v', deudor: 'Ana Pérez', moneda: 'BOB', monto: 1000, saldo: 600, cobrado: 400, cobradoPorMedio: {}, estado: 'pendiente', aprobadoPor: 's', cajeroUid: 'u1', turnoId: 't', creadoEnMs: 1 };
    const c = leerCreditoReporte(doc);
    expect(JSON.stringify(c)).not.toMatch(/Ana|deudor/);
    const r = reporteCreditos([c], 5 * DIA);
    expect(JSON.stringify(r)).not.toMatch(/Ana|deudor/);
    expect(csvReporteCreditos(r)).not.toMatch(/Ana|deudor|Deudor/);
    expect(() => leerCreditoReporte({ ...doc, saldo: 'x' })).toThrow();
  });
});

describe('sin datos personales del cliente', () => {
  it('ningún reporte ni CSV lleva cliente, deudor ni teléfono', () => {
    const conCliente = (v: VentaPos): VentaPos => ({ ...v, cliente: { nombre: 'Juana Quispe', telefono: '70012345' } });
    const v1 = conCliente(venta({ subtotal: 1000, total: 900, descuento: { monto: 100, motivo: 'x' } }));
    const v2 = anulada(conCliente(venta({ subtotal: 2000, total: 2000 })));
    const e: EntradaResumenPeriodo = { ...base, ventasCreadas: [v1, v2], ventasAnuladas: [v2], anulaciones: [detalle(v2)], cobros: [cobro({})], movimientos: [mov({})] };
    const salidas: unknown[] = [
      ...AGRUPACIONES_REPORTE.map((a) => reporteAgrupado(e, a)),
      reporteAnulaciones({ anulaciones: e.anulaciones as AnulacionDetalle[], ventasAnuladas: e.ventasAnuladas }), reporteDescuentos(e.ventasCreadas), reporteCaja(e),
      reporteCierres([]), reporteCreditos([], 0),
    ];
    const textos = [
      JSON.stringify(salidas),
      ...AGRUPACIONES_REPORTE.map((a) => csvReporteAgrupado(reporteAgrupado(e, a))),
      csvReporteAnulaciones(reporteAnulaciones({ anulaciones: e.anulaciones as AnulacionDetalle[], ventasAnuladas: e.ventasAnuladas })), csvReporteDescuentos(reporteDescuentos(e.ventasCreadas)), csvReporteCaja(reporteCaja(e)),
    ];
    for (const t of textos) {
      expect(t).not.toMatch(/Juana|Quispe|70012345|telefono|deudor|"cliente"/i);
    }
    for (const r of salidas as ReporteVentas[]) {
      for (const f of r.filas as readonly object[]) expect(Object.keys(f)).not.toEqual(expect.arrayContaining(['cliente']));
    }
  });

  it('leerAnulacionDetalle toma lo que el documento guarda y exige quién solicitó y aprobó', () => {
    const doc = { ventaId: 'v', turnoIdReembolso: 't', moneda: 'BOB', motivo: 'm', motivoAprobador: 'ma', solicitadoPor: 'u', aprobadoPor: 's', reembolsos: [{ medio: 'qr', monto: 5 }], creditoCancelado: 0, creadoEnMs: 9 };
    expect(leerAnulacionDetalle(doc)).toMatchObject({ ventaId: 'v', motivo: 'm', motivoAprobador: 'ma', solicitadoPor: 'u', aprobadoPor: 's', creadoEnMs: 9 });
    expect(() => leerAnulacionDetalle({ ...doc, aprobadoPor: undefined })).toThrow();
  });
});
