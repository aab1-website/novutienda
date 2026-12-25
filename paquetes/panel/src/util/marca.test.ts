// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearServicioMarca, validarMarca } from './marca.js';

const MARCA = { nombre: 'Tienda Uno', logo: 'https://medios.test/logo.png' };
const red = (cuerpo: unknown, status = 200) => vi.fn(() => Promise.resolve(new Response(typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo), { status })));

afterEach(() => localStorage.clear());

describe('marca del ingreso', () => {
  it('pide la ruta propia sin credenciales, valida y recuerda', async () => {
    const f = red(MARCA);
    const s = crearServicioMarca(f);
    expect(s.recordada()).toBeNull();
    expect(await s.pedir()).toEqual(MARCA);
    expect(f).toHaveBeenCalledWith('/api/panel/v1/marca', expect.objectContaining({ credentials: 'omit' }));
    expect(s.recordada()).toEqual(MARCA);
  });
  it('sin red, con error del servidor o con HTML en lugar de JSON usa la recordada', async () => {
    await crearServicioMarca(red(MARCA)).pedir();
    for (const f of [vi.fn(() => Promise.reject(new Error('red'))), red({}, 500), red('<!doctype html>')]) expect(await crearServicioMarca(f).pedir()).toEqual(MARCA);
  });
  it('si el servidor ya no entrega marca, la olvida', async () => {
    await crearServicioMarca(red(MARCA)).pedir();
    const s = crearServicioMarca(red({ nombre: null, logo: null }));
    expect(await s.pedir()).toBeNull();
    expect(s.recordada()).toBeNull();
  });
  it('acota el nombre y solo acepta un logo https', () => {
    expect(validarMarca({ nombre: 'x'.repeat(80), logo: null })?.nombre).toHaveLength(60);
    for (const logo of ['javascript:alert(1)', 'http://a.test/x.png', 'data:image/png;base64,AA', 'https://a.test/"x', 5]) expect(validarMarca({ nombre: 'A', logo })).toEqual({ nombre: 'A', logo: null });
    for (const x of [null, 'x', {}, { nombre: ' ', logo: '' }]) expect(validarMarca(x)).toBeNull();
  });
  it('algo ilegible en el navegador cuenta como nada', () => {
    localStorage.setItem('panel.marca.v1', '{mal');
    expect(crearServicioMarca(red({})).recordada()).toBeNull();
  });
});
