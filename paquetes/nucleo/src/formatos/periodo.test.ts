import { describe, expect, it } from 'vitest';
import {
  esFechaCivil, fechaEnZona, inicioDelDia, lunesDe, periodoAnterior, rangoDe, resolverPeriodo, validarRangoPeriodo, zonaPrincipal,
  type Periodo, type PedidoPeriodo,
} from './periodo.js';

const LP = 'America/La_Paz'; // UTC-4, sin horario de verano
const BA = 'America/Argentina/Buenos_Aires'; // UTC-3
const NY = 'America/New_York'; // con horario de verano: prueba de que no hay desfase fijo

const resolver = (p: PedidoPeriodo): Periodo => {
  const r = resolverPeriodo(p);
  if (!r.ok) throw new Error(r.error);
  return r.valor;
};

describe('fechaEnZona', () => {
  it('cerca de la medianoche, el día depende de la zona', () => {
    const ms = Date.UTC(2026, 10, 30, 3, 30); // 30/11 03:30 UTC
    expect(fechaEnZona(ms, LP)).toBe('2026-11-29'); // 23:30 del 29
    expect(fechaEnZona(ms, BA)).toBe('2026-11-30'); // 00:30 del 30
  });
});

describe('inicioDelDia', () => {
  it('00:00 local en La Paz y Buenos Aires', () => {
    expect(new Date(inicioDelDia('2026-11-29', LP)).toISOString()).toBe('2026-11-29T04:00:00.000Z');
    expect(new Date(inicioDelDia('2026-11-29', BA)).toISOString()).toBe('2026-11-29T03:00:00.000Z');
  });
  it('si la medianoche local no existe, el día empieza en el salto (Chile, 06/09/2026)', () => {
    const ms = inicioDelDia('2026-09-06', 'America/Santiago');
    expect(new Date(ms).toISOString()).toBe('2026-09-06T04:00:00.000Z');
    expect(fechaEnZona(ms, 'America/Santiago')).toBe('2026-09-06');
    expect(fechaEnZona(ms - 1, 'America/Santiago')).toBe('2026-09-05');
  });
  it('respeta el horario de verano (sin desfase fijo)', () => {
    expect(new Date(inicioDelDia('2026-01-15', NY)).toISOString()).toBe('2026-01-15T05:00:00.000Z');
    expect(new Date(inicioDelDia('2026-07-15', NY)).toISOString()).toBe('2026-07-15T04:00:00.000Z');
  });
});

describe('resolverPeriodo', () => {
  // Domingo 29/11/2026, 10:00 en La Paz.
  const ahora = Date.UTC(2026, 10, 29, 14, 0);

  it('hoy: día civil completo, semiabierto', () => {
    const p = resolver({ tipo: 'hoy', ahoraMs: ahora, zona: LP });
    expect(p).toMatchObject({ fechaDesde: '2026-11-29', fechaHasta: '2026-11-29', desde: '2026-11-29T04:00:00.000Z', hasta: '2026-11-30T04:00:00.000Z' });
    expect(p.hastaMs - p.desdeMs).toBe(86_400_000);
  });
  it('ayer', () => {
    expect(resolver({ tipo: 'ayer', ahoraMs: ahora, zona: LP })).toMatchObject({ fechaDesde: '2026-11-28', fechaHasta: '2026-11-28' });
  });
  it('semana: de lunes a hoy (D6); un domingo abarca 7 días', () => {
    expect(resolver({ tipo: 'semana', ahoraMs: ahora, zona: LP })).toMatchObject({ fechaDesde: '2026-11-23', fechaHasta: '2026-11-29' });
  });
  it('semana: un lunes abarca solo el lunes', () => {
    const lunes = Date.UTC(2026, 10, 30, 14, 0);
    expect(resolver({ tipo: 'semana', ahoraMs: lunes, zona: LP })).toMatchObject({ fechaDesde: '2026-11-30', fechaHasta: '2026-11-30' });
  });
  it('mes: del 1 a hoy; el cambio de mes depende de la zona', () => {
    const bordeUtc = Date.UTC(2026, 11, 1, 3, 30); // 30/11 23:30 en La Paz; 01/12 00:30 en Buenos Aires
    expect(resolver({ tipo: 'mes', ahoraMs: bordeUtc, zona: LP })).toMatchObject({ fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' });
    expect(resolver({ tipo: 'mes', ahoraMs: bordeUtc, zona: BA })).toMatchObject({ fechaDesde: '2026-12-01', fechaHasta: '2026-12-01' });
  });
  it('entre fechas: ambos días incluidos y tope de 366 días', () => {
    expect(resolver({ tipo: 'entre', ahoraMs: ahora, zona: LP, desde: '2026-11-01', hasta: '2026-11-03' }))
      .toMatchObject({ desde: '2026-11-01T04:00:00.000Z', hasta: '2026-11-04T04:00:00.000Z' });
    expect(resolverPeriodo({ tipo: 'entre', ahoraMs: ahora, zona: LP, desde: '2026-11-05', hasta: '2026-11-03' }).ok).toBe(false);
    expect(resolverPeriodo({ tipo: 'entre', ahoraMs: ahora, zona: LP, desde: '2025-01-01', hasta: '2026-01-02' }).ok).toBe(false);
    expect(resolverPeriodo({ tipo: 'entre', ahoraMs: ahora, zona: LP, desde: '2026-02-30', hasta: '2026-03-01' }).ok).toBe(false);
  });
  it('falla cerrado con zona o tipo inválidos', () => {
    expect(resolverPeriodo({ tipo: 'hoy', ahoraMs: ahora, zona: 'Marte/Olimpo' }).ok).toBe(false);
    expect(resolverPeriodo({ tipo: 'siglo' as never, ahoraMs: ahora, zona: LP }).ok).toBe(false);
  });
});

describe('periodoAnterior', () => {
  const ahora = Date.UTC(2026, 10, 29, 14, 0);
  it('hoy → ayer; semana → mismos días de la semana pasada', () => {
    expect(periodoAnterior(resolver({ tipo: 'hoy', ahoraMs: ahora, zona: LP }))).toMatchObject({ fechaDesde: '2026-11-28', fechaHasta: '2026-11-28' });
    expect(periodoAnterior(resolver({ tipo: 'semana', ahoraMs: ahora, zona: LP }))).toMatchObject({ fechaDesde: '2026-11-16', fechaHasta: '2026-11-22' });
  });
  it('mes → mismos días del mes anterior, recortado al último día', () => {
    const p = resolver({ tipo: 'mes', ahoraMs: Date.UTC(2026, 2, 31, 14, 0), zona: LP }); // 1 al 31 de marzo
    expect(periodoAnterior(p)).toMatchObject({ fechaDesde: '2026-02-01', fechaHasta: '2026-02-28' });
    const enero = resolver({ tipo: 'mes', ahoraMs: Date.UTC(2026, 0, 10, 14, 0), zona: LP });
    expect(periodoAnterior(enero)).toMatchObject({ fechaDesde: '2025-12-01', fechaHasta: '2025-12-10' });
  });
  it('entre → la misma cantidad de días justo antes', () => {
    const p = resolver({ tipo: 'entre', ahoraMs: ahora, zona: LP, desde: '2026-11-10', hasta: '2026-11-12' });
    expect(periodoAnterior(p)).toMatchObject({ fechaDesde: '2026-11-07', fechaHasta: '2026-11-09' });
  });
});

describe('validarRangoPeriodo (borde del callable)', () => {
  const p = resolver({ tipo: 'semana', ahoraMs: Date.UTC(2026, 10, 29, 14, 0), zona: LP });
  it('acepta lo que arma el panel', () => {
    expect(validarRangoPeriodo(rangoDe(p))).toEqual({ ok: true, valor: { desdeMs: p.desdeMs, hastaMs: p.hastaMs, zona: LP } });
  });
  it.each([
    null, [], 'x', { desde: p.desde, hasta: p.hasta }, { ...rangoDe(p), extra: 1 }, { ...rangoDe(p), desde: p.hasta },
    { ...rangoDe(p), desde: '2026-11-23' }, { ...rangoDe(p), zona: 'UTC-4' }, { ...rangoDe(p), zona: 'america/la_paz' },
    { ...rangoDe(p), hasta: '2026-02-30T00:00:00Z', desde: '2026-02-27T00:00:00Z' }, { desde: '2024-01-01T00:00:00Z', hasta: '2026-01-01T00:00:00Z', zona: LP },
  ])('rechaza %j', (x) => {
    expect(validarRangoPeriodo(x).ok).toBe(false);
  });
});

describe('auxiliares', () => {
  it('lunesDe, esFechaCivil y zonaPrincipal', () => {
    expect(lunesDe('2026-11-29')).toBe('2026-11-23');
    expect(lunesDe('2026-11-23')).toBe('2026-11-23');
    expect(esFechaCivil('2026-02-29')).toBe(false);
    expect(esFechaCivil('2028-02-29')).toBe(true);
    expect(zonaPrincipal({ mercados: [{ zonaHoraria: BA }, { zonaHoraria: LP }] })).toBe(BA);
    expect(zonaPrincipal({ mercados: [] })).toBeUndefined();
  });
});
