// Cabecera y menú lateral del panel (pedido de Andres del 29/11/2026: «Crea un menu decente, con sandwich arriba que se
// depliegue a la izquierda, no pongas el menu arriba»).
//
// - Barra superior delgada: botón de hamburguesa a la izquierda, nombre del comercio, persona y cargo, y «Salir».
// - El botón abre, en TODAS las pantallas y anchos, un panel lateral izquierdo con el menú agrupado por sección, con íconos
//   y la pantalla actual marcada. Es modal: el foco queda dentro (Tab da la vuelta), Escape, tocar fuera o elegir una opción
//   lo cierran y el foco vuelve al botón. El botón lleva `aria-expanded` y `aria-controls`.
// - Las opciones de cada sección se reordenan arrastrando (D12) o con Alt+Mayús+flechas; el orden queda en el navegador.
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { UsuarioSesion } from '../sesion/sesion.js';
import { abrirCapa, enfocables, enfocablesVivos } from './capas.js';
import { useGuardia } from './guardia.js';
import { useOrden } from './reordenar.js';

export interface OpcionMenu {
  readonly id: string;
  readonly titulo: string;
}

/** Secciones del menú, en orden. Una pantalla que no figura va a «Otras». */
export const SECCIONES_MENU: readonly { readonly id: string; readonly titulo: string; readonly pantallas: readonly string[] }[] = [
  { id: 'general', titulo: 'General', pantallas: ['inicio', 'reportes'] },
  { id: 'ventas', titulo: 'Ventas', pantallas: ['venta', 'recibos', 'proformas', 'aprobaciones', 'supervision'] },
  { id: 'inventario', titulo: 'Inventario', pantallas: ['inventario', 'mermas'] },
  { id: 'sitio', titulo: 'Sitio web', pantallas: ['catalogo'] },
  { id: 'administracion', titulo: 'Administración', pantallas: ['usuarios', 'tipoCambio', 'configuracion', 'registro', 'respaldo'] },
  { id: 'ayuda', titulo: 'Ayuda', pantallas: ['manual'] },
];

/** Agrupa las opciones visibles por sección (sin secciones vacías); lo desconocido va a «Otras», al final. */
export function agruparMenu(opciones: readonly OpcionMenu[]): { id: string; titulo: string; opciones: OpcionMenu[] }[] {
  const conocidas = new Set(SECCIONES_MENU.flatMap((s) => s.pantallas));
  const grupos = SECCIONES_MENU.map((s) => ({ id: s.id, titulo: s.titulo, opciones: s.pantallas.flatMap((p) => opciones.filter((o) => o.id === p)) }));
  const otras = opciones.filter((o) => !conocidas.has(o.id));
  return [...grupos, { id: 'otras', titulo: 'Otras', opciones: otras }].filter((g) => g.opciones.length > 0);
}

/** Íconos de trazo (24×24), decorativos: el texto de la opción es su nombre. */
const ICONOS: Readonly<Record<string, string>> = {
  inicio: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  reportes: 'M4 20V10M10 20V4M16 20v-8M22 20H2',
  venta: 'M3 4h2l2.4 11h11.2L21 8H6.2M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM18 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  recibos: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  proformas: 'M14 3H6v18h12V7zM14 3v4h4M9 12h6M9 16h6',
  aprobaciones: 'M20 6L9 17l-5-5',
  supervision: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  inventario: 'M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  mermas: 'M12 3l10 18H2zM12 10v4M12 17v.5',
  catalogo: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  usuarios: 'M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 19v-1a3 3 0 0 0-2-2.8M17 5.2a3 3 0 0 1 0 5.6',
  tipoCambio: 'M7 7h13l-3-3M17 17H4l3 3',
  configuracion: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .5-1.5-1.5L17 5l-3-1-1 2h-2L10 4 7 5l.5 2L6 8.5 4 8l-1 3 2 1v0l-2 1 1 3 2-.5L7.5 17 7 19l3 1 1-2h2l1 2 3-1-.5-2 1.5-1.5 2 .5 1-3z',
  registro: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  respaldo: 'M12 3v12M7 10l5 5 5-5M4 17v3h16v-3',
  manual: 'M4 4h7a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-7a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h7z',
};
const ICONO_GENERICO = 'M4 6h16M4 12h16M4 18h16';

function Icono({ id }: { id: string }): JSX.Element {
  return (
    <svg class="menu-icono" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d={ICONOS[id] ?? ICONO_GENERICO} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

/** Una sección del menú con sus opciones reordenables (arrastrar, o Alt+Mayús+flechas). */
function Seccion(p: { id: string; titulo: string; opciones: readonly OpcionMenu[]; seccionActual: string; alAvisar: (t: string) => void; alElegir: (id: string) => void }): JSX.Element {
  const orden = useOrden(`menu.${p.id}`, p.opciones.map((o) => o.id));
  const lista = orden.orden.flatMap((id) => p.opciones.filter((o) => o.id === id));
  const [arrastrando, setArrastrando] = useState<number | null>(null);
  const ul = useRef<HTMLUListElement>(null);
  const mover = (desde: number, hasta: number): void => {
    if (hasta < 0 || hasta >= lista.length || desde === hasta) return;
    orden.mover(desde, hasta);
    p.alAvisar(`${lista[desde]?.titulo ?? ''}: lugar ${hasta + 1} de ${lista.length} en ${p.titulo}.`);
    const id = lista[desde]?.id;
    setTimeout(() => ul.current?.querySelector<HTMLElement>(`a[href="#/${id ?? ''}"]`)?.focus(), 0);
  };
  return (
    <section class="menu-seccion" aria-labelledby={`menu-sec-${p.id}`}>
      <h2 id={`menu-sec-${p.id}`} class="menu-seccion-titulo">
        {p.titulo}
      </h2>
      <ul ref={ul} class="menu-lista">
        {lista.map((o, n) => (
          <li
            key={o.id}
            class={arrastrando === n ? 'arrastrando' : undefined}
            onDragOver={(e) => {
              if (arrastrando !== null) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (arrastrando !== null) mover(arrastrando, n);
              setArrastrando(null);
            }}
          >
            <a
              href={`#/${o.id}`}
              aria-current={p.seccionActual === o.id ? 'page' : undefined}
              // Elegir una opción cierra el menú aunque sea la pantalla actual (la ruta no cambia y no lo cerraría).
              onClick={() => p.alElegir(o.id)}
              draggable
              onDragStart={(e) => {
                setArrastrando(n);
                e.dataTransfer?.setData('text/plain', o.id);
              }}
              onDragEnd={() => setArrastrando(null)}
              onKeyDown={(e) => {
                if (!e.altKey || !e.shiftKey) return;
                if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  mover(n, n - 1);
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  mover(n, n + 1);
                }
              }}
            >
              <Icono id={o.id} />
              <span>{o.titulo}</span>
            </a>
          </li>
        ))}
      </ul>
      {orden.propio && (
        <button
          type="button"
          class="boton-enlace menu-restablecer"
          onClick={() => {
            orden.restablecer();
            p.alAvisar(`Orden de ${p.titulo} restablecido.`);
            // El botón desaparece: el foco pasa a la primera opción de la sección.
            setTimeout(() => ul.current?.querySelector<HTMLElement>('a[href]')?.focus(), 0);
          }}
        >
          Restablecer el orden de {p.titulo}
        </button>
      )}
    </section>
  );
}

export interface PropsCabeceraLateral {
  readonly usuario: UsuarioSesion;
  readonly cargo: string;
  /** Nombre del comercio (o el del panel si no se conoce). */
  readonly nombre: string;
  readonly cargando: boolean;
  readonly menu: readonly OpcionMenu[];
  readonly seccion: string;
  readonly hash: string;
  /** Ruta a la que llevó la redirección inicial: llegar a ella no es navegar, no cierra el menú. */
  readonly redirigidoA: { current: string };
  readonly textoTema: string;
  readonly alternarTema: () => void;
  readonly cerrarSesion: () => void;
}

export function CabeceraLateral(p: PropsCabeceraLateral): JSX.Element {
  const [abierto, setAbierto] = useState(false);
  const [aviso, setAviso] = useState('');
  const boton = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { confirmarSalida } = useGuardia();

  // Si al cerrar el foco vuelve al botón: se hace al soltar la capa (antes el botón está inerte y no lo recibe).
  const devolverFoco = useRef(false);
  const cerrar = (devolver: boolean): void => {
    devolverFoco.current = devolver;
    setAbierto(false);
  };

  // Elegir una opción (cambio de ruta) cierra el menú; la redirección inicial no.
  useEffect(() => {
    if (p.redirigidoA.current !== '' && p.hash === p.redirigidoA.current) {
      p.redirigidoA.current = '';
      return;
    }
    setAbierto(false);
  }, [p.hash]);

  useEffect(() => {
    if (!abierto) return undefined;
    const el = panel.current;
    (el?.querySelector<HTMLElement>('a[aria-current="page"]') ?? el?.querySelector<HTMLElement>('a[href]'))?.focus();
    // Capa modal como los diálogos: el resto de la página queda inerte (también para el cursor del lector de pantalla) y no
    // se desplaza. El velo va marcado `data-capa-viva` para seguir recibiendo el toque que cierra el menú.
    const soltar = el === null ? () => undefined : abrirCapa(el);
    const alTeclear = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        cerrar(true);
        return;
      }
      if (e.key !== 'Tab' || el === null) return;
      // Foco atrapado: Tab y Mayús+Tab dan la vuelta dentro del panel.
      const lista = [...enfocables(el), ...enfocablesVivos()];
      if (lista.length === 0) return;
      const primero = lista[0] as HTMLElement;
      const ultimo = lista[lista.length - 1] as HTMLElement;
      if (e.shiftKey && (document.activeElement === primero || !el.contains(document.activeElement))) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && (document.activeElement === ultimo || !el.contains(document.activeElement))) {
        e.preventDefault();
        primero.focus();
      }
    };
    document.addEventListener('keydown', alTeclear);
    return () => {
      document.removeEventListener('keydown', alTeclear);
      soltar();
      if (devolverFoco.current) boton.current?.focus();
      devolverFoco.current = false;
    };
  }, [abierto]);

  const grupos = agruparMenu(p.menu);
  return (
    <header class="cabecera">
      <div class="cabecera-interior">
        <button
          ref={boton}
          type="button"
          class="boton boton-secundario boton-chico boton-menu"
          aria-label="Menú"
          aria-expanded={abierto}
          aria-controls="menu-lateral"
          onClick={() => setAbierto((a) => !a)}
        >
          <span class="hamburguesa" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </button>
        <span class="marca-nombre">{p.nombre}</span>
        <span class="cabecera-espacio" />
        <span class="texto-suave usuario-actual">
          <span class="usuario-correo">{p.usuario.correo}</span> · {p.cargo}
        </span>
        <button type="button" class="boton boton-secundario boton-chico" onClick={() => confirmarSalida(p.cerrarSesion)}>
          Salir
        </button>
      </div>
      {abierto && <div class="menu-velo" aria-hidden="true" data-capa-viva="" onClick={() => cerrar(true)} />}
      <div
        id="menu-lateral"
        ref={panel}
        class="menu-lateral"
        role="dialog"
        aria-modal="true"
        aria-label="Menú"
        hidden={!abierto}
      >
        <div class="menu-lateral-cabecera">
          <span class="menu-lateral-titulo">{p.nombre}</span>
          <button type="button" class="boton boton-secundario boton-chico" aria-label="Cerrar el menú" onClick={() => cerrar(true)}>
            ✕
          </button>
        </div>
        {p.cargando ? (
          <p class="texto-suave">Cargando…</p>
        ) : (
          <nav aria-label="Menú principal" aria-describedby="ayuda-orden-menu" class="menu-principal">
            {grupos.map((g) => (
              <Seccion key={g.id} id={g.id} titulo={g.titulo} opciones={g.opciones} seccionActual={p.seccion} alAvisar={setAviso} alElegir={(id) => {
                  cerrar(false);
                  // La pantalla actual no cambia de ruta: el foco va a su título (como al navegar), no se pierde en la página.
                  if (id === p.seccion) setTimeout(() => document.querySelector<HTMLElement>('#contenido h1')?.focus(), 0);
                }} />
            ))}
          </nav>
        )}
        <p id="ayuda-orden-menu" class="solo-lectores">
          Para cambiar el orden dentro de una sección, arrastre la opción o use Alt+Mayús+flechas sobre ella.
        </p>
        <p class="solo-lectores" aria-live="polite">
          {aviso}
        </p>
        <div class="menu-lateral-pie">
          <button type="button" class="boton boton-secundario boton-chico" onClick={p.alternarTema}>
            {p.textoTema}
          </button>
        </div>
      </div>
    </header>
  );
}
