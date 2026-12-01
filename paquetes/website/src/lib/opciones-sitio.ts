import type { ConfigSitio } from '../contenido/tipos.js';

/**
 * Número de WhatsApp de la página Contacto (formulario y botón «Escribir por WhatsApp») y del enlace «Escribir por WhatsApp» de
 * «Contacto directo» en el pie: el de atención humana si el comercio lo configuró; si no, el del asistente de pedidos, como antes.
 * El carrito, el botón flotante y la portada usan siempre `whatsappNovuchat`.
 */
export function whatsappDeContacto(config: Pick<ConfigSitio, 'whatsappNovuchat' | 'whatsappContacto'>): string | null {
  return config.whatsappContacto ?? config.whatsappNovuchat;
}

/** El pie muestra el convertidor de precios salvo que el comercio lo haya apagado (`mostrarConvertidor: false`). */
export function muestraConvertidor(config: Pick<ConfigSitio, 'mostrarConvertidor'>): boolean {
  return config.mostrarConvertidor !== false;
}
