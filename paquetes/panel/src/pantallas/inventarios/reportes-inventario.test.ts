// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolverPeriodo, type Periodo } from '@novutienda/nucleo';
import type { FilaRotacionVista, ReporteInventarioVista, ReporteRotacionVista } from '../../api/tipos.js';
import { AHORA, crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import { filasDeRotacion, REPORTES_INVENTARIO } from './reportes-inventario.js';
import { tablaReporteInventario } from './reportes-inventario-logica.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const periodo = (): Periodo => {
  const r = resolverPeriodo({ tipo: 'mes', ahoraMs: AHORA, zona: 'America/La_Paz' });
  if (!r.ok) throw new Error(r.error);
  return r.valor;
};
const def = (id: string) => {
  const r = REPORTES_INVENTARIO.find((x) => x.id === id);
  if (r?.Componente === undefined) throw new Error(`falta ${id}`);
  return r.Componente;
};
const ver = (e: Entorno, id: string): void => void render(e.envolver(h(def(id) as never, { periodo: periodo() }) as never));
const sinDatos = (nombre: string) => ({ name: nombre });
void sinDatos;

describe('lista REPORTES_INVENTARIO', () => {
  it('trae los 14 reportes, con grupo Inventario, descripción en palabras de usuaria y pantalla del módulo', () => {
    expect(REPORTES_INVENTARIO).toHaveLength(14);
    expect(new Set(REPORTES_INVENTARIO.map((r) => r.id)).size).toBe(14);
    for (const r of REPORTES_INVENTARIO) {
      expect(r.grupo).toBe('Inventario');
      expect(r.Componente).toBeTypeOf('function');
      expect(r.descripcion.length).toBeGreaterThan(10);
      expect(r.descripcion).not.toMatch(/kardex de|callable|saldoUbicacion|truncado/i);
      expect(r.pantalla).toBe(r.id === 'inv-mermas' ? 'mermas' : 'inventario');
    }
    expect(REPORTES_INVENTARIO.find((r) => r.id === 'inv-ingresos')?.titulo).toBe('Ingresos de mercadería (a costo vigente)');
  });
});

describe('cada reporte se dibuja', () => {
  const ids = REPORTES_INVENTARIO.filter((r) => r.id !== 'inv-kardex').map((r) => r.id);
  for (const id of ids) {
    it(`${id}: pide su reporte, dibuja una tabla o su aviso y ofrece la descarga`, async () => {
      const e = crearEntorno('adm');
      ver(e, id);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Descargar CSV' })).toBeTruthy());
      const llamada = e.api.llamadas.find((l) => l.nombre === 'reporteInventario');
      expect(llamada).toBeTruthy();
      const p = periodo();
      expect((llamada?.entrada as { periodo: unknown }).periodo).toEqual({ desde: p.desde, hasta: p.hasta, zona: p.zona });
      expect(document.querySelector('table, [role="table"], .vacio')).not.toBeNull();
    });
  }

  it('kardex: pide elegir un producto, y con uno dibuja los almacenes y descarga', async () => {
    const e = crearEntorno('adm');
    ver(e, 'inv-kardex');
    expect(e.api.llamadas.some((l) => l.nombre === 'reporteInventario')).toBe(false);
    const productos = await e.api.llamar('listarProductos', {});
    const conStock = productos.find((x) => x.stockTotal !== undefined);
    const selector = (await screen.findByLabelText('Producto')) as HTMLSelectElement;
    await waitFor(() => expect(selector.options.length).toBeGreaterThan(1));
    await userEvent.setup().selectOptions(selector, conStock?.id ?? '');
    await waitFor(() => expect(e.api.llamadas.find((l) => l.nombre === 'reporteInventario')?.entrada).toMatchObject({ tipo: 'kardex', productoId: conStock?.id }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Descargar Excel' })).toBeTruthy());
  });
});

describe('selectores propios', () => {
  it('rotación: los días y el orden llegan al servidor', async () => {
    const e = crearEntorno('adm');
    ver(e, 'inv-mayor-venta');
    const dias = (await screen.findByLabelText('Últimos')) as HTMLSelectElement;
    await userEvent.setup().selectOptions(dias, '90');
    await userEvent.setup().selectOptions(screen.getByLabelText('Ordenar por'), 'monto');
    await waitFor(() => expect(e.api.llamadas.filter((l) => l.nombre === 'reporteInventario').at(-1)?.entrada).toMatchObject({ tipo: 'rotacion', dias: 90, criterio: 'monto' }));
    expect((await screen.findAllByText(/a precio de lista de hoy/)).length).toBeGreaterThan(0);
  });

  it('sin movimiento: los días llegan al servidor', async () => {
    const e = crearEntorno('adm');
    ver(e, 'inv-sin-movimiento');
    await userEvent.setup().selectOptions(await screen.findByLabelText('Sin moverse en los últimos'), '60');
    await waitFor(() => expect(e.api.llamadas.filter((l) => l.nombre === 'reporteInventario').at(-1)?.entrada).toMatchObject({ tipo: 'sin-movimiento', dias: 60 }));
  });

  it('cobertura no pregunta el orden (no depende del criterio)', async () => {
    const e = crearEntorno('adm');
    ver(e, 'inv-cobertura');
    await screen.findByLabelText('Últimos');
    expect(screen.queryByLabelText('Ordenar por')).toBeNull();
  });
});

const fila = (nombre: string, unidades: number, monto: number | null, stock: number | null, cob: number | null): FilaRotacionVista => ({ productoId: nombre, nombre, unidades, montoCentavos: monto, stock, ventaDiaria: unidades / 30, coberturaDias: cob });
const rot: ReporteRotacionVista = {
  tipo: 'rotacion', dias: 30, criterio: 'unidades', monedaLista: 'BOB', truncado: false,
  filas: [fila('A', 5, 100, 10, 60), fila('B', 20, 50, 3, 4.5), fila('C', 0, 0, 7, null), fila('D', 0, 0, 0, null), fila('E', 1, 900, null, null)],
};
describe('las tres vistas de rotación', () => {
  it('mayor venta ordena por unidades o por monto y deja fuera lo que no salió', () => {
    expect(filasDeRotacion(rot, 'mayor-venta', 'unidades').map((f) => f.nombre)).toEqual(['B', 'A', 'E']);
    expect(filasDeRotacion(rot, 'mayor-venta', 'monto').map((f) => f.nombre)).toEqual(['E', 'A', 'B']);
  });
  it('baja rotación: solo con existencia, de menos a más', () => {
    expect(filasDeRotacion(rot, 'baja-rotacion', 'unidades').map((f) => f.nombre)).toEqual(['C', 'E', 'A', 'B']);
  });
  it('cobertura: solo con existencia y con salidas, las que antes se acaban primero', () => {
    expect(filasDeRotacion(rot, 'cobertura', 'unidades').map((f) => f.nombre)).toEqual(['B', 'A']);
  });
});

describe('permisos y ocultamientos', () => {
  it('el supervisor no ve costos en valorización ni en ingresos', async () => {
    const e = crearEntorno('sup');
    ver(e, 'inv-valorizacion');
    await screen.findByRole('button', { name: 'Descargar CSV' });
    expect(document.body.textContent).not.toMatch(/costo vigente|Valor a costo|Costo unitario/);
    cleanup();
    ver(e, 'inv-ingresos');
    await screen.findByRole('button', { name: 'Descargar CSV' });
    expect(screen.queryByText('Valor a costo')).toBeNull();
  });

  it('el administrador sí ve el costo vigente y el rótulo «a precio de lista»', async () => {
    const e = crearEntorno('adm');
    ver(e, 'inv-valorizacion');
    expect(await screen.findByText('A costo vigente')).toBeTruthy();
    expect(screen.getAllByText(/precio de lista/).length).toBeGreaterThan(0);
  });

  it('con un conteo abierto, sup ve el aviso y «Oculto», no ceros; quiebres y sin movimiento se ocultan', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('abrirConteo', { operacionId: uuid(), conteoId: 'conteo-reportes', ubicacionId: 'tienda' });
    e.como('sup');
    ver(e, 'inv-valorizacion');
    expect(await screen.findByText(/Hay un conteo abierto en Tienda/)).toBeTruthy();
    expect(document.body.textContent).toContain('Oculto');
    cleanup();
    ver(e, 'inv-quiebres');
    expect(await screen.findByText(/no se muestra mientras haya un conteo abierto/)).toBeTruthy();
    cleanup();
    ver(e, 'inv-sin-movimiento');
    expect(await screen.findByText(/no se muestra mientras haya un conteo abierto/)).toBeTruthy();
  });
});

describe('avisos del servidor', () => {
  it('avisa cuando las cifras son parciales (truncado)', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: never) => (n === 'reporteInventario' ? (original as (n: string, d: never) => Promise<object>)(n, d).then((r) => ({ ...r, truncado: true })) : original(n as never, d))) as never);
    ver(e, 'inv-ajustes');
    expect(await screen.findByText(/las cifras son parciales/)).toBeTruthy();
  });

  it('pedidos: totales por estado y monto por moneda «a precio de lista»', async () => {
    const e = crearEntorno('adm');
    const vista: ReporteInventarioVista = {
      tipo: 'pedidos', truncado: false, sinValor: 1, parciales: 0,
      porEstado: [{ estado: 'confirmado', pedidos: 2, unidades: 5 }, { estado: 'anulado', pedidos: 1, unidades: 1 }, { estado: 'rechazado', pedidos: 1, unidades: 3 }],
      aPrecioLista: [{ moneda: 'BOB', confirmadoCentavos: 21000, anuladoCentavos: 7000, netoCentavos: 14000 }],
      filas: [{ pedidoId: 'nc-1', fechaMs: AHORA, estado: 'confirmado', unidades: 5, montoCentavos: 21000, moneda: 'BOB', parcial: false }],
    };
    vi.spyOn(e.api, 'llamar').mockImplementation((async () => vista) as never);
    ver(e, 'inv-pedidos');
    expect(await screen.findByText('Rechazado por falta de stock')).toBeTruthy();
    expect(screen.getByText('Bs 140,00')).toBeTruthy();
    expect(screen.getAllByText(/a precio de lista/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/1 pedido no tiene monto/)).toBeTruthy();
  });

  it('conteos: además de las filas, una tabla por cada conteo cerrado', async () => {
    const e = crearEntorno('adm');
    const vista: ReporteInventarioVista = {
      tipo: 'operaciones', subtipo: 'conteo', truncado: false, totales: { entraron: 1, salieron: 2, unidades: 3, valorNeto: { moneda: 'USD', centavos: -500, movimientosSinCosto: 0 } },
      filas: [{ fechaMs: AHORA, operacionId: 'c1', productoId: 'a', nombre: 'Cable', ubicacionId: 'tienda', delta: -2, valorCostoCentavos: -500 }],
      porOperacion: [{ operacionId: 'c1', fechaMs: AHORA, diferencias: 1, entraron: 0, salieron: 2, valorNetoCentavos: -500 }],
    };
    vi.spyOn(e.api, 'llamar').mockImplementation((async () => vista) as never);
    ver(e, 'inv-conteos');
    expect(await screen.findByRole('table', { name: /Cada conteo cerrado/ })).toBeTruthy();
    expect(screen.getByRole('table', { name: /Conteos con diferencias/ })).toBeTruthy();
  });
});

const vistaOperaciones = (subtipo: 'ingreso' | 'traspaso'): ReporteInventarioVista => ({
  tipo: 'operaciones', subtipo, truncado: false, totales: { entraron: 3, salieron: 0, unidades: 3 },
  filas: [{ fechaMs: AHORA, operacionId: 'o1', productoId: 'a', nombre: 'Cable', ubicacionId: 'tienda', delta: 3 }],
});

describe('exportar arma las filas de la lógica', () => {
  it('descargar CSV baja las mismas filas que la tabla de la lógica', async () => {
    const e = crearEntorno('adm');
    const pedida = vistaOperaciones('ingreso');
    vi.spyOn(e.api, 'llamar').mockImplementation((async () => pedida) as never);
    let blob: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    let nombre = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { nombre = this.download; });
    ver(e, 'inv-ingresos');
    const boton = await screen.findByRole('button', { name: 'Descargar CSV' });
    await waitFor(() => expect((boton as HTMLButtonElement).disabled).toBe(false));
    await userEvent.setup().click(boton);
    await waitFor(() => expect(blob).toBeDefined());
    const p = periodo();
    expect(nombre).toBe(`ingresos-de-mercaderia_${p.fechaDesde}_${p.fechaHasta}.csv`);
    const texto = (await blob?.text()) ?? '';
    const t = tablaReporteInventario(pedida);
    for (const enc of t.encabezados) expect(texto).toContain(enc);
    expect(texto.trim().split(/\r?\n/)).toHaveLength(t.filas.length + 1);
  });

  it('la tabla en pantalla tiene las columnas de la descarga', async () => {
    const e = crearEntorno('adm');
    vi.spyOn(e.api, 'llamar').mockImplementation((async () => vistaOperaciones('traspaso')) as never);
    ver(e, 'inv-traspasos');
    const t = await screen.findByRole('table', { name: /Traspasos entre almacenes/ });
    const cols = within(t).getAllByRole('columnheader').map((c) => c.textContent?.replace(/[▲▼↑↓\s]+$/, '').trim());
    for (const enc of ['Fecha', 'Producto', 'Almacén', 'Cantidad']) expect(cols.some((c) => c?.startsWith(enc))).toBe(true);
  });
});
