import type { ComponentChildren, JSX, RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { ITEMS_MENU } from '../../util/menu.js';
import { useApp } from '../../ui/contexto.js';
import { CAPITULOS, INTRODUCCION, type Capitulo } from './capitulos.js';
import type { Bloque, Item, Linea, Lista } from './markdown.js';
import './manual.css';

type Visible = (ref: string) => boolean;

function Lineas({ lineas, visible }: { lineas: readonly Linea[]; visible: Visible }): JSX.Element {
  return (
    <>
      {lineas.map((n, i) => {
        if (n.t === 'texto') return n.v;
        if (n.t === 'codigo') return <code key={i}>{n.v}</code>;
        if (n.t === 'negrita') return <strong key={i}><Lineas lineas={n.hijos} visible={visible} /></strong>;
        const dentro = <Lineas lineas={n.hijos} visible={visible} />;
        return visible(n.ref) ? <a key={i} href={n.ref === '' ? '#/manual' : `#/manual/${n.ref}`}>{dentro}</a> : <span key={i}>{dentro}</span>;
      })}
    </>
  );
}

function ListaVista({ lista, visible }: { lista: Lista; visible: Visible }): JSX.Element {
  const Etiqueta = lista.ordenada ? 'ol' : 'ul';
  return (
    <Etiqueta {...(lista.ordenada && lista.inicio !== 1 ? { start: lista.inicio } : {})}>
      {lista.items.map((it: Item, i) => (
        <li key={i}>
          <Lineas lineas={it.hijos} visible={visible} />
          {it.sub.map((s, j) => <ListaVista key={j} lista={s} visible={visible} />)}
        </li>
      ))}
    </Etiqueta>
  );
}

/** Texto plano de una línea del manual (para buscar la sección de una pestaña por su título). */
export const textoPlano = (lineas: readonly Linea[]): string =>
  lineas.map((n) => (n.t === 'texto' || n.t === 'codigo' ? n.v : textoPlano(n.hijos))).join('');

/**
 * Índice del título de la sección de una pestaña («Pestaña «Traspasos»»), buscado por el nombre que la pestaña tiene en
 * la pantalla; -1 si el capítulo no tiene esa sección (entonces se abre el capítulo desde arriba).
 */
export function indiceSeccion(bloques: readonly Bloque[], pestana: string | null): number {
  if (pestana === null || pestana === '') return -1;
  const buscado = `Pestaña «${pestana}»`;
  return bloques.findIndex((b) => b.t === 'titulo' && b.nivel > 1 && textoPlano(b.hijos).trim().startsWith(buscado));
}

function BloqueVista({ b, visible, destino }: { b: Bloque; visible: Visible; destino?: RefObject<HTMLHeadingElement> }): JSX.Element {
  switch (b.t) {
    case 'titulo': {
      const H = (`h${Math.max(2, b.nivel)}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6');
      return destino === undefined ? (
        <H><Lineas lineas={b.hijos} visible={visible} /></H>
      ) : (
        <H ref={destino} tabIndex={-1} class="manual-destino"><Lineas lineas={b.hijos} visible={visible} /></H>
      );
    }
    case 'parrafo':
      return <p><Lineas lineas={b.hijos} visible={visible} /></p>;
    case 'lista':
      return <ListaVista lista={b} visible={visible} />;
    case 'tabla':
      return (
        <div class="manual-tabla">
          <table>
            <thead><tr>{b.cabecera.map((c, i) => <th key={i} scope="col"><Lineas lineas={c} visible={visible} /></th>)}</tr></thead>
            <tbody>
              {b.filas.map((f, i) => <tr key={i}>{f.map((c, j) => <td key={j}><Lineas lineas={c} visible={visible} /></td>)}</tr>)}
            </tbody>
          </table>
        </div>
      );
  }
}

/** El primer título (`#`) lo reemplaza el `<h1>` de la página, que usa el nombre que el menú da a la pantalla. */
const sinTituloPrincipal = (bloques: readonly Bloque[]): readonly Bloque[] => (bloques[0]?.t === 'titulo' && bloques[0].nivel === 1 ? bloques.slice(1) : bloques);

export function PantallaManual({ sub }: { sub: string }): JSX.Element {
  const { usuario, puedeVer } = useApp();
  const h1 = useRef<HTMLHeadingElement>(null);
  const seccion = useRef<HTMLHeadingElement>(null);
  // `#/manual/<pantalla>?pestana=<título>`: la ayuda de una pestaña abre el capítulo en su sección.
  const [capitulo = '', consulta = ''] = sub.split('?');
  const pestana = new URLSearchParams(consulta).get('pestana');
  const ordenDe = (id: string): number => ITEMS_MENU.findIndex((i) => i.id === id);
  const tituloMenu = (id: string): string => {
    const i = ITEMS_MENU.find((x) => x.id === id);
    return i?.tituloPorRol?.[usuario.rol] ?? i?.titulo ?? id;
  };
  const visibles: Capitulo[] = CAPITULOS.filter((c) => puedeVer(c.id)).sort((x, y) => ordenDe(x.id) - ordenDe(y.id));
  const actual = visibles.find((c) => c.id === capitulo);
  const visible: Visible = (ref) => ref === '' || visibles.some((c) => c.id === ref);
  const tituloDe = (c: Capitulo): string => tituloMenu(c.id);
  const titulo = actual === undefined ? 'Manual' : tituloDe(actual);
  const bloques = sinTituloPrincipal(actual === undefined ? INTRODUCCION : actual.bloques);
  const destino = actual === undefined ? -1 : indiceSeccion(bloques, pestana);
  // Al cambiar de capítulo el foco pasa al título y la página vuelve arriba; con sección, el foco y la vista van a ella.
  useEffect(() => {
    // Solo si ESTE render encontró la sección: Preact no limpia la ref de un título que sigue en pantalla sin ella.
    if (destino >= 0 && seccion.current !== null) {
      // Diferido: el marco enfoca el título al cambiar de sección y, al venir de otra pantalla, correría después de este efecto.
      const id = setTimeout(() => {
        const el = seccion.current;
        if (el === null) return;
        el.focus();
        if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' });
      }, 0);
      return () => clearTimeout(id);
    }
    h1.current?.focus();
    if (typeof window.scrollTo === 'function') {
      try {
        window.scrollTo(0, 0);
      } catch {
        /* jsdom no lo implementa */
      }
    }
  }, [sub]);
  const Indice = (): ComponentChildren => (
    <nav class="manual-indice" aria-label="Índice del manual">
      <h2>Índice</h2>
      <ul>
        <li><a href="#/manual" aria-current={actual === undefined ? 'page' : undefined}>Introducción</a></li>
        {visibles.map((c) => <li key={c.id}><a href={`#/manual/${c.id}`} aria-current={actual?.id === c.id ? 'page' : undefined}>{tituloDe(c)}</a></li>)}
      </ul>
    </nav>
  );
  return (
    <div>
      <h1 ref={h1} tabIndex={-1}>{titulo}</h1>
      {actual !== undefined && <a class="manual-volver" href="#/manual">Volver al índice</a>}
      <div class="manual">
        <Indice />
        <article class="manual-texto">
          {bloques.map((b, i) => <BloqueVista key={i} b={b} visible={visible} {...(i === destino ? { destino: seccion } : {})} />)}
        </article>
      </div>
    </div>
  );
}
