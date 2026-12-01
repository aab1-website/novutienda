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
    expect(quienFue({ por: 'u-sup', rol: 'sup' }, usuarios)).toBe('ana@ejemplo.test (sup)');
    expect(quienFue({ por: 'u-otro', rol: 'adm' }, usuarios)).toBe('u-otro (adm)');
  });
  it('el CSV usa el mismo texto en la columna Usuario', () => {
    const m = { id: 'm1', operacionId: 'o', series: [], tipo: 'venta', productoId: 'p', ubicacionId: 'tienda', delta: -1, saldoUbicacion: 0, por: 'sistema-pedidos', rol: 'sup', fecha: '2026-11-04T10:00:00Z' };
    const fila = filasCsvMovimientos([m as never], [], [])[0] ?? [];
    expect(fila).toContain('NovuChat (WhatsApp)');
  });
});
