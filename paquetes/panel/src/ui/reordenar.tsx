// Reordenar arrastrando (D12, 29/11/2026): tarjetas del Tablero y pestañas del menú. El orden se guarda en el navegador de
// cada persona (D10). Para quien no usa el ratón, cada elemento tiene su asa «Mover»: con las flechas cambia de lugar y un
// aviso para lectores de pantalla dice dónde quedó. «Restablecer orden» vuelve al orden de fábrica.
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { aplicarOrden, borrarPreferencia, esListaDeTextos, guardarPreferencia, leerPreferencia, mover } from '../util/preferencias.js';
import { useApp } from './contexto.js';

export interface ControlOrden {
  /** Ids en el orden en que se muestran. */
  readonly orden: readonly string[];
  readonly mover: (desde: number, hasta: number) => void;
  readonly restablecer: () => void;
  /** ¿La persona cambió el orden de fábrica? */
  readonly propio: boolean;
}

/** Orden guardado de una lista de ids (`nombre` distingue cada lista: `inicio.tarjetas`, `menu`…). */
export function useOrden(nombre: string, ids: readonly string[]): ControlOrden {
  const { usuario } = useApp();
  const [guardado, setGuardado] = useState<string[] | undefined>(() => leerPreferencia(usuario.tenantId, usuario.uid, `orden.${nombre}`, esListaDeTextos));
  const orden = aplicarOrden(ids, (x) => x, guardado);
  return {
    orden,
    propio: guardado !== undefined,
    mover: (desde, hasta) => {
      // Los ids guardados que hoy no se ven (un módulo apagado) conservan su lugar relativo al final del orden guardado.
      const ocultos = (guardado ?? []).filter((x) => !ids.includes(x));
      const nuevo = [...mover(orden, desde, hasta), ...ocultos];
      setGuardado(nuevo);
      guardarPreferencia(usuario.tenantId, usuario.uid, `orden.${nombre}`, nuevo);
    },
    restablecer: () => {
      setGuardado(undefined);
      borrarPreferencia(usuario.tenantId, usuario.uid, `orden.${nombre}`);
    },
  };
}

export interface ElementoReordenable {
  readonly id: string;
  /** Nombre corto para el asa y el aviso («Pendientes»). */
  readonly etiqueta: string;
  readonly contenido: ComponentChildren;
}

/**
 * Lista reordenable: cada elemento se arrastra con el ratón o con el dedo sobre su asa, o se mueve con las flechas desde el
 * asa. Los elementos se pintan en `clase` (la rejilla del Tablero, por ejemplo).
 */
export function Reordenable({ elementos, control, clase, nombre }: { elementos: readonly ElementoReordenable[]; control: ControlOrden; clase: string; nombre: string }): JSX.Element {
  const [arrastrando, setArrastrando] = useState<number | null>(null);
  const [aviso, setAviso] = useState('');
  // Tras mover con el teclado, el foco sigue en el asa del elemento movido (el nodo cambia de lugar en el documento).
  const [enfocar, setEnfocar] = useState<string | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  const idAyuda = `ayuda-orden-${nombre.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
  useEffect(() => {
    if (enfocar === null) return;
    caja.current?.querySelector<HTMLElement>(`[data-asa="${CSS.escape(enfocar)}"]`)?.focus();
    setEnfocar(null);
  }, [enfocar]);
  const porId = new Map(elementos.map((e) => [e.id, e] as const));
  const visibles = control.orden.flatMap((id) => (porId.has(id) ? [porId.get(id) as ElementoReordenable] : []));
  const moverA = (desde: number, hasta: number): void => {
    if (hasta < 0 || hasta >= visibles.length || desde === hasta) return;
    // `visibles` puede tener menos elementos que `control.orden` (una tarjeta oculta): se traduce por id con `indexOf`.
    control.mover(control.orden.indexOf(visibles[desde]?.id ?? ''), control.orden.indexOf(visibles[hasta]?.id ?? ''));
    setAviso(`${visibles[desde]?.etiqueta ?? ''}: posición ${hasta + 1} de ${visibles.length}.`);
    setEnfocar(visibles[desde]?.id ?? null);
  };
  return (
    <>
      <div ref={caja} class={clase} role="group" aria-label={nombre}>
        {visibles.map((e, i) => (
          <div
            key={e.id}
            class={arrastrando === i ? 'reordenable arrastrando' : 'reordenable'}
            onDragOver={(ev) => {
              if (arrastrando !== null) ev.preventDefault();
            }}
            onDrop={(ev) => {
              ev.preventDefault();
              if (arrastrando !== null) moverA(arrastrando, i);
              setArrastrando(null);
            }}
          >
            <button
              type="button"
              class="asa-mover"
              data-asa={e.id}
              draggable
              aria-label={`Mover «${e.etiqueta}»`}
              aria-describedby={idAyuda}
              title="Arrastre para cambiar de lugar"
              onDragStart={(ev) => {
                setArrastrando(i);
                ev.dataTransfer?.setData('text/plain', e.id);
              }}
              onDragEnd={() => setArrastrando(null)}
              onKeyDown={(ev) => {
                if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') {
                  ev.preventDefault();
                  moverA(i, i - 1);
                } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') {
                  ev.preventDefault();
                  moverA(i, i + 1);
                }
              }}
            >
              <span aria-hidden="true">⠿</span>
            </button>
            {e.contenido}
          </div>
        ))}
      </div>
      <p id={idAyuda} class="solo-lectores">
        Arrastre el asa para cambiar el lugar, o use las flechas sobre el asa (con lector de pantalla, en modo de foco).
      </p>
      <p class="solo-lectores" aria-live="polite">
        {aviso}
      </p>
      {control.propio && (
        <p>
          <button
            type="button"
            class="boton boton-secundario boton-chico"
            aria-label={`Restablecer el orden: ${nombre}`}
            onClick={() => {
              control.restablecer();
              setAviso('Orden restablecido.');
              // El botón desaparece: el foco pasa al grupo reordenado, no al cuerpo de la página.
              setTimeout(() => {
                if (caja.current !== null) {
                  caja.current.tabIndex = -1;
                  caja.current.focus();
                }
              }, 0);
            }}
          >
            Restablecer orden
          </button>
        </p>
      )}
    </>
  );
}
