// PR-9: quiebres de stock: salidas que dejaron el saldo total en 0, con qué lo agotó y si se repuso.
import { describe, expect, it } from 'vitest';
import { quiebresDeStock, type MovimientoReporte } from './api.js';

const mov = (m: Partial<MovimientoReporte> & Pick<MovimientoReporte, 'delta' | 'fechaMs' | 'saldoTotal'>): MovimientoReporte => ({ operacionId: `op-${String(m.fechaMs)}`, tipo: 'venta', productoId: 'p1', ubicacionId: 'tienda', ...m });
const nombres = new Map([['p1', 'Cable'], ['p2', 'Mouse']]);

describe('quiebresDeStock', () => {
  it('detecta la salida que dejó el saldo en 0, su causa y el primer movimiento que lo repuso', () => {
    const r = quiebresDeStock({
      movimientos: [
        mov({ delta: -2, fechaMs: 1, saldoTotal: 0, referencia: { tipo: 'venta', id: 'v1' } }),
        mov({ delta: 10, fechaMs: 5, tipo: 'ingreso', saldoTotal: 10 }),
      ],
      nombres, stockActual: new Map([['p1', 10]]),
    });
    expect(r).toEqual([{ productoId: 'p1', nombre: 'Cable', agotadoEnMs: 1, causaTipo: 'venta', causaReferencia: 'venta:v1', repuestoEnMs: 5, sigueAgotado: false }]);
  });

  it('sin reposición en el período: sigue agotado si el stock actual es 0', () => {
    const movimientos = [mov({ delta: -1, fechaMs: 1, saldoTotal: 0, productoId: 'p2' })];
    expect(quiebresDeStock({ movimientos, nombres, stockActual: new Map([['p2', 0]]) })[0]).toMatchObject({ repuestoEnMs: null, sigueAgotado: true });
    expect(quiebresDeStock({ movimientos, nombres, stockActual: new Map([['p2', 4]]) })[0]).toMatchObject({ repuestoEnMs: null, sigueAgotado: false });
  });

  it('un movimiento que sube un saldo 0, o un saldo > 0, no es quiebre; una salida desde dos almacenes es UN quiebre', () => {
    const r = quiebresDeStock({
      movimientos: [
        mov({ delta: 3, fechaMs: 1, tipo: 'ingreso', saldoTotal: 0 }),
        mov({ delta: -1, fechaMs: 2, saldoTotal: 4 }),
        mov({ delta: -2, fechaMs: 3, operacionId: 'v9', saldoTotal: 0 }),
        mov({ delta: -2, fechaMs: 3, operacionId: 'v9', ubicacionId: 'deposito-1', saldoTotal: 0 }),
      ],
      nombres, stockActual: new Map(),
    });
    expect(r).toHaveLength(1);
  });

  it('un saldo 0 a mitad de una operación que termina con stock no es quiebre; se evalúa con el último movimiento de la operación', () => {
    const r = quiebresDeStock({
      movimientos: [
        mov({ delta: -3, fechaMs: 1, operacionId: 'o1', saldoTotal: 0 }), // intermedio
        mov({ delta: 5, fechaMs: 1, operacionId: 'o1', ubicacionId: 'deposito-1', tipo: 'traspaso', saldoTotal: 2 }), // termina con 2
      ],
      nombres, stockActual: new Map(),
    });
    expect(r).toEqual([]);
  });

  it('los movimientos sin saldo total (ocultos) no producen quiebres', () => {
    const { saldoTotal: _s, ...sin } = mov({ delta: -1, fechaMs: 1, saldoTotal: 0 });
    void _s;
    expect(quiebresDeStock({ movimientos: [sin], nombres, stockActual: new Map() })).toEqual([]);
  });
});
