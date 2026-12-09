// `tenants/{t}.urlSitio` (DC4): lo escribe el operador desde SITIOS_TENANT. Lógica pura con doble en memoria; sin red ni emulador.
import { describe, expect, it } from 'vitest';
import type { TransaccionIdentidad } from '@novutienda/nucleo';
import { fijarUrlSitio, type BaseDatosUrlSitio } from '../../plataforma/operador/url-sitio.js';
import { ejecutarUrlSitio } from '../../scripts/sitios-tenant.mjs';
import { DobleDb } from '../limites/doble-db.js';

const T = 'tienda-a';
const URL_A = 'https://tienda-a.ejemplo.test';

function montaje(doc: Record<string, unknown> | null = { plan: 'base', estado: 'activo' }) {
  const doble = new DobleDb();
  if (doc !== null) doble.poner(`tenants/${T}`, doc);
  const db: BaseDatosUrlSitio = {
    runTransaction: (fn) =>
      doble.runTransaction((tx: TransaccionIdentidad) =>
        fn({
          get: tx.get.bind(tx) as never,
          update: (ruta: string, datos: Record<string, unknown>) => tx.set(ruta, { ...(doble.dato(ruta) ?? {}), ...datos }),
          nuevoId: tx.nuevoId.bind(tx),
          create: tx.create.bind(tx),
          marcaTiempoServidor: tx.marcaTiempoServidor.bind(tx),
        } as never),
      ),
  };
  const correr = (extra: Partial<Parameters<typeof fijarUrlSitio>[0]> = {}) => fijarUrlSitio({ tenantId: T, url: URL_A, db, operador: 'script', aplicar: true, ...extra });
  return { doble, correr };
}

describe('fijarUrlSitio', () => {
  it('sin aplicar solo informa; con aplicar escribe solo el campo y audita sin la URL', async () => {
    const m = montaje();
    expect(await m.correr({ aplicar: false })).toEqual({ aplicado: false, diferencias: ['urlSitio: ausente -> se fija'] });
    expect(m.doble.dato(`tenants/${T}`)).toEqual({ plan: 'base', estado: 'activo' });
    expect(await m.correr()).toEqual({ aplicado: true, diferencias: ['urlSitio: ausente -> se fija'] });
    expect(m.doble.dato(`tenants/${T}`)).toEqual({ plan: 'base', estado: 'activo', urlSitio: URL_A });
    const auditoria = m.doble.coleccion(`tenants/${T}/auditoria`);
    expect(auditoria).toEqual([expect.objectContaining({ accion: 'tenant.url-sitio' })]);
    expect(JSON.stringify(auditoria)).not.toContain('ejemplo.test');
  });
  it('quita la barra final, es idempotente y reemplaza una distinta', async () => {
    const m = montaje();
    await m.correr({ url: `${URL_A}/` });
    expect(m.doble.dato(`tenants/${T}`)?.['urlSitio']).toBe(URL_A);
    expect(await m.correr()).toEqual({ aplicado: false, diferencias: [] });
    expect(await m.correr({ url: 'https://otra.ejemplo.test' })).toEqual({ aplicado: true, diferencias: ['urlSitio: distinta -> se reemplaza'] });
  });
  it('rechaza una URL inválida, un tenant inexistente, sin estado válido o de baja', async () => {
    for (const url of ['http://x.test', 'https://x.test/ruta', 'x.test', 'https://u@x.test']) {
      await expect(montaje().correr({ url }), url).rejects.toThrow(/https sin ruta/);
    }
    await expect(montaje(null).correr()).rejects.toThrow(/no existe/);
    await expect(montaje({ plan: 'base' }).correr()).rejects.toThrow(/estado válido/);
    await expect(montaje({ plan: 'base', estado: 'baja' }).correr()).rejects.toThrow(/de baja/);
    await expect(montaje().correr({ tenantId: 'A B' })).rejects.toThrow(/identificador/);
  });
});

describe('sitios-tenant.mjs url-sitio: validaciones antes de tocar nada', () => {
  const sitios = JSON.stringify([{ clave: 'a', tenant: T, sitio: 'tienda-a-stg', url: URL_A }]);
  it('uso inválido, clave inexistente y entorno incompleto (sin tocar Firestore)', async () => {
    expect((await ejecutarUrlSitio([], {})).codigo).toBe(2);
    expect((await ejecutarUrlSitio(['--clave', 'zz', '--proyecto', 'demo-pruebas', '--sitios', sitios], {})).codigo).toBe(1);
    expect((await ejecutarUrlSitio(['--clave', 'a', '--proyecto', 'demo-pruebas', '--sitios', sitios, '--aplicar', '--verificar'], {})).codigo).toBe(2);
    const sinEntorno = await ejecutarUrlSitio(['--clave', 'a', '--proyecto', 'demo-pruebas', '--sitios', sitios], {});
    expect(sinEntorno.codigo).toBe(1);
    expect(sinEntorno.error).toMatch(/GOOGLE_CLOUD_PROJECT/);
    // Producción exige además la confirmación explícita.
    const prod = await ejecutarUrlSitio(['--clave', 'a', '--proyecto', 'proyecto-prod', '--sitios', sitios], { NOVUTIENDA_AMBIENTE: 'produccion', GOOGLE_CLOUD_PROJECT: 'proyecto-prod', GCP_PROJECT_ID_PROD: 'proyecto-prod' });
    expect(prod.error).toMatch(/--confirmar-produccion/);
  });
});
