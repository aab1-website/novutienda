// WE-19: con productos publicados pero agotados (ocultos), el sitio no dice «Pronto publicaremos nuestro catálogo».
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TEXTO_SIN_EXISTENCIAS, TEXTO_SIN_PUBLICAR, motivoVacio, textoVacio } from '@novutienda/website';

const SRC = join(fileURLToPath(new URL('../../', import.meta.url)), 'paquetes/website/src');
const leer = (ruta: string): string => readFileSync(join(SRC, ruta), 'utf8');

describe('texto de la lista vacía', () => {
  it('sin nada publicado conserva «Pronto publicaremos»', () => {
    expect(textoVacio(motivoVacio(0, 0), false)).toBe(TEXTO_SIN_PUBLICAR);
  });
  it('publicados y todos sin existencias dice otra cosa, cierta, y remite a WhatsApp', () => {
    const t = textoVacio(motivoVacio(3, 0), true);
    expect(t).toBe('En este momento no tenemos productos disponibles en esta sección. Escríbenos por WhatsApp y te avisamos cuando lleguen.');
    expect(t).not.toMatch(/Pronto publicaremos/);
  });
  it('sin botón en el bloque no invita a WhatsApp', () => {
    const t = textoVacio(motivoVacio(3, 0), false);
    expect(t).not.toMatch(/WhatsApp/);
    expect(t).not.toMatch(/Pronto publicaremos/);
    expect(textoVacio(motivoVacio(0, 0), false)).toBe(TEXTO_SIN_PUBLICAR);
  });
  it('las listas y la portada eligen el motivo según los publicados', () => {
    expect(leer('componentes/Catalogo.astro')).toContain('motivoVacio(publicados, productos.length)');
    expect(leer('pages/index.astro')).toContain('motivoVacio(contenido.productos.length, 0)');
    expect(leer('componentes/CatalogoVacio.astro')).not.toMatch(/'Pronto publicaremos nuestro catálogo\./);
    expect(TEXTO_SIN_EXISTENCIAS).toContain('WhatsApp');
  });
});
