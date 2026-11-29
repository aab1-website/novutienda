import { describe, expect, it } from 'vitest';
import { CAPITULOS, INTRODUCCION } from './capitulos.js';
import { idDePantalla, leerLinea, leerMarkdown, sinComentarios, type Bloque, type Linea, type Lista } from './markdown.js';
import { PANTALLAS } from '../../util/pantallas.generado.js';

const resolver = (d: string): string | null => (d === '01-venta.md' ? 'venta' : d === 'README.md' ? '' : null);
const texto = (ls: readonly Linea[]): string => ls.map((l) => (l.t === 'texto' || l.t === 'codigo' ? l.v : texto(l.hijos))).join('');

describe('lector de markdown', () => {
  it('quita comentarios anidados o armados al recortar, sin dejar «<!--»', () => {
    expect(sinComentarios('a<!<!-- x -->-- y -->b')).toBe('ab');
    expect(sinComentarios('<!-- uno --><!-- dos -->texto')).toBe('texto');
  });

  it('lee títulos, párrafos (unidos por línea) y descarta comentarios', () => {
    const b = leerMarkdown('<!-- pantalla: venta -->\n# Uno\n\n## Dos\n### Tres\n#### Cuatro\n\nlínea a\nlínea b\n<!-- nota\ninterna -->\n', resolver);
    expect(b.map((x) => (x.t === 'titulo' ? x.nivel : x.t))).toEqual([1, 2, 3, 4, 'parrafo']);
    expect(b[4]?.t === 'parrafo' && texto(b[4].hijos)).toBe('línea a línea b');
  });
  it('lee el id de pantalla del comentario', () => {
    expect(idDePantalla('<!-- pantalla: tipoCambio -->\n# X')).toBe('tipoCambio');
    expect(idDePantalla('# X')).toBeNull();
  });
  it('lee negrita, código y enlaces', () => {
    const l = leerLinea('a **fuerte con `cod`** y `x` y [Venta](01-venta.md#a) y [otro](otro.md) y [web](https://ejemplo.test)', resolver);
    expect(l.filter((n) => n.t === 'enlace').map((n) => (n.t === 'enlace' ? n.ref : ''))).toEqual(['venta']);
    expect(l.filter((n) => n.t === 'negrita' || n.t === 'codigo')).toHaveLength(2);
    expect(l.find((n) => n.t === 'enlace')).toMatchObject({ ref: 'venta' });
    expect(texto(l)).toBe('a fuerte con cod y x y Venta y otro y web');
    expect(l.some((n) => n.t === 'enlace' && n.ref !== 'venta')).toBe(false);
  });
  it('lee listas con viñetas, numeradas y anidadas por sangría', () => {
    const b = leerMarkdown('1. uno\n   - a\n   - b\n     - b1\n2. dos\n\n- x\n- y', resolver);
    expect(b).toHaveLength(2);
    const [num, vin] = b;
    expect(num).toMatchObject({ t: 'lista', ordenada: true });
    if (num?.t !== 'lista' || vin?.t !== 'lista') throw new Error('listas');
    expect(num.items).toHaveLength(2);
    const sub = num.items[0]?.sub[0];
    expect(sub?.ordenada).toBe(false);
    expect(sub?.items).toHaveLength(2);
    expect(sub?.items[1]?.sub[0]?.items).toHaveLength(1);
    expect(vin.ordenada).toBe(false);
    expect(vin.items).toHaveLength(2);
  });
  it('una lista numerada cortada conserva su número inicial y #####/###### son subtítulos', () => {
    const b = leerMarkdown('1. a\n\ntexto\n\n2. b\n3. c\n\n##### Menor\n###### Mínimo', resolver);
    const l = b.filter((x) => x.t === 'lista');
    expect(l.map((x) => x.t === 'lista' && x.inicio)).toEqual([1, 2]);
    expect(b.slice(-2).map((x) => x.t === 'titulo' && x.nivel)).toEqual([5, 6]);
  });
  it('lee tablas con cabecera y filas', () => {
    const b = leerMarkdown('| A | B |\n|---|---|\n| 1 | **2** |\n| 3 | 4 |', resolver);
    expect(b[0]).toMatchObject({ t: 'tabla' });
    if (b[0]?.t !== 'tabla') throw new Error('tabla');
    expect(b[0].cabecera.map(texto)).toEqual(['A', 'B']);
    expect(b[0].filas.map((f) => f.map(texto))).toEqual([['1', '2'], ['3', '4']]);
  });
  it('el HTML del texto sale como texto, nunca como elemento', () => {
    const b = leerMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>', resolver);
    expect(b.map((x) => (x.t === 'parrafo' ? texto(x.hijos) : ''))).toEqual(['<script>alert(1)</script>', '<img src=x onerror=alert(1)>']);
    expect(b.flatMap((x) => (x.t === 'parrafo' ? x.hijos.map((n) => n.t) : []))).toEqual(['texto', 'texto']);
  });
});

describe('contenido real de docs/manual', () => {
  const ACTUALES = ['venta', 'recibos', 'inventario', 'mermas', 'aprobaciones', 'supervision', 'catalogo', 'usuarios', 'tipoCambio', 'configuracion'];
  it('cada capítulo apunta a una pantalla válida y sin repetirse', () => {
    const ids = CAPITULOS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(PANTALLAS.some((p) => p.id === id && p.id !== 'manual'), id).toBe(true);
  });
  it('las diez pantallas actuales tienen capítulo y hay introducción', () => {
    for (const id of ACTUALES) expect(CAPITULOS.some((c) => c.id === id), id).toBe(true);
    expect(INTRODUCCION.length).toBeGreaterThan(3);
  });
  it('todo capítulo cargado declara su pantalla', () => {
    for (const c of CAPITULOS) expect(c.id, c.archivo).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(CAPITULOS.length).toBeGreaterThanOrEqual(10);
  });
  it('en el texto producido no queda markdown sin leer', () => {
    const planos: string[] = [];
    const lin = (ls: readonly Linea[]): string => ls.map((n) => (n.t === 'texto' || n.t === 'codigo' ? n.v : lin(n.hijos))).join('');
    const rec = (bs: readonly Bloque[]): void => {
      for (const b of bs) {
        if (b.t === 'titulo' || b.t === 'parrafo') planos.push(lin(b.hijos));
        else if (b.t === 'tabla') [b.cabecera, ...b.filas].flat().forEach((c) => planos.push(lin(c)));
        else {
          const visitar = (li: Lista): void => li.items.forEach((it) => { planos.push(lin(it.hijos)); it.sub.forEach(visitar); });
          visitar(b);
        }
      }
    };
    rec(INTRODUCCION);
    CAPITULOS.forEach((c) => rec(c.bloques));
    expect(planos.length).toBeGreaterThan(100);
    for (const p of planos) {
      expect(p, p).not.toContain('**');
      expect(p, p).not.toContain('](');
      expect(p, p).not.toMatch(/^#/);
    }
  });
  it('los enlaces entre capítulos se resuelven a enlaces internos', () => {
    const recibos = CAPITULOS.find((c) => c.id === 'recibos');
    const hay = JSON.stringify(recibos?.bloques).includes('"t":"enlace"');
    expect(hay).toBe(true);
  });
});
