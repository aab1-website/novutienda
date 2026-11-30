// @vitest-environment jsdom
// Pantalla «Inicio» (Tablero del administrador y del supervisor): período, tarjetas de Central con su destino y bloques de módulo.
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import type { Periodo } from '@novutienda/nucleo';
import { AHORA, crearEntorno, type Entorno } from '../ayuda-pruebas.js';
import { filasPendientes, PantallaInicio, textoAlerta, tipoDeRuta, type BloqueInicio } from './inicio.js';

afterEach(() => {
  cleanup();
  window.location.hash = '';
  localStorage.clear();
});
const ver = (e: Entorno, sub = '', bloques?: readonly BloqueInicio[]): void => void render(e.envolver(h(PantallaInicio, { sub, ahora: () => AHORA, ...(bloques === undefined ? {} : { bloques }) })));
const tarjeta = async (titulo: RegExp): Promise<HTMLElement> => (await screen.findByRole('heading', { name: titulo })).closest('section') as HTMLElement;

describe('lógica del Tablero', () => {
  it('el período sale de la ruta; lo desconocido es hoy', () => {
    expect(tipoDeRuta('semana')).toBe('semana');
    expect(tipoDeRuta('')).toBe('hoy');
    expect(tipoDeRuta('cualquiera')).toBe('hoy');
  });
  it('pendientes: solo módulos encendidos (no null) y pantallas que el rol ve, cada uno con su destino', () => {
    const p = { aprobaciones: 2, mermas: 0, conteos: null, recibosFallidos: 1, pedidosRechazados: 3 };
    const filas = filasPendientes(p, (s) => s !== 'recibos');
    expect(filas.map((f) => [f.clave, f.cantidad, f.destino])).toEqual([
      ['aprobaciones', 2, '#/aprobaciones'], ['mermas', 0, '#/mermas'], ['pedidosRechazados', 3, '#/registro/acciones'],
    ]);
  });
  it('las alertas se dicen en palabras de usuaria, sin el detalle técnico', () => {
    expect(textoAlerta({ id: 'a', tipo: 'cotizacion_vieja', mercado: 'BO', fecha: '' })).toMatch(/No hay tipo de cambio al día \(Bolivia\)/);
    expect(textoAlerta({ id: 'a', tipo: 'fallas_fuente', mercado: 'AR', fecha: '' })).toMatch(/fuente/);
    expect(textoAlerta({ id: 'a', tipo: 'otro', mercado: '', fecha: '' })).toBe('Aviso del sistema.');
  });
});

describe('pantalla Inicio', () => {
  it('administrador: período de hoy, tipo de cambio con enlace a su pantalla, sitio en otra pestaña y pendientes', async () => {
    ver(crearEntorno('adm'));
    expect(screen.getByRole('heading', { level: 1, name: 'Inicio' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Hoy' }).getAttribute('aria-current')).toBe('page');
    const tc = await tarjeta(/Tipo de cambio cargado/);
    expect(within(tc).getByRole('link', { name: 'Ir a Tipo de cambio' }).getAttribute('href')).toBe('#/tipoCambio');
    expect(within(tc).getByText('Bolivia')).toBeTruthy();
    expect(within(tc).getByText('6,96')).toBeTruthy();
    const sitio = await tarjeta(/Sitio web/);
    const abrir = within(sitio).getByRole('link', { name: /Abrir tienda\.ejemplo\.test/ });
    expect(abrir.getAttribute('href')).toBe('https://tienda.ejemplo.test');
    expect(abrir.getAttribute('target')).toBe('_blank');
    expect(abrir.getAttribute('rel')).toContain('noopener');
    const pend = await tarjeta(/Pendientes/);
    expect(within(pend).getByRole('link', { name: /Mermas por resolver/ }).getAttribute('href')).toBe('#/mermas');
    expect(within(pend).getByRole('link', { name: /Descuentos o créditos por aprobar/ }).getAttribute('href')).toBe('#/aprobaciones');
  });

  it('supervisor: ve el tipo de cambio sin enlace a la pantalla del administrador', async () => {
    ver(crearEntorno('sup'));
    const tc = await tarjeta(/Tipo de cambio cargado/);
    expect(tc.tagName).toBe('SECTION');
    expect(within(tc).queryByRole('link')).toBeNull();
  });

  it('esta semana va del lunes a hoy (D6) y viaja al servidor como período resuelto', async () => {
    const e = crearEntorno('adm'); // AHORA = miércoles 04/11/2026 11:00 en La Paz
    ver(e, 'semana');
    await waitFor(() => expect(screen.getByText('Del 02/11/2026 al 04/11/2026')).toBeTruthy());
    expect(screen.getByRole('link', { name: 'Esta semana' }).getAttribute('aria-current')).toBe('page');
  });

  it('sin período en la ruta vuelve al último que eligió la persona (D10)', async () => {
    const e = crearEntorno('adm');
    ver(e, 'semana');
    await screen.findByText('Del 02/11/2026 al 04/11/2026');
    cleanup();
    ver(e, '');
    expect(await screen.findByText('Del 02/11/2026 al 04/11/2026')).toBeTruthy();
  });

  it('las tarjetas se reordenan con su asa (D12)', async () => {
    ver(crearEntorno('adm'));
    const asa = await screen.findByRole('button', { name: /Mover «Pendientes»/ });
    asa.focus();
    const { userEvent } = await import('@testing-library/user-event');
    await userEvent.setup().keyboard('{ArrowRight}');
    const titulos = screen.getAllByRole('heading', { level: 2 }).map((x) => x.textContent?.trim().split(' ')[0]);
    expect(titulos.slice(0, 2)).toEqual(['Tipo', 'Pendientes']);
  });

  it('monta solo los bloques de módulo cuya pantalla el rol puede ver, con el mismo período', async () => {
    const vistos: Periodo[] = [];
    const bloques: BloqueInicio[] = [
      { id: 'b-venta', pantalla: 'venta', Componente: ({ periodo }) => { vistos.push(periodo); return h('p', null, 'bloque de ventas'); } },
      { id: 'b-usuarios', pantalla: 'usuarios', Componente: () => h('p', null, 'bloque de administrador') },
    ];
    ver(crearEntorno('sup'), 'ayer', bloques);
    expect(await screen.findByText('bloque de ventas')).toBeTruthy();
    expect(screen.queryByText('bloque de administrador')).toBeNull();
    expect(vistos[0]?.tipo).toBe('ayer');
    expect(vistos[0]?.zona).toBe('America/La_Paz');
  });
});
