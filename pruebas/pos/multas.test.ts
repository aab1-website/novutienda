import {
  anularMulta, CATALOGO_INICIAL, cerrarTurno, csvReporteMultas, efectivoEsperado, ErrorPos, guardarTiposCaja, imponerMulta, leerTiposCaja, leerMovimientoCaja, leerMulta, pagarMulta, reconstruirTotales, reporteCaja, reporteMultas,
  resumirPeriodo, type EntradaResumenPeriodo, type Multa, type MultaEntrada,
} from '@novutienda/pos';
import { csvReporteMultasDoble, reporteMultasDoble } from '@novutienda/panel/pos';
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

const turnoDe = (e: Entorno, id = TURNO): { totales: Record<string, Record<string, number>>; apertura: Record<string, number> } => e.db.dato(`tenants/${T}/turnos/${id}`) as never;
const reconstruido = (e: Entorno, id = TURNO): unknown =>
  reconstruirTotales(id, { ventas: e.db.coleccion(`tenants/${T}/ventas`) as never, cobrosCredito: [], movimientos: e.db.coleccion(`tenants/${T}/movimientos_caja`) as never, anulaciones: [] });
const movimientos = (e: Entorno) => e.db.coleccion(`tenants/${T}/movimientos_caja`).map((d) => leerMovimientoCaja(d as never));
const multasDe = (e: Entorno): Multa[] => e.db.coleccion(`tenants/${T}/multas`).map((d) => leerMulta(d as never));
const m = (extra: Partial<MultaEntrada> = {}): MultaEntrada => ({ vendedorUid: caj.uid, moneda: 'BOB', monto: 2500, motivo: 'Llegó tarde', ...extra });

/** Entorno con los miembros activos de los actores de prueba. */
function entorno(): Entorno {
  const e = crearEntorno();
  for (const a of [caj, caj2, sup, sup2, adm]) e.db.poner(`tenants/${T}/miembros/${a.uid}`, { rol: a.rol });
  return e;
}

describe('imponerMulta', () => {
  it('queda pendiente, con quien la impuso y su rol; I4: no toca ningún turno', async () => {
    const e = entorno();
    await abrir(e, caj, { BOB: 10000 });
    const turnoAntes = structuredClone(turnoDe(e));
    const r = await imponerMulta(e.deps, T, sup, UUID(1), m());
    expect(r.repetido).toBe(false);
    expect(r.multa).toMatchObject({ multaId: UUID(1), vendedorUid: caj.uid, moneda: 'BOB', monto: 2500, motivo: 'Llegó tarde', impuestaPor: sup.uid, impuestaRol: 'sup', vendedorRol: 'caj', estado: 'pendiente' });
    expect(multasDe(e)).toHaveLength(1);
    expect(turnoDe(e)).toEqual(turnoAntes);
    expect(e.db.coleccion(`tenants/${T}/movimientos_caja`)).toHaveLength(0);
    expect(auditoria(e).filter((x) => x['accion'] === 'pos.multa.imponer')).toHaveLength(1);
  });

  it('funciona sin turno abierto y es idempotente por requestId', async () => {
    const e = entorno();
    const a = await imponerMulta(e.deps, T, adm, UUID(1), m());
    const b = await imponerMulta(e.deps, T, adm, UUID(1), m());
    expect([a.repetido, b.repetido]).toEqual([false, true]);
    expect(multasDe(e)).toHaveLength(1);
    expect(auditoria(e).filter((x) => x['accion'] === 'pos.multa.imponer')).toHaveLength(1);
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m()))).toBe('request-en-uso');
  });

  it('matriz de roles: caj no multa; sup solo a vendedores; adm a vendedores y supervisores, no a administradores', async () => {
    const e = entorno();
    expect(await codigo(imponerMulta(e.deps, T, caj, UUID(1), m({ vendedorUid: caj2.uid })))).toBe('no-autorizado');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(2), m()))).toBe('sin-error');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(3), m({ vendedorUid: sup2.uid })))).toBe('no-autorizado');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(4), m({ vendedorUid: adm.uid })))).toBe('no-autorizado');
    expect(await codigo(imponerMulta(e.deps, T, adm, UUID(5), m()))).toBe('sin-error');
    expect(await codigo(imponerMulta(e.deps, T, adm, UUID(6), m({ vendedorUid: sup.uid })))).toBe('sin-error');
    e.db.poner(`tenants/${T}/miembros/u-adm2`, { rol: 'adm' });
    expect(await codigo(imponerMulta(e.deps, T, adm, UUID(7), m({ vendedorUid: 'u-adm2' })))).toBe('no-autorizado');
    expect(multasDe(e)).toHaveLength(3);
  });

  it('nadie se multa a sí mismo', async () => {
    const e = entorno();
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m({ vendedorUid: sup.uid })))).toBe('automulta');
    expect(await codigo(imponerMulta(e.deps, T, adm, UUID(2), m({ vendedorUid: adm.uid })))).toBe('automulta');
    expect(multasDe(e)).toHaveLength(0);
  });

  it('rechaza al miembro inexistente, con invitación pendiente o dado de baja', async () => {
    const e = entorno();
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m({ vendedorUid: 'nadie' })))).toBe('entrada-invalida');
    e.db.poner(`tenants/${T}/miembros/u-inv`, { rol: 'caj', estado: 'invitado' });
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(2), m({ vendedorUid: 'u-inv' })))).toBe('entrada-invalida');
    e.db.poner(`tenants/${T}/miembros/${caj.uid}`, undefined);
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(3), m()))).toBe('entrada-invalida');
    expect(multasDe(e)).toHaveLength(0);
  });

  it('valida moneda de caja, monto de al menos un centavo y motivo obligatorio', async () => {
    const e = entorno();
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m({ moneda: 'EUR' })))).toBe('entrada-invalida');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(2), m({ monto: 0 })))).toBe('entrada-invalida');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(3), m({ monto: 1.5 })))).toBe('entrada-invalida');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(4), m({ motivo: '  ' })))).toBe('entrada-invalida');
    expect(await codigo(imponerMulta(e.deps, T, sup, 'no-uuid', m()))).toBe('entrada-invalida');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(5), m({ vendedorUid: 'a/b' })))).toBe('entrada-invalida');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(6), m({ monto: 1 })))).toBe('sin-error');
  });
});

describe('imponerMulta: rol vigente, requestId repetido y tope', () => {
  it('guarda el rol vigente de la persona multada (vendedorRol)', async () => {
    const e = entorno();
    await imponerMulta(e.deps, T, adm, UUID(1), m({ vendedorUid: sup.uid }));
    await imponerMulta(e.deps, T, adm, UUID(2), m());
    expect(multasDe(e).map((x) => [x.multaId, x.vendedorRol])).toEqual([[UUID(1), 'sup'], [UUID(2), 'caj']]);
  });

  it('un requestId repetido con otra persona, monto o moneda es request-en-uso; igual es idempotente', async () => {
    const e = entorno();
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m({ vendedorUid: caj2.uid })))).toBe('request-en-uso');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m({ monto: 2600 })))).toBe('request-en-uso');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m({ moneda: 'USD' })))).toBe('request-en-uso');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m({ motivo: 'Otro motivo' })))).toBe('sin-error');
    expect(multasDe(e)).toHaveLength(1);
    expect(multasDe(e)[0]).toMatchObject({ vendedorUid: caj.uid, monto: 2500, moneda: 'BOB', motivo: 'Llegó tarde' });
  });

  it('quien ya no es supervisor ni administrador activo no puede imponer (rol vigente leído en la transacción)', async () => {
    const e = entorno();
    e.db.poner(`tenants/${T}/miembros/${sup.uid}`, { rol: 'caj' });
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m()))).toBe('no-autorizado');
    e.db.poner(`tenants/${T}/miembros/${sup.uid}`, undefined);
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(2), m()))).toBe('no-autorizado');
    e.db.poner(`tenants/${T}/miembros/${sup.uid}`, { rol: 'sup', estado: 'invitado' });
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(3), m()))).toBe('no-autorizado');
    // Un supervisor ascendido a administrador impone como administrador: puede multar a un supervisor.
    e.db.poner(`tenants/${T}/miembros/${sup.uid}`, { rol: 'adm' });
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(4), m({ vendedorUid: sup2.uid })))).toBe('sin-error');
    expect(multasDe(e)).toHaveLength(1);
    expect(multasDe(e)[0]?.impuestaRol).toBe('adm');
  });

  it('tope por moneda: el supervisor no lo supera; el administrador sí; sin tope no hay límite', async () => {
    const e = entorno();
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(1), m({ monto: 9_000_000 })))).toBe('sin-error');
    await guardarTiposCaja(e.deps, T, adm, { ...CATALOGO_INICIAL, topeMulta: { BOB: 5000 } });
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(2), m({ monto: 5001 })))).toBe('multa-supera-tope');
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(3), m({ monto: 5000 })))).toBe('sin-error');
    expect(await codigo(imponerMulta(e.deps, T, adm, UUID(4), m({ monto: 5001 })))).toBe('sin-error');
    expect(await codigo(imponerMulta(e.deps, T, adm, UUID(5), m({ vendedorUid: sup.uid, monto: 9_000_000 })))).toBe('sin-error');
    // Otra moneda sin tope: el supervisor no tiene límite en ella.
    expect(await codigo(imponerMulta(e.deps, T, sup, UUID(6), m({ moneda: 'USD', monto: 9_000_000 })))).toBe('sin-error');
    // Una repetición idempotente de una multa ya impuesta no vuelve a evaluar el tope.
    await guardarTiposCaja(e.deps, T, adm, { ...CATALOGO_INICIAL, topeMulta: { BOB: 100 } });
    expect((await imponerMulta(e.deps, T, sup, UUID(3), m({ monto: 5000 }))).repetido).toBe(true);
    expect(multasDe(e)).toHaveLength(5);
  });
});

describe('pagarMulta', () => {
  it('I4: suma exactamente el monto a ingresos de su moneda, queda pagada y los totales se reconstruyen', async () => {
    const e = entorno();
    await abrir(e, caj, { BOB: 10000 });
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    const antes = structuredClone(turnoDe(e));
    const r = await pagarMulta(e.deps, T, caj, UUID(2), UUID(1));
    expect(r.repetido).toBe(false);
    expect(r.movimiento).toMatchObject({ tipo: 'ingreso', categoriaId: 'pago-multa', categoriaNombre: 'Pago de multa', multaId: UUID(1), motivo: 'Pago de multa', moneda: 'BOB', monto: 2500, turnoId: TURNO, registradoPor: caj.uid });
    expect(r.multa).toMatchObject({ estado: 'pagada', pago: { movimientoId: UUID(2), turnoId: TURNO, registradoPor: caj.uid } });
    const t = turnoDe(e);
    expect(t.totales['BOB']?.['ingresos']).toBe((antes.totales['BOB']?.['ingresos'] ?? 0) + 2500);
    expect(t.totales['BOB']?.['egresos']).toBe(antes.totales['BOB']?.['egresos'] ?? 0);
    expect(t.totales).toEqual(reconstruido(e));
    expect(multasDe(e)[0]?.estado).toBe('pagada');
    expect(efectivoEsperado(10000, t.totales['BOB'] as never)).toBe(12500);
    expect(auditoria(e).filter((x) => x['accion'] === 'pos.multa.pagar')).toHaveLength(1);
    const { arqueo } = await cerrarTurno(e.deps, T, caj, TURNO, { BOB: 12500 });
    expect(arqueo.BOB).toMatchObject({ esperado: 12500, diferencia: 0 });
  });

  it('es idempotente por requestId; otro requestId o actor distinto sobre una multa ya pagada: multa-no-pendiente / request-en-uso', async () => {
    const e = entorno();
    await abrir(e, caj, { BOB: 10000 });
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    const a = await pagarMulta(e.deps, T, caj, UUID(2), UUID(1));
    const b = await pagarMulta(e.deps, T, caj, UUID(2), UUID(1));
    expect([a.repetido, b.repetido]).toEqual([false, true]);
    expect(e.db.coleccion(`tenants/${T}/movimientos_caja`)).toHaveLength(1);
    expect(turnoDe(e).totales['BOB']?.['ingresos']).toBe(2500);
    expect(await codigo(pagarMulta(e.deps, T, caj, UUID(3), UUID(1)))).toBe('multa-no-pendiente');
    expect(await codigo(pagarMulta(e.deps, T, sup, UUID(2), UUID(1)))).toBe('request-en-uso');
  });

  it('dos pagos simultáneos de la misma multa: uno gana, el otro multa-no-pendiente, un solo movimiento', async () => {
    const e = entorno();
    await abrir(e, caj, { BOB: 10000 });
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    const r = await Promise.allSettled([pagarMulta(e.deps, T, caj, UUID(2), UUID(1)), pagarMulta(e.deps, T, caj, UUID(3), UUID(1))]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const rechazo = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect((rechazo.reason as ErrorPos).codigo).toBe('multa-no-pendiente');
    expect(e.db.coleccion(`tenants/${T}/movimientos_caja`)).toHaveLength(1);
    expect(turnoDe(e).totales['BOB']?.['ingresos']).toBe(2500);
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
  });

  it('el vendedor paga solo la suya; sup/adm operan el turno; sin turno, turno ajeno, anulada, inexistente', async () => {
    const e = entorno();
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    await imponerMulta(e.deps, T, sup, UUID(5), m({ vendedorUid: caj2.uid }));
    expect(await codigo(pagarMulta(e.deps, T, caj, UUID(2), UUID(1)))).toBe('sin-turno');
    await abrir(e, caj, { BOB: 10000 });
    expect(await codigo(pagarMulta(e.deps, T, caj, UUID(3), UUID(5)))).toBe('no-autorizado');
    expect(await codigo(pagarMulta(e.deps, T, caj2, UUID(4), UUID(5)))).toBe('turno-ajeno');
    expect(await codigo(pagarMulta(e.deps, T, caj, UUID(6), UUID(99)))).toBe('multa-inexistente');
    expect(await codigo(pagarMulta(e.deps, T, caj, UUID(7), UUID(7)))).toBe('entrada-invalida');
    await anularMulta(e.deps, T, sup, UUID(1), 'error');
    expect(await codigo(pagarMulta(e.deps, T, caj, UUID(8), UUID(1)))).toBe('multa-no-pendiente');
    expect(e.db.coleccion(`tenants/${T}/movimientos_caja`)).toHaveLength(0);
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
    // El supervisor puede cobrar en la caja que opera una multa ajena.
    expect(await codigo(pagarMulta(e.deps, T, sup, UUID(9), UUID(5)))).toBe('sin-error');
  });

  it('una multa en otra moneda entra en los ingresos de esa moneda', async () => {
    const e = entorno();
    await abrir(e, caj, { BOB: 10000, USD: 0 });
    await imponerMulta(e.deps, T, sup, UUID(1), m({ moneda: 'USD', monto: 500 }));
    await pagarMulta(e.deps, T, caj, UUID(2), UUID(1));
    expect(turnoDe(e).totales['USD']?.['ingresos']).toBe(500);
    expect(turnoDe(e).totales['BOB']?.['ingresos'] ?? 0).toBe(0);
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
  });
});

describe('anularMulta', () => {
  it('I4: anula una pendiente sin tocar ningún turno ni caja; idempotente; después no se paga', async () => {
    const e = entorno();
    await abrir(e, caj, { BOB: 10000 });
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    const antes = structuredClone(turnoDe(e));
    const a = await anularMulta(e.deps, T, adm, UUID(1), 'se perdonó');
    const b = await anularMulta(e.deps, T, adm, UUID(1), 'se perdonó');
    expect([a.repetido, b.repetido]).toEqual([false, true]);
    expect(a.multa).toMatchObject({ estado: 'anulada', anulacion: { por: adm.uid, rol: 'adm', motivo: 'se perdonó' } });
    expect(turnoDe(e)).toEqual(antes);
    expect(e.db.coleccion(`tenants/${T}/movimientos_caja`)).toHaveLength(0);
    expect(auditoria(e).filter((x) => x['accion'] === 'pos.multa.anular')).toHaveLength(1);
    expect(await codigo(anularMulta(e.deps, T, sup, UUID(1), 'otra'))).toBe('multa-no-pendiente');
  });

  it('el multado nunca la anula; el vendedor no tiene el permiso; motivo obligatorio; inexistente', async () => {
    const e = entorno();
    await imponerMulta(e.deps, T, adm, UUID(1), m({ vendedorUid: sup.uid }));
    expect(await codigo(anularMulta(e.deps, T, sup, UUID(1), 'm'))).toBe('multa-propia');
    expect(await codigo(anularMulta(e.deps, T, caj, UUID(1), 'm'))).toBe('no-autorizado');
    expect(await codigo(anularMulta(e.deps, T, adm, UUID(1), ' '))).toBe('entrada-invalida');
    expect(await codigo(anularMulta(e.deps, T, adm, UUID(9), 'm'))).toBe('multa-inexistente');
    expect(multasDe(e)[0]?.estado).toBe('pendiente');
  });

  it('solo la anula quien la impuso o un administrador: otro supervisor no, ni uno sobre la del administrador; el administrador anula cualquiera', async () => {
    const e = entorno();
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    await imponerMulta(e.deps, T, adm, UUID(2), m({ vendedorUid: caj2.uid }));
    await imponerMulta(e.deps, T, adm, UUID(3), m({ vendedorUid: sup.uid }));
    e.db.poner(`tenants/${T}/miembros/u-adm2`, { rol: 'adm' });
    expect(await codigo(anularMulta(e.deps, T, sup2, UUID(1), 'm'))).toBe('no-autorizado');
    expect(await codigo(anularMulta(e.deps, T, sup, UUID(2), 'm'))).toBe('no-autorizado');
    expect(multasDe(e).every((x) => x.estado === 'pendiente')).toBe(true);
    expect(await codigo(anularMulta(e.deps, T, sup, UUID(1), 'la impuse yo'))).toBe('sin-error');
    expect(await codigo(anularMulta(e.deps, T, adm, UUID(2), 'la impuse yo'))).toBe('sin-error');
    // El administrador anula también la que impuso otro administrador.
    await imponerMulta(e.deps, T, adm, UUID(4), m());
    expect(await codigo(anularMulta(e.deps, T, { uid: 'u-adm2', rol: 'adm' } as never, UUID(4), 'otro admin'))).toBe('sin-error');
    // Y la que impuso un supervisor; pero no la propia como multado (multa-propia).
    await imponerMulta(e.deps, T, sup, UUID(5), m({ vendedorUid: caj2.uid }));
    expect(await codigo(anularMulta(e.deps, T, adm, UUID(5), 'de un supervisor'))).toBe('sin-error');
    expect(await codigo(anularMulta(e.deps, T, adm, UUID(3), 'm'))).toBe('sin-error');
    e.db.poner(`tenants/${T}/miembros/u-adm2`, { rol: 'adm' });
    await imponerMulta(e.deps, T, adm, UUID(6), m({ vendedorUid: sup.uid }));
    expect(await codigo(anularMulta(e.deps, T, sup, UUID(6), 'm'))).toBe('multa-propia');
  });

  it('quien ya no es supervisor ni administrador activo no anula; un supervisor degradado pierde incluso la que impuso', async () => {
    const e = entorno();
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    e.db.poner(`tenants/${T}/miembros/${sup.uid}`, { rol: 'caj' });
    expect(await codigo(anularMulta(e.deps, T, sup, UUID(1), 'm'))).toBe('no-autorizado');
    e.db.poner(`tenants/${T}/miembros/${sup.uid}`, undefined);
    expect(await codigo(anularMulta(e.deps, T, sup, UUID(1), 'm'))).toBe('no-autorizado');
    e.db.poner(`tenants/${T}/miembros/${adm.uid}`, undefined);
    expect(await codigo(anularMulta(e.deps, T, adm, UUID(1), 'm'))).toBe('no-autorizado');
    expect(multasDe(e)[0]?.estado).toBe('pendiente');
  });

  it('una multa pagada no se anula', async () => {
    const e = entorno();
    await abrir(e, caj, { BOB: 10000 });
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    await pagarMulta(e.deps, T, caj, UUID(2), UUID(1));
    const turnoAntes = structuredClone(turnoDe(e));
    expect(await codigo(anularMulta(e.deps, T, adm, UUID(1), 'm'))).toBe('multa-no-pendiente');
    expect(turnoDe(e)).toEqual(turnoAntes);
    expect(multasDe(e)[0]?.estado).toBe('pagada');
  });
});

describe('tope de multa en el catálogo (guardarTiposCaja)', () => {
  const base = { egreso: CATALOGO_INICIAL.egreso, ingreso: CATALOGO_INICIAL.ingreso };
  it('lo fija solo el administrador, por moneda de caja y en centavos positivos; sin la clave se conserva; con ella se reemplaza entero', async () => {
    const e = entorno();
    expect(await codigo(guardarTiposCaja(e.deps, T, sup, { ...base, topeMulta: { BOB: 100 } }))).toBe('no-autorizado');
    expect(await codigo(guardarTiposCaja(e.deps, T, adm, { ...base, topeMulta: { EUR: 100 } }))).toBe('entrada-invalida');
    expect(await codigo(guardarTiposCaja(e.deps, T, adm, { ...base, topeMulta: { BOB: 0 } }))).toBe('entrada-invalida');
    expect(await codigo(guardarTiposCaja(e.deps, T, adm, { ...base, topeMulta: { BOB: 1.5 } }))).toBe('entrada-invalida');
    expect(await codigo(guardarTiposCaja(e.deps, T, adm, { ...base, topeMulta: [] }))).toBe('entrada-invalida');
    const r = await guardarTiposCaja(e.deps, T, adm, { ...base, topeMulta: { BOB: 5000, USD: 300 } });
    expect(r.topeMulta).toEqual({ BOB: 5000, USD: 300 });
    expect((await guardarTiposCaja(e.deps, T, adm, base)).topeMulta).toEqual({ BOB: 5000, USD: 300 });
    expect((await leerTiposCaja(e.deps, T, sup)).topeMulta).toEqual({ BOB: 5000, USD: 300 });
    expect((await guardarTiposCaja(e.deps, T, adm, { ...base, topeMulta: { USD: 400 } })).topeMulta).toEqual({ USD: 400 });
    expect((await guardarTiposCaja(e.deps, T, adm, { ...base, topeMulta: {} })).topeMulta).toEqual({});
    expect((e.db.dato(`tenants/${T}/pos_config/tipos_caja`) as Record<string, unknown>)['topeMulta']).toBeUndefined();
  });

  it('la auditoría registra el tope de antes y el de después', async () => {
    const e = entorno();
    await guardarTiposCaja(e.deps, T, adm, { ...base, topeMulta: { BOB: 5000 } });
    await guardarTiposCaja(e.deps, T, adm, { ...base, topeMulta: { BOB: 8000 } });
    const aud = auditoria(e).filter((x) => x['accion'] === 'pos.tipos_caja.guardar');
    expect(aud.map((x) => [(x['resumenAntes'] as { topeMulta: unknown }).topeMulta, (x['resumenDespues'] as { topeMulta: unknown }).topeMulta])).toEqual([[{}, { BOB: 5000 }], [{ BOB: 5000 }, { BOB: 8000 }]]);
  });
});

describe('reportes', () => {
  /** Tres multas en días distintos, pagadas en otros: la de caj2 se paga después del período. */
  async function escenario(): Promise<Entorno> {
    const e = entorno();
    const dia = 86_400_000;
    const t0 = e.reloj.ahora;
    await abrir(e, caj, { BOB: 10000, USD: 0 });
    await imponerMulta(e.deps, T, sup, UUID(1), m());
    e.reloj.ahora = t0 + dia;
    await imponerMulta(e.deps, T, sup, UUID(2), m({ monto: 700 }));
    await imponerMulta(e.deps, T, adm, UUID(3), m({ vendedorUid: sup.uid, moneda: 'USD', monto: 300 }));
    await imponerMulta(e.deps, T, sup, UUID(4), m({ vendedorUid: caj2.uid, monto: 900 }));
    e.reloj.ahora = t0 + 2 * dia;
    await pagarMulta(e.deps, T, caj, UUID(11), UUID(1));
    await anularMulta(e.deps, T, adm, UUID(2), 'perdonada');
    e.reloj.ahora = t0 + 5 * dia;
    await pagarMulta(e.deps, T, sup, UUID(12), UUID(3));
    return e;
  }

  it('Σ filas == totales por vendedor y moneda; impuestas = pagadas + pendientes + anuladas', async () => {
    const e = await escenario();
    const r = reporteMultas(multasDe(e), ['BOB', 'USD', 'ARS']);
    expect(r.filas).toHaveLength(4);
    for (const t of r.totales) {
      const de = r.filas.filter((f) => f.vendedorUid === t.vendedorUid && f.moneda === t.moneda);
      for (const [clave, estado] of [['pagadas', 'pagada'], ['pendientes', 'pendiente'], ['anuladas', 'anulada']] as const) {
        const x = de.filter((f) => f.estado === estado);
        expect(t[clave]).toEqual({ cantidad: x.length, monto: x.reduce((s, f) => s + f.monto, 0) });
      }
      expect(t.impuestas).toEqual({ cantidad: de.length, monto: de.reduce((s, f) => s + f.monto, 0) });
      expect(t.impuestas.monto).toBe(t.pagadas.monto + t.pendientes.monto + t.anuladas.monto);
    }
    expect(r.totales.reduce((s, t) => s + t.impuestas.monto, 0)).toBe(r.filas.reduce((s, f) => s + f.monto, 0));
    expect(r.totales.find((t) => t.vendedorUid === caj.uid && t.moneda === 'BOB')).toMatchObject({ impuestas: { cantidad: 2, monto: 3200 }, pagadas: { cantidad: 1, monto: 2500 }, anuladas: { cantidad: 1, monto: 700 }, pendientes: { cantidad: 0, monto: 0 } });
    expect(r.monedas).toEqual(['BOB', 'USD']);
  });

  it('los pagos de multa en reporteCaja coinciden con las pagadas del período por fecha de pago, y entran en el resumen por tipo', async () => {
    const e = await escenario();
    const t0 = Date.UTC(2026, 10, 4, 15, 0, 0);
    const dia = 86_400_000;
    const movs = movimientos(e);
    const dentro = movs.filter((x) => x.creadoEnMs >= t0 && x.creadoEnMs < t0 + 3 * dia);
    const caja = reporteCaja({ movimientos: dentro, cobros: [], declaradas: ['BOB', 'USD', 'ARS'] });
    const filasPago = caja.filas.filter((f) => f.categoriaId === 'pago-multa');
    const pagadasEnPeriodo = multasDe(e).filter((x) => x.estado === 'pagada' && x.pago !== undefined && x.pago.enMs >= t0 && x.pago.enMs < t0 + 3 * dia);
    expect(filasPago.map((f) => f.referencia).sort()).toEqual(pagadasEnPeriodo.map((x) => x.multaId).sort());
    expect(filasPago.reduce((s, f) => s + f.monto, 0)).toBe(pagadasEnPeriodo.reduce((s, x) => s + x.monto, 0));
    expect(caja.totales['BOB']?.ingresos.porTipo['pago-multa']).toMatchObject({ cantidad: 1, monto: 2500 });
    const entrada: EntradaResumenPeriodo = { ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos: movs, truncado: false, declaradas: ['BOB', 'USD', 'ARS'] };
    const resumen = resumirPeriodo(entrada);
    expect(resumen.porMoneda['BOB']?.ingresos.porTipo['pago-multa']).toMatchObject({ cantidad: 1, monto: 2500 });
    expect(resumen.porMoneda['USD']?.ingresos.porTipo['pago-multa']).toMatchObject({ cantidad: 1, monto: 300 });
  });

  it('el CSV neutraliza las celdas de texto y lleva los montos como decimal', () => {
    const base: Multa = { multaId: UUID(1), vendedorUid: 'u1', vendedorRol: 'caj', moneda: 'BOB', monto: 2500, motivo: '=HYPERLINK("x")', impuestaPor: '+cmd', impuestaRol: 'sup', creadoEnMs: Date.UTC(2026, 10, 4), estado: 'pendiente' };
    const csv = csvReporteMultas(reporteMultas([base, { ...base, multaId: UUID(2), motivo: '@x', estado: 'anulada', anulacion: { por: 'a', rol: 'adm', motivo: 'm', enMs: Date.UTC(2026, 10, 5) } }]));
    const lineas = csv.trimEnd().split('\r\n');
    expect(lineas).toHaveLength(3);
    expect(lineas[0]).toContain(',Persona multada,');
    expect(lineas[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lineas[1]).toContain(",25.00,Pendiente,");
    expect(lineas[1]).toContain(",'+cmd,");
    expect(lineas[2]).toContain(",'@x,");
    expect(lineas[2]).toContain('Anulada');
  });
});

describe('paridad del doble del panel con el módulo', () => {
  it('reporteMultasDoble y su CSV dan lo mismo que reporteMultas y csvReporteMultas', () => {
    const base: Multa = { multaId: UUID(1), vendedorUid: 'u1', vendedorRol: 'caj', moneda: 'BOB', monto: 2500, motivo: 'Tarde', impuestaPor: 's', impuestaRol: 'sup', creadoEnMs: 3000, estado: 'pendiente' };
    const multas: Multa[] = [
      base,
      { ...base, multaId: UUID(2), vendedorUid: 'u2', moneda: 'USD', monto: 300, creadoEnMs: 1000, estado: 'pagada', pago: { movimientoId: UUID(9), turnoId: 't', registradoPor: 'u2', enMs: 4000 } },
      { ...base, multaId: UUID(3), motivo: '=x', monto: 700, creadoEnMs: 2000, estado: 'anulada', anulacion: { por: 'a', rol: 'adm', motivo: 'm', enMs: 5000 } },
      { ...base, multaId: UUID(4), vendedorUid: 'u0', moneda: 'ARS', monto: 100000, creadoEnMs: 2000 },
    ];
    const servidor = reporteMultas(multas, ['BOB', 'USD', 'ARS']);
    const doble = reporteMultasDoble(multas as never, ['BOB', 'USD', 'ARS']);
    expect(doble).toEqual(servidor);
    expect(csvReporteMultasDoble(doble)).toBe(csvReporteMultas(servidor));
  });
});

describe('leerMulta', () => {
  it('rechaza estados y pagos incoherentes', () => {
    const ok = { multaId: UUID(1), vendedorUid: 'u', vendedorRol: 'caj', moneda: 'BOB', monto: 1, motivo: 'm', impuestaPor: 's', impuestaRol: 'sup', creadoEnMs: 1, estado: 'pendiente' };
    expect(leerMulta(ok).estado).toBe('pendiente');
    expect(() => leerMulta({ ...ok, estado: 'pagada' })).toThrow(ErrorPos);
    expect(() => leerMulta({ ...ok, estado: 'rara' })).toThrow(ErrorPos);
    expect(() => leerMulta({ ...ok, moneda: 'bob' })).toThrow(ErrorPos);
    expect(() => leerMulta({ ...ok, vendedorRol: undefined })).toThrow(ErrorPos);
    expect(() => leerMulta(undefined)).toThrow(ErrorPos);
  });
});
