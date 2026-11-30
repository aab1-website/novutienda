import { resumirPeriodo, type AnulacionPeriodo, type CobroCredito, type EntradaResumenPeriodo, type MovimientoCaja, type VentaPos } from '@novutienda/pos';
import { resumirPeriodoDoble } from '@novutienda/panel/pos';
import { describe, expect, it } from 'vitest';

// El doble del panel repite la cuenta de `resumirPeriodo` (el panel no importa el módulo): aquí se comparan sobre los mismos datos.
let n = 0;
function venta(p: Partial<VentaPos>): VentaPos {
  n += 1;
  const total = p.total ?? 10000;
  return {
    ventaId: `v${n}`, turnoId: 't1', cajaId: 'caja-1', cajeroUid: 'u1', estado: 'confirmada', moneda: 'BOB', mercado: 'BO', cotizacion: null, lineas: [],
    subtotal: total, total, pagos: [{ medio: 'efectivo', moneda: p.moneda ?? 'BOB', monto: total }], serie: 'A', receiptNo: n, creadoEnMs: 1000, ...p,
  } as VentaPos;
}
const cobro = (p: Partial<CobroCredito>): CobroCredito => ({ requestId: 'r', ventaId: 'v', turnoId: 't1', moneda: 'BOB', medio: 'efectivo', monto: 100, registradoPor: 'u1', creadoEnMs: 1500, ...p });
const mov = (p: Partial<MovimientoCaja>): MovimientoCaja => ({ requestId: 'r', tipo: 'ingreso', moneda: 'BOB', monto: 100, motivo: 'm', turnoId: 't1', registradoPor: 'u1', creadoEnMs: 1500, ...p });

// Un juego con tipos: sin tipo (documento anterior), con tipo (renombrado entre dos movimientos), depósito vigente y depósito anulado con su contramovimiento.
const anulacionDep = { requestId: 'c1', por: 'sup1', rol: 'sup', motivo: 'Boleta mal', enMs: 2600, efectoCaja: 'contramovimiento', contramovimientoId: 'c1' } as const;
const juegoTipos = (): MovimientoCaja[] => [
  mov({ requestId: 'm0', tipo: 'egreso', monto: 100, creadoEnMs: 1100 }),
  mov({ requestId: 'm1', tipo: 'egreso', monto: 200, categoriaId: 'taxi', categoriaNombre: 'Taxi', creadoEnMs: 1200 }),
  mov({ requestId: 'm2', tipo: 'egreso', monto: 300, categoriaId: 'taxi', categoriaNombre: 'Transporte', creadoEnMs: 2400 }),
  mov({ requestId: 'd1', tipo: 'egreso', monto: 1000, categoriaId: 'deposito-banco', categoriaNombre: 'Depósito en banco', banco: 'Banco Unión', comprobante: 'B-1', creadoEnMs: 1300 }),
  mov({ requestId: 'd2', tipo: 'egreso', monto: 500, categoriaId: 'deposito-banco', categoriaNombre: 'Depósito en banco', banco: 'Banco Mercantil', comprobante: 'B-2', creadoEnMs: 1400, anulacion: anulacionDep }),
  mov({ requestId: 'c1', tipo: 'ingreso', monto: 500, categoriaId: 'anulacion-deposito', categoriaNombre: 'Anulación de depósito', anulaA: 'd2', creadoEnMs: 2600, motivo: 'Boleta mal' }),
  mov({ requestId: 'i0', tipo: 'ingreso', monto: 70, creadoEnMs: 1150 }),
  mov({ requestId: 'i1', tipo: 'ingreso', monto: 80, categoriaId: 'otro-ingreso', categoriaNombre: 'Otro ingreso', creadoEnMs: 1250 }),
];

describe('resumirPeriodoDoble = resumirPeriodo', () => {
  it('da lo mismo con dos monedas, descuentos, cambio, crédito, anulación, cobros y movimientos', () => {
    const anulada = venta({ total: 3000, estado: 'anulada', anuladaEnMs: 1800, cajeroUid: 'u2', cajaId: 'caja-2', pagos: [{ medio: 'qr', moneda: 'BOB', monto: 3000 }] });
    const ventas = [
      venta({ total: 5000, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 6000, cambio: 1000 }] }),
      venta({ subtotal: 10000, total: 9500, descuento: { monto: 500, motivo: 'x' }, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 4000 }, { medio: 'transferencia', moneda: 'BOB', monto: 5500 }] }),
      venta({ total: 9000, cajeroUid: 'u2', pagos: [{ medio: 'credito', moneda: 'BOB', monto: 9000 }] }),
      venta({ total: 400, moneda: 'USD' }),
      venta({ total: 900000, moneda: 'ARS', cajaId: 'caja-2' }),
      anulada,
    ];
    const anulacion: AnulacionPeriodo = { turnoIdReembolso: 't1', moneda: 'BOB', reembolsos: [{ medio: 'qr', monto: 3000 }], creditoCancelado: 0, creadoEnMs: 1800 } as AnulacionPeriodo;
    const entrada: EntradaResumenPeriodo = {
      ventasCreadas: ventas,
      ventasAnuladas: [anulada, venta({ total: 700, moneda: 'USD', estado: 'anulada', anuladaEnMs: 1900, creadoEnMs: 1 })],
      anulaciones: [anulacion],
      cobros: [cobro({ monto: 2500 }), cobro({ monto: 100, medio: 'qr', moneda: 'USD' })],
      movimientos: [mov({ monto: 700 }), mov({ tipo: 'egreso', monto: 200 }), mov({ moneda: 'USD', monto: 50 })],
      truncado: true,
      declaradas: ['BOB', 'USD', 'ARS'],
    };
    expect(resumirPeriodoDoble(entrada as never)).toEqual(resumirPeriodo(entrada));
  });

  it('con tipos: porTipo, depósitos (vigente y anulado con su contramovimiento) y nombre del movimiento más reciente', () => {
    for (const movimientos of [juegoTipos(), [...juegoTipos()].reverse()]) {
      const entrada: EntradaResumenPeriodo = { ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos, truncado: false, declaradas: ['BOB'] };
      const doble = resumirPeriodoDoble(entrada as never);
      const modulo = resumirPeriodo(entrada);
      expect(doble).toEqual(modulo);
      const b = modulo.porMoneda['BOB']!;
      expect(b.egresos.porTipo).toEqual({
        'sin-tipo': { nombre: 'Sin tipo', cantidad: 1, monto: 100 },
        taxi: { nombre: 'Transporte', cantidad: 2, monto: 500 },
        'deposito-banco': { nombre: 'Depósito en banco', cantidad: 2, monto: 1500 },
      });
      expect(b.ingresos.porTipo).toEqual({
        'sin-tipo': { nombre: 'Sin tipo', cantidad: 1, monto: 70 },
        'anulacion-deposito': { nombre: 'Anulación de depósito', cantidad: 1, monto: 500 },
        'otro-ingreso': { nombre: 'Otro ingreso', cantidad: 1, monto: 80 },
      });
      expect(b.depositos).toEqual({ cantidad: 2, monto: 1500, luegoAnulados: { cantidad: 1, monto: 500 }, neto: 1000 });
      expect(doble.porMoneda['BOB']!.depositos).toEqual(b.depositos);
    }
  });

  it('sin datos devuelve lo mismo: ninguna moneda', () => {
    const entrada: EntradaResumenPeriodo = { ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos: [], truncado: false, declaradas: ['BOB'] };
    expect(resumirPeriodoDoble(entrada as never)).toEqual(resumirPeriodo(entrada));
  });
});
