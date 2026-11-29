// @vitest-environment jsdom
// D10 y D12: preferencias en el navegador, orden de tarjetas con el teclado y comparativo contra el período anterior.
import { h, type JSX } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearEntorno, type Entorno } from '../ayuda-pruebas.js';
import { aplicarOrden, esListaDeTextos, guardarPreferencia, leerPreferencia, mover } from '../util/preferencias.js';
import { textoComparativo } from './comparativo.js';
import { Reordenable, useOrden } from './reordenar.js';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('preferencias (D10)', () => {
  it('se guardan por comercio y persona, y lo inválido se ignora', () => {
    guardarPreferencia('t1', 'u1', 'x', ['a', 'b']);
    expect(leerPreferencia('t1', 'u1', 'x', esListaDeTextos)).toEqual(['a', 'b']);
    expect(leerPreferencia('t1', 'u2', 'x', esListaDeTextos)).toBeUndefined();
    expect(leerPreferencia('t2', 'u1', 'x', esListaDeTextos)).toBeUndefined();
    localStorage.setItem('panel.pref.v1:t1:u1:x', '{no es json');
    expect(leerPreferencia('t1', 'u1', 'x', esListaDeTextos)).toBeUndefined();
  });
  it('un orden guardado se aplica sin perder elementos nuevos ni dejar huecos', () => {
    expect(aplicarOrden(['a', 'b', 'c', 'nuevo'], (x) => x, ['c', 'ya-no-existe', 'a'])).toEqual(['c', 'a', 'b', 'nuevo']);
    expect(mover(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(mover(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });
});

describe('comparativo (C32)', () => {
  it('dice cuánto subió o bajó frente al período anterior', () => {
    expect(textoComparativo(112, 100, 'hoy')).toBe('↑ 12 % frente a ayer');
    expect(textoComparativo(50, 100, 'semana')).toBe('↓ 50 % frente a los mismos días de la semana pasada');
    expect(textoComparativo(0, 0, 'mes')).toBe('Igual que los mismos días del mes pasado');
    expect(textoComparativo(10, 0, 'hoy')).toBeNull();
    expect(textoComparativo(10, null, 'hoy')).toBeNull();
  });
});

function Lista(): JSX.Element {
  const control = useOrden('prueba', ['uno', 'dos', 'tres']);
  return h(Reordenable, {
    control, clase: 'x', nombre: 'Prueba',
    elementos: ['uno', 'dos', 'tres'].map((id) => ({ id, etiqueta: id.toUpperCase(), contenido: h('p', null, `tarjeta ${id}`) })),
  });
}

describe('reordenar (D12)', () => {
  const ver = (e: Entorno): void => void render(e.envolver(h(Lista, {})));
  const textos = (): string[] => screen.getAllByText(/^tarjeta /).map((x) => x.textContent ?? '');

  it('con el teclado: el asa mueve la tarjeta, el foco la sigue, se avisa y el orden queda guardado', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    screen.getByRole('button', { name: /Mover «UNO»/ }).focus();
    await u.keyboard('{ArrowRight}');
    expect(textos()).toEqual(['tarjeta dos', 'tarjeta uno', 'tarjeta tres']);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /Mover «UNO»/ })));
    expect(screen.getByText('UNO: posición 2 de 3.')).toBeTruthy();
    cleanup();
    ver(e);
    expect(textos()).toEqual(['tarjeta dos', 'tarjeta uno', 'tarjeta tres']);
    await u.click(screen.getByRole('button', { name: 'Restablecer el orden: Prueba' }));
    expect(textos()).toEqual(['tarjeta uno', 'tarjeta dos', 'tarjeta tres']);
    expect(within(document.body).queryByRole('button', { name: /Restablecer el orden/ })).toBeNull();
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Prueba'));
  });
});
