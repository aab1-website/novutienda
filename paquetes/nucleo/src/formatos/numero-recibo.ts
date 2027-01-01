/** Número de recibo como se imprime: serie, guion y seis dígitos (A-000006). */
export const numeroDeRecibo = (serie: string, n: number): string => `${serie}-${String(n).padStart(6, '0')}`;

/** Formas con que una persona busca un recibo: «A-000006», «A6», «A-6» y «6». */
export function aliasRecibo(serie: string, n: number): string[] {
  return [numeroDeRecibo(serie, n), `${serie}${n}`, `${serie}-${n}`, String(n)];
}

/**
 * Interpreta «A6», «a-6», «A-000006», «B2-6» o «6»; la serie (hasta 6 letras o dígitos, como en la configuración del POS) sale en
 * mayúsculas. Con guion la serie admite dígitos; sin guion solo letras («B26» es la serie B, número 26). `null` si no es un número de recibo.
 */
export function interpretarNumeroRecibo(texto: string): { serie?: string; numero: number } | null {
  if (texto.length > 30) return null;
  const m = /^(?:([A-Za-z0-9]{1,6})\s*-\s*|([A-Za-z]{1,6})\s*)?(\d{1,9})$/.exec(texto.trim());
  if (!m) return null;
  const serie = m[1] ?? m[2];
  const numero = Number(m[3]);
  if (!Number.isSafeInteger(numero) || numero < 1) return null;
  return serie ? { serie: serie.toUpperCase(), numero } : { numero };
}
