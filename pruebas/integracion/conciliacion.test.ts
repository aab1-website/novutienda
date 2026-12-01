// Conciliación de punta a punta (encargo del 29/11/2026, plan §3.2-3.3, PR-6): un día de trabajo con ventas en dos
// monedas, crédito y su cobro, egreso de caja, la anulación HOY de una venta de AYER, pedidos de WhatsApp (confirmado,
// anulado y rechazado por stock), ingreso, traspaso, ajuste y merma. Al final todo debe cuadrar (I1-I4 con el conciliador
// del coordinador, más los invariantes de Inventarios), «ayer» no cambia por la anulación de hoy (H3) y el conciliador
// detecta una diferencia cuando se rompe un dato a propósito. Se cruza por id de operación, no por hora (I8).
import { cargarManual, resolverPeriodo, type Periodo } from '@novutienda/nucleo';
import { calcularFirma } from '@novutienda/nucleo/servidor';
import { anularPedidoFirmado, ajustar, confirmarPedidoFirmado, ingresar, operacionesDeInventario, resolverMerma, resumirPeriodoInventario, solicitarMerma, traspasar, type MovimientoReporte } from '@novutienda/inventarios';
import {
  abrirTurno, aprobarAnulacion, cerrarTurno, cobrarCredito, confirmarVenta, csvReporteAgrupado, csvReporteVentas, leerAnulacionPeriodo, leerCobroCredito, leerMovimientoCaja, leerVenta, registrarMovimientoCaja,
  reporteAgrupado, reporteMedios, reporteVentas, resumirPeriodo, solicitarAnulacion, type EntradaResumenPeriodo, type ReporteMedios,
} from '@novutienda/pos';
import { beforeAll, describe, expect, it } from 'vitest';
import { conciliar, type DatosConciliacion } from '../../plataforma/coordinador/conciliacion.js';
import { ADM, COTIZACION_AR, COTIZACION_BO, SUP, T, UUID, adm, altaProducto, caj, entornoListo, op, producto, sup, type Entorno } from './entorno.js';
import { verificarInvariantes } from './invariantes.js';
// El CSV de Inventarios lo arma el panel (tabla de la lógica + `aCsv` de `util/csv`, la misma que llama `ui/exportar.tsx`).
// Importarlo desde pruebas:coordinador es legal (`pruebas:*` compone módulos y Central): no agrega nada a deuda.json. Se carga por
// ruta (como `inventarios-exportacion-total.test.ts`) para no usar importación profunda estática, que el lint restringe.
const RUTA_TABLA = '../../paquetes/panel/src/pantallas/inventarios/reportes-inventario-logica.ts';
const RUTA_CSV = '../../paquetes/panel/src/util/csv.ts';
type LogicaInventario = typeof import('../../paquetes/panel/src/pantallas/inventarios/reportes-inventario-logica.js');
type CsvPanel = typeof import('../../paquetes/panel/src/util/csv.js');
type ReporteInventarioVista = Parameters<LogicaInventario['tablaReporteInventario']>[0];
const { tablaReporteInventario } = (await import(/* @vite-ignore */ RUTA_TABLA)) as LogicaInventario;
const { aCsv: aCsvPanel } = (await import(/* @vite-ignore */ RUTA_CSV)) as CsvPanel;

const SECRETO = 'secreto-de-prueba';
const ZONA = 'America/La_Paz';
const AYER_MS = Date.UTC(2026, 10, 3, 15, 0, 0); // martes 03/11/2026 11:00 en La Paz
const HOY_MS = Date.UTC(2026, 10, 4, 15, 0, 0); // miércoles 04/11/2026 11:00 en La Paz

const T1 = UUID(901);
const T2 = UUID(902);
const V1 = UUID(1); // ayer, BOB, se anula hoy
const V2 = UUID(2); // ayer, ARS
const V3 = UUID(3); // hoy, a crédito

let e: Entorno;

const periodo = (tipo: 'hoy' | 'ayer'): Periodo => {
  const r = resolverPeriodo({ tipo, ahoraMs: HOY_MS, zona: ZONA });
  if (!r.ok) throw new Error(r.error);
  return r.valor;
};

/** Datos del tenant tal como los leería el diagnóstico en vivo. */
function datos(): DatosConciliacion {
  const col = (c: string) => e.db.coleccion(`tenants/${T}/${c}`).map(({ id, datos: d }) => ({ id, datos: d }));
  return {
    ventas: col('ventas'), anulaciones: col('anulaciones'), operaciones: col('operaciones'), movimientos: col('movimientos'),
    existencias: col('existencias'), productos: col('productos'), turnos: col('turnos'), cobros: col('cobros_credito'), movimientosCaja: col('movimientos_caja'),
  };
}

/** «Vendido bruto» del período: ventas CREADAS en el período, cualquier estado (definición única, plan §3.1). */
function brutoPorMoneda(p: Periodo): Record<string, number> {
  const s: Record<string, number> = {};
  for (const { datos: v } of e.db.coleccion(`tenants/${T}/ventas`)) {
    const t = v['creadoEnMs'] as number;
    if (t >= p.desdeMs && t < p.hastaMs) s[v['moneda'] as string] = (s[v['moneda'] as string] ?? 0) + (v['total'] as number);
  }
  return s;
}

/**
 * «Anulado» del período: anulaciones con fecha en el período (pueden ser de ventas de otro día), por el total de la venta
 * anulada (la anulación no copia el total: se toma de la venta por su id, I8).
 */
function anuladoPorMoneda(p: Periodo): Record<string, number> {
  const s: Record<string, number> = {};
  for (const { datos: a } of e.db.coleccion(`tenants/${T}/anulaciones`)) {
    const t = a['creadoEnMs'] as number;
    if (t < p.desdeMs || t >= p.hastaMs) continue;
    const venta = e.db.dato(`tenants/${T}/ventas/${a['ventaId'] as string}`) as { total: number };
    s[a['moneda'] as string] = (s[a['moneda'] as string] ?? 0) + venta.total;
  }
  return s;
}

async function pedido(pedidoId: string, items: { productoId: string; cantidad: number }[]) {
  const cuerpo = JSON.stringify({ pedidoId, items, confirmadoEn: new Date(e.reloj.ahora).toISOString() });
  const marcaTiempo = String(e.reloj.ahora);
  return confirmarPedidoFirmado({ db: e.db, secreto: SECRETO, ahora: () => e.reloj.ahora }, { tenantId: T, marcaTiempo, firma: calcularFirma(SECRETO, marcaTiempo, cuerpo), cuerpo });
}

async function anularPedido(pedidoId: string) {
  const cuerpo = JSON.stringify({ pedidoId, anuladoEn: new Date(e.reloj.ahora).toISOString(), tenantId: T });
  const marcaTiempo = String(e.reloj.ahora);
  return anularPedidoFirmado({ db: e.db, secreto: SECRETO, ahora: () => e.reloj.ahora }, { tenantId: T, marcaTiempo, firma: calcularFirma(SECRETO, marcaTiempo, cuerpo), cuerpo });
}

let brutoAyerAntes: Record<string, number>;
let idsMovimientosAntesDeHoy: ReadonlySet<string>;

beforeAll(async () => {
  e = await entornoListo();
  // Un servicio que no controla stock: se vende sin mover inventario y no debe dar diferencia (I1).
  await altaProducto(e, T, producto('instalacion', { nombre: 'Instalación', controlaStock: false, precioUSD: { bo: 500, ar: 500 } }));

  // ---- Ayer: turno del cajero con una venta en bolivianos, otra en pesos y un egreso. ----
  e.reloj.ahora = AYER_MS;
  // La cotización del día anterior (la del entorno es la de hoy): sin ella, vender ayer daría «fecha futura».
  for (const [mercado, valor] of [['BO', COTIZACION_BO], ['AR', COTIZACION_AR]] as const) {
    await cargarManual(e.almacen, { mercado, valor, fecha: '2026-11-03', actor: { uid: 'u-adm', rol: 'adm', proveedor: 'password' }, ahoraMs: AYER_MS }, { tenantId: T });
  }
  await abrirTurno(e.deps, T, caj, T1, { BOB: 10_000 });
  await confirmarVenta(e.deps, T, caj, V1, { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'lapiz', cantidad: 2 }, { productoId: 'instalacion', cantidad: 1 }] }, [{ medio: 'efectivo', moneda: 'BOB', monto: 18_500, cambio: 1_000 }]);
  await confirmarVenta(e.deps, T, caj, V2, { mercado: 'AR', moneda: 'ARS', lineas: [{ productoId: 'lapiz', cantidad: 1 }] }, [{ medio: 'qr', moneda: 'ARS', monto: 1_000_000, referencia: 'QR-9' }]);
  await registrarMovimientoCaja(e.deps, T, caj, UUID(60), { tipo: 'egreso', moneda: 'BOB', monto: 2_000, motivo: 'bolsas' });
  await cerrarTurno(e.deps, T, caj, T1, { BOB: 25_500, ARS: 0, USD: 0 });
  brutoAyerAntes = brutoPorMoneda(periodo('ayer'));

  // ---- Hoy: turno del supervisor, crédito y cobro, anulación de la venta de ayer, pedidos e inventario. ----
  e.reloj.ahora = HOY_MS;
  await abrirTurno(e.deps, T, sup, T2, { BOB: 20_000 });
  await confirmarVenta(e.deps, T, sup, V3, { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'lapiz', cantidad: 1 }], cliente: { nombre: 'Cliente de prueba' } }, [{ medio: 'credito', moneda: 'BOB', monto: 7_000 }]);
  await cobrarCredito(e.deps, T, sup, UUID(80), V3, { medio: 'efectivo', monto: 3_000 });
  await solicitarAnulacion(e.deps, T, sup, V1, 'el cliente devolvió');
  await aprobarAnulacion(e.deps, T, adm, V1, 'aprobada');

  idsMovimientosAntesDeHoy = new Set(e.db.coleccion(`tenants/${T}/movimientos`).map((x) => x.id)); // para I6 (Inventarios)
  expect(await pedido('pd-1', [{ productoId: 'lapiz', cantidad: 1 }])).toMatchObject({ estado: 200 });
  expect(await pedido('pd-2', [{ productoId: 'celular', cantidad: 1 }])).toMatchObject({ estado: 200 });
  expect(await anularPedido('pd-2')).toMatchObject({ estado: 200 });
  expect((await pedido('pd-3', [{ productoId: 'lapiz', cantidad: 500 }])).estado).not.toBe(200); // sin stock: rechazado

  await e.db.runTransaction((tx) => ingresar(tx, { tenantId: T, operacionId: op('ing'), por: SUP, ubicacionId: 'deposito-2', lineas: [{ productoId: 'lapiz', cantidad: 5 }] }));
  await e.db.runTransaction((tx) => traspasar(tx, { tenantId: T, operacionId: op('tr'), por: SUP, origenId: 'deposito-1', destinoId: 'tienda', lineas: [{ productoId: 'lapiz', cantidad: 2 }] }));
  await e.db.runTransaction((tx) => ajustar(tx, { tenantId: T, operacionId: op('aj'), por: ADM, motivo: 'conteo físico', lineas: [{ productoId: 'lapiz', ubicacionId: 'deposito-1', delta: 1 }] }));
  const merma = op('merma');
  await e.db.runTransaction((tx) => solicitarMerma(tx, { tenantId: T, operacionId: merma, por: SUP, productoId: 'lapiz', ubicacionId: 'tienda', cantidad: 1, motivo: 'roto' }));
  await e.db.runTransaction((tx) => resolverMerma(tx, { tenantId: T, operacionId: op('mres'), por: ADM, mermaId: merma, decision: 'aprobada' }));
  await cerrarTurno(e.deps, T, sup, T2, { BOB: 5_500, ARS: 0, USD: 0 }); // 200 + 30 del cobro − 175 del reembolso
});

describe('conciliación de un día de trabajo', () => {
  it('todo cuadra: ventas, pedidos, kardex y caja (I1-I4) e invariantes de Inventarios', () => {
    expect(conciliar(datos())).toEqual([]);
    verificarInvariantes(e, T);
  });

  it('«ayer» no cambia cuando hoy se anula una venta de ayer; la anulación cuenta hoy (H3)', () => {
    expect(brutoPorMoneda(periodo('ayer'))).toEqual(brutoAyerAntes);
    expect(brutoAyerAntes).toEqual({ BOB: 17_500, ARS: 1_000_000 });
    expect(anuladoPorMoneda(periodo('ayer'))).toEqual({});
    expect(anuladoPorMoneda(periodo('hoy'))).toEqual({ BOB: 17_500 });
    // Neto de hoy = bruto de hoy − anulado de hoy (la venta a crédito de hoy menos la anulación de la de ayer).
    expect(brutoPorMoneda(periodo('hoy'))).toEqual({ BOB: 7_000 });
  });

  it('una salida cambiada de almacén (mismo total) también se detecta (I1 por producto y almacén)', () => {
    const d = datos();
    const movimientos = d.movimientos.map((m) => (m.id === `venta-${V2}__lapiz__tienda` ? { ...m, datos: { ...m.datos, ubicacionId: 'deposito-1' } } : m));
    expect(conciliar({ ...d, movimientos }).find((x) => x.invariante === 'I1')?.objeto).toBe(`venta ${V2}`);
  });

  it('el conciliador detecta una salida de inventario alterada (I1, I3)', () => {
    const d = datos();
    const alterados = d.movimientos.map((m) => (m.id.startsWith(`venta-${V2}__`) ? { ...m, datos: { ...m.datos, delta: -3 } } : m));
    const dif = conciliar({ ...d, movimientos: alterados });
    expect(dif.map((x) => x.invariante)).toEqual(expect.arrayContaining(['I1', 'I3']));
    expect(dif.find((x) => x.invariante === 'I1')?.objeto).toBe(`venta ${V2}`);
  });

  it('el conciliador detecta totales de turno que no salen de sus operaciones (I4) y una anulación de pedido huérfana (I2)', () => {
    const d = datos();
    const turnos = d.turnos.map((t) => (t.id === T1 ? { ...t, datos: { ...t.datos, totales: { BOB: { efectivo: 1 } } } } : t));
    const operaciones = [...d.operaciones, { id: 'nc-anula-inventado', datos: {} }];
    const dif = conciliar({ ...d, turnos, operaciones });
    expect(dif.find((x) => x.invariante === 'I4')?.objeto).toBe(`turno ${T1}`);
    expect(dif.find((x) => x.invariante === 'I2')?.objeto).toBe('pedido inventado');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// I6 «Tablero = Reportes = CSV» sobre el MISMO día de trabajo: la tarjeta del Tablero (resumen del período), la suma de las
// filas del reporte y la suma de la columna del CSV deben dar lo mismo, por moneda (Ventas) y por tipo (Inventarios).
// ---------------------------------------------------------------------------------------------------------------------

type Fila = Record<string, unknown>;
type ResumenPos = ReturnType<typeof resumirPeriodo>;
const enPeriodo = (d: Fila, campo: string, p: Periodo): boolean => typeof d[campo] === 'number' && (d[campo] as number) >= p.desdeMs && (d[campo] as number) < p.hastaMs;
/** Las mismas lecturas que `leerPeriodo` de `llamadas/pos.ts`, desde la base en memoria. */
const leerPeriodoPos = (p: Periodo): EntradaResumenPeriodo => {
  const col = (c: string, campo: string) => e.db.coleccion(`tenants/${T}/${c}`).map((x) => x.datos).filter((d) => enPeriodo(d, campo, p));
  return {
    ventasCreadas: col('ventas', 'creadoEnMs').map((d) => leerVenta(d)), ventasAnuladas: col('ventas', 'anuladaEnMs').map((d) => leerVenta(d)),
    anulaciones: col('anulaciones', 'creadoEnMs').map((d) => leerAnulacionPeriodo(d)), cobros: col('cobros_credito', 'creadoEnMs').map((d) => leerCobroCredito(d)),
    movimientos: col('movimientos_caja', 'creadoEnMs').map((d) => leerMovimientoCaja(d)), truncado: false, declaradas: ['BOB', 'ARS', 'USD'],
  };
};

/** CSV mínimo (comillas dobles, CRLF) a matriz de celdas. */
function parsearCsv(texto: string): string[][] {
  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = '';
  let entre = false;
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto[i] as string;
    if (entre) {
      if (c === '"' && texto[i + 1] === '"') { celda += '"'; i += 1; } else if (c === '"') entre = false; else celda += c;
    } else if (c === '"') entre = true;
    else if (c === ',') { fila.push(celda); celda = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i += 1;
      fila.push(celda); filas.push(fila); fila = []; celda = '';
    } else celda += c;
  }
  if (celda !== '' || fila.length > 0) { fila.push(celda); filas.push(fila); }
  return filas;
}
const aCentavos = (t: string): number => Math.round(Number(t) * 100);
/** Suma de una columna del CSV por moneda (columna «Moneda»), sin la fila de encabezados. */
function sumaCsvPorMoneda(csv: string, columna: string, convertir: (t: string) => number = Number): Record<string, number> {
  const [enc = [], ...filas] = parsearCsv(csv);
  const iCol = enc.indexOf(columna);
  const iMoneda = enc.indexOf('Moneda');
  expect(iCol, `columna «${columna}» en ${enc.join('|')}`).toBeGreaterThanOrEqual(0);
  const s: Record<string, number> = {};
  for (const f of filas) s[f[iMoneda] as string] = (s[f[iMoneda] as string] ?? 0) + convertir(f[iCol] as string);
  return s;
}
const sumaFilas = (filas: readonly { moneda: string }[], campo: string): Record<string, number> => {
  const s: Record<string, number> = {};
  for (const f of filas) s[f.moneda] = (s[f.moneda] ?? 0) + ((f as unknown as Record<string, number>)[campo] as number);
  return s;
};
const sinCeros = (o: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== 0));
const porMoneda = (r: ResumenPos, f: (m: ResumenPos['porMoneda'][string]) => number): Record<string, number> =>
  Object.fromEntries(r.monedas.map((m) => [m, f(r.porMoneda[m] as ResumenPos['porMoneda'][string])]));

/** Diferencias entre la tarjeta del Tablero, las filas del reporte y el CSV de un período, en cada agrupación y cifra. */
function conciliarVentas(p: Periodo, alterar?: (r: ReturnType<typeof reporteVentas>) => ReturnType<typeof reporteVentas>): string[] {
  const entrada = leerPeriodoPos(p);
  const tablero = resumirPeriodo(entrada);
  const dif: string[] = [];
  const cifras: [string, string, (m: ResumenPos['porMoneda'][string]) => number][] = [
    ['total', 'Total vendido', (m) => m.vendido.total], ['anulado', 'Anulado', (m) => m.anulado.monto], ['neto', 'Neto', (m) => m.neto],
    ['bruto', 'Venta bruta', (m) => m.vendido.bruto], ['ventas', 'Ventas', (m) => m.vendido.cantidad],
  ];
  for (const agrupacion of ['moneda', 'vendedor', 'caja', 'turno'] as const) {
    const base = reporteVentas(entrada, agrupacion);
    const r = alterar === undefined ? base : alterar(base);
    const csv = csvReporteVentas(r);
    for (const [campo, columna, deTablero] of cifras) {
      const t = JSON.stringify(sinCeros(porMoneda(tablero, deTablero)));
      const filas = JSON.stringify(sinCeros(sumaFilas(r.filas, campo)));
      const col = JSON.stringify(sinCeros(sumaCsvPorMoneda(csv, columna, campo === 'ventas' ? Number : aCentavos)));
      if (t !== filas) dif.push(`${agrupacion}/${campo}: Tablero ${t} != filas ${filas}`);
      if (filas !== col) dif.push(`${agrupacion}/${campo}: filas ${filas} != CSV ${col}`);
    }
  }
  return dif;
}

describe('I6: Tablero = Reportes = CSV (Ventas, el mismo día de trabajo)', () => {
  it('ayer: BOB y ARS; total, anulado, neto, bruto y cantidad coinciden por moneda en las cuatro agrupaciones', () => {
    const t = resumirPeriodo(leerPeriodoPos(periodo('ayer')));
    expect(porMoneda(t, (m) => m.vendido.total)).toMatchObject({ BOB: 17_500, ARS: 1_000_000 }); // dos monedas, sin convertir
    expect(conciliarVentas(periodo('ayer'))).toEqual([]);
  });

  it('hoy: crédito de hoy y anulación de la venta de ayer; el neto del Tablero es negativo y todo coincide', () => {
    const t = resumirPeriodo(leerPeriodoPos(periodo('hoy')));
    expect(porMoneda(t, (m) => m.vendido.total)['BOB']).toBe(7_000);
    expect(porMoneda(t, (m) => m.anulado.monto)['BOB']).toBe(17_500);
    expect(porMoneda(t, (m) => m.neto)['BOB']).toBe(-10_500);
    expect(conciliarVentas(periodo('hoy'))).toEqual([]);
  });

  it('cobrado por medio: tarjeta del Tablero = Σ filas del reporte = columna «Cobrado» del CSV, por moneda', () => {
    // Tablero = filas se cumple por construcción (`reporteMedios` sale de `resumirPeriodo`): solo la comparación con el CSV es independiente.
    for (const tipo of ['ayer', 'hoy'] as const) {
      const entrada = leerPeriodoPos(periodo(tipo));
      const tablero = resumirPeriodo(entrada);
      const r = reporteAgrupado(entrada, 'medio') as ReporteMedios;
      expect(r).toEqual(reporteMedios(entrada));
      const deTablero = sinCeros(porMoneda(tablero, (m) => m.cobradoPorMedio.efectivo + m.cobradoPorMedio.qr + m.cobradoPorMedio.transferencia + m.cobradoPorMedio.credito));
      expect(Object.keys(deTablero).length).toBeGreaterThan(0);
      expect(sinCeros(sumaFilas(r.filas, 'cobrado'))).toEqual(deTablero);
      expect(sinCeros(sumaCsvPorMoneda(csvReporteAgrupado(r), 'Cobrado', aCentavos))).toEqual(deTablero);
    }
  });

  it('un dato roto a propósito se detecta: fila del reporte alterada (Tablero != filas) y celda del CSV cambiada (filas != CSV)', () => {
    const p = periodo('ayer');
    const alterada = conciliarVentas(p, (r) => ({ ...r, filas: r.filas.map((f, i) => (i === 0 ? { ...f, total: f.total + 100 } : f)) }));
    expect(alterada.some((x) => x.includes('/total: Tablero'))).toBe(true);
    const r = reporteVentas(leerPeriodoPos(p), 'moneda');
    // Se cambia solo la celda «Total vendido» de la fila BOB (la venta bruta también vale 175.00).
    const original = parsearCsv(csvReporteVentas(r));
    const iTotal = (original[0] ?? []).indexOf('Total vendido');
    const csv = original.map((f) => (f[(original[0] ?? []).indexOf('Moneda')] === 'BOB' ? f.map((c, i) => (i === iTotal ? '176.00' : c)) : f).join(',')).join('\r\n');
    expect(csv).not.toBe(csvReporteVentas(r));
    expect(sumaCsvPorMoneda(csv, 'Total vendido', aCentavos)['BOB']).not.toBe(sumaFilas(r.filas, 'total')['BOB']);
  });
});

/**
 * Movimientos de «hoy» tal como los lee el servidor (`movimientoReporte`), desde la base en memoria. El doble guarda la marca de
 * tiempo del servidor como el texto «MARCA», sin fecha: «hoy» son los movimientos escritos después de `idsMovimientosAntesDeHoy`
 * (quedan fuera el stock inicial, las ventas de ayer y las ventas y anulaciones de hoy, que no son subtipos de operación), con la fecha
 * del reloj del día. Limitación: como la fecha es «MARCA», NO se prueba el filtro por fecha de `delPeriodo` (eso queda para los emuladores).
 */
function movimientosDe(): MovimientoReporte[] {
  return e.db.coleccion(`tenants/${T}/movimientos`).filter((x) => !idsMovimientosAntesDeHoy.has(x.id)).map((x) => x.datos).map((m) => ({
    operacionId: String(m['operacionId']), tipo: String(m['tipo']), productoId: String(m['productoId']), ubicacionId: String(m['ubicacionId']), delta: Number(m['delta']), fechaMs: HOY_MS,
    ...(typeof m['costoUSDUnit'] === 'number' ? { costoUSDUnit: m['costoUSDUnit'] } : {}),
  }));
}

describe('I6: Tablero = Reportes = CSV (Inventarios, el mismo día de trabajo)', () => {
  const SUBTIPOS = ['ingreso', 'traspaso', 'ajuste', 'merma', 'conteo'] as const;
  type Subtipo = (typeof SUBTIPOS)[number];
  const resumenHoy = () => resumirPeriodoInventario({ movimientos: movimientosDe(), operacionesPedido: [], rechazados: 0, alertas: null, conCostos: false, monedaCosto: 'USD', truncado: false });
  const vista = (subtipo: Subtipo): ReporteInventarioVista =>
    ({ tipo: 'operaciones', ...operacionesDeInventario({ subtipo, movimientos: movimientosDe(), nombres: new Map([['lapiz', 'Lápiz']]), conCostos: false, monedaCosto: 'USD' }), truncado: false }) as unknown as ReporteInventarioVista;
  const csvDe = (v: ReporteInventarioVista): string => { const t = tablaReporteInventario(v); return aCsvPanel(t.encabezados, t.filas); };
  /** Unidades de la columna «Cantidad» del CSV. El traspaso lista sus dos patas (sale y entra): cuenta solo la entrada, como el resumen. */
  const unidadesCsv = (csv: string, subtipo: Subtipo): number => {
    const [enc = [], ...filas] = parsearCsv(csv);
    const i = enc.indexOf('Cantidad');
    expect(i).toBeGreaterThanOrEqual(0);
    const cant = filas.map((f) => Number(f[i]));
    return subtipo === 'traspaso' ? cant.filter((c) => c > 0).reduce((a, c) => a + c, 0) : cant.reduce((a, c) => a + Math.abs(c), 0);
  };

  it('el día tiene movimientos de cada tipo', () => {
    const r = resumenHoy();
    expect(r.movimientosPorTipo['ingreso']?.unidades).toBe(5);
    expect(r.movimientosPorTipo['traspaso']?.unidades).toBe(2);
    expect(r.movimientosPorTipo['ajuste']?.unidades).toBe(1);
    expect(r.movimientosPorTipo['merma']?.unidades).toBe(1);
  });

  it('unidades por tipo (ingreso, traspaso, ajuste y merma con datos; conteo sin datos ese día, 0 = 0 = 0): resumen = Σ filas del reporte = columna «Cantidad» del CSV', () => {
    const r = resumenHoy();
    for (const subtipo of SUBTIPOS) {
      const desdeTablero = r.movimientosPorTipo[subtipo]?.unidades ?? 0;
      const reporte = operacionesDeInventario({ subtipo, movimientos: movimientosDe(), nombres: new Map(), conCostos: false, monedaCosto: 'USD' });
      expect(reporte.totales.unidades, `reporte ${subtipo}`).toBe(desdeTablero);
      expect(unidadesCsv(csvDe(vista(subtipo)), subtipo), `CSV ${subtipo}`).toBe(desdeTablero);
    }
  });

  it('un dato roto a propósito (fila alterada) rompe la comparación con el Tablero', () => {
    const v = vista('ingreso') as unknown as { filas: { delta: number }[] };
    v.filas = v.filas.map((f, i) => (i === 0 ? { ...f, delta: f.delta + 1 } : f));
    expect(unidadesCsv(csvDe(v as unknown as ReporteInventarioVista), 'ingreso')).not.toBe(resumenHoy().movimientosPorTipo['ingreso']?.unidades);
  });
});
