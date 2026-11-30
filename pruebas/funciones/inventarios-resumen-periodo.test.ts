// Resumen del período de Inventarios para el Tablero (`inventarios.resumenPeriodo`) por el callable real (emulador): la zona del
// negocio, los pedidos de WhatsApp (rechazados una vez por pedido, la anulación con el valor de su confirmación), los costos solo
// para el administrador (D5) y las alertas ocultas a quien no es administrador mientras hay un conteo abierto.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { periodoDeFechas, rangoDe } from '@novutienda/nucleo';
import { anularPedido, confirmarPedido } from '@novutienda/inventarios';
import { accion, crearUsuario, hayEmulador, herramientas, hoyLaPaz, sembrarTenant, uuid, type Herramientas, type Usuario } from './ayudas.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 90_000 });

const A = 'resper-a';
type Obj = Record<string, unknown>;
const cuerpo = (r: { resultado?: unknown }): Obj => r.resultado as Obj;
const hoy = (): ReturnType<typeof rangoDe> => rangoDe(periodoDeFechas('hoy', hoyLaPaz(), hoyLaPaz(), 'America/La_Paz'));
/** El valor a precio de lista que escribe D1 al confirmar (PR #261); aquí se pone a mano para no depender de ese PR. */
const valor = (totalCentavos: number): Obj => ({ version: 1, estado: 'completo', mercado: 'BO', moneda: 'BOB', totalCentavos, lineas: [], lineasSinPrecio: 0 });

describe.skipIf(!hayEmulador)('inventarios: resumen del período (emulador)', () => {
  let h: Herramientas;
  let adm: Usuario;
  let sup: Usuario;
  let caj: Usuario;
  const resumen = (u: Usuario, datos: unknown = hoy()) => accion('inventarios', 'resumenPeriodo', datos, u.token, A);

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
    // Ingreso de 4 lápices a costo vigente 50,00.
    expect((await accion('inventarios', 'ingresar', { operacionId: uuid(), ubicacionId: 'tienda', lineas: [{ productoId: 'lapiz', cantidad: 4 }] }, adm.token, A)).status).toBe(200);
    // Pedidos: p1 y p2 confirmados (p2 luego anulado), p3 rechazado dos veces por falta de stock (cuenta una).
    await h.db.runTransaction((tx) => confirmarPedido(tx, { tenantId: A, pedidoId: 'p1', items: [{ productoId: 'lapiz', cantidad: 2 }] }));
    await h.db.runTransaction((tx) => confirmarPedido(tx, { tenantId: A, pedidoId: 'p2', items: [{ productoId: 'lapiz', cantidad: 1 }] }));
    await h.firestore.doc(`tenants/${A}/operaciones/nc-p1`).update({ valorLista: valor(14_000) });
    await h.firestore.doc(`tenants/${A}/operaciones/nc-p2`).update({ valorLista: valor(7_000) });
    await h.db.runTransaction((tx) => anularPedido(tx, { tenantId: A, pedidoId: 'p2' }));
    for (let i = 0; i < 2; i += 1) await h.db.runTransaction((tx) => confirmarPedido(tx, { tenantId: A, pedidoId: 'p3', items: [{ productoId: 'goma', cantidad: 5 }] }));
    await h.firestore.doc(`tenants/${A}/productos/goma`).update({ minimo: 3, bajoMinimo: true });
  });

  it('el cajero no pide el resumen', async () => {
    expect((await resumen(caj)).status).toBe(403);
  });

  it('rechaza un período con una zona que no es la del negocio', async () => {
    const r = await resumen(adm, { ...hoy(), zona: 'America/Argentina/Buenos_Aires' });
    expect(r.status).toBe(400);
    expect(r.error?.status).toBe('INVALID_ARGUMENT');
  });

  it('administrador: pedidos a precio de lista (la anulación resta el valor de su confirmación), rechazados por pedido e ingresos a costo', async () => {
    const r = await resumen(adm);
    expect(r.status).toBe(200);
    const c = cuerpo(r);
    expect(c['pedidosWhatsapp']).toMatchObject({
      confirmados: 2, anulados: 1, rechazados: 1, unidadesConfirmadas: 3, unidadesAnuladas: 1, unidadesNetas: 2, sinValor: 0,
      aPrecioLista: [{ moneda: 'BOB', confirmadoCentavos: 21_000, anuladoCentavos: 7_000, netoCentavos: 14_000 }],
    });
    // Sembrado: dos ingresos sin costo cargado (20 lápices y 1 goma); luego, 4 lápices a costo vigente 50,00.
    expect(c['ingresosMercaderia']).toMatchObject({ ingresos: 3, unidades: 25, valorCosto: { centavos: 20_000, unidadesSinCosto: 21 } });
    expect(c['alertas']).toMatchObject({ bajoMinimo: 1, criticos: [{ productoId: 'goma', stock: 1, minimo: 3 }] });
    expect(c['truncado']).toBe(false);
  });

  it('supervisor: sin costos; con un conteo abierto no recibe alertas de stock (el administrador sí)', async () => {
    const antes = cuerpo(await resumen(sup));
    expect(antes['ingresosMercaderia']).toEqual({ ingresos: 3, unidades: 25 });
    expect(antes['alertas']).not.toBeNull();
    expect((await accion('inventarios', 'abrirConteo', { operacionId: uuid(), conteoId: 'conteo-resper', ubicacionId: 'deposito-1' }, sup.token, A)).status).toBe(200);
    expect(cuerpo(await resumen(sup))['alertas']).toBeNull();
    expect(cuerpo(await resumen(adm))['alertas']).not.toBeNull();
  });

  it('un mismo usuario no puede pedir más de 30 resúmenes por minuto', async () => {
    const otro = await crearUsuario(h, { rol: 'sup', tenant: A });
    for (let i = 0; i < 30; i += 1) expect((await resumen(otro)).status).toBe(200);
    const r = await resumen(otro);
    expect(r.status).toBe(429);
    expect(r.error?.status).toBe('RESOURCE_EXHAUSTED');
  });
});
