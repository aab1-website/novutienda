// Carga de stock por el operador (`plataforma/operador/stock.ts` y `scripts/stock-tenant.mjs`) con las operaciones reales de
// Inventarios y la base en memoria: sin red.
import { describe, expect, it } from 'vitest';
import { ajustar, ingresar } from './api.js';
import { cargarStock, idsDeOperacion, validarEntradaStock, type EntradaStock, type PuertosStock } from '../../plataforma/operador/stock.js';
import { leerArgumentos, validarEntornoStock } from '../../scripts/stock-tenant.mjs';
import { altaProducto, cargar, nuevoEntorno, producto, T } from './entorno.js';
import type { DobleDb } from './doble-db.js';

const puertos = { ajustar, ingresar } as unknown as PuertosStock;
const r = (resto: string): string => `tenants/${T}/${resto}`;
const stockTotal = (db: DobleDb, p: string): unknown => db.dato(r(`productos/${p}`))?.['stockTotal'];
const foto = (db: DobleDb): string => JSON.stringify([...db.docs].map(([k, v]) => [k, v.datos]));

async function mundo(): Promise<DobleDb> {
  const db = await nuevoEntorno();
  await altaProducto(db, producto('lapiz'));
  await altaProducto(db, producto('cuaderno'));
  await altaProducto(db, producto('celular', { conSerie: true }));
  await cargar(db, 'lapiz', 'tienda', 5);
  db.poner(r('costos/lapiz'), { costoUSD: 100 });
  return db;
}

const correr = (db: DobleDb, entrada: unknown, aplicar: boolean) =>
  cargarStock({ tenantId: T, db, puertos, operador: 'Op@Example.com', entrada, aplicar });

const lista: EntradaStock = {
  operaciones: [
    { tipo: 'ingreso', ubicacionId: 'deposito-1', referencia: 'lista-1', lineas: [{ productoId: 'lapiz', cantidad: 10 }, { productoId: 'cuaderno', cantidad: 4 }] },
    { tipo: 'ajuste', motivo: 'recuento', lineas: [{ productoId: 'lapiz', ubicacionId: 'tienda', delta: -2 }, { productoId: 'cuaderno', ubicacionId: 'deposito-1', delta: 1 }] },
  ],
};

describe('cargarStock', () => {
  it('simulacro: informa y no escribe nada', async () => {
    const db = await mundo();
    const antes = foto(db);
    const i = await correr(db, lista, false);
    expect(i.ok).toBe(true);
    expect(i.aplicado).toBe(false);
    expect(i.operaciones).toEqual({ total: 2, ok: 2, yaAplicadas: 0, fallidas: 0, noEjecutadas: 0 });
    expect(i.lineas).toBe(4);
    expect(i.lineasIngresoSinCosto).toBe(1); // cuaderno no tiene costo vigente
    expect(i.detalle[0]?.sinCosto).toEqual(['cuaderno']);
    expect(foto(db)).toBe(antes);
  });

  it('el ensayo ve el efecto de las operaciones anteriores (ingreso y luego ajuste del mismo producto)', async () => {
    const db = await mundo();
    const i = await correr(db, { operaciones: [
      { tipo: 'ingreso', ubicacionId: 'deposito-2', lineas: [{ productoId: 'cuaderno', cantidad: 3 }] },
      { tipo: 'ajuste', motivo: 'rotura', lineas: [{ productoId: 'cuaderno', ubicacionId: 'deposito-2', delta: -3 }] },
    ] }, false);
    expect(i.ok).toBe(true);
  });

  it('aplicar: ingreso y ajuste multilínea con movimientos y auditoría del operador', async () => {
    const db = await mundo();
    const i = await correr(db, lista, true);
    expect(i.ok).toBe(true);
    expect(i.operaciones.ok).toBe(2);
    expect(stockTotal(db, 'lapiz')).toBe(5 + 10 - 2);
    expect(stockTotal(db, 'cuaderno')).toBe(4 + 1);
    expect([...db.docs.keys()].filter((k) => k.startsWith(r('operaciones/opstock-')))).toHaveLength(2);
    expect(db.coleccion(r('movimientos')).length).toBeGreaterThanOrEqual(5);
    const aud = db.coleccion(r('auditoria')).filter((a) => a['datos']['uid'] === 'operador:op@example.com');
    expect(aud.length).toBeGreaterThanOrEqual(2);
    for (const a of aud) expect(a['datos']).toMatchObject({ rol: 'adm' });
    expect(i.detalle.map((d) => d.estado)).toEqual(['aplicada', 'aplicada']);
    expect(i.detalle[0]?.referencia).toBe('lista-1');
  });

  it('un negativo en el ensayo no deja escritura alguna, ni de las operaciones anteriores', async () => {
    const db = await mundo();
    const antes = foto(db);
    const entrada = { operaciones: [lista.operaciones[0], { tipo: 'ajuste', motivo: 'x', lineas: [{ productoId: 'lapiz', ubicacionId: 'tienda', delta: -99 }] }] };
    const i = await correr(db, entrada, true);
    expect(i.ok).toBe(false);
    expect(i.operaciones).toMatchObject({ fallidas: 1, ok: 1 });
    expect(i.detalle[1]?.estado).toBe('fallida');
    expect(foto(db)).toBe(antes);
  });

  it('producto inexistente: falla el ensayo y no se escribe nada', async () => {
    const db = await mundo();
    const antes = foto(db);
    const i = await correr(db, { operaciones: [{ tipo: 'ingreso', ubicacionId: 'tienda', lineas: [{ productoId: 'fantasma', cantidad: 1 }] }] }, true);
    expect(i.ok).toBe(false);
    expect(i.detalle[0]?.estado).toBe('fallida');
    expect(foto(db)).toBe(antes);
  });

  it('idempotencia: repetir la misma entrada sale «ya aplicada» y no duplica', async () => {
    const db = await mundo();
    await correr(db, lista, true);
    const despues = foto(db);
    const i = await correr(db, lista, true);
    expect(i.ok).toBe(true);
    expect(i.operaciones).toMatchObject({ ok: 0, yaAplicadas: 2 });
    expect(foto(db)).toBe(despues);
  });

  it('operaciones idénticas en la misma entrada: ids distintos y se aplican las dos', async () => {
    const db = await mundo();
    const igual = { tipo: 'ingreso', ubicacionId: 'tienda', lineas: [{ productoId: 'lapiz', cantidad: 2 }] } as const;
    const ids = idsDeOperacion([igual, igual]);
    expect(ids[0]).toMatch(/^opstock-[0-9a-f]{64}$/);
    expect(ids[1]).toBe(`${ids[0] as string}-2`);
    await correr(db, { operaciones: [igual, igual] }, true);
    expect(stockTotal(db, 'lapiz')).toBe(9);
  });

  it('el id no depende del orden de las líneas y la referencia sí lo cambia', () => {
    const a = { tipo: 'ingreso', ubicacionId: 'tienda', lineas: [{ productoId: 'aa', cantidad: 1 }, { productoId: 'bb', cantidad: 2 }] } as const;
    const b = { ...a, lineas: [a.lineas[1], a.lineas[0]] } as never;
    expect(idsDeOperacion([a])).toEqual(idsDeOperacion([b]));
    expect(idsDeOperacion([{ ...a, referencia: 'x' }])).not.toEqual(idsDeOperacion([a]));
  });

  it('tenant inexistente y entrada inválida se rechazan antes de tocar nada', async () => {
    const db = await mundo();
    await expect(cargarStock({ tenantId: 'otro', db, puertos, operador: 'o', entrada: lista, aplicar: false })).rejects.toThrow('el tenant no existe');
    await expect(correr(db, { operaciones: [] }, false)).rejects.toThrow('entre 1 y');
  });
});

describe('validarEntradaStock', () => {
  const ing = { tipo: 'ingreso', ubicacionId: 'tienda', lineas: [{ productoId: 'lapiz', cantidad: 1 }] };
  it.each([
    ['clave desconocida', { operaciones: [{ ...ing, extra: 1 }] }, 'clave desconocida'],
    ['clave raíz desconocida', { operaciones: [ing], otra: 1 }, 'clave desconocida'],
    ['cantidad decimal', { operaciones: [{ ...ing, lineas: [{ productoId: 'lapiz', cantidad: 1.5 }] }] }, 'entero positivo'],
    ['cantidad cero', { operaciones: [{ ...ing, lineas: [{ productoId: 'lapiz', cantidad: 0 }] }] }, 'entero positivo'],
    ['delta cero', { operaciones: [{ tipo: 'ajuste', motivo: 'm', lineas: [{ productoId: 'lapiz', ubicacionId: 'tienda', delta: 0 }] }] }, 'distinto de cero'],
    ['ajuste sin motivo', { operaciones: [{ tipo: 'ajuste', lineas: [{ productoId: 'lapiz', ubicacionId: 'tienda', delta: 1 }] }] }, 'motivo'],
    ['tipo desconocido', { operaciones: [{ ...ing, tipo: 'traspaso' }] }, 'tipo debe ser'],
    ['id de producto inválido', { operaciones: [{ ...ing, lineas: [{ productoId: 'Mal Id', cantidad: 1 }] }] }, 'productoId'],
  ])('rechaza %s', (_n, x, msg) => {
    expect(() => validarEntradaStock(x)).toThrow(msg);
  });
  it('acepta la forma válida', () => {
    expect(validarEntradaStock({ operaciones: [{ ...ing, referencia: 'r' }] }).operaciones).toHaveLength(1);
  });
});

describe('script stock-tenant', () => {
  it('argumentos', () => {
    expect(leerArgumentos(['t1', '--proyecto', 'p', '--entrada', 'e.json', '--aplicar']).aplicar).toBe(true);
    expect(() => leerArgumentos(['t1', '--proyecto', 'p'])).toThrow('--entrada');
    expect(() => leerArgumentos(['t1', '--entrada', 'e', '--confirmar-produccion'])).toThrow('solo acompaña');
    expect(() => leerArgumentos(['T 1', '--entrada', 'e'])).toThrow('identificador');
  });
  it('guardia de producción: aplicar exige confirmación y el proyecto debe coincidir', () => {
    const env = { NOVUTIENDA_AMBIENTE: 'produccion', GOOGLE_CLOUD_PROJECT: 'prod-abcde', GCP_PROJECT_ID_PROD: 'prod-abcde' };
    expect(validarEntornoStock({ proyectoArg: 'prod-abcde', aplicar: false, confirmarProduccion: false, env }).ambiente).toBe('produccion');
    expect(() => validarEntornoStock({ proyectoArg: 'prod-abcde', aplicar: true, confirmarProduccion: false, env })).toThrow('--confirmar-produccion');
    expect(validarEntornoStock({ proyectoArg: 'prod-abcde', aplicar: true, confirmarProduccion: true, env }).proyecto).toBe('prod-abcde');
    expect(() => validarEntornoStock({ proyectoArg: 'otro-abcde', aplicar: false, confirmarProduccion: false, env })).toThrow('no coincide');
  });
});
