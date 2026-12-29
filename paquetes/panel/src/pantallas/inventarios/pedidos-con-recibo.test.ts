// @vitest-environment jsdom
// Pedidos de WhatsApp con recibo (su monto está en las ventas, no en «A precio de lista»): se dice cuántos son y cuáles, sin
// confundirlos con los que no tienen monto. Sin ese dato (ninguno, o un servidor anterior) la pantalla queda como estaba.
import { h } from 'preact';
import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { periodoDeFechas } from '@novutienda/nucleo';
import type { ReportePedidosVista, ResumenInventarioVista } from '../../api/tipos.js';
import { crearEntorno } from '../../ayuda-pruebas.js';
import { ResumenInventario } from './inicio-inventarios.js';
import { tablaReporteInventario } from './reportes-inventario-logica.js';
import { REPORTES_INVENTARIO } from './reportes-inventario.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const periodo = periodoDeFechas('entre', '2026-11-03', '2026-11-05', 'America/La_Paz');

const resumen = (extra: Partial<ResumenInventarioVista['pedidosWhatsapp']> = {}): ResumenInventarioVista => ({
  movimientosPorTipo: {},
  pedidosWhatsapp: { confirmados: 3, anulados: 0, rechazados: 0, unidadesConfirmadas: 3, unidadesAnuladas: 0, unidadesNetas: 3, aPrecioLista: [], sinValor: 1, parciales: 0, ...extra },
  ingresosMercaderia: { ingresos: 0, unidades: 0 },
  alertas: null,
  truncado: false,
});

const fila = (pedidoId: string, extra: Partial<ReportePedidosVista['filas'][number]> = {}): ReportePedidosVista['filas'][number] => (
  { pedidoId, fechaMs: 1, estado: 'confirmado', unidades: 1, montoCentavos: null, moneda: null, parcial: false, ...extra }
);
/** Un grupo mixto: un pedido con recibo y otro sin monto. `viejo`: un servidor que todavía no informa `conVenta`. */
const reporte = (viejo = false): ReportePedidosVista => ({
  tipo: 'pedidos', truncado: false, aPrecioLista: [], sinValor: 1, parciales: 0,
  filas: [fila('con-recibo', viejo ? {} : { conVenta: 1 }), fila('sin-monto')],
  porEstado: [{ estado: 'confirmado', pedidos: 2, unidades: 2, ...(viejo ? {} : { conVenta: 1 }) }],
} as ReportePedidosVista);

const NOTA = /con recibo: su monto está en los reportes de ventas y no entra en «A precio de lista»/;

describe('Inicio: «A precio de lista»', () => {
  it('dice cuántos pedidos con recibo quedaron fuera', () => {
    render(h(ResumenInventario, { r: resumen({ conVenta: 2 }) }));
    expect(screen.getByText(NOTA).textContent).toContain('2 pedidos con recibo: su monto');
  });
  it('sin pedidos con recibo (o con un servidor anterior) no dice nada', () => {
    render(h(ResumenInventario, { r: resumen() }));
    expect(document.body.textContent).not.toContain('con recibo');
  });
});

describe('Pedidos de WhatsApp por estado', () => {
  async function ver(datos: ReportePedidosVista): Promise<void> {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation((async (n: string, en: never) => (n === 'reporteInventario' ? datos : original(n as never, en))) as never);
    const Reporte = REPORTES_INVENTARIO.find((x) => x.id === 'inv-pedidos')?.Componente;
    if (!Reporte) throw new Error('falta el reporte');
    render(e.envolver(h(Reporte, { periodo })));
    await screen.findByRole('rowheader', { name: 'sin-monto' });
  }

  it('un grupo mixto distingue el pedido con recibo del que no tiene monto', async () => {
    await ver(reporte());
    expect(screen.getByText(NOTA).textContent).toContain('1 pedido con recibo');
    expect(screen.getByText(/1 pedido no tiene monto/)).toBeTruthy();
    expect(document.body.textContent).toContain('2 (2 unid.) · 1 con recibo');
    expect(screen.getByRole('row', { name: /con-recibo/ }).textContent).toContain('Con recibo');
    expect(screen.getByRole('row', { name: /sin-monto/ }).textContent).not.toContain('Con recibo');
  });
  it('con un servidor anterior queda como estaba', async () => {
    await ver(reporte(true));
    expect(document.body.textContent).not.toMatch(/con recibo/i);
    expect(tablaReporteInventario(reporte(true)).filas.map((f) => f[4])).toEqual(['', '']);
  });
});
