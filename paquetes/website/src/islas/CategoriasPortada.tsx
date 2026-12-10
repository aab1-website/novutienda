import { useEffect, useMemo, useState } from 'preact/hooks';
import { agotadosAhora } from '../lib/disponibilidad-viva.js';
import { anuncioPortada, TOPE_PORTADA, totalPortada, visiblesEscritos, type ItemPortada } from '../lib/portada.js';

interface Props {
  categorias: readonly { id: string; nombre: string; href: string }[];
  /** Todos los productos a la venta (id y categoría, con los destacados primero y luego el orden del catálogo): la grilla del HTML trae su parte. */
  items: readonly ItemPortada[];
  tope?: number;
}

/**
 * Chips de categoría de la portada. Sin JavaScript son enlaces a `/productos/<categoría>` y la grilla muestra las primeras tarjetas;
 * con JavaScript, tocar un chip filtra la grilla ahí mismo (muestra u oculta las tarjetas ya escritas) sin cambiar de página.
 * Un clic con Ctrl, Mayús o botón central conserva el comportamiento de enlace.
 */
export default function CategoriasPortada({ categorias, items, tope = TOPE_PORTADA }: Props) {
  const [elegida, setElegida] = useState<string | null>(null);
  // Solo se anuncia tras tocar un chip, no al cargar la página.
  const [cambio, setCambio] = useState(false);
  // Agotados AHORA (la misma regla del catálogo y la ficha): no se ofrecen en la portada, se ocultan.
  const [agotados, setAgotados] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let vivo = true;
    void agotadosAhora(items.map((i) => i.id)).then((a) => { if (vivo) setAgotados(a); });
    return () => { vivo = false; };
  }, [items]);
  const vivos = useMemo(() => items.filter((i) => !agotados.has(i.id)), [items, agotados]);

  useEffect(() => {
    const tarjetas = Array.from(document.querySelectorAll<HTMLElement>('#portada-grilla [data-portada-id]'));
    const visibles = visiblesEscritos(vivos, elegida, new Set(tarjetas.map((t) => t.dataset['portadaId'] ?? '')), tope);
    for (const el of tarjetas) el.hidden = !visibles.has(el.dataset['portadaId'] ?? '');
    // Sin nada con stock en la selección: se muestra el aviso (ya escrito, oculto) y no el enlace.
    const vacio = document.getElementById('portada-sin-stock');
    if (vacio !== null) vacio.hidden = visibles.size > 0 || agotados.size === 0;
    // El enlace «Ver todos» de debajo de la grilla (ya escrito en el HTML) sigue a la selección.
    const enlace = document.getElementById('portada-ver-todos');
    const c = categorias.find((x) => x.id === elegida);
    if (enlace !== null) {
      enlace.parentElement?.toggleAttribute('hidden', visibles.size === 0 && agotados.size > 0);
      enlace.setAttribute('href', c?.href ?? '/productos');
      enlace.textContent = `${c === undefined ? 'Ver todos los productos' : `Ver todos de ${c.nombre}`} (${totalPortada(vivos, elegida)})`;
    }
  }, [elegida, vivos, agotados, tope, categorias]);

  const anuncio = anuncioPortada(categorias.find((c) => c.id === elegida)?.nombre ?? null, totalPortada(vivos, elegida));
  const elegir = (e: MouseEvent, id: string | null): void => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setElegida(id);
    setCambio(true);
  };
  return (
    <>
      <nav class="portada-chips" aria-label="Categorías de productos">
        <ul>
          <li><a class="chip" href="/productos" aria-current={elegida === null ? 'true' : undefined} onClick={(e) => elegir(e, null)}>Todos</a></li>
          {categorias.map((c) => (
            <li key={c.id}><a class="chip" href={c.href} aria-current={elegida === c.id ? 'true' : undefined} onClick={(e) => elegir(e, c.id)}>{c.nombre}</a></li>
          ))}
        </ul>
      </nav>
      <p class="solo-lectores" role="status" aria-live="polite">{cambio ? anuncio : ''}</p>
    </>
  );
}
