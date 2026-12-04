/** Qué decir cuando una lista del catálogo sale vacía: depende de por qué está vacía (los agotados no se listan, pero el catálogo sí está publicado). */

export type MotivoVacio = 'sin-publicar' | 'sin-existencias';

export const TEXTO_SIN_PUBLICAR = 'Pronto publicaremos nuestro catálogo.';
export const TEXTO_SIN_EXISTENCIAS = 'En este momento no tenemos productos disponibles en esta sección. Escríbanos por WhatsApp y le avisamos cuando lleguen.';

/** `publicados`: productos publicados del alcance (con o sin existencias); `enVenta`: los que quedan a la vista. Solo se usa con lista vacía. */
export const motivoVacio = (publicados: number, enVenta: number): MotivoVacio =>
  publicados > 0 && enVenta === 0 ? 'sin-existencias' : 'sin-publicar';

export const textoVacio = (motivo: MotivoVacio, conBoton: boolean): string =>
  motivo === 'sin-existencias' ? TEXTO_SIN_EXISTENCIAS : conBoton ? `${TEXTO_SIN_PUBLICAR} Escríbenos por WhatsApp.` : TEXTO_SIN_PUBLICAR;
