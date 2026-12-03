// Aviso inmediato a GitHub al publicar (modo `github`): sale en el momento, sin doble corrida con el temporizador, con tope, y un fallo
// no rompe la publicación (queda la marca para la red de seguridad). Con el Entorno real sobre el emulador de Firestore.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { crearEntorno, type Entorno } from '../../plataforma/funciones/servidor/entorno.js';
import { avisarMarcaEscrita, reintentarAvisosPendientes } from '../../plataforma/funciones/servidor/aviso-inmediato-sitio.js';
import { ejecutarTemporizadorSitio } from '../../plataforma/funciones/servidor/programadas/consola.js';
import { hayEmulador, herramientas, unico, TENANT_TODO_ENCENDIDO, type Herramientas } from './ayudas.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const AHORA = Date.parse('2026-12-02T15:00:00Z');
const PARA = AHORA + 60_000;

describe.skipIf(!hayEmulador)('aviso inmediato del sitio al publicar', () => {
  let h: Herramientas;
  let reloj = AHORA;
  type Disparo = { disparar: () => Promise<{ ok: true } | { ok: false; estado: number | 'red' }> };
  // El callable no tiene el secreto: su entorno no lleva disparo; el aviso lo envía `avisarMarcaEscrita` (función `avisoSitioInmediato`).
  const crear = (): Entorno =>
    crearEntorno({ firestore: h.firestore, auth: h.auth, bucket: h.bucket, ahora: () => reloj, env: { PLATAFORMA_PRUEBAS: '1' }, avisoInmediato: true });
  /** Lo que hace la función disparada por la escritura de la marca. */
  const alEscribirMarca = async (t: string, disparo: Disparo) => avisarMarcaEscrita(h.firestore, t, await aviso(t), disparo);
  const contador = (ok = true) => {
    const c = { n: 0 };
    return { c, disparo: { disparar: () => { c.n += 1; return Promise.resolve(ok ? { ok: true as const } : { ok: false as const, estado: 503 }); } } };
  };
  const sembrar = async (t: string, version = 5): Promise<void> => {
    await h.firestore.doc(`tenants/${t}`).set(TENANT_TODO_ENCENDIDO);
    await h.firestore.doc(`tenants/${t}/publicado/estado`).set({ version, reconstruccion: { programadaPara: PARA, primerCambioEnMs: AHORA, ultima: null } });
  };
  const trabajos = async (t: string) => (await h.firestore.collection(`tenants/${t}/reconstrucciones`).get()).docs;
  const recs = async (t: string) => (await trabajos(t)).filter((x) => x.id.startsWith('rec-'));
  const aviso = async (t: string) => (await h.firestore.doc(`tenants/${t}/sitio/aviso-github`).get()).data();

  beforeAll(() => { h = herramientas(); });

  it('publicar: el aviso sale en el acto, deja el trabajo pendiente y cierra la agenda', async () => {
    reloj = AHORA;
    const t = unico('avi-ok').toLowerCase();
    await sembrar(t);
    const d = contador();
    await crear().disparadorPublicacion.programar(t, PARA);
    expect(d.c.n).toBe(0); // el callable nunca llama a GitHub
    expect(typeof (await aviso(t))?.['pendienteAvisoEn']).toBe('number');
    expect(await alEscribirMarca(t, d.disparo)).toBe('enviado');
    expect(d.c.n).toBe(1);
    const r = await recs(t);
    expect(r).toHaveLength(1);
    expect(r[0]?.id.startsWith('rec-publicacion-v5-')).toBe(true);
    expect(r[0]?.data()).toMatchObject({ estado: 'pendiente', version: 5, motivo: 'publicacion' });
    expect((await h.firestore.doc(`tenants/${t}/publicado/estado`).get()).data()?.['reconstruccion']).toMatchObject({ programadaPara: null });
    expect((await aviso(t))?.['pendienteAvisoEn']).toBeUndefined();
  });

  it('deduplicación: el temporizador no repite el aviso ni crea otro trabajo', async () => {
    reloj = AHORA;
    const t = unico('avi-dup').toLowerCase();
    await sembrar(t);
    const d = contador();
    const e = crear();
    await e.disparadorPublicacion.programar(t, PARA);
    expect(await alEscribirMarca(t, d.disparo)).toBe('enviado');
    reloj = PARA + 10_000;
    // El emulador es compartido: otros tenants de otras pruebas pueden hacer disparar al temporizador; aquí solo importa ESTE tenant.
    const r = await ejecutarTemporizadorSitio({ ...e, disparoSitio: contador().disparo });
    expect(r[t]).toBe('nada');
    expect(d.c.n).toBe(1);
    expect(await recs(t)).toHaveLength(1);
    expect((await aviso(t))?.['pendienteAvisoEn']).toBeUndefined();
  });

  it('el aviso falla: la publicación no se rompe, queda la marca y el temporizador la reintenta una vez', async () => {
    reloj = AHORA;
    const t = unico('avi-falla').toLowerCase();
    await sembrar(t);
    const malo = contador(false);
    await expect(crear().disparadorPublicacion.programar(t, PARA)).resolves.toBeUndefined();
    expect(await alEscribirMarca(t, malo.disparo)).toBe('fallido');
    expect(malo.c.n).toBe(1);
    expect((await recs(t)).filter((x) => x.data()['estado'] === 'pendiente')).toHaveLength(1);
    expect(typeof (await aviso(t))?.['pendienteAvisoEn']).toBe('number');
    const bueno = contador();
    const e2 = crear();
    reloj = AHORA + 30_000; // muy pronto: no pisa un aviso en vuelo
    expect(await reintentarAvisosPendientes(e2, bueno.disparo)).toBe(0);
    reloj = AHORA + 120_000;
    expect(await reintentarAvisosPendientes(e2, bueno.disparo)).toBeGreaterThanOrEqual(1);
    expect(bueno.c.n).toBe(1);
    expect((await aviso(t))?.['pendienteAvisoEn']).toBeUndefined();
    expect(await reintentarAvisosPendientes(e2, bueno.disparo)).toBe(0);
    expect(bueno.c.n).toBe(1);
  });

  it('el disparo lanza una excepción: tampoco rompe y deja la marca', async () => {
    reloj = AHORA;
    const t = unico('avi-lanza').toLowerCase();
    await sembrar(t);
    await expect(crear().disparadorPublicacion.programar(t, PARA)).resolves.toBeUndefined();
    expect(await alEscribirMarca(t, { disparar: () => Promise.reject(new Error('x')) })).toBe('fallido');
    expect(typeof (await aviso(t))?.['pendienteAvisoEn']).toBe('number');
  });

  it('tope diario: superado, no se crea trabajo ni se avisa; queda el camino del temporizador', async () => {
    reloj = AHORA;
    const t = unico('avi-tope').toLowerCase();
    await sembrar(t);
    await h.firestore.doc(`tenants/${t}/sitio/aviso-github`).set({ dia: '2026-12-02', n: 60 });
    const d = contador();
    await crear().disparadorPublicacion.programar(t, PARA);
    expect(await alEscribirMarca(t, d.disparo)).toBe('sin-marca');
    expect(d.c.n).toBe(0);
    expect(await recs(t)).toHaveLength(0);
    expect((await h.firestore.doc(`tenants/${t}/publicado/estado`).get()).data()?.['reconstruccion']).toMatchObject({ programadaPara: PARA });
    expect((await aviso(t))?.['alertado']).toBe(true);
  });

  it('otra agenda en el estado: no se toca nada', async () => {
    reloj = AHORA;
    const t = unico('avi-otra').toLowerCase();
    await sembrar(t);
    const d = contador();
    await crear().disparadorPublicacion.programar(t, PARA + 5000);
    expect(await alEscribirMarca(t, d.disparo)).toBe('sin-marca');
    expect(d.c.n).toBe(0);
    expect(await recs(t)).toHaveLength(0);
  });

  it('la marca borrada o el contador no avisan; una marca nueva entre medio no se borra', async () => {
    const t = unico('avi-marca').toLowerCase();
    await sembrar(t);
    const d = contador();
    expect(await avisarMarcaEscrita(h.firestore, t, { dia: 'x', n: 1 }, d.disparo)).toBe('sin-marca');
    expect(await avisarMarcaEscrita(h.firestore, t, undefined, d.disparo)).toBe('sin-marca');
    await h.firestore.doc(`tenants/${t}/sitio/aviso-github`).set({ pendienteAvisoEn: 222 });
    expect(await avisarMarcaEscrita(h.firestore, t, { pendienteAvisoEn: 111 }, d.disparo)).toBe('enviado');
    expect((await aviso(t))?.['pendienteAvisoEn']).toBe(222);
    expect(d.c.n).toBe(1);
  });

  it('un cambio de precio, redondeo, logo o medios (disparadorSitio) no avisa en el acto: sigue agrupado por el temporizador', async () => {
    reloj = AHORA;
    const t = unico('avi-precio').toLowerCase();
    await sembrar(t);
    await crear().disparadorSitio.programar(t, PARA);
    expect(await aviso(t)).toBeUndefined();
    expect(await recs(t)).toHaveLength(0);
    expect((await h.firestore.doc(`tenants/${t}/publicado/estado`).get()).data()?.['reconstruccion']).toMatchObject({ programadaPara: PARA });
  });

  it('sin disparo de GitHub: igual que antes (solo `prog-*`)', async () => {
    reloj = AHORA;
    const t = unico('avi-sin').toLowerCase();
    await sembrar(t);
    const e = crearEntorno({ firestore: h.firestore, auth: h.auth, bucket: h.bucket, ahora: () => reloj, env: { PLATAFORMA_PRUEBAS: '1' } });
    await e.disparadorSitio.programar(t, PARA);
    expect((await trabajos(t)).map((x) => x.id)).toEqual([`prog-${String(PARA)}`]);
  });
});
