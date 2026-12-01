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
