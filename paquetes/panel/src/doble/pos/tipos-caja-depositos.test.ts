import { describe, expect, it } from 'vitest';
import { crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import { ErrorApi } from '../../api/errores.js';
import type { TipoCajaEntrada } from '../../api/tipos.js';
import { validarLista } from './tipos-caja.js';

// El doble de tipos de caja y depósitos repite las reglas del módulo (`tipos-caja.ts`, `depositos.ts`): el panel no importa el módulo.
const OTRO_E: TipoCajaEntrada = { id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false };
const OTRO_I: TipoCajaEntrada = { id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false };

async function codigo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (x) {
    return x instanceof ErrorApi ? (x.detalle.codigo ?? 'sin-codigo') : `otro:${String(x)}`;
  }
  return 'sin-error';
}

async function conTurno(rol: 'caj' | 'sup' | 'adm' = 'sup'): Promise<{ e: Entorno; turnoId: string }> {
  const e = crearEntorno(rol);
  const turnoId = uuid();
  await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 10_000 } });
  return { e, turnoId };
}
const deposito = { moneda: 'BOB', monto: 3000, banco: 'Banco Unión', comprobante: 'B-1' };

describe('doble: leerTiposCaja y guardarTiposCaja', () => {
  it('sin guardar: los valores iniciales y los tipos del sistema marcados', async () => {
    const e = crearEntorno('caj');
    const r = await e.api.llamar('leerTiposCaja', {});
    expect(r.egreso.map((t) => t.id)).toEqual(['otro-egreso', 'deposito-banco']);
    expect(r.ingreso.map((t) => t.id)).toEqual(['otro-ingreso', 'anulacion-deposito', 'pago-multa']);
    expect(r.egreso.filter((t) => t.sistema === true).map((t) => t.nombre)).toEqual(['Depósito en banco']);
  });

  it('solo el administrador guarda; el id lo genera el doble, con sufijo si choca, y queda auditado', async () => {
    const e = crearEntorno('sup');
    expect(await codigo(e.api.llamar('guardarTiposCaja', { egreso: [OTRO_E], ingreso: [OTRO_I] }))).toBe('no-autorizado');
    e.como('adm');
    const r = await e.api.llamar('guardarTiposCaja', {
      egreso: [OTRO_E, { nombre: 'Compra de insumos', activo: true, exigeComprobante: true }, { nombre: 'Pago multa', activo: true, exigeComprobante: false }],
      ingreso: [OTRO_I, { nombre: 'Sobrante de caja', activo: true, exigeComprobante: false }],
    });
    expect(r.egreso.map((t) => t.id)).toEqual(['otro-egreso', 'compra-de-insumos', 'pago-multa-2', 'deposito-banco']);
    expect(r.ingreso.map((t) => t.id)).toEqual(['otro-ingreso', 'sobrante-de-caja', 'anulacion-deposito', 'pago-multa']);
    expect((await e.api.llamar('leerTiposCaja', {})).egreso.find((t) => t.id === 'compra-de-insumos')?.exigeComprobante).toBe(true);
    expect((await e.api.llamar('listarAuditoria', {})).some((a) => a.accion === 'pos.tipos_caja.guardar')).toBe(true);
  });

  it('rechaza quitar un tipo, ids inventados o reservados, nombres repetidos o reservados y claves de más', async () => {
    const e = crearEntorno('adm');
    const g = (egreso: readonly object[]): Promise<string> => codigo(e.api.llamar('guardarTiposCaja', { egreso: egreso as never, ingreso: [OTRO_I] }));
    expect(await g([])).toBe('entrada-invalida');
    expect(await g([OTRO_E, { id: 'inventado', nombre: 'X1', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([OTRO_E, { id: 'pago-multa', nombre: 'X1', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([OTRO_E, { nombre: 'OTRO EGRESO', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    for (const n of ['Depósito en banco', 'deposito EN banco', 'Anulación de depósito', 'Pago de multa', 'PAGO DE MÚLTA'.replace('Ú', 'U'), 'Sin tipo', 'sin  TIPO']) {
      expect(await g([OTRO_E, { nombre: n, activo: true, exigeComprobante: false }]), n).toBe('entrada-invalida');
    }
    expect(await g([OTRO_E, { nombre: 'Bueno', activo: true, exigeComprobante: false, otro: 1 }])).toBe('entrada-invalida');
    expect(await g([OTRO_E, { nombre: 'Bueno', activo: 'si', exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([OTRO_E, { nombre: 'Bueno', activo: true, exigeComprobante: false }])).toBe('sin-error');
  });
});

describe('doble: validarLista', () => {
  const previa = [{ id: 'taxi', nombre: 'Taxi', activo: true, exigeComprobante: false }];
  const t = (extra: Record<string, unknown>): TipoCajaEntrada => ({ nombre: 'Nuevo', activo: true, exigeComprobante: false, ...extra }) as TipoCajaEntrada;

  it('conserva el id de lo que existe, genera el de lo nuevo y renombra sin cambiar el id', () => {
    const r = validarLista([{ id: 'taxi', nombre: ' Transporte  urbano ', activo: false, exigeComprobante: true }, t({ nombre: 'Café' })], 'egreso', previa);
    expect(r).toEqual([
      { id: 'taxi', nombre: 'Transporte urbano', activo: false, exigeComprobante: true },
      { id: 'cafe', nombre: 'Café', activo: true, exigeComprobante: false },
    ]);
  });

  it('el sufijo de un id repetido cabe en 40 caracteres, también con dos o tres cifras', () => {
    const largo = 'a'.repeat(50);
    const ocupados = [{ id: 'a'.repeat(40), nombre: 'Aaa previo', activo: true, exigeComprobante: false }];
    const base = [...ocupados, ...Array.from({ length: 8 }, (_, i) => ({ id: `${'a'.repeat(38)}-${i + 2}`.slice(0, 40), nombre: `Previo ${i}`, activo: true, exigeComprobante: false }))];
    const r = validarLista([...base, t({ nombre: largo })], 'egreso', base);
    const nuevo = r[r.length - 1]!;
    expect(nuevo.id.length).toBeLessThanOrEqual(40);
    expect(nuevo.id).toMatch(/^a+-\d+$/);
    expect(new Set(r.map((x) => x.id)).size).toBe(r.length);
    // Con diez repeticiones el sufijo ya tiene dos cifras y el id sigue en 40 como máximo.
    const muchos = Array.from({ length: 12 }, (_, i) => t({ nombre: `${'b'.repeat(45)}${i === 0 ? '' : ` ${i}`}` }));
    const ids = validarLista(muchos, 'egreso', []).map((x) => x.id);
    expect(ids.every((id) => id.length <= 40)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('rechaza claves desconocidas, no objetos, banderas que no son sí/no y más de 30', () => {
    expect(() => validarLista([t({ extra: 1 })], 'egreso', previa.slice(0, 0))).toThrow();
    expect(() => validarLista([null as never], 'egreso', [])).toThrow();
    expect(() => validarLista([t({ activo: 'si' })], 'egreso', [])).toThrow();
    expect(() => validarLista([t({ exigeComprobante: 1 })], 'egreso', [])).toThrow();
    expect(() => validarLista(Array.from({ length: 31 }, (_, i) => t({ nombre: `Tipo ${i}` })), 'egreso', [])).toThrow();
    expect(() => validarLista([], 'egreso', previa)).toThrow(/no se puede quitar/);
  });
});

describe('doble: registrarMovimientoCaja exige el tipo como el borde real', () => {
  it('sin categoriaId o con uno reservado o inexistente: entrada-invalida; con tipo, guarda su nombre', async () => {
    const { e } = await conTurno('caj');
    const base = { tipo: 'egreso', moneda: 'BOB', monto: 100, motivo: 'Taxi' } as const;
    expect(await codigo(e.api.llamar('registrarMovimientoCaja', { requestId: uuid(), movimiento: base }))).toBe('entrada-invalida');
    expect(await codigo(e.api.llamar('registrarMovimientoCaja', { requestId: uuid(), movimiento: { ...base, categoriaId: 'deposito-banco' } }))).toBe('entrada-invalida');
    expect(await codigo(e.api.llamar('registrarMovimientoCaja', { requestId: uuid(), movimiento: { ...base, categoriaId: 'no-existe' } }))).toBe('entrada-invalida');
    const r = await e.api.llamar('registrarMovimientoCaja', { requestId: uuid(), movimiento: { ...base, categoriaId: 'otro-egreso' } });
    expect(r.movimiento).toMatchObject({ categoriaId: 'otro-egreso', categoriaNombre: 'Otro egreso' });
  });
});

describe('doble: registrarDeposito', () => {
  it('registra un egreso del tipo del sistema con banco y comprobante, y baja el efectivo; es idempotente', async () => {
    const { e, turnoId } = await conTurno('sup');
    const requestId = uuid();
    const r = await e.api.llamar('registrarDeposito', { requestId, deposito: { ...deposito, nota: 'Cierre parcial' } });
    expect(r.repetido).toBe(false);
    expect(r.movimiento).toMatchObject({ tipo: 'egreso', monto: 3000, categoriaId: 'deposito-banco', categoriaNombre: 'Depósito en banco', banco: 'Banco Unión', comprobante: 'B-1', motivo: 'Cierre parcial', turnoId });
    expect((await e.api.llamar('turnoActual', {}))?.totales.BOB?.egresos).toBe(3000);
    const otra = await e.api.llamar('registrarDeposito', { requestId, deposito });
    expect(otra.repetido).toBe(true);
    expect((await e.api.llamar('turnoActual', {}))?.totales.BOB?.egresos).toBe(3000);
    expect(await e.api.llamar('listarMovimientosCaja', { turnoId })).toHaveLength(1);
  });

  it('sin nota el motivo es el nombre del tipo; pide banco, comprobante y un monto que alcance', async () => {
    const { e } = await conTurno('sup');
    const r = await e.api.llamar('registrarDeposito', { requestId: uuid(), deposito });
    expect(r.movimiento.motivo).toBe('Depósito en banco');
    for (const mal of [{ ...deposito, banco: '  ' }, { ...deposito, comprobante: '' }, { ...deposito, monto: 0 }, { ...deposito, moneda: 'EUR' }]) {
      expect(await codigo(e.api.llamar('registrarDeposito', { requestId: uuid(), deposito: mal }))).toBe('entrada-invalida');
    }
    expect(await codigo(e.api.llamar('registrarDeposito', { requestId: uuid(), deposito: { ...deposito, monto: 999_999 } }))).toBe('egreso-excede-efectivo');
  });

  it('sin turno abierto no se registra; un requestId de otra persona no se reutiliza', async () => {
    const e = crearEntorno('sup');
    expect(await codigo(e.api.llamar('registrarDeposito', { requestId: uuid(), deposito }))).toBe('sin-turno');
    const turnoId = uuid();
    await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 10_000 } });
    const requestId = uuid();
    await e.api.llamar('registrarDeposito', { requestId, deposito });
    e.como('adm');
    expect(await codigo(e.api.llamar('registrarDeposito', { requestId, deposito }))).toBe('request-en-uso');
  });
});

describe('doble: anularDeposito', () => {
  async function conDeposito(): Promise<{ e: Entorno; turnoId: string; depositoId: string }> {
    const { e, turnoId } = await conTurno('sup');
    const depositoId = uuid();
    await e.api.llamar('registrarDeposito', { requestId: depositoId, deposito });
    return { e, turnoId, depositoId };
  }

  it('quien lo registró no lo anula; otra persona sí, y el dinero vuelve a la caja con un contramovimiento', async () => {
    const { e, turnoId, depositoId } = await conDeposito();
    expect(await codigo(e.api.llamar('anularDeposito', { requestId: uuid(), depositoId, motivo: 'error' }))).toBe('autoaprobacion');
    e.como('adm');
    const requestId = uuid();
    const r = await e.api.llamar('anularDeposito', { requestId, depositoId, motivo: 'Boleta mal' });
    expect(r.repetido).toBe(false);
    expect(r.contramovimiento).toMatchObject({ tipo: 'ingreso', monto: 3000, categoriaId: 'anulacion-deposito', anulaA: depositoId, requestId, turnoId });
    expect(r.deposito.anulacion).toMatchObject({ por: 'u-adm', motivo: 'Boleta mal', efectoCaja: 'contramovimiento', contramovimientoId: requestId });
    const t = (await e.api.llamar('turnoActual', {}))?.totales.BOB;
    expect(t?.egresos).toBe(3000);
    expect(t?.ingresos).toBe(3000);
    // Repetir con el mismo requestId y la misma persona devuelve lo mismo; otro requestId, ya anulado.
    expect((await e.api.llamar('anularDeposito', { requestId, depositoId, motivo: 'Boleta mal' })).repetido).toBe(true);
    expect(await codigo(e.api.llamar('anularDeposito', { requestId: uuid(), depositoId, motivo: 'otra vez' }))).toBe('movimiento-ya-anulado');
    expect((await e.api.llamar('turnoActual', {}))?.totales.BOB?.ingresos).toBe(3000);
  });

  it('con el turno ya cerrado solo se marca el depósito: ninguna caja cambia', async () => {
    const { e, turnoId, depositoId } = await conDeposito();
    await e.api.llamar('cerrarTurno', { turnoId, contado: { BOB: 7000 } });
    e.como('adm');
    const r = await e.api.llamar('anularDeposito', { requestId: uuid(), depositoId, motivo: 'Boleta mal' });
    expect(r.contramovimiento).toBeUndefined();
    expect(r.deposito.anulacion?.efectoCaja).toBe('ninguno');
    expect(await e.api.llamar('listarMovimientosCaja', { turnoId })).toHaveLength(1);
  });

  it('pide motivo, rechaza ids iguales, un movimiento que no es depósito y el rol vendedor', async () => {
    const { e, turnoId, depositoId } = await conDeposito();
    const otro = uuid();
    await e.api.llamar('registrarMovimientoCaja', { requestId: otro, movimiento: { tipo: 'egreso', moneda: 'BOB', monto: 10, motivo: 'Taxi', categoriaId: 'otro-egreso' } });
    e.como('adm');
    expect(await codigo(e.api.llamar('anularDeposito', { requestId: uuid(), depositoId, motivo: ' ' }))).toBe('entrada-invalida');
    expect(await codigo(e.api.llamar('anularDeposito', { requestId: depositoId, depositoId, motivo: 'x' }))).toBe('entrada-invalida');
    expect(await codigo(e.api.llamar('anularDeposito', { requestId: uuid(), depositoId: otro, motivo: 'x' }))).toBe('movimiento-inexistente');
    expect(await codigo(e.api.llamar('anularDeposito', { requestId: uuid(), depositoId: uuid(), motivo: 'x' }))).toBe('movimiento-inexistente');
    e.como('caj');
    expect(await codigo(e.api.llamar('anularDeposito', { requestId: uuid(), depositoId, motivo: 'x' }))).toBe('no-autorizado');
    expect(await e.api.llamar('listarMovimientosCaja', { turnoId })).toHaveLength(2);
  });

  it('dos anulaciones simultáneas: una resulta y la otra es movimiento-ya-anulado; un solo contramovimiento', async () => {
    const { e, turnoId, depositoId } = await conDeposito();
    e.como('adm');
    const r1 = uuid();
    const r2 = uuid();
    const res = await Promise.allSettled([
      e.api.llamar('anularDeposito', { requestId: r1, depositoId, motivo: 'primera' }),
      e.api.llamar('anularDeposito', { requestId: r2, depositoId, motivo: 'segunda' }),
    ]);
    expect(res.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const rechazo = res.find((x): x is PromiseRejectedResult => x.status === 'rejected');
    expect((rechazo?.reason as ErrorApi).detalle.codigo).toBe('movimiento-ya-anulado');
    const movs = await e.api.llamar('listarMovimientosCaja', { turnoId });
    expect(movs.filter((m) => m.anulaA === depositoId)).toHaveLength(1);
    expect((await e.api.llamar('turnoActual', {}))?.totales.BOB?.ingresos).toBe(3000);
  });
});
