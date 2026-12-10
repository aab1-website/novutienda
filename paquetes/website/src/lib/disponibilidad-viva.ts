/** Disponibilidad viva (`/api/disponibilidad`, la regla de existencias públicas del sitio): ids que están agotados AHORA. */
const POR_LLAMADA = 50;

export async function agotadosAhora(ids: readonly string[], base = '/api/disponibilidad'): Promise<ReadonlySet<string>> {
  const agotados = new Set<string>();
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += POR_LLAMADA) lotes.push(ids.slice(i, i + POR_LLAMADA));
  await Promise.all(lotes.map(async (lote) => {
    try {
      const r = await fetch(`${base}?ids=${lote.join(',')}`, { headers: { Accept: 'application/json' } });
      if (!r.ok) return;
      const j = (await r.json()) as { disponibilidad?: Record<string, string> };
      for (const [id, v] of Object.entries(j.disponibilidad ?? {})) if (v === 'agotado') agotados.add(id);
    } catch {
      // Sin respuesta se queda lo del build: no se oculta nada por error.
    }
  }));
  return agotados;
}

export type EstadoFicha = 'disponible' | 'agotado' | null;

/**
 * Disponibilidad de UN producto para la ficha. `null` = no se pudo saber (error de red, respuesta no válida, id desconocido o más de
 * `esperaMs`): quien llama no debe afirmar nada.
 */
export async function consultarDisponibilidad(id: string, apiBase = '', esperaMs = 5000, buscar: typeof fetch = fetch): Promise<EstadoFicha> {
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), esperaMs);
  try {
    const r = await buscar(`${apiBase}/api/disponibilidad?ids=${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' }, signal: control.signal });
    if (!r.ok) return null;
    const j = (await r.json()) as { disponibilidad?: Record<string, string> } | null;
    const v = j?.disponibilidad?.[id];
    return v === 'disponible' || v === 'agotado' ? v : null;
  } catch {
    return null;
  } finally {
    clearTimeout(reloj);
  }
}

/** Línea de estado de la ficha: sin respuesta válida no hay línea (nunca «Consultando…» para siempre). */
export const textoEstadoFicha = (fase: 'consultando' | 'sin-dato' | 'conocida', hay: boolean): string | null =>
  fase === 'sin-dato' ? null : fase === 'consultando' ? 'Consultando…' : hay ? 'Disponible' : 'Agotado';
