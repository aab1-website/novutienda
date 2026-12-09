import { createHmac } from 'node:crypto';
import { esFirmaPedidos, type FirmaPedidos } from '../tenant/firma-pedidos.js';

/** Prefijo del parámetro `info` de HKDF para la clave de firma de pedidos de un tenant (versión 1 del contrato con NovuChat). */
export const INFO_PEDIDOS_V1 = 'novutienda/pedidos/v1/';

const LONGITUD_HASH = 32;

const bytes = (x: string | Uint8Array): Buffer => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x));
const hmac = (clave: Uint8Array, datos: Uint8Array): Buffer => createHmac('sha256', clave).update(datos).digest();

/**
 * HKDF con SHA-256 (RFC 5869): extrae con `salt` (vacío = una cadena de ceros del tamaño del hash) y expande a `longitud`
 * bytes (hasta 255 x 32). Función pura sobre `node:crypto`; sin estado.
 */
export function hkdfSha256(ikm: string | Uint8Array, salt: string | Uint8Array, info: string | Uint8Array, longitud: number): Buffer {
  if (!Number.isInteger(longitud) || longitud < 1 || longitud > 255 * LONGITUD_HASH) throw new Error('longitud de HKDF fuera de rango');
  const sal = bytes(salt);
  const prk = hmac(sal.length === 0 ? Buffer.alloc(LONGITUD_HASH) : sal, bytes(ikm));
  const partes: Buffer[] = [];
  let previo: Buffer = Buffer.alloc(0);
  for (let i = 1; Buffer.concat(partes).length < longitud; i += 1) {
    previo = hmac(prk, Buffer.concat([previo, bytes(info), Buffer.from([i])]));
    partes.push(previo);
  }
  return Buffer.concat(partes).subarray(0, longitud);
}

/**
 * Clave de firma de pedidos de un tenant: HKDF-SHA256(ikm = maestro en UTF-8, salt = vacío, info = `novutienda/pedidos/v1/` + tenantId,
 * 32 bytes), en hexadecimal minúscula (64 caracteres). Ese texto es el secreto HMAC tal cual (su UTF-8, no los 32 bytes).
 */
export function derivarClavePedidos(maestro: string, tenantId: string): string {
  if (maestro === '') throw new Error('secreto maestro vacío');
  if (tenantId === '') throw new Error('tenant vacío');
  return hkdfSha256(maestro, '', `${INFO_PEDIDOS_V1}${tenantId}`, LONGITUD_HASH).toString('hex');
}

/**
 * Secreto de firma que corresponde a un tenant según `tenants/{t}.firmaPedidos`: `derivada` = la clave derivada; ausente o `heredada` =
 * el maestro, como antes. Un valor desconocido devuelve `undefined` (falla cerrado: el llamador no firma ni verifica).
 */
export function clavePedidosDeTenant(maestro: string, tenantId: string, firmaPedidos: unknown): string | undefined {
  if (maestro === '') return undefined;
  if (firmaPedidos !== undefined && !esFirmaPedidos(firmaPedidos)) return undefined;
  const modo: FirmaPedidos = firmaPedidos ?? 'heredada';
  return modo === 'derivada' ? derivarClavePedidos(maestro, tenantId) : maestro;
}
