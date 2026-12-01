import type { ConfigSitio } from '../contenido/tipos.js';

/**
 * Número de WhatsApp de la página Contacto (formulario y botón «Escribir por WhatsApp»): el de atención humana si el comercio lo
 * configuró; si no, el del asistente de pedidos, como antes. El carrito y el botón flotante usan siempre `whatsappNovuchat`.
 */
export function whatsappDeContacto(config: Pick<ConfigSitio, 'whatsappNovuchat' | 'whatsappContacto'>): string | null {
  return config.whatsappContacto ?? config.whatsappNovuchat;
}

/** El pie muestra el convertidor de precios salvo que el comercio lo haya apagado (`mostrarConvertidor: false`). */
export function muestraConvertidor(config: Pick<ConfigSitio, 'mostrarConvertidor'>): boolean {
  return config.mostrarConvertidor !== false;
}
