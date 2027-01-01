// Puerto «logo del negocio»: entrega la URL pública del logo que el comercio subió como archivo (módulo consola, documento
// `sitio/logo`). Lo usan Recibos, como dependencia opcional (`OpcionesEmision.logoDelNegocio`; con `null` usa la dirección escrita
// en su plantilla), y la pantalla de ingreso del panel. El coordinador es quien conecta los módulos: ninguno importa al otro.
// Lee por la API exportada de consola (`leerLogo`), con un actor de servicio interno (nunca llega de la red), y solo si consola
// está encendido para el tenant (falla cerrado: sin lector de módulos o con módulo apagado, `null`).
import { construirClaim, esTenantIdValido, type BaseDatosIdentidad } from '@novutienda/nucleo';
import { leerLogo } from '@novutienda/consola';
import type { LectorModulos } from './modulos-activos.js';

/** URL pública del logo subido del tenant, o `null` (sin logo, consola apagada, ruta fuera del prefijo o base de medios no configurada). */
export type LogoDelNegocio = (tenantId: string) => Promise<string | null>;

/** Ruta del objeto del logo en el bucket público, o `null` en los mismos casos. La usa el PDF de cotizaciones, que incrusta la imagen. */
export type RutaLogoDelNegocio = (tenantId: string) => Promise<string | null>;

export interface DepsRutaLogo {
  readonly db: BaseDatosIdentidad;
  readonly modulosDelTenant: LectorModulos;
  /** Registro estructurado de avisos, sin datos personales (el servidor entrega `logger.warn`). */
  readonly avisar?: (mensaje: string, datos: Readonly<Record<string, string>>) => void;
}

export interface DepsLogoNegocio extends DepsRutaLogo {
  /** Origen público de los medios (`MEDIOS_BASE_URL`); con o sin barra final. Vacío: no hay URL que entregar. */
  readonly baseMedios: string;
}

const ACTOR_SERVICIO = 'servicio:recibos';

const escapar = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Lee la ruta y la valida contra la única forma permitida: nunca sale otra ruta del bucket ni de otro comercio. */
async function leerRuta(deps: DepsRutaLogo, tenantId: string, uid: string): Promise<string | null> {
  if (!esTenantIdValido(tenantId)) return null;
  if (!((await deps.modulosDelTenant(tenantId)) ?? []).includes('consola')) return null;
  const claim = construirClaim({ [tenantId]: 'sup' }, 1);
  if (!claim.ok) return null;
  const logo = await leerLogo({ db: deps.db }, { tenantId, actor: { uid, claims: claim.valor } });
  if (logo === null) return null;
  const lista = new RegExp(`^tenants/${escapar(tenantId)}/publico/medios/_negocio/[A-Za-z0-9._-]+$`);
  const version = logo.versiones.find((v) => v.formato === 'png') ?? logo.versiones.find((v) => v.formato === 'webp');
  const ruta = version?.ruta;
  return ruta === undefined || !lista.test(ruta) || ruta.includes('..') ? null : ruta;
}

/**
 * El logo es decorativo: ante cualquier fallo de lectura devuelve `null` (quien lo pide sigue sin el logo subido) y avisa;
 * nunca frena la emisión del recibo ni la pantalla de ingreso.
 */
export function crearLogoDelNegocio(deps: DepsLogoNegocio): LogoDelNegocio {
  const base = deps.baseMedios.trim().replace(/\/+$/, '');
  return async (tenantId) => {
    try {
      if (base === '') return null;
      const ruta = await leerRuta(deps, tenantId, ACTOR_SERVICIO);
      return ruta === null ? null : `${base}/${ruta}`;
    } catch (err) {
      deps.avisar?.('logo del negocio: no se pudo leer; se sigue sin el logo subido', { tenantId, error: err instanceof Error ? err.name : 'desconocido' });
      return null;
    }
  };
}

/** Igual de decorativo: sin ruta, la cotización sale con el nombre del comercio en lugar del logo. */
export function crearRutaLogoDelNegocio(deps: DepsRutaLogo): RutaLogoDelNegocio {
  return async (tenantId) => {
    try {
      return await leerRuta(deps, tenantId, 'servicio:proformas');
    } catch (err) {
      deps.avisar?.('logo del negocio: no se pudo leer; la cotización sale sin logo', { tenantId, error: err instanceof Error ? err.name : 'desconocido' });
      return null;
    }
  };
}
