// Copia del catálogo staging -> producción (`plataforma/operador/catalogo.ts` y `scripts/copiar-catalogo.mjs`): dobles en memoria, sin red.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMERCIAL_LEGADO_TRES_MONEDAS, claveDePrecio, type TransaccionIdentidad } from '@novutienda/nucleo';
import {
  categoriasDeInforme, copiarCatalogo, esIdDePrueba, mapearMedio, mapearProducto, motivoDeOmision,
  type AlmacenCopia, type BaseDatosCatalogo, type Datos, type LectorOrigen, type TipoObjeto,
} from '../../plataforma/operador/catalogo.js';
import { copiarSinTokens, leerArgumentos, sinIdentificadores, validarEntornoCopia } from '../../scripts/copiar-catalogo.mjs';
import { DobleDb } from '../limites/doble-db.js';

const T = 'tienda-a';
const CLAVES = COMERCIAL_LEGADO_TRES_MONEDAS.mercados.map((m) => claveDePrecio(m.id));
const precio = (n = 1000): Record<string, number> => Object.fromEntries(CLAVES.map((k) => [k, n]));
const TENANT = { estado: 'activo', plan: 'base', modulos: {}, zonaHoraria: 'America/La_Paz', monedas: ['BOB', 'USD', 'ARS'] };

const producto = (extra: Record<string, unknown> = {}): Datos => ({
  nombre: 'Cable', categoria: 'cables', sku: 'CAB-1', marca: 'Marca', activo: true, publicado: true, conSerie: false,
  precioUSD: precio(), bajoMinimo: false, version: 7, stockTotal: 9, minimo: 2, costoUSD: 500, conMovimientos: true, ...extra,
});
const ficha = (slug: string, ids: string[]): Datos => ({ slug, descripcion: 'd', garantia: 'g', medios: ids.map((medioId) => ({ medioId, alt: 'a' })), seo: {}, estado: 'publicado' });
const medio = (id: string, productoId: string, extra: Record<string, unknown> = {}): Datos => ({
  id, productoId, tipo: 'foto', formatoOriginal: 'jpeg', bytesOriginal: 100, rutaOriginal: `tenants/${T}/privado/originales/${productoId}/${id}`, ancho: 1, alto: 1,
  versiones: [{ clase: 'imagen', lado: 640, formato: 'webp', ruta: `tenants/${T}/publico/medios/${productoId}/${'a'.repeat(32)}-imagen640.webp`, bytes: 10 }], creadoEn: 1, por: 'uid-de-staging', ...extra,
});

function origenDe(docs: Record<string, Datos>): LectorOrigen {
  return {
    leer: async (r) => docs[r],
    listar: async (c) => Object.entries(docs).filter(([r]) => r.startsWith(`${c}/`) && !r.slice(c.length + 1).includes('/')).map(([r, data]) => ({ id: r.slice(c.length + 1), data })),
  };
}
function almacenDe(origen: ReadonlySet<string>) {
  const destino = new Set<string>();
  const copias: string[] = [];
  const almacen: AlmacenCopia = {
    existeEnOrigen: async (_t: TipoObjeto, r) => origen.has(r),
    yaEnDestino: async (_t, r) => destino.has(r),
    copiar: async (_t, r) => {
      if (destino.has(r)) return 'ya-estaba';
      destino.add(r);
      copias.push(r);
      return 'copiado';
    },
  };
  return { almacen, destino, copias };
}
function baseDe(doble: DobleDb): BaseDatosCatalogo {
  return { runTransaction: (fn) => doble.runTransaction((tx: TransaccionIdentidad) => fn({ get: tx.get.bind(tx) as never, set: tx.set.bind(tx), create: tx.create.bind(tx), nuevoId: tx.nuevoId.bind(tx), marcaTiempoServidor: tx.marcaTiempoServidor.bind(tx) })) };
}

function escenario(extra: Record<string, Datos> = {}) {
  const obj = (p: string, m: string) => `tenants/${T}/privado/originales/${p}/${m}`;
  const pub = (p: string) => `tenants/${T}/publico/medios/${p}/${'a'.repeat(32)}-imagen640.webp`;
  const docs: Record<string, Datos> = {
    [`tenants/${T}`]: TENANT,
    [`tenants/${T}/productos/cable`]: producto(),
    [`tenants/${T}/productos/mouse`]: producto({ nombre: 'Mouse', sku: 'MOU-1', categoria: 'perifericos' }),
    [`tenants/${T}/productos/viejo`]: producto({ activo: false, sku: 'VIE-1' }),
    [`tenants/${T}/productos/cable-prueba`]: producto({ sku: 'PRU-1' }),
    [`tenants/${T}/productos/solo-bob`]: producto({ sku: 'BOB-1', precioUSD: { bo: 5 } }),
    [`tenants/${T}/fichasWeb/cable`]: ficha('cable', ['medio-cable-1']),
    [`tenants/${T}/fichasWeb/mouse`]: ficha('mouse', []),
    [`tenants/${T}/medios/medio-cable-1`]: medio('medio-cable-1', 'cable'),
    [`tenants/${T}/sitio/negocio`]: { categorias: { perifericos: { nombre: 'Periféricos', icono: 'mouse', orden: 0 }, cables: { nombre: 'Cables', icono: 'cable', orden: 1 }, otra: { nombre: 'Otra', icono: 'x', orden: 2 } }, telefono: 'no se copia' },
    [`tenants/${T}/ventas/v1`]: { total: 1 },
    ...extra,
  };
  const destino = new DobleDb();
  destino.poner(`tenants/${T}`, TENANT);
  const a = almacenDe(new Set([obj('cable', 'medio-cable-1'), pub('cable')]));
  const correr = (o: { aplicar: boolean; conExistencias?: boolean }) =>
    copiarCatalogo({ tenantId: T, origen: origenDe(docs), db: baseDe(destino), almacen: a.almacen, operador: 'op@example.com', conExistencias: o.conExistencias ?? false, aplicar: o.aplicar });
  return { destino, correr, almacen: a, docs };
}

describe('filtro', () => {
  it('detecta ids de prueba sin distinguir mayúsculas', () => {
    expect(esIdDePrueba('cable-Prueba-2')).toBe(true);
    expect(esIdDePrueba('cable')).toBe(false);
  });
  it('omite inactivos, de prueba, sin SKU, categoría inválida y precios que no coinciden con los mercados', () => {
    expect(motivoDeOmision('a', producto(), CLAVES)).toBeUndefined();
    expect(motivoDeOmision('a', producto({ activo: false }), CLAVES)).toBe('inactivo');
    expect(motivoDeOmision('prueba-1', producto(), CLAVES)).toBe('prueba');
    expect(motivoDeOmision('a', producto({ sku: '' }), CLAVES)).toBe('sin-sku');
    for (const sku of ['con espacio', '-empieza', 'a/b', 'ñandú', 'x'.repeat(41)]) expect(motivoDeOmision('a', producto({ sku }), CLAVES)).toBe('sin-sku');
    expect(motivoDeOmision('a', producto({ sku: 'A.b_c-1' }), CLAVES)).toBeUndefined();
    expect(motivoDeOmision('a', producto({ categoria: 'Con Espacios' }), CLAVES)).toBe('categoria-invalida');
    expect(motivoDeOmision('a', producto({ precioUSD: { bo: 1 } }), CLAVES)).toBe('precio-incompatible');
    expect(motivoDeOmision('a', producto({ precioUSD: { ...precio(), extra: 1 } }), CLAVES)).toBe('precio-incompatible');
    expect(motivoDeOmision('a', producto({ precioUSD: { ...precio(), [CLAVES[0] as string]: 1.5 } }), CLAVES)).toBe('precio-incompatible');
  });
});

describe('mapeo', () => {
  it('lista cerrada de campos, existencia inicial en 0 y versión 1', () => {
    const m = mapearProducto('cable', producto());
    expect(m.doc).toEqual({
      nombre: 'Cable', categoria: 'cables', sku: 'CAB-1', marca: 'Marca', activo: true, publicado: true, conSerie: false,
      precioUSD: precio(), bajoMinimo: true, version: 1, minimo: 2, stockTotal: 0,
    });
    expect('costoUSD' in m.doc || 'conMovimientos' in m.doc).toBe(false);
    expect(m.publica).toEqual({ productoId: 'cable', disponible: false, version: 1 });
  });
  it('un producto sin control de stock no recibe stockTotal y figura disponible', () => {
    const { stockTotal: _s, ...sin } = producto() as Record<string, unknown>;
    void _s;
    const m = mapearProducto('x', sin);
    expect('stockTotal' in m.doc).toBe(false);
    expect(m.publica).toMatchObject({ disponible: true });
  });
  it('con existencias suma las ubicaciones válidas y ignora las raras; con serie nunca copia stock', () => {
    const ex = [{ ubicacionId: 'tienda', cantidad: 3 }, { ubicacionId: 'deposito-1', cantidad: 4 }, { ubicacionId: 'otra', cantidad: 9 }, { ubicacionId: 'tienda', cantidad: -1 }];
    const m = mapearProducto('x', producto(), { existencias: ex });
    expect(m.doc).toMatchObject({ stockTotal: 7, bajoMinimo: false });
    expect(m.existencias).toHaveLength(2);
    expect(m.publica).toMatchObject({ disponible: true });
    expect(mapearProducto('x', producto({ conSerie: true }), { existencias: ex }).doc).toMatchObject({ stockTotal: 0, conSerie: true });
  });
  it('rechaza medios con rutas fuera de la carpeta del tenant', () => {
    expect(mapearMedio(T, 'm', medio('m', 'cable'), 'cable')).toMatchObject({ bytes: 100, doc: { por: 'operador:copia-catalogo' } });
    expect(mapearMedio(T, 'm', medio('m', 'cable', { rutaOriginal: 'tenants/otro/privado/originales/cable/m' }), 'cable')).toBeUndefined();
    expect(mapearMedio(T, 'm', medio('m', 'cable', { rutaOriginal: `tenants/${T}/privado/originales/../x` }), 'cable')).toBeUndefined();
    expect(mapearMedio(T, 'm', medio('m', 'otro'), 'cable')).toBeUndefined();
    expect(mapearMedio(T, 'm', medio('m', 'cable', { tipo: 'logo' }), 'cable')).toBeUndefined();
  });
  it('ordena las categorías por su orden y marca las sin definición', () => {
    const negocio = { categorias: { b: { nombre: 'B', icono: 'i', orden: 1 }, a: { nombre: 'A', icono: 'i', orden: 0, oculta: true } } };
    expect(categoriasDeInforme(new Set(['z', 'b', 'a']), negocio)).toEqual([
      { id: 'a', nombre: 'A', icono: 'i', oculta: true, orden: 0 }, { id: 'b', nombre: 'B', icono: 'i', orden: 1 }, { id: 'z' },
    ]);
  });
});

describe('copiarCatalogo', () => {
  it('el simulacro informa y no escribe nada (ni documentos ni objetos)', async () => {
    const e = escenario();
    const r = await e.correr({ aplicar: false });
    expect(r).toMatchObject({ aplicado: false, productos: { enOrigen: 5, aCopiar: 2, creados: 2, omitidos: { inactivo: 1, prueba: 1, 'precio-incompatible': 1 } }, fichas: { creadas: 2 }, medios: { creados: 1, objetosCopiados: 2 } });
    expect([...e.destino.docs.keys()]).toEqual([`tenants/${T}`]);
    expect(e.almacen.copias).toEqual([]);
  });

  it('aplica con la forma del módulo dueño y no copia lo que no debe', async () => {
    const e = escenario();
    const r = await e.correr({ aplicar: true });
    expect(r.productos).toMatchObject({ creados: 2, yaEstaban: 0 });
    expect(e.destino.dato(`tenants/${T}/productos/cable`)).toMatchObject({ stockTotal: 0, version: 1 });
    expect(e.destino.dato(`tenants/${T}/skus/CAB-1`)).toEqual({ productoId: 'cable' });
    expect(e.destino.dato(`tenants/${T}/existenciasPublicas/cable`)).toEqual({ productoId: 'cable', disponible: false, version: 1 });
    expect(e.destino.dato(`tenants/${T}/contadores/uso`)).toEqual({ productos: 2 });
    expect(e.destino.dato(`tenants/${T}/fichasWeb/cable`)).toMatchObject({ slug: 'cable', productoId: 'cable' });
    expect(e.destino.dato(`tenants/${T}/sitio/slugs`)).toEqual({ mapa: { cable: 'cable', mouse: 'mouse' } });
    expect(e.destino.dato(`tenants/${T}/medios/medio-cable-1`)).toMatchObject({ por: 'operador:copia-catalogo' });
    expect(e.destino.dato(`tenants/${T}/uso/medios`)).toEqual({ bytes: 100, productos: { cable: { fotos: 1, videos: 0 } } });
    expect(e.almacen.copias).toHaveLength(2);
    const claves = [...e.destino.docs.keys()].join(' ');
    expect(claves).not.toMatch(/ventas|negocio|publicado|costos|viejo|prueba|solo-bob/);
    expect(e.destino.coleccion(`tenants/${T}/auditoria`)).toEqual([
      expect.objectContaining({ accion: 'inventarios.producto-crear', uid: 'operador:op@example.com' }), expect.objectContaining({ accion: 'inventarios.producto-crear' }),
    ]);
    expect(r.categorias.map((c) => c.id)).toEqual(['perifericos', 'cables']);
  });

  it('es idempotente: la segunda pasada no escribe ni audita de nuevo', async () => {
    const e = escenario();
    await e.correr({ aplicar: true });
    const antes = new Map([...e.destino.docs].map(([k, v]) => [k, v.version]));
    const r = await e.correr({ aplicar: true });
    expect(r.productos).toMatchObject({ creados: 0, yaEstaban: 2 });
    expect(r.fichas).toMatchObject({ creadas: 0, yaEstaban: 2 });
    expect(r.medios).toMatchObject({ creados: 0, yaEstaban: 1, objetosCopiados: 0, objetosYaEstaban: 2 });
    expect(new Map([...e.destino.docs].map(([k, v]) => [k, v.version]))).toEqual(antes);
  });

  it('no pisa lo que producción ya cambió', async () => {
    const e = escenario();
    e.destino.poner(`tenants/${T}/productos/cable`, { ...producto(), nombre: 'Editado en producción', version: 3 });
    e.destino.poner(`tenants/${T}/skus/CAB-1`, { productoId: 'cable' });
    const r = await e.correr({ aplicar: true });
    expect(r.productos).toMatchObject({ creados: 1, yaEstaban: 1 });
    expect(e.destino.dato(`tenants/${T}/productos/cable`)).toMatchObject({ nombre: 'Editado en producción', version: 3 });
  });

  it('un SKU de otro producto en destino omite el producto; un slug ocupado omite solo la ficha', async () => {
    const e = escenario();
    e.destino.poner(`tenants/${T}/skus/MOU-1`, { productoId: 'otro' });
    e.destino.poner(`tenants/${T}/sitio/slugs`, { mapa: { cable: 'otro' } });
    const r = await e.correr({ aplicar: true });
    expect(r.productos.omitidos['sku-ocupado']).toBe(1);
    expect(e.destino.dato(`tenants/${T}/productos/mouse`)).toBeUndefined();
    expect(r.fichas.slugOcupado).toBe(1);
    expect(e.destino.dato(`tenants/${T}/fichasWeb/cable`)).toBeUndefined();
    expect(e.destino.dato(`tenants/${T}/productos/cable`)).toBeDefined();
  });

  it('un objeto que falta en el origen no se registra como medio y se cuenta', async () => {
    const e = escenario();
    const a = almacenDe(new Set());
    const r = await copiarCatalogo({ tenantId: T, origen: origenDe(e.docs), db: baseDe(e.destino), almacen: a.almacen, operador: '', conExistencias: false, aplicar: true });
    expect(r.medios).toMatchObject({ creados: 0, objetosFaltantesEnOrigen: 2 });
    expect(e.destino.dato(`tenants/${T}/medios/medio-cable-1`)).toBeUndefined();
    expect(e.destino.dato(`tenants/${T}/fichasWeb/cable`)).toBeDefined();
  });

  it('--con-existencias copia stock de productos sin serie y deja el de serie en 0', async () => {
    const e = escenario({
      [`tenants/${T}/existencias/cable__tienda`]: { productoId: 'cable', ubicacionId: 'tienda', cantidad: 5 },
      [`tenants/${T}/existencias/mouse__tienda`]: { productoId: 'mouse', ubicacionId: 'tienda', cantidad: 8 },
      [`tenants/${T}/productos/mouse`]: producto({ nombre: 'Mouse', sku: 'MOU-1', categoria: 'perifericos', conSerie: true }),
    });
    const r = await e.correr({ aplicar: true, conExistencias: true });
    expect(r.existencias).toEqual({ productosConStock: 1, conSerieSinStock: 1 });
    expect(e.destino.dato(`tenants/${T}/productos/cable`)).toMatchObject({ stockTotal: 5 });
    expect(e.destino.dato(`tenants/${T}/existencias/cable__tienda`)).toEqual({ productoId: 'cable', ubicacionId: 'tienda', cantidad: 5 });
    expect(e.destino.dato(`tenants/${T}/productos/mouse`)).toMatchObject({ stockTotal: 0 });
    expect(e.destino.dato(`tenants/${T}/existencias/mouse__tienda`)).toBeUndefined();
  });

  it('falla cerrado: tenant de destino inexistente y plan sin cupo', async () => {
    const e = escenario();
    const vacio = new DobleDb();
    await expect(copiarCatalogo({ tenantId: T, origen: origenDe(e.docs), db: baseDe(vacio), almacen: e.almacen.almacen, operador: '', conExistencias: false, aplicar: true })).rejects.toThrow(/destino no existe/);
    e.destino.poner(`tenants/${T}/contadores/uso`, { productos: 200 });
    await expect(e.correr({ aplicar: true })).rejects.toThrow(/no admite más productos/);
  });
});

describe('script: argumentos y entorno', () => {
  const ENV = {
    NOVUTIENDA_AMBIENTE: 'produccion', GOOGLE_CLOUD_PROJECT: 'proyecto-destino', GCP_PROJECT_ID_PROD: 'proyecto-destino', GCP_PROJECT_ID_STAGING: 'proyecto-origen',
    BUCKET_STAGING: 'b-o', MEDIOS_BUCKET_PUBLICO_STAGING: 'bp-o', BUCKET_PROD: 'b-d', MEDIOS_BUCKET_PUBLICO_PROD: 'bp-d',
  };
  const ok = (extra: Record<string, string | undefined> = {}, aplicar = false, confirmar = false) =>
    validarEntornoCopia({ proyectoArg: 'proyecto-destino', aplicar, confirmarProduccion: confirmar, env: { ...ENV, ...extra } });

  it('el simulacro no exige confirmación; aplicar sí', () => {
    expect(ok()).toMatchObject({ proyecto: 'proyecto-destino', origen: 'proyecto-origen', buckets: { destino: 'b-d' } });
    expect(() => ok({}, true, false)).toThrow(/--confirmar-produccion/);
    expect(ok({}, true, true).proyecto).toBe('proyecto-destino');
  });
  it('rechaza ambiente distinto de producción, destino que no es el de producción, origen igual al destino y buckets faltantes o repetidos', () => {
    expect(() => ok({ NOVUTIENDA_AMBIENTE: 'staging' })).toThrow(/produccion/);
    expect(() => ok({ GCP_PROJECT_ID_PROD: 'otro-proyecto' })).toThrow(/no es el de producción/);
    expect(() => ok({ GCP_PROJECT_ID_STAGING: 'proyecto-destino' })).toThrow(/mismo proyecto/);
    expect(() => ok({ GCP_PROJECT_ID_STAGING: undefined })).toThrow(/GCP_PROJECT_ID_STAGING/);
    expect(() => ok({ BUCKET_PROD: undefined })).toThrow(/BUCKET_PROD/);
    expect(() => ok({ BUCKET_PROD: 'b-o' })).toThrow(/coincide/);
    expect(() => ok({ FIRESTORE_EMULATOR_HOST: 'localhost:8080' })).toThrow(/emulador/);
  });
  it('los mensajes no nombran proyectos', () => {
    for (const mal of [{ GCP_PROJECT_ID_PROD: 'otro-proyecto' }, { GCP_PROJECT_ID_STAGING: 'proyecto-destino' }]) {
      expect(() => ok(mal)).toThrow();
      try {
        ok(mal);
      } catch (e) {
        expect(String(e)).not.toMatch(/proyecto-(destino|origen)|otro-proyecto/);
      }
    }
  });
  it('parsea argumentos y rechaza lo desconocido', () => {
    expect(leerArgumentos([T, '--proyecto', 'p-1234', '--con-existencias', '--aplicar', '--confirmar-produccion', '--informe', '/x'])).toMatchObject({
      tenant: T, conExistencias: true, aplicar: true, confirmarProduccion: true, informe: '/x',
    });
    expect(() => leerArgumentos([T, '--otra'])).toThrow(/uso/);
    expect(() => leerArgumentos([])).toThrow(/uso/);
    expect(() => leerArgumentos(['A B'])).toThrow(/identificador/);
  });
});

describe('guardia de producción en los scripts del alta', () => {
  // Sin --confirmar-produccion la guardia corta ANTES de importar Firebase: nada llega a la red.
  const ENV = { PATH: process.env['PATH'] ?? '', NOVUTIENDA_AMBIENTE: 'produccion', GOOGLE_CLOUD_PROJECT: 'proyecto-destino', GCP_PROJECT_ID_PROD: 'proyecto-destino' };
  const correr = (script: string, args: string[]) =>
    spawnSync(process.execPath, [resolve('scripts', script), ...args], { env: ENV, encoding: 'utf8', input: '{}', timeout: 30_000 });
  it.each([
    ['personal-tenant.mjs', ['tienda-a', '--proyecto', 'proyecto-destino', '--entrada', '/nada.json']],
    ['sembrar-negocio-sitio.mjs', ['tienda-a', '--proyecto', 'proyecto-destino']],
    ['plan-tenant.mjs', ['tienda-a', '--proyecto', 'proyecto-destino', '--plan', 'base']],
    ['copiar-catalogo.mjs', ['tienda-a', '--proyecto', 'proyecto-destino', '--aplicar']],
  ])('%s admite producción solo con --confirmar-produccion', (script, args) => {
    const r = correr(script, args);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/--confirmar-produccion/);
    expect(r.stderr).not.toMatch(/proyecto-destino|nunca opera/);
  });
  it('plan-tenant sigue rechazando el plan pruebas fuera de staging', () => {
    // La guardia de entorno exige confirmación primero; el rechazo del plan lo cubre plan-tenant.test.ts (`ambiente` distinto de staging).
    expect(correr('plan-tenant.mjs', ['tienda-a', '--proyecto', 'proyecto-destino', '--plan', 'pruebas']).status).toBe(1);
  });
});

describe('script: objetos y errores', () => {
  const destinoCon = (metadata: Record<string, unknown> | null | undefined) => {
    const llamadas: unknown[] = [];
    return { llamadas, archivo: { getMetadata: async () => [{ metadata }] as [{ metadata?: Record<string, unknown> | null }], setMetadata: async (m: unknown) => void llamadas.push(m) } };
  };
  it('quita firebaseStorageDownloadTokens del destino tras copiar', async () => {
    const d = destinoCon({ firebaseStorageDownloadTokens: 'secreto', otro: 'x' });
    let copiado = false;
    await copiarSinTokens({ copy: async () => void (copiado = true) }, d.archivo);
    expect(copiado).toBe(true);
    expect(d.llamadas).toEqual([{ metadata: { firebaseStorageDownloadTokens: null } }]);
  });
  it('no toca los metadatos si no hay tokens', async () => {
    for (const m of [{ otro: 'x' }, null, undefined]) {
      const d = destinoCon(m);
      await copiarSinTokens({ copy: async () => undefined }, d.archivo);
      expect(d.llamadas).toEqual([]);
    }
  });
  it('un error sin código sale genérico y el original queda en cause', async () => {
    const original = new Error('fallo en proyecto-secreto');
    const e = await sinIdentificadores(async () => { throw original; }).catch((x: unknown) => x as Error);
    expect(e.message).toBe('error de Firebase (desconocido)');
    expect(e.cause).toBe(original);
    const c = await sinIdentificadores(async () => { throw Object.assign(new Error('x proyecto-secreto'), { code: 'aborted' }); }).catch((x: unknown) => x as Error);
    expect(c.message).toBe('error de Firebase (aborted)');
  });
  it('los errores propios de la copia pasan tal cual', async () => {
    const e = await copiarCatalogo({ tenantId: 'A B', origen: origenDe({}), db: baseDe(new DobleDb()), almacen: almacenDe(new Set()).almacen, operador: '', conExistencias: false, aplicar: false }).then(() => new Error('no falló'), (x: unknown) => x as Error);
    expect(e.name).toBe('ErrorCopia');
    expect((await sinIdentificadores(async () => { throw e; }).catch((x: unknown) => x as Error)).message).toBe(e.message);
  });
});
