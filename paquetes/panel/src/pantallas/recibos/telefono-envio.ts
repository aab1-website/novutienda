/**
 * Teléfono que se escribe al preparar el WhatsApp de un recibo sin teléfono. Misma regla que el de la venta
 * (`pantallas/pos/telefono.ts`: de 6 a 15 dígitos, formato libre). Está aquí y no importado de pos porque un
 * módulo no importa la interfaz de otro; cuando esa regla pase a `src/util/` (Central), las dos copias se unen.
 */
export const MENSAJE_TELEFONO_ENVIO = 'El teléfono debe tener de 6 a 15 dígitos.';

/** Vacío es válido (se avisa aparte que falta). Solo dígitos, espacios, guiones, paréntesis y un «+» inicial. */
export function telefonoEnvioValido(texto: string): boolean {
  const t = texto.trim();
  if (t === '') return true;
  if (!/^\+?[\d\s\-()]+$/u.test(t)) return false;
  const digitos = t.replace(/\D/gu, '').length;
  return digitos >= 6 && digitos <= 15;
}
