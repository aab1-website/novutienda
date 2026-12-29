import type { CopiaCotizacion, Rol } from '@novutienda/nucleo';

/**
 * Monedas en que se cotiza (pedidos de Andres del 23 y del 29/12/2026). BOB y ARS se ofrecen si el comercio vende en ellas; USD, en
 * cada mercado que guarda su precio base en dólares, y usa ese precio sin tipo de cambio.
 */
export const MONEDAS_PROFORMA = ['BOB', 'ARS', 'USD'] as const;
export type MonedaProforma = (typeof MONEDAS_PROFORMA)[number];

/** Moneda y mercado que se pueden elegir juntos: el dólar de Bolivia y el de Argentina son precios distintos. */
export interface VarianteProforma {
  readonly moneda: MonedaProforma;
  readonly mercado: string;
  readonly nombreMercado: string;
  /** Monedas de las cuentas que sirven para cobrarla: la suya primero y, en USD, también la del país. */
  readonly monedasCuenta: readonly MonedaProforma[];
}

/** Cuenta de cobro que el administrador carga en Configuración y se muestra en la cotización. */
export interface CuentaCobro {
  readonly id: string;
  readonly titular: string;
  readonly banco: string;
  /** Número de cuenta, CBU, CVU o alias. */
  readonly numero: string;
  readonly moneda: MonedaProforma;
  readonly activa: boolean;
}

/** Descuento pedido: porcentaje en puntos básicos (500 = 5 %) o monto en centavos. Va sobre la suma de productos, no sobre el envío. */
export type DescuentoPedido =
  | { readonly tipo: 'porcentaje'; readonly bp: number }
  | { readonly tipo: 'monto'; readonly monto: number };

export interface LineaPedida {
  readonly productoId: string;
  readonly cantidad: number;
  /** Texto libre; sin él, «Unidad» (el producto no guarda unidad de medida). */
  readonly unidad?: string;
  /** Precio que el administrador escribe en lugar del de lista (centavos de la moneda). Otro rol no puede mandarlo. */
  readonly precioUnitario?: number;
}

/** Lo que hace falta para calcular los importes. Los precios los pone el servidor, salvo los que cambie el administrador. */
export interface PedidoCalculo {
  readonly moneda: MonedaProforma;
  /** Obligatorio en USD. Ausente en BOB o ARS: el primer mercado que vende en esa moneda. */
  readonly mercado?: string;
  readonly lineas: readonly LineaPedida[];
  readonly descuento?: DescuentoPedido;
  /** Centavos; ausente = sin envío. */
  readonly envio?: number;
}

export interface ClienteProforma {
  readonly nombre: string;
  readonly telefono?: string;
  readonly correo?: string;
}

export interface EjecutivoProforma {
  readonly nombre: string;
  readonly celular?: string;
  readonly correo?: string;
}

export interface EntregaProforma {
  /** aaaa-mm-dd */
  readonly fecha?: string;
  readonly lugar?: string;
}

export interface PedidoProforma extends PedidoCalculo {
  /** UUID que genera quien cotiza: un reintento con el mismo devuelve la misma cotización. */
  readonly requestId: string;
  /** Total que vio quien cotiza (centavos). Si el recalculado difiere (cambió un precio o el tipo de cambio), no se emite. */
  readonly totalVisto?: number;
  readonly validezDias: number;
  readonly cuentaId: string;
  readonly cliente: ClienteProforma;
  readonly ejecutivo: EjecutivoProforma;
  readonly entrega?: EntregaProforma;
}

export interface LineaProforma {
  readonly productoId: string;
  /** Código del producto (SKU) al emitir. */
  readonly codigo?: string;
  readonly nombre: string;
  readonly unidad: string;
  readonly cantidad: number;
  readonly precioUnitario: number;
  /** Solo si el administrador cambió el precio: el que correspondía, o `null` si el producto no tenía. No sale en el PDF. */
  readonly precioLista?: number | null;
  readonly total: number;
}

export interface DescuentoAplicado {
  readonly tipo: 'porcentaje' | 'monto';
  /** Puntos básicos; solo si el descuento se pidió en porcentaje. */
  readonly bp?: number;
  /** Centavos descontados. */
  readonly monto: number;
}

/** Importes calculados por el servidor, en centavos enteros de `moneda`. */
export interface CalculoProforma {
  readonly mercado: string;
  readonly moneda: MonedaProforma;
  /** Tipo de cambio usado; `null` si el mercado no lo necesita. */
  readonly cotizacion: CopiaCotizacion<string> | null;
  readonly lineas: readonly LineaProforma[];
  readonly subtotal: number;
  readonly descuento?: DescuentoAplicado;
  readonly envio?: number;
  readonly total: number;
}

export interface NegocioProforma {
  readonly nombre: string;
  readonly direccion?: string;
  readonly telefono?: string;
  readonly nit?: string;
}

/** Cotización emitida: `tenants/{t}/proformas/{proformaId}`. Inmutable: es una copia congelada de todo lo que muestra. */
export interface Proforma extends CalculoProforma {
  readonly proformaId: string;
  readonly tenantId: string;
  /** Correlativo del comercio (1, 2, 3…). */
  readonly numero: number;
  /** Fecha de emisión aaaa-mm-dd, en la zona horaria del mercado. */
  readonly fecha: string;
  readonly emitidaEnMs: number;
  readonly validezDias: number;
  /** Último día de validez, aaaa-mm-dd. */
  readonly validaHasta: string;
  readonly entrega?: EntregaProforma;
  readonly cliente: ClienteProforma;
  readonly ejecutivo: EjecutivoProforma;
  readonly negocio: NegocioProforma;
  readonly cuenta: Omit<CuentaCobro, 'activa'>;
  readonly emisor: { readonly uid: string; readonly rol: Rol };
}

/** Fila del histórico: sin datos bancarios. */
export interface ResumenProforma {
  readonly proformaId: string;
  readonly numero: number;
  readonly fecha: string;
  readonly validaHasta: string;
  readonly cliente: string;
  readonly ejecutivo: string;
  readonly moneda: MonedaProforma;
  readonly total: number;
}

export interface ActorProforma {
  readonly uid: string;
  readonly rol: Rol;
}

/** Imagen ya preparada para el PDF: JPEG RGB sobre fondo blanco. */
export interface LogoPdf {
  readonly jpeg: Uint8Array;
  readonly ancho: number;
  readonly alto: number;
}
