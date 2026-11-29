// Reportes de Inventarios (`inventarios.reporte`) por el callable real (emulador): permisos, kardex con su invariante, operaciones y
// pedidos que cuadran con el resumen del período (I6), costos solo para el administrador, ocultamiento con un conteo abierto y garantías.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { periodoDeFechas, rangoDe } from '@novutienda/nucleo';
import { anularPedido, confirmarPedido } from '@novutienda/inventarios';
import { accion, crearUsuario, hayEmulador, herramientas, hoyLaPaz, sembrarTenant, uuid, type Herramientas, type Usuario } from './ayudas.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 90_000 });

const A = 'repinv-a';
type Obj = Record<string, unknown>;
const cuerpo = (r: { resultado?: unknown }): Obj => r.resultado as Obj;
const hoy = (): ReturnType<typeof rangoDe> => rangoDe(periodoDeFechas('hoy', hoyLaPaz(), hoyLaPaz(), 'America/La_Paz'));
const valor = (totalCentavos: number): Obj => ({ version: 1, estado: 'completo', mercado: 'BO', moneda: 'BOB', totalCentavos, lineas: [], lineasSinPrecio: 0 });
const enDias = (n: number): string => new Date(Date.parse(`${hoyLaPaz()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!hayEmulador)('reportes de inventario (emulador)', () => {
  let h: Herramientas;
  let adm: Usuario;
  let sup: Usuario;
  let caj: Usuario;
  const reporte = (u: Usuario, tipo: string, extra: Obj = {}) => accion('inventarios', 'reporte', { ...hoy(), tipo, ...extra }, u.token, A);
  const resumen = (u: Usuario) => accion('inventarios', 'resumenPeriodo', hoy(), u.token, A);

  beforeAll(async () => {
    h = herramientas();
    await sembrarTenant(h, A, {
      productos: [
        { id: 'lapiz', nombre: 'Lápiz HB', precioUSD: { bo: 10_000, ar: 11_000 }, tienda: 20 },
        { id: 'goma', nombre: 'Goma', precioUSD: { bo: 5_000, ar: 5_000 }, tienda: 1 },
      ],
    });
    await h.firestore.doc(`tenants/${A}/costos/lapiz`).set({ costoUSD: 5_000 });
    adm = await crearUsuario(h, { rol: 'adm', tenant: A });
    sup = await crearUsuario(h, { rol: 'sup', tenant: A });
    caj = await crearUsuario(h, { rol: 'caj', tenant: A });
    expect((await accion('inventarios', 'ingresar', { operacionId: uuid(), ubicacionId: 'tienda', lineas: [{ productoId: 'lapiz', cantidad: 4 }] }, adm.token, A)).status).toBe(200);
    await h.db.runTransaction((tx) => confirmarPedido(tx, { tenantId: A, pedidoId: 'p1', items: [{ productoId: 'lapiz', cantidad: 2 }] }));
    await h.db.runTransaction((tx) => confirmarPedido(tx, { tenantId: A, pedidoId: 'p2', items: [{ productoId: 'lapiz', cantidad: 1 }] }));
    await h.firestore.doc(`tenants/${A}/operaciones/nc-p1`).update({ valorLista: valor(14_000) });
    await h.firestore.doc(`tenants/${A}/operaciones/nc-p2`).update({ valorLista: valor(7_000) });
    await h.db.runTransaction((tx) => anularPedido(tx, { tenantId: A, pedidoId: 'p2' }));
    for (let i = 0; i < 2; i += 1) await h.db.runTransaction((tx) => confirmarPedido(tx, { tenantId: A, pedidoId: 'p3', items: [{ productoId: 'goma', cantidad: 5 }] }));
    // Un traspaso de 3 lápices de la tienda al depósito 2 (dos movimientos, 3 unidades).
    expect((await accion('inventarios', 'traspasar', { operacionId: uuid(), origenId: 'tienda', destinoId: 'deposito-2', lineas: [{ productoId: 'lapiz', cantidad: 3 }] }, adm.token, A)).status).toBe(200);
    // Dos unidades con serie vendidas: una vence en 10 días (por vencer) y otra en 90 (vigente).
    await h.firestore.doc(`tenants/${A}/unidades/lapiz__S1`).set({ productoId: 'lapiz', serie: 'S1', estado: 'vendida', ubicacionId: 'tienda', ventaRef: { tipo: 'venta', id: 'v1' }, garantiaHasta: enDias(10) });
    await h.firestore.doc(`tenants/${A}/unidades/lapiz__S2`).set({ productoId: 'lapiz', serie: 'S2', estado: 'vendida', ubicacionId: 'tienda', ventaRef: { tipo: 'pedido', id: 'p1' }, garantiaHasta: enDias(90) });
  });

  it('el cajero no pide reportes', async () => {
    expect((await reporte(caj, 'pedidos')).status).toBe(403);
  });

  it('kardex: saldo inicial, entradas, salidas, saldo final y coincidencia con lo guardado', async () => {
    const r = await reporte(adm, 'kardex', { productoId: 'lapiz' });
    expect(r.status).toBe(200);
    const u = (cuerpo(r)['ubicaciones'] as Obj[]).find((x) => x['ubicacionId'] === 'tienda');
    // Tienda: 20 sembrados + 4 ingresados − 2 − 1 + 1 de la anulación − 3 del traspaso = 19.
    expect(u).toMatchObject({ saldoInicial: 0, entradas: 25, salidas: 6, saldoFinal: 19, coincide: true });
    expect(cuerpo(r)['truncado']).toBe(false);
  });

  it('el kardex exige el producto', async () => {
    expect((await reporte(adm, 'kardex')).status).toBe(400);
  });

  it('operaciones de ingreso: valor a costo solo para el administrador y unidades iguales al resumen (I6)', async () => {
    const unidadesResumen = ((cuerpo(await resumen(adm))['movimientosPorTipo'] as Obj)['ingreso'] as Obj)['unidades'];
    const a = cuerpo(await reporte(adm, 'operaciones', { subtipo: 'ingreso' }));
    expect((a['totales'] as Obj)['unidades']).toBe(unidadesResumen);
    expect((a['totales'] as Obj)['valorNeto']).toMatchObject({ centavos: 20_000 });
    const s = cuerpo(await reporte(sup, 'operaciones', { subtipo: 'ingreso' }));
    expect((s['totales'] as Obj)['unidades']).toBe(unidadesResumen);
    expect(s['totales']).not.toHaveProperty('valorNeto');
    for (const f of s['filas'] as Obj[]) expect(f).not.toHaveProperty('valorCostoCentavos');
  });

  it('traspaso: las unidades del reporte son las del resumen (3, no 6) (I6)', async () => {
    const resumenT = ((cuerpo(await resumen(adm))['movimientosPorTipo'] as Obj)['traspaso'] as Obj)['unidades'];
    expect(resumenT).toBe(3);
    const r = cuerpo(await reporte(adm, 'operaciones', { subtipo: 'traspaso' }));
    expect((r['totales'] as Obj)['unidades']).toBe(resumenT);
    expect(r['filas'] as Obj[]).toHaveLength(2);
  });

  it('pedidos por estado: totales iguales a los del resumen y sin datos del cliente', async () => {
    const p = cuerpo(await reporte(sup, 'pedidos'));
    const w = cuerpo(await resumen(sup))['pedidosWhatsapp'] as Obj;
    const por = (p['porEstado'] as { estado: string; pedidos: number; unidades: number }[]);
    expect(por.map((x) => x.pedidos)).toEqual([w['confirmados'], w['anulados'], w['rechazados']]);
    expect(por[0]?.unidades).toBe(w['unidadesConfirmadas']);
    expect(por[1]?.unidades).toBe(w['unidadesAnuladas']);
    expect(p['aPrecioLista']).toEqual(w['aPrecioLista']);
    for (const f of p['filas'] as Obj[]) expect(Object.keys(f).sort()).toEqual(['estado', 'fechaMs', 'moneda', 'montoCentavos', 'parcial', 'pedidoId', 'unidades']);
  });

  it('garantías: la que vence en 10 días sale «por vencer» y la de 90, «vigente»', async () => {
    const g = cuerpo(await reporte(sup, 'garantias'));
    const filas = g['filas'] as Obj[];
    expect(filas.map((f) => [f['serie'], f['estado']])).toEqual([['S1', 'por vencer'], ['S2', 'vigente']]);
    expect(filas[0]).toMatchObject({ ventaRef: 'venta:v1', nombre: 'Lápiz HB' });
  });

  it('con un conteo abierto, el supervisor recibe null en valorización y quiebres; el administrador no', async () => {
    expect((await accion('inventarios', 'abrirConteo', { operacionId: uuid(), conteoId: 'conteo-repinv', ubicacionId: 'deposito-1' }, sup.token, A)).status).toBe(200);
    const vs = cuerpo(await reporte(sup, 'valorizacion'));
    expect(vs['existenciasOcultas']).toBe(true);
    for (const f of vs['filas'] as Obj[]) expect(f['stockTotal']).toBeNull();
    for (const t of vs['totalesPorMercado'] as Obj[]) expect(t['centavos']).toBeNull();
    expect(vs).not.toHaveProperty('totalCosto');
    const va = cuerpo(await reporte(adm, 'valorizacion'));
    expect(va['existenciasOcultas']).toBeUndefined();
    for (const f of va['filas'] as Obj[]) expect(f['stockTotal']).not.toBeNull();
    expect(va['totalCosto']).not.toBeNull();
    const qs = cuerpo(await reporte(sup, 'quiebres'));
    expect(qs['quiebres']).toBeNull();
    expect(qs['existenciasOcultas']).toBe(true);
    expect(Array.isArray(cuerpo(await reporte(adm, 'quiebres'))['quiebres'])).toBe(true);
    expect(cuerpo(await reporte(sup, 'garantias'))['conteo']).toMatchObject({ disponible: null });
    // Valorización: el almacén en conteo sale null en todas las filas (también en productos sin documento en él).
    for (const f of vs['filas'] as Obj[]) expect((f['porAlmacen'] as Obj)['deposito-1']).toBeNull();
    // Kardex: el almacén en conteo aparece siempre, con saldos null; el administrador ve los números.
    const ks = (cuerpo(await reporte(sup, 'kardex', { productoId: 'goma' }))['ubicaciones'] as Obj[]).find((x) => x['ubicacionId'] === 'deposito-1');
    expect(ks).toMatchObject({ saldoInicial: null, saldoFinal: null, coincide: null });
    const ka = (cuerpo(await reporte(adm, 'kardex', { productoId: 'goma' }))['ubicaciones'] as Obj[]).find((x) => x['ubicacionId'] === 'deposito-1');
    expect(ka).toBeUndefined(); // sin documento ni movimientos en ese almacén, el administrador no tiene nada que ver
    expect((cuerpo(await reporte(adm, 'kardex', { productoId: 'goma' }))['ubicaciones'] as Obj[]).find((x) => x['ubicacionId'] === 'tienda')).toMatchObject({ saldoFinal: 1 });
    // Rotación: stock y cobertura null para el supervisor.
    const rs = cuerpo(await reporte(sup, 'rotacion'));
    for (const f of rs['filas'] as Obj[]) expect([f['stock'], f['coberturaDias']]).toEqual([null, null]);
    expect((cuerpo(await reporte(adm, 'rotacion'))['filas'] as Obj[]).every((f) => f['stock'] !== null)).toBe(true);
  });
});
