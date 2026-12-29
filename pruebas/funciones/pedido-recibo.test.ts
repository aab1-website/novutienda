// Recibo por pedido de WhatsApp contra el emulador: API firmada, transacciones reales de Firestore, consulta real de ventas
// recientes, eventos por el disparador (recibos) y costo y conciliación sobre los documentos escritos. Comercio propio.
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crearPuertoReportesPos, idVentaDePedido, type FirestoreReportes } from '../../plataforma/coordinador/index.js';
import {
  accion, crearUsuario, esperar, firmar, hayEmulador, herramientas, http, sembrarTenant, unico, uuid, type Herramientas, type Usuario,
} from './ayudas.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

const sha256 = (t: string): string => createHash('sha256').update(t).digest('hex');
const secreto = process.env['NOVUCHAT_PEDIDOS_SECRETO'] ?? '';

describe.skipIf(!hayEmulador)('pedido de WhatsApp con recibo (emulador)', () => {
  let h: Herramientas;
  let caj: Usuario;
  let adm: Usuario;
  const casa = unico('recibo-casa').toLowerCase();
  const host = `${casa}.test`;
  const lapiz = unico('rec-lapiz').toLowerCase();
  const cable = unico('rec-cable').toLowerCase();
  const token = randomBytes(24).toString('hex');

  beforeAll(async () => {
    h = herramientas();
    await sembrarTenant(h, casa, {
      productos: [
        { id: lapiz, nombre: 'Lápiz', precioUSD: { bo: 1000, ar: 1000 }, tienda: 10 },
        { id: cable, nombre: 'Cable', precioUSD: { bo: 500, ar: 500 }, tienda: 1 },
      ],
    });
    await h.firestore.doc(`dominios/${host}`).set({ tenantId: casa });
    await h.firestore.doc(`novuchatTokens/${sha256(token)}`).set({ tenantId: casa, hash: sha256(token), activo: true });
    for (const [id, nombre] of [[lapiz, 'Lápiz'], [cable, 'Cable']] as const) {
      await h.firestore.doc(`tenants/${casa}/publicado/producto__${id}`).set({ id, slug: id, nombre, categoria: 'general', descripcion: '', garantia: '', medios: [] });
    }
    await h.firestore.doc(`tenants/${casa}/publicado/estado`).set({ version: 1, productos: [lapiz, cable] });
    caj = await crearUsuario(h, { rol: 'caj', tenant: casa });
    adm = await crearUsuario(h, { rol: 'adm', tenant: casa });
  });

  // El host no queda en el emulador compartido: un comercio con firma heredada y host impide asignar dominios a otros.
  afterAll(async () => {
    await h.firestore.doc(`dominios/${host}`).delete();
    await h.firestore.doc(`novuchatTokens/${sha256(token)}`).delete();
  });

  const enviar = (ruta: 'confirmar' | 'anular', cuerpo: object) => {
    const texto = JSON.stringify(cuerpo);
    const marca = String(Date.now());
    return http(`/api/novuchat/v1/pedidos/${ruta}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-host': host, 'x-marca-tiempo': marca, 'x-firma': firmar(secreto, marca, texto) },
      body: texto,
    });
  };
  const confirmar = (pedidoId: string, productoId: string, cantidad: number, precioCentavos: number, parecidas?: object) =>
    enviar('confirmar', {
      pedidoId, items: [{ productoId, cantidad }], confirmadoEn: new Date().toISOString(),
      venta: { formaPago: 'qr', moneda: 'BOB', precios: [{ productoId, precioCentavos }], totalCentavos: cantidad * precioCentavos, ...(parecidas === undefined ? {} : { parecidas }) },
    });
  const anular = (pedidoId: string) => enviar('anular', { pedidoId, anuladoEn: new Date().toISOString(), tenantId: casa });
  const leer = async (ruta: string) => (await h.firestore.doc(`tenants/${casa}/${ruta}`).get()).data();
  const stock = async (id: string) => (await leer(`existencias/${id}__tienda`))?.['cantidad'] as number;
  const precioDeCatalogo = async (id: string): Promise<number> => {
    const r = await http('/api/novuchat/v1/catalogo?mercado=BO', { headers: { authorization: `Bearer ${token}`, 'x-forwarded-host': host } });
    expect(r.status, r.texto).toBe(200);
    return (r.cuerpo as { items: { id: string; precioCentavos: number }[] }).items.find((i) => i.id === id)?.precioCentavos as number;
  };
  const estadoRecibo = (ventaId: string, estado: string) =>
    esperar(async () => { const r = await leer(`recibos/recibo-${ventaId}`); return r?.['estado'] === estado ? r : undefined; }, 60_000, `recibo ${estado}`);

  it('el precio del catálogo es el de lista de la venta; recibo por el disparador; reintento; anulación', async () => {
    const id = unico('PED');
    const precio = await precioDeCatalogo(lapiz);
    const r = await confirmar(id, lapiz, 2, precio);
    expect(r.status, r.texto).toBe(200);
    const ventaId = idVentaDePedido(casa, id);
    expect(r.cuerpo).toMatchObject({ ok: true, repetida: false, recibo: { ventaId, unido: false, formaPago: 'qr', moneda: 'BOB', totalCentavos: 2 * precio } });
    expect((await leer(`ventas/${ventaId}`))?.['lineas']).toMatchObject([{ precioUnitario: precio, precioLista: precio }]);
    expect((await confirmar(id, lapiz, 2, precio)).cuerpo).toMatchObject({ repetida: true, recibo: { ventaId } });
    expect(await stock(lapiz)).toBe(8);
    await estadoRecibo(ventaId, 'EMITIDO');

    // El administrador no la anula desde el panel.
    const desdePanel = await accion('pos', 'solicitarAnulacion', { ventaId, motivo: 'prueba' }, adm.token, casa);
    expect(desdePanel.error).toMatchObject({ status: 'FAILED_PRECONDITION', details: { codigo: 'anulacion-en-novuchat' } });

    const reportes = crearPuertoReportesPos(h.firestore as unknown as FirestoreReportes, async () => 'USD');
    expect((await reportes.costoDeOperaciones(casa, [ventaId]))[ventaId]).toMatchObject({ sinCosto: 2 });

    const a = await anular(id);
    expect(a.status, a.texto).toBe(200);
    expect(a.cuerpo).toMatchObject({ repetida: false, recibo: { unido: false } });
    await estadoRecibo(ventaId, 'ANULADO');
    expect((await anular(id)).cuerpo).toMatchObject({ repetida: true });
    expect(await stock(lapiz)).toBe(10);

    const c = await accion('consola', 'conciliar', {}, adm.token, casa);
    expect(c.status, JSON.stringify(c.error)).toBe(200);
    expect(c.resultado).toMatchObject({ completo: true, total: 0 });
  });

  it('la última unidad vendida en caja ofrece la unión; unir y anular no mueven inventario', async () => {
    const turnoId = uuid();
    expect((await accion('pos', 'abrirTurno', { turnoId, apertura: { BOB: 0 } }, caj.token, casa)).status).toBe(200);
    const precio = await precioDeCatalogo(cable);
    const ventaCaja = uuid();
    const v = await accion('pos', 'confirmarVenta', {
      requestId: ventaCaja, carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: cable, cantidad: 1 }] }, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: precio }],
    }, caj.token, casa);
    expect(v.status, JSON.stringify(v.error)).toBe(200);
    const totales = (await leer(`turnos/${turnoId}`))?.['totales'];

    const id = unico('PED');
    const q = await confirmar(id, cable, 1, precio);
    expect(q.status, q.texto).toBe(409);
    expect(q.cuerpo).toMatchObject({ error: 'venta-parecida', parecidas: [{ ventaId: ventaCaja }] });
    const u = await confirmar(id, cable, 1, precio, { unirA: ventaCaja });
    expect(u.cuerpo, u.texto).toMatchObject({ ok: true, recibo: { ventaId: ventaCaja, unido: true, formaPago: 'efectivo' } });
    expect((await confirmar(id, cable, 1, precio)).cuerpo).toMatchObject({ repetida: true, recibo: { unido: true } });
    expect((await anular(id)).cuerpo).toMatchObject({ ok: true, recibo: { unido: true } });
    expect((await leer(`ventas/${ventaCaja}`))?.['pedidoUnido']).toBeUndefined();
    expect([await stock(cable), (await leer(`turnos/${turnoId}`))?.['totales']]).toEqual([0, totales]);
    await accion('pos', 'cerrarTurno', { turnoId, contado: { BOB: precio } }, caj.token, casa);
  });

  it('con las marcas reales de Firestore, «ninguna» inmediata no repite la pregunta y ofrece solo lo vendido entre ambas llamadas', async () => {
    const turnoId = uuid();
    expect((await accion('pos', 'abrirTurno', { turnoId, apertura: { BOB: 0 } }, caj.token, casa)).status).toBe(200);
    const precio = await precioDeCatalogo(lapiz);
    const venderEnCaja = async (): Promise<string> => {
      const ventaId = uuid();
      const v = await accion('pos', 'confirmarVenta', {
        requestId: ventaId, carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: lapiz, cantidad: 1 }] }, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: precio }],
      }, caj.token, casa);
      expect(v.status, JSON.stringify(v.error)).toBe(200);
      return ventaId;
    };
    const ninguna = (q: { cuerpo: unknown }) => ({ ninguna: true, vistasHasta: (q.cuerpo as { vistasHasta: string }).vistasHasta });

    const primera = await venderEnCaja();
    const id = unico('PED');
    const q = await confirmar(id, lapiz, 1, precio);
    expect(q.cuerpo, q.texto).toMatchObject({ error: 'venta-parecida', parecidas: [{ ventaId: primera }] });
    const r = await confirmar(id, lapiz, 1, precio, ninguna(q));
    expect(r.cuerpo, r.texto).toMatchObject({ ok: true, recibo: { unido: false } });

    const otroId = unico('PED');
    const q2 = await confirmar(otroId, lapiz, 1, precio);
    expect(q2.status, q2.texto).toBe(409);
    const entremedio = await venderEnCaja();
    const q3 = await confirmar(otroId, lapiz, 1, precio, ninguna(q2));
    expect(q3.cuerpo, q3.texto).toMatchObject({ error: 'venta-parecida', totalParecidas: 1, parecidas: [{ ventaId: entremedio }] });
    const r2 = await confirmar(otroId, lapiz, 1, precio, ninguna(q3));
    expect(r2.cuerpo, r2.texto).toMatchObject({ ok: true, recibo: { unido: false } });
    await accion('pos', 'cerrarTurno', { turnoId, contado: { BOB: 2 * precio } }, caj.token, casa);
  });
});
