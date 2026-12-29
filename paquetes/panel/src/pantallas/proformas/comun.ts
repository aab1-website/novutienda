import type { CuentaCobro, MonedaProforma, VarianteProforma } from '../../api/tipos.js';
import { formatearMonto } from '../../util/dinero.js';
import { fechaLocal } from '../../util/rango.js';

export const NOMBRE_MONEDA: Readonly<Record<MonedaProforma, string>> = { BOB: 'Bolivianos', ARS: 'Pesos argentinos', USD: 'Dólares' };

/** En dólares hay un precio por país: se nombra cuál. */
export const nombreVariante = (v: Pick<VarianteProforma, 'moneda' | 'nombreMercado'>): string => (v.moneda === 'USD' ? `${NOMBRE_MONEDA.USD} (${v.nombreMercado})` : NOMBRE_MONEDA[v.moneda]);

export const AVISO_NO_RESERVA = 'Una cotización no aparta productos ni descuenta existencias.';

/** «2026-11-04» a «04/11/2026»; otro texto se muestra igual. */
export function fechaCorta(f: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f);
  return m === null ? f : `${m[3] ?? ''}/${m[2] ?? ''}/${m[1] ?? ''}`;
}

/** El último día de validez ya pasó (en la zona horaria del negocio). */
export const estaVencida = (validaHasta: string): boolean => validaHasta < fechaLocal(Date.now());

/** Cómo se reconoce una cuenta al elegirla: titular, banco y los últimos caracteres del número. */
export const textoCuenta = (c: CuentaCobro): string => `${c.titular} · ${c.banco} · ${NOMBRE_MONEDA[c.moneda]} · terminada en ${c.numero.slice(-4)}`;

export const porcentajeDe = (bp: number): string => String(bp / 100).replace('.', ',');

/** Aviso interno de que el administrador cambió el precio; el PDF no lo lleva. */
export const textoPrecioLista = (lista: number | null, moneda: MonedaProforma): string => `Precio cambiado por el administrador · ${lista === null ? 'sin precio de lista' : `Lista: ${formatearMonto(lista, moneda)}`}`;
