// Respaldo del POS en hojas: forma, montos en unidades, fechas en la zona del negocio y topes. Funciones puras.
import { describe, expect, it } from 'vitest';
import { armarRespaldoPos, celdaCsv, fechaHoraDeMs, HOJAS_RESPALDO_POS, MAX_DOCS_RESPALDO, MAX_FILAS_DERIVADAS_RESPALDO, manifiestoPos, type DocRespaldo } from '@novutienda/pos';

const LA_PAZ = 'America/La_Paz';
const BUENOS_AIRES = 'America/Argentina/Buenos_Aires';
const comercial = (zona?: string) => ({ mercados: [zona === undefined ? {} : { zonaHoraria: zona }], monedas: ['BOB', 'USD', 'ARS'] });
// 2026-11-10T03:30:00Z = 2026-11-09 23:30 en La Paz (UTC-4) y 2026-11-10 00:30 en Buenos Aires (UTC-3).
const MS = Date.parse('2026-11-10T03:30:00.000Z');

const venta = (extra: DocRespaldo = {}): DocRespaldo => ({
  ventaId: 'v1', turnoId: 't1', cajaId: 'caja-1', cajeroUid: 'uid-caj', estado: 'confirmada', moneda: 'BOB', serie: 'A', receiptNo: 123, creadoEnMs: MS,
  subtotal: 12_550, total: 11_550, descuento: { monto: 1_000, motivo: 'Cliente frecuente', aprobadoPor: 'uid-sup' },
  cliente: { nombre: 'Ana Pérez', telefono: '70000001' },
  lineas: [{ productoId: 'tv', nombre: 'Televisor', cantidad: 2, precioUnitario: 6_275, almacenId: 'tienda', series: ['TV-1', 'TV-2'] }],
  pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 12_000, cambio: 450 }, { medio: 'qr', moneda: 'BOB', monto: 0, referencia: 'REF-9' }],
  ...extra,
});
const vacio = { ventas: [], turnos: [], anulaciones: [], movimientos: [], creditos: [], cobros: [] };
const hoja = (r: ReturnType<typeof armarRespaldoPos>, n: string) => r.hojas.find((h) => h.nombre === n)!.filas;

describe('respaldo del POS', () => {
  it('tiene las ocho hojas en orden, con encabezados en la fila 0 y sin datos de más', () => {
    const r = armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio });
    expect(r.hojas.map((h) => h.nombre)).toEqual([...HOJAS_RESPALDO_POS]);
    expect(r.recortado).toBe(false);
    for (const h of r.hojas) expect(h.filas).toHaveLength(1);
  });

  it('Ventas: recibo legible, montos en unidades y los datos del cliente y del descuento', () => {
    const turno = { turnoId: 't1', abiertoEnMs: MS - 3_600_000, cajaId: 'caja-1', cajeroUid: 'uid-caj', estado: 'cerrado', apertura: { BOB: 10_000 }, totales: {} };
    const f = hoja(armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, ventas: [venta()], turnos: [turno] }), 'Ventas');
    expect(f[0]).toEqual(expect.arrayContaining(['Recibo', 'Subtotal', 'Descuento', 'Motivo del descuento', 'Total', 'Cliente', 'Teléfono del cliente']));
    expect(f[1]).toEqual(['A-000123', '2026-11-09 23:30', 'uid-caj', 'caja-1', '2026-11-09 22:30', 't1', 'Confirmada', 'BOB', 125.5, 10, 'Cliente frecuente', 'uid-sup', 115.5, 'Ana Pérez', '70000001', '']);
  });

  it('las fechas van en la zona del primer mercado: La Paz y Buenos Aires', () => {
    const en = (z?: string) => hoja(armarRespaldoPos({ comercial: comercial(z), ...vacio, ventas: [venta()] }), 'Ventas');
    expect(en(LA_PAZ)[1]![1]).toBe('2026-11-09 23:30');
    expect(en(BUENOS_AIRES)[1]![1]).toBe('2026-11-10 00:30');
    expect(en(LA_PAZ)[0]![1]).toBe('Fecha (hora de America/La_Paz)');
    expect(en(BUENOS_AIRES)[0]![1]).toBe('Fecha (hora de America/Argentina/Buenos_Aires)');
    // Sin zona del negocio: UTC, y el encabezado lo dice.
    expect(en(undefined)[1]![1]).toBe('2026-11-10 03:30');
    expect(String(en(undefined)[0]![1])).toMatch(/UTC/);
    expect(fechaHoraDeMs(undefined, LA_PAZ)).toBe('');
  });

  it('Líneas y Pagos: una fila por línea y por pago, con series y cambio', () => {
    const r = armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, ventas: [venta()] });
    expect(hoja(r, 'Líneas de venta')[1]).toEqual(['A-000123', 'tv', 'Televisor', 2, 62.75, 'Tienda', 'TV-1, TV-2']);
    expect(hoja(r, 'Pagos').slice(1)).toEqual([['A-000123', 'Efectivo', 'BOB', 120, 4.5, ''], ['A-000123', 'QR', 'BOB', 0, '', 'REF-9']]);
  });

  it('Anulaciones, Movimientos, Créditos (con deudor) y Cobros', () => {
    const r = armarRespaldoPos({
      comercial: comercial(LA_PAZ), ventas: [venta()], turnos: [],
      anulaciones: [{ ventaId: 'v1', turnoId: 't1', turnoIdReembolso: 't2', moneda: 'BOB', motivo: 'Error', motivoAprobador: 'Ok', solicitadoPor: 'u1', aprobadoPor: 'u2', creadoEnMs: MS, creditoCancelado: 500, reembolsos: [{ medio: 'efectivo', monto: 3_000 }, { medio: 'qr', monto: 1_000 }] }],
      movimientos: [{ tipo: 'egreso', moneda: 'BOB', monto: 2_500, motivo: 'Taxi', turnoId: 't1', registradoPor: 'u1', creadoEnMs: MS, comprobante: 'F-1' }],
      creditos: [{ ventaId: 'v1', deudor: 'Ana Pérez', moneda: 'BOB', monto: 5_000, cobrado: 2_000, saldo: 3_000, estado: 'pendiente', aprobadoPor: 'u2', cajeroUid: 'uid-caj', turnoId: 't1', creadoEnMs: MS }],
      cobros: [{ ventaId: 'v1', turnoId: 't1', moneda: 'BOB', medio: 'transferencia', monto: 2_000, referencia: 'T-1', registradoPor: 'u1', creadoEnMs: MS }],
    });
    expect(hoja(r, 'Anulaciones')[1]).toEqual(['2026-11-09 23:30', 'A-000123', 'v1', 'BOB', 'Error', 'Ok', 'u1', 'u2', 't1', 't1', 't2', 't2', 30, 10, 0, 5, 40]);
    expect(hoja(r, 'Movimientos de caja')[1]).toEqual(['2026-11-09 23:30', 't1', 't1', 'Egreso', 'BOB', 25, 'Taxi', 'F-1', 'u1', 'Sin tipo', '', 'Vigente', '', '', '']);
    expect(hoja(r, 'Créditos')[1]).toEqual(['2026-11-09 23:30', 'A-000123', 'v1', 'Ana Pérez', 'BOB', 50, 20, 30, 'Pendiente', 'u2', 'uid-caj', 't1', 't1']);
    expect(hoja(r, 'Cobros de crédito')[1]).toEqual(['2026-11-09 23:30', 'A-000123', 'v1', 't1', 't1', 'Transferencia', 'BOB', 20, 'T-1', 'u1']);
  });

  it('Movimientos: tipo, banco, estado y la anulación de un depósito con su contramovimiento', () => {
    const base = { moneda: 'BOB', turnoId: 't1', registradoPor: 'u1', creadoEnMs: MS };
    const r = armarRespaldoPos({
      comercial: comercial(LA_PAZ), ...vacio,
      movimientos: [
        { ...base, tipo: 'egreso', monto: 3_000, motivo: 'Depósito', comprobante: 'B-1', categoriaId: 'deposito-banco', categoriaNombre: 'Depósito en banco', banco: 'Banco Unión', anulacion: { requestId: 'r', por: 'u2', rol: 'adm', motivo: 'Error de monto', enMs: MS, efectoCaja: 'contramovimiento', contramovimientoId: 'c1' } },
        { ...base, tipo: 'ingreso', monto: 3_000, motivo: 'Error de monto', categoriaId: 'anulacion-deposito', categoriaNombre: 'Anulación de depósito', anulaA: 'd1', registradoPor: 'u2' },
        { ...base, tipo: 'egreso', monto: 500, motivo: 'Taxi', categoriaId: 'otro-egreso', categoriaNombre: 'Otro egreso' },
      ],
    });
    const f = hoja(r, 'Movimientos de caja');
    expect(f[0]!.slice(9)).toEqual(['Tipo de movimiento', 'Banco', 'Estado', 'Anulado por (usuario)', 'Motivo de la anulación', 'Anula a (movimiento)']);
    expect(f[1]!.slice(9)).toEqual(['Depósito en banco', 'Banco Unión', 'Anulado', 'u2', 'Error de monto', '']);
    expect(f[2]!.slice(9)).toEqual(['Anulación de depósito', '', 'Vigente', '', '', 'd1']);
    expect(f[3]!.slice(9)).toEqual(['Otro egreso', '', 'Vigente', '', '', '']);
  });

  it('Turnos: una fila por moneda con apertura, totales, contado, esperado y diferencia', () => {
    const turno = {
      turnoId: 't1', abiertoEnMs: MS, cerradoEnMs: MS + 3_600_000, cajaId: 'caja-1', cajeroUid: 'uid-caj', estado: 'cerrado_forzado', cerradoPor: 'uid-adm', motivoCierre: 'Olvidó cerrar',
      apertura: { BOB: 10_000, USD: 5_000 },
      totales: { BOB: { efectivo: 30_000, qr: 1_000, transferencia: 2_000, credito: 500, ingresos: 100, egresos: 200 }, USD: { efectivo: 0, qr: 0, transferencia: 0, credito: 0, ingresos: 0, egresos: 0 } },
      contado: { BOB: 39_000, USD: 5_000 }, esperado: { BOB: 40_000, USD: 5_000 }, diferencia: { BOB: -1_000, USD: 0 },
    };
    const f = hoja(armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, turnos: [turno] }), 'Turnos');
    expect(f).toHaveLength(3);
    expect(f[1]).toEqual(['2026-11-09 23:30', '2026-11-10 00:30', 't1', 'caja-1', 'uid-caj', 'Cerrado por la administración', 'BOB', 100, 300, 10, 20, 5, 1, 2, 390, 400, -10, 'uid-adm', 'Olvidó cerrar']);
    expect(f[2]![6]).toBe('USD');
  });

  it('no modifica nada y no falla ante documentos incompletos', () => {
    const r = armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, ventas: [{ ventaId: 'x' }], turnos: [{ turnoId: 't' }], creditos: [{}] });
    expect(hoja(r, 'Ventas')[1]).toHaveLength(16);
    expect(hoja(r, 'Turnos')).toHaveLength(1);
  });

  it('una celda «=HYPERLINK(…)» llega tal cual a la hoja (el escritor del .xlsx la neutraliza, una sola vez; ver acciones-faltantes) y la regla del CSV es la misma', () => {
    const peligro = '=HYPERLINK("http://malo","clic")';
    const r = armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, ventas: [venta({ cliente: { nombre: peligro } })] });
    const celda = hoja(r, 'Ventas')[1]![13] as string;
    expect(celda).toBe(peligro);
    expect(celdaCsv(celda).startsWith(`"'=`)).toBe(true);
  });

  it('recortado: un documento de más en una colección, o demasiadas filas de líneas', () => {
    const muchas = Array.from({ length: MAX_DOCS_RESPALDO + 1 }, (_, i) => venta({ ventaId: `v${String(i)}`, receiptNo: i + 1 }));
    const r = armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, ventas: muchas });
    expect(r.recortado).toBe(true);
    expect(hoja(r, 'Ventas')).toHaveLength(MAX_DOCS_RESPALDO + 1);
    // Justo en el tope no se recorta.
    expect(armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, ventas: muchas.slice(0, MAX_DOCS_RESPALDO) }).recortado).toBe(false);
    const gruesa = venta({ lineas: Array.from({ length: 100 }, () => ({ productoId: 'p', nombre: 'P', cantidad: 1, precioUnitario: 100, almacenId: 'tienda', series: [] })) });
    const g = armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, ventas: Array.from({ length: 250 }, () => gruesa) });
    expect(g.recortado).toBe(true);
    expect(hoja(g, 'Líneas de venta')).toHaveLength(MAX_FILAS_DERIVADAS_RESPALDO + 1);
  });

  it('recortado también por cobros, turnos y por los pagos derivados; los pagos dejan de acumularse en el tope', () => {
    const cobros = Array.from({ length: MAX_DOCS_RESPALDO + 1 }, (_, i) => ({ ventaId: `v${String(i)}`, turnoId: 't1', medio: 'efectivo', moneda: 'BOB', monto: 100, creadoEnMs: MS }));
    const rc = armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, cobros });
    expect(rc.recortado).toBe(true);
    expect(hoja(rc, 'Cobros de crédito')).toHaveLength(MAX_DOCS_RESPALDO + 1);
    const turnos = Array.from({ length: MAX_DOCS_RESPALDO + 1 }, (_, i) => ({ turnoId: `t${String(i)}`, abiertoEnMs: MS, apertura: { BOB: 100 } }));
    expect(armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, turnos }).recortado).toBe(true);
    const muchosPagos = venta({ pagos: Array.from({ length: 100 }, () => ({ medio: 'efectivo', moneda: 'BOB', monto: 100 })), lineas: [] });
    const rp = armarRespaldoPos({ comercial: comercial(LA_PAZ), ...vacio, ventas: Array.from({ length: 250 }, () => muchosPagos) });
    expect(rp.recortado).toBe(true);
    expect(hoja(rp, 'Pagos')).toHaveLength(MAX_FILAS_DERIVADAS_RESPALDO + 1);
    expect(hoja(rp, 'Líneas de venta')).toHaveLength(1);
  });

  it('no muta la entrada (congelada) y trae el id del turno y de la venta aunque estén fuera del archivo', () => {
    const congelar = <T,>(x: T): T => { Object.freeze(x); if (typeof x === 'object' && x !== null) Object.values(x).forEach(congelar); return x; };
    const entrada = congelar({ comercial: comercial(LA_PAZ), ...vacio, ventas: [venta()], cobros: [{ ventaId: 'fuera', turnoId: 'tx', medio: 'qr', moneda: 'BOB', monto: 100, creadoEnMs: MS }] });
    const r = armarRespaldoPos(entrada);
    expect(hoja(r, 'Cobros de crédito')[1]).toEqual(['2026-11-09 23:30', '', 'fuera', 'tx', 'tx', 'QR', 'BOB', 1, '', '']);
  });

  it('el manifiesto declara exportarRespaldo solo para el administrador', () => {
    expect(manifiestoPos.acciones?.find((a) => a.nombre === 'exportarRespaldo')?.roles).toEqual(['adm']);
  });
});
