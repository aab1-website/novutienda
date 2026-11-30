// @vitest-environment jsdom
import { h } from 'preact';
import { useEffect } from 'preact/hooks';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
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
  it('con la pestaña de la ayuda abre el capítulo en su sección y le pasa el foco', async () => {
    ver('adm', `inventario?pestana=${encodeURIComponent('Traspasos')}`);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Inventario');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Pestaña «Traspasos»'));
  });
  it('si el marco enfoca el título de la página después, la sección de la pestaña conserva el foco', async () => {
    function Marco(props: { sub: string }) {
      const e = crearEntorno('adm');
      useEffect(() => {
        document.querySelector('h1')?.focus();
      }, [props.sub]);
      return e.envolver(h(PantallaManual, { sub: props.sub }));
    }
    render(h(Marco, { sub: 'venta?pestana=Cierre%20de%20turno' }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Pestaña «Cierre de turno»'));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement?.textContent).toBe('Pestaña «Cierre de turno»');
  });
  it('al volver al capítulo o al índice después de una sección, el foco vuelve al título de la página', async () => {
    const e = crearEntorno('adm');
    const { rerender } = render(e.envolver(h(PantallaManual, { sub: `inventario?pestana=${encodeURIComponent('Traspasos')}` })));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Pestaña «Traspasos»'));
    rerender(e.envolver(h(PantallaManual, { sub: 'inventario' })));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    rerender(e.envolver(h(PantallaManual, { sub: '' })));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });
  it('una pestaña sin sección abre el capítulo desde arriba', () => {
    ver('adm', 'inventario?pestana=No%20existe');
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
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
