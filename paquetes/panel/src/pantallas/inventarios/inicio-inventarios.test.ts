// @vitest-environment jsdom
// Bloque de Inventario de Inicio (PR-3): alertas, pedidos de WhatsApp a precio de lista, movimientos e ingresos a costo vigente.
import { h } from 'preact';
import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { periodoDeFechas } from '@novutienda/nucleo';
import type { ResumenInventarioVista } from '../../api/tipos.js';
import { AHORA, crearEntorno, uuid } from '../../ayuda-pruebas.js';
import { filasMovimientos, InicioInventarios, ResumenInventario } from './inicio-inventarios.js';

afterEach(cleanup);

// AHORA es el 04/11/2026: el período abarca del 03 al 05 en La Paz.
const periodo = periodoDeFechas('entre', '2026-11-03', '2026-11-05', 'America/La_Paz');
void AHORA;
const vacio: ResumenInventarioVista = {
  movimientosPorTipo: {},
  pedidosWhatsapp: { confirmados: 0, anulados: 0, rechazados: 0, unidadesConfirmadas: 0, unidadesAnuladas: 0, unidadesNetas: 0, aPrecioLista: [], sinValor: 0, parciales: 0 },
  ingresosMercaderia: { ingresos: 0, unidades: 0 },
  alertas: { bajoMinimo: 0, agotados: 0, mermasPorResolver: 0, conteosAbiertos: 0, criticos: [] },
  truncado: false,
};

describe('Inicio: bloque de Inventario', () => {
  it('los pedidos de WhatsApp muestran el neto por moneda «a precio de lista», con la aclaración y los que no tienen monto', () => {
    render(
      h(ResumenInventario, {
        r: {
          ...vacio,
          pedidosWhatsapp: {
            confirmados: 3, anulados: 1, rechazados: 2, unidadesConfirmadas: 5, unidadesAnuladas: 1, unidadesNetas: 4, sinValor: 1, parciales: 0,
            aPrecioLista: [{ moneda: 'BOB', confirmadoCentavos: 21000, anuladoCentavos: 7000, netoCentavos: 14000 }],
          },
        },
      }),
    );
    expect(document.querySelector('[data-prueba="wa-monto-BOB"]')?.textContent).toBe('Bs 140,00');
    expect(screen.getByText('A precio de lista (BOB)')).toBeTruthy();
    expect(document.querySelector('[data-prueba="wa-unidades"]')?.textContent).toBe('4');
    expect(screen.getByText(/puede ser distinto de lo que se cobró/)).toBeTruthy();
    expect(screen.getByText(/1 pedido no tiene monto/)).toBeTruthy();
    // Los rechazados por falta de stock van en «Pendientes» (Central), no aquí.
    expect(screen.queryByText(/Rechazados/)).toBeNull();
  });

  it('las alertas enlazan a su detalle, sin mermas ni conteos (van en «Pendientes»), y avisan si el servidor recortó', () => {
    render(h(ResumenInventario, { r: { ...vacio, truncado: true, alertas: { bajoMinimo: 2, agotados: 1, mermasPorResolver: 1, conteosAbiertos: 1, criticos: [{ productoId: 'p', nombre: 'Cable', stock: 1, minimo: 5 }] } } }));
    expect(screen.getByRole('link', { name: /^Productos bajo el mínimo\s*2$/ }).getAttribute('href')).toBe('#/inventario/productos?mostrar=bajo');
    expect(screen.getByRole('link', { name: /^Productos agotados\s*1$/ }).getAttribute('href')).toBe('#/inventario/productos?mostrar=agotado');
    expect(screen.queryByText(/merma/i)).toBeNull();
    expect(screen.queryByText(/conteo abierto/)).toBeNull();
    expect(screen.getByText('quedan 1 (mínimo 5)')).toBeTruthy();
    expect(screen.getByText(/están incompletas/)).toBeTruthy();
    expect(document.querySelector('.inicio-rejilla section.tarjeta.inicio-tarjeta h2')?.textContent).toBe('Alertas de stock');
  });

  it('con un conteo abierto (alertas `null`) no muestra existencias', () => {
    render(h(ResumenInventario, { r: { ...vacio, alertas: null } }));
    expect(document.querySelector('[data-prueba="alertas-ocultas"]')).not.toBeNull();
    expect(screen.queryByText(/bajo el mínimo/)).toBeNull();
  });

  it('los movimientos salen en palabras de usuaria y sin los tipos que no tuvieron movimiento', () => {
    expect(filasMovimientos({ ...vacio, movimientosPorTipo: { traspaso: { movimientos: 2, unidades: 6 }, venta: { movimientos: 1, unidades: 2 }, otro: { movimientos: 1, unidades: 1 } } })).toEqual([
      { tipo: 'venta', nombre: 'Ventas en caja', movimientos: 1, unidades: 2 },
      { tipo: 'traspaso', nombre: 'Traspasos entre almacenes', movimientos: 2, unidades: 6 },
      { tipo: 'otro', nombre: 'otro', movimientos: 1, unidades: 1 },
    ]);
  });

  it('con el doble: el administrador ve el ingreso del período a costo vigente y el supervisor no ve el costo', async () => {
    const e = crearEntorno('adm');
    const [p] = await e.api.llamar('listarProductos', {});
    if (p === undefined) throw new Error('el doble no tiene productos');
    await e.api.llamar('ingresar', { operacionId: uuid(), ubicacionId: 'tienda', lineas: [p.conSerie ? { productoId: p.id, cantidad: 1, series: ['SN-INICIO-1'] } : { productoId: p.id, cantidad: 3 }] });
    render(e.envolver(h(InicioInventarios, { periodo })));
    expect(await screen.findByRole('heading', { name: 'Ingresos de mercadería' })).toBeTruthy();
    expect(document.querySelector('[data-prueba="mov-ingreso"]')?.textContent).toMatch(/unidad/);
    expect(document.querySelector('[data-prueba="ingresos-valor"]')?.textContent).toMatch(/^\S+ \d/);
    cleanup();
    e.como('sup');
    render(e.envolver(h(InicioInventarios, { periodo })));
    expect(await screen.findByRole('heading', { name: 'Ingresos de mercadería' })).toBeTruthy();
    expect(document.querySelector('[data-prueba="ingresos-cantidad"]')).not.toBeNull();
    expect(document.querySelector('[data-prueba="ingresos-valor"]')).toBeNull();
  });

  it('el cajero no puede pedir el resumen', async () => {
    const e = crearEntorno('caj');
    await expect(e.api.llamar('resumenPeriodoInventario', { periodo })).rejects.toBeTruthy();
  });
});
