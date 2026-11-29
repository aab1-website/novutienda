// PR-9: productos con stock y sin ningún movimiento en la ventana.
import { candidatosSinMovimiento, sinMovimiento, type ProductoConStock } from './api.js';
import { describe, expect, it } from 'vitest';

const D = 86_400_000;
const p = (productoId: string, stock: number): ProductoConStock => ({ productoId, nombre: productoId, stock });

describe('sin movimiento', () => {
  it('solo cuenta los que tienen stock y ningún movimiento en la ventana; el mayor stock parado primero', () => {
    const r = candidatosSinMovimiento([p('a', 3), p('b', 0), p('c', 9), p('d', 1)], new Set(['d']));
    expect(r.total).toBe(2);
    expect(r.candidatos.map((x) => x.productoId)).toEqual(['c', 'a']);
  });

  it('lista hasta 200 y el total cuenta todos', () => {
    const muchos = Array.from({ length: 250 }, (_, i) => p(`p${String(i)}`, 1 + i));
    const r = candidatosSinMovimiento(muchos, new Set());
    expect(r.total).toBe(250);
    expect(r.candidatos).toHaveLength(200);
  });

  it('días sin movimiento desde el último movimiento conocido; null si nunca tuvo', () => {
    const r = sinMovimiento({ dias: 30, hastaMs: 100 * D, total: 2, candidatos: [p('a', 3), p('b', 2)], ultimo: new Map([['a', 60 * D + 5]]) });
    expect(r.filas.map((f) => [f.productoId, f.ultimoMovimientoMs, f.diasSinMovimiento])).toEqual([['a', 60 * D + 5, 39], ['b', null, null]]);
  });
});
