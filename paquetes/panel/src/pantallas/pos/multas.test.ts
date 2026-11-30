// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AHORA, crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import { ErrorApi } from '../../api/errores.js';
import { ProveedorGuardia } from '../../ui/guardia.js';
import { MultasSupervision, multables, puedeAnularMulta, rolesMultables } from './multas.js';
import { PantallaVenta } from './venta.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function codigo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (x) {
    return x instanceof ErrorApi ? (x.detalle.codigo ?? 'sin-codigo') : `otro:${String(x)}`;
  }
  return 'sin-error';
}

const multa = (vendedorUid: string, extra: Record<string, unknown> = {}) => ({ vendedorUid, moneda: 'BOB', monto: 2500, motivo: 'Llegó tarde', ...extra });
const PERIODO = { desde: '2026-11-01T04:00:00.000Z', hasta: '2026-12-01T04:00:00.000Z', zona: 'America/La_Paz' };

describe('piezas puras', () => {
  it('el supervisor multa a vendedores; el administrador, a vendedores y supervisores; el vendedor, a nadie', () => {
    expect(rolesMultables('caj')).toEqual([]);
    expect(rolesMultables('sup')).toEqual(['caj']);
    expect(rolesMultables('adm')).toEqual(['caj', 'sup']);
    const usuarios = [
      { uid: 'a', correo: 'a@x', rol: 'adm', verificado: true }, { uid: 's', correo: 's@x', rol: 'sup', verificado: true }, { uid: 's2', correo: 's2@x', rol: 'sup', verificado: true },
      { uid: 'c', correo: 'c@x', rol: 'caj', verificado: true }, { uid: 'ci', correo: 'ci@x', rol: 'caj', verificado: false, estado: 'invitado' as const },
    ] as const;
    expect(multables(usuarios, { uid: 's', rol: 'sup' }).map((u) => u.uid)).toEqual(['c']);
    expect(multables(usuarios, { uid: 'a', rol: 'adm' }).map((u) => u.uid)).toEqual(['s', 's2', 'c']);
  });
  it('anular se ofrece solo en una pendiente, a quien la impuso o a un administrador, y nunca al multado', () => {
    const base = { multaId: 'm', vendedorUid: 'c', vendedorRol: 'caj', moneda: 'BOB', monto: 1, motivo: 'x', impuestaPor: 's', impuestaRol: 'sup', creadoEnMs: 1, estado: 'pendiente' } as const;
    const quien = (uid: string, rol: 'caj' | 'sup' | 'adm') => ({ uid, rol });
    expect(puedeAnularMulta(base, quien('s', 'sup'))).toBe(true);
    expect(puedeAnularMulta(base, quien('s2', 'sup'))).toBe(false);
    expect(puedeAnularMulta(base, quien('a', 'adm'))).toBe(true);
    expect(puedeAnularMulta({ ...base, impuestaPor: 'a', impuestaRol: 'adm' }, quien('s', 'sup'))).toBe(false);
    expect(puedeAnularMulta(base, quien('c', 'caj'))).toBe(false);
    expect(puedeAnularMulta({ ...base, vendedorUid: 'a', vendedorRol: 'adm' }, quien('a', 'adm'))).toBe(false);
    expect(puedeAnularMulta({ ...base, estado: 'pagada' }, quien('s', 'sup'))).toBe(false);
    expect(puedeAnularMulta({ ...base, estado: 'anulada' }, quien('a', 'adm'))).toBe(false);
  });
});

describe('doble: multas (las mismas reglas que el servidor)', () => {
  it('matriz de roles, automulta y valores inválidos', async () => {
    const e = crearEntorno('sup');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-sup') }))).toBe('automulta');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-adm') }))).toBe('no-autorizado');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('nadie') }))).toBe('entrada-invalida');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-caj', { monto: 0 }) }))).toBe('entrada-invalida');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-caj', { motivo: ' ' }) }))).toBe('entrada-invalida');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-caj', { moneda: 'EUR' }) }))).toBe('entrada-invalida');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-caj') }))).toBe('sin-error');
    e.como('adm');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-sup') }))).toBe('sin-error');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-adm') }))).toBe('automulta');
    e.como('caj');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-sup') }))).toBe('no-autorizado');
    expect(await codigo(e.api.llamar('listarMultas', {}))).toBe('no-autorizado');
  });

  it('imponer no toca el turno; pagar suma el monto a los ingresos; no se paga ni se anula dos veces; el vendedor ve solo las suyas', async () => {
    const e = crearEntorno('caj');
    const turnoId = uuid();
    await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 10000 } });
    e.como('sup');
    const id = uuid();
    const a = await e.api.llamar('imponerMulta', { requestId: id, multa: multa('u-caj') });
    expect((await e.api.llamar('imponerMulta', { requestId: id, multa: multa('u-caj') })).repetido).toBe(true);
    e.como('caj');
    expect((await e.api.llamar('listarMovimientosCaja', { turnoId }))).toHaveLength(0);
    expect((await e.api.llamar('misMultas', { estado: 'pendiente' })).map((m) => m.multaId)).toEqual([a.multa.multaId]);
    const pago = uuid();
    const r = await e.api.llamar('pagarMulta', { requestId: pago, multaId: id });
    expect(r.multa).toMatchObject({ estado: 'pagada', pago: { movimientoId: pago, turnoId } });
    expect(r.movimiento).toMatchObject({ tipo: 'ingreso', categoriaId: 'pago-multa', multaId: id, monto: 2500 });
    expect((await e.api.llamar('pagarMulta', { requestId: pago, multaId: id })).repetido).toBe(true);
    expect(await codigo(e.api.llamar('pagarMulta', { requestId: uuid(), multaId: id }))).toBe('multa-no-pendiente');
    const turno = await e.api.llamar('turnoActual', {});
    expect(turno?.totales['BOB']?.ingresos).toBe(2500);
    e.como('sup');
    expect(await codigo(e.api.llamar('anularMulta', { multaId: id, motivo: 'x' }))).toBe('multa-no-pendiente');
    expect((await e.api.llamar('listarMultas', { estado: 'pagada' })).map((m) => m.multaId)).toEqual([id]);
  });

  it('el multado no la anula; otra persona sí; el vendedor no paga una multa ajena; pagar sin turno falla', async () => {
    const e = crearEntorno('adm');
    const id = uuid();
    await e.api.llamar('imponerMulta', { requestId: id, multa: multa('u-sup') });
    e.como('sup');
    expect(await codigo(e.api.llamar('anularMulta', { multaId: id, motivo: 'x' }))).toBe('multa-propia');
    expect(await codigo(e.api.llamar('pagarMulta', { requestId: uuid(), multaId: id }))).toBe('sin-turno');
    e.como('adm');
    const r = await e.api.llamar('anularMulta', { multaId: id, motivo: 'perdonada' });
    expect(r.multa).toMatchObject({ estado: 'anulada', anulacion: { por: 'u-adm', motivo: 'perdonada' } });
    expect((await e.api.llamar('anularMulta', { multaId: id, motivo: 'perdonada' })).repetido).toBe(true);
    expect(await codigo(e.api.llamar('anularMulta', { multaId: uuid(), motivo: 'x' }))).toBe('multa-inexistente');
    const otra = uuid();
    await e.api.llamar('imponerMulta', { requestId: otra, multa: multa('u-caj') });
    e.como('caj');
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 100 } });
    e.como('sup');
    // Un supervisor puede cobrar en la caja que opera; un vendedor solo la suya.
    e.como('caj');
    expect(await codigo(e.api.llamar('pagarMulta', { requestId: uuid(), multaId: id }))).toBe('no-autorizado');
  });

  it('solo anula quien la impuso o un administrador; el supervisor no anula la del administrador', async () => {
    const e = crearEntorno('adm');
    const deAdm = uuid();
    await e.api.llamar('imponerMulta', { requestId: deAdm, multa: multa('u-caj') });
    e.como('sup');
    const deSup = uuid();
    await e.api.llamar('imponerMulta', { requestId: deSup, multa: multa('u-caj', { monto: 900 }) });
    expect(await codigo(e.api.llamar('anularMulta', { multaId: deAdm, motivo: 'x' }))).toBe('no-autorizado');
    // La que impuso él mismo sí la anula.
    expect(await codigo(e.api.llamar('anularMulta', { multaId: deSup, motivo: 'la impuse yo' }))).toBe('sin-error');
    e.como('adm');
    expect(await codigo(e.api.llamar('anularMulta', { multaId: deAdm, motivo: 'x' }))).toBe('sin-error');
  });

  it('tope por moneda: el supervisor no lo supera, el administrador sí; solo el administrador lo fija; la multa guarda el rol del multado', async () => {
    const e = crearEntorno('sup');
    expect(await codigo(e.api.llamar('guardarTiposCaja', { egreso: [], ingreso: [], topeMulta: { BOB: 5000 } }))).toBe('no-autorizado');
    e.como('adm');
    const catalogo = await e.api.llamar('leerTiposCaja', {});
    const editables = (l: readonly { sistema?: boolean; id: string; nombre: string; activo: boolean; exigeComprobante: boolean }[]) => l.filter((t) => t.sistema !== true).map(({ id, nombre, activo, exigeComprobante }) => ({ id, nombre, activo, exigeComprobante }));
    const guardar = (topeMulta: Record<string, number>) => e.api.llamar('guardarTiposCaja', { egreso: editables(catalogo.egreso), ingreso: editables(catalogo.ingreso), topeMulta });
    expect(await codigo(guardar({ EUR: 100 }))).toBe('entrada-invalida');
    expect(await codigo(guardar({ BOB: 0 }))).toBe('entrada-invalida');
    expect((await guardar({ BOB: 5000 })).topeMulta).toEqual({ BOB: 5000 });
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-caj', { monto: 99999 }) }))).toBe('sin-error');
    e.como('sup');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-caj', { monto: 5001 }) }))).toBe('multa-supera-tope');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-caj', { monto: 5000 }) }))).toBe('sin-error');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-caj', { moneda: 'USD', monto: 999999 }) }))).toBe('sin-error');
    e.como('adm');
    expect((await guardar({ BOB: 5000 })).topeMulta).toEqual({ BOB: 5000 });
    await e.api.llamar('imponerMulta', { requestId: uuid(), multa: multa('u-sup') });
    expect((await e.api.llamar('listarMultas', {})).map((m) => m.vendedorRol).sort()).toEqual(['caj', 'caj', 'caj', 'sup']);
  });

  it('visibilidad: el supervisor ve solo las multas de vendedores (lista, reporte y CSV); el multado ve la suya con motivo', async () => {
    const e = crearEntorno('adm');
    const aSup = uuid();
    const aCaj = uuid();
    await e.api.llamar('imponerMulta', { requestId: aSup, multa: multa('u-sup', { motivo: 'Faltó al cierre' }) });
    await e.api.llamar('imponerMulta', { requestId: aCaj, multa: multa('u-caj') });
    expect((await e.api.llamar('listarMultas', {})).map((m) => m.multaId).sort()).toEqual([aSup, aCaj].sort());
    e.como('sup');
    expect((await e.api.llamar('listarMultas', {})).map((m) => m.multaId)).toEqual([aCaj]);
    expect((await e.api.llamar('reporteMultas', PERIODO)).filas.map((f) => f.multaId)).toEqual([aCaj]);
    expect((await e.api.llamar('exportarReporteCsv', { reporte: 'multas', ...PERIODO })).csv).not.toContain(aSup);
    expect(await e.api.llamar('misMultas', {})).toMatchObject([{ multaId: aSup, motivo: 'Faltó al cierre', vendedorRol: 'sup' }]);
    e.como('adm');
    expect((await e.api.llamar('reporteMultas', PERIODO)).filas).toHaveLength(2);
  });

  it('un requestId repetido con otra persona, monto o moneda es request-en-uso', async () => {
    const e = crearEntorno('sup');
    const id = uuid();
    await e.api.llamar('imponerMulta', { requestId: id, multa: multa('u-caj') });
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: id, multa: multa('u-caj', { monto: 2600 }) }))).toBe('request-en-uso');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: id, multa: multa('u-caj', { moneda: 'USD' }) }))).toBe('request-en-uso');
    expect(await codigo(e.api.llamar('imponerMulta', { requestId: id, multa: multa('u-adm') }))).toBe('request-en-uso');
    expect((await e.api.llamar('imponerMulta', { requestId: id, multa: multa('u-caj') })).repetido).toBe(true);
  });

  it('el reporte va por fecha de imposición con el estado vigente; Σ filas == totales; el CSV neutraliza', async () => {
    const e = crearEntorno('caj');
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 10000 } });
    e.como('sup');
    const [a, b] = [uuid(), uuid()];
    await e.api.llamar('imponerMulta', { requestId: a, multa: multa('u-caj') });
    await e.api.llamar('imponerMulta', { requestId: b, multa: multa('u-caj', { monto: 700, motivo: '=cmd' }) });
    await e.api.llamar('anularMulta', { multaId: b, motivo: 'm' });
    e.como('caj');
    await e.api.llamar('pagarMulta', { requestId: uuid(), multaId: a });
    e.como('sup');
    const r = await e.api.llamar('reporteMultas', PERIODO);
    expect(r.filas).toHaveLength(2);
    expect(r.totales).toEqual([{
      vendedorUid: 'u-caj', moneda: 'BOB', impuestas: { cantidad: 2, monto: 3200 }, pagadas: { cantidad: 1, monto: 2500 },
      pendientes: { cantidad: 0, monto: 0 }, anuladas: { cantidad: 1, monto: 700 },
    }]);
    const vacio = await e.api.llamar('reporteMultas', { desde: '2026-10-01T04:00:00.000Z', hasta: '2026-10-15T04:00:00.000Z', zona: 'America/La_Paz' });
    expect(vacio.filas).toHaveLength(0);
    const csv = (await e.api.llamar('exportarReporteCsv', { reporte: 'multas', ...PERIODO })).csv;
    expect(csv.split('\r\n')[0]).toBe('Impuesta (UTC),Multa,Persona multada,Moneda,Monto,Estado,Motivo,Impuesta por,Pagada (UTC),Anulada (UTC)');
    expect(csv).toContain("'=cmd");
    // Los pagos entran en el reporte de caja con la multa como referencia.
    const caja = await e.api.llamar('reporteCaja', PERIODO);
    expect(caja.filas.filter((f) => f.categoriaId === 'pago-multa').map((f) => f.referencia)).toEqual([a]);
    expect(caja.totales['BOB']?.ingresos.porTipo['pago-multa']).toMatchObject({ cantidad: 1, monto: 2500 });
  });
});

describe('Supervisión: pestaña Multas', () => {
  const ver = (e: Entorno): void => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AHORA);
    void render(h(ProveedorGuardia, null, e.envolver(h(MultasSupervision as never, null) as never)));
  };

  it('el supervisor solo puede elegir vendedores; impone una multa y aparece en la lista', async () => {
    const e = crearEntorno('sup');
    ver(e);
    const u = userEvent.setup();
    const persona = (await screen.findByLabelText('Persona a multar')) as HTMLSelectElement;
    await waitFor(() => expect(persona.options.length).toBeGreaterThan(0));
    // Sin preselección: empieza en «Elija a la persona» y no deja enviar sin elegir.
    expect([...persona.options].map((o) => o.textContent)).toEqual(['Elija a la persona', 'caj@ejemplo.test (Vendedor)']);
    expect(persona.value).toBe('');
    await u.type(screen.getByLabelText(/^Monto/), '25');
    await u.type(screen.getByLabelText(/^Motivo/), 'Llegó tarde');
    await u.click(screen.getByRole('button', { name: 'Imponer multa' }));
    expect((await e.api.llamar('listarMultas', {}))).toHaveLength(0);
    await u.selectOptions(persona, 'u-caj');
    await u.click(screen.getByRole('button', { name: 'Imponer multa' }));
    await screen.findByText(/Multa de Bs 25,00 impuesta a caj@ejemplo.test/);
    const tabla = await screen.findByRole('table', { name: 'Multas' });
    expect(within(tabla).getByText('Llegó tarde')).toBeTruthy();
    expect(within(tabla).getByText('Pendiente de pago')).toBeTruthy();
    expect(await e.api.llamar('listarMultas', {})).toMatchObject([{ vendedorUid: 'u-caj', monto: 2500, estado: 'pendiente', impuestaRol: 'sup' }]);
  });

  it('el administrador puede elegir también supervisores, nunca a sí mismo', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const persona = (await screen.findByLabelText('Persona a multar')) as HTMLSelectElement;
    await waitFor(() => expect(persona.options.length).toBeGreaterThan(0));
    expect([...persona.options].map((o) => o.textContent)).toEqual(['Elija a la persona', 'sup@ejemplo.test (Supervisor)', 'caj@ejemplo.test (Vendedor)']);
  });

  it('cada cambio de persona, monto o motivo usa otro requestId; reintentar sin cambios reutiliza el mismo; el aviso sale de la multa devuelta', async () => {
    const e = crearEntorno('adm');
    const llamar = e.api.llamar.bind(e.api);
    const ids: string[] = [];
    let fallar = true;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: never) => {
      if (n === 'imponerMulta') {
        ids.push((d as { requestId: string }).requestId);
        if (fallar) { fallar = false; return Promise.reject(new ErrorApi('unavailable', 'sin red', {})); }
      }
      return (llamar as (n: string, d: never) => Promise<unknown>)(n, d);
    }) as never);
    ver(e);
    const u = userEvent.setup();
    const persona = (await screen.findByLabelText('Persona a multar')) as HTMLSelectElement;
    await waitFor(() => expect(persona.options.length).toBeGreaterThan(1));
    await u.selectOptions(persona, 'u-caj');
    await u.type(screen.getByLabelText(/^Monto/), '25');
    await u.type(screen.getByLabelText(/^Motivo/), 'Tarde');
    await u.click(screen.getByRole('button', { name: 'Imponer multa' }));
    await waitFor(() => expect(ids).toHaveLength(1));
    await u.click(await screen.findByRole('button', { name: 'Imponer multa' }));
    await waitFor(() => expect(ids).toHaveLength(2));
    expect(ids[1]).toBe(ids[0]);
    await screen.findByText(/Multa de Bs 25,00 impuesta a caj@ejemplo.test/);
    // Otra multa: se cambia la persona y se vuelve a escribir; el requestId es nuevo.
    await u.selectOptions(persona, 'u-sup');
    await u.type(screen.getByLabelText(/^Monto/), '30');
    await u.type(screen.getByLabelText(/^Motivo/), 'Otra');
    await u.click(screen.getByRole('button', { name: 'Imponer multa' }));
    await screen.findByText(/Multa de Bs 30,00 impuesta a sup@ejemplo.test/);
    expect(ids[2]).not.toBe(ids[1]);
  });

  it('anular pide el motivo; no se ofrece al multado, a un supervisor sobre la del administrador ni en una multa pagada; el supervisor no ve las de supervisores', async () => {
    const e = crearEntorno('adm');
    const propia = uuid();
    const ajena = uuid();
    await e.api.llamar('imponerMulta', { requestId: propia, multa: multa('u-sup') });
    await e.api.llamar('imponerMulta', { requestId: ajena, multa: multa('u-caj', { monto: 900, motivo: 'Caja sucia' }) });
    // El supervisor solo ve la de un vendedor, y como la impuso el administrador no puede anularla.
    e.como('sup');
    ver(e);
    const tabla = await screen.findByRole('table', { name: 'Multas' });
    await waitFor(() => expect(within(tabla).getAllByText('Pendiente de pago')).toHaveLength(1));
    expect(within(tabla).queryAllByRole('button', { name: /^Anular la multa/ })).toHaveLength(0);
    cleanup();
    e.como('adm');
    ver(e);
    const u = userEvent.setup();
    const t2 = await screen.findByRole('table', { name: 'Multas' });
    await waitFor(() => expect(within(t2).getAllByRole('button', { name: /^Anular la multa/ })).toHaveLength(2));
    await u.click(within(t2).getAllByRole('button', { name: /^Anular la multa/ })[0]!);
    await u.click(await screen.findByRole('button', { name: 'Confirmar anulación' }));
    expect((await e.api.llamar('listarMultas', { estado: 'anulada' }))).toHaveLength(0);
    await u.type(screen.getByLabelText(/Motivo de la anulación/), 'Error');
    await u.click(screen.getByRole('button', { name: 'Confirmar anulación' }));
    await waitFor(async () => expect(await e.api.llamar('listarMultas', { estado: 'anulada' })).toHaveLength(1));
  });
});

describe('Caja: multas pendientes', () => {
  const ver = (e: Entorno): void => void render(h(ProveedorGuardia, null, e.envolver(h(PantallaVenta, { sub: 'caja' }))));

  it('el vendedor ve solo las suyas y las cobra en caja; el dinero entra al turno', async () => {
    const e = crearEntorno('caj');
    const turnoId = uuid();
    await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 10000 } });
    e.como('sup');
    const id = uuid();
    await e.api.llamar('imponerMulta', { requestId: id, multa: multa('u-caj', { motivo: 'Caja sucia' }) });
    e.como('caj');
    ver(e);
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Multas pendientes' });
    expect(screen.getByText('Caja sucia')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: /^Cobrar en caja/ }));
    await screen.findByText(/Multa pagada/);
    expect(screen.queryByRole('button', { name: /^Cobrar en caja/ })).toBeNull();
    expect((await e.api.llamar('turnoActual', {}))?.totales['BOB']?.ingresos).toBe(2500);
    expect(await e.api.llamar('misMultas', { estado: 'pagada' })).toHaveLength(1);
  });

  it('cada multa se cobra con su propio requestId', async () => {
    const e = crearEntorno('caj');
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 10000 } });
    e.como('sup');
    const [a, b] = [uuid(), uuid()];
    await e.api.llamar('imponerMulta', { requestId: a, multa: multa('u-caj', { motivo: 'Primera' }) });
    await e.api.llamar('imponerMulta', { requestId: b, multa: multa('u-caj', { motivo: 'Segunda', monto: 700 }) });
    e.como('caj');
    const llamar = e.api.llamar.bind(e.api);
    const usados: { requestId: string; multaId: string }[] = [];
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: never) => {
      if (n === 'pagarMulta') usados.push(d as never);
      return (llamar as (n: string, d: never) => Promise<unknown>)(n, d);
    }) as never);
    ver(e);
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Multas pendientes' });
    await u.click(screen.getAllByRole('button', { name: /^Cobrar en caja/ })[0]!);
    await waitFor(() => expect(usados).toHaveLength(1));
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Cobrar en caja/ })).toHaveLength(1));
    await u.click(screen.getAllByRole('button', { name: /^Cobrar en caja/ })[0]!);
    await waitFor(() => expect(usados).toHaveLength(2));
    expect(new Set(usados.map((x) => x.requestId)).size).toBe(2);
    expect(new Set(usados.map((x) => x.multaId))).toEqual(new Set([a, b]));
  });

  it('sin multas pendientes no aparece la sección', async () => {
    const e = crearEntorno('caj');
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 10000 } });
    ver(e);
    await screen.findByRole('heading', { name: 'Ingresos y egresos excepcionales' });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Multas pendientes' })).toBeNull());
  });
});
