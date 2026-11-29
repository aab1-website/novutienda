// Tablero de inicio (Central, 29/11/2026): el puerto del coordinador (hosts del sitio y pendientes internos, D2) y la acción
// `consola.resumenInicio` (período validado, zona contrastada con la del tenant, alertas sin detalle técnico). Sin emulador.
import { describe, expect, it } from 'vitest';
import { resolverPeriodo, rangoDe } from '@novutienda/nucleo';
import { contarPendientes, hostsDelTenant, type FirestoreInicio } from '../../plataforma/coordinador/inicio.js';
import { accionesSistema, vistaAlerta } from '../../plataforma/funciones/servidor/llamadas/sistema.js';
import type { Contexto } from '../../plataforma/funciones/servidor/llamadas/marco.js';
import { COMERCIAL_TRES } from '../inventarios/entorno.js';

type Filtro = [string, string, unknown];
interface Doc { id: string; datos: Record<string, unknown> }

/** Firestore mínimo en memoria: `where` (==, >=, <), `orderBy`, `limit`, `count` y `get`. Registra las consultas de conteo. */
function firestoreFalso(colecciones: Record<string, Doc[]>, fallaEn?: string): FirestoreInicio & { conteos: string[] } {
  const conteos: string[] = [];
  const valor = (d: Record<string, unknown>, campo: string): unknown => campo.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], d);
  const consulta = (ruta: string, filtros: Filtro[], tope = Infinity): ReturnType<FirestoreInicio['collection']> => {
    const docs = (): Doc[] => (colecciones[ruta] ?? []).filter((d) => filtros.every(([c, op, v]) => {
      const x = valor(d.datos, c);
      if (op === '==') return x === v;
      const n = x instanceof Date ? x.getTime() : Number(x);
      const m = v instanceof Date ? v.getTime() : Number(v);
      return op === '>=' ? n >= m : n < m;
    })).slice(0, tope);
    return {
      where: (c: string, op: string, v: unknown) => consulta(ruta, [...filtros, [c, op, v]], tope),
      orderBy: () => consulta(ruta, filtros, tope),
      limit: (n: number) => consulta(ruta, filtros, n),
      get: async () => ({ docs: docs().map((d) => ({ id: d.id, data: () => d.datos })) }),
      count: () => ({
        get: async () => {
          if (fallaEn !== undefined && ruta.endsWith(fallaEn)) throw new Error('índice faltante');
          conteos.push(ruta.split('/').pop() ?? '');
          return { data: () => ({ count: docs().length }) };
        },
      }),
    } as never;
  };
  return { collection: (ruta: string) => consulta(ruta, []), conteos };
}

const T = 'tienda-uno';
const r = (col: string): string => `tenants/${T}/${col}`;
const DESDE = Date.UTC(2026, 10, 29, 4);
const HASTA = Date.UTC(2026, 10, 30, 4);

describe('hostsDelTenant', () => {
  it('solo los hosts del tenant, el dominio propio antes que el técnico de Firebase', async () => {
    const db = firestoreFalso({
      dominios: [
        { id: 'casa-x-stg.web.app', datos: { tenantId: T } },
        { id: 'tienda.ejemplo.com', datos: { tenantId: T } },
        { id: 'otra.ejemplo.com', datos: { tenantId: 'otro' } },
      ],
    });
    expect(await hostsDelTenant(db, T)).toEqual(['tienda.ejemplo.com', 'casa-x-stg.web.app']);
    expect(await hostsDelTenant(db, 'sin-dominio')).toEqual([]);
  });
});

describe('contarPendientes (D2)', () => {
  const datos = {
    [r('aprobaciones_descuento')]: [{ id: 'a1', datos: { estado: 'pendiente' } }, { id: 'a2', datos: { estado: 'aprobada' } }],
    [r('mermas')]: [{ id: 'm1', datos: { estado: 'solicitada' } }, { id: 'm2', datos: { estado: 'solicitada' } }, { id: 'm3', datos: { estado: 'aprobada' } }],
    [r('conteos')]: [{ id: 'c1', datos: { estado: 'abierto' } }],
    [r('recibos')]: [{ id: 'r1', datos: { envioWhatsapp: { estado: 'fallido' } } }, { id: 'r2', datos: { envioWhatsapp: { estado: 'enviado' } } }],
    [r('auditoria')]: [
      { id: 'x1', datos: { accion: 'inventarios.pedido-rechazado', en: new Date(DESDE + 1000) } },
      { id: 'x2', datos: { accion: 'inventarios.pedido-rechazado', en: new Date(DESDE - 1000) } }, // ayer: fuera del período
      { id: 'x3', datos: { accion: 'pos.venta', en: new Date(DESDE + 1000) } },
    ],
  };
  it('cuenta los estados abiertos y los rechazos del período', async () => {
    expect(await contarPendientes(firestoreFalso(datos), T, ['pos', 'inventarios', 'recibos'], { desdeMs: DESDE, hastaMs: HASTA }))
      .toEqual({ aprobaciones: 1, mermas: 2, conteos: 1, recibosFallidos: 1, pedidosRechazados: 1 });
  });
  it('un módulo apagado no se lee y da null', async () => {
    const db = firestoreFalso(datos);
    expect(await contarPendientes(db, T, ['pos'], { desdeMs: DESDE, hastaMs: HASTA }))
      .toEqual({ aprobaciones: 1, mermas: null, conteos: null, recibosFallidos: null, pedidosRechazados: null });
    expect(db.conteos).toEqual(['aprobaciones_descuento']);
  });
  it('una lectura que falla deja solo esa cifra en null y deja un aviso sin datos', async () => {
    const avisos: unknown[] = [];
    const p = await contarPendientes(firestoreFalso(datos, 'mermas'), T, ['pos', 'inventarios', 'recibos'], { desdeMs: DESDE, hastaMs: HASTA }, (m, d) => avisos.push([m, d]));
    expect(p.mermas).toBeNull();
    expect(avisos).toEqual([['conteo de pendientes fallido', { alerta: 'inicio', coleccion: 'mermas', codigo: 'desconocido' }]]);
    expect(p.conteos).toBe(1);
  });
});

describe('consola.resumenInicio', () => {
  const periodo = (zona: string) => {
    const p = resolverPeriodo({ tipo: 'hoy', ahoraMs: DESDE + 3_600_000, zona });
    if (!p.ok) throw new Error(p.error);
    return rangoDe(p.valor);
  };
  const contexto = (modulos: readonly string[] | undefined, db: FirestoreInicio): Contexto => ({
    tenantId: T,
    rol: 'sup',
    e: {
      firestore: db,
      comercialDelTenant: async () => COMERCIAL_TRES,
      modulosDelTenant: async () => modulos,
      almacenCotizaciones: { leer: async () => null, transaccion: async () => { throw new Error('sin escrituras'); } },
      ahora: () => DESDE,
    },
  }) as never;
  const ejecutar = async (c: Contexto, datos: unknown): Promise<unknown> => accionesSistema['resumenInicio']!.ejecutar(c, datos);

  it('rechaza un período mal formado y una zona que no es la del mercado principal', async () => {
    const db = firestoreFalso({});
    await expect(ejecutar(contexto([], db), { periodo: { desde: 'x', hasta: 'y', zona: 'America/La_Paz' } })).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(ejecutar(contexto([], db), { periodo: periodo('America/Argentina/Buenos_Aires') })).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(ejecutar(contexto([], db), { periodo: periodo('America/La_Paz'), extra: 1 })).rejects.toThrow();
  });
  it('junta tipo de cambio, sitio, alertas recientes y pendientes de los módulos encendidos', async () => {
    const db = firestoreFalso({
      dominios: [{ id: 'tienda.ejemplo.com', datos: { tenantId: T } }],
      [r('alertas')]: [{ id: 'cotizacion_vieja-BO', datos: { tipo: 'cotizacion_vieja', mercado: 'BO', detalle: 'interno', creadaEn: '2026-11-29T05:00:00.000Z' } }],
      [r('mermas')]: [{ id: 'm1', datos: { estado: 'solicitada' } }],
    });
    const salida = await ejecutar(contexto(['inventarios'], db), { periodo: periodo('America/La_Paz') });
    expect(salida).toEqual({
      cotizaciones: [{ mercado: 'BO', estado: 'sin_cotizacion' }, { mercado: 'AR', estado: 'sin_cotizacion' }],
      sitio: { hosts: ['tienda.ejemplo.com'] },
      alertas: [{ id: 'cotizacion_vieja-BO', tipo: 'cotizacion_vieja', mercado: 'BO', fecha: '2026-11-29T05:00:00.000Z' }],
      pendientes: { aprobaciones: null, mermas: 1, conteos: 0, recibosFallidos: null, pedidosRechazados: 0 },
    });
  });
  it('tenant sin módulos conocidos: rechaza (falla cerrado)', async () => {
    await expect(ejecutar(contexto(undefined, firestoreFalso({})), { periodo: periodo('America/La_Paz') })).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('vistaAlerta', () => {
  it('solo tipo, mercado y fecha: el detalle técnico y las fallas no salen', () => {
    const v = vistaAlerta('fallas_fuente-BO-2026', { tipo: 'fallas_fuente', mercado: 'BO', detalle: 'HTTP 500 en https://interno', fallas: ['x'], creadaEn: '2026-11-29T10:00:00.000Z' });
    expect(v).toEqual({ id: 'fallas_fuente-BO-2026', tipo: 'fallas_fuente', mercado: 'BO', fecha: '2026-11-29T10:00:00.000Z' });
  });
});
