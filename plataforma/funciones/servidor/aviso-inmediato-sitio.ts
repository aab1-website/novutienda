// Aviso inmediato a GitHub al publicar (modo `github`; el callable NO tiene el secreto: solo deja el trabajo y la marca, y el aviso lo envía
// `avisarMarcaEscrita`, que corre en la función `avisoSitioInmediato`, disparada por la escritura de la marca; decisión de Andres del 02/12/2026: lo publicado se ve en el sitio en 3 minutos o menos).
// Antes, el aviso lo mandaba solo el temporizador (cada 5 min) tras la ventana de agrupación de 60 s. Aquí, en cuanto `publicarSitio` llama a
// `disparador.programar` (primer cambio de un grupo), el coordinador deja el trabajo `rec-publicacion-…` pendiente, cierra la agenda (`programadaPara: null`)
// y avisa a GitHub en ese mismo momento. Como la agenda queda cerrada, el temporizador ya no crea otro trabajo para ese cambio (sin doble corrida).
//
// Red de seguridad: antes de avisar se anota `pendienteAvisoEn` en `tenants/{t}/sitio/aviso-github`; si el aviso sale bien se borra. Si falla (o la
// función muere a medias), la marca queda y `reintentarAvisosPendientes` (la llama el temporizador) manda UN aviso `cola:pendientes` para todos.
// Tope: el mismo de las construcciones diarias (`construccionesPorDia`); superado, no se crea nada y el flujo de siempre (temporizador) sigue.
// Nunca lanza hacia el llamador: un fallo no rompe la publicación. No importa paquetes de módulo (solo recibe puertos desde el compositor).
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import type { DisparoGithub } from '../../conectores/github/index.js';
import type { Entorno } from './entorno.js';
import { listarTenants } from './programadas/tenants.js';

/** Subconjunto del `DisparadorSitio` de la consola que usa este aviso (lo cumple el real). */
export interface DisparadorBase {
  programar(tenantId: string, para: number): Promise<void>;
  reconstruir(tenantId: string, version: number, motivo: 'publicacion'): Promise<void>;
}

export interface DepsAvisoInmediato {
  readonly firestore: Firestore;
  readonly ahora: () => number;
  /** Avisos inmediatos máximos por tenant y día de La Paz (`LIMITES_CONSOLA.construccionesPorDia`). */
  readonly topeDiario: number;
  /** Día de La Paz (`AAAA-MM-DD`) de un instante (`diaLaPaz`). */
  readonly diaDe: (ms: number) => string;
}

/** Margen antes de que el temporizador reintente una marca: no pisa un aviso inmediato todavía en vuelo. */
export const ESPERA_REINTENTO_MS = 90_000;

const rutaAviso = (t: string): string => `tenants/${t}/sitio/aviso-github`;
const rutaEstado = (t: string): string => `tenants/${t}/publicado/estado`;
const esNumero = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const alertar = (mensaje: string, datos: Record<string, unknown>): void => {
  try {
    logger.error(mensaje, { alerta: 'sitio', ...datos });
  } catch {
    /* un registro que falla no debe romper nada */
  }
};

async function dispararSeguro(disparo: DisparoGithub): Promise<{ ok: true } | { ok: false; estado: number | 'red' }> {
  try {
    return await disparo.disparar();
  } catch {
    return { ok: false, estado: 'red' };
  }
}

async function avisar(d: DepsAvisoInmediato, base: DisparadorBase, tenantId: string, para: number): Promise<void> {
  const ahora = d.ahora();
  const estado = (await d.firestore.doc(rutaEstado(tenantId)).get()).data();
  const version = estado?.['version'];
  const rec = estado?.['reconstruccion'] as { programadaPara?: unknown } | undefined;
  // Solo si la agenda sigue siendo la de esta publicación (otra ya la cerró o la movió: no se toca).
  if (!esNumero(version) || rec?.programadaPara !== para) return;

  const ref = d.firestore.doc(rutaAviso(tenantId));
  const dia = d.diaDe(ahora);
  const permitido = await d.firestore.runTransaction(async (tx) => {
    const previo = (await tx.get(ref)).data();
    const delDia = previo?.['dia'] === dia;
    const n = delDia && esNumero(previo['n']) ? previo['n'] : 0;
    if (n >= d.topeDiario) {
      if (!(delDia && previo['alertado'] === true)) {
        tx.set(ref, { dia, n, alertado: true }, { merge: true });
        alertar('tope diario de avisos inmediatos del sitio', { tenantId, construccionesDia: n });
      }
      return false;
    }
    tx.set(ref, { dia, n: n + 1, ...(delDia && previo['alertado'] === true ? { alertado: true } : {}) }, { merge: true });
    return true;
  });
  if (!permitido) return; // el temporizador sigue su camino de siempre

  await base.reconstruir(tenantId, version, 'publicacion');
  await d.firestore.runTransaction(async (tx) => {
    const ref2 = d.firestore.doc(rutaEstado(tenantId));
    const actual = (await tx.get(ref2)).data();
    const r = actual?.['reconstruccion'] as { programadaPara?: unknown; primerCambioEnMs?: unknown } | undefined;
    if (actual === undefined || r?.programadaPara !== para) return; // se agendó otra hora entretanto: se respeta
    tx.set(ref2, { ...actual, reconstruccion: { ...r, programadaPara: null, primerCambioEnMs: null, ultima: ahora } });
  });

  // La marca va al final: al escribirla se dispara el aviso y el trabajo `rec-…` ya existe (si no, GitHub correría sin nada que hacer).
  await ref.set({ pendienteAvisoEn: ahora }, { merge: true });
}

/**
 * Atiende la escritura de `tenants/{t}/sitio/aviso-github` (función `avisoSitioInmediato`, la única con el secreto además del temporizador):
 * con una marca `pendienteAvisoEn`, manda el aviso (el disparo de un intento y 5 s) y la borra solo si salió bien. Sin marca (contador, borrado), no hace
 * nada. Nunca lanza. Si falla, la marca queda y la reintenta el temporizador.
 */
export async function avisarMarcaEscrita(
  firestore: Firestore, tenantId: string, despues: Readonly<Record<string, unknown>> | undefined, disparo: DisparoGithub | undefined,
): Promise<'sin-marca' | 'sin-disparo' | 'enviado' | 'fallido'> {
  const marca = despues?.['pendienteAvisoEn'];
  if (!esNumero(marca)) return 'sin-marca';
  if (disparo === undefined) return 'sin-disparo';
  const r = await dispararSeguro(disparo);
  if (!r.ok) {
    alertar('aviso inmediato a GitHub no enviado; lo reintenta el temporizador', { tenantId, estado: r.estado });
    return 'fallido';
  }
  try {
    const ref = firestore.doc(rutaAviso(tenantId));
    // Solo se borra la marca que se avisó: si otra publicación la reescribió entretanto, queda con su propio evento.
    await firestore.runTransaction(async (tx) => {
      if ((await tx.get(ref)).data()?.['pendienteAvisoEn'] === marca) tx.set(ref, { pendienteAvisoEn: FieldValue.delete() }, { merge: true });
    });
  } catch {
    alertar('aviso inmediato enviado pero la marca no se borró; el temporizador puede repetirlo', { tenantId });
  }
  return 'enviado';
}

/**
 * Envuelve el disparador de la consola: `programar` hace lo de siempre y, después, avisa a GitHub sin esperar. Cualquier fallo del aviso queda
 * registrado y no llega a la publicación (el trabajo `pendiente` o la agenda quedan para el temporizador).
 */
export function conAvisoInmediato<D extends DisparadorBase>(base: D, deps: DepsAvisoInmediato): D {
  return {
    ...base,
    programar: async (tenantId: string, para: number): Promise<void> => {
      await base.programar(tenantId, para);
      try {
        await avisar(deps, base, tenantId, para);
      } catch (error) {
        alertar('aviso inmediato del sitio falló; lo recoge el temporizador', { tenantId, error: error instanceof Error ? error.name : 'desconocido' });
      }
    },
  } as D;
}

/**
 * Red de seguridad (la llama el temporizador): si algún tenant tiene un aviso inmediato sin confirmar desde hace más de `ESPERA_REINTENTO_MS`,
 * manda UN aviso (`cola:pendientes` cubre a todos los sitios) y borra las marcas si salió bien. Nunca lanza. Devuelve cuántos tenants cubrió.
 */
export async function reintentarAvisosPendientes(e: Entorno, disparo: DisparoGithub | undefined): Promise<number> {
  if (disparo === undefined) return 0;
  try {
    const limite = e.ahora() - ESPERA_REINTENTO_MS;
    const vistos: Array<{ tenantId: string; marca: number }> = [];
    for (const tenantId of await listarTenants(e)) {
      const marca = (await e.firestore.doc(rutaAviso(tenantId)).get()).data()?.['pendienteAvisoEn'];
      if (esNumero(marca) && marca <= limite) vistos.push({ tenantId, marca });
    }
    if (vistos.length === 0) return 0;
    const r = await dispararSeguro(disparo);
    if (!r.ok) {
      alertar('reintento del aviso a GitHub no enviado', { tenants: vistos.length, estado: r.estado });
      return 0;
    }
    for (const { tenantId, marca } of vistos) {
      const ref = e.firestore.doc(rutaAviso(tenantId));
      // Solo se borra la marca que se vio: si un aviso nuevo la reescribió entretanto, queda.
      await e.firestore.runTransaction(async (tx) => {
        if ((await tx.get(ref)).data()?.['pendienteAvisoEn'] === marca) tx.set(ref, { pendienteAvisoEn: FieldValue.delete() }, { merge: true });
      });
    }
    return vistos.length;
  } catch (error) {
    alertar('reintento del aviso a GitHub falló', { error: error instanceof Error ? error.name : 'desconocido' });
    return 0;
  }
}
