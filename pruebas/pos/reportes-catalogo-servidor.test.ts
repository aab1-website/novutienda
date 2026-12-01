import { describe, expect, it, vi } from 'vitest';
import { MAX_IDS_REPORTE } from '../../plataforma/coordinador/reportes-pos.js';
import { accionesPos } from '../../plataforma/funciones/servidor/llamadas/pos.js';
import { contextoReportes } from './contexto-reportes.js';

// Ventas por categoría y marca: el borde pide el catálogo vigente al puerto del coordinador y lo pasa al reporte.
const PERIODO = { desde: '2026-11-04T04:00:00.000Z', hasta: '2026-11-05T04:00:00.000Z', zona: 'America/La_Paz' };
const MS = Date.parse('2026-11-04T15:00:00.000Z');
const llamar = (n: string, c: never, d: unknown): Promise<Record<string, unknown>> => (accionesPos[n] as unknown as { ejecutar(c: never, d: unknown): Promise<Record<string, unknown>> }).ejecutar(c, d);

let n = 0;
const venta = (lineas: [string, number, number][], extra: Record<string, unknown> = {}): Record<string, unknown> => {
  n += 1;
  const total = lineas.reduce((s, [, c, p]) => s + c * p, 0);
  return {
    ventaId: `v${n}`, turnoId: 't1', cajaId: 'c1', cajeroUid: 'u1', estado: 'confirmada', moneda: 'BOB', mercado: 'BO', cotizacion: null,
    lineas: lineas.map(([productoId, cantidad, precioUnitario]) => ({ productoId, nombre: productoId, cantidad, precioUnitario, almacenId: 'tienda', series: [] })),
    subtotal: total, total, pagos: [], serie: 'A', receiptNo: n, creadoEnMs: MS, ...extra,
  };
};

describe('reporteVentas por categoría y marca con el catálogo vigente', () => {
  it('agrupa con la categoría y la marca de hoy, une ventas y anuladas y pide cada producto una sola vez', async () => {
    const datos = vi.fn(() => Promise.resolve({ a: { categoria: 'Audio', marca: 'Sonar' }, b: { categoria: 'Audio', marca: null } }));
    const vendida = venta([['a', 2, 1000], ['b', 1, 500]]);
    const anuladaAyer = venta([['a', 1, 1000]], { creadoEnMs: MS - 86_400_000, estado: 'anulada', anuladaEnMs: MS });
    const c = contextoReportes({ rol: 'sup', colecciones: { ventas: [vendida, anuladaAyer] }, puerto: { datosReporteProductos: datos } });
    const r = await llamar('reporteVentas', c, { ...PERIODO, agrupacion: 'categoria' });
    expect(datos).toHaveBeenCalledTimes(1);
    expect(datos).toHaveBeenCalledWith('t1', expect.arrayContaining(['a', 'b']));
    expect((datos.mock.calls[0] as unknown as [string, string[]])[1]).toHaveLength(2);
    expect(r['filas']).toEqual([{ clave: 'Audio', productoId: null, nombre: 'Audio', moneda: 'BOB', unidades: 2, importe: 1500 }]);
    expect(r['nota']).toBe('según la categoría y marca vigentes');
    const porMarca = await llamar('reporteVentas', c, { ...PERIODO, agrupacion: 'marca' });
    expect((porMarca['filas'] as { clave: string; importe: number }[]).map((f) => [f.clave, f.importe])).toEqual([['Sonar', 1000], ['Sin marca', 500]]);
    // El neto del reporte es el del resumen.
    expect((r['totales'] as Record<string, { importe: number }>)['BOB']?.importe).toBe((r['resumen'] as { porMoneda: Record<string, { neto: number }> }).porMoneda['BOB']?.neto);
  });

  it('con el producto fuera del catálogo cae en «Sin categoría»; por producto o vendedor no pide catálogo', async () => {
    const datos = vi.fn(() => Promise.resolve({}));
    const c = contextoReportes({ rol: 'sup', colecciones: { ventas: [venta([['x', 1, 100]])] }, puerto: { datosReporteProductos: datos } });
    const r = await llamar('reporteVentas', c, { ...PERIODO, agrupacion: 'categoria' });
    expect((r['filas'] as { clave: string }[])[0]?.clave).toBe('Sin categoría');
    datos.mockClear();
    await llamar('reporteVentas', c, { ...PERIODO, agrupacion: 'producto' });
    await llamar('reporteVentas', c, { ...PERIODO, agrupacion: 'vendedor' });
    expect(datos).not.toHaveBeenCalled();
  });

  it('parte el pedido en tandas de MAX_IDS_REPORTE ids', async () => {
    const datos = vi.fn((_t: string, ids: readonly string[]) => Promise.resolve(Object.fromEntries(ids.map((i) => [i, { categoria: 'C', marca: 'M' }]))));
    const ventas = Array.from({ length: 1500 }, (_, i) => venta([[`p${2 * i}`, 1, 10], [`p${2 * i + 1}`, 1, 10]]));
    const c = contextoReportes({ rol: 'sup', colecciones: { ventas }, puerto: { datosReporteProductos: datos } });
    const r = await llamar('reporteVentas', c, { ...PERIODO, agrupacion: 'categoria' });
    expect(datos.mock.calls.map((x) => x[1].length)).toEqual([MAX_IDS_REPORTE, 1000]);
    expect((r['totales'] as Record<string, { unidades: number }>)['BOB']?.unidades).toBe(3000);
  });

  it('el CSV por marca lleva el catálogo', async () => {
    const c = contextoReportes({ rol: 'sup', colecciones: { ventas: [venta([['a', 1, 100]])] }, puerto: { datosReporteProductos: () => Promise.resolve({ a: { categoria: 'Audio', marca: 'Sonar' } }) } });
    const r = await llamar('exportarReporteCsv', c, { reporte: 'ventas', agrupacion: 'marca', ...PERIODO });
    expect(r['csv']).toContain('Sonar');
  });
});
