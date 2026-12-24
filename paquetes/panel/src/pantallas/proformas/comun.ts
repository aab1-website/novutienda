import type { CuentaCobro, MonedaProforma } from '../../api/tipos.js';
import { fechaLocal } from '../../util/rango.js';

export const NOMBRE_MONEDA: Readonly<Record<MonedaProforma, string>> = { BOB: 'Bolivianos', ARS: 'Pesos argentinos' };

export const AVISO_NO_RESERVA = 'Una cotización no aparta productos ni descuenta existencias.';

/** «2026-11-04» a «04/11/2026»; otro texto se muestra igual. */
export function fechaCorta(f: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f);
  return m === null ? f : `${m[3] ?? ''}/${m[2] ?? ''}/${m[1] ?? ''}`;
}

/** El último día de validez ya pasó (en la zona horaria del negocio). */
export const estaVencida = (validaHasta: string): boolean => validaHasta < fechaLocal(Date.now());

/** Cómo se reconoce una cuenta al elegirla: titular, banco y los últimos caracteres del número. */
export const textoCuenta = (c: CuentaCobro): string => `${c.titular} · ${c.banco} · terminada en ${c.numero.slice(-4)}`;

export const porcentajeDe = (bp: number): string => String(bp / 100).replace('.', ',');
