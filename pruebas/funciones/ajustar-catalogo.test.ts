// Ajuste del catálogo por el operador (`plataforma/operador/ajuste-catalogo.ts` y `scripts/ajustar-catalogo.mjs`): dobles en memoria, sin red.
import { describe, expect, it } from 'vitest';
import { validarEvento, type TransaccionIdentidad } from '@novutienda/nucleo';
import { ajustarCatalogo, esIdProducto, type BaseDatosAjuste, type Datos } from '../../plataforma/operador/ajuste-catalogo.js';
import { leerArgumentos, sinIdentificadores, validarEntornoAjuste } from '../../scripts/ajustar-catalogo.mjs';
import { DobleDb } from '../limites/doble-db.js';

const T = 'tienda-a';
const r = (resto: string): string => `tenants/${T}/${resto}`;
const AHORA = new Date('2026-12-03T12:00:00.000Z');

const producto = (extra: Record<string, unknown> = {}): Datos => ({ nombre: 'Cable', categoria: 'cables', sku: 'CAB-1', activo: true, publicado: true, version: 4, stockTotal: 3, ...extra });
const ficha = (titulo: string | undefined, extra: Record<string, unknown> = {}): Datos => ({
  slug: 's', descripcion: 'd', garantia: 'g', medios: [{ medioId: 'm1', alt: 'a' }], caracteristicas: [], estado: 'publicado', version: 2, productoId: 'x',
  seo: titulo === undefined ? { descripcion: 'desc' } : { titulo, descripcion: 'desc' }, ...extra,
});

function escenario() {
  const db = new DobleDb();
  db.poner(`tenants/${T}`, { estado: 'activo' });
  db.poner(r('productos/lavadora'), producto());
  db.poner(r('productos/telefono'), producto({ nombre: 'Teléfono', version: 9 }));
  db.poner(r('productos/viejo'), producto({ activo: false }));
  db.poner(r('productos/otro'), producto());
  db.poner(r('existenciasPublicas/lavadora'), { productoId: 'lavadora', disponible: true, version: 4 });
  db.poner(r('fichasWeb/lavadora'), ficha('Lavadora vieja'));
  db.poner(r('fichasWeb/telefono'), ficha('Teléfono viejo', { estado: 'borrador' }));
  db.poner(r('fichasWeb/otro'), ficha(''));
  db.poner(r('fichasWeb/sin-seo'), ficha(undefined));
  db.poner(r('fichasWeb/rota'), { slug: 'rota' });
  db.poner(r('sitio/estado'), { cambios: 5, ultimoCambioEn: 'antes', corteCatalogoEn: '2026-12-01T00:00:00.000Z', avisoSitio: { motivo: 'sin_fotos', en: 'x' } });
  const base: BaseDatosAjuste = {
    runTransaction: (fn) => db.runTransaction((tx: TransaccionIdentidad) => fn({ get: tx.get.bind(tx) as never, set: tx.set.bind(tx), create: tx.create.bind(tx), nuevoId: tx.nuevoId.bind(tx), marcaTiempoServidor: tx.marcaTiempoServidor.bind(tx) })),
    listarIds: async (c) => [...db.docs.keys()].filter((k) => k.startsWith(`${c}/`) && !k.slice(c.length + 1).includes('/')).map((k) => k.slice(c.length + 1)),
  };
  const correr = (o: { aplicar: boolean; inactivar?: string[]; vaciar?: boolean }) =>
    ajustarCatalogo({ tenantId: T, db: base, operador: 'Op@Example.com', inactivar: o.inactivar ?? ['lavadora', 'telefono', 'viejo', 'no-hay'], vaciarTitulosSeo: o.vaciar ?? true, aplicar: o.aplicar, ahora: () => AHORA });
  const fotografia = () => JSON.stringify([...db.docs].map(([k, v]) => [k, v.datos]));
  return { db, correr, fotografia };
}

describe('ajustarCatalogo', () => {
  it('simulacro: cuenta lo que haría y no escribe nada', async () => {
    const e = escenario();
    const antes = e.fotografia();
    const i = await e.correr({ aplicar: false });
    expect(i.aplicado).toBe(false);
    expect(i.productos).toEqual({ pedidos: 4, inactivados: 2, yaInactivos: 1, noExisten: 1 });
    expect(i.fichas).toEqual({ total: 5, vaciadas: 2, yaVacias: 1, invalidas: 2 });
    expect(e.fotografia()).toBe(antes);
  });

  it('aplicar: inactiva como Inventarios (producto, existencia pública, evento y auditoría)', async () => {
    const e = escenario();
    await e.correr({ aplicar: true, vaciar: false });
    expect(e.db.dato(r('productos/lavadora'))).toEqual({ ...producto(), activo: false, version: 5 });
    expect(e.db.dato(r('existenciasPublicas/lavadora'))).toEqual({ productoId: 'lavadora', disponible: false, version: 5 });
    expect(e.db.dato(r('existenciasPublicas/telefono'))).toEqual({ productoId: 'telefono', disponible: false, version: 10 });
    expect(e.db.dato(r('productos/viejo'))).toEqual(producto({ activo: false }));
    expect(e.db.dato(r('productos/otro'))).toEqual(producto());

    const eventos = e.db.coleccion(r('eventos'));
    expect(eventos).toHaveLength(2);
    for (const ev of eventos) {
      expect(ev['tipo']).toBe('producto.cambiado');
      expect(ev['origen']).toBe('inventarios');
      expect(ev['ocurridoEn']).toBe(AHORA.toISOString());
      const sobre: Record<string, unknown> = { ...ev };
      delete sobre['publicadoEn'];
      expect(validarEvento(sobre as never).ok).toBe(true);
    }
    expect(eventos.map((ev) => (ev['datos'] as Datos)['productoId']).sort()).toEqual(['lavadora', 'telefono']);

    const auditoria = e.db.coleccion(r('auditoria'));
    expect(auditoria).toHaveLength(2);
    for (const a of auditoria) {
      expect(a).toMatchObject({ accion: 'inventarios.producto-actualizar', uid: 'operador:op@example.com', rol: 'adm', resumenDespues: { campos: 'activo', activo: false } });
    }
  });

  it('aplicar: vacía el título como la consola (ficha, sitio/estado y auditoría ficha.guardar)', async () => {
    const e = escenario();
    const i = await e.correr({ aplicar: true, inactivar: [] });
    expect(i.fichas.vaciadas).toBe(2);
    expect(e.db.dato(r('fichasWeb/lavadora'))).toEqual({ ...ficha(''), version: 3, actualizadaEn: AHORA.toISOString(), por: 'operador:op@example.com' });
    expect((e.db.dato(r('fichasWeb/telefono'))?.['seo'] as Datos)['descripcion']).toBe('desc');
    expect(e.db.dato(r('fichasWeb/otro'))).toEqual(ficha(''));
    expect(e.db.dato(r('fichasWeb/rota'))).toEqual({ slug: 'rota' });
    expect(e.db.dato(r('sitio/estado'))).toEqual({ cambios: 7, ultimoCambioEn: AHORA.toISOString(), corteCatalogoEn: '2026-12-01T00:00:00.000Z', avisoSitio: { motivo: 'sin_fotos', en: 'x' } });
    const auditoria = e.db.coleccion(r('auditoria'));
    expect(auditoria).toHaveLength(2);
    for (const a of auditoria) expect(a).toMatchObject({ accion: 'ficha.guardar', uid: 'operador:op@example.com', resumenDespues: { campos: 'seo.titulo', medios: 1 } });
    expect(e.db.coleccion(r('eventos'))).toHaveLength(0);
  });

  it('es idempotente: una segunda corrida no escribe nada', async () => {
    const e = escenario();
    await e.correr({ aplicar: true });
    const despues = e.fotografia();
    const i = await e.correr({ aplicar: true });
    expect(i.productos).toMatchObject({ inactivados: 0, yaInactivos: 3 });
    expect(i.fichas).toMatchObject({ vaciadas: 0, yaVacias: 3, invalidas: 2 });
    expect(e.fotografia()).toBe(despues);
  });

  it('rechaza un tenant inexistente, ids inválidos o un ajuste vacío', async () => {
    const e = escenario();
    await expect(ajustarCatalogo({ tenantId: 'otro', db: { runTransaction: async (fn) => fn({ get: async () => ({ existe: false, data: () => undefined }) } as never), listarIds: async () => [] }, operador: '', inactivar: ['a1'], vaciarTitulosSeo: false, aplicar: false })).rejects.toThrow('el tenant no existe');
    await expect(e.correr({ aplicar: false, inactivar: ['../x'] })).rejects.toThrow('id de producto');
    await expect(e.correr({ aplicar: false, inactivar: [], vaciar: false })).rejects.toThrow('nada que ajustar');
    expect(esIdProducto('samsung-s26-ultra')).toBe(true);
    expect(esIdProducto('a/b')).toBe(false);
  });
});

describe('scripts/ajustar-catalogo.mjs', () => {
  it('lee los argumentos', () => {
    expect(leerArgumentos(['t', '--proyecto', 'p', '--inactivar', 'a1, b2,', '--inactivar', 'c3', '--vaciar-titulos-seo'])).toMatchObject({ tenant: 't', proyectoArg: 'p', inactivar: ['a1', 'b2', 'c3'], vaciarTitulosSeo: true, aplicar: false });
    expect(() => leerArgumentos(['t', '--proyecto', 'p'])).toThrow('--inactivar o --vaciar-titulos-seo');
    expect(() => leerArgumentos(['t', '--inactivar', '--aplicar'])).toThrow('uso:');
    expect(() => leerArgumentos(['t', '--vaciar-titulos-seo', '--confirmar-produccion'])).toThrow('solo acompaña');
    expect(() => leerArgumentos(['T!', '--vaciar-titulos-seo'])).toThrow('tenant');
  });

  it('producción: simulacro sin confirmar, aplicar solo con --confirmar-produccion', () => {
    const env = { NOVUTIENDA_AMBIENTE: 'produccion', GOOGLE_CLOUD_PROJECT: 'prod-abcde', GCP_PROJECT_ID_PROD: 'prod-abcde' };
    expect(validarEntornoAjuste({ proyectoArg: 'prod-abcde', aplicar: false, confirmarProduccion: false, env }).ambiente).toBe('produccion');
    expect(() => validarEntornoAjuste({ proyectoArg: 'prod-abcde', aplicar: true, confirmarProduccion: false, env })).toThrow('--confirmar-produccion');
    expect(validarEntornoAjuste({ proyectoArg: 'prod-abcde', aplicar: true, confirmarProduccion: true, env }).proyecto).toBe('prod-abcde');
    expect(() => validarEntornoAjuste({ proyectoArg: 'otro-abcde', aplicar: false, confirmarProduccion: false, env })).toThrow('no coincide');
    expect(() => validarEntornoAjuste({ proyectoArg: 'prod-abcde', aplicar: false, confirmarProduccion: false, env: { ...env, FIRESTORE_EMULATOR_HOST: 'x' } })).toThrow('emulador');
  });

  it('oculta los mensajes de Firebase (pueden traer el id del proyecto)', async () => {
    await expect(sinIdentificadores(async () => { throw Object.assign(new Error('proyecto prod-abcde'), { code: 7 }); })).rejects.toThrow('error de Firebase (7)');
  });
});
