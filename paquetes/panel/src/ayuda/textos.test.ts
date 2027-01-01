import { describe, expect, it } from 'vitest';
import { PANTALLAS } from '../util/pantallas.generado.js';
import { TEXTOS_AYUDA, textoAyuda, type TextoAyuda } from './textos.js';

function cadenas(t: TextoAyuda): string[] {
  return [
    t.titulo,
    ...t.parrafos,
    ...(t.ejemplo ? [t.ejemplo] : []),
    ...(t.pasos ?? []),
    ...(t.botones ?? []).flatMap((b) => [b.nombre, b.que]),
    ...(t.siFalla ?? []).flatMap((f) => [f.problema, f.solucion]),
  ];
}

describe('textos de ayuda', () => {
  const REQUERIDAS = ['venta', 'recibos', 'proformas', 'inventario', 'mermas', 'aprobaciones', 'supervision', 'catalogo', 'usuarios', 'tipoCambio', 'configuracion', 'inicio', 'reportes', 'registro', 'respaldo'];

  const MIN_BOTONES: Record<string, number> = { respaldo: 1 };

  it('las pantallas actuales tienen su texto', () => {
    for (const id of REQUERIDAS) expect(TEXTOS_AYUDA[id], id).toBeDefined();
  });

  it('toda clave es `id` o `id/pestaña`, con id en minúsculas o camelCase', () => {
    for (const k of Object.keys(TEXTOS_AYUDA)) expect(k, k).toMatch(/^[a-z][a-zA-Z0-9]*(\/[a-z][a-zA-Z0-9-]*)?$/);
  });

  it('si la clave es una pantalla del registro, el título coincide', () => {
    for (const p of PANTALLAS) {
      if (TEXTOS_AYUDA[p.id] !== undefined) expect(TEXTOS_AYUDA[p.id]!.titulo, p.id).toBe(p.titulo);
    }
  });

  it.each(REQUERIDAS)('%s: tamaños y campos', (id) => {
    const t = TEXTOS_AYUDA[id]!;
    expect(t.parrafos.length).toBeGreaterThanOrEqual(1);
    expect(t.parrafos.length).toBeLessThanOrEqual(2);
    expect(t.ejemplo).toBeTruthy();
    expect(t.pasos?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(t.botones?.length ?? 0).toBeGreaterThanOrEqual(MIN_BOTONES[id] ?? 3);
    expect(t.siFalla?.length ?? 0).toBeGreaterThanOrEqual(2);
    for (const c of cadenas(t)) expect(c.trim()).not.toBe('');
  });

  it('es texto plano y sin jerga', () => {
    for (const [id, t] of Object.entries(TEXTOS_AYUDA)) {
      for (const c of cadenas(t)) {
        expect(c, id).not.toMatch(/[<>]|\*\*/);
        expect(c, id).not.toMatch(/servidor|tenant|módulo|token|callable/i);
      }
    }
  });

  it('recibos: ante un problema de teléfono solo pide acciones que existen', () => {
    const soluciones = (TEXTOS_AYUDA['recibos']?.siFalla ?? []).map((f) => f.solucion);
    expect(soluciones).toContain('Pida el número al cliente, escríbalo en «Teléfono del cliente» y pulse de nuevo «Preparar WhatsApp». No queda guardado en la venta.');
    expect(soluciones).toContain('Si lo escribió en «Teléfono del cliente», corríjalo y vuelva a pulsar «Preparar WhatsApp». Si quedó guardado con la venta, no se puede cambiar: imprima el recibo.');
  });

  it('textoAyuda devuelve undefined para un id desconocido', () => {
    expect(textoAyuda('no-existe')).toBeUndefined();
    expect(textoAyuda('toString')).toBeUndefined();
    expect(textoAyuda('venta')).toBe(TEXTOS_AYUDA['venta']);
  });

  it('una pestaña sin texto propio cae al de su pantalla', () => {
    expect(textoAyuda('venta/cierre')).toBe(TEXTOS_AYUDA['venta']);
    expect(textoAyuda('no-existe/cierre')).toBeUndefined();
  });
});
