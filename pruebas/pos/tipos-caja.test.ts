import {
  CATALOGO_INICIAL, cerrarTurno, ErrorPos, guardarTiposCaja, leerMovimientoCaja, leerTiposCaja, reconstruirTotales, registrarMovimientoCaja, resumirPeriodo,
  type EntradaResumenPeriodo, type MovimientoCaja,
} from '@novutienda/pos';
import { describe, expect, it } from 'vitest';
import { T, TURNO, UUID, abrir, adm, auditoria, caj, crearEntorno, sup, type Entorno } from './ayudas.js';

const codigo = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return e instanceof ErrorPos ? e.codigo : `otro:${String(e)}`;
  }
  return 'sin-error';
};

const ruta = `tenants/${T}/pos_config/tipos_caja`;
const mov = (categoriaId: string | undefined, tipo: 'ingreso' | 'egreso' = 'egreso', extra: Record<string, unknown> = {}) => ({
  tipo, moneda: 'BOB' as const, monto: 100, motivo: 'justificado', ...(categoriaId !== undefined ? { categoriaId } : {}), ...extra,
});
const turnoDe = (e: Entorno): { totales: unknown } => e.db.dato(`tenants/${T}/turnos/${TURNO}`) as never;
const reconstruido = (e: Entorno): unknown =>
  reconstruirTotales(TURNO, { ventas: e.db.coleccion(`tenants/${T}/ventas`) as never, cobrosCredito: [], movimientos: e.db.coleccion(`tenants/${T}/movimientos_caja`) as never, anulaciones: [] });

describe('catálogo de tipos de caja', () => {
  it('sin documento: los valores iniciales, más los tipos del sistema marcados', async () => {
    const e = crearEntorno();
    const r = await leerTiposCaja(e.deps, T, caj);
    expect(r.egreso.map((t) => t.id)).toEqual(['otro-egreso', 'deposito-banco']);
    expect(r.ingreso.map((t) => t.id)).toEqual(['otro-ingreso', 'anulacion-deposito', 'pago-multa']);
    expect(r.egreso.filter((t) => t.sistema === true).map((t) => t.nombre)).toEqual(['Depósito en banco']);
    expect(r.ingreso.find((t) => t.id === 'otro-ingreso')).toMatchObject({ nombre: 'Otro ingreso', activo: true, exigeComprobante: false });
    expect(e.db.dato(ruta)).toBeUndefined();
  });

  it('el administrador guarda; el servidor genera el id, con sufijo si choca; queda auditado', async () => {
    const e = crearEntorno();
    const r = await guardarTiposCaja(e.deps, T, adm, {
      egreso: [
        { id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false },
        { nombre: 'Compra de insumos', activo: true, exigeComprobante: true },
        { nombre: 'Pago multa', activo: true, exigeComprobante: false },
      ],
      ingreso: [{ id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false }, { nombre: 'Sobrante de caja', activo: true, exigeComprobante: false }],
    });
    expect(r.egreso.map((t) => t.id)).toEqual(['otro-egreso', 'compra-de-insumos', 'pago-multa-2', 'deposito-banco']);
    expect(r.ingreso.map((t) => t.id)).toEqual(['otro-ingreso', 'sobrante-de-caja', 'anulacion-deposito', 'pago-multa']);
    const doc = e.db.dato(ruta) as { egreso: unknown[]; actualizadoPor: string; actualizadoEnMs: number };
    expect(doc.egreso).toHaveLength(3);
    expect(doc.actualizadoPor).toBe(adm.uid);
    const aud = auditoria(e).filter((x) => x['accion'] === 'pos.tipos_caja.guardar');
    expect(aud).toHaveLength(1);
    // El catálogo inicial no cambió ni «Otro egreso» ni «Otro ingreso»: solo salen los tipos nuevos, por id y sin datos personales.
    expect((aud[0]?.['resumenDespues'] as { cambios: unknown[] }).cambios).toEqual([
      { lista: 'egreso', id: 'compra-de-insumos', nombreAntes: null, nombreDespues: 'Compra de insumos', activoAntes: null, activoDespues: true, exigeComprobanteAntes: null, exigeComprobanteDespues: true },
      { lista: 'egreso', id: 'pago-multa-2', nombreAntes: null, nombreDespues: 'Pago multa', activoAntes: null, activoDespues: true, exigeComprobanteAntes: null, exigeComprobanteDespues: false },
      { lista: 'ingreso', id: 'sobrante-de-caja', nombreAntes: null, nombreDespues: 'Sobrante de caja', activoAntes: null, activoDespues: true, exigeComprobanteAntes: null, exigeComprobanteDespues: false },
    ]);
    // Un nombre repetido recibe sufijo numérico en el id.
    const otra = await guardarTiposCaja(e.deps, T, adm, { egreso: doc.egreso, ingreso: (e.db.dato(ruta) as { ingreso: unknown[] }).ingreso });
    expect(otra.egreso).toHaveLength(4);
  });

  it('el id de un nombre que se repite en el tiempo lleva sufijo, y la configuración guardada no lo toca', async () => {
    const e = crearEntorno();
    const base = { egreso: [{ id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false }], ingreso: [{ id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false }] };
    const a = await guardarTiposCaja(e.deps, T, adm, { ...base, egreso: [...base.egreso, { nombre: 'Taxi', activo: true, exigeComprobante: false }] });
    expect(a.egreso.some((t) => t.id === 'taxi')).toBe(true);
    // Renombrar no cambia el id.
    const b = await guardarTiposCaja(e.deps, T, adm, { ...base, egreso: [...base.egreso, { id: 'taxi', nombre: 'Transporte', activo: true, exigeComprobante: false }] });
    expect(b.egreso.find((t) => t.id === 'taxi')?.nombre).toBe('Transporte');
  });

  it('solo el administrador guarda; sup y caj se rechazan', async () => {
    const e = crearEntorno();
    const entrada = { egreso: CATALOGO_INICIAL.egreso, ingreso: CATALOGO_INICIAL.ingreso };
    expect(await codigo(guardarTiposCaja(e.deps, T, caj, entrada))).toBe('no-autorizado');
    expect(await codigo(guardarTiposCaja(e.deps, T, sup, entrada))).toBe('no-autorizado');
    expect(e.db.dato(ruta)).toBeUndefined();
  });

  it('rechaza quitar un id, inventar uno, ids reservados, nombres repetidos o del sistema, más de 30 y claves de más', async () => {
    const e = crearEntorno();
    const eg = { id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false };
    const ing = { id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false };
    const g = (egreso: unknown[], ingreso: unknown[] = [ing]) => codigo(guardarTiposCaja(e.deps, T, adm, { egreso, ingreso }));
    expect(await g([])).toBe('entrada-invalida'); // quitar «Otro egreso»
    expect(await g([eg, { id: 'inventado', nombre: 'X1', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { id: 'deposito-banco', nombre: 'Otro', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { id: 'pago-multa', nombre: 'Otro', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: 'OTRO EGRESO', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: 'Depósito en banco', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: 'Deposito en Banco', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: 'Pago de multa', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: 'SIN TIPO', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: '  pago  DE múlta ', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: 'a', activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: 'x'.repeat(61), activo: true, exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: 'Bueno', activo: true, exigeComprobante: false, otro: 1 }])).toBe('entrada-invalida');
    expect(await g([eg, { nombre: 'Bueno', activo: 'si', exigeComprobante: false }])).toBe('entrada-invalida');
    expect(await g([eg, ...Array.from({ length: 30 }, (_, i) => ({ nombre: `Tipo ${i}`, activo: true, exigeComprobante: false }))])).toBe('entrada-invalida');
    expect(await g([eg, ...Array.from({ length: 29 }, (_, i) => ({ nombre: `Tipo ${i}`, activo: true, exigeComprobante: false }))])).toBe('sin-error');
    expect(await codigo(guardarTiposCaja(e.deps, T, adm, { egreso: [eg] }))).toBe('entrada-invalida');
    expect(await codigo(guardarTiposCaja(e.deps, T, adm, { egreso: [eg], ingreso: [ing], extra: 1 }))).toBe('entrada-invalida');
  });

  it('desactivar es posible y quitar no; los nombres sin acentos ni mayúsculas chocan', async () => {
    const e = crearEntorno();
    const ing = { id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false };
    const a = await guardarTiposCaja(e.deps, T, adm, { egreso: [{ id: 'otro-egreso', nombre: 'Otro egreso', activo: false, exigeComprobante: false }, { nombre: 'Café', activo: true, exigeComprobante: false }], ingreso: [ing] });
    expect(a.egreso[0]?.activo).toBe(false);
    expect(await codigo(guardarTiposCaja(e.deps, T, adm, { egreso: [{ id: 'otro-egreso', nombre: 'Otro egreso', activo: false, exigeComprobante: false }, { id: 'cafe', nombre: 'Café', activo: true, exigeComprobante: false }, { nombre: 'CAFE', activo: true, exigeComprobante: false }], ingreso: [ing] }))).toBe('entrada-invalida');
  });
});

describe('tipo obligatorio en ingresos y egresos', () => {
  const catalogo = (e: Entorno) =>
    guardarTiposCaja(e.deps, T, adm, {
      egreso: [{ id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false }, { nombre: 'Compra con factura', activo: true, exigeComprobante: true }, { nombre: 'Viejo', activo: false, exigeComprobante: false }],
      ingreso: [{ id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false }],
    });

  it('guarda el tipo y copia su nombre; I1: los totales del turno se reconstruyen', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    const { movimiento } = await registrarMovimientoCaja(e.deps, T, caj, UUID(70), mov('otro-egreso'));
    expect(movimiento).toMatchObject({ categoriaId: 'otro-egreso', categoriaNombre: 'Otro egreso' });
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
    await registrarMovimientoCaja(e.deps, T, caj, UUID(71), mov('otro-ingreso', 'ingreso'));
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
  });

  it('rechaza tipo inexistente, de la otra lista, inactivo, reservado o del sistema, y sin comprobante si lo exige', async () => {
    const e = crearEntorno();
    await catalogo(e);
    await abrir(e, caj, { BOB: 10000 });
    for (const [n, id, tipo] of [[1, 'no-existe', 'egreso'], [2, 'otro-ingreso', 'egreso'], [3, 'viejo', 'egreso'], [4, 'deposito-banco', 'egreso'], [5, 'anulacion-deposito', 'ingreso'], [6, 'pago-multa', 'ingreso'], [7, 'sin-tipo', 'egreso']] as const) {
      expect(await codigo(registrarMovimientoCaja(e.deps, T, caj, UUID(70 + n), mov(id, tipo))), id).toBe('entrada-invalida');
    }
    expect(await codigo(registrarMovimientoCaja(e.deps, T, caj, UUID(80), mov('compra-con-factura')))).toBe('entrada-invalida');
    const ok = await registrarMovimientoCaja(e.deps, T, caj, UUID(80), mov('compra-con-factura', 'egreso', { comprobante: 'F-1' }));
    expect(ok.movimiento.categoriaNombre).toBe('Compra con factura');
    expect(e.db.coleccion(`tenants/${T}/movimientos_caja`)).toHaveLength(1);
  });

  it('el módulo deja el tipo opcional: un movimiento sin tipo se guarda y se lee como «Sin tipo»', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    const { movimiento } = await registrarMovimientoCaja(e.deps, T, caj, UUID(70), mov(undefined));
    expect(movimiento.categoriaId).toBeUndefined();
    const m = leerMovimientoCaja(e.db.dato(`tenants/${T}/movimientos_caja/${UUID(70)}`) as never);
    const r = resumirPeriodo({ ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos: [m], truncado: false, declaradas: ['BOB'] });
    expect(r.porMoneda['BOB']?.egresos.porTipo).toEqual({ 'sin-tipo': { nombre: 'Sin tipo', cantidad: 1, monto: 100 } });
  });

  it('un documento viejo sin categoriaId se lee sin error', () => {
    const m = leerMovimientoCaja({ requestId: 'r', tipo: 'egreso', moneda: 'BOB', monto: 5, motivo: 'm', turnoId: 't', registradoPor: 'u', creadoEnMs: 1 });
    expect(m.categoriaId).toBeUndefined();
  });

  it('es idempotente por requestId con tipo', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    const a = await registrarMovimientoCaja(e.deps, T, caj, UUID(70), mov('otro-egreso'));
    const b = await registrarMovimientoCaja(e.deps, T, caj, UUID(70), mov('otro-egreso'));
    expect([a.repetido, b.repetido]).toEqual([false, true]);
    expect(turnoDe(e).totales).toEqual(reconstruido(e));
  });

  it('el tipo agrega al desglose del período y suma a ingresos y egresos', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    await registrarMovimientoCaja(e.deps, T, caj, UUID(70), mov('otro-egreso'));
    await registrarMovimientoCaja(e.deps, T, caj, UUID(71), mov('otro-egreso', 'egreso', { monto: 50 }));
    await registrarMovimientoCaja(e.deps, T, caj, UUID(72), mov('otro-ingreso', 'ingreso'));
    const movs = e.db.coleccion(`tenants/${T}/movimientos_caja`).map((d) => leerMovimientoCaja(d as never));
    const entrada: EntradaResumenPeriodo = { ventasCreadas: [], ventasAnuladas: [], anulaciones: [], cobros: [], movimientos: movs as MovimientoCaja[], truncado: false, declaradas: ['BOB'] };
    const b = resumirPeriodo(entrada).porMoneda['BOB'];
    expect(b?.egresos).toMatchObject({ cantidad: 2, monto: 150, porTipo: { 'otro-egreso': { nombre: 'Otro egreso', cantidad: 2, monto: 150 } } });
    expect(b?.ingresos.porTipo['otro-ingreso']).toEqual({ nombre: 'Otro ingreso', cantidad: 1, monto: 100 });
  });

  it('cerrar el turno sigue cuadrando con el arqueo', async () => {
    const e = crearEntorno();
    await abrir(e, caj, { BOB: 10000 });
    await registrarMovimientoCaja(e.deps, T, caj, UUID(70), mov('otro-egreso'));
    const { arqueo } = await cerrarTurno(e.deps, T, caj, TURNO, { BOB: 9900 });
    expect(arqueo.BOB?.diferencia).toBe(0);
  });
});
