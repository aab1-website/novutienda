// Comparativo contra el período anterior (C32, 29/11/2026): «↑ 12 % frente a ayer». El período anterior lo da el núcleo
// (`periodoAnterior`: hoy → ayer, semana → los mismos días de la semana pasada, mes → los mismos días del mes anterior).
// Las tarjetas y reportes de cada módulo piden las dos cifras al servidor y muestran esta línea; el panel no suma nada.
import type { JSX } from 'preact';
import type { Periodo } from '@novutienda/nucleo';

const NOMBRE_ANTERIOR: Readonly<Record<Periodo['tipo'], string>> = {
  hoy: 'ayer',
  ayer: 'anteayer',
  semana: 'los mismos días de la semana pasada',
  mes: 'los mismos días del mes pasado',
  entre: 'el período anterior del mismo largo',
};

/** Texto del comparativo; `null` si no hay base para comparar (el anterior fue cero o no se conoce). */
export function textoComparativo(actual: number, anterior: number | null | undefined, tipo: Periodo['tipo']): string | null {
  if (anterior === null || anterior === undefined || !Number.isFinite(anterior) || !Number.isFinite(actual)) return null;
  const contra = NOMBRE_ANTERIOR[tipo];
  if (anterior === 0) return actual === 0 ? `Igual que ${contra}` : null;
  const cambio = Math.round(((actual - anterior) / Math.abs(anterior)) * 100);
  if (cambio === 0) return `Igual que ${contra}`;
  return `${cambio > 0 ? '↑' : '↓'} ${Math.abs(cambio)} % frente a ${contra}`;
}

/** Línea del comparativo bajo una cifra. No muestra nada si no hay con qué comparar. */
export function Comparativo({ actual, anterior, periodo }: { actual: number; anterior: number | null | undefined; periodo: Pick<Periodo, 'tipo'> }): JSX.Element | null {
  const t = textoComparativo(actual, anterior, periodo.tipo);
  if (t === null) return null;
  // El color sale del mismo redondeo que el texto: «Igual» nunca va en color de subida o bajada.
  const clase = t.startsWith('↑') ? 'sube' : t.startsWith('↓') ? 'baja' : '';
  return <span class={`comparativo ${clase}`}>{t}</span>;
}
