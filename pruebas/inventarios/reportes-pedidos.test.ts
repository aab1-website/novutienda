// PR-9: pedidos de WhatsApp por estado. I6: los totales son los mismos que da `resumirPeriodoInventario`.
import { describe, expect, it } from 'vitest';
import { pedidosPorEstado, resumirPeriodoInventario, type MovimientoReporte, type OperacionPedidoDetalle } from './api.js';

const valor = (moneda: string, totalCentavos: number, estado: 'completo' | 'parcial' = 'completo') => ({ version: 1, estado, moneda, totalCentavos });
const operaciones: OperacionPedidoDetalle[] = [
  { id: 'nc-a', fechaMs: 1, unidades: 3, valorLista: valor('BOB', 14000) },
  { id: 'nc-b', fechaMs: 2, unidades: 1, valorLista: valor('BOB', 7000, 'parcial') },
  { id: 'nc-c', fechaMs: 3, unidades: 2 }, // anterior a D1: sin valor
  { id: 'nc-anula-viejo', fechaMs: 4, unidades: 2, valorLista: valor('BOB', 21000) },
  { id: 'nc-d', fechaMs: 5, unidades: 5, valorLista: valor('ARS', 500000) },
  { id: 'ingreso-x', fechaMs: 6, unidades: 99 }, // no es un pedido
];
const rechazos = [
  { pedidoId: 'r1', fechaMs: 7, unidades: 4 },
  { pedidoId: 'r1', fechaMs: 8, unidades: 4 }, // el mismo pedido reintentado: cuenta una vez
  { pedidoId: 'r2', fechaMs: 9, unidades: 1 },
];
const pedido = (id: string, delta: number, tipo: 'pedido' | 'anulacion'): MovimientoReporte => ({ operacionId: id, tipo, productoId: 'p1', ubicacionId: 'tienda', delta, fechaMs: 0, referencia: { tipo: 'pedido', id } });

describe('pedidosPorEstado', () => {
  const r = pedidosPorEstado({ operaciones, rechazos });

  it('una fila por pedido con su estado, unidades y monto a precio de lista; sin notas ni datos del cliente', () => {
    expect(r.filas.map((f) => [f.pedidoId, f.estado, f.unidades, f.montoCentavos, f.moneda])).toEqual([
      ['a', 'confirmado', 3, 14000, 'BOB'], ['b', 'confirmado', 1, 7000, 'BOB'], ['c', 'confirmado', 2, null, null],
      ['viejo', 'anulado', 2, 21000, 'BOB'], ['d', 'confirmado', 5, 500000, 'ARS'], ['r1', 'rechazado', 4, null, null], ['r2', 'rechazado', 1, null, null],
    ]);
    expect(r.filas.find((f) => f.pedidoId === 'b')?.parcial).toBe(true);
    for (const f of r.filas) expect(Object.keys(f).sort()).toEqual(['estado', 'fechaMs', 'moneda', 'montoCentavos', 'parcial', 'pedidoId', 'unidades']);
  });

  it('totales por estado', () => {
    expect(r.porEstado).toEqual([{ estado: 'confirmado', pedidos: 4, unidades: 11 }, { estado: 'anulado', pedidos: 1, unidades: 2 }, { estado: 'rechazado', pedidos: 2, unidades: 5 }]);
  });

  it('I6: coincide con el resumen del período (pedidos, unidades, montos por moneda, sin valor y parciales)', () => {
    const resumen = resumirPeriodoInventario({
      movimientos: [pedido('a', -3, 'pedido'), pedido('b', -1, 'pedido'), pedido('c', -2, 'pedido'), pedido('d', -5, 'pedido'), pedido('viejo', 2, 'anulacion')],
      operacionesPedido: operaciones, rechazados: new Set(rechazos.map((x) => x.pedidoId)).size, alertas: null, conCostos: false, monedaCosto: 'USD', truncado: false,
    }).pedidosWhatsapp;
    expect(r.aPrecioLista).toEqual(resumen.aPrecioLista);
    expect([r.sinValor, r.parciales]).toEqual([resumen.sinValor, resumen.parciales]);
    expect(r.porEstado.map((x) => x.pedidos)).toEqual([resumen.confirmados, resumen.anulados, resumen.rechazados]);
    expect(r.porEstado[0]?.unidades).toBe(resumen.unidadesConfirmadas);
    expect(r.porEstado[1]?.unidades).toBe(resumen.unidadesAnuladas);
  });
});

describe('pedidos con recibo (`conVenta`)', () => {
  const valorLista = { estado: 'completo', moneda: 'BOB', totalCentavos: 7000 };
  const operaciones = [
    { id: 'nc-recibo', fechaMs: 1, unidades: 2, conVenta: true, valorLista },
    { id: 'nc-lista', fechaMs: 2, unidades: 1, valorLista },
    { id: 'nc-sin', fechaMs: 3, unidades: 1 },
  ];

  it('cada grupo y cada pedido dicen cuántos tienen recibo, aparte de los que no tienen monto', () => {
    const r = pedidosPorEstado({ operaciones, rechazos: [] });
    expect(r.porEstado).toEqual([
      { estado: 'confirmado', pedidos: 3, unidades: 4, conVenta: 1 },
      { estado: 'anulado', pedidos: 0, unidades: 0 },
      { estado: 'rechazado', pedidos: 0, unidades: 0 },
    ]);
    expect(r.filas.map((f) => [f.pedidoId, f.conVenta, f.montoCentavos])).toEqual([['recibo', 1, null], ['lista', undefined, 7000], ['sin', undefined, null]]);
    expect(r.sinValor).toBe(1);
  });
  it('el resumen cuenta los que quedaron fuera de «A precio de lista»; sin ninguno, el campo no viaja', () => {
    const de = (ops: typeof operaciones) => resumirPeriodoInventario({ movimientos: [], operacionesPedido: ops, rechazados: 0, alertas: null, conCostos: false, monedaCosto: '', truncado: false }).pedidosWhatsapp;
    expect(de(operaciones).conVenta).toBe(1);
    expect(de(operaciones.slice(1))).not.toHaveProperty('conVenta');
    for (const x of pedidosPorEstado({ operaciones: operaciones.slice(1), rechazos: [] }).filas) expect(x).not.toHaveProperty('conVenta');
    for (const x of pedidosPorEstado({ operaciones: operaciones.slice(1), rechazos: [] }).porEstado) expect(x).not.toHaveProperty('conVenta');
  });
});
