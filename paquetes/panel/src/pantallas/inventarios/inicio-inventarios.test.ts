// @vitest-environment jsdom
// Bloque de Inventario de Inicio (PR-3): alertas, pedidos de WhatsApp a precio de lista, movimientos e ingresos a costo vigente.
import { h } from 'preact';
import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  describe('comparación con el período anterior (C32)', () => {
    const hoy = periodoDeFechas('hoy', '2026-11-04', '2026-11-04', 'America/La_Paz');
    const actual: ResumenInventarioVista = {
      ...vacio,
      movimientosPorTipo: { pedido: { movimientos: 3, unidades: 6 }, ingreso: { movimientos: 1, unidades: 4 }, merma: { movimientos: 1, unidades: 2 } },
      pedidosWhatsapp: {
        ...vacio.pedidosWhatsapp, confirmados: 6, unidadesNetas: 6,
        aPrecioLista: [{ moneda: 'BOB', confirmadoCentavos: 30000, anuladoCentavos: 0, netoCentavos: 30000 }, { moneda: 'USD', confirmadoCentavos: 1000, anuladoCentavos: 0, netoCentavos: 1000 }],
      },
      ingresosMercaderia: { ingresos: 3, unidades: 4 },
      alertas: { bajoMinimo: 2, agotados: 1, mermasPorResolver: 0, conteosAbiertos: 0, criticos: [] },
    };
    const anterior: ResumenInventarioVista = {
      ...vacio,
      movimientosPorTipo: { pedido: { movimientos: 2, unidades: 4 }, ingreso: { movimientos: 1, unidades: 8 } },
      pedidosWhatsapp: { ...vacio.pedidosWhatsapp, confirmados: 4, unidadesNetas: 4, aPrecioLista: [{ moneda: 'BOB', confirmadoCentavos: 20000, anuladoCentavos: 0, netoCentavos: 20000 }] },
      ingresosMercaderia: { ingresos: 2, unidades: 8 },
      alertas: { bajoMinimo: 9, agotados: 9, mermasPorResolver: 0, conteosAbiertos: 0, criticos: [] },
    };
    const texto = (prueba: string): string | null | undefined => document.querySelector(`[data-prueba="${prueba}"]`)?.parentElement?.querySelector('.comparativo')?.textContent;

    it('con anterior: cada cifra lleva su línea, por moneda y por tipo, sin romper los data-prueba', () => {
      render(h(ResumenInventario, { r: actual, anterior, periodo: hoy }));
      expect(texto('wa-confirmados')).toBe('↑ 50 % frente a ayer');
      expect(texto('wa-unidades')).toBe('↑ 50 % frente a ayer');
      expect(texto('wa-monto-BOB')).toBe('↑ 50 % frente a ayer');
      expect(texto('wa-monto-USD')).toBeUndefined();
      expect(texto('ingresos-cantidad')).toBe('↑ 50 % frente a ayer');
      expect(texto('mov-ingreso')).toBe('↓ 50 % frente a ayer');
      expect(document.querySelector('[data-prueba="wa-monto-BOB"]')?.textContent).toBe('Bs 300,00');
      // Un tipo que no hubo antes cuenta como 0: no hay base para el porcentaje.
      expect(texto('mov-merma')).toBeUndefined();
    });

    it('las alertas no llevan comparación', () => {
      render(h(ResumenInventario, { r: actual, anterior, periodo: hoy }));
      expect(document.querySelector('#inicio-inv-alertas')?.parentElement?.querySelector('[aria-labelledby="inicio-inv-alertas"] .comparativo')).toBeNull();
      expect(document.querySelector('[aria-labelledby="inicio-inv-alertas"] .comparativo')).toBeNull();
    });

    it('sin anterior (null) no hay comparación y el resto se ve igual', () => {
      render(h(ResumenInventario, { r: actual, anterior: null, periodo: hoy }));
      expect(document.querySelector('.comparativo')).toBeNull();
      expect(document.querySelector('[data-prueba="wa-monto-BOB"]')?.textContent).toBe('Bs 300,00');
      expect(document.querySelector('[data-prueba="wa-confirmados"]')?.textContent).toBe('6');
    });

    it('con el doble: se pide también el período anterior, y si falla las tarjetas se ven igual', async () => {
      const e = crearEntorno('adm');
      const llamar = vi.spyOn(e.api, 'llamar');
      render(e.envolver(h(InicioInventarios, { periodo: hoy })));
      expect(await screen.findByRole('heading', { name: 'Ingresos de mercadería' })).toBeTruthy();
      await vi.waitFor(() => expect(llamar.mock.calls.filter(([n]) => n === 'resumenPeriodoInventario')).toHaveLength(2));
      const rangos = llamar.mock.calls.filter(([n]) => n === 'resumenPeriodoInventario').map(([, d]) => (d as { periodo: { desde: string } }).periodo.desde);
      expect(rangos[0]).not.toBe(rangos[1]);
      cleanup();
      const e2 = crearEntorno('adm');
      const orig = e2.api.llamar.bind(e2.api) as (n: string, d: unknown) => Promise<unknown>;
      let primera = true;
      vi.spyOn(e2.api, 'llamar').mockImplementation(((n: string, d: unknown) => {
        if (n === 'resumenPeriodoInventario') {
          if (primera) { primera = false; return orig(n, d); }
          return Promise.reject(new Error('sin red'));
        }
        return orig(n, d);
      }) as never);
      render(e2.envolver(h(InicioInventarios, { periodo: hoy })));
      expect(await screen.findByRole('heading', { name: 'Ingresos de mercadería' })).toBeTruthy();
      await new Promise((r) => setTimeout(r, 50));
      expect(document.querySelector('.comparativo')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(document.querySelector('[data-prueba="ingresos-cantidad"]')).not.toBeNull();
    });

    /** Simula el servidor: el período elegido responde con `actual`; el anterior (otro `desde`) lo decide `paraAnterior`. */
    const simular = (paraAnterior: () => Promise<ResumenInventarioVista>) => {
      const e = crearEntorno('adm');
      const orig = e.api.llamar.bind(e.api) as (n: string, d: unknown) => Promise<unknown>;
      const spy = vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: unknown) => {
        if (n !== 'resumenPeriodoInventario') return orig(n, d);
        const desde = (d as { periodo: { desde: string } }).periodo.desde;
        return desde === hoy.desde ? Promise.resolve(actual) : paraAnterior();
      }) as never);
      return { e, spy };
    };

    it('si el anterior llegó recortado (truncado) no se compara', async () => {
      const { e } = simular(() => Promise.resolve({ ...anterior, truncado: true }));
      render(e.envolver(h(InicioInventarios, { periodo: hoy })));
      expect(await screen.findByRole('heading', { name: 'Ingresos de mercadería' })).toBeTruthy();
      await new Promise((r) => setTimeout(r, 50));
      expect(document.querySelector('.comparativo')).toBeNull();
    });

    it('con el anterior completo sí se compara (control de la prueba anterior)', async () => {
      const { e } = simular(() => Promise.resolve(anterior));
      render(e.envolver(h(InicioInventarios, { periodo: hoy })));
      await vi.waitFor(() => expect(document.querySelector('.comparativo')).not.toBeNull());
    });

    it('si el anterior tarda sin terminar nunca, las tarjetas se ven igual', async () => {
      const { e } = simular(() => new Promise<ResumenInventarioVista>(() => undefined));
      render(e.envolver(h(InicioInventarios, { periodo: hoy })));
      expect(await screen.findByRole('heading', { name: 'Ingresos de mercadería' })).toBeTruthy();
      await new Promise((r) => setTimeout(r, 50));
      expect(document.querySelector('.comparativo')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(document.querySelector('[data-prueba="wa-monto-BOB"]')?.textContent).toBe('Bs 300,00');
    });

    it('si cambia solo el tipo del período, el anterior se vuelve a pedir', async () => {
      // Mismas fechas: como «mes» el anterior es el mes pasado; como «entre», los días justo antes.
      const mes = periodoDeFechas('mes', '2026-11-01', '2026-11-04', 'America/La_Paz');
      const entre = periodoDeFechas('entre', '2026-11-01', '2026-11-04', 'America/La_Paz');
      expect(mes.desde).toBe(entre.desde);
      const e = crearEntorno('adm');
      const spy = vi.spyOn(e.api, 'llamar');
      const { rerender } = render(e.envolver(h(InicioInventarios, { periodo: mes })));
      await vi.waitFor(() => expect(spy.mock.calls.filter(([n]) => n === 'resumenPeriodoInventario')).toHaveLength(2));
      rerender(e.envolver(h(InicioInventarios, { periodo: entre })));
      await vi.waitFor(() => expect(spy.mock.calls.filter(([n]) => n === 'resumenPeriodoInventario').length).toBeGreaterThanOrEqual(3));
      const desdes = spy.mock.calls.filter(([n]) => n === 'resumenPeriodoInventario').map(([, d]) => (d as { periodo: { desde: string } }).periodo.desde);
      expect(new Set(desdes).size).toBe(3);
    });
  });
});
