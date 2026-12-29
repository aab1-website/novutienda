import { validarEvento } from '@novutienda/nucleo';
import {
  aplicarAnulacionPedido, aplicarUnionPedido, aplicarVentaPedido, aprobarAnulacion, armarRespaldoPos, buscarVentasParecidas, cerrarTurno, confirmarVenta, crearCarrito, csvReporteMedios,
  csvVentas, ErrorPos, leerAnulacionPeriodo, leerReciboPedido, leerVenta, mismoTelefono, prepararAnulacionPedido, prepararUnionPedido, prepararVentaPedido, reconstruirTotales,
  reporteMedios, resumirPeriodo, solicitarAnulacion,
  type AvisoParecidas, type EntradaResumenPeriodo, type LectorVentasRecientes, type LineaStockPedido, type VentaPedido, type VentaPos,
} from '@novutienda/pos';
import { describe, expect, it } from 'vitest';
import {
  AHORA, COMERCIAL_REFERENCIA, T, TURNO, UUID, abrir, auditoria, caj, carritoP1, crearEntorno, efectivo, eventos, stock, sup, venderP1, type Entorno,
} from './ayudas.js';

const codigo = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return e instanceof ErrorPos ? e.codigo : `otro:${String(e)}`;
  }
  return 'sin-error';
};

const DIA = 86_400_000;
/** `ventaId` que el coordinador derivaría del pedido. */
const ID = UUID(500);

/** Lista de p1: 10 USD = 7000 centavos en BOB y 1.000.000 en ARS. */
const pedido = (extra: Partial<VentaPedido> = {}): VentaPedido => {
  const items = extra.items ?? [{ productoId: 'p1', cantidad: 2 }];
  const precios = extra.precios ?? items.map((i) => ({ productoId: i.productoId, precioCentavos: 7000 }));
  const totalCentavos = items.reduce((s, i) => s + i.cantidad * (precios.find((p) => p.productoId === i.productoId)?.precioCentavos ?? 0), 0);
  return { pedidoId: 'ped-1', formaPago: 'qr', moneda: 'BOB', preciosAceptados: false, totalCentavos, ...extra, items, precios };
};

const lineasDe = (p: VentaPedido): LineaStockPedido[] => p.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad, almacenId: 'tienda', series: [] }));

async function vender(e: Entorno, p: VentaPedido = pedido(), ventaId = ID, lineas = lineasDe(p)) {
  return e.db.runTransaction(async (tx) => {
    const r = await prepararVentaPedido(e.deps, tx, T, { ...p, ventaId });
    if (r.ok) aplicarVentaPedido(tx, r.plan, lineas);
    return r;
  });
}

const unir = (e: Entorno, ventaId: string, pedidoId = 'ped-1', items = [{ productoId: 'p1', cantidad: 1 }]) =>
  e.db.runTransaction(async (tx) => {
    const r = await prepararUnionPedido(e.deps, tx, T, { pedidoId, ventaId, items });
    if (r.ok) aplicarUnionPedido(tx, r.plan);
    return r;
  });

const anular = (e: Entorno, ref: { pedidoId: string; ventaId: string; ventaUnidaId?: string }) =>
  e.db.runTransaction(async (tx) => {
    const r = await prepararAnulacionPedido(e.deps, tx, T, ref);
    if (r !== null) aplicarAnulacionPedido(tx, r.plan);
    return r?.recibo ?? null;
  });

const ventaDe = (e: Entorno, id: string): VentaPos => leerVenta(e.db.dato(`tenants/${T}/ventas/${id}`));
/** La base fecha la lectura con el reloj de la prueba; `guardados` simula cuándo se guardó cada venta. */
const lector = (e: Entorno, guardados: ReadonlyMap<string, number> = new Map()): LectorVentasRecientes => (_t, desde, maximo) =>
  Promise.resolve({
    leidoEnMs: e.reloj.ahora,
    ventas: e.db.coleccion(`tenants/${T}/ventas`)
      .filter((v) => (v['creadoEnMs'] as number) >= desde)
      .sort((a, b) => (b['creadoEnMs'] as number) - (a['creadoEnMs'] as number))
      .slice(0, maximo)
      .map((v) => {
        const guardado = guardados.get(v['ventaId'] as string);
        return { datos: v, ...(guardado !== undefined ? { guardadoEnMs: guardado } : {}) };
      }),
  });
const buscar = (e: Entorno, extra: { items?: { productoId: string; cantidad: number }[]; celular?: string; despuesDe?: string } = {}) =>
  buscarVentasParecidas(e.deps, lector(e), T, { items: [{ productoId: 'p1', cantidad: 1 }], ...extra });

const entradaPeriodo = (e: Entorno): EntradaResumenPeriodo => {
  const ventas = e.db.coleccion(`tenants/${T}/ventas`).map((v) => leerVenta(v));
  return {
    ventasCreadas: ventas,
    ventasAnuladas: ventas.filter((v) => v.anuladaEnMs !== undefined),
    anulaciones: e.db.coleccion(`tenants/${T}/anulaciones`).map((a) => leerAnulacionPeriodo(a)),
    cobros: [], movimientos: [], truncado: false, declaradas: ['BOB', 'USD', 'ARS'],
  };
};

describe('venta de un pedido de WhatsApp', () => {
  it('toma el número de la misma serie de la caja, sin turno, y publica un evento válido', async () => {
    const e = crearEntorno();
    const r = await vender(e);
    expect(r).toMatchObject({ ok: true, recibo: { numero: 'A-000001', ventaId: ID, unido: false, formaPago: 'qr', moneda: 'BOB', totalCentavos: 14000 } });
    await abrir(e);
    expect((await venderP1(e, 1)).venta.receiptNo).toBe(2);
    expect(ventaDe(e, ID)).toMatchObject({ turnoId: 'whatsapp', cajaId: 'whatsapp', cajeroUid: 'whatsapp', origen: 'whatsapp', pedidoId: 'ped-1', total: 14000 });
    const ev = eventos(e, 'venta.confirmada')[0] as Record<string, unknown>;
    expect(validarEvento(ev).ok).toBe(true);
    expect(ev['datos']).toMatchObject({ origen: 'whatsapp', pedidoId: 'ped-1', numeroRecibo: 'A-000001' });
  });

  it('no cambia los totales del turno abierto ni el arqueo', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    await venderP1(e, 1);
    const antes = e.db.dato(`tenants/${T}/turnos/${TURNO}`);
    await vender(e, pedido({ formaPago: 'efectivo' }));
    expect(e.db.dato(`tenants/${T}/turnos/${TURNO}`)).toEqual(antes);
    const ops = { ventas: e.db.coleccion(`tenants/${T}/ventas`) as never, cobrosCredito: [], movimientos: [], anulaciones: [] };
    expect(reconstruirTotales(TURNO, ops)).toMatchObject({ BOB: { efectivo: 7000 } });
    await cerrarTurno(e.deps, T, caj, TURNO, { BOB: 17000 });
    expect(e.db.dato(`tenants/${T}/turnos/${TURNO}`)).toMatchObject({ esperado: { BOB: 17000 }, diferencia: { BOB: 0 } });
  });

  it('en ARS usa el mercado y la cotización de esa moneda', async () => {
    const e = crearEntorno();
    const r = await vender(e, pedido({ moneda: 'ARS', formaPago: 'transferencia', precios: [{ productoId: 'p1', precioCentavos: 1_000_000 }] }));
    expect(r.ok).toBe(true);
    expect(ventaDe(e, ID)).toMatchObject({ mercado: 'AR', moneda: 'ARS', total: 2_000_000, cotizacion: { par: 'ARS/USD' } });
    expect(validarEvento(eventos(e, 'venta.confirmada')[0]).ok).toBe(true);
  });

  it('moneda que ningún mercado vende y falta de cotización: no escribe', async () => {
    const e = crearEntorno();
    expect(await vender(e, pedido({ moneda: 'USD' }))).toEqual({ ok: false, error: 'moneda-no-admitida' });
    e.db.poner(`tenants/${T}/cotizaciones/BO`, undefined);
    expect(await vender(e)).toEqual({ ok: false, error: 'sin_cotizacion' });
    expect(e.db.coleccion(`tenants/${T}/ventas`)).toHaveLength(0);
  });

  it('registra las series asignadas, una línea por almacén', async () => {
    const e = crearEntorno();
    const p = pedido({ items: [{ productoId: 'p2', cantidad: 2 }], precios: [{ productoId: 'p2', precioCentavos: 70000 }] });
    await vender(e, p, ID, [
      { productoId: 'p2', cantidad: 1, almacenId: 'tienda', series: ['S1'] },
      { productoId: 'p2', cantidad: 1, almacenId: 'deposito-1', series: ['S2'] },
    ]);
    expect(ventaDe(e, ID).lineas).toMatchObject([{ series: ['S1'], garantiaMeses: 12 }, { series: ['S2'], almacenId: 'deposito-1' }]);
    expect(validarEvento(eventos(e, 'venta.confirmada')[0]).ok).toBe(true);
  });

  it('rechaza líneas de stock que no coinciden con el pedido', async () => {
    const e = crearEntorno();
    expect(await codigo(vender(e, pedido(), ID, [{ productoId: 'p1', cantidad: 1, almacenId: 'tienda', series: [] }]))).toBe('entrada-invalida');
    expect(await codigo(vender(e, pedido(), ID, [{ productoId: 'p2', cantidad: 2, almacenId: 'tienda', series: [] }]))).toBe('entrada-invalida');
  });

  it('un producto sin control de stock (sin línea asignada) entra igual en la venta', async () => {
    const e = crearEntorno();
    await vender(e, pedido(), ID, []);
    expect(ventaDe(e, ID).lineas).toMatchObject([{ productoId: 'p1', cantidad: 2, almacenId: 'tienda', series: [] }]);
    expect(validarEvento(eventos(e, 'venta.confirmada')[0]).ok).toBe(true);
  });

  it.each([
    [8400, true], [5600, true], [8401, false], [5599, false],
  ])('precio %i contra 7000 de lista: dentro del 20 %% = %s', async (precio, dentro) => {
    const e = crearEntorno();
    const r = await vender(e, pedido({ precios: [{ productoId: 'p1', precioCentavos: precio }] }));
    if (dentro) {
      expect(r.ok).toBe(true);
      expect(ventaDe(e, ID).lineas[0]).toMatchObject({ precioUnitario: precio, precioLista: 7000 });
    } else {
      expect(r).toEqual({ ok: false, error: 'precio-fuera-de-rango', lineas: [{ productoId: 'p1', enviadoCentavos: precio, listaCentavos: 7000 }] });
      expect(e.db.coleccion(`tenants/${T}/ventas`)).toHaveLength(0);
    }
  });

  it('sin precio de lista exige aceptación; aceptado, queda auditado', async () => {
    const e = crearEntorno();
    const p = pedido({ moneda: 'ARS', items: [{ productoId: 'p3', cantidad: 1 }], precios: [{ productoId: 'p3', precioCentavos: 500 }] });
    expect(await vender(e, p)).toEqual({ ok: false, error: 'precio-fuera-de-rango', lineas: [{ productoId: 'p3', enviadoCentavos: 500, listaCentavos: null }] });
    expect((await vender(e, { ...p, preciosAceptados: true })).ok).toBe(true);
    expect(ventaDe(e, ID).lineas[0]).not.toHaveProperty('precioLista');
    expect(auditoria(e).find((a) => a['accion'] === 'pos.venta.whatsapp')?.['resumenDespues']).toMatchObject({
      preciosAceptados: true, diferenciasDePrecio: [{ productoId: 'p3', enviadoCentavos: 500, listaCentavos: null }],
    });
  });

  it('exige que el total sea la suma de cantidades por precio', async () => {
    const e = crearEntorno();
    expect(await codigo(vender(e, { ...pedido(), totalCentavos: 1 }))).toBe('entrada-invalida');
  });

  it('guarda el cliente sin nombre como «Cliente de WhatsApp» y no lo lleva a la auditoría', async () => {
    const e = crearEntorno();
    await vender(e, pedido({ cliente: { celular: '59170000000' } }));
    expect(ventaDe(e, ID).cliente).toEqual({ nombre: 'Cliente de WhatsApp', telefono: '59170000000' });
    const a = JSON.stringify(auditoria(e));
    expect(a).not.toContain('70000000');
    expect(a).not.toContain('Cliente de WhatsApp');
  });
});

describe('nombre del cliente', () => {
  it.each([41, 80])('admite %i emojis (cuenta puntos de código)', async (n) => {
    const e = crearEntorno();
    expect((await vender(e, pedido({ cliente: { nombre: '😀'.repeat(n) } }))).ok).toBe(true);
    expect(ventaDe(e, ID).cliente?.nombre).toBe('😀'.repeat(n));
  });

  it('rechaza 81', async () => {
    const e = crearEntorno();
    expect(await codigo(vender(e, pedido({ cliente: { nombre: '😀'.repeat(81) } })))).toBe('entrada-invalida');
  });
});

describe('ids reservados', () => {
  it('la caja no admite un requestId ni un carritoId de versión 8', async () => {
    const e = crearEntorno();
    await abrir(e);
    const v8 = '00000000-0000-8000-8000-000000000001';
    expect(await codigo(confirmarVenta(e.deps, T, caj, v8, carritoP1(), [efectivo(7000)]))).toBe('entrada-invalida');
    expect(await codigo(crearCarrito(e.deps, T, caj, v8))).toBe('entrada-invalida');
    expect(e.db.dato(`tenants/${T}/ventas/${v8}`)).toBeUndefined();
  });
});

describe('venta parecida', () => {
  it('suma almacenes, ignora lo que no cumple y ordena: teléfono, exacta, reciente', async () => {
    const e = crearEntorno();
    e.db.poner(`tenants/${T}/_stock/deposito-1~p1`, { cantidad: 5, series: [] });
    e.db.poner(`tenants/${T}/_stock/tienda~p1`, { cantidad: 50, series: [] });
    await abrir(e);
    /** Mueve el reloj y deja una cotización del día (una vieja o futura no sirve). */
    const en = (ms: number): void => {
      e.reloj.ahora = ms;
      const fecha = new Date(ms).toISOString().slice(0, 10);
      e.db.poner(`tenants/${T}/cotizaciones/BO`, { cotizacionId: `BO-${fecha}-1`, valor: 7, fecha, fuente: 'manual' });
    };
    const vieja = AHORA - 7 * DIA - 1;
    en(vieja);
    await venderP1(e, 1); // fuera de los 7 días
    en(AHORA - 7 * DIA);
    await venderP1(e, 2); // exacta, justo en el borde
    en(AHORA - 3 * DIA);
    await venderP1(e, 3, caj, 3); // más cantidad
    en(AHORA - 2 * DIA);
    await confirmarVenta(e.deps, T, caj, UUID(4), carritoP1(3, { cliente: { nombre: 'Persona de Prueba', telefono: '+591 70000000' } }), [efectivo(21000)]);
    en(AHORA - DIA);
    await confirmarVenta(e.deps, T, caj, UUID(5), { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'p1', cantidad: 1 }, { productoId: 'p1', cantidad: 1, almacenId: 'deposito-1' }] }, [efectivo(14000)]);
    await venderP1(e, 6); // anulada
    await solicitarAnulacion(e.deps, T, caj, UUID(6), 'error');
    await aprobarAnulacion(e.deps, T, sup, UUID(6), 'aprobada');
    await venderP1(e, 7); // ya unida
    await unir(e, UUID(7), 'ped-otro');
    await vender(e, pedido({ pedidoId: 'ped-w' })); // de WhatsApp
    en(AHORA);

    const r = await buscar(e, { celular: '70000000' });
    expect(r.total).toBe(4);
    expect(r.parecidas.map((p) => p.ventaId)).toEqual([UUID(4), UUID(2), UUID(5)]);
    expect(r.parecidas[0]).toMatchObject({ mismoTelefono: true, exacta: false, numero: 'A-000004', totalItems: 1 });
    expect(r.vistasHasta).toBe(new Date(AHORA).toISOString());
    expect(JSON.stringify(r)).not.toMatch(/Persona de Prueba|70000000/);

    // Cantidades sumadas por almacén: pedir 2 alcanza a la venta partida en dos, y es exacta.
    const dos = await buscar(e, { items: [{ productoId: 'p1', cantidad: 2 }] });
    expect(dos.parecidas[0]).toMatchObject({ ventaId: UUID(5), exacta: true, items: [{ productoId: 'p1', cantidad: 2 }] });
    expect(dos.total).toBe(3);

    const despues = await buscar(e, { despuesDe: new Date(AHORA - 2 * DIA).toISOString() });
    expect(despues.parecidas.map((p) => p.ventaId)).toEqual([UUID(5)]);
    expect(await codigo(buscar(e, { despuesDe: 'ayer' }))).toBe('entrada-invalida');
  });

  it('una venta ya mostrada no se repite; una empezada antes de buscar y guardada después sí se ofrece', async () => {
    const e = crearEntorno();
    await abrir(e);
    e.reloj.ahora = AHORA - 5_000;
    await venderP1(e, 1);
    e.reloj.ahora = AHORA;
    const primera = await buscar(e);
    expect(primera.parecidas.map((p) => p.ventaId)).toEqual([UUID(1)]);
    for (const despues of [20_000, 600_000]) {
      e.reloj.ahora = AHORA + despues;
      expect((await buscar(e, { despuesDe: primera.vistasHasta })).total).toBe(0);
    }
    // Fijó su hora 2 s antes de la búsqueda y se guardó 1 s después.
    e.reloj.ahora = AHORA - 2_000;
    await venderP1(e, 2);
    e.reloj.ahora = AHORA + 20_000;
    const guardados = new Map([[UUID(2), AHORA + 1_000]]);
    const segunda = await buscarVentasParecidas(e.deps, lector(e, guardados), T, { items: [{ productoId: 'p1', cantidad: 1 }], despuesDe: primera.vistasHasta });
    expect(segunda.parecidas.map((p) => p.ventaId)).toEqual([UUID(2)]);
  });

  it('un teléfono que no es texto deja la venta como dañada, no como error', async () => {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    const ruta = `tenants/${T}/ventas/${UUID(1)}`;
    e.db.poner(ruta, { ...e.db.dato(ruta), cliente: { nombre: 'Persona de Prueba', telefono: 70000000 } });
    const avisos: AvisoParecidas[] = [];
    const r = await buscarVentasParecidas({ ...e.deps, avisar: (a) => avisos.push(a) }, lector(e), T, { items: [{ productoId: 'p1', cantidad: 1 }], celular: '70000000' });
    expect(r.total).toBe(0);
    expect(avisos).toEqual([{ codigo: 'venta-invalida', tenantId: T, ventaId: UUID(1) }]);
  });

  it('una venta con anulación pedida no es parecida ni unible', async () => {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    await solicitarAnulacion(e.deps, T, caj, UUID(1), 'error');
    expect((await buscar(e)).total).toBe(0);
    expect(await unir(e, UUID(1))).toEqual({ ok: false, error: 'venta-no-unible', motivo: 'no-coincide' });
  });

  it('omite un documento dañado y avisa solo con su id; al unirlo sigue fallando', async () => {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    await venderP1(e, 2);
    const ruta = `tenants/${T}/ventas/${UUID(2)}`;
    e.db.poner(ruta, { ...e.db.dato(ruta), total: 'roto', cliente: { nombre: 'Persona de Prueba' } });
    const avisos: AvisoParecidas[] = [];
    const r = await buscarVentasParecidas({ ...e.deps, avisar: (a) => avisos.push(a) }, lector(e), T, { items: [{ productoId: 'p1', cantidad: 1 }] });
    expect(r.parecidas.map((p) => p.ventaId)).toEqual([UUID(1)]);
    expect(avisos).toEqual([{ codigo: 'venta-invalida', tenantId: T, ventaId: UUID(2) }]);
    expect(await codigo(unir(e, UUID(2)))).toBe('dato-corrupto');
  });

  it('avisa si la lectura llega al tope', async () => {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    const doc = e.db.dato(`tenants/${T}/ventas/${UUID(1)}`) as Record<string, unknown>;
    const avisos: AvisoParecidas[] = [];
    const lleno: LectorVentasRecientes = (_t, _d, maximo) => Promise.resolve({ leidoEnMs: AHORA, ventas: Array.from({ length: maximo }, () => ({ datos: doc })) });
    await buscarVentasParecidas({ ...e.deps, avisar: (a) => avisos.push(a) }, lleno, T, { items: [{ productoId: 'p1', cantidad: 1 }] });
    expect(avisos).toEqual([{ codigo: 'tope-de-ventas-leidas', tenantId: T, maximo: 500 }]);
  });

  it.each([
    ['59170000000', '70000000', true],
    ['+591 7000-0000', '70000000', true],
    ['5491100000000', '1100000000', true],
    ['541100000000', '5491100000000', true],
    ['5917000000', '7000000', false],
    ['70000000', '70000001', false],
  ])('teléfono %s y %s: %s', (a, b, igual) => {
    expect(mismoTelefono(a, b)).toBe(igual);
  });
});

describe('unión con una venta de caja', () => {
  async function conVenta() {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    return e;
  }

  it('solo agrega `pedidoUnido` y devuelve el recibo registrado', async () => {
    const e = await conVenta();
    const antes = e.db.dato(`tenants/${T}/ventas/${UUID(1)}`);
    const turno = e.db.dato(`tenants/${T}/turnos/${TURNO}`);
    const r = await unir(e, UUID(1));
    expect(r).toMatchObject({ ok: true, recibo: { numero: 'A-000001', unido: true, formaPago: 'efectivo', totalCentavos: 7000 } });
    expect(e.db.dato(`tenants/${T}/ventas/${UUID(1)}`)).toEqual({ ...antes, pedidoUnido: { pedidoId: 'ped-1', enMs: AHORA } });
    expect(e.db.dato(`tenants/${T}/turnos/${TURNO}`)).toEqual(turno);
    expect(eventos(e, 'venta.confirmada')).toHaveLength(1);
    const leido = await e.db.runTransaction((tx) => leerReciboPedido(tx, T, { pedidoId: 'ped-1', ventaId: ID, ventaUnidaId: UUID(1) }));
    expect(leido).toMatchObject({ unido: true, numero: 'A-000001' });
  });

  it('rechaza unión doble, inexistente, anulada, que no coincide y de WhatsApp', async () => {
    const e = await conVenta();
    await unir(e, UUID(1));
    const motivo = (m: string) => ({ ok: false, error: 'venta-no-unible', motivo: m });
    expect(await unir(e, UUID(1), 'ped-2')).toEqual(motivo('ya-unida'));
    expect(await unir(e, UUID(99))).toEqual(motivo('inexistente'));
    expect(await unir(e, 'x/y')).toEqual(motivo('inexistente'));
    await venderP1(e, 2);
    expect(await unir(e, UUID(2), 'ped-2', [{ productoId: 'p1', cantidad: 2 }])).toEqual(motivo('no-coincide'));
    await solicitarAnulacion(e.deps, T, caj, UUID(2), 'error');
    await aprobarAnulacion(e.deps, T, sup, UUID(2), 'aprobada');
    expect(await unir(e, UUID(2), 'ped-2')).toEqual(motivo('anulada'));
    await vender(e, pedido({ pedidoId: 'ped-w' }));
    expect(await unir(e, ID, 'ped-2')).toEqual(motivo('no-coincide'));
  });
});

describe('anulación desde el pedido', () => {
  it('venta propia: sin turno, evento con origen y pedido, una sola vez', async () => {
    const e = crearEntorno();
    await vender(e);
    const ref = { pedidoId: 'ped-1', ventaId: ID };
    expect(await anular(e, ref)).toEqual({ numero: 'A-000001', unido: false });
    expect(await anular(e, ref)).toEqual({ numero: 'A-000001', unido: false });
    expect(ventaDe(e, ID)).toMatchObject({ estado: 'anulada', anuladaEnMs: AHORA });
    const ev = eventos(e, 'venta.anulada');
    expect(ev).toHaveLength(1);
    expect(validarEvento(ev[0]).ok).toBe(true);
    expect(ev[0]?.['datos']).toMatchObject({ origen: 'whatsapp', pedidoId: 'ped-1', reembolsos: [{ medio: 'qr', moneda: 'BOB', monto: 14000 }] });
  });

  it('pedido sin recibo: null', async () => {
    const e = crearEntorno();
    expect(await anular(e, { pedidoId: 'ped-1', ventaId: ID })).toBeNull();
    expect(await e.db.runTransaction((tx) => leerReciboPedido(tx, T, { pedidoId: 'ped-1', ventaId: ID }))).toBeNull();
  });

  it('pedido unido: la venta de caja queda igual que antes de unirla', async () => {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    const antes = e.db.dato(`tenants/${T}/ventas/${UUID(1)}`);
    await unir(e, UUID(1));
    expect(await anular(e, { pedidoId: 'ped-1', ventaId: ID, ventaUnidaId: UUID(1) })).toEqual({ numero: 'A-000001', unido: true });
    expect(e.db.dato(`tenants/${T}/ventas/${UUID(1)}`)).toEqual(antes);
    expect(eventos(e, 'venta.anulada')).toHaveLength(0);
    expect(stock(e, 'tienda', 'p1')).toBe(9);
  });

  it('desde el panel no se solicita ni se aprueba la anulación de una venta de WhatsApp', async () => {
    const e = crearEntorno();
    await abrir(e);
    await vender(e);
    expect(await codigo(solicitarAnulacion(e.deps, T, sup, ID, 'x'))).toBe('anulacion-en-novuchat');
    expect(await codigo(solicitarAnulacion(e.deps, T, caj, ID, 'x'))).toBe('anulacion-en-novuchat');
    expect(await codigo(aprobarAnulacion(e.deps, T, sup, ID, 'x'))).toBe('anulacion-en-novuchat');
  });

  it('una venta de caja unida se anula en caja como siempre', async () => {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    await unir(e, UUID(1));
    await solicitarAnulacion(e.deps, T, caj, UUID(1), 'error');
    await aprobarAnulacion(e.deps, T, sup, UUID(1), 'aprobada');
    expect(stock(e, 'tienda', 'p1')).toBe(10);
    expect(ventaDe(e, UUID(1))).toMatchObject({ estado: 'anulada', pedidoUnido: { pedidoId: 'ped-1' } });
    expect(eventos(e, 'venta.anulada')[0]?.['datos']).not.toHaveProperty('origen');
  });
});

describe('reportes con ventas de WhatsApp', () => {
  it('cuentan como venta, pero lo cobrado va aparte de la caja', async () => {
    const e = crearEntorno();
    await abrir(e);
    await venderP1(e, 1);
    const soloCaja = entradaPeriodo(e);
    const antes = resumirPeriodo(soloCaja);
    const medios = csvReporteMedios(reporteMedios(soloCaja));
    expect(antes.porMoneda['BOB']).not.toHaveProperty('whatsapp');
    expect(medios).not.toContain('WhatsApp');

    await vender(e);
    const r = resumirPeriodo(entradaPeriodo(e)).porMoneda['BOB'];
    expect(r?.vendido.total).toBe(21000);
    expect(r?.cobradoPorMedio).toEqual(antes.porMoneda['BOB']?.cobradoPorMedio);
    expect(r?.whatsapp).toEqual({ efectivo: 0, qr: 14000, transferencia: 0 });
    const rm = reporteMedios(entradaPeriodo(e));
    expect(csvReporteMedios(rm)).toContain('qr (WhatsApp),BOB,140.00');
    expect(csvReporteMedios(rm).startsWith(medios)).toBe(true);
    expect(rm.totales['BOB']?.cobrado).toBe(21000);

    await anular(e, { pedidoId: 'ped-1', ventaId: ID });
    const despues = resumirPeriodo(entradaPeriodo(e)).porMoneda['BOB'];
    expect(despues?.neto).toBe(7000);
    expect(despues?.cobradoPorMedio).toEqual(antes.porMoneda['BOB']?.cobradoPorMedio);
    expect(despues?.whatsapp).toEqual({ efectivo: 0, qr: 0, transferencia: 0 });
  });

  it('el CSV de ventas y el respaldo rotulan la venta de WhatsApp', async () => {
    const e = crearEntorno();
    await vender(e);
    expect(csvVentas([ventaDe(e, ID)])).toContain('QR registrado por whatsapp 140.00');
    const hojas = armarRespaldoPos({
      comercial: COMERCIAL_REFERENCIA, ventas: e.db.coleccion(`tenants/${T}/ventas`), turnos: [], anulaciones: [], movimientos: [], creditos: [], cobros: [],
    }).hojas;
    expect(hojas[0]?.filas[1]?.slice(2, 6)).toEqual(['WhatsApp', 'WhatsApp', 'WhatsApp', 'WhatsApp']);
  });
});
