import { manifiestoPos } from '@novutienda/pos';
import { describe, expect, it, vi } from 'vitest';
import { MAX_IDS_REPORTE, type CostoOperacion } from '../../plataforma/coordinador/reportes-pos.js';
import { accionesPos } from '../../plataforma/funciones/servidor/llamadas/pos.js';
import { contextoReportes } from './contexto-reportes.js';

// `reporteMargen` y el CSV `margen` del callable `pos`: solo el administrador, costo por el puerto del coordinador, en tandas.
const PERIODO = { desde: '2026-11-04T04:00:00.000Z', hasta: '2026-11-05T04:00:00.000Z', zona: 'America/La_Paz' };
const MS = Date.parse('2026-11-04T15:00:00.000Z');
const llamar = async (n: string, c: never, d: unknown): Promise<Record<string, unknown>> => (accionesPos[n] as unknown as { ejecutar(c: never, d: unknown): Promise<Record<string, unknown>> }).ejecutar(c, d);

let n = 0;
const cot = { cotizacionId: 'c1', par: 'BOB/USD', valor: 6.96, fecha: '2026-11-04', fuente: 'manual', estado: 'vigente' };
function venta(total: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  n += 1;
  return {
    ventaId: `v${n}`, turnoId: 't1', cajaId: 'c1', cajeroUid: 'u1', estado: 'confirmada', moneda: 'USD', mercado: 'BO', cotizacion: null,
    lineas: [{ productoId: 'p1', nombre: 'P1', cantidad: 2, precioUnitario: total / 2, almacenId: 'tienda', series: [] }],
    subtotal: total, total, pagos: [], serie: 'A', receiptNo: n, creadoEnMs: MS, ...extra,
  };
}
const costoDe = (costo: number, sinCosto = 0): CostoOperacion => ({ monedaCosto: 'USD', costo, sinCosto });

describe('manifiesto', () => {
  it('reporteMargen es solo del administrador; exportarReporteCsv sigue siendo de sup y adm', () => {
    const roles = (a: string): readonly string[] | undefined => (manifiestoPos.acciones ?? []).find((x) => x.nombre === a)?.roles;
    expect(roles('reporteMargen')).toEqual(['adm']);
    expect(roles('exportarReporteCsv')).toEqual(['sup', 'adm']);
  });
});

describe('pos.reporteMargen', () => {
  const ventas = (): Record<string, unknown>[] => [venta(10000), venta(69600, { moneda: 'BOB', cotizacion: cot }), venta(5000, { moneda: 'ARS' })];

  it('el administrador recibe el margen en la moneda de costo, con avisos; el costo viene del puerto', async () => {
    const docs = ventas();
    const costoDeOperaciones = vi.fn((_t: string, ids: readonly string[]) => Promise.resolve(Object.fromEntries(ids.map((id, i) => [id, costoDe(i === 0 ? 4000 : 6000, i === 1 ? 1 : 0)]))));
    const c = contextoReportes({ rol: 'adm', colecciones: { ventas: docs }, puerto: { costoDeOperaciones } });
    const r = await llamar('reporteMargen', c, PERIODO);
    expect(costoDeOperaciones).toHaveBeenCalledTimes(1);
    expect(costoDeOperaciones.mock.calls[0]?.[1]).toEqual(docs.map((d) => d['ventaId']));
    expect(r['monedaCosto']).toBe('USD');
    expect(r['filas']).toEqual([
      { moneda: 'BOB', ventas: 1, neto: 69600, netoConvertido: 10000, costo: 6000, margen: 4000, porcentaje: 40 },
      { moneda: 'USD', ventas: 1, neto: 10000, netoConvertido: 10000, costo: 4000, margen: 6000, porcentaje: 60 },
    ].sort((a, b) => ['BOB', 'USD'].indexOf(a.moneda) - ['BOB', 'USD'].indexOf(b.moneda)));
    expect(r['totales']).toMatchObject({ netoConvertido: 20000, costo: 10000, margen: 10000, porcentaje: 50 });
    expect(r['sinCosto']).toBe(1);
    expect(r['ventasSinConversion']).toBe(1);
    expect(r['avisos']).toEqual(['Margen incompleto: 1 unidad sin costo cargado.', '1 venta no entra al margen porque no tiene una cotización guardada para pasar su moneda a USD.']);
    expect(r['truncado']).toBe(false);
    expect(r['periodo']).toEqual(PERIODO);
  });

  it('usa la moneda de costo del comercio (BOB): las ventas en USD necesitan su cotización USD/BOB', async () => {
    const docs = [venta(1000, { moneda: 'BOB' })];
    const c = contextoReportes({ rol: 'adm', monedaCosto: 'BOB', colecciones: { ventas: docs }, puerto: { costoDeOperaciones: (_t, ids) => Promise.resolve(Object.fromEntries(ids.map((id) => [id, { monedaCosto: 'BOB', costo: 400, sinCosto: 0 }]))) } });
    expect(await llamar('reporteMargen', c, PERIODO)).toMatchObject({ monedaCosto: 'BOB', totales: { netoConvertido: 1000, costo: 400, margen: 600 } });
  });

  it('un supervisor o vendedor que llegara a la acción recibe permiso denegado y no se lee nada', async () => {
    for (const rol of ['sup', 'caj'] as const) {
      const costoDeOperaciones = vi.fn(() => Promise.resolve({}));
      const c = contextoReportes({ rol, colecciones: { ventas: ventas() }, puerto: { costoDeOperaciones } });
      await expect(llamar('reporteMargen', c, PERIODO)).rejects.toMatchObject({ code: 'permission-denied' });
      expect(costoDeOperaciones).not.toHaveBeenCalled();
    }
  });

  it('valida el período como el resto de reportes', async () => {
    const c = contextoReportes({ rol: 'adm' });
    await expect(llamar('reporteMargen', c, { ...PERIODO, hasta: PERIODO.desde })).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(llamar('reporteMargen', c, { ...PERIODO, extra: 1 })).rejects.toBeDefined();
  });

  it('parte los pedidos de costo en tandas de MAX_IDS_REPORTE ventas', async () => {
    const docs = Array.from({ length: 1900 }, () => venta(100));
    const anuladasDeAyer = Array.from({ length: 300 }, () => venta(100, { creadoEnMs: MS - 86_400_000, estado: 'anulada', anuladaEnMs: MS }));
    const costoDeOperaciones = vi.fn((_t: string, ids: readonly string[]) => Promise.resolve(Object.fromEntries(ids.map((id) => [id, costoDe(10)]))));
    const c = contextoReportes({ rol: 'adm', colecciones: { ventas: [...docs, ...anuladasDeAyer] }, puerto: { costoDeOperaciones } });
    const r = await llamar('reporteMargen', c, PERIODO);
    expect(costoDeOperaciones.mock.calls.map((x) => x[1].length)).toEqual([MAX_IDS_REPORTE, 200]);
    // 1900 vendidas y 300 anuladas de ayer: neto = 1600 × 100; costo neto = 1600 × 10.
    expect(r['totales']).toMatchObject({ netoConvertido: 160000, costo: 16000, margen: 144000 });
  });

  it('avisa si el período quedó truncado', async () => {
    const docs = Array.from({ length: 2001 }, () => venta(100));
    const c = contextoReportes({ rol: 'adm', colecciones: { ventas: docs }, puerto: { costoDeOperaciones: () => Promise.resolve({}) } });
    expect((await llamar('reporteMargen', c, PERIODO))['truncado']).toBe(true);
  });
});

describe('pos.exportarReporteCsv margen', () => {
  it('solo el administrador: el supervisor recibe permiso denegado antes de leer nada', async () => {
    const costoDeOperaciones = vi.fn(() => Promise.resolve({}));
    const sup = contextoReportes({ rol: 'sup', colecciones: { ventas: [venta(100)] }, puerto: { costoDeOperaciones } });
    await expect(llamar('exportarReporteCsv', sup, { reporte: 'margen', ...PERIODO })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(costoDeOperaciones).not.toHaveBeenCalled();
    // Los otros reportes siguen abiertos al supervisor.
    expect((await llamar('exportarReporteCsv', sup, { reporte: 'cierres', ...PERIODO }))['csv']).toContain('Turno');
  });

  it('el administrador recibe el CSV con las mismas filas que el reporte', async () => {
    const docs = [venta(10000), venta(5000, { moneda: 'ARS' })];
    const puerto = { costoDeOperaciones: (_t: string, ids: readonly string[]) => Promise.resolve(Object.fromEntries(ids.map((id) => [id, costoDe(4000)]))) };
    const c = contextoReportes({ rol: 'adm', colecciones: { ventas: docs }, puerto });
    const r = await llamar('reporteMargen', c, PERIODO);
    const csv = String((await llamar('exportarReporteCsv', c, { reporte: 'margen', ...PERIODO }))['csv']).split('\r\n');
    expect(csv[0]).toBe('Moneda de venta,Ventas,Neto en la moneda de venta,Neto en USD,Costo en USD,Margen en USD,% de margen');
    expect(csv[1]).toBe('USD,1,100.00,100.00,40.00,60.00,60');
    expect(csv).toContain('Total,1,,100.00,40.00,60.00,60');
    expect(csv).toContain((r['avisos'] as string[])[0]);
  });
});
