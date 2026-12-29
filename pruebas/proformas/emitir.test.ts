import { calcular, emitirProforma, guardarCuentas, leerOpciones, leerProforma, rutaProforma } from '@novutienda/proformas';
import { cargarManual } from '@novutienda/nucleo';
import { beforeEach, describe, expect, it } from 'vitest';
import { adm, caj, doc, sup, T, T2, UUID } from '../integracion/entorno.js';
import { CUENTAS, listo, pedido, topes, type EntornoProformas } from './ayudas.js';

let x: EntornoProformas;
beforeEach(async () => { x = await listo(); });

describe('emitir', () => {
  it('guarda la cotización completa con número, fecha, vencimiento, cuenta y negocio', async () => {
    topes(x.e, 1000);
    const { proforma, repetida } = await emitirProforma(x.deps, T, sup, pedido(1, {
      descuento: { tipo: 'porcentaje', bp: 1000 }, envio: 5000, entrega: { fecha: '2026-11-10', lugar: 'Depósito ficticio' },
    }));
    expect(repetida).toBe(false);
    expect(proforma).toMatchObject({
      numero: 1, tenantId: T, fecha: '2026-11-04', validezDias: 7, validaHasta: '2026-11-11', subtotal: 84_000, envio: 5000, total: 80_600,
      entrega: { fecha: '2026-11-10', lugar: 'Depósito ficticio' },
      cuenta: { id: 'cta-bob', titular: 'Titular Ficticio Uno', banco: 'Banco de Prueba', numero: '0000-1111-2222', moneda: 'BOB' },
      negocio: { nombre: 'Comercio Ficticio', nit: '1234567' }, emisor: { uid: 'u-sup', rol: 'sup' },
    });
    expect(proforma).not.toHaveProperty('huella');
    expect(await leerProforma(x.deps, T, adm, UUID(1))).toEqual(proforma);
  });
  it('un reintento devuelve la misma y otro contenido con el mismo identificador se rechaza', async () => {
    const a = await emitirProforma(x.deps, T, sup, pedido(1));
    const b = await emitirProforma(x.deps, T, sup, pedido(1));
    expect(b).toEqual({ proforma: a.proforma, repetida: true });
    await expect(emitirProforma(x.deps, T, sup, pedido(1, { validezDias: 8 }))).rejects.toMatchObject({ codigo: 'request-en-uso' });
    await expect(emitirProforma(x.deps, T, adm, pedido(1))).rejects.toMatchObject({ codigo: 'request-en-uso' });
  });
  it('un reintento la devuelve aunque las existencias hayan bajado; una nueva ya no se emite', async () => {
    const { proforma } = await emitirProforma(x.deps, T, sup, pedido(1));
    x.e.db.poner(`tenants/${T}/productos/lapiz`, { ...doc(x.e, T, 'productos/lapiz'), stockTotal: 1 });
    expect(await emitirProforma(x.deps, T, sup, pedido(1))).toEqual({ proforma, repetida: true });
    await expect(emitirProforma(x.deps, T, sup, pedido(2))).rejects.toMatchObject({ codigo: 'sin-existencias' });
  });
  it('emisiones simultáneas numeran sin huecos ni repetidos, y un rechazo no gasta número', async () => {
    await expect(emitirProforma(x.deps, T, sup, pedido(99, { cuentaId: 'cta-ars' }))).rejects.toMatchObject({ codigo: 'cuenta-inexistente' });
    const r = await Promise.all(Array.from({ length: 8 }, (_v, i) => emitirProforma(x.deps, T, sup, pedido(i + 1))));
    expect(r.map((p) => p.proforma.numero).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(x.e.db.reintentos).toBeGreaterThan(0);
  });
  it('queda congelada aunque cambien precio, tipo de cambio, cuenta y negocio', async () => {
    const { proforma } = await emitirProforma(x.deps, T, sup, pedido(1));
    const ruta = `tenants/${T}/productos/lapiz`;
    x.e.db.poner(ruta, { ...(x.e.db.dato(ruta) as object), nombre: 'Otro nombre', activo: false });
    x.e.reloj.ahora += 60_000;
    await cargarManual(x.e.almacen, { mercado: 'BO', valor: 7.5, fecha: '2026-11-04', actor: { uid: 'u-adm', rol: 'adm', proveedor: 'password' }, ahoraMs: x.e.reloj.ahora, confirmarSalto: true }, { tenantId: T });
    await guardarCuentas(x.deps, T, adm, [], 0);
    topes(x.e, 500);
    expect(await leerProforma(x.deps, T, sup, UUID(1))).toEqual(proforma);
  });
  it('la vista previa coincide con lo emitido', async () => {
    const p = pedido(1, { moneda: 'ARS', cuentaId: 'cta-ars', descuento: { tipo: 'monto', monto: 12_345 }, envio: 777 });
    const previa = await calcular(x.deps, T, sup, { moneda: p.moneda, lineas: p.lineas, descuento: { tipo: 'monto', monto: 12_345 }, envio: 777 });
    expect((await emitirProforma(x.deps, T, sup, p)).proforma).toMatchObject(previa);
  });
  it('si el total cambió desde que se vio, no emite ni gasta número', async () => {
    const { total } = await calcular(x.deps, T, sup, { moneda: 'BOB', lineas: pedido(1).lineas });
    x.e.reloj.ahora += 60_000;
    await cargarManual(x.e.almacen, { mercado: 'BO', valor: 7.5, fecha: '2026-11-04', actor: { uid: 'u-adm', rol: 'adm', proveedor: 'password' }, ahoraMs: x.e.reloj.ahora, confirmarSalto: true }, { tenantId: T });
    await expect(emitirProforma(x.deps, T, sup, pedido(1, { totalVisto: total }))).rejects.toMatchObject({ codigo: 'importes-cambiaron' });
    const nuevo = await calcular(x.deps, T, sup, { moneda: 'BOB', lineas: pedido(1).lineas });
    expect(nuevo.total).not.toBe(total);
    expect((await emitirProforma(x.deps, T, sup, pedido(1, { totalVisto: nuevo.total }))).proforma).toMatchObject({ numero: 1, total: nuevo.total });
  });
  it('la cuenta debe estar activa y ser de la moneda elegida', async () => {
    for (const cuentaId of ['cta-baja', 'cta-ars', 'no-existe']) await expect(emitirProforma(x.deps, T, sup, pedido(1, { cuentaId }))).rejects.toMatchObject({ codigo: 'cuenta-inexistente' });
  });
  it.each([
    ['validez 0', { validezDias: 0 }], ['validez 366', { validezDias: 366 }], ['validez con decimales', { validezDias: 1.5 }],
    ['cliente vacío', { cliente: { nombre: '  ' } }], ['correo inválido', { cliente: { nombre: 'X', correo: 'no-es-correo' } }],
    ['teléfono inválido', { ejecutivo: { nombre: 'X', celular: 'llamar' } }], ['entrega pasada', { entrega: { fecha: '2026-11-03' } }],
    ['entrega imposible', { entrega: { fecha: '2026-02-30' } }], ['identificador', { requestId: 'x' }],
  ])('rechaza %s', async (_n, extra) => {
    await expect(emitirProforma(x.deps, T, sup, pedido(1, extra))).rejects.toMatchObject({ codigo: 'entrada-invalida' });
  });
  it('los campos opcionales vacíos no se guardan', async () => {
    const { proforma } = await emitirProforma(x.deps, T, sup, pedido(1, { cliente: { nombre: 'Solo nombre', telefono: '', correo: ' ' }, entrega: { lugar: '' } }));
    expect(proforma.cliente).toEqual({ nombre: 'Solo nombre' });
    expect(proforma).not.toHaveProperty('entrega');
  });
  it('la validez cuenta días de calendario al cruzar el año', async () => {
    x.e.reloj.ahora = Date.UTC(2026, 11, 31, 3, 0, 0); // 30/12 a las 23:00 en La Paz
    await cargarManual(x.e.almacen, { mercado: 'BO', valor: 7, fecha: '2026-12-30', actor: { uid: 'u-adm', rol: 'adm', proveedor: 'password' }, ahoraMs: x.e.reloj.ahora }, { tenantId: T });
    expect((await emitirProforma(x.deps, T, sup, pedido(1, { validezDias: 5 }))).proforma).toMatchObject({ fecha: '2026-12-30', validaHasta: '2027-01-04' });
  });
});

describe('en dólares', () => {
  const usd = (n: number, mercado: string, cuentaId: string) => pedido(n, { moneda: 'USD', mercado, cuentaId });
  it('acepta una cuenta en dólares o en la moneda de ese país, y ninguna otra', async () => {
    expect((await emitirProforma(x.deps, T, sup, usd(1, 'BO', 'cta-usd'))).proforma).toMatchObject({ moneda: 'USD', mercado: 'BO', cotizacion: null, cuenta: { moneda: 'USD' } });
    expect((await emitirProforma(x.deps, T, sup, usd(2, 'BO', 'cta-bob'))).proforma.cuenta.moneda).toBe('BOB');
    expect((await emitirProforma(x.deps, T, sup, usd(3, 'AR', 'cta-ars'))).proforma.cuenta.moneda).toBe('ARS');
    for (const [m, c] of [['BO', 'cta-ars'], ['AR', 'cta-bob'], ['BO', 'cta-baja']] as const) await expect(emitirProforma(x.deps, T, sup, usd(4, m, c))).rejects.toMatchObject({ codigo: 'cuenta-inexistente' });
    await expect(emitirProforma(x.deps, T, sup, pedido(5, { cuentaId: 'cta-usd' }))).rejects.toMatchObject({ codigo: 'cuenta-inexistente' });
  });
  it('el mismo identificador con otro país es otra cotización', async () => {
    await emitirProforma(x.deps, T, sup, usd(1, 'BO', 'cta-usd'));
    await expect(emitirProforma(x.deps, T, sup, usd(1, 'AR', 'cta-usd'))).rejects.toMatchObject({ codigo: 'request-en-uso' });
  });
});

describe('precio cambiado por el administrador', () => {
  const lineas = [{ productoId: 'lapiz', cantidad: 2, precioUnitario: 6000 }, { productoId: 'celular', cantidad: 1 }];
  it('queda en la cotización y en la auditoría con el precio de lista, y no toca el producto', async () => {
    const antes = JSON.stringify(doc(x.e, T, 'productos/lapiz'));
    const { proforma } = await emitirProforma(x.deps, T, adm, pedido(1, { lineas }));
    expect(proforma).toMatchObject({ total: 82_000, emisor: { uid: 'u-adm', rol: 'adm' }, lineas: [{ precioUnitario: 6000, precioLista: 7000 }, { precioUnitario: 70_000 }] });
    expect(JSON.stringify(doc(x.e, T, 'productos/lapiz'))).toBe(antes);
    const aud = x.e.db.coleccion(`tenants/${T}/auditoria`).filter((a) => a.datos['accion'] === 'proformas.emitir');
    expect(aud[0]?.datos).toMatchObject({ uid: 'u-adm', resumenDespues: { preciosCambiados: [{ productoId: 'lapiz', lista: 7000, cotizado: 6000 }] } });
  });
  it('un reintento idéntico devuelve la misma; con otro precio se rechaza', async () => {
    const a = await emitirProforma(x.deps, T, adm, pedido(1, { lineas }));
    expect(await emitirProforma(x.deps, T, adm, pedido(1, { lineas }))).toEqual({ proforma: a.proforma, repetida: true });
    const otro = [{ productoId: 'lapiz', cantidad: 2, precioUnitario: 6001 }, { productoId: 'celular', cantidad: 1 }];
    await expect(emitirProforma(x.deps, T, adm, pedido(1, { lineas: otro }))).rejects.toMatchObject({ codigo: 'request-en-uso' });
  });
  it('si cambia el precio de lista entre calcular y emitir, vale el escrito y se guarda la lista vigente', async () => {
    const solo = [{ productoId: 'lapiz', cantidad: 2, precioUnitario: 6000 }];
    const { total } = await calcular(x.deps, T, adm, { moneda: 'BOB', lineas: solo });
    const ruta = `tenants/${T}/productos/lapiz`;
    x.e.db.poner(ruta, { ...(x.e.db.dato(ruta) as object), precioUSD: { bo: 2000, ar: 2000 } });
    const { proforma } = await emitirProforma(x.deps, T, adm, pedido(1, { lineas: solo, totalVisto: total }));
    expect(proforma).toMatchObject({ total: 12_000, lineas: [{ precioUnitario: 6000, precioLista: 14_000 }] });
  });
  it('el supervisor no puede emitirla y no gasta número', async () => {
    await expect(emitirProforma(x.deps, T, sup, pedido(1, { lineas }))).rejects.toMatchObject({ codigo: 'no-autorizado' });
    expect((await emitirProforma(x.deps, T, sup, pedido(2))).proforma.numero).toBe(1);
  });
});

describe('permisos y aislamiento', () => {
  it('el vendedor no puede ver opciones, calcular, emitir ni leer', async () => {
    const { proforma } = await emitirProforma(x.deps, T, sup, pedido(1));
    const intentos = [
      () => leerOpciones(x.deps, T, caj), () => calcular(x.deps, T, caj, pedido(2)), () => emitirProforma(x.deps, T, caj, pedido(2)),
      () => leerProforma(x.deps, T, caj, proforma.proformaId),
    ];
    for (const f of intentos) await expect((async () => f())()).rejects.toMatchObject({ codigo: 'no-autorizado' });
  });
  it('una cotización de otro comercio no existe para este', async () => {
    await emitirProforma(x.deps, T, sup, pedido(1));
    await expect(leerProforma(x.deps, T2, adm, UUID(1))).rejects.toMatchObject({ codigo: 'proforma-inexistente' });
    x.e.db.poner(rutaProforma(T2, UUID(1)), x.e.db.dato(rutaProforma(T, UUID(1))));
    await expect(leerProforma(x.deps, T2, adm, UUID(1))).rejects.toMatchObject({ codigo: 'proforma-inexistente' });
  });
  it('la auditoría no lleva datos del cliente ni de la cuenta', async () => {
    await emitirProforma(x.deps, T, sup, pedido(1));
    const aud = x.e.db.coleccion(`tenants/${T}/auditoria`).filter((a) => a.datos['accion'] === 'proformas.emitir');
    expect(aud).toHaveLength(1);
    const texto = JSON.stringify(aud);
    for (const dato of ['Cliente Ficticio', '70000001', 'cliente@ejemplo.test', ...CUENTAS.flatMap((c) => [c.titular, c.numero])]) expect(texto).not.toContain(dato);
  });
});
