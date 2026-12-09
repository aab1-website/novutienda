/** Mercado (país) elegido por la persona. La moneda se deduce del mercado. */
import { esMercado, MONEDA_DE, type Mercado, type Moneda } from '@novutienda/nucleo';
import { guardarSeguro, leerSeguro, type AlmacenClaveValor } from './almacen.js';

export const CLAVE_MERCADO = 'cb.mercado';

export const leerMercado = (a: AlmacenClaveValor | null, permitidos: readonly Mercado[]): Mercado | null => {
  const v = leerSeguro(a, CLAVE_MERCADO);
  return esMercado(v) && permitidos.includes(v) ? v : null;
};

export const guardarMercado = (a: AlmacenClaveValor | null, m: Mercado): void => guardarSeguro(a, CLAVE_MERCADO, m);

export const monedaDe = (m: Mercado): Moneda => MONEDA_DE[m];

/** Parámetro de la dirección que abre el sitio en un país: `?pais=bo` (Bolivia, BOB) o `?pais=ar` (Argentina, ARS). */
export const PARAMETRO_PAIS = 'pais';

/**
 * Mercado pedido por la dirección (`?pais=bo|ar`, sin distinguir mayúsculas), o `null` si no viene, no es un país conocido
 * o el sitio no vende en ese país. Nunca lanza: una dirección malformada se ignora y el sitio sigue como siempre.
 */
export function mercadoDeDireccion(busqueda: string, permitidos: readonly Mercado[]): Mercado | null {
  let valor: string | null;
  try {
    valor = new URLSearchParams(busqueda).get(PARAMETRO_PAIS);
  } catch {
    return null;
  }
  const m = valor?.trim().toUpperCase();
  return esMercado(m) && permitidos.includes(m) ? m : null;
}

/**
 * Mercado con que arranca la página: el de la dirección (y queda recordado, como si la persona lo hubiera elegido), si no
 * el recordado, si no el inicial del sitio.
 */
export function mercadoAlCargar(a: AlmacenClaveValor | null, busqueda: string, permitidos: readonly Mercado[], inicial: Mercado): Mercado {
  const deDireccion = mercadoDeDireccion(busqueda, permitidos);
  if (deDireccion !== null) {
    guardarMercado(a, deDireccion);
    return deDireccion;
  }
  return leerMercado(a, permitidos) ?? inicial;
}

/**
 * País de la visita según su IP. Lo resuelve Firebase Hosting sin servidor: con `i18n` en `firebase.json`, la petición a
 * `/pais.json` recibe `/localized/ALL_<país>/pais.json` cuando existe para el país de la IP, y si no el `/pais.json` raíz
 * (`{"pais":null}`). Nada sale a terceros y no se guarda ninguna IP.
 */
export const RUTA_PAIS = '/pais.json';

/** Mercado del cuerpo de `/pais.json` (`{"pais":"AR"}`), o `null` si no es un país en que vende el sitio. Nunca lanza. */
export function mercadoDePais(cuerpo: unknown, permitidos: readonly Mercado[]): Mercado | null {
  if (typeof cuerpo !== 'object' || cuerpo === null) return null;
  const v = (cuerpo as { pais?: unknown }).pais;
  const m = typeof v === 'string' ? v.trim().toUpperCase() : null;
  return esMercado(m) && permitidos.includes(m) ? m : null;
}

/** Respaldo cuando `/pais.json` no responde: la zona horaria del equipo. `null` si no indica un país en que vende el sitio. */
export function mercadoDeZonaHoraria(zona: string | undefined, permitidos: readonly Mercado[]): Mercado | null {
  if (zona === undefined) return null;
  const m: Mercado | null = zona.startsWith('America/Argentina/') || zona === 'America/Buenos_Aires' ? 'AR' : zona === 'America/La_Paz' ? 'BO' : null;
  return m !== null && permitidos.includes(m) ? m : null;
}

export interface DepsDeteccion {
  /** Cuerpo JSON de `/pais.json`; rechaza si la petición falla o tarda demasiado. */
  readonly leerPais: () => Promise<unknown>;
  readonly zonaHoraria: () => string | undefined;
}

/**
 * Mercado sugerido para una visita que aún no eligió país: el de la IP; si la IP es de un país en que el sitio no vende, el
 * inicial; si la consulta falla, el de la zona horaria del equipo y, en último caso, el inicial. Nunca lanza.
 */
export async function detectarMercado(deps: DepsDeteccion, permitidos: readonly Mercado[], inicial: Mercado): Promise<Mercado> {
  try {
    return mercadoDePais(await deps.leerPais(), permitidos) ?? inicial;
  } catch {
    return mercadoDeZonaHoraria(deps.zonaHoraria(), permitidos) ?? inicial;
  }
}
