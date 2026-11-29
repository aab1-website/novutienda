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

  it('sin datos devuelve lo mismo: ninguna moneda', () => {
    const entrada: EntradaResumenPeriodo = { ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos: [], truncado: false, declaradas: ['BOB'] };
    expect(resumirPeriodoDoble(entrada as never)).toEqual(resumirPeriodo(entrada));
  });
});
