// PR-9: kardex por producto. Saldo final = existencia actual − deltas posteriores a `hasta`; saldo inicial = final − deltas del período (I3).
import { describe, expect, it } from 'vitest';
import { kardexProducto, type EntradaKardex, type MovimientoReporte } from './api.js';

const D = 86_400_000;
const mov = (m: Partial<MovimientoReporte> & Pick<MovimientoReporte, 'delta' | 'fechaMs'>): MovimientoReporte => ({ operacionId: `op-${String(m.fechaMs)}`, tipo: 'ingreso', productoId: 'p1', ubicacionId: 'tienda', ...m });
const base: EntradaKardex = { productoId: 'p1', movimientos: [], existencias: [], desdeMs: 10 * D, hastaMs: 20 * D, conCostos: false, ubicacionesOcultas: [] };

describe('kardexProducto', () => {
  // Existencia actual 14; tras `hasta` salieron 2 (venta) → saldo final 16. En el período: +10 (ingreso), −3 (venta), +5 (ajuste) → inicial 4.
  const movimientos = [
    mov({ delta: 10, fechaMs: 11 * D, tipo: 'ingreso', saldoUbicacion: 14, costoUSDUnit: 500 }),
    mov({ delta: -3, fechaMs: 12 * D, tipo: 'venta', referencia: { tipo: 'venta', id: 'v1' }, saldoUbicacion: 11 }),
    mov({ delta: 5, fechaMs: 15 * D, tipo: 'ajuste', saldoUbicacion: 16 }),
    mov({ delta: -2, fechaMs: 21 * D, tipo: 'venta', saldoUbicacion: 14 }),
  ];
  const entrada: EntradaKardex = { ...base, movimientos, existencias: [{ ubicacionId: 'tienda', cantidad: 14 }] };

  it('calcula saldo inicial, entradas, salidas, saldo final y el saldo corrido', () => {
    const [u] = kardexProducto(entrada).ubicaciones;
    expect(u).toMatchObject({ ubicacionId: 'tienda', saldoInicial: 4, entradas: 15, salidas: 3, saldoFinal: 16 });
    expect(u?.lineas.map((l) => [l.delta, l.saldo])).toEqual([[10, 14], [-3, 11], [5, 16]]);
    expect(u?.lineas[1]?.referencia).toBe('venta:v1');
  });

  it('I3: coincide cuando el saldo guardado del último movimiento es el saldo corrido, y avisa (sin corregir) cuando no', () => {
    expect(kardexProducto(entrada).ubicaciones[0]?.coincide).toBe(true);
    const roto = [...movimientos.slice(0, 2), mov({ delta: 5, fechaMs: 15 * D, tipo: 'ajuste', saldoUbicacion: 99 }), movimientos[3] as MovimientoReporte];
    const u = kardexProducto({ ...entrada, movimientos: roto }).ubicaciones[0];
    expect(u?.coincide).toBe(false);
    expect(u?.saldoFinal).toBe(16);
  });

  it('el costo unitario solo llega con costos (adm)', () => {
    expect(kardexProducto(entrada).ubicaciones[0]?.lineas[0]).not.toHaveProperty('costoUnitCentavos');
    expect(kardexProducto({ ...entrada, conCostos: true }).ubicaciones[0]?.lineas[0]?.costoUnitCentavos).toBe(500);
  });

  it('con ubicacionId solo entrega esa ubicación', () => {
    const e: EntradaKardex = { ...entrada, movimientos: [...movimientos, mov({ delta: 4, fechaMs: 13 * D, ubicacionId: 'deposito-1', saldoUbicacion: 4 })], existencias: [{ ubicacionId: 'tienda', cantidad: 14 }, { ubicacionId: 'deposito-1', cantidad: 4 }] };
    expect(kardexProducto(e).ubicaciones.map((u) => u.ubicacionId)).toEqual(['deposito-1', 'tienda']);
    expect(kardexProducto({ ...e, ubicacionId: 'deposito-1' }).ubicaciones.map((u) => u.ubicacionId)).toEqual(['deposito-1']);
  });

  it('una ubicación en conteo entrega sus saldos como null (no los omite) y conserva los movimientos', () => {
    const u = kardexProducto({ ...entrada, ubicacionesOcultas: ['tienda'] }).ubicaciones[0];
    expect(u).toMatchObject({ saldoInicial: null, saldoFinal: null, coincide: null, entradas: 15, salidas: 3 });
    expect(u?.lineas.map((l) => [l.delta, l.saldo])).toEqual([[10, null], [-3, null], [5, null]]);
  });

  it('un almacén en conteo sin documento de existencia igual aparece, con saldos null', () => {
    const r = kardexProducto({ ...entrada, ubicacionesOcultas: ['deposito-2'] });
    const u = r.ubicaciones.find((x) => x.ubicacionId === 'deposito-2');
    expect(u).toMatchObject({ saldoInicial: null, saldoFinal: null, coincide: null, lineas: [] });
  });

  it('un producto sin movimientos en el período: saldo inicial = final = existencia, sin líneas', () => {
    const u = kardexProducto({ ...base, existencias: [{ ubicacionId: 'tienda', cantidad: 7 }] }).ubicaciones[0];
    expect(u).toMatchObject({ saldoInicial: 7, saldoFinal: 7, entradas: 0, salidas: 0, coincide: null, lineas: [] });
  });
});
