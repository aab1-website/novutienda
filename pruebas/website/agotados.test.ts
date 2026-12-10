// Agotados: portada, lista vacía, HTML estático y JSON-LD de la ficha, y robots.txt con el mapa del sitio.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { consultarDisponibilidad, textoEstadoFicha, visiblesEscritos, contenidoEjemplo, jsonLdProducto, textoRobots, TEXTO_SIN_EXISTENCIAS } from '@novutienda/website';

const SRC = join(fileURLToPath(new URL('../../', import.meta.url)), 'paquetes/website/src');
const leer = (ruta: string): string => readFileSync(join(SRC, ruta), 'utf8');

describe('portada: la misma regla de disponibilidad que el catálogo', () => {
  const isla = leer('islas/CategoriasPortada.tsx');
  it('consulta la disponibilidad viva y oculta los agotados (no ofrece comprar)', () => {
    expect(isla).toContain("agotadosAhora(items.map((i) => i.id))");
    expect(isla).toContain('!agotados.has(i.id)');
    expect(isla).toContain('visiblesEscritos(vivos, elegida');
    expect(isla).toContain('totalPortada(vivos, elegida)');
  });
  it('con todo agotado muestra el aviso de sin existencias, ya escrito en la portada', () => {
    expect(isla).toContain("getElementById('portada-sin-stock')");
    expect(leer('pages/index.astro')).toMatch(/id="portada-sin-stock" hidden><CatalogoVacio conBoton motivo="sin-existencias"/);
  });
});

describe('catálogo y categorías: nunca una lista en blanco', () => {
  const isla = leer('islas/RefinarCatalogo.tsx');
  it('si todas las tarjetas de la página quedan ocultas se pinta el aviso con WhatsApp', () => {
    expect(isla).toContain('tarjetas.every((t) => t.hidden)');
    expect(isla).toContain('TEXTO_SIN_EXISTENCIAS');
    expect(isla).toContain('enlaceWhatsApp(whatsapp');
    expect(TEXTO_SIN_EXISTENCIAS).toMatch(/no tenemos productos disponibles.*WhatsApp/);
  });
  it('sin stock en todo el alcance se oculta la paginación; con stock en otras páginas se enlaza a la primera', () => {
    expect(isla).toContain("el.hidden = hay || vacio === 'todo'");
    expect(isla).toContain("vacio === 'pagina'");
    expect(leer('componentes/Catalogo.astro')).toContain('base={base}');
  });
});

describe('ficha: ni el HTML estático ni el JSON-LD afirman existencias', () => {
  it('el estado de disponibilidad dice «Consultando…» hasta que responde la API', () => {
    const b = leer('islas/BotonComprar.tsx');
    expect(b).toContain('textoEstadoFicha(');
    expect(b).toContain('setConsultada(true)');
  });
  it('JSON-LD: nunca InStock; solo OutOfStock si el build lo vio agotado', () => {
    const c = contenidoEjemplo;
    const base = c.productos.find((p) => p.precioUsd.BO > 0 || p.precioUsd.AR > 0);
    expect(base).toBeDefined();
    const p = base!;
    const hay = jsonLdProducto({ ...p, disponible: true }, c) as { offers?: { availability?: string }[] };
    const no = jsonLdProducto({ ...p, disponible: false }, c) as { offers?: { availability?: string }[] };
    expect(JSON.stringify(hay)).not.toContain('InStock');
    expect(hay.offers?.[0]?.availability).toBeUndefined();
    expect(no.offers?.[0]?.availability).toBe('https://schema.org/OutOfStock');
  });
});

describe('robots.txt', () => {
  it('en producción apunta al sitemap con URL absoluta', () => {
    expect(textoRobots('production', 'https://tienda.example')).toContain('Sitemap: https://tienda.example/sitemap.xml\n');
    expect(textoRobots('production', 'https://tienda.example/')).toContain('Sitemap: https://tienda.example/sitemap.xml\n');
  });
  it('sin origen no inventa la línea; fuera de producción solo prohíbe', () => {
    expect(textoRobots('production')).not.toContain('Sitemap');
    expect(textoRobots('staging', 'https://tienda.example')).toBe('User-agent: *\nDisallow: /\n');
  });
});

describe('ficha: sin respuesta válida no queda «Consultando…»', () => {
  const resp = (cuerpo: unknown, ok = true): typeof fetch => (async () => ({ ok, json: async () => cuerpo })) as unknown as typeof fetch;
  it('error de red, respuesta no ok, id desconocido y demora dan null', async () => {
    expect(await consultarDisponibilidad('a', '', 50, (async () => { throw new Error('red'); }) as typeof fetch)).toBeNull();
    expect(await consultarDisponibilidad('a', '', 50, resp({}, false))).toBeNull();
    expect(await consultarDisponibilidad('a', '', 50, resp({ disponibilidad: { b: 'agotado' } }))).toBeNull();
    const lento = ((_u: string, init?: RequestInit) => new Promise((_r, rech) => init?.signal?.addEventListener('abort', () => rech(new Error('abort'))))) as unknown as typeof fetch;
    expect(await consultarDisponibilidad('a', '', 20, lento)).toBeNull();
  });
  it('respuesta válida da el estado', async () => {
    expect(await consultarDisponibilidad('a', '', 50, resp({ disponibilidad: { a: 'agotado' } }))).toBe('agotado');
    expect(await consultarDisponibilidad('a', '', 50, resp({ disponibilidad: { a: 'disponible' } }))).toBe('disponible');
  });
  it('el texto: sin dato no hay línea; consultando es transitorio', () => {
    expect(textoEstadoFicha('sin-dato', true)).toBeNull();
    expect(textoEstadoFicha('consultando', true)).toBe('Consultando…');
    expect(textoEstadoFicha('conocida', false)).toBe('Agotado');
  });
});

describe('portada: el aviso se calcula con las tarjetas realmente escritas', () => {
  const items = [{ id: 'a', categoria: 'x' }, { id: 'b', categoria: 'x' }, { id: 'c', categoria: 'x' }];
  it('si las escritas de un chip están agotadas, no queda ninguna visible aunque haya más con stock sin escribir', () => {
    const vivos = items.filter((i) => i.id === 'c'); // a y b agotados; c tiene stock pero no se escribió
    expect(visiblesEscritos(vivos, 'x', new Set(['a', 'b'])).size).toBe(0);
    expect(visiblesEscritos(vivos, 'x', new Set(['a', 'b', 'c'])).has('c')).toBe(true);
  });
});
