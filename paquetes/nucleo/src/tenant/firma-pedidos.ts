/**
 * Cómo se obtiene la clave de firma de pedidos de NovuChat de un tenant (`tenants/{t}.firmaPedidos`):
 * `derivada` = HKDF del secreto maestro con el id del tenant; `heredada` (o campo ausente) = el secreto maestro, como en los
 * tenants anteriores a la derivación. Un tenant nuevo nace `derivada`.
 */
export type FirmaPedidos = 'derivada' | 'heredada';
export const FIRMAS_PEDIDOS: readonly FirmaPedidos[] = ['derivada', 'heredada'];

export const esFirmaPedidos = (x: unknown): x is FirmaPedidos => typeof x === 'string' && (FIRMAS_PEDIDOS as readonly string[]).includes(x);

/** `true` si el tenant firma con el secreto maestro: campo ausente, `heredada` o un valor desconocido (lo más estricto). */
export const firmaEsHeredada = (datos: Readonly<Record<string, unknown>> | undefined): boolean => datos?.['firmaPedidos'] !== 'derivada';
