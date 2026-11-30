// @vitest-environment jsdom
// Pantalla «Reportes»: índice agrupado según lo que el rol ve, reportes de módulo con el período común, y exportación.
import { h } from 'preact';
import { cleanup, render, screen, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Periodo } from '@novutienda/nucleo';
import { crearEntorno, type Entorno } from '../ayuda-pruebas.js';
import { nombreArchivo } from '../util/exportar.js';
import { agruparReportes, PantallaReportes, REPORTES_EXISTENTES, type ReporteDef } from './reportes.js';

afterEach(cleanup);
const ver = (e: Entorno, sub = '', reportes?: readonly ReporteDef[]): void => void render(e.envolver(h(PantallaReportes, { sub, ...(reportes === undefined ? {} : { reportes }) })));

describe('lógica de Reportes', () => {
  it('agrupa en orden fijo y quita lo que el rol no ve', () => {
    const g = agruparReportes(REPORTES_EXISTENTES, (s) => s !== 'supervision' && s !== 'recibos');
    expect(g.map((x) => x.grupo)).toEqual(['Ventas y caja', 'Inventario', 'Sistema']);
    expect(g[0]?.reportes.map((r) => r.id)).not.toContain('ventas-csv');
  });
  it('nombre de archivo sin tildes ni espacios, con el período', () => {
    expect(nombreArchivo('Ventas por cajero', '2026-11-23', '2026-11-29', 'csv')).toBe('ventas-por-cajero_2026-11-23_2026-11-29.csv');
    expect(nombreArchivo('Inicios de sesión', '2026-11-29', '2026-11-29', 'xlsx')).toBe('inicios-de-sesion_2026-11-29.xlsx');
    expect(nombreArchivo('***', '2026-11-29', '2026-11-29', 'csv')).toBe('reporte_2026-11-29.csv');
  });
});

describe('pantalla Reportes', () => {
  it('índice: los reportes existentes enlazan a su pantalla', async () => {
    ver(crearEntorno('adm'));
    const ventas = (await screen.findByRole('heading', { name: 'Ventas y caja' })).closest('section') as HTMLElement;
    expect(within(ventas).getByRole('link', { name: /Ventas y anulaciones/ }).getAttribute('href')).toBe('#/venta/historial');
    expect(screen.getByRole('link', { name: /Registro del sistema/ }).getAttribute('href')).toBe('#/registro/acciones');
  });

  it('un reporte de módulo se abre aquí con el período común y solo si el rol ve su pantalla', async () => {
    const vistos: Periodo[] = [];
    const propio: ReporteDef = {
      id: 'por-cajero', grupo: 'Ventas y caja', titulo: 'Ventas por cajero', descripcion: 'Neto por cajero.', pantalla: 'venta',
      Componente: ({ periodo }) => { vistos.push(periodo); return h('p', null, 'tabla por cajero'); },
    };
    const soloAdm: ReporteDef = { id: 'margen', grupo: 'Ventas y caja', titulo: 'Margen', descripcion: 'x', pantalla: 'usuarios', Componente: () => h('p', null, 'margen') };
    ver(crearEntorno('sup'), '', [propio, soloAdm]);
    expect((await screen.findByRole('link', { name: /Ventas por cajero/ })).getAttribute('href')).toBe('#/reportes/por-cajero');
    expect(screen.queryByRole('link', { name: /Margen/ })).toBeNull();
    cleanup();
    ver(crearEntorno('sup'), 'por-cajero', [propio]);
    expect(await screen.findByText('tabla por cajero')).toBeTruthy();
    expect(vistos.at(-1)?.tipo).toBe('hoy');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Esta semana' }));
    expect(vistos.at(-1)?.tipo).toBe('semana');
  });

  it('un id desconocido o no permitido muestra el índice', async () => {
    ver(crearEntorno('sup'), 'no-existe');
    expect(await screen.findByRole('heading', { name: 'Inventario' })).toBeTruthy();
  });
});
