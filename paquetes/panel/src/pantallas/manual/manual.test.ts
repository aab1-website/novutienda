// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, within } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { crearEntorno } from '../../ayuda-pruebas.js';
import type { Rol } from '../../api/tipos.js';
import { PantallaManual } from './manual.js';

afterEach(cleanup);
function ver(rol: Rol, sub = ''): void {
  render(crearEntorno(rol).envolver(h(PantallaManual, { sub })));
}
const indice = (): HTMLElement => screen.getByRole('navigation', { name: 'Índice del manual' });

describe('página Manual', () => {
  it('el vendedor ve en el índice Venta y su archivo de recibos, y no Inventario', () => {
    ver('caj');
    const i = within(indice());
    expect(i.getByRole('link', { name: 'Venta' })).toBeTruthy();
    expect(i.getByRole('link', { name: 'Mis recibos' })).toBeTruthy();
    expect(i.queryByRole('link', { name: 'Inventario' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Manual');
  });
  it('un capítulo que el vendedor no puede ver muestra la introducción', () => {
    ver('caj', 'inventario');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Manual');
    expect(within(indice()).getByRole('link', { name: 'Introducción' }).getAttribute('aria-current')).toBe('page');
  });
  it('un id desconocido muestra la introducción sin error', () => {
    ver('adm', 'no-existe');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Manual');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('el administrador abre el capítulo Venta con su índice y el enlace para volver', () => {
    ver('adm', 'venta');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Venta');
    expect(screen.getByText(/Para qué sirve/)).toBeTruthy();
    expect(within(indice()).getByRole('link', { name: 'Venta' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Volver al índice' }).getAttribute('href')).toBe('#/manual');
    expect(within(indice()).getByRole('link', { name: 'Inventario' })).toBeTruthy();
  });
  it('al cambiar de capítulo el foco pasa al título', () => {
    const e = crearEntorno('adm');
    const { rerender } = render(e.envolver(h(PantallaManual, { sub: 'venta' })));
    rerender(e.envolver(h(PantallaManual, { sub: 'recibos' })));
    const t = screen.getByRole('heading', { level: 1 });
    expect(t.textContent).toBe('Recibos');
    expect(document.activeElement).toBe(t);
  });
  it('los enlaces de un capítulo llevan a otro capítulo del manual', () => {
    ver('adm', 'recibos');
    expect(document.querySelector('article a[href="#/manual/configuracion"]')).toBeTruthy();
  });
});
