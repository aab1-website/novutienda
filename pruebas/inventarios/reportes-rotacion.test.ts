// PR-9: rotación (D11) por UNIDADES, con monto «a precio de lista de hoy» como criterio alterno, y cobertura en días.
import { describe, expect, it } from 'vitest';
import { rotacionProductos, type EntradaRotacion, type MovimientoReporte, type ProductoRotable } from './api.js';

const mov = (m: Partial<MovimientoReporte> & Pick<MovimientoReporte, 'tipo' | 'delta' | 'productoId'>): MovimientoReporte => ({ operacionId: 'op', ubicacionId: 'tienda', fechaMs: 0, ...m });
const prod = (productoId: string, stock: number | null, precio: number | null): ProductoRotable => ({ productoId, nombre: productoId, stock, precioListaCentavos: precio });
const base: EntradaRotacion = { movimientos: [], productos: [], dias: 30, criterio: 'unidades', monedaLista: 'BOB' };

describe('rotacionProductos', () => {
  const movimientos = [
    mov({ tipo: 'venta', delta: -6, productoId: 'a' }), mov({ tipo: 'pedido', delta: -4, productoId: 'a' }),
    mov({ tipo: 'anulacion', delta: 2, productoId: 'a', referencia: { tipo: 'venta', id: 'v' } }),
    mov({ tipo: 'venta', delta: -3, productoId: 'b' }),
    mov({ tipo: 'anulacion', delta: 9, productoId: 'c', referencia: { tipo: 'otra', id: 'x' } }), // no es devolución de venta ni pedido
  ];
  const productos = [prod('a', 16, 1000), prod('b', 30, 5000), prod('c', 5, 100), prod('d', 7, null)];

  it('unidades netas = salidas de venta y pedido − devoluciones por anulación; incluye los de 0 unidades', () => {
    const r = rotacionProductos({ ...base, movimientos, productos });
    expect(r.filas.map((f) => [f.productoId, f.unidades])).toEqual([['a', 8], ['b', 3], ['c', 0], ['d', 0]]);
  });

  it('venta diaria y cobertura en días; null si no vendió', () => {
    const r = rotacionProductos({ ...base, movimientos, productos });
    const a = r.filas[0];
    expect(a?.ventaDiaria).toBeCloseTo(8 / 30);
    expect(a?.coberturaDias).toBeCloseTo(16 / (8 / 30)); // 60 días
    expect(r.filas.find((f) => f.productoId === 'c')?.coberturaDias).toBeNull();
  });

  it('monto = unidades × precio de lista de hoy; sin precio queda null; el criterio monto reordena', () => {
    const r = rotacionProductos({ ...base, movimientos, productos, criterio: 'monto' });
    expect(r.filas.map((f) => [f.productoId, f.montoCentavos])).toEqual([['b', 15000], ['a', 8000], ['c', 0], ['d', null]]);
    expect(r.monedaLista).toBe('BOB');
  });

  it('con el stock oculto no hay cobertura ni existencia', () => {
    const r = rotacionProductos({ ...base, movimientos, productos: productos.map((p) => ({ ...p, stock: null })) });
    expect(r.filas.every((f) => f.stock === null && f.coberturaDias === null)).toBe(true);
  });
});
