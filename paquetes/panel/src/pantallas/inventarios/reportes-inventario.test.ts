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
  it('cobertura: con existencia y salidas (y las de existencia oculta al final), las que antes se acaban primero', () => {
    expect(filasDeRotacion(rot, 'cobertura', 'unidades').map((f) => f.nombre)).toEqual(['B', 'A', 'E']);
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
    expect(await screen.findByText('Rechazado por falta de existencia')).toBeTruthy();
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

describe('mientras carga no se muestran datos viejos', () => {
  const pedidos = (e: Entorno): { entrada: { periodo: { desde: string } } }[] => e.api.llamadas.filter((l) => l.nombre === 'reporteInventario') as never;
  const otroPeriodo = (): Periodo => {
    const r = resolverPeriodo({ tipo: 'hoy', ahoraMs: AHORA, zona: 'America/La_Paz' });
    if (!r.ok) throw new Error(r.error);
    return r.valor;
  };

  it('al cambiar el período se vuelve a pedir con el rango nuevo y mientras tanto no hay descarga', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api);
    let soltar: (() => void) | undefined;
    const Comp = def('inv-ajustes') as never;
    const { rerender } = render(e.envolver(h(Comp, { periodo: periodo() }) as never));
    await screen.findByRole('button', { name: 'Descargar CSV' });
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: never) => (n === 'reporteInventario' ? new Promise((r) => { soltar = () => r(original(n as never, d)); }) : original(n as never, d))) as never);
    const otro = otroPeriodo();
    rerender(e.envolver(h(Comp, { periodo: otro }) as never));
    await waitFor(() => expect(soltar).toBeDefined());
    expect(screen.queryByRole('button', { name: 'Descargar CSV' })).toBeNull();
    soltar?.();
    await screen.findByRole('button', { name: 'Descargar CSV' });
    expect(pedidos(e).at(-1)?.entrada.periodo.desde).toBe(otro.desde);
  });

  it('valorización y garantías no se vuelven a pedir al cambiar el período', async () => {
    const e = crearEntorno('adm');
    const Comp = def('inv-garantias') as never;
    const { rerender } = render(e.envolver(h(Comp, { periodo: periodo() }) as never));
    await screen.findByRole('button', { name: 'Descargar CSV' });
    rerender(e.envolver(h(Comp, { periodo: otroPeriodo() }) as never));
    await new Promise((x) => setTimeout(x, 30));
    expect(pedidos(e)).toHaveLength(1);
  });
});

describe('lo oculto por un conteo abierto', () => {
  const conConteo = async (): Promise<Entorno> => {
    const e = crearEntorno('adm');
    await e.api.llamar('abrirConteo', { operacionId: uuid(), conteoId: 'conteo-reportes', ubicacionId: 'tienda' });
    e.como('sup');
    return e;
  };

  it('garantías: «En existencia» sale Oculto, no 0', async () => {
    const e = await conConteo();
    ver(e, 'inv-garantias');
    const dt = await screen.findByText('En existencia');
    expect(dt.nextElementSibling?.textContent).toBe('Oculto');
  });

  it('valorización: la existencia de cada producto sale Oculto y no 0', async () => {
    const e = await conConteo();
    ver(e, 'inv-valorizacion');
    const tabla = await screen.findByRole('table', { name: /Valor del inventario/ });
    const celdas = [...tabla.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td, th')[2]?.textContent);
    expect(celdas.length).toBeGreaterThan(0);
    expect(celdas.every((c) => c === 'Oculto')).toBe(true);
  });

  it('kardex: con saldos null se ven «Oculto» y ningún saldo inventado', async () => {
    const e = await conConteo();
    const vista: ReporteInventarioVista = {
      tipo: 'kardex', productoId: 'a', monedaCosto: 'USD', truncado: false, existenciasOcultas: true, conteosAbiertos: [{ ubicacionId: 'tienda', conteoId: 'c', abiertoEn: null }],
      ubicaciones: [{ ubicacionId: 'tienda', saldoInicial: null, entradas: 2, salidas: 1, saldoFinal: null, coincide: null, lineas: [{ fechaMs: AHORA, tipo: 'venta', operacionId: 'o', delta: -1, saldo: null }] }],
    };
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: never) => (n === 'reporteInventario' ? Promise.resolve(vista) : original(n as never, d))) as never);
    ver(e, 'inv-kardex');
    const selector = (await screen.findByLabelText('Producto')) as HTMLSelectElement;
    await waitFor(() => expect(selector.options.length).toBeGreaterThan(1));
    await userEvent.setup().selectOptions(selector, selector.options[1]?.value ?? '');
    const seccion = await screen.findByRole('region', { name: 'Tienda' });
    expect(seccion.textContent).toContain('Había al empezar');
    expect(within(seccion).getAllByText('Oculto').length).toBeGreaterThanOrEqual(3);
  });

  it('cobertura: el producto con existencia oculta aparece como Oculto', async () => {
    const e = await conConteo();
    const vista: ReporteInventarioVista = { tipo: 'rotacion', dias: 30, criterio: 'unidades', monedaLista: 'BOB', truncado: false, filas: [fila('Cable', 4, 100, null, null)] };
    vi.spyOn(e.api, 'llamar').mockImplementation((async () => vista) as never);
    ver(e, 'inv-cobertura');
    const tabla = await screen.findByRole('table', { name: /Cobertura/ });
    expect(within(tabla).getByText('Cable')).toBeTruthy();
    expect(within(tabla).getByText('Oculto')).toBeTruthy();
  });

  it('el supervisor no ve costos ni en pantalla ni en el CSV', async () => {
    const e = crearEntorno('sup');
    let blob: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    ver(e, 'inv-valorizacion');
    const boton = await screen.findByRole('button', { name: 'Descargar CSV' });
    await userEvent.setup().click(boton);
    await waitFor(() => expect(blob).toBeDefined());
    const csv = (await blob?.text()) ?? '';
    for (const t of [document.body.textContent ?? '', csv]) expect(t).not.toMatch(/Costo unitario|Valor a costo|costo vigente/);
  });
});
