import type { Mercado } from '@novutienda/nucleo';
import { monedaDe } from '../lib/mercado.js';
import { useMercado } from './estado.js';

interface Props {
  inicial: Mercado;
  mercados: readonly Mercado[];
}

const ARIA: Readonly<Record<Mercado, string>> = {
  BO: 'Ver precios en bolivianos',
  AR: 'Ver precios en pesos argentinos',
};

/**
 * Selector de país en la cabecera. Ya no hay ventana de primera visita: el país sale de la IP de la visita (`useMercado`)
 * y la persona lo cambia aquí cuando quiera.
 */
export default function SelectorPais({ inicial, mercados }: Props) {
  const [mercado, elegir] = useMercado(inicial, mercados);
  if (mercados.length < 2) return null;
  return (
    <div class="selector-pais" role="group" aria-label="País y moneda de los precios">
      {mercados.map((m) => (
        <button key={m} type="button" class={`pastilla bandera-${m.toLowerCase()}`} aria-pressed={m === mercado} aria-label={`${monedaDe(m)}: ${ARIA[m].toLowerCase()}`} onClick={() => elegir(m)}>
          <span class="bandera" aria-hidden="true" />
          {monedaDe(m)}
        </button>
      ))}
    </div>
  );
}
