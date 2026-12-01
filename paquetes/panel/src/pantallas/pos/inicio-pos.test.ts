// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { periodoAnterior, rangoDe, resolverPeriodo, type Periodo } from '@novutienda/nucleo';
import { AHORA, crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import type { ResumenPeriodoVista } from '../../api/tipos.js';
import { formatearMonto } from '../../util/dinero.js';
import { InicioPos } from './inicio-pos.js';

afterEach(cleanup);

const DIA = 86_400_000;
const ZONA = 'America/La_Paz';
const periodoDe = (tipo: 'hoy' | 'ayer', ahoraMs: number): Periodo => {
  const r = resolverPeriodo({ tipo, ahoraMs, zona: ZONA });
  if (!r.ok) throw new Error(r.error);
  return r.valor;
};
const VENTA_BOB = { requestId: '', carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] } } as const;
const PAGO_BOB = [{ medio: 'efectivo', moneda: 'BOB', monto: 5568 }] as const;

interface Reloj { ahora: number }
function entorno(rol: 'caj' | 'sup' | 'adm' = 'sup'): { e: Entorno; reloj: Reloj } {
  const reloj: Reloj = { ahora: AHORA };
  return { e: crearEntorno(rol, () => reloj.ahora), reloj };
}
const abrir = (e: Entorno, bob = 10000): Promise<unknown> => e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: bob } });
const vender = async (e: Entorno): Promise<string> => {
  const r = await e.api.llamar('confirmarVenta', { ...VENTA_BOB, requestId: uuid(), pagos: [...PAGO_BOB] });
  return r.venta.ventaId;
};
const ver = (e: Entorno, p: Periodo): void => void render(e.envolver(h(InicioPos, { periodo: p })));
const tarjeta = async (titulo: string): Promise<HTMLElement> => (await screen.findByRole('heading', { name: titulo })).closest('section') as HTMLElement;

describe('InicioPos', () => {
  it('muestra el neto del período con lo vendido y las tarjetas, sin costo ni margen', async () => {
    const { e } = entorno('caj');
    await abrir(e);
    await vender(e);
    await vender(e);
    e.como('sup');
    const esperado = (await e.api.llamar('resumenPeriodo', { desde: periodoDe('hoy', AHORA).desde, hasta: periodoDe('hoy', AHORA).hasta, zona: ZONA })).resumen.porMoneda['BOB'];
    ver(e, periodoDe('hoy', AHORA));
    const t = await tarjeta('Vendido en caja');
    expect(within(t).getByText('Ventas realizadas').nextSibling?.textContent).toBe('2');
    // «Neto» coincide con el resumen calculado por el doble (que la prueba de pruebas/pos compara con `resumirPeriodo`).
    expect(within(t).getByText('Neto').nextSibling?.textContent).toBe(formatearMonto(esperado?.neto ?? 0, 'BOB'));
    expect(esperado?.neto).toBe(2 * 5568);
    for (const titulo of ['Cobrado por medio de pago', 'Anulaciones', 'Descuentos', 'Por cajero', 'Por caja', 'Turno abierto', 'Ingresos, egresos y cobros de crédito']) {
      await tarjeta(titulo);
    }
    expect(document.body.textContent).not.toMatch(/margen|costo/i);
    expect(document.querySelectorAll('section.inicio-tarjeta').length).toBe(8);
    expect(document.querySelector('.inicio-rejilla')).not.toBeNull();
    const cajero = await tarjeta('Por cajero');
    expect(cajero.textContent).toContain('caj@ejemplo.test');
    expect(cajero.textContent).not.toContain('u-caj');
  });

  it('separa las monedas y nunca las suma', async () => {
    const { e } = entorno('caj');
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 10000, ARS: 50000 } });
    await vender(e);
    const ars = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'AR', moneda: 'ARS', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }, pagos: [{ medio: 'efectivo', moneda: 'ARS', monto: 900000 }] });
    e.como('sup');
    ver(e, periodoDe('hoy', AHORA));
    const t = await tarjeta('Vendido en caja');
    await waitFor(() => expect(within(t).getAllByRole('heading', { level: 3 }).map((x) => x.textContent)).toEqual(['Bolivianos', 'Pesos argentinos']));
    const total = ars.venta.total;
    expect(t.textContent).toContain(formatearMonto(5568, 'BOB'));
    expect(t.textContent).toContain(formatearMonto(total, 'ARS'));
    // Ninguna cifra mezcla las monedas.
    expect(t.textContent).not.toContain(formatearMonto(5568 + total, 'BOB'));
    expect(t.textContent).not.toContain(formatearMonto(5568 + total, 'ARS'));
  });

  it('venta de ayer anulada hoy: ayer avisa que se anuló después y hoy la resta', async () => {
    const { e, reloj } = entorno('caj');
    reloj.ahora = AHORA - DIA;
    await abrir(e);
    const ventaId = await vender(e);
    await e.api.llamar('solicitarAnulacion', { ventaId, motivo: 'error de cobro' });
    reloj.ahora = AHORA;
    e.como('sup');
    // La anulación necesita un turno abierto: el de ayer sigue abierto, así que se aprueba con él.
    await e.api.llamar('aprobarAnulacion', { ventaId, motivo: 'verificado' });
    const ayer = periodoDe('ayer', AHORA);
    ver(e, ayer);
    const t = await tarjeta('Vendido en caja');
    await waitFor(() => expect(within(t).getByText('Ventas realizadas').nextSibling?.textContent).toBe('1'));
    expect(t.textContent).toContain('De estas ventas, 1 ya está anulada.');
    expect(within(t).getByText('Neto').nextSibling?.textContent).toBe(formatearMonto(5568, 'BOB'));
    cleanup();
    ver(e, periodoDe('hoy', AHORA));
    const hoy = await tarjeta('Vendido en caja');
    await waitFor(() => expect(within(hoy).getByText('Neto').nextSibling?.textContent).toBe(formatearMonto(-5568, 'BOB')));
    const anul = await tarjeta('Anulaciones');
    expect(anul.textContent).toContain('1 venta anulada');
  });

  it('avisa cuando las cifras son parciales (truncado)', async () => {
    const { e } = entorno('sup');
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: never) =>
      n === 'resumenPeriodo'
        ? original('resumenPeriodo', d).then((r: ResumenPeriodoVista) => ({ ...r, resumen: { ...r.resumen, truncado: true } }))
        : original(n as never, d)) as never);
    ver(e, periodoDe('hoy', AHORA));
    expect(await screen.findByText(/las cifras son parciales; acorte el período/)).toBeTruthy();
  });

  it('sin turno abierto lo dice; con un turno de antes del período pregunta si quedó sin cerrar', async () => {
    const { e, reloj } = entorno('sup');
    ver(e, periodoDe('hoy', AHORA));
    const sin = await tarjeta('Turno abierto');
    await waitFor(() => expect(sin.textContent).toContain('No hay turno abierto.'));
    cleanup();
    reloj.ahora = AHORA - DIA;
    e.como('caj');
    await abrir(e, 25000);
    reloj.ahora = AHORA;
    e.como('sup');
    ver(e, periodoDe('hoy', AHORA));
    const con = await tarjeta('Turno abierto');
    await waitFor(() => expect(con.textContent).toContain('Este turno se abrió antes del período: ¿quedó sin cerrar?'));
    expect(con.textContent).toContain('caj@ejemplo.test');
    expect(con.textContent).toContain(formatearMonto(25000, 'BOB'));
  });

  it('el vendedor no ve nada y no se llama al servidor', async () => {
    const { e } = entorno('caj');
    const espia = vi.spyOn(e.api, 'llamar');
    ver(e, periodoDe('hoy', AHORA));
    await new Promise((r) => setTimeout(r, 30));
    expect(document.body.textContent).toBe('');
    expect(espia.mock.calls.some((c) => c[0] === 'resumenPeriodo')).toBe(false);
  });

  it('vuelve a pedir el resumen si cambia el período', async () => {
    const { e } = entorno('sup');
    const espia = vi.spyOn(e.api, 'llamar');
    const r = render(e.envolver(h(InicioPos, { periodo: periodoDe('hoy', AHORA) })));
    await tarjeta('Vendido en caja');
    r.rerender(e.envolver(h(InicioPos, { periodo: periodoDe('ayer', AHORA) })));
    await waitFor(() => expect(espia.mock.calls.filter((c) => c[0] === 'resumenPeriodo').length).toBe(4)); // actual y anterior, por cada período
  });

  it('compara el neto con el período anterior, moneda por moneda', async () => {
    const { e, reloj } = entorno('caj');
    reloj.ahora = AHORA - DIA;
    await abrir(e);
    await vender(e);
    reloj.ahora = AHORA;
    await vender(e);
    await vender(e);
    e.como('sup');
    ver(e, periodoDe('hoy', AHORA));
    const t = await tarjeta('Vendido en caja');
    await waitFor(() => expect(within(t).getByText('↑ 100 % frente a ayer')).toBeTruthy());
  });

  /** Sustituye la respuesta del resumen del período anterior (se reconoce por su `desde`); el actual no se toca. */
  const conAnterior = (e: Entorno, p: Periodo, respuesta: (r: ResumenPeriodoVista) => ResumenPeriodoVista | Promise<never>): void => {
    const original = e.api.llamar.bind(e.api);
    const desdeAnterior = rangoDe(periodoAnterior(p)).desde;
    vi.spyOn(e.api, 'llamar').mockImplementation(((accion: string, datos: { desde?: string }) => {
      if (accion === 'resumenPeriodo' && datos.desde === desdeAnterior) return (original as (...a: unknown[]) => Promise<ResumenPeriodoVista>)(accion, datos).then(respuesta);
      return (original as (...a: unknown[]) => unknown)(accion, datos);
    }) as never);
  };

  it('si el período anterior falla, la tarjeta se ve igual y sin comparación', async () => {
    const { e, reloj } = entorno('caj');
    reloj.ahora = AHORA - DIA;
    await abrir(e);
    await vender(e);
    reloj.ahora = AHORA;
    await vender(e);
    e.como('sup');
    conAnterior(e, periodoDe('hoy', AHORA), () => Promise.reject(new Error('falla')));
    ver(e, periodoDe('hoy', AHORA));
    const t = await tarjeta('Vendido en caja');
    expect(within(t).getByText('Neto')).toBeTruthy();
    expect(t.textContent).not.toMatch(/frente a|Igual que/);
  });

  it('si el período anterior viene truncado, no compara contra cifras parciales', async () => {
    const { e, reloj } = entorno('caj');
    reloj.ahora = AHORA - DIA;
    await abrir(e);
    await vender(e);
    reloj.ahora = AHORA;
    await vender(e);
    e.como('sup');
    conAnterior(e, periodoDe('hoy', AHORA), (r) => ({ ...r, resumen: { ...r.resumen, truncado: true } }));
    ver(e, periodoDe('hoy', AHORA));
    const t = await tarjeta('Vendido en caja');
    await waitFor(() => expect(within(t).getByText('Neto')).toBeTruthy());
    expect(t.textContent).not.toMatch(/frente a|Igual que/);
  });
});
