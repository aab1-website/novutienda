import type { Rol } from '@novutienda/nucleo';
import { ErrorProforma } from './errores.js';
import type { ActorProforma } from './tipos.js';

export const invalida = (m: string): ErrorProforma => new ErrorProforma('entrada-invalida', m);

/** Caracteres de control (también saltos de línea): los textos de una cotización van en una línea. */
const conControl = (t: string): boolean => [...t].some((c) => { const n = c.codePointAt(0) ?? 0; return n < 0x20 || (n >= 0x7f && n <= 0x9f); });

/** Texto de una línea, recortado; vacío o ausente = `undefined`. El error nombra el campo, nunca el valor. */
export function textoOpcional(x: unknown, campo: string, max: number): string | undefined {
  if (x === undefined) return undefined;
  if (typeof x !== 'string') throw invalida(`${campo} debe ser texto`);
  const t = x.trim();
  if (t === '') return undefined;
  if (t.length > max) throw invalida(`${campo} admite hasta ${String(max)} caracteres`);
  if (conControl(t)) throw invalida(`${campo} no admite saltos de línea ni caracteres de control`);
  return t;
}

export function textoObligatorio(x: unknown, campo: string, max: number): string {
  const t = textoOpcional(x, campo, max);
  if (t === undefined) throw invalida(`${campo}: complete este dato`);
  return t;
}

const CORREO = /^[^\s@]{1,64}@[^\s@]{1,185}\.[^\s@]{2,}$/;
export function correoOpcional(x: unknown, campo: string): string | undefined {
  const t = textoOpcional(x, campo, 254);
  if (t !== undefined && !CORREO.test(t)) throw invalida(`${campo} no tiene la forma de un correo`);
  return t;
}

const TELEFONO = /^\+?[\d\s\-()]{6,30}$/;
export function telefonoOpcional(x: unknown, campo: string): string | undefined {
  const t = textoOpcional(x, campo, 30);
  if (t !== undefined && !TELEFONO.test(t)) throw invalida(`${campo} solo admite números, espacios, guiones, paréntesis y un «+» inicial`);
  return t;
}

/** Defensa en profundidad: el borde ya filtró el rol con el manifiesto. */
export function exigirRol(actor: ActorProforma, roles: readonly Rol[]): void {
  if (typeof actor.uid !== 'string' || actor.uid === '' || !roles.includes(actor.rol)) throw new ErrorProforma('no-autorizado', 'Su rol no permite esta acción');
}
