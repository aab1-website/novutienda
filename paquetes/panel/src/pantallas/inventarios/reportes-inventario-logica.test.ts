import { describe, expect, it } from 'vitest';
import type { ReporteInventarioVista } from '../../api/tipos.js';
import { periodoDeFechas } from '@novutienda/nucleo';
import { crearEntorno } from '../../ayuda-pruebas.js';
import { referenciaLegible, tablaReporteInventario, TEXTO_OCULTO } from './reportes-inventario-logica.js';

const B = { truncado: false } as const;

describe('tablas de los reportes de Inventarios', () => {
  it('kardex: una fila por movimiento con el almacén en palabras, el saldo oculto como «Oculto» y el costo solo si llegó', () => {
    const t = tablaReporteInventario({
      tipo: 'kardex', productoId: 'cable', monedaCosto: 'USD', ...B,
      ubicaciones: [{ ubicacionId: 'tienda', saldoInicial: 5, entradas: 10, salidas: 3, saldoFinal: 12, coincide: true, lineas: [
        { fechaMs: Date.UTC(2026, 10, 20, 16, 30), tipo: 'venta', operacionId: 'o1', referencia: 'venta:v1', delta: -3, saldo: null, costoUnitCentavos: 1250 },
      ] }],
    });
    expect(t.encabezados).toEqual(['Almacén', 'Fecha', 'Operación', 'Referencia', 'Movimiento', 'Saldo del almacén', 'Costo unitario (USD)', 'Saldo inicial del almacén', 'Saldo final del almacén', 'Aviso']);
    expect(t.filas[0]).toEqual(['Tienda', expect.stringMatching(/^20\/11\/2026 /), 'Venta', 'Venta v1', -3, TEXTO_OCULTO, 'USD 12,50', 5, 12, '']);
    expect(t.filas.every((f) => f.length === t.encabezados.length)).toBe(true);
  });

  it('valorización con costos: sin costo dice «Sin costo» en el valor; «Oculto» queda solo para la existencia en conteo', () => {
    const t = tablaReporteInventario({
      tipo: 'valorizacion', ...B, sinPrecio: {}, sinCotizacion: [], totalesPorMercado: [],
      totalCosto: { moneda: 'USD', centavos: 0 },
      filas: [
        { productoId: 'a', nombre: 'Cable', sku: 'C1', stockTotal: 3, porAlmacen: { tienda: 3 }, precios: {}, costoUnitCentavos: null, valorCostoCentavos: null },
        { productoId: 'b', nombre: 'Foco', sku: 'F1', stockTotal: null, porAlmacen: { tienda: null }, precios: {}, costoUnitCentavos: 150, valorCostoCentavos: null },
      ],
    });
    const i = t.encabezados.indexOf('Costo unitario');
    expect(t.filas[0]?.slice(i, i + 2)).toEqual(['Sin costo', 'Sin costo']);
    expect(t.filas[1]?.slice(i, i + 2)).toEqual(['USD 1,50', TEXTO_OCULTO]);
  });

  it('valorización: columnas por almacén y por mercado, cada monto en su moneda', () => {
    const t = tablaReporteInventario({
      tipo: 'valorizacion', ...B, sinPrecio: {}, sinCotizacion: [],
      totalesPorMercado: [{ mercadoId: 'bo', nombre: 'Bolivia', moneda: 'BOB', centavos: 21000 }],
      filas: [{ productoId: 'a', nombre: 'Cable', sku: 'C1', stockTotal: 3, porAlmacen: { tienda: 2, 'deposito-1': null }, precios: { bo: { precioCentavos: 7000, valorCentavos: 21000 } } }],
    });
    expect(t.encabezados).toEqual(['Producto', 'Código', 'Existencia total', 'Depósito 1', 'Tienda', 'Precio de lista (Bolivia, BOB)', 'Valor a precio de lista (Bolivia, BOB)']);
    expect(t.filas[0]).toEqual(['Cable', 'C1', 3, TEXTO_OCULTO, 2, 'Bs 70,00', 'Bs 210,00']);
  });

  it('valorización: un almacén ausente en una fila queda vacío, nunca 0', () => {
    const t = tablaReporteInventario({
      tipo: 'valorizacion', ...B, sinPrecio: {}, sinCotizacion: [], totalesPorMercado: [],
      filas: [
        { productoId: 'a', nombre: 'A', stockTotal: 3, porAlmacen: { tienda: 3, 'deposito-1': null }, precios: {} },
        { productoId: 'b', nombre: 'B', stockTotal: 1, porAlmacen: { tienda: 1 }, precios: {} },
      ],
    });
    expect(t.filas.map((f) => f.slice(3))).toEqual([[TEXTO_OCULTO, 3], ['', 1]]);
  });

  it('kardex: un almacén sin movimientos sale con sus saldos y el aviso si lo guardado no coincide', () => {
    const t = tablaReporteInventario({
      tipo: 'kardex', productoId: 'a', monedaCosto: 'USD', ...B,
      ubicaciones: [
        { ubicacionId: 'deposito-1', saldoInicial: null, entradas: 0, salidas: 0, saldoFinal: null, coincide: null, lineas: [] },
        { ubicacionId: 'tienda', saldoInicial: 1, entradas: 1, salidas: 0, saldoFinal: 2, coincide: false, lineas: [{ fechaMs: 1, tipo: 'ingreso', operacionId: 'o', delta: 1, saldo: 2 }] },
      ],
    });
    expect(t.filas[0]).toEqual(['Depósito 1', '', 'Sin movimientos en el período', '', '', '', TEXTO_OCULTO, TEXTO_OCULTO, '']);
    expect(t.filas[1]?.slice(-3)).toEqual([1, 2, 'El saldo guardado no coincide con el calculado']);
  });

  it('rotación, sin movimiento, quiebres, operaciones, pedidos y garantías: encabezados y filas de la misma longitud', () => {
    const vistas: ReporteInventarioVista[] = [
      { tipo: 'rotacion', dias: 30, criterio: 'unidades', monedaLista: 'BOB', ...B, filas: [{ productoId: 'a', nombre: 'Cable', unidades: 8, montoCentavos: 8000, stock: 16, ventaDiaria: 8 / 30, coberturaDias: 60 }] },
      { tipo: 'sin-movimiento', dias: 30, total: 1, ...B, filas: [{ productoId: 'a', nombre: 'Cable', stock: 4, ultimoMovimientoMs: null, diasSinMovimiento: null }] },
      { tipo: 'quiebres', ...B, quiebres: [{ productoId: 'a', nombre: 'Cable', agotadoEnMs: 1, causaTipo: 'venta', causaReferencia: 'venta:v1', repuestoEnMs: null, sigueAgotado: true }] },
      { tipo: 'operaciones', subtipo: 'ingreso', ...B, totales: { entraron: 1, salieron: 0, unidades: 1 }, filas: [{ fechaMs: 1, operacionId: 'o', productoId: 'a', nombre: 'Cable', ubicacionId: 'deposito-1', delta: 1 }] },
      { tipo: 'pedidos', ...B, aPrecioLista: [], sinValor: 0, parciales: 0, porEstado: [], filas: [{ pedidoId: 'a', fechaMs: 1, estado: 'rechazado', unidades: 2, montoCentavos: null, moneda: null, parcial: false }, { pedidoId: 'b', fechaMs: 2, estado: 'confirmado', unidades: 1, montoCentavos: 500, moneda: 'BOB', parcial: true }] },
      { tipo: 'garantias', ...B, conteo: { disponible: 1, vendida: 1, merma: 0 }, filas: [{ productoId: 'a', nombre: 'Cable', serie: 'S1', ventaRef: 'pedido:p1', garantiaHasta: '2026-12-31', estado: 'por vencer', diasRestantes: 12 }] },
    ];
    for (const v of vistas) {
      const t = tablaReporteInventario(v);
      expect(t.filas.length).toBeGreaterThan(0);
      for (const f of t.filas) expect(f).toHaveLength(t.encabezados.length);
    }
    expect(tablaReporteInventario(vistas[2] as ReporteInventarioVista).filas[0]).toContain('No se repuso en el período');
    expect(tablaReporteInventario(vistas[4] as ReporteInventarioVista).filas.map((f) => [f[2], f[4]])).toEqual([['Rechazado por falta de existencia', ''], ['Confirmado', 'Bs 5,00 (parcial)']]);
    expect(tablaReporteInventario(vistas[1] as ReporteInventarioVista).filas[0]).toContain('Nunca tuvo');
  });

  it('un reporte oculto por un conteo abierto sale sin filas', () => {
    expect(tablaReporteInventario({ tipo: 'quiebres', quiebres: null, existenciasOcultas: true, conteosAbiertos: [], ...B }).filas).toEqual([]);
    expect(tablaReporteInventario({ tipo: 'sin-movimiento', dias: 30, total: null, filas: null, ...B }).filas).toEqual([]);
  });

  it('referencia legible', () => {
    expect(referenciaLegible('pedido:nc-1')).toBe('Pedido nc-1');
    expect(referenciaLegible(undefined)).toBe('');
  });
});

describe('doble de inventarios.reporte', () => {
  const periodo = periodoDeFechas('entre', '2026-11-01', '2026-11-30', 'America/La_Paz');
  const tipos = ['kardex', 'valorizacion', 'rotacion', 'sin-movimiento', 'quiebres', 'operaciones', 'pedidos', 'garantias'] as const;
  const pedir = (e: ReturnType<typeof crearEntorno>, tipo: (typeof tipos)[number]) =>
    e.api.llamar('reporteInventario', { tipo, periodo, productoId: 'cable-hdmi', subtipo: 'ingreso' });

  it('cada tipo responde con su forma y se convierte en tabla', async () => {
    const e = crearEntorno('adm');
    for (const tipo of tipos) {
      const v = await pedir(e, tipo);
      expect(v.tipo).toBe(tipo);
      const t = tablaReporteInventario(v);
      for (const f of t.filas) expect(f).toHaveLength(t.encabezados.length);
    }
  });

  it('el supervisor no recibe costos; el cajero no puede pedir reportes', async () => {
    const sup = await crearEntorno('sup').api.llamar('reporteInventario', { tipo: 'valorizacion', periodo });
    expect(sup.tipo === 'valorizacion' && 'totalCosto' in sup).toBe(false);
    const adm = await crearEntorno('adm').api.llamar('reporteInventario', { tipo: 'valorizacion', periodo });
    expect(adm.tipo === 'valorizacion' && adm.totalCosto != null).toBe(true);
    await expect(crearEntorno('caj').api.llamar('reporteInventario', { tipo: 'rotacion', periodo })).rejects.toBeTruthy();
  });
});
