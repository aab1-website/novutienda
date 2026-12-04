import { describe, expect, it } from 'vitest';
import { TEXTO_SIN_EXISTENCIAS, TEXTO_SIN_PUBLICAR, motivoVacio, textoVacio } from './catalogo-vacio.js';

describe('texto del catálogo vacío', () => {
  it('sin productos publicados: «Pronto publicaremos»', () => {
    expect(motivoVacio(0, 0)).toBe('sin-publicar');
    expect(textoVacio('sin-publicar', false)).toBe(TEXTO_SIN_PUBLICAR);
  });
  it('publicados pero todos agotados: no dice «pronto publicaremos»', () => {
    expect(motivoVacio(5, 0)).toBe('sin-existencias');
    expect(textoVacio('sin-existencias', true)).toBe(TEXTO_SIN_EXISTENCIAS);
    expect(TEXTO_SIN_EXISTENCIAS).not.toContain('Pronto publicaremos');
  });
});
