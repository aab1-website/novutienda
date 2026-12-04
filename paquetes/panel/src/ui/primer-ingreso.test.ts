// @vitest-environment jsdom
// Primer ingreso de una persona invitada (panel): los módulos del negocio se piden con el token ya renovado; si el servidor
// rechaza por permisos se renueva y se reintenta, y si de verdad fallan el mensaje dice la causa y hay un botón «Reintentar».
import { h } from 'preact';
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearEntorno } from '../ayuda-pruebas.js';
import { SesionDoble } from '../sesion/doble.js';
import { ErrorApi } from '../api/errores.js';
import { App, TEXTO_FALLO_MODULOS } from './app.js';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});
beforeEach(() => {
  window.location.hash = '';
});

/** API cuyo `modulosActivos` falla las veces indicadas con el error dado y luego responde con normalidad. */
function montar(fallos: number, error: () => Error): { sesion: SesionDoble; llamadas: () => number } {
  const sesion = new SesionDoble();
  const entorno = crearEntorno('sup');
  const base = entorno.api;
  let n = 0;
  const api = {
    ...base,
    llamar: (nombre: string, ...resto: unknown[]) => {
      if (nombre === 'modulosActivos' && n++ < fallos) return Promise.reject(error());
      return (base.llamar as (...a: unknown[]) => Promise<unknown>)(nombre, ...resto);
    },
  } as unknown as typeof entorno.api;
  render(h(App, { sesion, api, almacen: entorno.almacen }));
  return { sesion, llamadas: () => n };
}

async function entrar(): Promise<void> {
  const u = userEvent.setup();
  await u.type(screen.getByLabelText(/Correo/), 'sup@ejemplo.test');
  await u.type(screen.getByLabelText(/Contraseña/), 'clave-sup-1');
  await u.click(screen.getByRole('button', { name: 'Entrar' }));
  await screen.findByRole('button', { name: 'Menú' });
}

describe('módulos del negocio en el primer ingreso', () => {
  it('si el servidor rechaza por permisos porque el token aún no trae el rol, renueva el token, reintenta y la página carga sin recargar', async () => {
    const { sesion, llamadas } = montar(1, () => new ErrorApi('permission-denied', 'x'));
    await entrar();
    window.location.hash = '#/venta';
    await waitFor(() => expect(sesion.renovaciones).toBeGreaterThanOrEqual(1));
    await waitFor(() => expect(llamadas()).toBe(2));
    expect(screen.queryByText('No tiene acceso a esta página')).toBeNull();
  });

  it('si el rechazo persiste, dice la causa y qué hacer, y «Reintentar» vuelve a pedirlos sin recargar', async () => {
    const { llamadas } = montar(2, () => new ErrorApi('unauthenticated', 'x'));
    await entrar();
    window.location.hash = '#/venta';
    expect(await screen.findByText(TEXTO_FALLO_MODULOS.sesion)).toBeTruthy();
    expect(document.body.textContent).not.toContain('Recargue la página');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(screen.queryByText('No tiene acceso a esta página')).toBeNull());
    expect(llamadas()).toBe(3);
  });

  it('un fallo de conexión se dice como tal y no se reintenta solo', async () => {
    const { llamadas } = montar(1, () => new ErrorApi('unavailable', 'x'));
    await entrar();
    window.location.hash = '#/venta';
    expect(await screen.findByText(TEXTO_FALLO_MODULOS.conexion)).toBeTruthy();
    expect(llamadas()).toBe(1);
  });
});
