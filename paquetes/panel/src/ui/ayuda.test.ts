// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { TEXTOS_AYUDA, type TextoAyuda } from '../ayuda/textos.js';
import { crearEntorno } from '../ayuda-pruebas.js';
import { CAPITULOS } from '../pantallas/manual/capitulos.js';
import { indiceSeccion } from '../pantallas/manual/manual.js';
import { Pestanas } from './comun.js';
import { BotonAyuda, enlaceManual, pestanaActiva, textoAyudaDe } from './ayuda.js';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const TEXTOS: Record<string, TextoAyuda> = {
  venta: { titulo: 'Venta', parrafos: ['Aquí se cobra.'], ejemplo: 'Un cliente paga 50 Bs en efectivo.' },
  'venta/cierre': {
    titulo: 'Cierre de turno', parrafos: ['Cuente el dinero.'], pasos: ['Cuente los billetes.', 'Anote el total.'],
    botones: [{ nombre: 'Cerrar turno', que: 'Cierra la caja.' }], siFalla: [{ problema: 'La diferencia no es cero', solucion: 'Vuelva a contar.' }],
  },
};

describe('textoAyudaDe', () => {
  it('la pestaña con texto propio gana; si no, el de la pantalla; sin texto, nada', () => {
    expect(textoAyudaDe('venta', 'cierre', TEXTOS)?.titulo).toBe('Cierre de turno');
    expect(textoAyudaDe('venta', 'terminal', TEXTOS)?.titulo).toBe('Venta');
    expect(textoAyudaDe('mermas', '', TEXTOS)).toBeUndefined();
    expect(textoAyudaDe('', '', TEXTOS)).toBeUndefined();
  });
  it('cada texto del panel tiene título y al menos un párrafo', () => {
    for (const [clave, t] of Object.entries(TEXTOS_AYUDA)) {
      expect(t.titulo.trim(), clave).not.toBe('');
      expect(t.parrafos.length, clave).toBeGreaterThan(0);
    }
  });
});

describe('BotonAyuda', () => {
  it('sin texto para la pantalla no muestra el botón', () => {
    render(crearEntorno('adm').envolver(h(BotonAyuda, { pantalla: 'mermas', textos: TEXTOS })));
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('abre un panel lateral con el texto, los pasos y el ejemplo, y lo cierra', async () => {
    const u = userEvent.setup();
    render(crearEntorno('adm').envolver(h(BotonAyuda, { pantalla: 'venta', sub: 'cierre', textos: { ...TEXTOS, 'venta/cierre': { ...TEXTOS['venta/cierre']!, ejemplo: 'Cierra con 320 Bs.' } } })));
    await u.click(screen.getByRole('button', { name: 'Ayuda: Cierre de turno' }));
    const dialogo = screen.getByRole('dialog', { name: 'Ayuda: Cierre de turno' });
    expect(dialogo.textContent).toContain('Cuente el dinero.');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Cuente los billetes.', 'Anote el total.']);
    expect(dialogo.textContent).toContain('Cierra con 320 Bs.');
    expect(dialogo.textContent).toContain('Cerrar turnoCierra la caja.');
    expect(dialogo.textContent).toContain('La diferencia no es ceroVuelva a contar.');
    await u.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ayuda: Cierre de turno' })));
  });
  it('lleva al capítulo de la pantalla en el Manual (ancla sin pestaña) y se cierra al elegirlo', async () => {
    const u = userEvent.setup();
    render(crearEntorno('caj').envolver(h(BotonAyuda, { pantalla: 'venta', sub: 'cierre', textos: TEXTOS })));
    await u.click(screen.getByRole('button', { name: 'Ayuda: Cierre de turno' }));
    const enlace = screen.getByRole('link', { name: 'Abrir el manual de esta pantalla' });
    expect(enlace.getAttribute('href')).toBe('#/manual/venta');
    await u.click(enlace);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('desde una pestaña, lleva a la sección de esa pestaña en el Manual', async () => {
    const u = userEvent.setup();
    const items = [{ id: 'productos', titulo: 'Productos y existencias' }, { id: 'traspasos', titulo: 'Traspasos' }];
    render(
      crearEntorno('adm').envolver(
        h('div', null, h(Pestanas, { etiqueta: 'Inventario', base: 'inventario', actual: 'traspasos', items }), h(BotonAyuda, { pantalla: 'venta', sub: 'cierre?x=1', textos: TEXTOS })),
      ),
    );
    await u.click(screen.getByRole('button', { name: 'Ayuda: Cierre de turno' }));
    expect(screen.getByRole('link', { name: 'Abrir el manual de esta pantalla' }).getAttribute('href')).toBe('#/manual/venta?pestana=Traspasos');
  });
  it('el selector de período de Inicio no cuenta como pestaña', () => {
    // Barra de pestañas armada con nodos (sin innerHTML): `<nav class="pestanas"><a aria-current="page">texto</a></nav>`.
    const barra = (texto: string): HTMLElement => {
      const nav = document.createElement('nav');
      nav.className = 'pestanas';
      const a = document.createElement('a');
      a.setAttribute('aria-current', 'page');
      a.textContent = texto;
      nav.append(a);
      return nav;
    };
    const raiz = document.createElement('div');
    const periodo = document.createElement('div');
    periodo.className = 'inicio-periodo';
    periodo.append(barra('Hoy'));
    raiz.append(periodo);
    expect(pestanaActiva(raiz)).toBeNull();
    raiz.append(barra('Acciones'));
    expect(pestanaActiva(raiz)).toBe('Acciones');
  });
  it('el enlace codifica el nombre de la pestaña tal como se ve', () => {
    expect(enlaceManual('registro', '¿Todo cuadra?')).toBe(`#/manual/registro?pestana=${encodeURIComponent('¿Todo cuadra?')}`);
    expect(enlaceManual('inicio', null)).toBe('#/manual/inicio');
  });
  it('las pestañas con sección en el manual la encuentran por su nombre en pantalla', () => {
    const cap = (id: string) => CAPITULOS.find((c) => c.id === id)?.bloques ?? [];
    for (const [id, pestanas] of [
      ['inventario', ['Traspasos', 'Conteo ciego', 'Registro de acciones']],
      ['registro', ['Acciones', 'Inicios de sesión', 'Alertas', '¿Todo cuadra?']],
      ['venta', ['Terminal', 'Créditos', 'Cierre de turno']],
    ] as const) {
      for (const p of pestanas) expect(indiceSeccion(cap(id), p), `${id} › ${p}`).toBeGreaterThan(0);
    }
  });
  it('cada pantalla con texto de ayuda tiene su capítulo en el Manual (el enlace no cae en la introducción)', () => {
    const capitulos = new Set(CAPITULOS.map((c) => c.id));
    const pantallas = [...new Set(Object.keys(TEXTOS_AYUDA).map((k) => k.split('/')[0] ?? k))];
    expect(pantallas.filter((p) => !capitulos.has(p))).toEqual([]);
  });
});
