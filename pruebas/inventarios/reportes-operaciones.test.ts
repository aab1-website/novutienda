// PR-9: reporte de operaciones por tipo. I6: las unidades coinciden con `movimientosPorTipo[subtipo].unidades` del resumen.
import { describe, expect, it } from 'vitest';
import { operacionesDeInventario, resumirPeriodoInventario, type MovimientoReporte } from './api.js';

const mov = (m: Partial<MovimientoReporte> & Pick<MovimientoReporte, 'tipo' | 'delta'>): MovimientoReporte => ({ operacionId: 'op', productoId: 'p1', ubicacionId: 'tienda', fechaMs: 0, ...m });
const nombres = new Map([['p1', 'Cable'], ['p2', 'Mouse']]);
const movimientos = [
  mov({ tipo: 'ingreso', delta: 10, operacionId: 'i1', fechaMs: 1, costoUSDUnit: 300 }),
  mov({ tipo: 'ingreso', delta: 4, operacionId: 'i2', fechaMs: 2, productoId: 'p2' }), // sin costo
  mov({ tipo: 'ajuste', delta: -2, operacionId: 'a1', fechaMs: 3, costoUSDUnit: 300 }),
  mov({ tipo: 'conteo', delta: -1, operacionId: 'c1', fechaMs: 4, costoUSDUnit: 300 }),
  mov({ tipo: 'conteo', delta: 3, operacionId: 'c1', fechaMs: 4, productoId: 'p2', costoUSDUnit: 100 }),
  mov({ tipo: 'conteo', delta: 5, operacionId: 'c2', fechaMs: 9, ubicacionId: 'deposito-1', costoUSDUnit: 300 }),
  mov({ tipo: 'venta', delta: -7 }),
  // Un traspaso de 2 deja dos movimientos (sale de la tienda y entra al depósito): cuenta 2 unidades, no 4.
  mov({ tipo: 'traspaso', delta: -2, operacionId: 't1', fechaMs: 5 }),
  mov({ tipo: 'traspaso', delta: 2, operacionId: 't1', fechaMs: 5, ubicacionId: 'deposito-1' }),
];
const base = { movimientos, nombres, conCostos: false, monedaCosto: 'USD' } as const;
const resumen = resumirPeriodoInventario({ movimientos, operacionesPedido: [], rechazados: 0, alertas: null, conCostos: false, monedaCosto: 'USD', truncado: false });

describe('operacionesDeInventario', () => {
  it('lista solo el subtipo pedido, con cantidad con signo y totales', () => {
    const r = operacionesDeInventario({ ...base, subtipo: 'ingreso' });
    expect(r.filas.map((f) => [f.operacionId, f.nombre, f.delta])).toEqual([['i1', 'Cable', 10], ['i2', 'Mouse', 4]]);
    expect(r.totales).toEqual({ entraron: 14, salieron: 0, unidades: 14 });
    expect(r.filas[0]).not.toHaveProperty('valorCostoCentavos');
  });

  it('con costos (adm): valor por fila, neto y movimientos sin costo', () => {
    const r = operacionesDeInventario({ ...base, subtipo: 'ingreso', conCostos: true });
    expect(r.filas.map((f) => f.valorCostoCentavos)).toEqual([3000, null]);
    expect(r.totales.valorNeto).toEqual({ moneda: 'USD', centavos: 3000, movimientosSinCosto: 1 });
  });

  it('por almacén', () => {
    const r = operacionesDeInventario({ ...base, subtipo: 'conteo', ubicacionId: 'deposito-1' });
    expect(r.filas).toHaveLength(1);
    expect(r.totales).toMatchObject({ entraron: 5, salieron: 0 });
  });

  it('conteo: agrupa por operación con sus diferencias y valor (solo adm)', () => {
    const r = operacionesDeInventario({ ...base, subtipo: 'conteo', conCostos: true });
    expect(r.porOperacion).toEqual([
      { operacionId: 'c1', fechaMs: 4, diferencias: 2, entraron: 3, salieron: 1, valorNetoCentavos: 0 },
      { operacionId: 'c2', fechaMs: 9, diferencias: 1, entraron: 5, salieron: 0, valorNetoCentavos: 1500 },
    ]);
    expect(operacionesDeInventario({ ...base, subtipo: 'conteo' }).porOperacion?.[0]).not.toHaveProperty('valorNetoCentavos');
    expect(operacionesDeInventario({ ...base, subtipo: 'ingreso' })).not.toHaveProperty('porOperacion');
  });

  it('traspaso: sus dos movimientos suman 2 unidades, como en el resumen', () => {
    const r = operacionesDeInventario({ ...base, subtipo: 'traspaso' });
    expect(r.filas).toHaveLength(2);
    expect(r.totales).toMatchObject({ entraron: 2, salieron: 2, unidades: 2 });
    expect(resumen.movimientosPorTipo['traspaso']).toEqual({ movimientos: 1, unidades: 2 });
  });

  it('I6: Σ unidades de cada subtipo = movimientosPorTipo[subtipo].unidades del resumen', () => {
    for (const subtipo of ['ingreso', 'traspaso', 'ajuste', 'merma', 'conteo'] as const) {
      expect(operacionesDeInventario({ ...base, subtipo }).totales.unidades).toBe(resumen.movimientosPorTipo[subtipo]?.unidades ?? 0);
    }
  });
});
