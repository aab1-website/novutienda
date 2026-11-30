import {
  anularDeposito, calcularArqueo, cerrarTurno, csvReporteCaja, efectivoEsperado, ErrorPos, leerMovimientoCaja, leerTurno, reconstruirTotales, registrarDeposito, registrarMovimientoCaja,
  reporteCaja, resumirPeriodo, type DepositoEntrada, type MovimientoCaja,
} from '@novutienda/pos';
import { describe, expect, it } from 'vitest';
import { T, TURNO, UUID, abrir, adm, auditoria, caj, caj2, crearEntorno, sup, sup2, type Entorno } from './ayudas.js';

const codigo = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return e instanceof ErrorPos ? e.codigo : `otro:${String(e)}`;
  }
  return 'sin-error';
};

const dep = (extra: Partial<DepositoEntrada> = {}): DepositoEntrada => ({ moneda: 'BOB', monto: 3000, banco: 'Banco Unión', comprobante: 'B-123', ...extra });
const rutaMov = (id: string): string => `tenants/${T}/movimientos_caja/${id}`;
const turnoDe = (e: Entorno, id = TURNO): { totales: Record<string, unknown>; apertura: Record<string, number>; estado: string } => e.db.dato(`tenants/${T}/turnos/${id}`) as never;
const reconstruido = (e: Entorno, id = TURNO): unknown =>
  reconstruirTotales(id, { ventas: e.db.coleccion(`tenants/${T}/ventas`) as never, cobrosCredito: [], movimientos: e.db.coleccion(`tenants/${T}/movimientos_caja`) as never, anulaciones: [] });
const movimientos = (e: Entorno): MovimientoCaja[] => e.db.coleccion(`tenants/${T}/movimientos_caja`).map((d) => leerMovimientoCaja(d as never));
const esperado = (e: Entorno): number => {
  const t = turnoDe(e);
  return efectivoEsperado(t.apertura['BOB'] ?? 0, (t.totales['BOB'] ?? { efectivo: 0, qr: 0, transferencia: 0, credito: 0, ingresos: 0, egresos: 0 }) as never);
};

describe('registrarDeposito', () => {
  it('egreso del turno con tipo del sistema, banco y comprobante; la nota va al motivo; I1', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    const { movimiento, repetido } = await registrarDeposito(e.deps, T, caj, UUID(70), dep({ nota: 'cierre del día' }));
    expect(repetido).toBe(false);
    expect(movimiento).toMatchObject({ tipo: 'egreso', categoriaId: 'deposito-banco', categoriaNombre: 'Depósito en banco', banco: 'Banco Unión', comprobante: 'B-123', motivo: 'cierre del día', turnoId: TURNO, monto: 3000 });
    const sinNota = await registrarDeposito(e.deps, T, caj, UUID(71), dep());
    expect(sinNota.movimiento.motivo).toBe('Depósito en banco');
    expect(esperado(e)).toBe(10000 - 6000);
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
    expect(auditoria(e).filter((x) => x['accion'] === 'pos.caja.deposito')).toHaveLength(2);
  });

  it('es idempotente por requestId y no admite el id de otro usuario', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    const a = await registrarDeposito(e.deps, T, caj, UUID(70), dep());
    const b = await registrarDeposito(e.deps, T, caj, UUID(70), dep());
    expect([a.repetido, b.repetido]).toEqual([false, true]);
    expect(esperado(e)).toBe(7000);
    expect(await codigo(registrarDeposito(e.deps, T, sup, UUID(70), dep()))).toBe('request-en-uso');
    // Un movimiento común con ese id tampoco se toma por depósito.
    await registrarMovimientoCaja(e.deps, T, caj, UUID(72), { tipo: 'egreso', moneda: 'BOB', monto: 1, motivo: 'm' });
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(72), dep()))).toBe('request-en-uso');
  });

  it('negativas: sin turno, turno ajeno, mayor al efectivo, banco o comprobante faltantes, moneda y monto', async () => {
    const e = crearEntorno();
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(70), dep()))).toBe('sin-turno');
    await abrir(e, caj, { BOB: 10000 });
    expect(await codigo(registrarDeposito(e.deps, T, caj2, UUID(71), dep()))).toBe('turno-ajeno');
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(72), dep({ monto: 10001 })))).toBe('egreso-excede-efectivo');
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(73), dep({ banco: ' ' })))).toBe('entrada-invalida');
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(74), dep({ comprobante: '' })))).toBe('entrada-invalida');
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(75), { moneda: 'BOB', monto: 1, banco: 'B' } as never))).toBe('entrada-invalida');
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(76), dep({ banco: 'x'.repeat(61) })))).toBe('entrada-invalida');
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(77), dep({ moneda: 'EUR' })))).toBe('entrada-invalida');
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(78), dep({ monto: 0 })))).toBe('entrada-invalida');
    expect(await codigo(registrarDeposito(e.deps, T, caj, UUID(79), dep({ nota: ' ' })))).toBe('entrada-invalida');
    await registrarDeposito(e.deps, T, sup, UUID(80), dep({ monto: 10000 })).catch(() => undefined);
    expect(e.db.coleccion(`tenants/${T}/movimientos_caja`).length).toBeLessThanOrEqual(1);
  });

  it('el supervisor puede depositar sobre el turno de un cajero (opera el turno)', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    await registrarDeposito(e.deps, T, sup, UUID(70), dep());
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
  });
});

describe('anularDeposito', () => {
  it('turno abierto: contramovimiento en ese turno; I2: esperado y arqueo iguales a no haber depositado', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    const antes = esperado(e);
    await registrarDeposito(e.deps, T, caj, UUID(70), dep());
    expect(esperado(e)).toBe(antes - 3000);
    const r = await anularDeposito(e.deps, T, sup, UUID(71), UUID(70), 'boleta rechazada');
    expect(r.repetido).toBe(false);
    expect(r.contramovimiento).toMatchObject({ tipo: 'ingreso', categoriaId: 'anulacion-deposito', categoriaNombre: 'Anulación de depósito', anulaA: UUID(70), moneda: 'BOB', monto: 3000, turnoId: TURNO, registradoPor: sup.uid, motivo: 'boleta rechazada' });
    expect(r.deposito.anulacion).toMatchObject({ requestId: UUID(71), por: sup.uid, rol: 'sup', motivo: 'boleta rechazada', efectoCaja: 'contramovimiento', contramovimientoId: UUID(71) });
    expect(esperado(e)).toBe(antes);
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
    const { arqueo } = await cerrarTurno(e.deps, T, caj, TURNO, { BOB: antes });
    expect(arqueo.BOB).toMatchObject({ esperado: antes, diferencia: 0 });
    expect(e.db.dato(rutaMov(UUID(70)))?.['anulacion']).toBeDefined();
    expect(auditoria(e).filter((x) => x['accion'] === 'pos.caja.deposito_anular')).toHaveLength(1);
  });

  it('con el mismo cálculo que sin depósito: calcularArqueo del turno es idéntico', async () => {
    const con = crearEntorno();
    const sin = crearEntorno();
    await abrir(con, caj, { BOB: 10000 });
    await abrir(sin, caj, { BOB: 10000 });
    await registrarDeposito(con.deps, T, caj, UUID(70), dep());
    await anularDeposito(con.deps, T, adm, UUID(71), UUID(70), 'error');
    const t = (x: Entorno) => leerTurno(turnoDe(x) as never);
    const a = calcularArqueo(t(con), { BOB: 10000 });
    const b = calcularArqueo(t(sin), { BOB: 10000 });
    expect(a.BOB?.esperado).toBe(b.BOB?.esperado);
    expect(a.BOB?.diferencia).toBe(b.BOB?.diferencia);
  });

  it('idempotencia: mismo actor y requestId repite; otro requestId o actor distinto, ya anulado', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    await registrarDeposito(e.deps, T, caj, UUID(70), dep());
    const a = await anularDeposito(e.deps, T, sup, UUID(71), UUID(70), 'm');
    const b = await anularDeposito(e.deps, T, sup, UUID(71), UUID(70), 'm');
    expect([a.repetido, b.repetido]).toEqual([false, true]);
    expect(b.contramovimiento?.requestId).toBe(UUID(71));
    expect(e.db.coleccion(`tenants/${T}/movimientos_caja`)).toHaveLength(2);
    expect(await codigo(anularDeposito(e.deps, T, sup, UUID(72), UUID(70), 'm'))).toBe('movimiento-ya-anulado');
    expect(await codigo(anularDeposito(e.deps, T, sup2, UUID(71), UUID(70), 'm'))).toBe('movimiento-ya-anulado');
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
  });

  it('turno cerrado: solo marca el depósito y no toca ningún turno (I3); no exige turno abierto', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    await registrarDeposito(e.deps, T, caj, UUID(70), dep());
    await cerrarTurno(e.deps, T, caj, TURNO, { BOB: 7000 });
    const turnoAntes = structuredClone(turnoDe(e));
    const r = await anularDeposito(e.deps, T, adm, UUID(71), UUID(70), 'devuelto por el banco');
    expect(r.contramovimiento).toBeUndefined();
    expect(r.deposito.anulacion).toMatchObject({ efectoCaja: 'ninguno', por: adm.uid, rol: 'adm' });
    expect(r.deposito.anulacion?.contramovimientoId).toBeUndefined();
    expect(turnoDe(e)).toEqual(turnoAntes);
    expect(e.db.coleccion(`tenants/${T}/movimientos_caja`)).toHaveLength(1);
    expect((await anularDeposito(e.deps, T, adm, UUID(71), UUID(70), 'devuelto por el banco')).repetido).toBe(true);
    expect(await codigo(anularDeposito(e.deps, T, sup, UUID(72), UUID(70), 'm'))).toBe('movimiento-ya-anulado');
  });

  it('turno cerrado con otro turno abierto: el abierto tampoco se toca', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    await registrarDeposito(e.deps, T, caj, UUID(70), dep());
    await cerrarTurno(e.deps, T, caj, TURNO, { BOB: 7000 });
    await abrir(e, caj, { BOB: 500 }, UUID(901));
    const otro = structuredClone(turnoDe(e, UUID(901)));
    await anularDeposito(e.deps, T, sup, UUID(71), UUID(70), 'm');
    expect(turnoDe(e, UUID(901))).toEqual(otro);
  });

  it('negativas: caj, quien registró (también adm), no es depósito, inexistente, requestId igual', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    await registrarDeposito(e.deps, T, sup, UUID(70), dep());
    await registrarMovimientoCaja(e.deps, T, caj, UUID(72), { tipo: 'egreso', moneda: 'BOB', monto: 1, motivo: 'm' });
    expect(await codigo(anularDeposito(e.deps, T, caj, UUID(71), UUID(70), 'm'))).toBe('no-autorizado');
    expect(await codigo(anularDeposito(e.deps, T, sup, UUID(71), UUID(70), 'm'))).toBe('autoaprobacion');
    expect(await codigo(anularDeposito(e.deps, T, sup2, UUID(71), UUID(72), 'm'))).toBe('movimiento-inexistente');
    expect(await codigo(anularDeposito(e.deps, T, sup2, UUID(71), UUID(99), 'm'))).toBe('movimiento-inexistente');
    expect(await codigo(anularDeposito(e.deps, T, sup2, UUID(70), UUID(70), 'm'))).toBe('entrada-invalida');
    expect(await codigo(anularDeposito(e.deps, T, sup2, UUID(72), UUID(70), 'm'))).toBe('request-en-uso');
    expect(await codigo(anularDeposito(e.deps, T, sup2, UUID(71), UUID(70), ' '))).toBe('entrada-invalida');
    expect(e.db.dato(rutaMov(UUID(70)))?.['anulacion']).toBeUndefined();
    // El contramovimiento (un ingreso del sistema) no es un depósito.
    await anularDeposito(e.deps, T, adm, UUID(73), UUID(70), 'm');
    expect(await codigo(anularDeposito(e.deps, T, sup2, UUID(74), UUID(73), 'm'))).toBe('movimiento-inexistente');
  });
});

describe('reportes con depósitos', () => {
  const armar = async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 20000 });
    await registrarMovimientoCaja(e.deps, T, caj, UUID(60), { tipo: 'egreso', moneda: 'BOB', monto: 500, motivo: 'luz', categoriaId: undefined } as never);
    await registrarDeposito(e.deps, T, caj, UUID(70), dep({ monto: 3000 }));
    await registrarDeposito(e.deps, T, caj, UUID(71), dep({ monto: 2000, banco: '=cmd|x', comprobante: '@1', nota: '+nota' }));
    await anularDeposito(e.deps, T, sup, UUID(72), UUID(70), '-motivo');
    return e;
  };

  it('I5: porTipo suma a ingresos y egresos y cuadra con reporteCaja y con el CSV; depósitos luego anulados', async () => {
    const e = await armar();
    const movs = movimientos(e);
    const entrada = { ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos: movs, truncado: false, declaradas: ['BOB'] };
    const r = resumirPeriodo(entrada).porMoneda['BOB'];
    if (r === undefined) throw new Error('sin BOB');
    expect(Object.values(r.egresos.porTipo).reduce((s, x) => s + x.monto, 0)).toBe(r.egresos.monto);
    expect(Object.values(r.ingresos.porTipo).reduce((s, x) => s + x.monto, 0)).toBe(r.ingresos.monto);
    expect(r.egresos.porTipo).toMatchObject({ 'sin-tipo': { nombre: 'Sin tipo', cantidad: 1, monto: 500 }, 'deposito-banco': { nombre: 'Depósito en banco', cantidad: 2, monto: 5000 } });
    expect(r.ingresos.porTipo).toEqual({ 'anulacion-deposito': { nombre: 'Anulación de depósito', cantidad: 1, monto: 3000 } });
    expect(r.depositos).toEqual({ cantidad: 2, monto: 5000, luegoAnulados: { cantidad: 1, monto: 3000 }, neto: 2000 });
    const rc = reporteCaja({ movimientos: movs, cobros: [], declaradas: ['BOB'] });
    const t = rc.totales['BOB'];
    expect(t?.egresos).toMatchObject({ cantidad: r.egresos.cantidad, monto: r.egresos.monto, porTipo: r.egresos.porTipo });
    expect(t?.ingresos).toMatchObject({ cantidad: r.ingresos.cantidad, monto: r.ingresos.monto, porTipo: r.ingresos.porTipo });
    expect(t?.depositos).toEqual(r.depositos);
    // Estado y referencia de las filas.
    const fila = (id: string) => rc.filas.find((f) => f.movimientoId === id);
    expect(fila(UUID(70))).toMatchObject({ estado: 'anulado', banco: 'Banco Unión', referencia: UUID(72), categoriaId: 'deposito-banco' });
    expect(fila(UUID(72))).toMatchObject({ estado: 'vigente', referencia: UUID(70), categoriaId: 'anulacion-deposito' });
    expect(fila(UUID(60))).toMatchObject({ categoria: 'Sin tipo', banco: null });
    // CSV: las columnas nuevas y los totales por tipo salen de las mismas filas.
    const lineas = csvReporteCaja(rc).trim().split('\r\n');
    expect(lineas[0]).toBe('Fecha y hora (UTC),Turno,Tipo,Tipo de movimiento,Moneda,Monto,Medio,Banco,Motivo,Comprobante,Estado,Referencia,Registrado por');
    expect(lineas).toHaveLength(1 + rc.filas.length);
    const sumaCsv = lineas.slice(1).filter((l) => l.split(',')[3] === 'Depósito en banco').reduce((s, l) => s + Number(l.split(',')[5]), 0);
    expect(sumaCsv).toBe(50);
    expect(lineas.filter((l) => l.includes(',Anulado,'))).toHaveLength(1);
  });

  it('banco, comprobante y motivo que empiezan con = + - @ se neutralizan en el CSV', async () => {
    const e = await armar();
    const csv = csvReporteCaja(reporteCaja({ movimientos: movimientos(e), cobros: [], declaradas: ['BOB'] }));
    expect(csv).toContain("'=cmd|x");
    expect(csv).toContain("'@1");
    expect(csv).toContain("'+nota");
    expect(csv).toContain("'-motivo");
    for (const l of csv.split('\r\n')) expect(/(^|,)[=@]/.test(l)).toBe(false);
  });

  it('un período sin depósitos trae depositos en cero', () => {
    const r = resumirPeriodo({ ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos: [{ requestId: 'r', tipo: 'egreso', moneda: 'BOB', monto: 5, motivo: 'm', turnoId: 't', registradoPor: 'u', creadoEnMs: 1 }], truncado: false, declaradas: ['BOB'] });
    expect(r.porMoneda['BOB']?.depositos).toEqual({ cantidad: 0, monto: 0, luegoAnulados: { cantidad: 0, monto: 0 }, neto: 0 });
  });
});
