// PR-9: garantías y series: conteo por estado y vigencia de la garantía de las vendidas.
import { describe, expect, it } from 'vitest';
import { garantiasDeSeries, type UnidadGarantia } from './api.js';

const nombres = new Map([['tv', 'Televisor']]);
const u = (serie: string, estado: string, extra: Partial<UnidadGarantia> = {}): UnidadGarantia => ({ productoId: 'tv', serie, estado, ...extra });

describe('garantiasDeSeries', () => {
  const unidades = [
    u('S1', 'disponible'), u('S2', 'disponible'), u('S3', 'merma'),
    u('V1', 'vendida', { garantiaHasta: '2026-12-31', ventaRef: { tipo: 'venta', id: 'v1' } }), // 32 días: vigente
    u('V2', 'vendida', { garantiaHasta: '2026-12-29', ventaRef: { tipo: 'pedido', id: 'p1' } }), // 30 días: por vencer
    u('V3', 'vendida', { garantiaHasta: '2026-11-29' }), // hoy: por vencer
    u('V4', 'vendida', { garantiaHasta: '2026-11-28' }), // ayer: vencida
    u('V5', 'vendida'), // sin garantía: cuenta pero no es fila
  ];
  const r = garantiasDeSeries({ unidades, nombres, hoy: '2026-11-29' });

  it('cuenta por estado', () => {
    expect(r.conteo).toEqual({ disponible: 2, vendida: 5, merma: 1 });
  });

  it('clasifica vigente, por vencer (≤ 30 días) y vencida, ordenadas por fin de garantía, con la referencia de la venta', () => {
    expect(r.filas.map((f) => [f.serie, f.estado, f.diasRestantes])).toEqual([['V4', 'vencida', -1], ['V3', 'por vencer', 0], ['V2', 'por vencer', 30], ['V1', 'vigente', 32]]);
    expect(r.filas.find((f) => f.serie === 'V2')).toMatchObject({ ventaRef: 'pedido:p1', nombre: 'Televisor' });
  });
});
