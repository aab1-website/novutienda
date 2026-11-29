// Conciliación de punta a punta (encargo del 29/11/2026, plan §3.2-3.3, PR-6): un día de trabajo con ventas en dos
// monedas, crédito y su cobro, egreso de caja, la anulación HOY de una venta de AYER, pedidos de WhatsApp (confirmado,
// anulado y rechazado por stock), ingreso, traspaso, ajuste y merma. Al final todo debe cuadrar (I1-I4 con el conciliador
// del coordinador, más los invariantes de Inventarios), «ayer» no cambia por la anulación de hoy (H3) y el conciliador
// detecta una diferencia cuando se rompe un dato a propósito. Se cruza por id de operación, no por hora (I8).
import { cargarManual, resolverPeriodo, type Periodo } from '@novutienda/nucleo';
import { calcularFirma } from '@novutienda/nucleo/servidor';
import { anularPedidoFirmado, ajustar, confirmarPedidoFirmado, ingresar, resolverMerma, solicitarMerma, traspasar } from '@novutienda/inventarios';
import { abrirTurno, aprobarAnulacion, cerrarTurno, cobrarCredito, confirmarVenta, registrarMovimientoCaja, solicitarAnulacion } from '@novutienda/pos';
import { beforeAll, describe, expect, it } from 'vitest';
import { conciliar, type DatosConciliacion } from '../../plataforma/coordinador/conciliacion.js';
import { ADM, COTIZACION_AR, COTIZACION_BO, SUP, T, UUID, adm, altaProducto, caj, entornoListo, op, producto, sup, type Entorno } from './entorno.js';
import { verificarInvariantes } from './invariantes.js';

const SECRETO = 'secreto-de-prueba';
const ZONA = 'America/La_Paz';
const AYER_MS = Date.UTC(2026, 10, 3, 15, 0, 0); // martes 03/11/2026 11:00 en La Paz
const HOY_MS = Date.UTC(2026, 10, 4, 15, 0, 0); // miércoles 04/11/2026 11:00 en La Paz

const T1 = UUID(901);
const T2 = UUID(902);
const V1 = UUID(1); // ayer, BOB, se anula hoy
const V2 = UUID(2); // ayer, ARS
const V3 = UUID(3); // hoy, a crédito

let e: Entorno;

const periodo = (tipo: 'hoy' | 'ayer'): Periodo => {
  const r = resolverPeriodo({ tipo, ahoraMs: HOY_MS, zona: ZONA });
  if (!r.ok) throw new Error(r.error);
  return r.valor;
};

/** Datos del tenant tal como los leería el diagnóstico en vivo. */
function datos(): DatosConciliacion {
  const col = (c: string) => e.db.coleccion(`tenants/${T}/${c}`).map(({ id, datos: d }) => ({ id, datos: d }));
  return {
    ventas: col('ventas'), anulaciones: col('anulaciones'), operaciones: col('operaciones'), movimientos: col('movimientos'),
    existencias: col('existencias'), productos: col('productos'), turnos: col('turnos'), cobros: col('cobros_credito'), movimientosCaja: col('movimientos_caja'),
  };
}

/** «Vendido bruto» del período: ventas CREADAS en el período, cualquier estado (definición única, plan §3.1). */
function brutoPorMoneda(p: Periodo): Record<string, number> {
  const s: Record<string, number> = {};
  for (const { datos: v } of e.db.coleccion(`tenants/${T}/ventas`)) {
    const t = v['creadoEnMs'] as number;
    if (t >= p.desdeMs && t < p.hastaMs) s[v['moneda'] as string] = (s[v['moneda'] as string] ?? 0) + (v['total'] as number);
  }
  return s;
}

/**
 * «Anulado» del período: anulaciones con fecha en el período (pueden ser de ventas de otro día), por el total de la venta
 * anulada (la anulación no copia el total: se toma de la venta por su id, I8).
 */
function anuladoPorMoneda(p: Periodo): Record<string, number> {
  const s: Record<string, number> = {};
  for (const { datos: a } of e.db.coleccion(`tenants/${T}/anulaciones`)) {
    const t = a['creadoEnMs'] as number;
    if (t < p.desdeMs || t >= p.hastaMs) continue;
    const venta = e.db.dato(`tenants/${T}/ventas/${a['ventaId'] as string}`) as { total: number };
    s[a['moneda'] as string] = (s[a['moneda'] as string] ?? 0) + venta.total;
  }
  return s;
}

async function pedido(pedidoId: string, items: { productoId: string; cantidad: number }[]) {
  const cuerpo = JSON.stringify({ pedidoId, items, confirmadoEn: new Date(e.reloj.ahora).toISOString() });
  const marcaTiempo = String(e.reloj.ahora);
  return confirmarPedidoFirmado({ db: e.db, secreto: SECRETO, ahora: () => e.reloj.ahora }, { tenantId: T, marcaTiempo, firma: calcularFirma(SECRETO, marcaTiempo, cuerpo), cuerpo });
}

async function anularPedido(pedidoId: string) {
  const cuerpo = JSON.stringify({ pedidoId, anuladoEn: new Date(e.reloj.ahora).toISOString(), tenantId: T });
  const marcaTiempo = String(e.reloj.ahora);
  return anularPedidoFirmado({ db: e.db, secreto: SECRETO, ahora: () => e.reloj.ahora }, { tenantId: T, marcaTiempo, firma: calcularFirma(SECRETO, marcaTiempo, cuerpo), cuerpo });
}

let brutoAyerAntes: Record<string, number>;

beforeAll(async () => {
  e = await entornoListo();
  // Un servicio que no controla stock: se vende sin mover inventario y no debe dar diferencia (I1).
  await altaProducto(e, T, producto('instalacion', { nombre: 'Instalación', controlaStock: false, precioUSD: { bo: 500, ar: 500 } }));

  // ---- Ayer: turno del cajero con una venta en bolivianos, otra en pesos y un egreso. ----
  e.reloj.ahora = AYER_MS;
  // La cotización del día anterior (la del entorno es la de hoy): sin ella, vender ayer daría «fecha futura».
  for (const [mercado, valor] of [['BO', COTIZACION_BO], ['AR', COTIZACION_AR]] as const) {
    await cargarManual(e.almacen, { mercado, valor, fecha: '2026-11-03', actor: { uid: 'u-adm', rol: 'adm', proveedor: 'password' }, ahoraMs: AYER_MS }, { tenantId: T });
  }
  await abrirTurno(e.deps, T, caj, T1, { BOB: 10_000 });
  await confirmarVenta(e.deps, T, caj, V1, { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'lapiz', cantidad: 2 }, { productoId: 'instalacion', cantidad: 1 }] }, [{ medio: 'efectivo', moneda: 'BOB', monto: 18_500, cambio: 1_000 }]);
  await confirmarVenta(e.deps, T, caj, V2, { mercado: 'AR', moneda: 'ARS', lineas: [{ productoId: 'lapiz', cantidad: 1 }] }, [{ medio: 'qr', moneda: 'ARS', monto: 1_000_000, referencia: 'QR-9' }]);
  await registrarMovimientoCaja(e.deps, T, caj, UUID(60), { tipo: 'egreso', moneda: 'BOB', monto: 2_000, motivo: 'bolsas' });
  await cerrarTurno(e.deps, T, caj, T1, { BOB: 25_500, ARS: 0, USD: 0 });
  brutoAyerAntes = brutoPorMoneda(periodo('ayer'));

  // ---- Hoy: turno del supervisor, crédito y cobro, anulación de la venta de ayer, pedidos e inventario. ----
  e.reloj.ahora = HOY_MS;
  await abrirTurno(e.deps, T, sup, T2, { BOB: 20_000 });
  await confirmarVenta(e.deps, T, sup, V3, { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'lapiz', cantidad: 1 }], cliente: { nombre: 'Cliente de prueba' } }, [{ medio: 'credito', moneda: 'BOB', monto: 7_000 }]);
  await cobrarCredito(e.deps, T, sup, UUID(80), V3, { medio: 'efectivo', monto: 3_000 });
  await solicitarAnulacion(e.deps, T, sup, V1, 'el cliente devolvió');
  await aprobarAnulacion(e.deps, T, adm, V1, 'aprobada');

  expect(await pedido('pd-1', [{ productoId: 'lapiz', cantidad: 1 }])).toMatchObject({ estado: 200 });
  expect(await pedido('pd-2', [{ productoId: 'celular', cantidad: 1 }])).toMatchObject({ estado: 200 });
  expect(await anularPedido('pd-2')).toMatchObject({ estado: 200 });
  expect((await pedido('pd-3', [{ productoId: 'lapiz', cantidad: 500 }])).estado).not.toBe(200); // sin stock: rechazado

  await e.db.runTransaction((tx) => ingresar(tx, { tenantId: T, operacionId: op('ing'), por: SUP, ubicacionId: 'deposito-2', lineas: [{ productoId: 'lapiz', cantidad: 5 }] }));
  await e.db.runTransaction((tx) => traspasar(tx, { tenantId: T, operacionId: op('tr'), por: SUP, origenId: 'deposito-1', destinoId: 'tienda', lineas: [{ productoId: 'lapiz', cantidad: 2 }] }));
  await e.db.runTransaction((tx) => ajustar(tx, { tenantId: T, operacionId: op('aj'), por: ADM, motivo: 'conteo físico', lineas: [{ productoId: 'lapiz', ubicacionId: 'deposito-1', delta: 1 }] }));
  const merma = op('merma');
  await e.db.runTransaction((tx) => solicitarMerma(tx, { tenantId: T, operacionId: merma, por: SUP, productoId: 'lapiz', ubicacionId: 'tienda', cantidad: 1, motivo: 'roto' }));
  await e.db.runTransaction((tx) => resolverMerma(tx, { tenantId: T, operacionId: op('mres'), por: ADM, mermaId: merma, decision: 'aprobada' }));
  await cerrarTurno(e.deps, T, sup, T2, { BOB: 5_500, ARS: 0, USD: 0 }); // 200 + 30 del cobro − 175 del reembolso
});

describe('conciliación de un día de trabajo', () => {
  it('todo cuadra: ventas, pedidos, kardex y caja (I1-I4) e invariantes de Inventarios', () => {
    expect(conciliar(datos())).toEqual([]);
    verificarInvariantes(e, T);
  });

  it('«ayer» no cambia cuando hoy se anula una venta de ayer; la anulación cuenta hoy (H3)', () => {
    expect(brutoPorMoneda(periodo('ayer'))).toEqual(brutoAyerAntes);
    expect(brutoAyerAntes).toEqual({ BOB: 17_500, ARS: 1_000_000 });
    expect(anuladoPorMoneda(periodo('ayer'))).toEqual({});
    expect(anuladoPorMoneda(periodo('hoy'))).toEqual({ BOB: 17_500 });
    // Neto de hoy = bruto de hoy − anulado de hoy (la venta a crédito de hoy menos la anulación de la de ayer).
    expect(brutoPorMoneda(periodo('hoy'))).toEqual({ BOB: 7_000 });
  });

  it('una salida cambiada de almacén (mismo total) también se detecta (I1 por producto y almacén)', () => {
    const d = datos();
    const movimientos = d.movimientos.map((m) => (m.id === `venta-${V2}__lapiz__tienda` ? { ...m, datos: { ...m.datos, ubicacionId: 'deposito-1' } } : m));
    expect(conciliar({ ...d, movimientos }).find((x) => x.invariante === 'I1')?.objeto).toBe(`venta ${V2}`);
  });

  it('el conciliador detecta una salida de inventario alterada (I1, I3)', () => {
    const d = datos();
    const alterados = d.movimientos.map((m) => (m.id.startsWith(`venta-${V2}__`) ? { ...m, datos: { ...m.datos, delta: -3 } } : m));
    const dif = conciliar({ ...d, movimientos: alterados });
    expect(dif.map((x) => x.invariante)).toEqual(expect.arrayContaining(['I1', 'I3']));
    expect(dif.find((x) => x.invariante === 'I1')?.objeto).toBe(`venta ${V2}`);
  });

  it('el conciliador detecta totales de turno que no salen de sus operaciones (I4) y una anulación de pedido huérfana (I2)', () => {
    const d = datos();
    const turnos = d.turnos.map((t) => (t.id === T1 ? { ...t, datos: { ...t.datos, totales: { BOB: { efectivo: 1 } } } } : t));
    const operaciones = [...d.operaciones, { id: 'nc-anula-inventado', datos: {} }];
    const dif = conciliar({ ...d, turnos, operaciones });
    expect(dif.find((x) => x.invariante === 'I4')?.objeto).toBe(`turno ${T1}`);
    expect(dif.find((x) => x.invariante === 'I2')?.objeto).toBe('pedido inventado');
  });
});
