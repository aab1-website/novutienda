import { useEffect, useState } from 'preact/hooks';
import type { Mercado } from '@novutienda/nucleo';
import { configCliente } from '../lib/config-cliente.js';
import type { CotizacionCliente } from '../lib/cotizacion-cliente.js';
import { EVENTOS, emitir, escuchar } from '../lib/eventos.js';
import { guardarMercado, leerMercado, mercadoAlCargar, mercadoDeDireccion } from '../lib/mercado.js';
import { almacenLocal, clienteCotizacion, mercadoDetectado } from './navegador.js';

/**
 * Mercado elegido: arranca con el inicial del sitio (igual en servidor y cliente) y se ajusta al montar: primero el
 * `?pais=` de la dirección, luego el recordado y, si la persona nunca eligió, el del país de su IP (sin guardarlo: solo
 * queda recordado lo que la persona elige). Ya no se pregunta el país en la primera visita.
 */
/** La persona eligió país en esta página (vale aunque localStorage no deje guardar): lo detectado ya no se aplica. */
let eligioEnEstaPagina = false;

export function useMercado(inicial: Mercado, permitidos: readonly Mercado[]): readonly [Mercado, (m: Mercado) => void] {
  const [mercado, setMercado] = useState<Mercado>(inicial);
  useEffect(() => {
    const almacen = almacenLocal();
    const sinEleccion = permitidos.length > 1 && mercadoDeDireccion(window.location.search, permitidos) === null && leerMercado(almacen, permitidos) === null;
    setMercado(mercadoAlCargar(almacen, window.location.search, permitidos, inicial));
    let vivo = true;
    if (sinEleccion) {
      void mercadoDetectado(permitidos, inicial).then((m) => {
        // Si la persona eligió mientras tanto, manda su elección.
        if (vivo && !eligioEnEstaPagina && leerMercado(almacenLocal(), permitidos) === null) setMercado(m);
      });
    }
    const dejar = escuchar<Mercado>(EVENTOS.mercado, setMercado);
    return () => {
      vivo = false;
      dejar();
    };
    // Solo al montar: `inicial` y `permitidos` no cambian durante la vida de la isla.
  }, []);
  return [mercado, (m) => {
    eligioEnEstaPagina = true;
    guardarMercado(almacenLocal(), m);
    setMercado(m);
    emitir(EVENTOS.mercado, m);
  }];
}

/** `undefined` mientras carga; `null` si no hay cotización utilizable. */
export function useCotizacion(mercado: Mercado): CotizacionCliente | null | undefined {
  const [cot, setCot] = useState<CotizacionCliente | null | undefined>(undefined);
  useEffect(() => {
    let vivo = true;
    setCot(undefined);
    void clienteCotizacion().obtener(mercado).then((c) => vivo && setCot(c));
    return () => {
      vivo = false;
    };
  }, [mercado]);
  return cot;
}

export const mercadosDelSitio = (): readonly Mercado[] => configCliente().mercados;
