// DC4: `urlProducto` del catálogo de NovuChat sale de `tenants/{t}.urlSitio`; sin él, de `SITIO_URL` solo si el proyecto tiene un único
// tenant; si no, `null`. Sin emulador: manejador real sobre el doble de Firestore.
import { limiteMemoria } from '@novutienda/nucleo';
import { describe, expect, it } from 'vitest';
import type { Entorno } from '../../plataforma/funciones/servidor/entorno.js';
import { COLECCION_TOKENS, manejarCatalogo, sha256Hex, type ConfigNovuchat } from '../../plataforma/funciones/servidor/http/novuchat.js';
import { REDONDEO_POR_DEFECTO } from '../../plataforma/funciones/servidor/redondeo.js';
import { AHORA, T, crearEscenario } from '../equivalencia/escenario.js';
import { firestoreDoble } from '../equivalencia/firestore-doble.js';

const TOKEN = 'token-ficticio-de-url';
const SITIO_URL = 'https://sitio-del-proyecto.ejemplo.invalid';

async function urls(o: { sitioUrl: string; urlSitio?: unknown; otrosTenants?: number }) {
  const e = await crearEscenario();
  e.db.poner(`${COLECCION_TOKENS}/${sha256Hex(TOKEN)}`, { tenantId: T, hash: sha256Hex(TOKEN), activo: true });
  const previo = e.db.dato(`tenants/${T}`) ?? {};
  if (o.urlSitio !== undefined) e.db.poner(`tenants/${T}`, { ...previo, urlSitio: o.urlSitio });
  for (let i = 0; i < (o.otrosTenants ?? 0); i += 1) e.db.poner(`tenants/otro-${String(i)}`, { estado: 'activo' });
  const comercial = (await import('@novutienda/nucleo')).comercialLegado({ zonaHoraria: 'America/La_Paz', monedas: ['BOB', 'USD', 'ARS'] });
  if (!comercial.ok) throw new Error(comercial.error);
  const entorno = {
    firestore: firestoreDoble(e.db), db: e.db, almacenCotizaciones: e.almacen, ahora: () => AHORA,
    redondeoDelTenant: () => Promise.resolve(REDONDEO_POR_DEFECTO), comercialDelTenant: () => Promise.resolve(comercial.valor),
  } as unknown as Entorno;
  const cfg: ConfigNovuchat = { sitioUrl: o.sitioUrl, mediosBaseUrl: 'https://medios.ejemplo.invalid/publico', limite: limiteMemoria(1000, 60_000), secretoPedidos: 's' };
  const r = await manejarCatalogo(entorno, {
    metodo: 'GET', ruta: '/c', url: '/c', consulta: { mercado: 'BO' }, cabeceras: { authorization: `Bearer ${TOKEN}` }, cuerpoCrudo: '', cuerpo: undefined, origen: '203.0.113.9',
  }, cfg, () => Promise.resolve(true));
  expect(r.status).toBe(200);
  const items = (r.cuerpo as { items: { urlProducto: string | null }[] }).items;
  expect(items.length).toBeGreaterThan(0);
  return items.map((i) => i.urlProducto);
}

describe('urlProducto del catálogo de NovuChat (DC4)', () => {
  it('con urlSitio del tenant se arma con esa URL, aunque el proyecto tenga varios tenants y SITIO_URL', async () => {
    const r = await urls({ sitioUrl: SITIO_URL, urlSitio: 'https://tienda-propia.ejemplo.invalid/', otrosTenants: 2 });
    expect(r.every((u) => u?.startsWith('https://tienda-propia.ejemplo.invalid/producto/') === true)).toBe(true);
  });
  it('sin urlSitio y con un único tenant usa SITIO_URL (el cliente de la producción dedicada no cambia)', async () => {
    const r = await urls({ sitioUrl: SITIO_URL });
    expect(r.every((u) => u?.startsWith(`${SITIO_URL}/producto/`) === true)).toBe(true);
  });
  it('sin urlSitio y con más de un tenant en el proyecto, null: nunca el sitio de otro', async () => {
    expect(new Set(await urls({ sitioUrl: SITIO_URL, otrosTenants: 1 }))).toEqual(new Set([null]));
  });
  it('sin urlSitio ni SITIO_URL, null; una urlSitio inválida cuenta como ausente', async () => {
    expect(new Set(await urls({ sitioUrl: '' }))).toEqual(new Set([null]));
    for (const mala of ['http://x.ejemplo.invalid', 'https://x.ejemplo.invalid/ruta', 7]) {
      expect(new Set(await urls({ sitioUrl: SITIO_URL, urlSitio: mala, otrosTenants: 1 })), String(mala)).toEqual(new Set([null]));
    }
  });
});
