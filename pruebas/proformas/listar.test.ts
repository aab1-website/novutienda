import { listarProformas, MAX_CANDIDATOS, type LecturaProformas, type Proforma } from '@novutienda/proformas';
import { describe, expect, it } from 'vitest';
import { caj, sup, T, T2, UUID } from '../integracion/entorno.js';

const una = (n: number, extra: object = {}): Proforma => ({
  proformaId: UUID(n), tenantId: T, numero: n, fecha: `2026-11-${String(((n - 1) % 28) + 1).padStart(2, '0')}`, validaHasta: '2026-12-01', moneda: 'BOB', total: n * 100,
  cliente: { nombre: n % 2 === 0 ? 'José Pérez Ficticio' : 'Ana Inventada' }, ejecutivo: { nombre: 'Ejecutiva' },
  cuenta: { id: 'c', titular: 'TITULAR-RESERVADO', banco: 'B', numero: 'NUMERO-RESERVADO', moneda: 'BOB' }, ...extra,
}) as unknown as Proforma;
const fuente = (docs: readonly Proforma[]): LecturaProformas => ({
  consultar: (_t, f, limite) => Promise.resolve([...docs].sort((a, b) => b.numero - a.numero).filter((p) => f.antesDe === undefined || p.numero < f.antesDe).slice(0, limite)),
});

describe('histórico', () => {
  const docs = Array.from({ length: 5 }, (_v, i) => una(i + 1));
  it('pagina de la más nueva a la más vieja sin repetir ni saltar', async () => {
    const vistos: number[] = [];
    let antesDe: number | undefined;
    for (let i = 0; i < 5; i += 1) {
      const r = await listarProformas(fuente(docs), T, sup, { limite: 2, ...(antesDe !== undefined ? { antesDe } : {}) });
      vistos.push(...r.proformas.map((p) => p.numero));
      antesDe = r.siguiente;
      if (antesDe === undefined) break;
    }
    expect(vistos).toEqual([5, 4, 3, 2, 1]);
  });
  it('filtra por cliente sin tildes ni mayúsculas, por número y por fechas', async () => {
    const numeros = async (c: object): Promise<number[]> => (await listarProformas(fuente(docs), T, sup, c)).proformas.map((p) => p.numero);
    expect(await numeros({ cliente: 'JOSE perez' })).toEqual([4, 2]);
    expect(await numeros({ numero: 3 })).toEqual([3]);
    expect(await numeros({ desde: '2026-11-02', hasta: '2026-11-04' })).toEqual([4, 3, 2]);
  });
  it('no entrega datos bancarios ni documentos de otro comercio', async () => {
    const r = await listarProformas(fuente([...docs, una(6, { tenantId: T2 })]), T, sup, {});
    expect(r.proformas).toHaveLength(5);
    expect(JSON.stringify(r)).not.toContain('RESERVADO');
  });
  it('avisa cuando la búsqueda llegó al máximo de documentos', async () => {
    const muchos = Array.from({ length: MAX_CANDIDATOS + 1 }, (_v, i) => una(i + 1));
    expect((await listarProformas(fuente(muchos), T, sup, { cliente: 'nadie' })).recortado).toBe(true);
    expect((await listarProformas(fuente(muchos), T, sup, {})).recortado).toBe(false);
  });
  it('rechaza al vendedor y las consultas inválidas', async () => {
    await expect(listarProformas(fuente(docs), T, caj, {})).rejects.toMatchObject({ codigo: 'no-autorizado' });
    for (const c of [{ desde: '2026-13-01' }, { desde: '2026-11-05', hasta: '2026-11-04' }, { limite: 0 }]) await expect(listarProformas(fuente(docs), T, sup, c)).rejects.toMatchObject({ codigo: 'entrada-invalida' });
  });
});
