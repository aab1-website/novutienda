// @vitest-environment jsdom
// Ventas por WhatsApp en el panel (plan del recibo por pedido): «WhatsApp» en lugar de un usuario, caja o turno, lo cobrado aparte
// de la caja, sin anulación desde el panel y el celular del recibo. Sin ventas de WhatsApp, las pantallas quedan como estaban.
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolverPeriodo, type Periodo } from '@novutienda/nucleo';
import { AHORA, crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import type { Recibo, VentaPos } from '../../api/tipos.js';
import { mensajeDeError } from '../../api/errores.js';
import { formatearMonto } from '../../util/dinero.js';
import { autorSistema, nombreAccion } from '../../util/acciones-auditoria.js';
import { nombreDeAccion } from './nombres-auditoria.js';
import { InicioPos } from './inicio-pos.js';
import { ReporteVentas } from './reportes-pos.js';
import { PantallaSupervision } from './supervision.js';
import { VentaHistorial } from './venta-historial.js';
import { AccionesRecibo, ReciboVista } from '../recibos/recibo-vista.js';
import { textoEnvioRecibo } from '../recibos/recibos.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const periodo = ((): Periodo => {
  const r = resolverPeriodo({ tipo: 'hoy', ahoraMs: AHORA, zona: 'America/La_Paz' });
  if (!r.ok) throw new Error(r.error);
  return r.valor;
})();

/** Una venta de caja real y, a partir de ella, otra como la que deja el servidor para un pedido de WhatsApp. */
async function conVentas(opciones: { whatsapp?: boolean; celular?: string; moneda?: string } = {}): Promise<{ e: Entorno; caja: VentaPos; recibo: Recibo }> {
  const e = crearEntorno('sup');
  await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 10000 } });
  const r = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 5568 }] });
  const caja = r.venta;
  const base = await e.api.llamar('obtenerRecibo', { ventaId: caja.ventaId });
  if (!base) throw new Error('sin recibo');
  const moneda = opciones.moneda ?? 'BOB';
  const cliente = { nombre: 'Cliente de WhatsApp', ...(opciones.celular !== undefined ? { telefono: opciones.celular } : {}) };
  const ventaId = uuid();
  const venta: VentaPos = {
    ...caja, ventaId, turnoId: 'whatsapp', cajaId: 'whatsapp', cajeroUid: 'whatsapp', origen: 'whatsapp', pedidoId: 'ped-1', moneda,
    pagos: [{ medio: 'qr', moneda, monto: 5568, registradoPor: 'whatsapp' }], cliente, receiptNo: caja.receiptNo + 1,
  };
  const recibo: Recibo = { ...base, reciboId: `recibo-${ventaId}`, ventaId, numero: 'A-000002', moneda, cliente, origen: 'whatsapp', pedidoId: 'ped-1', pagos: [{ medio: 'qr', moneda, monto: 5568 }] };
  if (opciones.whatsapp !== false) {
    e.api.estado.ventas.set(ventaId, venta);
    e.api.estado.recibos.set(recibo.reciboId, recibo);
  }
  return { e, caja, recibo };
}

const tarjeta = async (titulo: string): Promise<HTMLElement> => (await screen.findByRole('heading', { name: titulo })).closest('section') as HTMLElement;

describe('nombres', () => {
  it('las acciones y el autor de una venta por WhatsApp se nombran en palabras', () => {
    expect(autorSistema('whatsapp')).toBe('WhatsApp');
    for (const c of ['pos.venta.whatsapp', 'pos.venta.unir-pedido', 'pos.venta.desunir-pedido', 'pos.anulacion.whatsapp']) {
      expect(nombreAccion(c)).toMatch(/WhatsApp/);
      expect(nombreDeAccion(c)).toBe(nombreAccion(c));
    }
  });
});

describe('auditoría del POS', () => {
  it('el autor de una venta por WhatsApp es «WhatsApp», sin rol', async () => {
    const e = crearEntorno('sup');
    e.api.estado.auditoria.push({ id: 'a-wa', fecha: new Date(AHORA).toISOString(), uid: 'whatsapp', rol: 'sup', accion: 'pos.venta.whatsapp', ruta: 'ventas/x' });
    render(e.envolver(h(PantallaSupervision, { sub: 'auditoria' })));
    const tabla = await screen.findByRole('table', { name: 'Registro de auditoría' });
    expect(within(tabla).getByText('WhatsApp')).toBeTruthy();
    expect(tabla.textContent).not.toContain('usuario no identificado');
  });
});

describe('Inicio', () => {
  it('lo cobrado por WhatsApp va aparte de la caja y el total dice que incluye ambos', async () => {
    const { e } = await conVentas();
    render(e.envolver(h(InicioPos, { periodo })));
    const vendido = await tarjeta('Vendido');
    expect(vendido.textContent).toContain('El total vendido incluye las ventas de caja y las de WhatsApp.');
    expect(screen.queryByRole('heading', { name: 'Vendido en caja' })).toBeNull();
    const cobrado = await tarjeta('Cobrado por medio de pago');
    expect(cobrado.textContent).toContain('En caja');
    expect(cobrado.textContent).toContain('Por WhatsApp');
    expect(cobrado.textContent).toContain(`Cobrado en total (caja y WhatsApp): ${formatearMonto(11136, 'BOB')}`);
    expect((await tarjeta('Por caja')).textContent).toContain('WhatsApp: ');
    expect((await tarjeta('Por caja')).textContent).not.toContain('Caja whatsapp');
    expect((await tarjeta('Por cajero')).textContent).toContain('WhatsApp: ');
    expect(document.body.textContent).not.toContain('usuario no identificado');
  });
  it('sin ventas por WhatsApp queda como antes', async () => {
    const { e } = await conVentas({ whatsapp: false });
    render(e.envolver(h(InicioPos, { periodo })));
    await tarjeta('Vendido en caja');
    expect(document.body.textContent).not.toContain('WhatsApp');
  });
});

describe('reportes', () => {
  const ver = (e: Entorno, agrupacion: 'vendedor' | 'caja' | 'turno' | 'medio'): void => void render(e.envolver(h(ReporteVentas, { periodo, agrupacion })));
  it.each(['vendedor', 'caja', 'turno'] as const)('por %s la clave es «WhatsApp»', async (agrupacion) => {
    const { e } = await conVentas();
    ver(e, agrupacion);
    expect(await screen.findByRole('rowheader', { name: 'WhatsApp' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/usuario no identificado|Caja whatsapp|Turno whatsapp/);
  });
  it('por medio de pago separa las filas de WhatsApp y el total lo dice; el CSV también las separa', async () => {
    const { e } = await conVentas();
    ver(e, 'medio');
    expect(await screen.findByRole('rowheader', { name: 'QR (WhatsApp)' })).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: 'QR' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Cobrado en caja y por WhatsApp' })).toBeTruthy();
    const csv = await e.api.llamar('exportarReporteCsv', { reporte: 'ventas', agrupacion: 'medio', desde: periodo.desde, hasta: periodo.hasta, zona: periodo.zona });
    expect(csv.csv).toContain('qr (WhatsApp)');
  });
  it('con ventas a crédito, el total del reporte no se llama «cobrado» y el de Inicio no las suma', async () => {
    const { e, caja } = await conVentas();
    const deWhatsapp = [...e.api.estado.ventas.values()].find((v) => v.origen === 'whatsapp') as VentaPos;
    // Bs 100 en efectivo y Bs 50 a crédito en caja; Bs 20 por WhatsApp.
    e.api.estado.ventas.set(caja.ventaId, { ...caja, subtotal: 15000, total: 15000, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 10000 }, { medio: 'credito', moneda: 'BOB', monto: 5000 }] });
    e.api.estado.ventas.set(deWhatsapp.ventaId, { ...deWhatsapp, subtotal: 2000, total: 2000, pagos: [{ medio: 'qr', moneda: 'BOB', monto: 2000 }] });
    ver(e, 'medio');
    const titulo = await screen.findByRole('columnheader', { name: 'Total en caja y por WhatsApp (incluye crédito)' });
    expect(titulo.closest('table')?.querySelector('tbody td')?.textContent).toBe(formatearMonto(17000, 'BOB'));
    expect(screen.queryByRole('columnheader', { name: 'Cobrado en caja y por WhatsApp' })).toBeNull();
    cleanup();
    render(e.envolver(h(InicioPos, { periodo })));
    expect((await tarjeta('Cobrado por medio de pago')).textContent).toContain(`Cobrado en total (caja y WhatsApp): ${formatearMonto(12000, 'BOB')}`);
  });
  it('sin ventas por WhatsApp no aparece', async () => {
    const { e } = await conVentas({ whatsapp: false });
    ver(e, 'medio');
    expect((await screen.findAllByRole('columnheader', { name: 'Cobrado' })).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain('WhatsApp');
  });
});

describe('ventas y anulaciones', () => {
  it('una venta por WhatsApp no ofrece anular y explica dónde se anula', async () => {
    const { e, caja } = await conVentas();
    render(e.envolver(h(VentaHistorial, {})));
    await screen.findByText('Venta por WhatsApp: se anula en NovuChat, anulando el pedido.');
    expect(screen.queryByRole('button', { name: 'Solicitar anulación de A-000002' })).toBeNull();
    expect(screen.getByRole('button', { name: `Solicitar anulación de A-${String(caja.receiptNo).padStart(6, '0')}` })).toBeTruthy();
  });
  it('una venta de caja unida lo dice', async () => {
    const { e, caja } = await conVentas({ whatsapp: false });
    e.api.estado.ventas.set(caja.ventaId, { ...caja, pedidoUnido: { pedidoId: 'ped-1', enMs: AHORA } });
    render(e.envolver(h(VentaHistorial, {})));
    expect(await screen.findByText(/Unida al pedido de WhatsApp/)).toBeTruthy();
  });
  it('el servidor de prueba rechaza anularla, con un mensaje claro', async () => {
    const { e } = await conVentas();
    const venta = [...e.api.estado.ventas.values()].find((v) => v.origen === 'whatsapp');
    const error = await e.api.llamar('solicitarAnulacion', { ventaId: venta?.ventaId ?? '', motivo: 'error' }).catch((x: unknown) => x);
    expect(mensajeDeError(error)).toBe('Esta venta es de un pedido de WhatsApp: para anularla, anule el pedido en NovuChat.');
  });
});

describe('recibo de una venta por WhatsApp', () => {
  const ver = (e: Entorno, recibo: Recibo): void => void render(e.envolver(h(AccionesRecibo, { recibo, alCambiar: () => undefined })));
  const campo = (): HTMLElement | null => screen.queryByLabelText('Teléfono del cliente');

  it('lleva el rótulo y no dice que lo registró el vendedor', async () => {
    const { e, recibo } = await conVentas();
    render(e.envolver(h(ReciboVista, { recibo, registradoPor: { qr: 'sup@ejemplo.test' } })));
    expect(screen.getByText('Venta por WhatsApp')).toBeTruthy();
    expect(within(screen.getByRole('article')).getByText(/^QR:/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('registrado por');
  });
  it('con un celular que no se puede completar, pide escribirlo y luego prepara el enlace con el escrito', async () => {
    const { e, recibo } = await conVentas({ celular: '1155551234', moneda: 'BOB' });
    const u = userEvent.setup();
    ver(e, recibo);
    expect(campo()).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Preparar WhatsApp' }));
    await waitFor(() => expect(campo()).not.toBeNull());
    expect(screen.getAllByText(/No hay un celular válido del cliente/).length).toBeGreaterThan(0);
    await u.type(campo() as HTMLElement, '70012345');
    await u.click(screen.getByRole('button', { name: 'Preparar WhatsApp' }));
    const enlace = await screen.findByRole('link', { name: /Abrir WhatsApp/ });
    expect(enlace.getAttribute('href')).toContain('wa.me/59170012345?');
  });
  it('en pesos argentinos la ayuda habla del código de área y un número local se completa', async () => {
    const { e, recibo } = await conVentas({ moneda: 'ARS' });
    const u = userEvent.setup();
    ver(e, recibo);
    expect(screen.getByText(/código de área y el número/)).toBeTruthy();
    await u.type(campo() as HTMLElement, '1155551234');
    await u.click(screen.getByRole('button', { name: 'Preparar WhatsApp' }));
    expect((await screen.findByRole('link', { name: /Abrir WhatsApp/ })).getAttribute('href')).toContain('wa.me/5491155551234?');
  });
  it('ya marcado sin teléfono, el campo aparece de entrada y la lista lo dice', async () => {
    const { e, recibo } = await conVentas({ celular: '123456' });
    const marcado: Recibo = { ...recibo, envioWhatsapp: { estado: 'sin_telefono' } };
    ver(e, marcado);
    expect(campo()).not.toBeNull();
    expect(textoEnvioRecibo(marcado)).toBe('Falta un celular válido');
    expect(textoEnvioRecibo({ ...marcado, origen: undefined } as unknown as Recibo)).toBe('Sin teléfono del cliente');
  });
});

describe('ventas que suman caja y WhatsApp', () => {
  const NOTA = 'Incluye las ventas de caja y las de WhatsApp.';
  const AGRUPACIONES = ['moneda', 'producto', 'categoria', 'marca'] as const;
  const ver = async (e: Entorno, agrupacion: 'vendedor' | (typeof AGRUPACIONES)[number]): Promise<void> => {
    render(e.envolver(h(ReporteVentas, { periodo, agrupacion })));
    await screen.findByRole('button', { name: 'Descargar CSV' });
  };
  it.each(AGRUPACIONES)('por %s lo dice si el período tiene ventas por WhatsApp', async (agrupacion) => {
    const { e } = await conVentas();
    await ver(e, agrupacion);
    expect(document.body.textContent).toContain(NOTA);
  });
  it.each(AGRUPACIONES)('por %s, sin ventas por WhatsApp no dice nada', async (agrupacion) => {
    const { e } = await conVentas({ whatsapp: false });
    await ver(e, agrupacion);
    expect(document.body.textContent).not.toContain('WhatsApp');
  });
  it('por vendedor no hace falta: WhatsApp tiene su fila', async () => {
    const { e } = await conVentas();
    await ver(e, 'vendedor');
    expect(document.body.textContent).not.toContain(NOTA);
  });
  it('con un servidor anterior, sin el resumen de WhatsApp, queda como estaba', async () => {
    const { e } = await conVentas();
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation((async (n: string, en: never) => {
      const r: unknown = await original(n as never, en);
      return n === 'reporteVentas' ? { ...(r as object), resumen: undefined } : r;
    }) as never);
    await ver(e, 'moneda');
    expect(document.body.textContent).not.toContain('WhatsApp');
  });
});
