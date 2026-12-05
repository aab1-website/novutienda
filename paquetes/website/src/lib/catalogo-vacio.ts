/** Qué decir cuando una lista del catálogo sale vacía: depende de por qué está vacía (los agotados no se listan, pero el catálogo sí está publicado). */

export type MotivoVacio = 'sin-publicar' | 'sin-existencias';

export const TEXTO_SIN_PUBLICAR = 'Pronto publicaremos nuestro catálogo.';
const TEXTO_SIN_DISPONIBLES = 'En este momento no tenemos productos disponibles en esta sección.';
/** Con botón de WhatsApp a la vista. */
export const TEXTO_SIN_EXISTENCIAS = `${TEXTO_SIN_DISPONIBLES} Escríbenos por WhatsApp y te avisamos cuando lleguen.`;
/** Sin botón en el bloque (portada o sin WhatsApp configurado): no invita a un enlace que no está. */
export const TEXTO_SIN_EXISTENCIAS_SIN_BOTON = `${TEXTO_SIN_DISPONIBLES} Vuelve pronto: estamos esperando mercadería.`;

/** `publicados`: productos publicados del alcance (con o sin existencias); `enVenta`: los que quedan a la vista. Solo se usa con lista vacía. */
export const motivoVacio = (publicados: number, enVenta: number): MotivoVacio =>
  publicados > 0 && enVenta === 0 ? 'sin-existencias' : 'sin-publicar';

export const textoVacio = (motivo: MotivoVacio, conBoton: boolean): string =>
  motivo === 'sin-existencias' ? (conBoton ? TEXTO_SIN_EXISTENCIAS : TEXTO_SIN_EXISTENCIAS_SIN_BOTON) : conBoton ? `${TEXTO_SIN_PUBLICAR} Escríbenos por WhatsApp.` : TEXTO_SIN_PUBLICAR;
