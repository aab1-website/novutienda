// Contenido del manual: se genera en la compilación desde `docs/manual/*.md` (nada se copia a mano en el código).
import { idDePantalla, leerMarkdown, type Bloque } from './markdown.js';

// Solo los capítulos numerados y la introducción: una nota interna en esa carpeta no entra al JS público.
const ARCHIVOS: Record<string, string> = {
  ...import.meta.glob<string>('../../../../../docs/manual/[0-9]*.md', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob<string>('../../../../../docs/manual/README.md', { query: '?raw', import: 'default', eager: true }),
};

export interface Capitulo {
  /** Id de la pantalla del panel (`<!-- pantalla: <id> -->`). */
  readonly id: string;
  readonly archivo: string;
  readonly bloques: readonly Bloque[];
}

const nombre = (ruta: string): string => ruta.slice(ruta.lastIndexOf('/') + 1);

/** Archivo del manual → id de capítulo (`''` para la introducción). */
const ID_POR_ARCHIVO = new Map<string, string>();
for (const [ruta, texto] of Object.entries(ARCHIVOS)) {
  const archivo = nombre(ruta);
  if (archivo === 'README.md') ID_POR_ARCHIVO.set(archivo, '');
  else {
    const id = idDePantalla(texto);
    if (id !== null) ID_POR_ARCHIVO.set(archivo, id);
  }
}
const resolver = (destino: string): string | null => ID_POR_ARCHIVO.get(nombre(destino)) ?? null;

export const INTRODUCCION: readonly Bloque[] = leerMarkdown(
  Object.entries(ARCHIVOS).find(([ruta]) => nombre(ruta) === 'README.md')?.[1] ?? '',
  resolver,
);

/** Capítulos por orden alfabético de archivo (el orden de lectura); la página los ordena como el menú. */
export const CAPITULOS: readonly Capitulo[] = Object.entries(ARCHIVOS)
  .sort(([a], [b]) => a.localeCompare(b))
  .flatMap(([ruta, texto]) => {
    const id = idDePantalla(texto);
    return id === null ? [] : [{ id, archivo: nombre(ruta), bloques: leerMarkdown(texto, resolver) }];
  });
