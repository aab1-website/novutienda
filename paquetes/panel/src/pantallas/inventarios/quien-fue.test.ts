import { describe, expect, it } from 'vitest';
import type { UsuarioVista } from '../../api/tipos.js';
import { filasCsvMovimientos, quienFue } from './registro.js';

const usuarios = [{ uid: 'u-sup', correo: 'ana@ejemplo.test' }] as unknown as UsuarioVista[];

describe('quienFue: autores del sistema', () => {
  it('los pedidos de WhatsApp dicen «NovuChat (WhatsApp)», sin el rol', () => {
    expect(quienFue({ por: 'sistema-pedidos', rol: 'sup' }, usuarios)).toBe('NovuChat (WhatsApp)');
  });
  it('el operador de NovuTienda dice «NovuTienda (operador)»', () => {
    expect(quienFue({ por: 'operador:script', rol: 'adm' }, [])).toBe('NovuTienda (operador)');
  });
  it('una persona del comercio sigue dando «correo (rol)», o uid y rol si no se conoce', () => {
    expect(quienFue({ por: 'u-sup', rol: 'sup' }, usuarios)).toBe('ana@ejemplo.test (Supervisor)');
    expect(quienFue({ por: 'u-otro', rol: 'adm' }, usuarios)).toBe('Otra persona (Administrador)');
  });
  it('el rol sale en palabras: Administrador, Supervisor y Vendedor', () => {
    const us = [{ uid: 'a', correo: 'adm@example.com' }, { uid: 'b', correo: 'sup@example.com' }, { uid: 'c', correo: 'ven@example.com' }] as unknown as UsuarioVista[];
    expect(quienFue({ por: 'a', rol: 'adm' }, us)).toBe('adm@example.com (Administrador)');
    expect(quienFue({ por: 'b', rol: 'sup' }, us)).toBe('sup@example.com (Supervisor)');
    expect(quienFue({ por: 'c', rol: 'caj' }, us)).toBe('ven@example.com (Vendedor)');
  });
  it('un rol desconocido sale tal cual', () => {
    expect(quienFue({ por: 'u-sup', rol: 'otro' as never }, usuarios)).toBe('ana@ejemplo.test (otro)');
  });
  it('sin correo conocido, uid y rol en palabras', () => {
    expect(quienFue({ por: 'u-x', rol: 'caj' }, [])).toBe('Otra persona (Vendedor)');
  });
  it('el CSV usa el mismo texto en la columna Usuario', () => {
    const m = { id: 'm1', operacionId: 'o', series: [], tipo: 'venta', productoId: 'p', ubicacionId: 'tienda', delta: -1, saldoUbicacion: 0, por: 'sistema-pedidos', rol: 'sup', fecha: '2026-11-04T10:00:00Z' };
    const fila = filasCsvMovimientos([m as never], [], [])[0] ?? [];
    expect(fila).toContain('NovuChat (WhatsApp)');
  });
  it('el CSV de una persona lleva el rol en palabras', () => {
    const m = { id: 'm2', operacionId: 'o', series: [], tipo: 'venta', productoId: 'p', ubicacionId: 'tienda', delta: -1, saldoUbicacion: 0, por: 'u-sup', rol: 'sup', fecha: '2026-11-04T10:00:00Z' };
    const fila = filasCsvMovimientos([m as never], [], usuarios)[0] ?? [];
    expect(fila).toContain('ana@ejemplo.test (Supervisor)');
  });
});

describe('quienFue: nunca el uid', () => {
  it('quien no se conoce sale como «Otra persona (rol)»', () => {
    expect(quienFue({ por: 'xSy5rKPWiZQipvku7FrnwaNChhA2', rol: 'sup' }, [])).toBe('Otra persona (Supervisor)');
  });
});
