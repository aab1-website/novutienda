import { aplicarDescuento, calcular, monedasOfrecidas } from '@novutienda/proformas';
import { beforeEach, describe, expect, it } from 'vitest';
import { adm, altaProducto, producto, sup, T } from '../integracion/entorno.js';
import { listo, topes, type EntornoProformas } from './ayudas.js';

let x: EntornoProformas;
beforeEach(async () => { x = await listo(); });
const lineas = [{ productoId: 'lapiz', cantidad: 2 }, { productoId: 'celular', cantidad: 1 }];

describe('cálculo de la cotización', () => {
  it('usa el precio vigente en bolivianos, con código y unidad por defecto', async () => {
    const c = await calcular(x.deps, T, sup, { moneda: 'BOB', lineas });
    expect(c).toMatchObject({ mercado: 'BO', moneda: 'BOB', subtotal: 84_000, total: 84_000 });
    expect(c.lineas[0]).toEqual({ productoId: 'lapiz', codigo: 'SKU-lapiz', nombre: 'Lápiz HB', unidad: 'Unidad', cantidad: 2, precioUnitario: 7000, total: 14_000 });
    expect(c).not.toHaveProperty('descuento');
    expect(c).not.toHaveProperty('envio');
  });
  it('en pesos argentinos usa el precio y el tipo de cambio de ese mercado', async () => {
    const c = await calcular(x.deps, T, sup, { moneda: 'ARS', lineas });
    expect(c).toMatchObject({ mercado: 'AR', moneda: 'ARS', subtotal: 12_000_000, total: 12_000_000 });
  });
  it('el descuento va sobre los productos y no toca el envío', async () => {
    const c = await calcular(x.deps, T, sup, { moneda: 'BOB', lineas, descuento: { tipo: 'porcentaje', bp: 1000 }, envio: 5000 });
    expect(c).toMatchObject({ subtotal: 84_000, descuento: { tipo: 'porcentaje', bp: 1000, monto: 8400 }, envio: 5000, total: 80_600 });
    const m = await calcular(x.deps, T, sup, { moneda: 'BOB', lineas, descuento: { tipo: 'monto', monto: 4000 }, envio: 0 });
    expect(m).toMatchObject({ descuento: { tipo: 'monto', monto: 4000 }, total: 80_000 });
    expect(m).not.toHaveProperty('envio');
  });
  it('respeta el tope de cada rol: el tope exacto pasa y un centavo más no', async () => {
    topes(x.e, 500, 1000);
    const con = (monto: number) => ({ moneda: 'BOB' as const, lineas, descuento: { tipo: 'monto' as const, monto } });
    expect((await calcular(x.deps, T, sup, con(4200))).total).toBe(79_800);
    await expect(calcular(x.deps, T, sup, con(4201))).rejects.toMatchObject({ codigo: 'descuento-excede-tope' });
    expect((await calcular(x.deps, T, adm, con(8400))).total).toBe(75_600);
    await expect(calcular(x.deps, T, sup, { moneda: 'BOB', lineas, descuento: { tipo: 'porcentaje', bp: 501 } })).rejects.toMatchObject({ codigo: 'descuento-excede-tope' });
  });
  it('un porcentaje igual al tope no se rechaza por el redondeo al centavo', () => {
    expect(aplicarDescuento(10_010, { tipo: 'porcentaje', bp: 500 }, 500)).toEqual({ tipo: 'porcentaje', bp: 500, monto: 501 });
  });
  it.each([
    ['cero', { tipo: 'monto', monto: 0 }], ['decimales', { tipo: 'monto', monto: 1.5 }], ['más que el subtotal', { tipo: 'monto', monto: 84_001 }],
    ['0 %', { tipo: 'porcentaje', bp: 0 }], ['más de 100 %', { tipo: 'porcentaje', bp: 10_001 }],
  ] as const)('rechaza un descuento inválido: %s', async (_n, descuento) => {
    await expect(calcular(x.deps, T, adm, { moneda: 'BOB', lineas, descuento })).rejects.toMatchObject({ codigo: 'entrada-invalida' });
  });
  it('no cotiza un producto agotado, y el rechazo no dice cuántas unidades hay', async () => {
    await altaProducto(x.e, T, producto('agotado'));
    await expect(calcular(x.deps, T, sup, { moneda: 'BOB', lineas: [{ productoId: 'agotado', cantidad: 1 }] })).rejects.toMatchObject({ codigo: 'sin-existencias', message: 'No hay existencias suficientes de «Producto agotado» para cotizar esa cantidad' });
  });
  it('el máximo es la suma de los almacenes: 10 en tienda y 5 en depósito permiten 15 y no 16', async () => {
    const con = (cantidad: number) => calcular(x.deps, T, adm, { moneda: 'BOB', lineas: [{ productoId: 'lapiz', cantidad }] });
    expect((await con(15)).total).toBe(105_000);
    await expect(con(16)).rejects.toMatchObject({ codigo: 'sin-existencias' });
  });
  it('un producto que no controla existencias se cotiza sin límite', async () => {
    const deps = { ...x.deps, catalogo: { leerProducto: () => Promise.resolve({ nombre: 'Servicio', activo: true, preciosBase: { BO: 10 } }) } };
    expect((await calcular(deps, T, sup, { moneda: 'BOB', lineas: [{ productoId: 'servicio', cantidad: 500 }] })).lineas[0]?.cantidad).toBe(500);
  });
  it('rechaza cantidades, listas, monedas y envíos inválidos', async () => {
    const con = (p: object) => calcular(x.deps, T, sup, { moneda: 'BOB', lineas, ...p });
    for (const cantidad of [0, -1, 1.5, 100_001]) await expect(con({ lineas: [{ productoId: 'lapiz', cantidad }] })).rejects.toMatchObject({ codigo: 'entrada-invalida' });
    await expect(con({ lineas: [] })).rejects.toMatchObject({ codigo: 'entrada-invalida' });
    await expect(con({ lineas: [lineas[0], lineas[0]] })).rejects.toThrow(/repetido/);
    await expect(con({ envio: -1 })).rejects.toMatchObject({ codigo: 'entrada-invalida' });
    await expect(con({ moneda: 'USD' })).rejects.toMatchObject({ codigo: 'moneda-no-ofrecida' });
    await expect(con({ lineas: [{ productoId: 'no-existe', cantidad: 1 }] })).rejects.toMatchObject({ codigo: 'producto-inexistente' });
  });
  it('rechaza un producto desactivado o sin precio en el mercado', async () => {
    const ruta = `tenants/${T}/productos/lapiz`;
    const d = x.e.db.dato(ruta) as Record<string, unknown>;
    x.e.db.poner(ruta, { ...d, activo: false });
    await expect(calcular(x.deps, T, sup, { moneda: 'BOB', lineas })).rejects.toMatchObject({ codigo: 'producto-inactivo' });
    const deps = { ...x.deps, catalogo: { leerProducto: () => Promise.resolve({ nombre: 'Sin precio', activo: true, preciosBase: {} }) } };
    await expect(calcular(deps, T, sup, { moneda: 'BOB', lineas })).rejects.toMatchObject({ codigo: 'sin-precio' });
  });
  it('ofrece solo las monedas que el comercio vende', () => {
    const c = x.deps.comercial;
    expect(monedasOfrecidas(c)).toEqual(['BOB', 'ARS']);
    expect(monedasOfrecidas({ ...c, mercados: c.mercados.filter((m) => m.monedaVenta === 'ARS') })).toEqual(['ARS']);
  });
});
