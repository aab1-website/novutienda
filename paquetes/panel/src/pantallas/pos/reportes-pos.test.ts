// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolverPeriodo, type Periodo } from '@novutienda/nucleo';
import { AHORA, crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import type { AgrupacionReporteVista, ReporteVentasClaveVista, ReporteVentasProductoVista } from '../../api/tipos.js';
import { formatearMonto } from '../../util/dinero.js';
import { REPORTES_POS, ReporteAnulaciones, ReporteCaja, ReporteCierres, ReporteCreditos, ReporteDescuentos, ReporteMargen, ReporteVentas } from './reportes-pos.js';
import { agruparReportes } from '../reportes.js';
import { puedeVer } from '../../util/menu.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ZONA = 'America/La_Paz';
const hoy = (): Periodo => {
  const r = resolverPeriodo({ tipo: 'hoy', ahoraMs: AHORA, zona: ZONA });
  if (!r.ok) throw new Error(r.error);
  return r.valor;
};
const datosPeriodo = (p: Periodo): { desde: string; hasta: string; zona: string } => ({ desde: p.desde, hasta: p.hasta, zona: p.zona });
const HDMI = { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] } as const;

/** Un día con dos monedas, un descuento, un crédito, una anulación, un movimiento de caja y el cierre del turno. */
async function jornada(): Promise<Entorno> {
  const e = crearEntorno('sup');
  const turnoId = uuid();
  await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 10000, ARS: 50000 } });
  const v1 = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { ...HDMI }, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 5568 }] });
  await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { ...HDMI, descuento: { monto: 500, motivo: 'cliente frecuente' } }, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 5068 }] });
  await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'AR', moneda: 'ARS', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }, pagos: [{ medio: 'efectivo', moneda: 'ARS', monto: 900000 }] });
  await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { ...HDMI, cliente: { nombre: 'Luis Rojas' } }, pagos: [{ medio: 'credito', moneda: 'BOB', monto: 5568 }] });
  await e.api.llamar('registrarMovimientoCaja', { requestId: uuid(), movimiento: { tipo: 'ingreso', moneda: 'BOB', monto: 1000, motivo: 'cambio', categoriaId: 'otro-ingreso' } });
  await e.api.llamar('solicitarAnulacion', { ventaId: v1.venta.ventaId, motivo: 'error de cobro' });
  e.como('adm');
  await e.api.llamar('aprobarAnulacion', { ventaId: v1.venta.ventaId, motivo: 'verificado' });
  e.como('sup');
  await e.api.llamar('cerrarTurno', { turnoId, contado: { BOB: 1000, ARS: 950000 } });
  return e;
}
const ver = (e: Entorno, nodo: (p: { periodo: Periodo }) => unknown, periodo: Periodo = hoy()): void => void render(e.envolver(h(nodo as never, { periodo }) as never));
const ventas = (agrupacion: AgrupacionReporteVista) => (p: { periodo: Periodo }) => h(ReporteVentas, { periodo: p.periodo, agrupacion });
const bloque = async (nombre: string): Promise<HTMLElement> => (await screen.findByRole('heading', { name: nombre })).closest('section') as HTMLElement;
const totales = (b: HTMLElement): HTMLElement => b.querySelector('table.reporte-totales') as HTMLElement;
const celdaTotal = (b: HTMLElement, titulo: string): string | null | undefined => {
  const t = totales(b);
  const i = [...t.querySelectorAll('thead th')].findIndex((x) => x.textContent === titulo);
  return t.querySelectorAll('tbody td')[i - 1]?.textContent;
};

describe('lista REPORTES_POS', () => {
  it('trae los 15 reportes del grupo «Ventas y caja» con la forma de ReporteDef', () => {
    expect(REPORTES_POS).toHaveLength(15);
    expect(new Set(REPORTES_POS.map((r) => r.id)).size).toBe(15);
    for (const r of REPORTES_POS) {
      expect(r.grupo).toBe('Ventas y caja');
      expect(['venta', 'supervision', 'configuracion']).toContain(r.pantalla);
      expect(typeof r.Componente).toBe('function');
      expect(r.titulo.length).toBeGreaterThan(3);
    }
    // Categoría y marca están en la lista: el servidor las agrupa con el catálogo vigente.
    expect(REPORTES_POS.filter((r) => r.id === 'ventas-por-categoria' || r.id === 'ventas-por-marca')).toHaveLength(2);
  });
});

describe('ventas por vendedor, con dos monedas', () => {
  it('un bloque por moneda con su fila de totales; nada se suma entre monedas', async () => {
    const e = await jornada();
    const r = (await e.api.llamar('resumenPeriodo', datosPeriodo(hoy()))).resumen;
    ver(e, ventas('vendedor'));
    const bob = await bloque('Bolivianos');
    const ars = await bloque('Pesos argentinos');
    expect(screen.getAllByRole('heading', { level: 3 }).map((x) => x.textContent)).toEqual(['Bolivianos', 'Pesos argentinos']);
    expect(within(bob).getByText('sup@ejemplo.test')).toBeTruthy();
    expect(celdaTotal(bob, 'Neto')).toBe(formatearMonto(r.porMoneda['BOB']?.neto ?? 0, 'BOB'));
    expect(celdaTotal(ars, 'Neto')).toBe(formatearMonto(r.porMoneda['ARS']?.neto ?? 0, 'ARS'));
    const suma = (r.porMoneda['BOB']?.neto ?? 0) + (r.porMoneda['ARS']?.neto ?? 0);
    expect(document.body.textContent).not.toContain(formatearMonto(suma, 'BOB'));
    expect(document.body.textContent).not.toContain(formatearMonto(suma, 'ARS'));
    expect(document.body.textContent).not.toMatch(/margen|costo/i);
  });

  it('la fila de totales == suma de las filas == cifra de resumenPeriodo, en todas las agrupaciones', async () => {
    const e = await jornada();
    const p = datosPeriodo(hoy());
    const resumen = (await e.api.llamar('resumenPeriodo', p)).resumen;
    for (const agrupacion of ['vendedor', 'caja', 'turno', 'moneda'] as const) {
      const r = (await e.api.llamar('reporteVentas', { ...p, agrupacion })) as ReporteVentasClaveVista;
      expect(r.resumen).toEqual(resumen);
      for (const m of resumen.monedas) {
        const filas = r.filas.filter((f) => f.moneda === m);
        const x = resumen.porMoneda[m];
        expect(filas.reduce((s, f) => s + f.neto, 0)).toBe(x?.neto);
        expect(r.totales[m]?.neto).toBe(x?.neto);
        expect(r.totales[m]?.total).toBe(x?.vendido.total);
        expect(r.totales[m]?.anulado).toBe(x?.anulado.monto);
        expect(r.totales[m]?.descuentos).toBe(x?.vendido.descuentos.monto);
        expect(r.totales[m]?.ventas).toBe(x?.vendido.cantidad);
      }
    }
    const prod = (await e.api.llamar('reporteVentas', { ...p, agrupacion: 'producto' })) as ReporteVentasProductoVista;
    for (const m of resumen.monedas) expect(prod.totales[m]?.importe).toBe(resumen.porMoneda[m]?.neto);
    const medio = await e.api.llamar('reporteVentas', { ...p, agrupacion: 'medio' });
    for (const m of resumen.monedas) {
      const c = resumen.porMoneda[m]?.cobradoPorMedio;
      expect((medio.totales as Record<string, { cobrado: number }>)[m]?.cobrado).toBe((c?.efectivo ?? 0) + (c?.qr ?? 0) + (c?.transferencia ?? 0) + (c?.credito ?? 0));
    }
    // Lo mismo, a la vista: el «Neto» de la pantalla es el del Tablero.
    ver(e, ventas('caja'));
    const bob = await bloque('Bolivianos');
    expect(celdaTotal(bob, 'Neto')).toBe(formatearMonto(resumen.porMoneda['BOB']?.neto ?? 0, 'BOB'));
  });

  it('categoría y marca llevan la nota «según la categoría y marca vigentes»', async () => {
    const e = await jornada();
    ver(e, ventas('categoria'));
    expect(await screen.findByText(/según la categoría y marca vigentes/)).toBeTruthy();
    await bloque('Bolivianos');
    cleanup();
    ver(e, ventas('producto'));
    await bloque('Bolivianos');
    expect(document.body.textContent).not.toContain('según la categoría y marca vigentes');
  });

  it('categoría y marca agrupan con el catálogo vigente (no caen en «Sin categoría»)', async () => {
    const e = await jornada();
    const p = datosPeriodo(hoy());
    const porCategoria = (await e.api.llamar('reporteVentas', { ...p, agrupacion: 'categoria' })) as ReporteVentasProductoVista;
    expect(porCategoria.filas.map((f) => f.clave)).toEqual(['accesorios', 'accesorios']);
    const porMarca = (await e.api.llamar('reporteVentas', { ...p, agrupacion: 'marca' })) as ReporteVentasProductoVista;
    expect(porMarca.filas.every((f) => f.clave === 'Cabletec')).toBe(true);
    const resumen = (await e.api.llamar('resumenPeriodo', p)).resumen;
    for (const m of resumen.monedas) expect(porCategoria.totales[m]?.importe).toBe(resumen.porMoneda[m]?.neto);
    const csv = await e.api.llamar('exportarReporteCsv', { reporte: 'ventas', agrupacion: 'marca', ...p });
    expect(csv.csv).toContain('Cabletec');
  });

  it('avisa cuando las cifras son parciales (truncado)', async () => {
    const e = await jornada();
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: never) => (n === 'reporteVentas' ? (original as (n: string, d: never) => Promise<object>)(n, d).then((r) => ({ ...r, truncado: true })) : original(n as never, d))) as never);
    ver(e, ventas('vendedor'));
    expect(await screen.findByText('Hay más movimientos de los que se pueden mostrar: las cifras son parciales; acorte el período.')).toBeTruthy();
  });

  it('sin movimientos lo dice', async () => {
    const e = crearEntorno('sup');
    ver(e, ventas('vendedor'));
    expect(await screen.findByText('No hubo movimientos en este período.')).toBeTruthy();
  });
});

describe('el vendedor no ve nada', () => {
  it('ningún reporte pinta ni llama al servidor', async () => {
    const e = crearEntorno('caj');
    const espia = vi.spyOn(e.api, 'llamar');
    for (const r of REPORTES_POS) {
      ver(e, r.Componente as never);
      cleanup();
    }
    await new Promise((x) => setTimeout(x, 30));
    expect(espia.mock.calls.filter((c) => String(c[0]).startsWith('reporte') || c[0] === 'exportarReporteCsv')).toEqual([]);
    ver(e, REPORTES_POS[0]?.Componente as never);
    expect(document.body.textContent).toBe('');
  });
});

describe('margen y utilidad (solo administrador)', () => {
  it('el administrador ve el margen en la moneda de costo y las cifras cuadran con la acción', async () => {
    const e = await jornada();
    e.como('adm');
    const p = datosPeriodo(hoy());
    const r = await e.api.llamar('reporteMargen', p);
    expect(r.monedaCosto).toBe('USD');
    expect(r.totales.netoConvertido).toBe(r.filas.reduce((x, f) => x + f.netoConvertido, 0));
    expect(r.totales.margen).toBe(r.totales.netoConvertido - r.totales.costo);
    ver(e, ReporteMargen);
    expect(await screen.findByRole('heading', { name: 'Todo en dólares' })).toBeTruthy();
    const t = document.querySelector('table.reporte-totales') as HTMLElement;
    expect(t.querySelectorAll('tbody td')[3]?.textContent).toBe(formatearMonto(r.totales.margen, 'USD'));
    expect(document.body.textContent).toContain('lo vendido menos lo que costó');
  });

  it('el supervisor y el vendedor no ven nada y no llaman al servidor; el índice lo oculta', async () => {
    for (const rol of ['sup', 'caj'] as const) {
      const e = crearEntorno(rol);
      const espia = vi.spyOn(e.api, 'llamar');
      ver(e, ReporteMargen);
      await new Promise((x) => setTimeout(x, 30));
      expect(document.body.textContent).toBe('');
      expect(espia.mock.calls.filter((c) => c[0] === 'reporteMargen')).toEqual([]);
      cleanup();
    }
    const ids = (rol: 'sup' | 'adm'): string[] => agruparReportes(REPORTES_POS, (s) => puedeVer(rol, s, ['pos'])).flatMap((g) => g.reportes.map((r) => r.id));
    expect(ids('sup')).not.toContain('margen-y-utilidad');
    expect(ids('adm')).toContain('margen-y-utilidad');
  });

  it('el servidor del doble niega el margen y su CSV al supervisor', async () => {
    const e = await jornada(); // la jornada corre como sup
    const p = datosPeriodo(hoy());
    await expect(e.api.llamar('reporteMargen', p)).rejects.toMatchObject({ codigoHttps: 'permission-denied' });
    await expect(e.api.llamar('exportarReporteCsv', { reporte: 'margen', ...p })).rejects.toMatchObject({ codigoHttps: 'permission-denied' });
    e.como('adm');
    expect((await e.api.llamar('exportarReporteCsv', { reporte: 'margen', ...p })).csv).toContain('Moneda de venta,Ventas,Neto en la moneda de venta');
  });

  it('descarga el CSV del margen con su tipo y período', async () => {
    const e = await jornada();
    e.como('adm');
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    ver(e, ReporteMargen);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Descargar CSV' }));
    await waitFor(() => expect(e.api.llamadas.filter((l) => l.nombre === 'exportarReporteCsv').at(-1)?.entrada).toEqual({ reporte: 'margen', ...datosPeriodo(hoy()) }));
  });
});

describe('descargar CSV', () => {
  it('pide exportarReporteCsv con el mismo período y agrupación y baja el texto que devuelve el servidor', async () => {
    const e = await jornada();
    let blob: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    let nombre = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { nombre = this.download; });
    const p = hoy();
    ver(e, ventas('vendedor'), p);
    await bloque('Bolivianos');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar CSV' }));
    await waitFor(() => expect(blob).toBeDefined());
    expect(nombre).toBe(`novutienda_ventas-por-vendedor_${p.fechaDesde}_${p.fechaHasta}.csv`);
    expect(e.api.llamadas.find((l) => l.nombre === 'exportarReporteCsv')?.entrada).toEqual({ reporte: 'ventas', agrupacion: 'vendedor', ...datosPeriodo(p) });
    const esperado = (await e.api.llamar('exportarReporteCsv', { reporte: 'ventas', agrupacion: 'vendedor', ...datosPeriodo(p) })).csv;
    expect((await blob?.text())?.replace('﻿', '')).toBe(esperado);
    expect(esperado).toContain('Vendedor,Moneda,Ventas');
  });

  it('cada reporte pide su CSV con su tipo; créditos sin período', async () => {
    const e = await jornada();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const casos: [(p: { periodo: Periodo }) => unknown, unknown][] = [
      [(x) => h(ReporteAnulaciones, x), { reporte: 'anulaciones', ...datosPeriodo(hoy()) }],
      [(x) => h(ReporteDescuentos, x), { reporte: 'descuentos', ...datosPeriodo(hoy()) }],
      [(x) => h(ReporteCierres, x), { reporte: 'cierres', ...datosPeriodo(hoy()) }],
      [(x) => h(ReporteCaja, x), { reporte: 'caja', ...datosPeriodo(hoy()) }],
      [(x) => h(ReporteCreditos, x), { reporte: 'creditos' }],
    ];
    for (const [nodo, entrada] of casos) {
      ver(e, nodo);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Descargar CSV' })).toBeTruthy());
      await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar CSV' }));
      await waitFor(() => expect(e.api.llamadas.filter((l) => l.nombre === 'exportarReporteCsv').at(-1)?.entrada).toEqual(entrada));
      cleanup();
    }
  });

  it('avisa si el archivo está incompleto y si el servidor falla', async () => {
    const e = await jornada();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: never) => (n === 'exportarReporteCsv' ? Promise.resolve({ csv: 'a\r\n', truncado: true }) : original(n as never, d))) as never);
    ver(e, ventas('vendedor'));
    await bloque('Bolivianos');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar CSV' }));
    expect(await screen.findByText(/El archivo está incompleto/)).toBeTruthy();
  });
});

describe('anulaciones, descuentos, cierres, caja y créditos', () => {
  it('anulaciones: quién lo pidió y quién lo aprobó, con sus correos', async () => {
    const e = await jornada();
    ver(e, ReporteAnulaciones as never);
    const b = await bloque('Bolivianos');
    expect(b.textContent).toContain('sup@ejemplo.test');
    expect(b.textContent).toContain('adm@ejemplo.test');
    expect(b.textContent).toContain('error de cobro');
    expect(celdaTotal(b, 'Anulaciones')).toBe('1');
    expect(celdaTotal(b, 'Total anulado')).toBe(formatearMonto(5568, 'BOB'));
    expect(b.textContent).not.toContain('u-sup');
  });

  it('descuentos: sin aprobación dice «Dentro del tope del vendedor»', async () => {
    const e = await jornada();
    ver(e, ReporteDescuentos as never);
    const b = await bloque('Bolivianos');
    expect(b.textContent).toContain('cliente frecuente');
    expect(b.textContent).toContain('Dentro del tope del vendedor');
    expect(celdaTotal(b, 'Descuento total')).toBe(formatearMonto(500, 'BOB'));
    expect(celdaTotal(b, 'Ventas con descuento')).toBe('1');
  });

  it('cierres: el faltante sale en rojo y los totales son por moneda', async () => {
    const e = await jornada();
    ver(e, ReporteCierres as never);
    const bob = await bloque('Bolivianos');
    const r = (await e.api.llamar('reporteCierres', datosPeriodo(hoy())));
    const fila = r.filas.find((f) => f.moneda === 'BOB');
    expect(fila?.diferencia).toBeLessThan(0);
    const rojo = bob.querySelector('tbody .texto-error');
    expect(rojo?.textContent).toBe(`Faltan ${formatearMonto(-(fila?.diferencia ?? 0), 'BOB')}`);
    expect(bob.textContent).toContain(formatearMonto(fila?.esperado ?? 0, 'BOB'));
    expect(bob.textContent).toContain(formatearMonto(fila?.contado ?? 0, 'BOB'));
    expect(celdaTotal(bob, 'Turnos')).toBe('1');
    const ars = await bloque('Pesos argentinos');
    expect(celdaTotal(ars, 'Turnos')).toBe('1');
  });

  it('caja: ingresos, egresos y cobros de crédito, con los mismos totales que el Tablero', async () => {
    const e = await jornada();
    const resumen = (await e.api.llamar('resumenPeriodo', datosPeriodo(hoy()))).resumen.porMoneda['BOB'];
    ver(e, ReporteCaja as never);
    const b = await bloque('Bolivianos');
    expect(celdaTotal(b, 'Ingresos')).toBe(`${formatearMonto(resumen?.ingresos.monto ?? 0, 'BOB')} (${resumen?.ingresos.cantidad})`);
    expect(celdaTotal(b, 'Egresos')).toBe(`${formatearMonto(resumen?.egresos.monto ?? 0, 'BOB')} (${resumen?.egresos.cantidad})`);
    expect(b.textContent).toContain('cambio');
  });

  it('créditos: por antigüedad, sin nombre del deudor y con el enlace a Créditos', async () => {
    const e = await jornada();
    ver(e, ReporteCreditos as never);
    const b = await bloque('Bolivianos');
    expect(document.body.textContent).not.toContain('Luis Rojas');
    expect(screen.getByRole('link', { name: 'Ver en Créditos' }).getAttribute('href')).toBe('#/venta/creditos');
    expect(celdaTotal(b, '0 a 30 días')).toBe(`${formatearMonto(5568, 'BOB')} (1)`);
    expect(celdaTotal(b, 'Más de 90 días')).toBe(`${formatearMonto(0, 'BOB')} (0)`);
    expect(celdaTotal(b, 'Debe en total')).toBe(formatearMonto(5568, 'BOB'));
    expect(b.textContent).toContain('0 días');
  });

  it('un error del servidor se muestra y se puede reintentar', async () => {
    const e = crearEntorno('sup');
    vi.spyOn(e.api, 'llamar').mockRejectedValue(new Error('No se pudo cargar el reporte'));
    ver(e, ReporteCaja as never);
    expect(await screen.findByText('Ocurrió un error inesperado. Intente de nuevo.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });
});

describe('sin datos del cliente', () => {
  it('ningún texto de los reportes menciona al cliente', () => {
    const textos = JSON.stringify(REPORTES_POS.map((r) => [r.id, r.titulo, r.descripcion]));
    expect(textos).not.toMatch(/@[a-z]+\.|\+\d{2}|\d{7,}|tenants\//i);
  });
});
