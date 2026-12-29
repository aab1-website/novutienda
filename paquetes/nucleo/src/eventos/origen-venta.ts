import { opcional, texto, uno, type Campo } from './esquema.js';

/**
 * Origen de una venta que no salió de la caja, para `venta.confirmada` y `venta.anulada` (v1 y v2). Las dos claves son
 * opcionales y aditivas (una venta de caja no las lleva y su evento no cambia), pero van juntas. `origen` de los datos
 * no es el `origen` del sobre, que es el módulo emisor.
 */
export const ORIGENES_VENTA = ['whatsapp'] as const;
export type OrigenVenta = (typeof ORIGENES_VENTA)[number];

export interface OrigenPedidoVenta {
  readonly origen?: OrigenVenta;
  /** Mismas reglas que `pedidoId` de `pedido.confirmado`: texto no vacío. */
  readonly pedidoId?: string;
}

export const esquemaOrigenPedido: Readonly<Record<keyof OrigenPedidoVenta, Campo>> = {
  origen: opcional(uno(ORIGENES_VENTA)),
  pedidoId: opcional(texto),
};

export function errorOrigenPedido(d: OrigenPedidoVenta): string | null {
  return (d.origen === undefined) === (d.pedidoId === undefined) ? null : 'datos.origen y datos.pedidoId van juntos';
}
