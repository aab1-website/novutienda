// D1 (29/11/2026): al confirmar un pedido de WhatsApp se congela el valor a precio de lista por línea y la cotización del
// momento en `operaciones/nc-{id}.valorLista`, sin cambiar el contrato con NovuChat y sin impedir nunca la confirmación.
import { beforeEach, describe, expect, it } from 'vitest';
import { calcularFirma } from '@novutienda/nucleo/servidor';
import { confirmarPedido, confirmarPedidoFirmado, valorarPedido } from './api.js';
import type { DobleDb } from './doble-db.js';
import { altaProducto, cargar, COMERCIAL_UN_MERCADO, contar, doc, nuevoEntorno, producto, T } from './entorno.js';

let db: DobleDb;
const pedir = (pedidoId: string, items: { productoId: string; cantidad: number }[]) =>
  db.runTransaction((tx) => confirmarPedido(tx, { tenantId: T, pedidoId, items }));
const cotizar = (valor: number): void =>
  db.poner(`tenants/${T}/cotizaciones/BO`, { cotizacionId: `BO-2026-11-04-${String(valor)}`, valor, fecha: '2026-11-04', fuente: 'BCB' });

beforeEach(async () => {
  db = await nuevoEntorno();
  cotizar(7);
  await altaProducto(db, producto('lapiz')); // 10,00 USD en BO
  await altaProducto(db, producto('goma', { precioUSD: { bo: 1005, ar: 1100 } })); // 10,05 USD en BO
  await altaProducto(db, producto('celular', { conSerie: true }));
  await cargar(db, 'lapiz', 'tienda', 5);
  await cargar(db, 'goma', 'tienda', 5);
  await cargar(db, 'celular', 'tienda', 2, ['SN-A', 'SN-B']);
});

describe('valor a precio de lista del pedido (D1)', () => {
  it('guarda precio por línea, total y la copia de la cotización en la operación', async () => {
    const r = await pedir('p1', [{ productoId: 'lapiz', cantidad: 2 }, { productoId: 'celular', cantidad: 1 }]);
    expect(r.ok).toBe(true);
    expect(doc(db, 'operaciones', 'nc-p1')?.['valorLista']).toEqual({
      version: 1,
      estado: 'completo',
      mercado: 'BO',
      moneda: 'BOB',
      cotizacion: expect.objectContaining({ cotizacionId: 'BO-2026-11-04-7', valor: 7, fuente: 'BCB' }),
      redondeo: expect.objectContaining({ tipo: expect.any(String) }),
      fuenteRedondeo: 'comercial',
      lineas: [
        { productoId: 'lapiz', cantidad: 2, precioUnitCentavos: 7000 },
        { productoId: 'celular', cantidad: 1, precioUnitCentavos: 7000 },
      ],
      totalCentavos: 21000,
      lineasSinPrecio: 0,
    });
  });

  it('suma las líneas repetidas del mismo producto en una sola', async () => {
    await pedir('p1', [{ productoId: 'lapiz', cantidad: 1 }, { productoId: 'lapiz', cantidad: 2 }]);
    const v = doc(db, 'operaciones', 'nc-p1')?.['valorLista'] as { lineas: unknown[]; totalCentavos: number };
    expect(v.lineas).toEqual([{ productoId: 'lapiz', cantidad: 3, precioUnitCentavos: 7000 }]);
    expect(v.totalCentavos).toBe(21000);
  });

  it('no va en los movimientos ni cambia la huella: el reintento idéntico devuelve lo mismo y no recalcula', async () => {
    await pedir('p1', [{ productoId: 'lapiz', cantidad: 2 }]);
    const antes = doc(db, 'operaciones', 'nc-p1')?.['valorLista'];
    expect(doc(db, 'movimientos', 'nc-p1__lapiz__tienda')?.['valorLista']).toBeUndefined();
    cotizar(8); // la cotización cambia después: el valor del pedido ya confirmado queda congelado
    const otra = await pedir('p1', [{ productoId: 'lapiz', cantidad: 2 }]);
    expect(otra).toMatchObject({ ok: true, repetida: true });
    expect(doc(db, 'operaciones', 'nc-p1')?.['valorLista']).toEqual(antes);
    expect(contar(db, 'movimientos')).toBe(4); // tres cargas y el pedido
  });

  it('sin cotización utilizable confirma igual y deja el valor «sin-valor» con su motivo', async () => {
    db.poner(`tenants/${T}/cotizaciones/BO`, undefined);
    const r = await pedir('p1', [{ productoId: 'lapiz', cantidad: 1 }]);
    expect(r.ok).toBe(true);
    expect(doc(db, 'existencias', 'lapiz__tienda')?.['cantidad']).toBe(4);
    expect(doc(db, 'operaciones', 'nc-p1')?.['valorLista']).toEqual({ version: 1, estado: 'sin-valor', motivo: 'sin-cotizacion' });
  });

  it('un rechazo por stock no escribe valor', async () => {
    const r = await pedir('p1', [{ productoId: 'lapiz', cantidad: 9 }]);
    expect(r.ok).toBe(false);
    expect(doc(db, 'operaciones', 'nc-p1')).toBeUndefined();
  });

  it('usa la política de redondeo efectiva inyectada (la del catálogo) en lugar de la de la configuración', async () => {
    const v = await db.runTransaction((tx) =>
      valorarPedido(tx, T, [{ productoId: 'goma', cantidad: 2 }], Date.parse('2026-11-04T12:00:00.000Z'), {
        redondeo: { BOB: { tipo: 'multiplo', multiplo: 5, modo: 'arriba' }, ARS: { tipo: 'multiplo', multiplo: 100, modo: 'cercano' } },
      }),
    );
    // 10,05 USD × 7 = 70,35 BOB → múltiplo de 5 hacia arriba = 75,00
    expect(v).toMatchObject({ estado: 'completo', fuenteRedondeo: 'efectiva', redondeo: { tipo: 'multiplo', multiplo: 5, modo: 'arriba' }, lineas: [{ productoId: 'goma', cantidad: 2, precioUnitCentavos: 7500 }], totalCentavos: 15000 });
  });

  it('un producto sin precio en el mercado deja el valor «parcial» y no suma esa línea', async () => {
    db.poner(`tenants/${T}/productos/lapiz`, { ...(doc(db, 'productos', 'lapiz') ?? {}), precioUSD: { bo: 0, ar: 1100 } });
    const v = await db.runTransaction((tx) =>
      valorarPedido(tx, T, [{ productoId: 'lapiz', cantidad: 1 }, { productoId: 'goma', cantidad: 1 }, { productoId: 'no-existe', cantidad: 1 }], Date.parse('2026-11-04T12:00:00.000Z')),
    );
    if (v.estado === 'sin-valor') throw new Error('se esperaba un valor');
    expect(v).toMatchObject({ estado: 'parcial', lineasSinPrecio: 2 });
    expect(v.lineas.map((l) => l.precioUnitCentavos === null)).toEqual([true, false, true]);
  });

  it('el endpoint firmado pasa la política de redondeo de su dependencia', async () => {
    const ahora = Date.parse('2026-11-04T12:00:00.000Z');
    const cuerpo = JSON.stringify({ pedidoId: 'pf', items: [{ productoId: 'goma', cantidad: 1 }], confirmadoEn: '2026-11-04T12:00:00Z' });
    const marcaTiempo = String(ahora);
    const firma = calcularFirma('secreto', marcaTiempo, cuerpo);
    const r = await confirmarPedidoFirmado(
      { db, secreto: 'secreto', ahora: () => ahora, redondeo: () => Promise.resolve({ BOB: { tipo: 'multiplo', multiplo: 5, modo: 'arriba' }, ARS: { tipo: 'multiplo', multiplo: 100, modo: 'cercano' } }) },
      { tenantId: T, marcaTiempo, firma, cuerpo },
    );
    expect(r.estado).toBe(200);
    expect(doc(db, 'operaciones', 'nc-pf')?.['valorLista']).toMatchObject({ totalCentavos: 7500 });
  });

  it('si el lector del redondeo efectivo falla, el pedido se confirma igual (200) con el valor «sin-redondeo»', async () => {
    const ahora = Date.parse('2026-11-04T12:00:00.000Z');
    const cuerpo = JSON.stringify({ pedidoId: 'pr', items: [{ productoId: 'goma', cantidad: 1 }], confirmadoEn: '2026-11-04T12:00:00Z' });
    const marcaTiempo = String(ahora);
    const r = await confirmarPedidoFirmado(
      { db, secreto: 'secreto', ahora: () => ahora, redondeo: () => Promise.reject(new Error('RedondeoInvalido')) },
      { tenantId: T, marcaTiempo, firma: calcularFirma('secreto', marcaTiempo, cuerpo), cuerpo },
    );
    expect(r.estado).toBe(200);
    expect(doc(db, 'existencias', 'goma__tienda')?.['cantidad']).toBe(4);
    expect(doc(db, 'operaciones', 'nc-pr')?.['valorLista']).toEqual({ version: 1, estado: 'sin-valor', motivo: 'sin-redondeo' });
  });

  it('sin configuración comercial válida del tenant confirma igual con «sin-configuracion»', async () => {
    db.poner(`tenants/${T}`, { estado: 'activo' });
    const v = await db.runTransaction((tx) => valorarPedido(tx, T, [{ productoId: 'lapiz', cantidad: 1 }], Date.parse('2026-11-04T12:00:00.000Z')));
    expect(v).toEqual({ version: 1, estado: 'sin-valor', motivo: 'sin-configuracion' });
  });

  it('un mercado sin tipo de cambio valoriza el precio base redondeado, sin cotización', async () => {
    db.poner(`tenants/${T}/productos/pe1`, { ...(doc(db, 'productos', 'lapiz') ?? {}), precioUSD: { pe: 1234 } });
    const v = await db.runTransaction((tx) =>
      valorarPedido(tx, T, [{ productoId: 'pe1', cantidad: 3 }], Date.parse('2026-11-04T12:00:00.000Z'), { comercial: COMERCIAL_UN_MERCADO }),
    );
    expect(v).toMatchObject({ estado: 'completo', mercado: 'PE', moneda: 'PEN', cotizacion: null, lineas: [{ productoId: 'pe1', cantidad: 3, precioUnitCentavos: 1234 }], totalCentavos: 3702 });
  });
});
