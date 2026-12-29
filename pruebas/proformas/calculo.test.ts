import { aplicarDescuento, calcular, variantesOfrecidas } from '@novutienda/proformas';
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
    await altaProducto(x.e, T, producto('servicio', { controlaStock: false }));
    expect((await calcular(x.deps, T, sup, { moneda: 'BOB', lineas: [{ productoId: 'servicio', cantidad: 500 }] })).lineas[0]?.cantidad).toBe(500);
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
  it('ofrece las monedas en que el comercio vende y un dólar por cada mercado con precio base en dólares', () => {
    const c = x.deps.comercial;
    const claves = (y: typeof c) => variantesOfrecidas(y).map((v) => `${v.moneda}-${v.mercado}:${v.monedasCuenta.join('+')}`);
    expect(claves(c)).toEqual(['BOB-BO:BOB', 'ARS-AR:ARS', 'USD-BO:USD+BOB', 'USD-AR:USD+ARS']);
    expect(claves({ ...c, mercados: c.mercados.filter((m) => m.monedaVenta === 'ARS') })).toEqual(['ARS-AR:ARS', 'USD-AR:USD+ARS']);
    expect(claves({ ...c, mercados: c.mercados.slice(0, 1).map((m) => ({ ...m, monedaBase: 'BOB', tipoCambio: null })) })).toEqual(['BOB-BO:BOB']);
    const peru = { ...c.mercados[0], id: 'PE', nombre: 'Perú', monedaVenta: 'PEN' } as (typeof c.mercados)[number];
    expect(claves({ ...c, mercados: [peru] })).toEqual(['USD-PE:USD']);
  });
});

describe('dólares por país', () => {
  const preciosBase = { BO: 10.55, AR: 12.4 };
  const conPrecios = (precios: Readonly<Record<string, number>>) => ({ ...x.deps, catalogo: { leerProducto: () => Promise.resolve({ nombre: 'Ficticio', activo: true, preciosBase: precios }) } });
  const usd = (mercado?: string) => ({ moneda: 'USD' as const, ...(mercado !== undefined ? { mercado } : {}), lineas: [{ productoId: 'lapiz', cantidad: 3 }] });
  it('usa el precio en dólares de cada país, al centavo y sin tipo de cambio', async () => {
    expect(await calcular(conPrecios(preciosBase), T, sup, usd('BO'))).toMatchObject({ mercado: 'BO', moneda: 'USD', cotizacion: null, total: 3165 });
    expect(await calcular(conPrecios(preciosBase), T, sup, usd('AR'))).toMatchObject({ mercado: 'AR', moneda: 'USD', cotizacion: null, total: 3720 });
  });
  it('exige el país y rechaza uno que el comercio no tiene', async () => {
    for (const m of [undefined, 'PE']) await expect(calcular(x.deps, T, adm, usd(m))).rejects.toMatchObject({ codigo: 'moneda-no-ofrecida' });
    await expect(calcular(x.deps, T, adm, { ...usd('AR'), moneda: 'BOB' })).rejects.toMatchObject({ codigo: 'moneda-no-ofrecida' });
  });
  it('sin precio en ese país no se cotiza', async () => {
    for (const p of [{ BO: 10 }, { BO: 10, AR: 0 }]) await expect(calcular(conPrecios(p), T, sup, usd('AR'))).rejects.toMatchObject({ codigo: 'sin-precio' });
  });
});

describe('precio a discreción del administrador', () => {
  const con = (precioUnitario: number) => ({ moneda: 'BOB' as const, lineas: [{ productoId: 'lapiz', cantidad: 2, precioUnitario }, { productoId: 'celular', cantidad: 1 }] });
  it('más alto o más bajo, sin tope: recalcula todo y guarda el de lista', async () => {
    topes(x.e, 500, 0);
    const bajo = await calcular(x.deps, T, adm, con(1));
    expect(bajo).toMatchObject({ subtotal: 70_002, total: 70_002, lineas: [{ precioUnitario: 1, precioLista: 7000, total: 2 }, { precioUnitario: 70_000 }] });
    expect(bajo.lineas[1]).not.toHaveProperty('precioLista');
    expect((await calcular(x.deps, T, adm, con(9000))).total).toBe(88_000);
  });
  it('escribir el mismo precio de lista no cuenta como cambio', async () => {
    expect((await calcular(x.deps, T, adm, con(7000))).lineas[0]).not.toHaveProperty('precioLista');
  });
  it('el descuento se aplica sobre el precio cambiado', async () => {
    expect(await calcular(x.deps, T, adm, { ...con(5000), descuento: { tipo: 'porcentaje', bp: 1000 } })).toMatchObject({ subtotal: 80_000, descuento: { monto: 8000 }, total: 72_000 });
  });
  it('el supervisor no puede, aunque mande el mismo precio de lista', async () => {
    for (const n of [1, 7000]) await expect(calcular(x.deps, T, sup, con(n))).rejects.toMatchObject({ codigo: 'no-autorizado' });
  });
  it.each([0, -1, 1.5, Number.NaN, 100_000_000_001])('rechaza el precio %s', async (n) => {
    await expect(calcular(x.deps, T, adm, con(n))).rejects.toMatchObject({ codigo: 'entrada-invalida' });
  });
  it('permite cotizar un producto sin precio de lista, pero no uno sin existencias', async () => {
    const deps = { ...x.deps, catalogo: { leerProducto: () => Promise.resolve({ nombre: 'Sin precio', activo: true, preciosBase: {} }) } };
    expect((await calcular(deps, T, adm, { moneda: 'USD', mercado: 'AR', lineas: [{ productoId: 'lapiz', cantidad: 1, precioUnitario: 500 }] })).lineas[0]).toMatchObject({ precioUnitario: 500, precioLista: null });
    await expect(calcular(x.deps, T, adm, { moneda: 'BOB', lineas: [{ productoId: 'lapiz', cantidad: 16, precioUnitario: 500 }] })).rejects.toMatchObject({ codigo: 'sin-existencias' });
  });
});
