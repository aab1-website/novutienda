// @vitest-environment jsdom
// Pantalla «Copia de seguridad»: descarga con la parte de inventario, nombres de hoja únicos, falla de una parte y rol.
import { h } from 'preact';
import { cleanup, render, screen } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearEntorno } from '../../ayuda-pruebas.js';
import { FUENTES_RESPALDO, nombreArchivoRespaldo, unirHojas, type FuenteRespaldo } from './respaldo-logica.js';
import { PantallaRespaldo } from './respaldo.js';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const espiar = (): { crear: ReturnType<typeof vi.fn>; clic: ReturnType<typeof vi.fn> } => {
  const crear = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
  const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined);
  return { crear: crear as unknown as ReturnType<typeof vi.fn>, clic: clic as unknown as ReturnType<typeof vi.fn> };
};
const parte = (id: string, nombres: string[], recortado = false): FuenteRespaldo => ({
  id, etiqueta: `Parte ${id}`, pantalla: 'inventario', obtener: () => Promise.resolve({ hojas: nombres.map((nombre) => ({ nombre, filas: [['a'], ['=1+1']] })), recortado }),
});

describe('lógica de la copia de seguridad', () => {
  it('hojas únicas de hasta 31 caracteres, con el prefijo de la parte si se repiten', () => {
    const largo = 'Movimientos de inventario del almacén central';
    const { hojas, recortadas } = unirHojas([
      { fuente: { id: 'pos', etiqueta: 'Ventas' }, resultado: { hojas: [{ nombre: 'Productos', filas: [] }, { nombre: largo, filas: [] }], recortado: true } },
      { fuente: { id: 'inventario', etiqueta: 'Inventario' }, resultado: { hojas: [{ nombre: 'productos', filas: [] }, { nombre: largo, filas: [] }, { nombre: 'a/b:c', filas: [] }], recortado: false } },
    ]);
    const nombres = hojas.map((x) => x.nombre);
    expect(new Set(nombres.map((n) => n.toLowerCase())).size).toBe(nombres.length);
    for (const n of nombres) expect(n.length).toBeLessThanOrEqual(31);
    expect(nombres).toContain('inventario productos');
    expect(nombres).toContain('a b c');
    expect(recortadas).toEqual(['Ventas']);
  });
  it('nombre del archivo con la fecha', () => {
    expect(nombreArchivoRespaldo('2026-11-29')).toBe('copia-de-seguridad-2026-11-29.xlsx');
  });
  it('el registro hoy tiene la parte de inventario', () => {
    expect(FUENTES_RESPALDO.map((f) => f.id)).toEqual(['inventario']);
  });
});

describe('pantalla Copia de seguridad', () => {
  it('adm descarga el libro con la parte de inventario', async () => {
    const e = crearEntorno('adm');
    const { crear, clic } = espiar();
    render(e.envolver(h(PantallaRespaldo, null)));
    expect(screen.getByText(/Inventario: productos/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    expect(await screen.findByText('La copia de seguridad se descargó.')).toBeTruthy();
    expect(crear).toHaveBeenCalledTimes(1);
    expect(clic).toHaveBeenCalledTimes(1);
  });

  it('avisa las partes recortadas y la descarga sigue', async () => {
    const e = crearEntorno('adm');
    espiar();
    render(e.envolver(h(PantallaRespaldo, { fuentes: [parte('x', ['Hoja'], true)] })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    expect(await screen.findByText(/salieron incompletas: Parte x/)).toBeTruthy();
  });

  it('si una parte falla no descarga nada y dice cuál', async () => {
    const e = crearEntorno('adm');
    const { crear } = espiar();
    const mala: FuenteRespaldo = { id: 'mala', etiqueta: 'Parte mala', pantalla: 'inventario', obtener: () => Promise.reject(new Error('sin conexión')) };
    render(e.envolver(h(PantallaRespaldo, { fuentes: [parte('buena', ['Hoja']), mala] })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    expect(await screen.findByText(/No se descargó nada: falló la parte «Parte mala»/)).toBeTruthy();
    expect(crear).not.toHaveBeenCalled();
    expect(screen.queryByText('La copia de seguridad se descargó.')).toBeNull();
  });

  it('sup no ve la pantalla', () => {
    const e = crearEntorno('sup');
    render(e.envolver(h(PantallaRespaldo, null)));
    expect(screen.getByText('Solo el administrador puede bajar la copia de seguridad.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Descargar copia de seguridad' })).toBeNull();
  });
});
