import {
  aprobarAnulacion, ErrorPos, leerAnulacionPeriodo, leerCobroCredito, leerMovimientoCaja, leerVenta, reconstruirTotales, registrarMovimientoCaja, resumirPeriodo, solicitarAnulacion,
  type AnulacionPeriodo, type CobroCredito, type EntradaResumenPeriodo, type MovimientoCaja, type VentaPos,
} from '@novutienda/pos';
import { describe, expect, it } from 'vitest';
import { T, TURNO, UUID, abrir, caj, crearEntorno, sup, venderP1 } from './ayudas.js';

const base: EntradaResumenPeriodo = { ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos: [], truncado: false, declaradas: ['BOB', 'USD'] };

let n = 0;
function venta(p: Partial<VentaPos> & { pagos?: VentaPos['pagos'] }): VentaPos {
  n += 1;
  const total = p.total ?? 10000;
  return {
    ventaId: UUID(n), turnoId: 't1', cajaId: 'caja-1', cajeroUid: 'u1', estado: 'confirmada', moneda: 'BOB', mercado: 'BO', cotizacion: null, lineas: [],
    subtotal: total, total, pagos: [{ medio: 'efectivo', moneda: p.moneda ?? 'BOB', monto: total }], serie: 'A', receiptNo: n, creadoEnMs: 1000, ...p,
  } as VentaPos;
}
const anulacion = (v: VentaPos, extra: Partial<AnulacionPeriodo> = {}): AnulacionPeriodo => ({
  turnoIdReembolso: 't1', moneda: v.moneda, reembolsos: [{ medio: 'efectivo', monto: v.total }], creditoCancelado: 0, creadoEnMs: 2000, ...extra,
});
const cobro = (p: Partial<CobroCredito>): CobroCredito => ({ requestId: 'r', ventaId: 'v', turnoId: 't1', moneda: 'BOB', medio: 'efectivo', monto: 100, registradoPor: 'u1', creadoEnMs: 1500, ...p });
const mov = (p: Partial<MovimientoCaja>): MovimientoCaja => ({ requestId: 'r', tipo: 'ingreso', moneda: 'BOB', monto: 100, motivo: 'm', turnoId: 't1', registradoPor: 'u1', creadoEnMs: 1500, ...p });

describe('resumirPeriodo', () => {
  it('nunca suma BOB con USD y ordena con las declaradas', () => {
    const r = resumirPeriodo({ ...base, ventasCreadas: [venta({ total: 7000 }), venta({ total: 500, moneda: 'USD' }), venta({ total: 300, moneda: 'ARS' })] });
    expect(r.monedas).toEqual(['BOB', 'USD', 'ARS']);
    expect(r.porMoneda['BOB']?.vendido.total).toBe(7000);
    expect(r.porMoneda['USD']?.vendido.total).toBe(500);
    expect(r.porMoneda['USD']?.cobradoPorMedio.efectivo).toBe(500);
    expect(r.porMoneda['ARS']?.neto).toBe(300);
  });

  it('venta de ayer anulada hoy: ayer no cambia, hoy la resta, luegoAnuladas de ayer la cuenta', () => {
    const v = venta({ total: 8000 });
    const hoyAnulada = { ...v, estado: 'anulada' as const, anuladaEnMs: 5000 };
    const otra = venta({ total: 2000 });
    const ayer = resumirPeriodo({ ...base, ventasCreadas: [hoyAnulada, otra] });
    expect(ayer.porMoneda['BOB']).toMatchObject({ vendido: { cantidad: 2, total: 10000 }, anulado: { cantidad: 0, monto: 0 }, neto: 10000, luegoAnuladas: { cantidad: 1, monto: 8000 } });
    const hoy = resumirPeriodo({ ...base, ventasAnuladas: [hoyAnulada], anulaciones: [anulacion(v)] });
    expect(hoy.porMoneda['BOB']).toMatchObject({ vendido: { cantidad: 0, total: 0 }, anulado: { cantidad: 1, monto: 8000 }, neto: -8000, luegoAnuladas: { cantidad: 0 } });
    expect(hoy.porMoneda['BOB']?.cobradoPorMedio.efectivo).toBe(-8000);
  });

  it('descuento: monto = bruto - total y cantidad solo con monto > 0', () => {
    const r = resumirPeriodo({
      ...base,
      ventasCreadas: [venta({ subtotal: 10000, total: 9500, descuento: { monto: 500, motivo: 'x' } }), venta({ subtotal: 4000, total: 4000, descuento: { monto: 0, motivo: 'x' } }), venta({ total: 1000 })],
    });
    expect(r.porMoneda['BOB']?.vendido).toEqual({ cantidad: 3, bruto: 15000, descuentos: { cantidad: 1, monto: 500 }, total: 14500 });
  });

  it('cobrado por medio: cambio, pago mixto, crédito con cobro parcial, anulación de crédito, ingreso y egreso', () => {
    const conCambio = venta({ total: 5000, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 6000, cambio: 1000 }] });
    const mixto = venta({ total: 10000, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 4000 }, { medio: 'qr', moneda: 'BOB', monto: 6000 }] });
    const aCredito = venta({ total: 9000, pagos: [{ medio: 'credito', moneda: 'BOB', monto: 9000 }] });
    const aCreditoAnulada = venta({ total: 3000, estado: 'anulada', anuladaEnMs: 1800, pagos: [{ medio: 'credito', moneda: 'BOB', monto: 3000 }] });
    const r = resumirPeriodo({
      ...base,
      ventasCreadas: [conCambio, mixto, aCredito, aCreditoAnulada],
      ventasAnuladas: [aCreditoAnulada],
      anulaciones: [anulacion(aCreditoAnulada, { reembolsos: [], creditoCancelado: 3000 })],
      cobros: [cobro({ monto: 2500 })],
      movimientos: [mov({ monto: 700 }), mov({ tipo: 'egreso', monto: 200 })],
    });
    const b = r.porMoneda['BOB'];
    expect(b?.cobradoPorMedio).toEqual({ efectivo: 5000 + 4000 + 2500, qr: 6000, transferencia: 0, credito: 9000 });
    expect(b?.cobrosCredito).toEqual({ cantidad: 1, monto: 2500 });
    expect(b?.ingresos).toEqual({ cantidad: 1, monto: 700, porTipo: { 'sin-tipo': { nombre: 'Sin tipo', cantidad: 1, monto: 700 } } });
    expect(b?.egresos).toEqual({ cantidad: 1, monto: 200, porTipo: { 'sin-tipo': { nombre: 'Sin tipo', cantidad: 1, monto: 200 } } });
  });

  it('conciliación: con todo el turno dentro del período coincide con reconstruirTotales por moneda', () => {
    const ventas = [
      venta({ total: 5000, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 6000, cambio: 1000 }] }),
      venta({ total: 10000, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 4000 }, { medio: 'transferencia', moneda: 'BOB', monto: 6000 }] }),
      venta({ total: 9000, pagos: [{ medio: 'credito', moneda: 'BOB', monto: 9000 }] }),
      venta({ total: 400, moneda: 'USD' }),
      venta({ total: 3000, estado: 'anulada', anuladaEnMs: 1800, pagos: [{ medio: 'qr', moneda: 'BOB', monto: 3000 }] }),
    ];
    const anulaciones = [anulacion(ventas[4] as VentaPos, { reembolsos: [{ medio: 'qr', monto: 3000 }] })];
    const cobros = [cobro({ monto: 2500 }), cobro({ monto: 100, medio: 'qr', moneda: 'USD' })];
    const movimientos = [mov({ monto: 700 }), mov({ tipo: 'egreso', monto: 200 }), mov({ moneda: 'USD', monto: 50 })];
    const r = resumirPeriodo({ ...base, ventasCreadas: ventas, ventasAnuladas: [ventas[4] as VentaPos], anulaciones, cobros, movimientos });
    const t = reconstruirTotales('t1', {
      ventas, cobrosCredito: cobros, movimientos,
      anulaciones: anulaciones.map((a) => ({ turnoIdReembolso: a.turnoIdReembolso, moneda: a.moneda, reembolsos: a.reembolsos, creditoCancelado: a.creditoCancelado })),
    });
    for (const m of r.monedas) {
      const x = r.porMoneda[m];
      expect(x?.cobradoPorMedio).toEqual({ efectivo: t[m]?.efectivo, qr: t[m]?.qr, transferencia: t[m]?.transferencia, credito: t[m]?.credito });
      expect(x?.ingresos.monto).toBe(t[m]?.ingresos);
      expect(x?.egresos.monto).toBe(t[m]?.egresos);
    }
  });

  it('conciliación con operaciones reales de un turno (venta, anulación, ingreso)', async () => {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    await venderP1(e, 2, caj, 2);
    await registrarMovimientoCaja(e.deps, T, caj, UUID(50), { tipo: 'ingreso', moneda: 'BOB', monto: 500, motivo: 'cambio' });
    await solicitarAnulacion(e.deps, T, caj, UUID(1), 'error');
    await aprobarAnulacion(e.deps, T, sup, UUID(1), 'ok');
    const ventas = e.db.coleccion(`tenants/${T}/ventas`).map((d) => leerVenta(d));
    const anul = e.db.coleccion(`tenants/${T}/anulaciones`).map((d) => leerAnulacionPeriodo(d));
    const movimientos = e.db.coleccion(`tenants/${T}/movimientos_caja`).map((d) => leerMovimientoCaja(d));
    const r = resumirPeriodo({ ...base, ventasCreadas: ventas, ventasAnuladas: ventas.filter((v) => v.estado === 'anulada'), anulaciones: anul, movimientos });
    const turno = e.db.dato(`tenants/${T}/turnos/${TURNO}`) as { totales: Record<string, { efectivo: number; ingresos: number }> };
    expect(r.porMoneda['BOB']?.cobradoPorMedio.efectivo).toBe(turno.totales['BOB']?.efectivo);
    expect(r.porMoneda['BOB']?.ingresos.monto).toBe(turno.totales['BOB']?.ingresos);
  });

  it('porCaja y porCajero suman exactamente el neto por moneda', () => {
    const v1 = venta({ total: 7000, cajaId: 'c1', cajeroUid: 'a' });
    const v2 = venta({ total: 3000, cajaId: 'c2', cajeroUid: 'b' });
    const v3 = venta({ total: 900, moneda: 'USD', cajaId: 'c1', cajeroUid: 'b' });
    const vieja = venta({ total: 2000, cajaId: 'c2', cajeroUid: 'a', estado: 'anulada', anuladaEnMs: 5 });
    const r = resumirPeriodo({ ...base, ventasCreadas: [v1, v2, v3], ventasAnuladas: [vieja] });
    for (const grupo of [r.porCaja, r.porCajero]) {
      for (const m of r.monedas) {
        const suma = Object.values(grupo).reduce((s, porM) => s + (porM[m]?.neto ?? 0), 0);
        expect(suma).toBe(r.porMoneda[m]?.neto);
      }
    }
    expect(r.porCaja['c2']?.['BOB']).toEqual({ ventas: 1, neto: 1000 });
    expect(r.porCajero['a']?.['BOB']).toEqual({ ventas: 1, neto: 5000 });
  });

  it('propaga truncado y no filtra datos del cliente', () => {
    const r = resumirPeriodo({ ...base, truncado: true, ventasCreadas: [venta({ cliente: { nombre: 'Secreto', telefono: '123' } })] });
    expect(r.truncado).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/Secreto|123/);
  });
});

describe('lectores de documentos del período', () => {
  const corrupto = (f: () => unknown): void => {
    expect(f).toThrow(ErrorPos);
    try { f(); } catch (e) { expect((e as ErrorPos).codigo).toBe('dato-corrupto'); }
  };
  it('rechazan documentos ausentes o con campos inválidos', () => {
    corrupto(() => leerMovimientoCaja(undefined));
    corrupto(() => leerMovimientoCaja({ ...mov({}), tipo: 'regalo' }));
    corrupto(() => leerMovimientoCaja({ ...mov({}), monto: 1.5 }));
    corrupto(() => leerMovimientoCaja({ ...mov({}), moneda: 'bob' }));
    corrupto(() => leerCobroCredito(undefined));
    corrupto(() => leerCobroCredito({ requestId: 'r', ventaId: 'v', turnoId: 't', moneda: 'BOB', medio: 'credito', monto: 1, registradoPor: 'u', creadoEnMs: 1 }));
    corrupto(() => leerAnulacionPeriodo(undefined));
    corrupto(() => leerAnulacionPeriodo({ turnoIdReembolso: 't', moneda: 'BOB', reembolsos: [], creditoCancelado: 0 }));
  });
  it('leen los documentos que escribe el módulo (movimiento, cobro de crédito, anulación)', async () => {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    await registrarMovimientoCaja(e.deps, T, caj, UUID(60), { tipo: 'egreso', moneda: 'BOB', monto: 100, motivo: 'bolsas' });
    await solicitarAnulacion(e.deps, T, caj, UUID(1), 'error');
    await aprobarAnulacion(e.deps, T, sup, UUID(1), 'ok');
    const [m] = e.db.coleccion(`tenants/${T}/movimientos_caja`).map((d) => leerMovimientoCaja(d));
    expect(m).toMatchObject({ tipo: 'egreso', moneda: 'BOB', monto: 100, turnoId: TURNO });
    const [a] = e.db.coleccion(`tenants/${T}/anulaciones`).map((d) => leerAnulacionPeriodo(d));
    expect(a?.creadoEnMs).toBeGreaterThan(0);
  });
});
