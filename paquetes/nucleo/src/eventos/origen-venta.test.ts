import { describe, expect, it } from 'vitest';
import type { SobreEvento } from '../contratos/sobre-evento.js';
import { COMERCIAL_LEGADO_TRES_MONEDAS } from '../tipo-cambio/tipos.js';
import { coherenteConComercial } from './comercial-v2.js';
import { validarEvento, VERSIONES_REGISTRADAS } from './contratos.js';
import { normalizarEventoAV2 } from './normalizar-v2.js';
import { fixturesVentaAnuladaV1 } from './venta-anulada.v1.js';
import { fixturesVentaAnuladaV2 } from './venta-anulada.v2.js';
import { fixturesVentaConfirmadaV1 } from './venta-confirmada.v1.js';
import { fixturesVentaConfirmadaV2 } from './venta-confirmada.v2.js';

const CASOS = [
  ['venta.confirmada', 1, fixturesVentaConfirmadaV1.validos],
  ['venta.confirmada', 2, fixturesVentaConfirmadaV2.validos],
  ['venta.anulada', 1, fixturesVentaAnuladaV1.validos],
  ['venta.anulada', 2, fixturesVentaAnuladaV2.validos],
] as const;

const CLAVES = { origen: 'whatsapp', pedidoId: 'pd1' } as const;

const sobre = (tipo: string, version: SobreEvento['version'], datos: unknown): SobreEvento => ({
  id: 'e1',
  tipo,
  version,
  tenantId: 't1',
  ocurridoEn: '2026-11-04T15:30:00Z',
  origen: 'pos',
  claveIdempotencia: 'k1',
  datos,
});

const validar = (tipo: string, version: SobreEvento['version'], datos: unknown) =>
  validarEvento(sobre(tipo, version, datos), { versiones: VERSIONES_REGISTRADAS });

describe.each(CASOS)('origen y pedidoId en %s v%i', (tipo, version, validos) => {
  const base = validos[0] as object;

  it('sin las claves sigue válido y sale idéntico', () => {
    for (const datos of validos) {
      const copia = structuredClone(datos);
      const r = validar(tipo, version, datos);
      expect(r.ok && r.valor.datos).toEqual(copia);
      expect(datos).toEqual(copia);
      expect(datos).not.toHaveProperty('origen');
      expect(datos).not.toHaveProperty('pedidoId');
    }
  });

  it('acepta las dos juntas y las conserva', () => {
    const r = validar(tipo, version, { ...base, ...CLAVES });
    expect(r.ok && r.valor.datos).toEqual({ ...base, ...CLAVES });
  });

  it.each([
    ['solo origen', { origen: 'whatsapp' }],
    ['solo pedidoId', { pedidoId: 'pd1' }],
    ['origen desconocido', { origen: 'web', pedidoId: 'pd1' }],
    ['origen nulo', { origen: null, pedidoId: 'pd1' }],
    ['pedidoId vacío', { origen: 'whatsapp', pedidoId: ' ' }],
    ['pedidoId numérico', { origen: 'whatsapp', pedidoId: 1 }],
  ])('rechaza %s', (_nombre, claves) => {
    expect(validar(tipo, version, { ...base, ...claves }).ok).toBe(false);
  });
});

describe('conversión a v2 de un evento con origen', () => {
  const comercial = COMERCIAL_LEGADO_TRES_MONEDAS;

  it.each([
    ['venta.confirmada', fixturesVentaConfirmadaV1.validos[0]],
    ['venta.anulada', fixturesVentaAnuladaV1.validos[0]],
  ])('%s: la normalización conserva las claves y el resultado es coherente', (tipo, datos) => {
    const v1 = sobre(tipo, 1, { ...datos, ...CLAVES });
    const r = normalizarEventoAV2(v1, { comercial });
    expect(r.ok && r.valor.datos).toMatchObject(CLAVES);
    expect(r.ok && validar(tipo, 2, r.valor.datos).ok).toBe(true);
    expect(coherenteConComercial(v1, comercial).ok).toBe(true);
  });

  it.each([
    ['venta.confirmada', fixturesVentaConfirmadaV1.validos[0]],
    ['venta.anulada', fixturesVentaAnuladaV1.validos[0]],
  ])('%s: sin las claves la normalización no las agrega', (tipo, datos) => {
    const r = normalizarEventoAV2(sobre(tipo, 1, datos), { comercial });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.valor.datos).not.toHaveProperty('origen');
    expect(r.valor.datos).not.toHaveProperty('pedidoId');
  });
});
