// URL pública del sitio de un tenant (`tenants/{t}.urlSitio`): la usa el catálogo de NovuChat para armar `urlProducto` (DC4). La escribe el
// operador (`sitios-tenant.mjs url-sitio`) desde la fila del tenant en SITIOS_TENANT. Lógica pura: la base llega por inyección; los
// mensajes no llevan identificadores.
import { esEstadoTenant, esTenantIdValido, esUrlSitio, registrarAuditoria } from '@novutienda/nucleo';
import type { TransaccionAuditoria } from '@novutienda/nucleo';
import { operadorDe } from './personal.js';

export interface TransaccionUrlSitio extends TransaccionAuditoria {
  get(ruta: string): Promise<{ readonly existe: boolean; data(): Readonly<Record<string, unknown>> | undefined }>;
  update(ruta: string, datos: Readonly<Record<string, unknown>>): void;
}
export interface BaseDatosUrlSitio {
  runTransaction<T>(fn: (tx: TransaccionUrlSitio) => Promise<T>): Promise<T>;
}

export interface ResultadoUrlSitio {
  readonly aplicado: boolean;
  /** Líneas legibles sin identificadores ni la URL. */
  readonly diferencias: readonly string[];
}

/**
 * Fija `tenants/{t}.urlSitio` (https, solo origen, sin barra final). El tenant debe existir con estado `activo` o `suspendido`. Sin
 * `aplicar` solo informa; con él escribe SOLO ese campo y audita (`tenant.url-sitio`, sin la URL) en la misma transacción, que relee
 * el documento y aborta si cambió. Sin diferencias no escribe.
 */
export async function fijarUrlSitio(o: {
  readonly tenantId: string;
  readonly url: string;
  readonly db: BaseDatosUrlSitio;
  readonly operador: string;
  readonly aplicar: boolean;
}): Promise<ResultadoUrlSitio> {
  if (!esTenantIdValido(o.tenantId)) throw new Error('el tenant no es un identificador válido');
  if (!esUrlSitio(o.url)) throw new Error('la url debe ser https sin ruta');
  const url = o.url.replace(/\/+$/, '');
  const operador = operadorDe(o.operador);
  const ruta = `tenants/${o.tenantId}`;
  const leer = async (tx: TransaccionUrlSitio): Promise<string | undefined> => {
    const doc = await tx.get(ruta);
    if (!doc.existe) throw new Error('el tenant no existe');
    const estado = doc.data()?.['estado'];
    if (!esEstadoTenant(estado)) throw new Error('el tenant no tiene un estado válido: corra el alta antes');
    if (estado === 'baja') throw new Error('el tenant está de baja');
    const actual = doc.data()?.['urlSitio'];
    return typeof actual === 'string' ? actual : undefined;
  };
  const actual = await o.db.runTransaction(leer);
  if (actual === url) return { aplicado: false, diferencias: [] };
  const diferencias = [actual === undefined ? 'urlSitio: ausente -> se fija' : 'urlSitio: distinta -> se reemplaza'];
  if (!o.aplicar) return { aplicado: false, diferencias };
  await o.db.runTransaction(async (tx) => {
    if ((await leer(tx)) !== actual) throw new Error('el tenant cambió durante la operación: reintente');
    tx.update(ruta, { urlSitio: url });
    registrarAuditoria(tx, {
      tenantId: o.tenantId,
      uid: operador,
      rol: 'adm',
      motivo: 'operador de plataforma',
      accion: 'tenant.url-sitio',
      ruta,
      resumenAntes: { asignada: actual !== undefined },
      resumenDespues: { asignada: true },
    });
  });
  return { aplicado: true, diferencias };
}
