// @vitest-environment jsdom
// Pantalla «Registro del sistema»: acciones del período con nombre legible, filtros, inicios de sesión (D9), alertas y CSV.
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearEntorno, type Entorno } from '../ayuda-pruebas.js';
import { ACCIONES_REGISTRO, nombreAccion } from '../util/acciones-auditoria.js';
import { PantallaRegistroSistema } from './registro-sistema.js';

afterEach(cleanup);
beforeEach(() => localStorage.clear());
const ver = (e: Entorno, sub = ''): void => void render(e.envolver(h(PantallaRegistroSistema, { sub })));

/** Siembra entradas de auditoría en el doble con la fecha de ahora. */
function sembrar(e: Entorno, entradas: readonly { uid: string; rol: 'caj' | 'sup' | 'adm'; accion: string; motivo?: string }[]): void {
  const ahora = new Date().toISOString();
  entradas.forEach((x, i) => e.api.estado.auditoria.push({ id: `a${i}`, fecha: ahora, uid: x.uid, rol: x.rol, accion: x.accion, ruta: 'x', ...(x.motivo === undefined ? {} : { motivo: x.motivo }) }));
}

describe('nombres de acciones', () => {
  it('traduce los códigos conocidos y agrupa los demás', () => {
    expect(nombreAccion('panel.inicio-sesion')).toBe('Inicio de sesión');
    expect(nombreAccion('inventarios.pedido-rechazado')).toMatch(/rechazado por falta de existencia/);
    expect(nombreAccion('pos.algo-nuevo')).toBe('Venta y caja: otra acción');
    expect(nombreAccion('raro')).toBe('Otra acción');
    expect(nombreAccion('tipoCambio.manual.fijar')).toBe('Tipo de cambio manual cargado');
    expect(nombreAccion('tipoCambio.manual.quitar')).toBe('Volvió al tipo de cambio del banco central');
    expect(nombreAccion('tipoCambio.otra')).toBe('Precios: otra acción');
    expect(ACCIONES_REGISTRO.map((a) => a.codigo)).toEqual(expect.arrayContaining(['tipoCambio.manual.fijar', 'tipoCambio.manual.quitar']));
    // Registros viejos de la consola (antes del 12/11/2026): con nombre, y sin repetir opciones en el filtro.
    expect(nombreAccion('producto.crear')).toBe('Producto creado');
    expect(nombreAccion('producto.editar')).toBe('Producto modificado');
    const nombres = ACCIONES_REGISTRO.map((a) => a.nombre);
    expect(new Set(nombres).size).toBe(nombres.length);
  });
});

describe('pantalla Registro del sistema', () => {
  it('lista las acciones de la semana con nombre legible, persona y motivo; filtra por acción', async () => {
    const e = crearEntorno('adm');
    sembrar(e, [
      { uid: 'u-caj', rol: 'caj', accion: 'pos.venta.confirmar' },
      { uid: 'u-sup', rol: 'sup', accion: 'inventarios.ajuste', motivo: 'Caja rota' },
    ]);
    ver(e);
    const tabla = await screen.findByRole('table', { name: 'Registro de acciones' });
    await waitFor(() => expect(within(tabla).getByText('Ajuste de existencia')).toBeTruthy());
    expect(within(tabla).getByText('Venta cobrada')).toBeTruthy();
    expect(within(tabla).getByText('Caja rota')).toBeTruthy();
    expect(within(tabla).getByText('sup@ejemplo.test (Supervisor)')).toBeTruthy();
    await userEvent.setup().selectOptions(screen.getByLabelText('Acción'), 'inventarios.ajuste');
    await waitFor(() => expect(within(tabla).queryByText('Venta cobrada')).toBeNull());
    expect(within(tabla).getByText('Ajuste de existencia')).toBeTruthy();
  });

  it('los pedidos de NovuChat salen a nombre de «NovuChat (WhatsApp)», no de una persona no identificada', async () => {
    const e = crearEntorno('adm');
    sembrar(e, [{ uid: 'sistema-pedidos', rol: 'sup', accion: 'inventarios.salida-pedido' }]);
    ver(e);
    const tabla = await screen.findByRole('table', { name: 'Registro de acciones' });
    await waitFor(() => expect(within(tabla).getByText('Salida de inventario por un pedido de WhatsApp')).toBeTruthy());
    expect(within(tabla).getByText('NovuChat (WhatsApp)')).toBeTruthy();
    expect(within(tabla).queryByText(/usuario no identificado/)).toBeNull();
  });

  it('inicios de sesión: solo esa acción (D9)', async () => {
    const e = crearEntorno('sup');
    sembrar(e, [
      { uid: 'u-adm', rol: 'adm', accion: 'panel.inicio-sesion' },
      { uid: 'u-adm', rol: 'adm', accion: 'pos.turno.abrir' },
    ]);
    ver(e, 'sesiones');
    const tabla = await screen.findByRole('table', { name: 'Inicios de sesión' });
    await waitFor(() => expect(within(tabla).getAllByText('adm@ejemplo.test (Administrador)')).toHaveLength(1));
  });

  it('el período se elige con botones (aria-pressed): por omisión esta semana', async () => {
    ver(crearEntorno('adm'));
    const semana = await screen.findByRole('button', { name: 'Esta semana' });
    expect(semana.getAttribute('aria-pressed')).toBe('true');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ayer' }));
    expect(screen.getByRole('button', { name: 'Ayer' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Esta semana' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('«¿Todo cuadra?» solo para el administrador; revisar muestra el resultado', async () => {
    ver(crearEntorno('sup'), 'cuadre');
    expect(await screen.findByRole('link', { name: 'Acciones' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '¿Todo cuadra?' })).toBeNull();
    cleanup();
    ver(crearEntorno('adm'), 'cuadre');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Revisar ahora' }));
    expect(await screen.findByText(/Todo cuadra\. Se revisaron/)).toBeTruthy();
  });

  it('alertas: sin alertas lo dice', async () => {
    ver(crearEntorno('adm'), 'alertas');
    expect(await screen.findByText(/Sin alertas/)).toBeTruthy();
  });

  it('el inicio de sesión queda en la auditoría del doble con la acción de D9', async () => {
    const e = crearEntorno('caj');
    await e.api.llamar('registrarInicioSesion', {});
    expect(e.api.estado.auditoria.at(-1)).toMatchObject({ uid: 'u-caj', accion: 'panel.inicio-sesion' });
  });
});

describe('filtros del registro recordados (D10)', () => {
  const clave = (e: Entorno, n: string, uid = e.usuario().uid, tenant = e.usuario().tenantId): string => `panel.pref.v1:${tenant}:${uid}:${n}`;

  it('guarda al elegir y restaura al volver; «Todas» borra lo guardado', async () => {
    const e = crearEntorno('adm');
    sembrar(e, [{ uid: 'u-caj', rol: 'caj', accion: 'pos.venta.confirmar' }, { uid: 'u-sup', rol: 'sup', accion: 'inventarios.ajuste' }]);
    ver(e);
    const u = userEvent.setup();
    await u.selectOptions(await screen.findByLabelText('Acción'), 'inventarios.ajuste');
    await waitFor(() => expect(screen.getByLabelText('Persona').querySelectorAll('option').length).toBeGreaterThan(1));
    await u.selectOptions(screen.getByLabelText('Persona'), 'u-sup');
    expect(localStorage.getItem(clave(e, 'registro.accion'))).toBe('"inventarios.ajuste"');
    expect(localStorage.getItem(clave(e, 'registro.persona'))).toBe('"u-sup"');
    cleanup();
    ver(e);
    await waitFor(() => expect((screen.getByLabelText('Acción') as HTMLSelectElement).value).toBe('inventarios.ajuste'));
    await waitFor(() => expect((screen.getByLabelText('Persona') as HTMLSelectElement).value).toBe('u-sup'));
    await u.selectOptions(screen.getByLabelText('Acción'), '');
    await u.selectOptions(screen.getByLabelText('Persona'), '');
    expect(localStorage.getItem(clave(e, 'registro.accion'))).toBeNull();
    expect(localStorage.getItem(clave(e, 'registro.persona'))).toBeNull();
  });

  it('ignora una acción que ya no existe y una persona que ya no está, sin borrar lo guardado', async () => {
    const e = crearEntorno('adm');
    localStorage.setItem(clave(e, 'registro.accion'), '"vieja.accion"');
    localStorage.setItem(clave(e, 'registro.persona'), '"u-fantasma"');
    ver(e);
    await waitFor(() => expect(screen.getByLabelText('Persona').querySelectorAll('option').length).toBeGreaterThan(1));
    expect((screen.getByLabelText('Acción') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('Persona') as HTMLSelectElement).value).toBe('');
    expect(localStorage.getItem(clave(e, 'registro.persona'))).toBe('"u-fantasma"');
  });

  it('no mezcla personas ni comercios, y la pestaña de inicios de sesión no usa la acción guardada', async () => {
    const e = crearEntorno('adm');
    localStorage.setItem(clave(e, 'registro.accion', 'u-otra'), '"inventarios.ajuste"');
    localStorage.setItem(clave(e, 'registro.accion', e.usuario().uid, 'otro-comercio'), '"inventarios.ajuste"');
    ver(e);
    await screen.findByLabelText('Acción');
    expect((screen.getByLabelText('Acción') as HTMLSelectElement).value).toBe('');
    cleanup();
    localStorage.setItem(clave(e, 'registro.accion'), '"inventarios.ajuste"');
    sembrar(e, [{ uid: 'u-adm', rol: 'adm', accion: 'panel.inicio-sesion' }]);
    ver(e, 'sesiones');
    const tabla = await screen.findByRole('table', { name: 'Inicios de sesión' });
    await waitFor(() => expect(within(tabla).getAllByText('adm@ejemplo.test (Administrador)')).toHaveLength(1));
    expect(screen.queryByLabelText('Acción')).toBeNull();
  });

  it('«Inicios de sesión» no lee ni cambia la persona guardada de Acciones', async () => {
    const e = crearEntorno('adm');
    localStorage.setItem(clave(e, 'registro.persona'), '"u-sup"');
    sembrar(e, [{ uid: 'u-adm', rol: 'adm', accion: 'panel.inicio-sesion' }]);
    ver(e, 'sesiones');
    await screen.findByRole('table', { name: 'Inicios de sesión' });
    await waitFor(() => expect(screen.getByLabelText('Persona').querySelectorAll('option').length).toBeGreaterThan(1));
    expect((screen.getByLabelText('Persona') as HTMLSelectElement).value).toBe('');
    await userEvent.setup().selectOptions(screen.getByLabelText('Persona'), 'u-caj');
    expect(localStorage.getItem(clave(e, 'registro.persona'))).toBe('"u-sup"');
  });
});
