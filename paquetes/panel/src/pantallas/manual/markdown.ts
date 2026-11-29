// Lector de markdown mínimo y seguro para el manual: produce un árbol de nodos; nunca HTML. Lo que no entiende queda como texto.

export type Linea =
  | { readonly t: 'texto'; readonly v: string }
  | { readonly t: 'negrita'; readonly hijos: readonly Linea[] }
  | { readonly t: 'codigo'; readonly v: string }
  /** `ref` es el id del capítulo destino; `''` es la introducción. */
  | { readonly t: 'enlace'; readonly ref: string; readonly hijos: readonly Linea[] };

export interface Item {
  readonly hijos: readonly Linea[];
  readonly sub: readonly Lista[];
}
export interface Lista {
  readonly t: 'lista';
  readonly ordenada: boolean;
  /** Número del primer ítem de una lista numerada (las listas cortadas por otro bloque siguen su cuenta). */
  readonly inicio: number;
  readonly items: readonly Item[];
}
export type Bloque =
  | { readonly t: 'titulo'; readonly nivel: 1 | 2 | 3 | 4 | 5 | 6; readonly hijos: readonly Linea[] }
  | { readonly t: 'parrafo'; readonly hijos: readonly Linea[] }
  | Lista
  | { readonly t: 'tabla'; readonly cabecera: readonly (readonly Linea[])[]; readonly filas: readonly (readonly (readonly Linea[])[])[] };

/** Devuelve el id del capítulo (`''` = introducción) al que apunta un destino, o `null` si no es un capítulo (entonces el enlace queda como texto). */
export type ResolverEnlace = (destino: string) => string | null;

const COMENTARIO = /<!--[\s\S]*?-->/g;
const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Id de pantalla declarado en un comentario `<!-- pantalla: <id> -->`, o `null`. */
export function idDePantalla(texto: string): string | null {
  return /<!--\s*pantalla:\s*([A-Za-z0-9_-]+)\s*-->/.exec(texto)?.[1] ?? null;
}

export function leerLinea(s: string, resolver: ResolverEnlace): Linea[] {
  const salida: Linea[] = [];
  let desde = 0;
  for (const m of s.matchAll(INLINE)) {
    const ini = m.index ?? 0;
    if (ini > desde) salida.push({ t: 'texto', v: s.slice(desde, ini) });
    if (m[1] !== undefined) salida.push({ t: 'codigo', v: m[1] });
    else if (m[2] !== undefined) salida.push({ t: 'negrita', hijos: leerLinea(m[2], resolver) });
    else {
      const hijos = leerLinea(m[3] ?? '', resolver);
      const ref = resolver((m[4] ?? '').split('#')[0] ?? '');
      if (ref === null) salida.push(...hijos);
      else salida.push({ t: 'enlace', ref, hijos });
    }
    desde = ini + m[0].length;
  }
  if (desde < s.length) salida.push({ t: 'texto', v: s.slice(desde) });
  return salida;
}

const ES_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const ES_TITULO = /^(#{1,6})\s+(.*)$/;

function celdas(linea: string): string[] {
  return linea.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}
const esSeparador = (l: string): boolean => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l);

interface Nivel {
  readonly sangria: number;
  readonly ordenada: boolean;
  readonly items: { hijos: Linea[]; sub: Lista[] }[];
  readonly lista: Lista;
}

/** Quita los comentarios `<!-- … -->` hasta que no quede ninguno (un recorte puede armar otro, p. ej. `<!<!-- x -->-- y -->`). */
export function sinComentarios(texto: string): string {
  let antes: string;
  let ahora = texto;
  do {
    antes = ahora;
    ahora = ahora.replace(COMENTARIO, '');
  } while (ahora !== antes);
  return ahora;
}

export function leerMarkdown(texto: string, resolver: ResolverEnlace = () => null): Bloque[] {
  const lineas = sinComentarios(texto).replace(/\r\n?/g, '\n').split('\n');
  const bloques: Bloque[] = [];
  let parrafo: string[] = [];
  let pila: Nivel[] = [];
  const cerrarParrafo = (): void => {
    if (parrafo.length > 0) bloques.push({ t: 'parrafo', hijos: leerLinea(parrafo.join(' '), resolver) });
    parrafo = [];
  };
  const nuevaLista = (sangria: number, ordenada: boolean, inicio: number): Nivel => {
    const items: Nivel['items'] = [];
    return { sangria, ordenada, items, lista: { t: 'lista', ordenada, inicio, items } };
  };

  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i] ?? '';
    if (l.trim() === '') {
      cerrarParrafo();
      pila = [];
      continue;
    }
    const titulo = ES_TITULO.exec(l);
    if (titulo !== null) {
      cerrarParrafo();
      pila = [];
      bloques.push({ t: 'titulo', nivel: (titulo[1] ?? '#').length as 1 | 2 | 3 | 4 | 5 | 6, hijos: leerLinea((titulo[2] ?? '').trim(), resolver) });
      continue;
    }
    if (l.trimStart().startsWith('|')) {
      cerrarParrafo();
      pila = [];
      const filas: string[] = [];
      while (i < lineas.length && (lineas[i] ?? '').trimStart().startsWith('|')) filas.push(lineas[i++] ?? '');
      i--;
      const sep = filas[1] !== undefined && esSeparador(filas[1]);
      const cuerpo = (sep ? filas.slice(2) : filas.slice(1)).filter((f) => !esSeparador(f));
      bloques.push({
        t: 'tabla',
        cabecera: celdas(filas[0] ?? '').map((c) => leerLinea(c, resolver)),
        filas: cuerpo.map((f) => celdas(f).map((c) => leerLinea(c, resolver))),
      });
      continue;
    }
    const item = ES_ITEM.exec(l);
    if (item !== null) {
      cerrarParrafo();
      const sangria = (item[1] ?? '').length;
      const ordenada = /\d/.test(item[2] ?? '');
      while (pila.length > 0 && (pila[pila.length - 1] as Nivel).sangria > sangria) pila.pop();
      let tope = pila[pila.length - 1];
      if (tope !== undefined && tope.sangria === sangria && tope.ordenada !== ordenada) {
        pila.pop();
        tope = undefined;
      }
      if (tope === undefined || tope.sangria < sangria) {
        const nivel = nuevaLista(sangria, ordenada, ordenada ? Number.parseInt(item[2] ?? '1', 10) : 1);
        const padre = tope?.items[tope.items.length - 1];
        if (padre === undefined) bloques.push(nivel.lista);
        else padre.sub.push(nivel.lista);
        pila.push(nivel);
        tope = nivel;
      }
      tope.items.push({ hijos: leerLinea(item[3] ?? '', resolver), sub: [] });
      continue;
    }
    // Línea de continuación de un ítem (sangrada) o de un párrafo.
    const ultimo = pila.length > 0 ? (pila[pila.length - 1] as Nivel).items : undefined;
    const previo = ultimo?.[ultimo.length - 1];
    if (previo !== undefined && /^\s/.test(l)) {
      previo.hijos = [...previo.hijos, { t: 'texto', v: ' ' }, ...leerLinea(l.trim(), resolver)];
      continue;
    }
    pila = [];
    parrafo.push(l.trim());
  }
  cerrarParrafo();
  return bloques;
}
