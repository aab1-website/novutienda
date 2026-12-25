// Puerto «nombre del negocio» para la pantalla de ingreso del panel: el nombre que el comercio escribió en la configuración de la
// caja, o `null` si no lo escribió, si la caja está apagada o si la lectura falla (el nombre es decorativo: nunca lanza).
import { esTenantIdValido, type BaseDatosIdentidad } from '@novutienda/nucleo';
import type { LectorComercial } from './comercial.js';
import type { LectorModulos } from './modulos-activos.js';
import { negocioParaProformas } from './proformas.js';

export type NombreDelNegocio = (tenantId: string) => Promise<string | null>;

export interface DepsNombreNegocio {
  readonly db: BaseDatosIdentidad;
  readonly modulosDelTenant: LectorModulos;
  readonly comercialDelTenant: LectorComercial;
  readonly avisar?: (mensaje: string, datos: Readonly<Record<string, string>>) => void;
}

/** Valor de fábrica de una caja sin configurar: no es el nombre del comercio (la cabecera del panel aplica la misma regla). */
const NOMBRE_DE_FABRICA = 'Mi negocio';
const MAX_NOMBRE = 60;

export function crearNombreDelNegocio(deps: DepsNombreNegocio): NombreDelNegocio {
  return async (tenantId) => {
    try {
      if (!esTenantIdValido(tenantId) || !((await deps.modulosDelTenant(tenantId)) ?? []).includes('pos')) return null;
      const comercial = await deps.comercialDelTenant(tenantId);
      const { negocio } = await deps.db.runTransaction((tx) => negocioParaProformas.leer(tx, tenantId, comercial));
      const nombre = negocio.nombre.trim();
      return nombre === '' || nombre === NOMBRE_DE_FABRICA ? null : nombre.slice(0, MAX_NOMBRE);
    } catch (err) {
      deps.avisar?.('nombre del negocio: no se pudo leer; el ingreso sale sin él', { tenantId, error: err instanceof Error ? err.name : 'desconocido' });
      return null;
    }
  };
}
