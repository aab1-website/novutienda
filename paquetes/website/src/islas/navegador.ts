/** Piezas del navegador compartidas por las islas (singletons por página). */
import type { AlmacenClaveValor } from '../lib/almacen.js';
import { configCliente } from '../lib/config-cliente.js';
import { crearClienteCotizacion, type ClienteCotizacion } from '../lib/cotizacion-cliente.js';
import { detectarMercado, RUTA_PAIS } from '../lib/mercado.js';
import type { Mercado } from '@novutienda/nucleo';
import { leerConsentimiento } from '../medicion/consentimiento.js';
import { crearMedicion, type Medicion } from '../medicion/medicion.js';

function almacen(tipo: 'localStorage' | 'sessionStorage'): AlmacenClaveValor | null {
  try {
    return typeof window === 'undefined' ? null : window[tipo];
  } catch {
    return null;
  }
}
export const almacenLocal = (): AlmacenClaveValor | null => almacen('localStorage');
export const almacenSesion = (): AlmacenClaveValor | null => almacen('sessionStorage');

let cliente: ClienteCotizacion | null = null;
/** Cliente de cotización de la página: una sola petición compartida por todas las islas. */
export function clienteCotizacion(): ClienteCotizacion {
  cliente ??= crearClienteCotizacion({
    fetch: (url) => fetch(url, { headers: { Accept: 'application/json' } }),
    sesion: almacenSesion(),
    ahora: () => Date.now(),
    base: configCliente().apiBase,
  });
  return cliente;
}

/** Tiempo máximo para `/pais.json`; pasado este plazo se usa la zona horaria del equipo. */
export const ESPERA_PAIS_MS = 2500;

let deteccion: Promise<Mercado> | null = null;
/** Mercado sugerido por la IP de la visita: una sola petición compartida por todas las islas de la página. */
export function mercadoDetectado(permitidos: readonly Mercado[], inicial: Mercado): Promise<Mercado> {
  deteccion ??= detectarMercado(
    {
      leerPais: async () => {
        const r = await fetch(RUTA_PAIS, { headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(ESPERA_PAIS_MS) });
        if (!r.ok) throw new Error(`pais.json ${r.status}`);
        return r.json();
      },
      zonaHoraria: () => {
        try {
          return Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch {
          return undefined;
        }
      },
    },
    permitidos,
    inicial,
  );
  return deteccion;
}

let medicion: Medicion | null = null;
/** Medición de la página; al crearse aplica el consentimiento guardado (sin él, no carga nada). */
export function medicionGlobal(): Medicion {
  if (medicion === null) {
    medicion = crearMedicion(configCliente().medicion, {
      ventana: window as unknown as Record<string, unknown>,
      cargarScript: (src) => {
        const s = document.createElement('script');
        s.async = true;
        s.src = src;
        document.head.appendChild(s);
      },
    });
    medicion.iniciar(leerConsentimiento(almacenLocal()));
  }
  return medicion;
}
