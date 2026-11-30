import { csvReporteMargen, reporteMargen, resumirPeriodo, type CostoVenta, type EntradaResumenPeriodo, type VentaPos } from '@novutienda/pos';
import { describe, expect, it } from 'vitest';
import { UUID } from './ayudas.js';

// Margen = neto convertido − costo neto, en la moneda de costo; el neto es el del resumen del período.
let n = 0;
const cot = (par: string, valor: number): NonNullable<VentaPos['cotizacion']> => ({ cotizacionId: 'c1', par, valor, fecha: '2026-11-04', fuente: 'manual', estado: 'vigente' });
function venta(p: Partial<VentaPos> & { total: number }): VentaPos {
  n += 1;
  return {
    ventaId: UUID(n), turnoId: 't1', cajaId: 'c1', cajeroUid: 'u1', estado: 'confirmada', moneda: 'USD', mercado: 'BO', cotizacion: null,
    lineas: [{ productoId: 'p1', nombre: 'P1', cantidad: 2, precioUnitario: p.total / 2, almacenId: 'tienda', series: [] }],
    subtotal: p.total, pagos: [], serie: 'A', receiptNo: n, creadoEnMs: 1000, ...p,
  } as VentaPos;
}
const anulada = (v: VentaPos): VentaPos => ({ ...v, estado: 'anulada', anuladaEnMs: 5000 });
const entrada = (creadas: VentaPos[], anuladas: VentaPos[] = []): EntradaResumenPeriodo => ({ ventasCreadas: creadas, ventasAnuladas: anuladas, anulaciones: [], cobros: [], movimientos: [], truncado: false, declaradas: ['BOB', 'USD', 'ARS'] });
const costo = (v: VentaPos, c: number, sinCosto = 0, monedaCosto = 'USD'): [string, CostoVenta] => [v.ventaId, { monedaCosto, costo: c, sinCosto }];
const costos = (...xs: [string, CostoVenta][]): Record<string, CostoVenta> => Object.fromEntries(xs);

describe('reporteMargen', () => {
  it('misma moneda que el costo: no convierte', () => {
    const a = venta({ total: 10000 });
    const b = venta({ total: 5000 });
    const r = reporteMargen(entrada([a, b]), costos(costo(a, 6000), costo(b, 2000)), 'USD');
    expect(r.filas).toEqual([{ moneda: 'USD', ventas: 2, neto: 15000, netoConvertido: 15000, costo: 8000, margen: 7000, porcentaje: 46.7 }]);
    expect(r.totales).toEqual({ ventas: 2, netoConvertido: 15000, costo: 8000, margen: 7000, porcentaje: 46.7 });
    expect(r.avisos).toEqual([]);
    expect(r.sinCosto).toBe(0);
  });

  it('convierte con la cotización guardada en la venta (par moneda de venta / moneda de costo)', () => {
    const a = venta({ moneda: 'BOB', total: 69600, cotizacion: cot('BOB/USD', 6.96) }); // 100,00 USD
    const b = venta({ moneda: 'ARS', total: 1_000_000, cotizacion: cot('ARS/USD', 1000) }); // 10,00 USD
    const r = reporteMargen(entrada([a, b]), costos(costo(a, 6000), costo(b, 400)), 'USD');
    expect(r.filas).toEqual([
      { moneda: 'BOB', ventas: 1, neto: 69600, netoConvertido: 10000, costo: 6000, margen: 4000, porcentaje: 40 },
      { moneda: 'ARS', ventas: 1, neto: 1_000_000, netoConvertido: 1000, costo: 400, margen: 600, porcentaje: 60 },
    ]);
    expect(r.totales).toMatchObject({ netoConvertido: 11000, costo: 6400, margen: 4600, porcentaje: 41.8 });
  });

  it('redondea la conversión al centavo entero más cercano', () => {
    const a = venta({ moneda: 'BOB', total: 1000, cotizacion: cot('BOB/USD', 6.96) }); // 143,678… → 144
    expect(reporteMargen(entrada([a]), costos(costo(a, 0)), 'USD').filas[0]?.netoConvertido).toBe(144);
  });

  it('una venta en otra moneda sin cotización utilizable no entra y se avisa', () => {
    const sin = venta({ moneda: 'BOB', total: 7000 });
    const otroPar = venta({ moneda: 'BOB', total: 7000, cotizacion: cot('ARS/USD', 1000) });
    const cero = venta({ moneda: 'BOB', total: 7000, cotizacion: cot('BOB/USD', 0) });
    const ok = venta({ total: 1000 });
    const r = reporteMargen(entrada([sin, otroPar, cero, ok]), costos(costo(sin, 99), costo(ok, 400)), 'USD');
    expect(r.ventasSinConversion).toBe(3);
    expect(r.filas.map((f) => f.moneda)).toEqual(['USD']);
    expect(r.totales).toMatchObject({ netoConvertido: 1000, costo: 400, margen: 600 });
    expect(r.avisos).toEqual(['3 ventas no entran al margen porque no tienen una cotización guardada para pasar su moneda a USD.']);
  });

  it('las anulaciones restan neto y costo; vendida y anulada en el período se cancelan', () => {
    const a = venta({ total: 10000 });
    const b = venta({ total: 4000 });
    const ayer = venta({ total: 6000, creadoEnMs: -1000 });
    const r = reporteMargen(entrada([a, b], [anulada(b), anulada(ayer)]), costos(costo(a, 5000), costo(b, 1500), costo(ayer, 2500)), 'USD');
    // a: +10000/-5000; b: vendida y anulada = 0; ayer anulada hoy: -6000 de neto y -2500 de costo.
    expect(r.filas).toEqual([{ moneda: 'USD', ventas: 2, neto: 4000, netoConvertido: 4000, costo: 2500, margen: 1500, porcentaje: 37.5 }]);
    expect(r.totales.netoConvertido).toBe(resumirPeriodo(entrada([a, b], [anulada(b), anulada(ayer)])).porMoneda['USD']?.neto);
  });

  it('suma las unidades sin costo y avisa «margen incompleto»; la venta sin dato del puerto cuenta sus unidades', () => {
    const a = venta({ total: 10000 });
    const b = venta({ total: 2000 });
    const c = venta({ total: 3000 });
    const r = reporteMargen(entrada([a, b, c]), costos(costo(a, 5000, 1), costo(b, 0, 2)), 'USD');
    expect(r.sinCosto).toBe(1 + 2 + 2); // c no vino del puerto: sus 2 unidades
    expect(r.avisos).toEqual(['Margen incompleto: 5 unidades sin costo cargado.']);
    expect(reporteMargen(entrada([a]), costos(costo(a, 5000, 1)), 'USD').avisos).toEqual(['Margen incompleto: 1 unidad sin costo cargado.']);
  });

  it('el costo sin costo de una venta cancelada por su anulación no avisa', () => {
    const a = venta({ total: 1000 });
    const r = reporteMargen(entrada([a], [anulada(a)]), costos(costo(a, 0, 3)), 'USD');
    expect(r.sinCosto).toBe(0);
    expect(r.avisos).toEqual([]);
  });

  it('neto 0: porcentaje 0, sin dividir', () => {
    const a = venta({ total: 1000 });
    const r = reporteMargen(entrada([a], [anulada(a)]), costos(costo(a, 300)), 'USD');
    expect(r.filas[0]).toMatchObject({ neto: 0, netoConvertido: 0, costo: 0, margen: 0, porcentaje: 0 });
    expect(r.totales.porcentaje).toBe(0);
    expect(reporteMargen(entrada([]), {}, 'USD')).toMatchObject({ filas: [], totales: { ventas: 0, margen: 0, porcentaje: 0 }, avisos: [] });
  });

  it('margen negativo (costo mayor que la venta)', () => {
    const a = venta({ total: 1000 });
    expect(reporteMargen(entrada([a]), costos(costo(a, 1500)), 'USD').totales).toMatchObject({ margen: -500, porcentaje: -50 });
  });

  it('moneda de costo distinta de las monedas de venta (BOB): convierte las USD con su cotización', () => {
    const a = venta({ moneda: 'USD', total: 1000, cotizacion: cot('USD/BOB', 0.1437) });
    const b = venta({ moneda: 'BOB', total: 5000 });
    const r = reporteMargen(entrada([a, b]), costos(costo(a, 0, 0, 'BOB'), costo(b, 2000, 0, 'BOB')), 'BOB');
    expect(r.monedaCosto).toBe('BOB');
    expect(r.filas.map((f) => [f.moneda, f.netoConvertido])).toEqual([['BOB', 5000], ['USD', 6959]]);
  });

  it('Σ filas == totales, y el CSV lleva filas, total y avisos con celdas neutralizadas', () => {
    const a = venta({ moneda: 'BOB', total: 69600, cotizacion: cot('BOB/USD', 6.96) });
    const b = venta({ total: 5000 });
    const sin = venta({ moneda: 'ARS', total: 100 });
    const r = reporteMargen(entrada([a, b, sin]), costos(costo(a, 6000, 1), costo(b, 2000)), 'USD');
    const s = (c: 'ventas' | 'netoConvertido' | 'costo' | 'margen'): number => r.filas.reduce((x, f) => x + f[c], 0);
    expect(r.totales).toMatchObject({ ventas: s('ventas'), netoConvertido: s('netoConvertido'), costo: s('costo'), margen: s('margen') });
    const csv = csvReporteMargen(r).split('\r\n');
    expect(csv[0]).toBe('Moneda de venta,Ventas,Neto en la moneda de venta,Neto en USD,Costo en USD,Margen en USD,% de margen');
    expect(csv[1]).toBe('BOB,1,696.00,100.00,60.00,40.00,40');
    expect(csv).toContain('Total,2,,150.00,80.00,70.00,46.7');
    expect(csv).toContain('Margen incompleto: 1 unidad sin costo cargado.');
    expect(csv.some((l) => l.startsWith('1 venta no entra'))).toBe(true);
  });
});
