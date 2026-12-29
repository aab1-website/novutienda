import { guardarCuentas, leerCuentas, leerOpciones, MAX_CUENTAS, rutaCuentas, validarCuentas } from '@novutienda/proformas';
import { beforeEach, describe, expect, it } from 'vitest';
import { adm, caj, sup, T, T2 } from '../integracion/entorno.js';
import { CUENTAS, listo, type EntornoProformas } from './ayudas.js';

let x: EntornoProformas;
beforeEach(async () => { x = await listo(); });
const una = CUENTAS[0];

describe('cuentas de cobro', () => {
  it('el administrador las guarda y las lee; otro comercio no las ve', async () => {
    const nuevas = [{ ...una, titular: '  Titular Editado  ' }];
    expect(await guardarCuentas(x.deps, T, adm, nuevas, 0)).toEqual({ cuentas: [{ ...una, titular: 'Titular Editado' }], version: 1 });
    expect((await leerCuentas(x.deps.db, T, adm)).cuentas).toHaveLength(1);
    expect(await leerCuentas(x.deps.db, T2, adm)).toEqual({ cuentas: [], version: 0 });
  });
  it.each([['vendedor', caj], ['supervisor', sup]] as const)('el %s no las edita ni lee la lista completa', async (_n, actor) => {
    expect(() => leerCuentas(x.deps.db, T, actor)).toThrow(expect.objectContaining({ codigo: 'no-autorizado' }) as Error);
    await expect(guardarCuentas(x.deps, T, actor, [], 0)).rejects.toMatchObject({ codigo: 'no-autorizado' });
  });
  it('al cotizar solo se ofrecen las activas', async () => {
    const o = await leerOpciones(x.deps, T, sup);
    expect(o.cuentas.map((c) => c.id)).toEqual(['cta-bob', 'cta-ars', 'cta-usd']);
    expect(o).toMatchObject({ monedas: ['BOB', 'ARS'], topeDescuentoBp: 10_000 });
  });
  it('la auditoría guarda cantidades, nunca datos bancarios', async () => {
    await guardarCuentas(x.deps, T, adm, CUENTAS, 0);
    const aud = x.e.db.coleccion(`tenants/${T}/auditoria`).filter((a) => a.datos['accion'] === 'proformas.cuentas.guardar');
    expect(aud).toHaveLength(1);
    const texto = JSON.stringify(aud);
    for (const c of CUENTAS) for (const dato of [c.titular, c.banco, c.numero]) expect(texto).not.toContain(dato);
  });
  it('la auditoría distingue un cambio de número, sin contener el número', async () => {
    await guardarCuentas(x.deps, T, adm, [{ ...una, numero: 'numero-cambiado' }, CUENTAS[1], { ...una, id: 'nueva' }], 0);
    const aud = x.e.db.coleccion(`tenants/${T}/auditoria`).filter((a) => a.datos['accion'] === 'proformas.cuentas.guardar');
    expect(aud[0]?.datos['resumenDespues']).toEqual({ cantidad: 3, activas: 3, agregadas: ['nueva'], quitadas: ['cta-usd', 'cta-baja'], modificadas: [{ id: 'cta-bob', campos: ['numero'] }] });
    expect(JSON.stringify(aud)).not.toContain('numero-cambiado');
  });
  it('dos administradores a la vez: el segundo no pisa lo del primero', async () => {
    const { cuentas, version } = await leerCuentas(x.deps.db, T, adm);
    await guardarCuentas(x.deps, T, adm, [...cuentas, { ...una, id: 'del-primero' }], version);
    await expect(guardarCuentas(x.deps, T, adm, [...cuentas, { ...una, id: 'del-segundo' }], version)).rejects.toMatchObject({ codigo: 'cuentas-cambiaron' });
    expect((await leerCuentas(x.deps.db, T, adm)).cuentas.map((c) => c.id)).toContain('del-primero');
  });
  it('los errores nombran el campo y nunca repiten el dato', () => {
    const secreto = 'dato-reservado-'.repeat(10);
    for (const mala of [{ ...una, numero: secreto }, { ...una, titular: secreto }, { ...una, banco: '' }, { ...una, id: 'a/b' }, { ...una, moneda: 'EUR' }, { ...una, activa: 'si' }, { ...una, extra: 1 }, { ...una, numero: '12\n34' }, null]) {
      let mensaje = '';
      try { validarCuentas([mala]); } catch (e) { mensaje = (e as Error).message; }
      expect(mensaje).toMatch(/^Cuenta 1/);
      expect(mensaje).not.toContain('dato-reservado');
    }
  });
  it('rechaza repetidas, demasiadas y activas en una moneda que no se vende', async () => {
    expect(() => validarCuentas([una, una])).toThrow(/mismo identificador/);
    expect(() => validarCuentas(Array.from({ length: MAX_CUENTAS + 1 }, (_v, i) => ({ ...una, id: `c${String(i)}` })))).toThrow(/hasta/);
    const soloBo = { ...x.deps, comercial: { ...x.deps.comercial, mercados: x.deps.comercial.mercados.filter((m) => m.monedaVenta === 'BOB') } };
    await expect(guardarCuentas(soloBo, T, adm, [CUENTAS[1]], 0)).rejects.toMatchObject({ codigo: 'moneda-no-ofrecida' });
    await expect(guardarCuentas(soloBo, T, adm, [{ ...CUENTAS[1], activa: false }], 0)).resolves.toMatchObject({ version: 1 });
  });
  it('un documento dañado falla en lugar de mostrar una cuenta dudosa', async () => {
    x.e.db.poner(rutaCuentas(T), { cuentas: [{ id: 'x' }] });
    await expect(leerOpciones(x.deps, T, sup)).rejects.toMatchObject({ codigo: 'dato-corrupto' });
  });
});
