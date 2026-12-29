// Tablero de inicio (Central, 29/11/2026): el puerto del coordinador (hosts del sitio y pendientes internos, D2) y la acción
// `consola.resumenInicio` (período validado, zona contrastada con la del tenant, alertas sin detalle técnico). Sin emulador.
import { afterEach, describe, expect, it } from 'vitest';
import { resolverPeriodo, rangoDe } from '@novutienda/nucleo';
import { contarPendientes, hostsDelTenant, proyectoDeLaInstancia, type FirestoreInicio } from '../../plataforma/coordinador/inicio.js';
import { accionesSistema, motivoExportable, vistaAlerta } from '../../plataforma/funciones/servidor/llamadas/sistema.js';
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
  it('el sitio por defecto del proyecto va al final aunque ordene antes (no es la tienda)', async () => {
    const db = firestoreFalso({
      dominios: [
        { id: 'casa-prod.firebaseapp.com', datos: { tenantId: T } },
        { id: 'casa-prod.web.app', datos: { tenantId: T } },
        { id: 'tienda-x.web.app', datos: { tenantId: T } },
        { id: 'tienda-x.firebaseapp.com', datos: { tenantId: T } },
      ],
    });
    expect(await hostsDelTenant(db, T, 'casa-prod')).toEqual(['tienda-x.web.app', 'tienda-x.firebaseapp.com', 'casa-prod.firebaseapp.com', 'casa-prod.web.app']);
    // Sin proyecto conocido no hay sitio por defecto que apartar: los `.web.app` primero.
    expect(await hostsDelTenant(db, T)).toEqual(['casa-prod.web.app', 'tienda-x.web.app', 'casa-prod.firebaseapp.com', 'tienda-x.firebaseapp.com']);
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

describe('registro del sistema: consola.auditoria (Central) y consola.registrarInicioSesion (D9)', () => {
  interface Consulta { filtros: [string, string, unknown][]; orden: string[]; tope: number }
  /** Firestore que registra la consulta de auditoría y devuelve `n` entradas. */
  function auditoriaFalsa(n: number): { db: unknown; ultima: () => Consulta } {
    let ultima: Consulta = { filtros: [], orden: [], tope: 0 };
    const q = (c: Consulta): unknown => ({
      where: (campo: string, op: string, v: unknown) => q({ ...c, filtros: [...c.filtros, [campo, op, v]] }),
      orderBy: (campo: string, dir: string) => q({ ...c, orden: [...c.orden, `${campo} ${dir}`] }),
      limit: (t: number) => q({ ...c, tope: t }),
      get: async () => {
        ultima = c;
        const docs = Array.from({ length: Math.min(n, c.tope) }, (_, i) => ({ id: `e${i}`, data: () => ({ uid: 'u1', rol: 'sup', accion: 'pos.venta', ruta: 'x', en: { toDate: () => new Date(DESDE + i) }, resumenAntes: { secreto: 1 } }) }));
        return { docs };
      },
    });
    return { db: { collection: () => q({ filtros: [], orden: [], tope: 0 }) }, ultima: () => ultima };
  }
  const ctx = (db: unknown, extra: Record<string, unknown> = {}): Contexto => ({ tenantId: T, rol: 'sup', sesion: { uid: 'u1' }, e: { firestore: db, ...extra } }) as never;
  const llamar = async (accion: string, c: Contexto, datos: unknown): Promise<unknown> => accionesSistema[accion]!.ejecutar(c, datos);

  it('con acción, la consulta es exacta por índice (accion ==, en desc), sin ventana en memoria; avisa truncado', async () => {
    const f = auditoriaFalsa(5);
    const r = (await llamar('auditoria', ctx(f.db), { accion: 'pos.venta', desde: DESDE, hasta: HASTA - 1, limite: 3 })) as { entradas: unknown[]; truncado: boolean };
    expect(f.ultima().filtros.map(([c, op]) => `${c} ${op}`)).toEqual(['accion ==', 'en >=', 'en <=']);
    expect(f.ultima().orden).toEqual(['en desc']);
    expect(f.ultima().tope).toBe(4);
    expect(r.entradas).toHaveLength(3);
    expect(r.truncado).toBe(true);
    expect(JSON.stringify(r)).not.toContain('secreto');
  });
  it('con acción y persona a la vez: consulta exacta por acción y la persona se filtra en esa ventana', async () => {
    const f = auditoriaFalsa(5);
    const r = (await llamar('auditoria', ctx(f.db), { accion: 'pos.venta', uid: 'u2' })) as { entradas: unknown[]; truncado: boolean };
    expect(f.ultima().filtros.map(([c, op]) => `${c} ${op}`)).toEqual(['accion ==']);
    expect(f.ultima().tope).toBe(1000);
    expect(r.entradas).toEqual([]);
  });
  it('rechaza un rango de más de 366 días', async () => {
    const f = auditoriaFalsa(0);
    await expect(llamar('auditoria', ctx(f.db), { desde: 0, hasta: 367 * 86_400_000 })).rejects.toMatchObject({ code: 'invalid-argument' });
  });
  it('el inicio de sesión escribe una entrada de auditoría sin IP ni correo; un token viejo o el tope no escriben', async () => {
    const creados: [string, Record<string, unknown>][] = [];
    const tx = { nuevoId: () => 'abc123', marcaTiempoServidor: () => 'AHORA', create: (ruta: string, d: Record<string, unknown>) => creados.push([ruta, d]) };
    const db = { runTransaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) };
    let usos = 0;
    const limiteInicioSesion = { intentar: async () => ({ permitido: ++usos <= 1 }) };
    const ahora = DESDE;
    const conToken = (authTime: number): Contexto => ({ tenantId: T, rol: 'sup', sesion: { uid: 'u1', claims: { auth_time: authTime } }, e: { db, limiteInicioSesion, ahora: () => ahora } }) as never;
    expect(await llamar('registrarInicioSesion', conToken(ahora / 1000 - 60), {})).toEqual({ ok: true, registrado: true });
    expect(creados).toEqual([[`tenants/${T}/auditoria/abc123`, { tenantId: T, uid: 'u1', rol: 'sup', accion: 'panel.inicio-sesion', ruta: 'panel', en: 'AHORA' }]]);
    expect(await llamar('registrarInicioSesion', conToken(ahora / 1000 - 60), {})).toEqual({ ok: true, registrado: false });
    expect(await llamar('registrarInicioSesion', conToken(ahora / 1000 - 3600), {})).toEqual({ ok: true, registrado: false });
    expect(creados).toHaveLength(1);
  });
});

describe('consola.exportarRespaldo (hoja de auditoría de la copia de seguridad, D8)', () => {
  const docs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, data: () => ({ uid: 'u1', rol: 'sup', accion: 'pos.venta', ruta: 'ventas/x', motivo: 'm', en: { toDate: () => new Date(DESDE + i) }, resumenAntes: { telefono: '7000' }, resumenDespues: { cliente: 'Ana' } }) }));
  function ctx(n: number, rol: 'adm' | 'sup' = 'adm', permitido = true) {
    const escritas: Record<string, unknown>[] = [];
    const tx = { nuevoId: () => 'aud1', marcaTiempoServidor: () => 'AHORA', create: (_r: string, d: Record<string, unknown>) => escritas.push(d) };
    const firestore = { collection: () => ({ select: () => ({ orderBy: () => ({ limit: (k: number) => ({ get: async () => ({ docs: docs(Math.min(n, k)) }) }) }) }) }) };
    const c = { tenantId: T, rol, sesion: { uid: 'u-adm' }, e: { firestore, ahora: () => DESDE, db: { runTransaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) }, limiteRespaldo: { intentar: async () => ({ permitido, reintentarEnSeg: 60 }) } } } as never as Contexto;
    return { c, escritas };
  }
  const llamar = async (c: Contexto): Promise<{ hojas: { nombre: string; filas: string[][] }[]; recortado: boolean }> => accionesSistema['exportarRespaldo']!.ejecutar(c, {}) as never;

  it('entrega la hoja «Auditoría» con la lista blanca y deja la descarga auditada', async () => {
    const { c, escritas } = ctx(3);
    const r = await llamar(c);
    expect(r.recortado).toBe(false);
    expect(r.hojas).toHaveLength(1);
    expect(r.hojas[0]?.nombre).toBe('Auditoría');
    expect(r.hojas[0]?.filas[0]).toEqual(['Fecha', 'Persona (id)', 'Rol', 'Acción', 'Ruta', 'Motivo']);
    expect(r.hojas[0]?.filas).toHaveLength(4);
    expect(JSON.stringify(r)).not.toMatch(/7000|Ana|resumen/);
    expect(escritas[0]).toMatchObject({ accion: 'sistema.respaldo-auditoria', uid: 'u-adm', rol: 'adm' });
  });
  it('el motivo sale recortado y sin teléfonos, documentos ni correos', () => {
    expect(motivoExportable('devolución de cliente, cel 7012 3456, correo ana.p@ejemplo.com')).toBe('devolución de cliente, cel [número], correo [correo]');
    expect(motivoExportable('caja rota 2')).toBe('caja rota 2');
    expect(motivoExportable('x'.repeat(300))).toHaveLength(200);
  });
  it('avisa el recorte; rechaza a quien no es administrador y respeta el tope por hora', async () => {
    expect((await llamar(ctx(20_001).c)).recortado).toBe(true);
    await expect(llamar(ctx(1, 'sup').c)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(llamar(ctx(1, 'adm', false).c)).rejects.toMatchObject({ code: 'resource-exhausted' });
  });
});

describe('consola.conciliar (diagnóstico en vivo, PR-13)', () => {
  /** Firestore con colecciones fijas; `limit` recorta como el real. */
  const fs = (cols: Record<string, { id: string; datos: Record<string, unknown> }[]>) => ({
    collection: (ruta: string) => {
      const docs = cols[ruta.split('/').pop() ?? ''] ?? [];
      const consulta = { limit: (n: number) => ({ get: async () => ({ docs: docs.slice(0, n).map((d) => ({ id: d.id, data: () => d.datos })) }) }) };
      return { select: () => consulta };
    },
  });
  const ctx = (db: unknown, permitido = true): Contexto =>
    ({ tenantId: T, rol: 'adm', sesion: { uid: 'u1' }, e: { firestore: db, ahora: () => DESDE, limiteConciliar: { intentar: async () => ({ permitido, reintentarEnSeg: 60 }) } } }) as never;
  const llamar = async (c: Contexto): Promise<unknown> => accionesSistema['conciliar']!.ejecutar(c, {});

  it('devuelve las diferencias del conciliador del coordinador, con lo revisado', async () => {
    const db = fs({
      ventas: [{ id: 'v1', datos: { estado: 'confirmada', lineas: [{ productoId: 'p', almacenId: 'tienda', cantidad: 1 }] } }],
      productos: [{ id: 'p', datos: { stockTotal: 0 } }],
    });
    const r = (await llamar(ctx(db))) as { completo: boolean; total: number; diferencias: { invariante: string; objeto: string }[]; revisados: Record<string, number> };
    expect(r.completo).toBe(true);
    expect(r.total).toBe(1);
    expect(r.diferencias[0]).toMatchObject({ invariante: 'I1', objeto: 'venta v1' });
    expect(r.revisados).toEqual({ ventas: 1, turnos: 0, movimientos: 0, productos: 1 });
  });
  it('de las ventas lee también el origen y el pedido (una venta por WhatsApp se concilia por su pedido)', async () => {
    const pedidos: string[][] = [];
    const db = { collection: () => ({ select: (...campos: string[]) => { pedidos.push(campos); return { limit: () => ({ get: async () => ({ docs: [] }) }) }; } }) };
    await llamar(ctx(db));
    expect(pedidos[0]).toEqual(expect.arrayContaining(['estado', 'lineas', 'turnoId', 'origen', 'pedidoId']));
  });
  it('si una colección pasa el tope, no concilia (datos cortados darían diferencias falsas)', async () => {
    const muchas = Array.from({ length: 5_001 }, (_, i) => ({ id: `m${i}`, datos: { operacionId: 'x', productoId: 'p', ubicacionId: 't', delta: 1 } }));
    const r = (await llamar(ctx(fs({ movimientos: muchas })))) as { completo: boolean; diferencias: unknown[] };
    expect(r).toMatchObject({ completo: false, total: 0 });
    expect(r.diferencias).toEqual([]);
  });
  it('respeta el tope por hora', async () => {
    await expect(llamar(ctx(fs({}), false))).rejects.toMatchObject({ code: 'resource-exhausted' });
  });
});

describe('proyectoDeLaInstancia', () => {
  const previo = { g: process.env['GCLOUD_PROJECT'], c: process.env['GOOGLE_CLOUD_PROJECT'] };
  const poner = (k: string, v: string | undefined): void => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  afterEach(() => { poner('GCLOUD_PROJECT', previo.g); poner('GOOGLE_CLOUD_PROJECT', previo.c); });

  it('usa GCLOUD_PROJECT si está definido', () => {
    poner('GCLOUD_PROJECT', 'uno'); poner('GOOGLE_CLOUD_PROJECT', 'dos');
    expect(proyectoDeLaInstancia()).toBe('uno');
  });
  it('cae en GOOGLE_CLOUD_PROJECT', () => {
    poner('GCLOUD_PROJECT', undefined); poner('GOOGLE_CLOUD_PROJECT', 'dos');
    expect(proyectoDeLaInstancia()).toBe('dos');
  });
  it("devuelve '' si ninguno está definido", () => {
    poner('GCLOUD_PROJECT', undefined); poner('GOOGLE_CLOUD_PROJECT', undefined);
    expect(proyectoDeLaInstancia()).toBe('');
  });
});
