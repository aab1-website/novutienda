import { esTenantIdValido } from '@novutienda/nucleo';
import { ErrorProforma } from './errores.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** El identificador lo genera quien cotiza (UUID): es la clave de idempotencia y el id del documento. */
export function exigirProformaId(x: unknown): string {
  if (typeof x !== 'string' || !UUID.test(x)) throw new ErrorProforma('entrada-invalida', 'El identificador de la cotización no es válido');
  return x.toLowerCase();
}

function base(tenantId: string): string {
  if (!esTenantIdValido(tenantId)) throw new ErrorProforma('entrada-invalida', 'tenantId inválido');
  return `tenants/${tenantId}`;
}

export const rutaProformas = (tenantId: string): string => `${base(tenantId)}/proformas`;
export const rutaProforma = (tenantId: string, proformaId: string): string => `${rutaProformas(tenantId)}/${exigirProformaId(proformaId)}`;
export const rutaCuentas = (tenantId: string): string => `${base(tenantId)}/proformas_config/cuentas`;
export const rutaContador = (tenantId: string): string => `${base(tenantId)}/proformas_config/contador`;
