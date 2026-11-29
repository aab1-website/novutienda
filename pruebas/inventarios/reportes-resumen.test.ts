// PR-3: resumen del período de Inventarios (T8 pedidos de WhatsApp, T9 movimientos, T10 alertas) e ingresos de mercadería a
// costo vigente (D3). Función pura: misma cifra en Tablero, Reportes y CSV.
import { describe, expect, it } from 'vitest';
import { resumirPeriodoInventario, type EntradaResumenInventario, type MovimientoReporte } from './api.js';

const mov = (m: Partial<MovimientoReporte> & Pick<MovimientoReporte, 'tipo' | 'delta'>): MovimientoReporte => ({
  operacionId: 'op', productoId: 'p1', ubicacionId: 'tienda', fechaMs: 0, ...m,
});
const valor = (moneda: string, totalCentavos: number, estado: 'completo' | 'parcial' = 'completo') => ({ version: 1, estado, moneda, totalCentavos });
const base: EntradaResumenInventario = { movimientos: [], operacionesPedido: [], rechazados: 0, alertas: null, conCostos: false, monedaCosto: 'USD', truncado: false };

describe('resumirPeriodoInventario', () => {
  it('cuenta movimientos y unidades por tipo (Σ |delta|); el traspaso una sola vez, por su entrada', () => {
    const r = resumirPeriodoInventario({
      ...base,
      movimientos: [mov({ tipo: 'venta', delta: -2 }), mov({ tipo: 'venta', delta: -1 }), mov({ tipo: 'traspaso', delta: -3 }), mov({ tipo: 'traspaso', delta: 3 }), mov({ tipo: 'ajuste', delta: 4 })],
    });
    expect(r.movimientosPorTipo).toEqual({ venta: { movimientos: 2, unidades: 3 }, traspaso: { movimientos: 1, unidades: 3 }, ajuste: { movimientos: 1, unidades: 4 } });
  });

  it('pedidos de WhatsApp: confirmados menos anulados del período, por moneda y a precio de lista', () => {
    const r = resumirPeriodoInventario({
      ...base,
      movimientos: [
        mov({ tipo: 'pedido', delta: -2, referencia: { tipo: 'pedido', id: 'a' } }),
        mov({ tipo: 'pedido', delta: -1, referencia: { tipo: 'pedido', id: 'b' } }),
        // anulación de un pedido de un día anterior: resta en este período, no cambia aquel
        mov({ tipo: 'anulacion', delta: 3, referencia: { tipo: 'pedido', id: 'viejo' } }),
        // anulación de una venta de caja: no es de WhatsApp
        mov({ tipo: 'anulacion', delta: 5, referencia: { tipo: 'venta', id: 'v1' } }),
      ],
      operacionesPedido: [
        { id: 'nc-a', fechaMs: 1, valorLista: valor('BOB', 14000) },
        { id: 'nc-b', fechaMs: 2, valorLista: valor('BOB', 7000, 'parcial') },
        { id: 'nc-c', fechaMs: 3 }, // anterior a D1: sin valor
        { id: 'nc-anula-viejo', fechaMs: 4, valorLista: valor('BOB', 21000) },
        { id: 'nc-d', fechaMs: 5, valorLista: valor('ARS', 500000) },
        { id: 'ingreso-x', fechaMs: 6 }, // no es un pedido: se ignora
      ],
      rechazados: 2,
    });
    expect(r.pedidosWhatsapp).toEqual({
      confirmados: 4, anulados: 1, rechazados: 2, unidadesConfirmadas: 3, unidadesAnuladas: 3, unidadesNetas: 0,
      aPrecioLista: [
        { moneda: 'ARS', confirmadoCentavos: 500000, anuladoCentavos: 0, netoCentavos: 500000 },
        { moneda: 'BOB', confirmadoCentavos: 21000, anuladoCentavos: 21000, netoCentavos: 0 },
      ],
      sinValor: 1, parciales: 1,
    });
  });

  it('un valor de lista «sin-valor» o mal formado no suma y se cuenta aparte', () => {
    const r = resumirPeriodoInventario({
      ...base,
      operacionesPedido: [
        { id: 'nc-a', fechaMs: 1, valorLista: { version: 1, estado: 'sin-valor', motivo: 'sin-cotizacion' } },
        { id: 'nc-b', fechaMs: 1, valorLista: { estado: 'completo', moneda: 'BOB', totalCentavos: -5 } },
        { id: 'nc-c', fechaMs: 1, valorLista: 'x' },
      ],
    });
    expect(r.pedidosWhatsapp).toMatchObject({ confirmados: 3, sinValor: 3, aPrecioLista: [] });
  });

  it('ingresos de mercadería: operaciones, unidades y, solo con costos, valor a costo vigente', () => {
    const movimientos = [
      mov({ tipo: 'ingreso', delta: 10, operacionId: 'i1', costoUSDUnit: 250 }),
      mov({ tipo: 'ingreso', delta: 2, operacionId: 'i1', productoId: 'p2' }),
      mov({ tipo: 'ingreso', delta: 4, operacionId: 'i2', costoUSDUnit: 100 }),
    ];
    const sinCostos = resumirPeriodoInventario({ ...base, movimientos });
    expect(sinCostos.ingresosMercaderia).toEqual({ ingresos: 2, unidades: 16 });
    const conCostos = resumirPeriodoInventario({ ...base, movimientos, conCostos: true, monedaCosto: 'USD' });
    expect(conCostos.ingresosMercaderia).toEqual({ ingresos: 2, unidades: 16, valorCosto: { moneda: 'USD', centavos: 2900, unidadesSinCosto: 2 } });
  });

  it('pasa las alertas y el aviso de truncado tal cual', () => {
    const alertas = { bajoMinimo: 2, agotados: 1, mermasPorResolver: 3, conteosAbiertos: 0, criticos: [{ productoId: 'p1', nombre: 'Lápiz', stock: 0, minimo: 5 }] };
    expect(resumirPeriodoInventario({ ...base, alertas, truncado: true })).toMatchObject({ alertas, truncado: true });
    expect(resumirPeriodoInventario(base).alertas).toBeNull();
  });
});
