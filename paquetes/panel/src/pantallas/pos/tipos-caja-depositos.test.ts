// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AHORA, crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import { ProveedorGuardia } from '../../ui/guardia.js';
import { DepositosDelPeriodo } from './depositos.js';
import { TiposCaja } from './tipos-caja.js';
import { PantallaVenta } from './venta.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const deposito = { moneda: 'BOB', monto: 3000, banco: 'Banco Unión', comprobante: 'B-1' };

describe('TiposCaja (Configuración, solo administrador)', () => {
  it('un vendedor o un supervisor no ven nada', () => {
    for (const rol of ['caj', 'sup'] as const) {
      const e = crearEntorno(rol);
      const { container } = render(e.envolver(h(TiposCaja as never, null) as never));
      expect(container.textContent).toBe('');
      cleanup();
    }
  });

  it('avisa al cerrar la pestaña si hay cambios sin guardar, y deja de avisar al guardar', async () => {
    const e = crearEntorno('adm');
    render(h(ProveedorGuardia, null, e.envolver(h(TiposCaja as never, null) as never)));
    const u = userEvent.setup();
    const cierre = (): boolean => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    const nombre = (await screen.findAllByLabelText(/Nombre del tipo \(egreso\)/))[0]!;
    expect(cierre()).toBe(false);
    await u.type(nombre, ' x');
    await waitFor(() => expect(cierre()).toBe(true));
    await u.click(screen.getAllByRole('button', { name: 'Guardar tipos' })[0]!);
    await screen.findByText('Tipos guardados.');
    await waitFor(() => expect(cierre()).toBe(false));
  });

  it('el administrador agrega un tipo, lo guarda y el catálogo queda con su id', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(TiposCaja as never, null) as never));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Tipos de ingreso y egreso de la caja' });
    expect(((await screen.findByLabelText(/Nombre del tipo \(egreso\)/)) as HTMLInputElement).value).toBe('Otro egreso');
    expect(screen.getByText(/«Depósito en banco» lo pone el sistema/)).toBeTruthy();
    await u.click(screen.getAllByRole('button', { name: 'Agregar un tipo' })[0]!);
    const nombres = screen.getAllByLabelText(/Nombre del tipo \(egreso\)/);
    await u.type(nombres[nombres.length - 1]!, 'Compra de insumos');
    await u.click(screen.getAllByLabelText('Pedir siempre el número de comprobante')[1]!);
    await u.click(screen.getByRole('button', { name: 'Guardar tipos' }));
    await screen.findByText('Tipos guardados.');
    const guardado = (await e.api.llamar('leerTiposCaja', {})).egreso.find((t) => t.id === 'compra-de-insumos');
    expect(guardado).toMatchObject({ nombre: 'Compra de insumos', activo: true, exigeComprobante: true });
  });

  it('el administrador fija, cambia y quita el tope de multa por moneda; un valor inválido no deja guardar', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(TiposCaja as never, null) as never));
    const u = userEvent.setup();
    const bob = (await screen.findByLabelText('Tope en BOB')) as HTMLInputElement;
    expect(bob.value).toBe('');
    await u.type(bob, 'abc');
    expect(screen.getByRole('button', { name: 'Guardar tipos' }).getAttribute('aria-disabled') ?? (screen.getByRole('button', { name: 'Guardar tipos' }) as HTMLButtonElement).disabled).toBeTruthy();
    await u.clear(bob);
    await u.type(bob, '50,50');
    await u.type(screen.getByLabelText('Tope en USD'), '10');
    await u.click(screen.getByRole('button', { name: 'Guardar tipos' }));
    await screen.findByText('Tipos guardados.');
    expect((await e.api.llamar('leerTiposCaja', {})).topeMulta).toEqual({ BOB: 5050, USD: 1000 });
    await u.clear(screen.getByLabelText('Tope en USD'));
    await u.click(screen.getByRole('button', { name: 'Guardar tipos' }));
    await waitFor(async () => expect((await e.api.llamar('leerTiposCaja', {})).topeMulta).toEqual({ BOB: 5050 }));
  });

  it('un nombre repetido o del sistema avisa y no deja guardar; un tipo nuevo se puede quitar antes de guardar', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(TiposCaja as never, null) as never));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Tipos de ingreso y egreso de la caja' });
    await screen.findByLabelText(/Nombre del tipo \(egreso\)/);
    await u.click(screen.getAllByRole('button', { name: 'Agregar un tipo' })[0]!);
    const nombres = screen.getAllByLabelText(/Nombre del tipo \(egreso\)/);
    await u.type(nombres[nombres.length - 1]!, 'depósito EN banco');
    expect((await screen.findAllByText(/está repetido/)).length).toBeGreaterThan(0);
    await u.click(screen.getByRole('button', { name: 'Guardar tipos' }));
    expect(screen.queryByText('Tipos guardados.')).toBeNull();
    expect((await e.api.llamar('leerTiposCaja', {})).egreso).toHaveLength(2);
    await u.click(screen.getByRole('button', { name: 'Quitar este tipo nuevo' }));
    expect(screen.queryByText(/está repetido/)).toBeNull();
  });

  it('un tipo que ya existe se desactiva, no se quita (no tiene botón de quitar)', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(TiposCaja as never, null) as never));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Tipos de ingreso y egreso de la caja' });
    await screen.findByLabelText(/Nombre del tipo \(egreso\)/);
    expect(screen.queryByRole('button', { name: 'Quitar este tipo nuevo' })).toBeNull();
    await u.click(screen.getAllByLabelText('Se puede elegir')[0]!);
    await u.click(screen.getByRole('button', { name: 'Guardar tipos' }));
    await screen.findByText('Tipos guardados.');
    expect((await e.api.llamar('leerTiposCaja', {})).egreso.find((t) => t.id === 'otro-egreso')?.activo).toBe(false);
  });
});

describe('venta-caja: el camino del depósito', () => {
  const ver = (e: Entorno): void => void render(h(ProveedorGuardia, null, e.envolver(h(PantallaVenta, { sub: 'caja' }))));

  it('elegir «Depósito en banco» pide banco y boleta, y registra un depósito (no un egreso común)', async () => {
    const e = crearEntorno('caj');
    const turnoId = uuid();
    await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 10000 } });
    ver(e);
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Ingresos y egresos excepcionales' });
    await waitFor(() => expect((screen.getByLabelText('Tipo') as HTMLSelectElement).options.length).toBeGreaterThan(1));
    await u.selectOptions(screen.getByLabelText('Tipo'), 'deposito-banco');
    expect(screen.queryByLabelText(/^Motivo/)).toBeNull();
    await u.type(screen.getByLabelText(/^Monto/), '30');
    // Sin banco ni boleta no se registra.
    await u.click(screen.getByRole('button', { name: 'Registrar' }));
    expect(await e.api.llamar('listarMovimientosCaja', { turnoId })).toHaveLength(0);
    await u.type(screen.getByLabelText(/^Banco/), 'Banco Unión');
    await u.type(screen.getByLabelText(/N\.º de comprobante/), 'B-77');
    await u.type(screen.getByLabelText(/^Nota/), 'Entrega del día');
    await u.click(screen.getByRole('button', { name: 'Registrar' }));
    await screen.findByText('Depósito registrado.');
    const movs = await e.api.llamar('listarMovimientosCaja', { turnoId });
    expect(movs).toHaveLength(1);
    expect(movs[0]).toMatchObject({ tipo: 'egreso', monto: 3000, categoriaId: 'deposito-banco', banco: 'Banco Unión', comprobante: 'B-77', motivo: 'Entrega del día' });
    // El formulario queda limpio y la tabla del turno lo muestra con su tipo.
    expect((screen.getByLabelText(/^Banco/) as HTMLInputElement).value).toBe('');
    const tabla = await screen.findByRole('table', { name: 'Ingresos y egresos excepcionales del turno' });
    expect(within(tabla).getByText('Depósito en banco')).toBeTruthy();
    expect(within(tabla).getByText('Vigente')).toBeTruthy();
  });

  it('un egreso común lleva el tipo elegido y su comprobante si el tipo lo exige', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('guardarTiposCaja', {
      egreso: [{ id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false }, { nombre: 'Compra con factura', activo: true, exigeComprobante: true }],
      ingreso: [{ id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false }],
    });
    const turnoId = uuid();
    await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 10000 } });
    ver(e);
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Ingresos y egresos excepcionales' });
    await waitFor(() => expect((screen.getByLabelText('Tipo') as HTMLSelectElement).options.length).toBeGreaterThan(1));
    await u.selectOptions(screen.getByLabelText('Tipo'), 'compra-con-factura');
    await u.type(screen.getByLabelText(/^Monto/), '12');
    await u.type(screen.getByLabelText(/^Motivo/), 'Bolsas');
    await u.click(screen.getByRole('button', { name: 'Registrar' }));
    expect(await e.api.llamar('listarMovimientosCaja', { turnoId })).toHaveLength(0);
    await u.type(screen.getByLabelText(/^Comprobante/), 'F-9');
    await u.click(screen.getByRole('button', { name: 'Registrar' }));
    await screen.findByText('Egreso registrado.');
    expect((await e.api.llamar('listarMovimientosCaja', { turnoId }))[0]).toMatchObject({ categoriaId: 'compra-con-factura', categoriaNombre: 'Compra con factura', comprobante: 'F-9' });
  });
});

describe('DepositosDelPeriodo (Supervisión)', () => {
  async function conDepositos(): Promise<{ e: Entorno; depositoId: string; turnoId: string }> {
    const e = crearEntorno('sup');
    const turnoId = uuid();
    const depositoId = uuid();
    await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 10000 } });
    await e.api.llamar('registrarDeposito', { requestId: depositoId, deposito: { ...deposito, nota: 'Entrega del día' } });
    await e.api.llamar('registrarDeposito', { requestId: uuid(), deposito: { ...deposito, monto: 1000, comprobante: 'B-2' } });
    await e.api.llamar('registrarMovimientoCaja', { requestId: uuid(), movimiento: { tipo: 'egreso', moneda: 'BOB', monto: 50, motivo: 'Taxi', categoriaId: 'otro-egreso' } });
    return { e, depositoId, turnoId };
  }
  const ver = (e: Entorno): void => {
    // El período por omisión es el último mes desde «hoy»: se fija el reloj del navegador al del doble.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AHORA);
    void render(e.envolver(h(DepositosDelPeriodo as never, null) as never));
  };

  it('lista solo los depósitos, con banco, boleta, nota y quién los registró; no ofrece anular los propios', async () => {
    const { e } = await conDepositos();
    ver(e);
    const tabla = await screen.findByRole('table', { name: 'Depósitos en banco del período' });
    await waitFor(() => expect(within(tabla).getAllByText('Banco Unión').length).toBe(2));
    expect(within(tabla).queryByText('Taxi')).toBeNull();
    expect(within(tabla).getByText('Entrega del día')).toBeTruthy();
    expect(within(tabla).getByText('Sin nota')).toBeTruthy();
    expect(within(tabla).getByText('B-1')).toBeTruthy();
    expect(within(tabla).getAllByText('Vigente')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^Anular depósito/ })).toBeNull();
  });

  it('otra persona anula un depósito con su motivo: queda Anulado y el dinero vuelve a la caja', async () => {
    const { e, depositoId, turnoId } = await conDepositos();
    e.como('adm');
    ver(e);
    const u = userEvent.setup();
    const tabla = await screen.findByRole('table', { name: 'Depósitos en banco del período' });
    await waitFor(() => expect(within(tabla).getAllByRole('button', { name: /^Anular depósito/ })).toHaveLength(2));
    await u.click(within(tabla).getAllByRole('button', { name: /^Anular depósito/ })[0]!);
    // Sin motivo no se confirma.
    await u.click(await screen.findByRole('button', { name: 'Confirmar anulación' }));
    expect(screen.getByText(/Si el turno de este depósito sigue abierto/)).toBeTruthy();
    expect((await e.api.llamar('listarMovimientosCaja', { turnoId })).some((m) => m.anulacion !== undefined)).toBe(false);
    await u.type(screen.getByLabelText(/Motivo de la anulación/), 'Boleta mal');
    await u.click(screen.getByRole('button', { name: 'Confirmar anulación' }));
    await waitFor(() => expect(screen.getAllByText(/^Anulado: Boleta mal/).length).toBe(1));
    expect(screen.getByText(/el dinero volvió a la caja/)).toBeTruthy();
    const movs = await e.api.llamar('listarMovimientosCaja', { turnoId });
    expect(movs.filter((m) => m.anulacion !== undefined)).toHaveLength(1);
    expect(movs.filter((m) => m.anulaA !== undefined)).toHaveLength(1);
    expect(movs.some((m) => m.requestId === depositoId)).toBe(true);
  });

  it('sin depósitos en el período avisa que no hubo', async () => {
    const e = crearEntorno('sup');
    ver(e);
    expect(await screen.findByText('No hubo depósitos en este período')).toBeTruthy();
  });
});
