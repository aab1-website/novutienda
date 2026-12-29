// Puerto del recibo de un pedido de WhatsApp (plan `docs/arquitectura/plan-recibo-pedido-whatsapp.md`, §G). Lo define Inventarios,
// lo implementa POS con tipos propios y lo une el coordinador: este módulo nunca importa POS.
import type { TransaccionIdentidad } from '@novutienda/nucleo';

export type FormaPagoPedido = 'qr' | 'transferencia' | 'efectivo';

export interface ReciboDePedido {
  readonly numero: string;
  readonly ventaId: string;
  readonly unido: boolean;
  readonly formaPago: FormaPagoPedido | 'credito' | 'mixto';
  readonly moneda: string;
  readonly totalCentavos: number;
}

export interface VentaPedido {
  readonly pedidoId: string;
  readonly items: readonly { readonly productoId: string; readonly cantidad: number }[];
  readonly formaPago: FormaPagoPedido;
  readonly moneda: string;
  readonly precios: readonly { readonly productoId: string; readonly precioCentavos: number }[];
  readonly totalCentavos: number;
  readonly cliente?: { readonly nombre?: string; readonly celular?: string };
  readonly preciosAceptados: boolean;
}

export interface VentaParecida {
  readonly ventaId: string;
  readonly numero: string;
  readonly fecha: string;
  readonly moneda: string;
  readonly totalCentavos: number;
  readonly exacta: boolean;
  readonly mismoTelefono: boolean;
  readonly items: readonly { readonly productoId: string; readonly nombre: string; readonly cantidad: number }[];
  readonly totalItems: number;
}

export type MotivoPuertoNoDisponible = 'modulo-apagado' | 'configuracion-no-soportada';
export type MotivoSinRecibo = MotivoPuertoNoDisponible | 'confirmado-sin-venta';
export type MotivoVentaNoUnible = 'inexistente' | 'anulada' | 'ya-unida' | 'no-coincide';

export interface LineaPrecioFueraDeRango {
  readonly productoId: string;
  readonly enviadoCentavos: number;
  readonly listaCentavos: number | null;
}

export interface PuertoVentaPedido {
  // Fuera de la transacción.
  disponible(tenantId: string): Promise<{ readonly ok: true } | { readonly ok: false; readonly motivo: MotivoPuertoNoDisponible }>;
  buscarParecidas(
    tenantId: string,
    consulta: {
      readonly items: VentaPedido['items'];
      readonly celular?: string;
      /** ISO 8601 UTC: solo ventas posteriores. */
      readonly despuesDe?: string;
    },
  ): Promise<{ readonly vistasHasta: string; readonly total: number; readonly parecidas: readonly VentaParecida[] }>;
  // Dentro de la transacción: `preparar*` solo lee, `aplicar*` solo escribe; `plan` es opaco.
  prepararVenta(
    tx: TransaccionIdentidad,
    tenantId: string,
    venta: VentaPedido,
  ): Promise<
    | { readonly ok: true; readonly plan: unknown; readonly recibo: ReciboDePedido }
    | { readonly ok: false; readonly error: 'precio-fuera-de-rango'; readonly lineas: readonly LineaPrecioFueraDeRango[] }
    | { readonly ok: false; readonly error: 'sin_cotizacion' | 'moneda-no-admitida' }
  >;
  aplicarVenta(
    tx: TransaccionIdentidad,
    plan: unknown,
    lineas: readonly { readonly productoId: string; readonly almacenId: string; readonly cantidad: number; readonly series: readonly string[] }[],
  ): void;
  prepararUnion(
    tx: TransaccionIdentidad,
    tenantId: string,
    union: { readonly pedidoId: string; readonly ventaId: string; readonly items: VentaPedido['items'] },
  ): Promise<
    | { readonly ok: true; readonly plan: unknown; readonly recibo: ReciboDePedido }
    | { readonly ok: false; readonly error: 'venta-no-unible'; readonly motivo: MotivoVentaNoUnible }
  >;
  aplicarUnion(tx: TransaccionIdentidad, plan: unknown): void;
  /** Para `repetida`. */
  leerRecibo(tx: TransaccionIdentidad, tenantId: string, consulta: { readonly pedidoId: string; readonly ventaUnidaId?: string }): Promise<ReciboDePedido | null>;
  /** `null` = pedido sin recibo. */
  prepararAnulacion(
    tx: TransaccionIdentidad,
    tenantId: string,
    consulta: { readonly pedidoId: string; readonly ventaUnidaId?: string },
  ): Promise<{ readonly plan: unknown; readonly recibo: { readonly numero: string; readonly unido: boolean } } | null>;
  aplicarAnulacion(tx: TransaccionIdentidad, plan: unknown): void;
}
