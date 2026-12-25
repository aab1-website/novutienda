// Marca del ingreso al panel (`GET /api/panel/v1/marca`), sin emulador: solo con UN comercio activo, sin revelar los demás.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BaseDatosIdentidad } from '@novutienda/nucleo';
import { configPosPorDefecto, guardarConfigPos } from '@novutienda/pos';
import { crearNombreDelNegocio } from '../../plataforma/coordinador/nombre-negocio.js';
import { crearEntorno } from '../../plataforma/funciones/servidor/entorno.js';
import { TTL_MARCA_FALLA_MS, TTL_MARCA_MS } from '../../plataforma/funciones/servidor/http/panel.js';
import { enrutar } from '../../plataforma/funciones/servidor/http/router.js';
import { hayEmulador, herramientas, http, TENANT_TODO_ENCENDIDO, unico } from './ayudas.js';

const LOGO = 'https://medios.test/logo.png';

function montar(estados: Record<string, string>) {
  const reloj = { t: 1_700_000_000_000 };
  const control = { falla: false, listados: 0, estados, logo: LOGO as string | null };
  const e = {
    ahora: () => reloj.t,
    firestore: {
      collection: () => ({
        where: (_campo: string, _op: string, admitidos: string[]) => ({
          limit: (n: number) => ({
            get: () => {
              control.listados += 1;
              const docs = Object.keys(control.estados).filter((id) => admitidos.includes(control.estados[id] ?? '')).slice(0, n).map((id) => ({ id, get: () => control.estados[id] }));
              return control.falla ? Promise.reject(new Error('caído')) : Promise.resolve({ docs });
            },
          }),
        }),
      }),
    },
    nombreDelNegocio: (t: string) => Promise.resolve(`Negocio ${t}`),
    logoDelNegocio: () => Promise.resolve(control.logo),
  } as never;
  const pedir = (metodo = 'GET') =>
    enrutar(e, { metodo, ruta: '/api/panel/v1/marca', url: '/api/panel/v1/marca', consulta: {}, cabeceras: {}, cuerpoCrudo: '', cuerpo: undefined, origen: 'o' }, {} as never);
  return { reloj, control, pedir };
}

describe('marca del ingreso al panel', () => {
  it('con un único comercio activo entrega solo nombre y logo', async () => {
    const r = await montar({ 'tienda-a': 'activo', 'tienda-b': 'baja' }).pedir();
    expect(r.status).toBe(200);
    expect(r.cuerpo).toEqual({ nombre: 'Negocio tienda-a', logo: LOGO });
  });
  it('con varios comercios (uno suspendido cuenta), con ninguno o con el único suspendido, no revela nada', async () => {
    for (const estados of [{ 'tienda-a': 'activo', 'tienda-b': 'activo' }, { 'tienda-a': 'activo', 'tienda-b': 'suspendido' }, { 'tienda-a': 'suspendido' }, {}]) expect((await montar(estados).pedir()).cuerpo).toEqual({ nombre: null, logo: null });
  });
  it('solo admite GET, sin leer nada', async () => {
    const m = montar({ 'tienda-a': 'activo' });
    expect((await m.pedir('POST')).status).toBe(405);
    expect(m.control.listados).toBe(0);
  });
  it('la caché acota las lecturas y vence', async () => {
    const m = montar({ 'tienda-a': 'activo' });
    await Promise.all([m.pedir(), m.pedir(), m.pedir()]);
    expect(m.control.listados).toBe(1);
    m.control.estados = { 'tienda-a': 'activo', 'tienda-b': 'activo' };
    m.reloj.t += TTL_MARCA_MS;
    expect((await m.pedir()).cuerpo).toEqual({ nombre: null, logo: null });
    expect(m.control.listados).toBe(2);
  });
  it('si Firestore falla responde 503 (el navegador conserva la que recuerda), y reintenta solo tras la espera corta', async () => {
    const m = montar({ 'tienda-a': 'activo' });
    m.control.falla = true;
    expect((await m.pedir()).status).toBe(503);
    m.control.falla = false;
    await m.pedir();
    expect(m.control.listados).toBe(1);
    m.reloj.t += TTL_MARCA_FALLA_MS;
    expect((await m.pedir()).cuerpo).toMatchObject({ logo: LOGO });
  });
  it('si faltó el logo vuelve a mirar tras la espera corta', async () => {
    const m = montar({ 'tienda-a': 'activo' });
    m.control.logo = null;
    expect((await m.pedir()).cuerpo).toEqual({ nombre: 'Negocio tienda-a', logo: null });
    m.control.logo = LOGO;
    m.reloj.t += TTL_MARCA_FALLA_MS;
    expect((await m.pedir()).cuerpo).toMatchObject({ logo: LOGO });
  });
  it('Hosting del panel lleva la ruta a la función antes de la regla general', () => {
    const f = JSON.parse(readFileSync('firebase.json', 'utf8')) as { hosting: { target: string; rewrites: { source: string; function?: { functionId: string } }[] }[] };
    const r = f.hosting.find((x) => x.target === 'panel')?.rewrites ?? [];
    expect(r.map((x) => x.source)).toEqual(['/api/panel/**', '**']);
    expect(r[0]?.function?.functionId).toBe('api');
  });
});

describe('nombre del negocio', () => {
  const con = (nombre: unknown, modulos: readonly string[] | undefined = ['pos'], falla = false) => {
    const avisos: unknown[] = [];
    const db = { runTransaction: () => (falla ? Promise.reject(new Error('x')) : Promise.resolve({ negocio: { nombre } })) } as unknown as BaseDatosIdentidad;
    return { avisos, leer: crearNombreDelNegocio({ db, modulosDelTenant: async () => modulos as never, comercialDelTenant: (async () => ({})) as never, avisar: (...a) => avisos.push(a) }) };
  };
  it('entrega el nombre escrito, recortado y acotado', async () => {
    expect(await con('  Tienda Uno ').leer('tienda-a')).toBe('Tienda Uno');
    expect(await con('x'.repeat(90)).leer('tienda-a')).toHaveLength(60);
  });
  it('sin nombre propio, sin caja o con id inválido: null', async () => {
    for (const n of ['', 'Mi negocio']) expect(await con(n).leer('tienda-a')).toBeNull();
    expect(await con('A', ['consola']).leer('tienda-a')).toBeNull();
    expect(await con('A').leer('../x')).toBeNull();
  });
  it('si la lectura falla: null y un aviso, nunca lanza', async () => {
    const c = con('A', ['pos'], true);
    expect(await c.leer('tienda-a')).toBeNull();
    expect(c.avisos).toHaveLength(1);
  });
});

describe.skipIf(!hayEmulador)('marca del ingreso (emulador)', () => {
  it('los puertos reales leen el nombre de la caja y el logo de la consola', async () => {
    const h = herramientas();
    const tenantId = unico('marca');
    await h.firestore.doc(`tenants/${tenantId}`).set(TENANT_TODO_ENCENDIDO);
    try {
      const e = crearEntorno({ firestore: h.firestore, auth: h.auth, bucket: h.bucket, env: { PLATAFORMA_PRUEBAS: '1' }, mediosBaseUrl: 'https://medios.test' });
      expect([await e.nombreDelNegocio(tenantId), await e.logoDelNegocio(tenantId)]).toEqual([null, null]);
      const deps = await e.depsPos(tenantId);
      const porDefecto = configPosPorDefecto(deps.comercial);
      await guardarConfigPos(deps, tenantId, { uid: 'u-adm', rol: 'adm' }, { ...porDefecto, negocio: { ...porDefecto.negocio, nombre: 'Tienda Marca' } });
      const ruta = `tenants/${tenantId}/publico/medios/_negocio/abc-512.png`;
      await h.firestore.doc(`tenants/${tenantId}/sitio/logo`).set({ medioId: 'm1', ancho: 512, alto: 512, actualizadoEn: '2026-11-16T10:00:00.000Z', versiones: [{ formato: 'png', lado: 512, ruta, bytes: 100 }] });
      expect([await e.nombreDelNegocio(tenantId), await e.logoDelNegocio(tenantId)]).toEqual(['Tienda Marca', `https://medios.test/${ruta}`]);
    } finally {
      await h.firestore.recursiveDelete(h.firestore.doc(`tenants/${tenantId}`));
    }
  });
  it('la función `api` sirve la ruta con la consulta real', async () => {
    const r = await http('/api/panel/v1/marca');
    expect(r.status).toBe(200);
    expect(Object.keys(r.cuerpo as object).sort()).toEqual(['logo', 'nombre']);
  });
});
