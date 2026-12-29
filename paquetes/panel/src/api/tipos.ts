// Tipos del contrato del panel. Se re-declaran (no se importan de los módulos) para que el panel no dependa de su
// código: cada tipo copia la forma serializable que devuelve la función pública del módulo indicado. Los montos son
// centavos enteros, igual que en el POS. Las fechas viajan como milisegundos (`...Ms`) o texto ISO, como en el módulo.
import type { CodigoCausaSitio, CopiaCotizacion, EtapaFallaSitio, RangoPeriodo, Rol, TextosInstitucionales } from '@novutienda/nucleo';

export type { CodigoCausaSitio, CopiaCotizacion, EtapaFallaSitio, Rol };

// ---------------------------------------------------------------------------------------------------------------------
// POS (docs/modulos/pos.md; paquetes/pos/src/tipos.ts)
// ---------------------------------------------------------------------------------------------------------------------

export type MedioPago = 'efectivo' | 'qr' | 'transferencia' | 'credito';
export const MEDIOS_PAGO: readonly MedioPago[] = ['efectivo', 'qr', 'transferencia', 'credito'];
export type UbicacionId = 'tienda' | 'deposito-1' | 'deposito-2';
export const UBICACIONES: readonly UbicacionId[] = ['tienda', 'deposito-1', 'deposito-2'];

export type MontosPorMoneda = Readonly<Partial<Record<string, number>>>;

export interface TotalesMoneda {
  readonly efectivo: number;
  readonly qr: number;
  readonly transferencia: number;
  readonly credito: number;
  readonly ingresos: number;
  readonly egresos: number;
}
export type TotalesTurno = Readonly<Partial<Record<string, TotalesMoneda>>>;
export type EstadoTurno = 'abierto' | 'cerrado' | 'cerrado_forzado';

export interface TurnoPos {
  readonly turnoId: string;
  readonly cajaId: string;
  readonly cajeroUid: string;
  readonly estado: EstadoTurno;
  readonly apertura: MontosPorMoneda;
  readonly totales: TotalesTurno;
  readonly abiertoEnMs: number;
  readonly cerradoEnMs?: number;
  readonly cerradoPor?: string;
  readonly motivoCierre?: string;
  readonly contado?: MontosPorMoneda;
  readonly esperado?: MontosPorMoneda;
  readonly diferencia?: MontosPorMoneda;
  /** Solo si se usó algún carrito guardado en el turno: ids de los abiertos. */
  readonly carritosAbiertos?: readonly string[];
}

export interface LineaVenta {
  readonly productoId: string;
  readonly nombre: string;
  readonly cantidad: number;
  readonly precioUnitario: number;
  readonly almacenId: string;
  readonly series: readonly string[];
  readonly garantiaMeses?: number;
}

export interface PagoVentaPos {
  readonly medio: MedioPago;
  readonly moneda: string;
  readonly monto: number;
  readonly cambio?: number;
  readonly referencia?: string;
  readonly registradoPor?: string;
}

export interface VentaPos {
  readonly ventaId: string;
  readonly turnoId: string;
  readonly cajaId: string;
  readonly cajeroUid: string;
  readonly carritoId?: string;
  readonly estado: 'confirmada' | 'anulada';
  readonly moneda: string;
  readonly mercado: string;
  readonly cotizacion: CopiaCotizacion<string> | null;
  readonly lineas: readonly LineaVenta[];
  readonly subtotal: number;
  readonly descuento?: { readonly monto: number; readonly motivo: string; readonly aprobadoPor?: string; readonly aprobacionId?: string };
  readonly total: number;
  readonly pagos: readonly PagoVentaPos[];
  readonly cliente?: { readonly nombre: string; readonly telefono?: string };
  /** Venta nacida de un pedido de WhatsApp (van juntos): sin turno ni caja. */
  readonly origen?: 'whatsapp';
  readonly pedidoId?: string;
  /** Venta de caja a la que se unió un pedido de WhatsApp. */
  readonly pedidoUnido?: { readonly pedidoId: string; readonly enMs: number };
  readonly serie: string;
  readonly receiptNo: number;
  readonly creadoEnMs: number;
  readonly solicitudAnulacion?: { readonly por: string; readonly motivo: string; readonly enMs: number };
  readonly rechazoAnulacion?: { readonly por: string; readonly motivo: string; readonly enMs: number; readonly solicitadoPor: string; readonly motivoSolicitud: string };
}

export interface LineaCarrito {
  readonly productoId: string;
  readonly cantidad: number;
  readonly almacenId?: string;
  readonly series?: readonly string[];
  readonly precioMostrado?: number;
}

export interface Carrito {
  readonly mercado: string;
  readonly moneda: CodigoMoneda;
  readonly lineas: readonly LineaCarrito[];
  readonly descuento?: { readonly monto: number; readonly motivo: string };
  readonly cliente?: { readonly nombre: string; readonly telefono?: string };
  readonly totalMostrado?: number;
}

/** Pago que envía el cliente (campos que `validarPagos` admite). */
export interface PagoEntrada {
  readonly medio: MedioPago;
  readonly moneda: string;
  readonly monto: number;
  readonly cambio?: number;
  readonly referencia?: string;
}

export interface ResultadoVenta {
  readonly venta: VentaPos;
  readonly repetida: boolean;
}

export type TipoAprobacion = 'descuento' | 'credito';
export type EstadoAprobacion = 'pendiente' | 'aprobada' | 'rechazada' | 'usada';

export interface AprobacionPos {
  readonly aprobacionId: string;
  readonly tipo: TipoAprobacion;
  readonly estado: EstadoAprobacion;
  readonly moneda: string;
  readonly monto: number;
  readonly motivo: string;
  readonly deudor?: string;
  readonly solicitadoPor: string;
  readonly solicitadoEnMs: number;
  readonly aprobadoPor?: string;
  readonly aprobadoRol?: string;
  readonly motivoRechazo?: string | undefined;
}

export interface SolicitudAprobacion {
  readonly tipo: TipoAprobacion;
  readonly moneda: CodigoMoneda;
  readonly monto: number;
  readonly motivo: string;
  readonly deudor?: string;
  /** Carrito guardado al que sirve la aprobación (solo se puede usar al cobrar ese carrito). */
  readonly carritoId?: string;
}

export type EstadoCarritoGuardado = 'abierto' | 'cerrado' | 'cancelado';

/** Lo que el cajero armó en un carrito guardado. No guarda precios: se recalculan al cobrar. */
export interface ContenidoCarritoGuardado {
  readonly mercadoId: string;
  readonly moneda: string;
  readonly lineas: readonly { readonly productoId: string; readonly almacenId: string; readonly cantidad: number; readonly series: readonly string[] }[];
  readonly descuento?: { readonly monto: number; readonly motivo: string };
  readonly cliente?: { readonly nombre: string; readonly telefono?: string };
  readonly aprobacionDescuentoId?: string;
  readonly solicitudDescuentoId?: string;
  readonly solicitudCreditoId?: string;
}

/** Carrito guardado en el servidor (venta en espera). `version` se envía al guardar y al cobrar; `requestId` será el id de la venta. */
export interface CarritoGuardado {
  readonly carritoId: string;
  readonly turnoId: string;
  readonly cajeroUid: string;
  readonly estado: EstadoCarritoGuardado;
  readonly etiqueta: string;
  readonly version: number;
  readonly requestId: string;
  readonly contenido?: ContenidoCarritoGuardado;
  readonly creadoEnMs: number;
  readonly actualizadoEnMs: number;
  readonly cerradoEnMs?: number;
  readonly ventaId?: string;
  readonly motivoCancelacion?: string;
  readonly canceladoPor?: string;
}

/** Resumen de un carrito abierto para supervisión: sin cliente, teléfono ni series. */
export interface ResumenCarritoSupervision {
  readonly carritoId: string;
  readonly etiqueta: string;
  readonly cajeroUid: string;
  readonly lineas: number;
  readonly unidades: number;
  readonly creadoEnMs: number;
  readonly actualizadoEnMs: number;
  readonly antiguedadMs: number;
}

export interface ReembolsoAnulacion {
  readonly medio: Exclude<MedioPago, 'credito'>;
  readonly moneda: string;
  readonly monto: number;
}

export interface ResultadoAnulacion {
  readonly ventaId: string;
  readonly reembolsos: readonly ReembolsoAnulacion[];
  readonly turnoIdReembolso: string;
}

export interface MovimientoCajaEntrada {
  readonly tipo: 'ingreso' | 'egreso';
  readonly moneda: string;
  readonly monto: number;
  readonly motivo: string;
  readonly comprobante?: string;
  /** Tipo del catálogo de caja. El servidor lo exige; aquí es opcional para leer movimientos anteriores («Sin tipo»). */
  readonly categoriaId?: string;
}

export interface MovimientoCaja extends MovimientoCajaEntrada {
  readonly categoriaNombre?: string;
  /** Solo en un depósito en banco. */
  readonly banco?: string;
  /** Solo en el pago de una multa: la multa que salda. */
  readonly multaId?: string;
  /** Solo en la anulación de un depósito: el depósito que anula. */
  readonly anulaA?: string;
  /** Solo en un depósito anulado. */
  readonly anulacion?: AnulacionDepositoVista;
  readonly requestId: string;
  readonly turnoId: string;
  readonly registradoPor: string;
  readonly creadoEnMs: number;
}

export interface CobroCreditoEntrada {
  readonly medio: Exclude<MedioPago, 'credito'>;
  readonly monto: number;
  readonly referencia?: string;
}

export interface CobroCredito extends CobroCreditoEntrada {
  readonly requestId: string;
  readonly ventaId: string;
  readonly turnoId: string;
  readonly moneda: string;
  readonly registradoPor: string;
  readonly creadoEnMs: number;
}

export interface CreditoVista {
  readonly ventaId: string;
  readonly deudor: string;
  readonly moneda: string;
  readonly monto: number;
  readonly saldo: number;
  readonly cobrado: number;
  readonly estado: 'pendiente' | 'cobrado' | 'anulado';
  readonly aprobadoPor: string;
  readonly turnoId: string;
  readonly creadoEnMs: number;
}

export interface ConfigPos {
  readonly negocio: { readonly nombre: string; readonly direccion?: string; readonly telefono?: string; readonly nit?: string };
  readonly logoUrl?: string;
  readonly colores: { readonly primario: string; readonly secundario: string };
  readonly mediosHabilitados: readonly MedioPago[];
  readonly monedaPorDefecto: string;
  /** Puntos básicos: 500 = 5 %. */
  readonly topesDescuentoBp: Readonly<Record<Rol, number>>;
  readonly textoRecibo: string;
  readonly serieRecibo: string;
}

export interface ArqueoMoneda {
  readonly esperado: number;
  readonly contado: number;
  readonly diferencia: number;
}

export interface ResultadoCierre {
  readonly turno: TurnoPos;
  readonly arqueo: Readonly<Partial<Record<string, ArqueoMoneda>>>;
}

/** Respaldo de un módulo para la copia de seguridad (D8, solo `adm`): hojas con celdas SIN neutralizar; solo el escritor .xlsx las neutraliza. */
export interface ResultadoRespaldoModulo {
  readonly hojas: readonly { readonly nombre: string; readonly filas: readonly (readonly (string | number)[])[] }[];
  /** Había más datos que el tope del servidor: la parte salió incompleta. */
  readonly recortado: boolean;
}

// ---------------------------------------------------------------------------------------------------------------------
// Inventarios (docs/modulos/inventarios.md)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Conteo abierto que oculta existencias a `caj` y `sup` (paquetes/inventarios/src/visibilidad.ts). `ubicacionId` es el almacén
 * en conteo; `abiertoEn` es ISO 8601 o `null` si el conteo no trae fecha.
 */
export interface ConteoAbierto {
  readonly ubicacionId: string;
  readonly conteoId: string;
  readonly abiertoEn: string | null;
}

/** Marca que el servidor agrega a toda respuesta con existencias ocultas (solo `caj`/`sup` con un conteo abierto). */
export interface MarcaOcultamiento {
  readonly existenciasOcultas: true;
  readonly conteosAbiertos: readonly ConteoAbierto[];
}

/** La marca, ausente cuando no se oculta nada. */
export type ConMarca<T> = T & Partial<MarcaOcultamiento>;

/**
 * Lista que puede llevar la marca de ocultamiento como propiedades de la propia lista (`lista.existenciasOcultas`,
 * `lista.conteosAbiertos`). Se lee directo; `filter`/`map`/spread producen listas sin marca.
 */
export type ListaConMarca<T> = ConMarca<readonly T[]>;

/**
 * Producto tal como lo devuelve la lectura del panel (ProductoLeido + existencias por almacén). Montos en centavos de USD.
 * Con un conteo abierto, a `caj`/`sup` lo oculto llega `null` (nunca 0): mostrar `ExistenciaOculta`, no un número.
 */
export interface ProductoPanel {
  readonly id: string;
  readonly nombre: string;
  readonly categoria: string;
  readonly marca?: string;
  readonly sku: string;
  readonly activo: boolean;
  readonly publicado: boolean;
  readonly conSerie: boolean;
  readonly garantiaMeses?: number;
  readonly minimo?: number;
  readonly precioUSD: PreciosPorMercado;
  /** Ids de los mercados declarados en los que el producto no tiene precio (los entrega el servidor). */
  readonly sinPrecio?: readonly string[];
  /** Solo se entrega al administrador. Centavos de USD. */
  readonly costoUSD?: number;
  /** Ausente: el producto no controla stock. `null`: oculto por un conteo abierto. */
  readonly stockTotal?: number | null;
  /** `null` en cada almacén en conteo (oculto), nunca 0. */
  readonly existencias: Readonly<Record<UbicacionId, number | null>>;
  /** `null`: oculto por un conteo abierto. */
  readonly bajoMinimo: boolean | null;
  /** Regla única `esDisponible` calculada por el servidor. `null`: oculto (la tienda está en conteo). */
  readonly disponible: boolean | null;
}

export interface EntradaProducto {
  readonly id: string;
  readonly nombre: string;
  readonly categoria: string;
  readonly marca?: string;
  readonly sku: string;
  readonly activo?: boolean;
  readonly publicado?: boolean;
  readonly conSerie?: boolean;
  readonly garantiaMeses?: number;
  readonly minimo?: number;
  readonly precioUSD: PreciosPorMercado;
  readonly costoUSD?: number;
  readonly controlaStock?: boolean;
}

export interface CambiosProducto {
  readonly nombre?: string;
  readonly categoria?: string;
  readonly marca?: string | null;
  readonly activo?: boolean;
  readonly publicado?: boolean;
  readonly conSerie?: boolean;
  readonly garantiaMeses?: number | null;
  readonly minimo?: number | null;
  readonly precioUSD?: PreciosPorMercado;
  readonly costoUSD?: number | null;
}

export interface LineaIngreso {
  readonly productoId: string;
  readonly cantidad: number;
  readonly series?: readonly string[];
}
export type LineaTraspaso = LineaIngreso;
export interface LineaAjuste {
  readonly productoId: string;
  readonly ubicacionId: UbicacionId;
  readonly delta: number;
}

export interface ResultadoOperacion {
  readonly resultado: Readonly<Record<string, unknown>>;
  readonly repetida: boolean;
}

export type EstadoSerie = 'disponible' | 'vendida' | 'merma';
export interface UnidadSerie {
  readonly productoId: string;
  readonly serie: string;
  readonly estado: EstadoSerie;
  readonly ubicacionId: UbicacionId;
  readonly ventaRef?: string;
  /** aaaa-mm-dd (calendario de La Paz). */
  readonly garantiaHasta?: string;
}

export type TipoMovimiento = 'ingreso' | 'traspaso' | 'ajuste' | 'venta' | 'anulacion' | 'merma' | 'conteo' | 'pedido';
export interface MovimientoVista {
  readonly id: string;
  readonly operacionId: string;
  readonly productoId: string;
  readonly ubicacionId: UbicacionId;
  readonly tipo: TipoMovimiento;
  readonly delta: number;
  /** Ausente si la ubicación del movimiento está en conteo y quien lee no es `adm`. */
  readonly saldoUbicacion?: number;
  readonly series: readonly string[];
  readonly referencia?: string;
  readonly por: string;
  readonly rol: Rol;
  readonly fecha: string;
  readonly motivo?: string;
  /** Nota opcional del cliente en un pedido firmado. */
  readonly nota?: string;
}

/** Resumen del período de Inventarios (`inventarios.resumenPeriodo`): misma forma que `ResumenInventario` del módulo. */
export interface ResumenInventarioVista {
  readonly movimientosPorTipo: Readonly<Record<string, { readonly movimientos: number; readonly unidades: number }>>;
  readonly pedidosWhatsapp: {
    readonly confirmados: number;
    readonly anulados: number;
    readonly rechazados: number;
    readonly unidadesConfirmadas: number;
    readonly unidadesAnuladas: number;
    readonly unidadesNetas: number;
    /** «A precio de lista» (D1), por moneda: confirmados menos anulados del período. */
    readonly aPrecioLista: readonly { readonly moneda: string; readonly confirmadoCentavos: number; readonly anuladoCentavos: number; readonly netoCentavos: number }[];
    /** Pedidos con recibo, fuera de `aPrecioLista`; ausente si no hay (o el servidor no lo informa). */
    readonly conVenta?: number;
    readonly sinValor: number;
    readonly parciales: number;
  };
  readonly ingresosMercaderia: {
    readonly ingresos: number;
    readonly unidades: number;
    /** Solo el administrador. */
    readonly valorCosto?: { readonly moneda: string; readonly centavos: number; readonly unidadesSinCosto: number };
  };
  /** `null`: ocultas por un conteo abierto (quien lee no es `adm`). */
  readonly alertas: {
    readonly bajoMinimo: number;
    readonly agotados: number;
    readonly mermasPorResolver: number;
    readonly conteosAbiertos: number;
    readonly criticos: readonly { readonly productoId: string; readonly nombre: string; readonly stock: number; readonly minimo: number }[];
  } | null;
  readonly truncado: boolean;
}

// ---- Reportes de Inventarios (`inventarios.reporte`): la forma que arma el servidor con `paquetes/inventarios/src/reportes.ts` ----
export type TipoReporteInventario = 'kardex' | 'valorizacion' | 'rotacion' | 'sin-movimiento' | 'quiebres' | 'operaciones' | 'pedidos' | 'garantias';
export type SubtipoOperacionVista = 'ingreso' | 'traspaso' | 'ajuste' | 'merma' | 'conteo';
export type CriterioRotacionVista = 'unidades' | 'monto';
export type EstadoPedidoVista = 'confirmado' | 'anulado' | 'rechazado';
export type EstadoGarantiaVista = 'vigente' | 'por vencer' | 'vencida';

/** Lo que el panel pide: el período ya resuelto y los parámetros propios de cada reporte. */
export interface EntradaReporteInventario {
  readonly tipo: TipoReporteInventario;
  readonly periodo: RangoPeriodo;
  /** Obligatorio en `kardex`. */
  readonly productoId?: string;
  /** Opcional en `kardex` y `operaciones`. */
  readonly ubicacionId?: UbicacionId;
  /** Ventana de `rotacion` y `sin-movimiento`: 30 por omisión. */
  readonly dias?: 30 | 60 | 90;
  /** `rotacion`: por unidades (por omisión) o por monto. */
  readonly criterio?: CriterioRotacionVista;
  /** Obligatorio en `operaciones`. */
  readonly subtipo?: SubtipoOperacionVista;
}

interface BaseReporteInventario extends Partial<MarcaOcultamiento> {
  /** Alguna lectura llegó a su tope: las cifras son parciales y la pantalla debe avisarlo. */
  readonly truncado: boolean;
}

export interface LineaKardexVista {
  readonly fechaMs: number;
  readonly tipo: string;
  readonly operacionId: string;
  readonly referencia?: string;
  readonly delta: number;
  readonly saldo: number | null;
  /** Solo `adm`. */
  readonly costoUnitCentavos?: number;
}
export interface KardexUbicacionVista {
  readonly ubicacionId: string;
  readonly saldoInicial: number | null;
  readonly entradas: number;
  readonly salidas: number;
  readonly saldoFinal: number | null;
  readonly coincide: boolean | null;
  readonly lineas: readonly LineaKardexVista[];
}
export interface ReporteKardexVista extends BaseReporteInventario {
  readonly tipo: 'kardex';
  readonly productoId: string;
  readonly monedaCosto: string;
  readonly ubicaciones: readonly KardexUbicacionVista[];
}

export interface FilaValorizacionVista {
  readonly productoId: string;
  readonly nombre: string;
  readonly sku?: string;
  readonly stockTotal: number | null;
  readonly porAlmacen: Readonly<Record<string, number | null>>;
  /** Solo `adm`. */
  readonly costoUnitCentavos?: number | null;
  readonly valorCostoCentavos?: number | null;
  readonly precios: Readonly<Record<string, { readonly precioCentavos: number | null; readonly valorCentavos: number | null }>>;
}
export interface ReporteValorizacionVista extends BaseReporteInventario {
  readonly tipo: 'valorizacion';
  readonly filas: readonly FilaValorizacionVista[];
  /** Solo `adm`; `null` = oculto por un conteo abierto. */
  readonly totalCosto?: { readonly moneda: string; readonly centavos: number } | null;
  readonly totalesPorMercado: readonly { readonly mercadoId: string; readonly nombre: string; readonly moneda: string; readonly centavos: number | null }[];
  readonly sinCosto?: number;
  readonly sinPrecio: Readonly<Record<string, number>>;
  readonly sinCotizacion: readonly string[];
}

export interface FilaRotacionVista {
  readonly productoId: string;
  readonly nombre: string;
  readonly sku?: string;
  readonly unidades: number;
  readonly montoCentavos: number | null;
  readonly stock: number | null;
  readonly ventaDiaria: number;
  readonly coberturaDias: number | null;
}
export interface ReporteRotacionVista extends BaseReporteInventario {
  readonly tipo: 'rotacion';
  readonly dias: number;
  readonly criterio: CriterioRotacionVista;
  /** Moneda del mercado principal: los montos son «a precio de lista de hoy». */
  readonly monedaLista: string;
  readonly filas: readonly FilaRotacionVista[];
}

export interface ReporteSinMovimientoVista extends BaseReporteInventario {
  readonly tipo: 'sin-movimiento';
  readonly dias: number;
  /** `null` = oculto por un conteo abierto. */
  readonly total: number | null;
  readonly filas: readonly { readonly productoId: string; readonly nombre: string; readonly sku?: string; readonly stock: number; readonly ultimoMovimientoMs: number | null; readonly diasSinMovimiento: number | null }[] | null;
}

export interface ReporteQuiebresVista extends BaseReporteInventario {
  readonly tipo: 'quiebres';
  /** `null` = oculto por un conteo abierto. */
  readonly quiebres: readonly {
    readonly productoId: string;
    readonly nombre: string;
    readonly agotadoEnMs: number;
    readonly causaTipo: string;
    readonly causaReferencia?: string;
    readonly repuestoEnMs: number | null;
    readonly sigueAgotado: boolean;
  }[] | null;
}

export interface ReporteOperacionesVista extends BaseReporteInventario {
  readonly tipo: 'operaciones';
  readonly subtipo: SubtipoOperacionVista;
  readonly filas: readonly {
    readonly fechaMs: number;
    readonly operacionId: string;
    readonly productoId: string;
    readonly nombre: string;
    readonly ubicacionId: string;
    readonly delta: number;
    readonly valorCostoCentavos?: number | null;
  }[];
  readonly totales: {
    readonly entraron: number;
    readonly salieron: number;
    readonly unidades: number;
    readonly valorNeto?: { readonly moneda: string; readonly centavos: number; readonly movimientosSinCosto: number };
  };
  readonly porOperacion?: readonly { readonly operacionId: string; readonly fechaMs: number; readonly diferencias: number; readonly entraron: number; readonly salieron: number; readonly valorNetoCentavos?: number }[];
}

export interface ReportePedidosVista extends BaseReporteInventario {
  readonly tipo: 'pedidos';
  readonly filas: readonly {
    readonly pedidoId: string;
    readonly fechaMs: number;
    readonly estado: EstadoPedidoVista;
    readonly unidades: number;
    readonly montoCentavos: number | null;
    readonly moneda: string | null;
    readonly parcial: boolean;
    /** 1 si el pedido tiene recibo: va sin monto. */
    readonly conVenta?: number;
  }[];
  /** `conVenta`: cuántos pedidos del grupo tienen recibo. */
  readonly porEstado: readonly { readonly estado: EstadoPedidoVista; readonly pedidos: number; readonly unidades: number; readonly conVenta?: number }[];
  readonly aPrecioLista: ResumenInventarioVista['pedidosWhatsapp']['aPrecioLista'];
  readonly sinValor: number;
  readonly parciales: number;
}

export interface ReporteGarantiasVista extends BaseReporteInventario {
  readonly tipo: 'garantias';
  /** `disponible` es `null` si un conteo abierto lo oculta. */
  readonly conteo: { readonly disponible: number | null; readonly vendida: number; readonly merma: number };
  readonly filas: readonly {
    readonly productoId: string;
    readonly nombre: string;
    readonly serie: string;
    readonly ventaRef?: string;
    readonly garantiaHasta: string;
    readonly estado: EstadoGarantiaVista;
    readonly diasRestantes: number;
  }[];
}

export type ReporteInventarioVista =
  | ReporteKardexVista | ReporteValorizacionVista | ReporteRotacionVista | ReporteSinMovimientoVista
  | ReporteQuiebresVista | ReporteOperacionesVista | ReportePedidosVista | ReporteGarantiasVista;

export type EstadoMerma = 'solicitada' | 'aprobada' | 'rechazada';
export interface MermaVista {
  readonly mermaId: string;
  readonly productoId: string;
  readonly ubicacionId: UbicacionId;
  readonly cantidad: number;
  readonly series: readonly string[];
  readonly motivo: string;
  readonly estado: EstadoMerma;
  readonly solicitadaPor: string;
  readonly resueltaPor?: string;
  readonly motivoResolucion?: string;
  readonly fecha: string;
}

/** Un producto de la lista a contar: nada que dependa de las existencias del sistema (el conteo es ciego). */
export interface ProductoDeConteo {
  readonly productoId: string;
  readonly nombre: string;
  readonly sku: string;
  readonly categoria: string;
  readonly marca?: string;
  readonly conSerie: boolean;
}

export interface ConteoVista {
  readonly conteoId: string;
  readonly ubicacionId: UbicacionId;
  readonly estado: 'abierto' | 'cerrado' | 'cancelado';
  readonly abiertoPor: string;
  readonly cerradoPor?: string;
  /** Solo en un conteo cancelado. */
  readonly canceladoPor?: string;
  readonly motivoCancelacion?: string;
  readonly fecha: string;
  /** Lo que hay que contar, sin existencias ni nada derivado de ellas. Solo con el conteo abierto, para todo rol. */
  readonly productos?: readonly ProductoDeConteo[];
  /** Productos ya contados (el teórico NO viaja mientras el conteo está abierto). */
  readonly lineas: readonly { readonly productoId: string; readonly contado: number; readonly series?: readonly string[] }[];
  /** Solo en un conteo cerrado y solo para sup/adm. */
  readonly resultado?: readonly { readonly productoId: string; readonly teorico: number; readonly contado: number; readonly diferencia: number }[];
}

// ---------------------------------------------------------------------------------------------------------------------
// Recibos (docs/modulos/recibos.md)
// ---------------------------------------------------------------------------------------------------------------------

export interface PlantillaRecibo {
  readonly logoUrl?: string;
  readonly negocio: { readonly nombre: string; readonly direccion?: string; readonly telefono?: string; readonly nit?: string };
  readonly pie?: string;
  readonly politicaGarantia?: string;
  readonly politicaCambios?: string;
}

export type EstadoEnvio = 'no_enviado' | 'sin_telefono' | 'enlace_generado' | 'enviado' | 'fallido';

export interface LineaRecibo {
  readonly productoId: string;
  readonly nombre: string;
  readonly cantidad: number;
  readonly precioUnitario: number;
  readonly subtotal: number;
  readonly series: readonly string[];
  readonly garantiaMeses?: number;
  readonly garantiaHasta?: string;
}

export interface Recibo {
  readonly reciboId: string;
  readonly tenantId: string;
  readonly ventaId: string;
  readonly numero: string;
  readonly estado: 'EMITIDO' | 'ANULADO';
  readonly fecha: string;
  readonly emitidoEn: string;
  readonly moneda: string;
  readonly total: number;
  readonly descuento?: { readonly monto: number; readonly motivo: string };
  readonly cotizacion: CopiaCotizacion<string> | null;
  readonly lineas: readonly LineaRecibo[];
  readonly pagos: readonly { readonly medio: string; readonly moneda: string; readonly monto: number; readonly cambio?: number }[];
  readonly facturaSuma?: string;
  readonly cliente?: { readonly nombre: string; readonly telefono?: string };
  readonly plantilla: PlantillaRecibo;
  readonly envioWhatsapp: { readonly estado: EstadoEnvio; readonly actualizadoEn?: string };
  readonly anulacion?: { readonly motivo: string; readonly anuladaPor: string; readonly aprobadoPor: string; readonly anuladoEn: string };
  /** Solo en ventas que no salieron de la caja. */
  readonly origen?: 'whatsapp';
  readonly pedidoId?: string;
}

export interface ConsultaArchivo {
  readonly numero?: string;
  readonly desde?: string;
  readonly hasta?: string;
  readonly cliente?: string;
  readonly limite?: number;
}

export interface ResultadoEnvio {
  readonly estado: 'enlace_generado' | 'enviado' | 'fallido' | 'sin_telefono';
  /** Enlace wa.me que debe abrir la persona. */
  readonly enlace?: string;
  /** Solo con `fallido`: causa cerrada. */
  readonly motivo?: MotivoFalloEnvio;
  /** Con `telefono_corto` o `telefono_largo`: cuántos dígitos tiene el teléfono. */
  readonly digitos?: number;
}

export type MotivoFalloEnvio = 'enlace_invalido' | 'telefono_corto' | 'telefono_largo' | 'pdf_no_generado' | 'firma_enlace' | 'error_envio';

// ---------------------------------------------------------------------------------------------------------------------
// Consola de catálogo y sitio (docs/modulos/website.md; paquetes/consola)
// ---------------------------------------------------------------------------------------------------------------------

export const PLANTILLAS_SITIO = ['cielo', 'bosque', 'ambar', 'grafito', 'ciruela'] as const;
export type PlantillaSitio = (typeof PLANTILLAS_SITIO)[number];

export const LIMITES_PANEL = {
  productos: 200,
  usuarios: 3,
  fotosPorProducto: 5,
  videosPorProducto: 1,
  bytesFoto: 15 * 1024 * 1024,
  bytesVideo: 200 * 1024 * 1024,
  duracionVideoSeg: 60,
  seccionesMax: 5,
  /** Cupo de fotos de portada subidas del plan base (el servidor lo lee del plan de cada comercio). */
  fotosPortada: 8,
  cuotaOriginalesBytes: 10 * 1024 * 1024 * 1024,
} as const;

export interface MedioFicha {
  readonly medioId: string;
  readonly alt: string;
}
export type EstadoFicha = 'borrador' | 'publicado' | 'oculto';
export interface FichaWeb {
  readonly slug: string;
  readonly descripcion: string;
  readonly garantia: string;
  readonly medios: readonly MedioFicha[];
  readonly seo: { readonly titulo: string; readonly descripcion: string };
  readonly estado: EstadoFicha;
  /** Viñetas destacadas del producto (1 a 8 de 1 a 160 caracteres); ausente = sin viñetas. */
  readonly caracteristicas?: readonly string[];
}

export type Bloque =
  | { readonly tipo: 'texto'; readonly titulo: string; readonly parrafos: readonly string[] }
  | { readonly tipo: 'imagen'; readonly medioId: string; readonly alt: string }
  | { readonly tipo: 'carrusel'; readonly items: readonly { readonly medioId: string; readonly alt: string }[] }
  | { readonly tipo: 'enlaces'; readonly items: readonly { readonly texto: string; readonly url: string }[] };

export interface Seccion {
  readonly id: string;
  readonly titulo: string;
  readonly visible: boolean;
  readonly bloques: readonly Bloque[];
}

export interface ConfigSitio {
  readonly plantillaActiva: PlantillaSitio;
  readonly whatsappNovuchat: string;
  /** WhatsApp de atención humana para la página Contacto del sitio; ausente = se usa `whatsappNovuchat`. */
  readonly whatsappContacto?: string;
  /** Convertidor de precios en el pie del sitio; ausente = se muestra. */
  readonly mostrarConvertidor?: boolean;
  readonly medicion: { readonly ga4?: string; readonly searchConsole?: string; readonly metaPixel?: string; readonly tiktokPixel?: string };
}

export interface Carrusel {
  readonly plantilla: PlantillaSitio;
  readonly items: readonly { readonly medioId: string; readonly alt: string; readonly enlace?: string }[];
}

export type TipoMedio = 'foto' | 'video';
/** Versión procesada de un medio, tal como la entrega el servidor. `ruta` es la ruta pública (con hash de contenido) en el almacén de medios. */
export interface VersionMedio {
  readonly clase: 'imagen' | 'video' | 'poster';
  readonly lado: number;
  readonly formato: 'avif' | 'webp' | 'mp4';
  readonly ruta: string;
  readonly bytes: number;
}
export interface Medio {
  readonly id: string;
  readonly productoId: string;
  readonly tipo: TipoMedio;
  readonly bytesOriginal: number;
  readonly ancho: number;
  readonly alto: number;
  readonly duracionSeg?: number;
  readonly versiones?: readonly VersionMedio[];
  readonly creadoEn: number;
  readonly por: string;
}

/** Tipo de una subida: foto o video de un producto, el logo del negocio o una foto de portada (no es de ningún producto). */
export type TipoSubida = TipoMedio | 'logo' | 'portada';
/** `productoId` con el que el servidor guarda las fotos de portada subidas. Son medios `foto` de esa carpeta. */
export const ID_PORTADA = '_portada';
/** `productoId` con el que el servidor guarda la subida de un logo (el logo no pertenece a ningún producto). */
export const ID_NEGOCIO = '_negocio';
/** Tope del archivo de logo, igual que el servidor (JPG, PNG o WebP). */
export const BYTES_LOGO = 2 * 1024 * 1024;
/** Versión publicada del logo (PNG y WebP, lado mayor de 512 como máximo); `ruta` es relativa a la base de medios. */
export interface VersionLogo {
  readonly clase: 'logo';
  readonly formato: 'png' | 'webp';
  readonly lado: number;
  readonly ruta: string;
  readonly bytes: number;
}
/** Medio de una subida de logo (aparte de `Medio` para que ninguna ficha ni sección lo tome por una foto de producto). */
export interface MedioLogo {
  readonly id: string;
  readonly productoId: typeof ID_NEGOCIO;
  readonly tipo: 'logo';
  readonly bytesOriginal: number;
  readonly ancho: number;
  readonly alto: number;
  readonly versiones: readonly VersionLogo[];
  readonly creadoEn: number;
  readonly por: string;
}
/** Respuesta de `estadoSubidaLogo`: `medio` solo con `procesada`; `motivo` si se rechazó. */
export interface ResultadoEstadoSubidaLogo {
  readonly estado: EstadoSubida;
  readonly medio?: MedioLogo;
  readonly motivo?: string;
}
/** Logo vigente del negocio (`leerLogo`); guarda rutas relativas, no URL. */
export interface LogoNegocio {
  readonly medioId: string;
  readonly ancho: number;
  readonly alto: number;
  readonly versiones: readonly { readonly formato: 'png' | 'webp'; readonly lado: number; readonly ruta: string; readonly bytes: number }[];
  readonly actualizadoEn: string;
}

/** Texto con su confirmación (`sitio/negocio`). */
export interface AfirmacionNegocio { readonly texto: string; readonly confirmada: boolean }
/** Datos del negocio que muestra el sitio (`leerNegocioSitio` / `guardarNegocioSitio`); `institucional` usa los tipos del núcleo. */
export interface NegocioSitio {
  readonly nombre: string;
  readonly lema: string;
  readonly telefono: string | null;
  readonly correo: string | null;
  readonly direccion: string;
  readonly horario: string | null;
  readonly enlacesPermitidos: readonly string[];
  readonly portada: { readonly insignia: string; readonly titulo: readonly [string, string, string]; readonly texto: string; readonly textoBotonCatalogo: string; readonly textoBotonConsulta: string };
  readonly beneficios: readonly { readonly icono: string; readonly titulo: AfirmacionNegocio; readonly descripcion: string }[];
  readonly identidad: {
    readonly etiqueta: string; readonly titulo: string; readonly texto: string;
    readonly foto: { readonly medioId?: string; readonly url?: string; readonly alt: string } | null;
    readonly cifra: { readonly valor: AfirmacionNegocio; readonly detalle: string } | null;
    readonly valores: readonly { readonly icono: string; readonly titulo: string; readonly texto: string }[];
    readonly sello: AfirmacionNegocio;
  };
  readonly textoPrivacidad: readonly string[];
  readonly categorias: Readonly<Record<string, { readonly nombre: string; readonly icono: string; readonly oculta?: true; readonly orden?: number }>>;
  readonly destacados: readonly string[];
  /** Misión, visión y maqueta de chat; ausente = el sitio no los pinta. */
  readonly institucional?: TextosInstitucionales;
}
export interface LecturaNegocioSitio {
  /** `null` si aún no se guardó o lo guardado no cumple la regla heredada (ver `invalido`). */
  readonly negocio: NegocioSitio | null;
  readonly version: number;
  /** Rutas (nunca valores) de los campos inválidos. */
  readonly invalido?: readonly string[];
}

export interface Reserva {
  readonly subidaId: string;
  /** Ruta privada a la que el cliente sube (subida reanudable). */
  readonly rutaOriginal: string;
  readonly venceEn: number;
}

export type EstadoSubida = 'reservada' | 'procesada' | 'borrando' | 'rechazada';
/** Respuesta de `estadoSubida`: `medio` solo con `procesada`; `motivo` si la subida se rechazó. */
export interface ResultadoEstadoSubida {
  readonly estado: EstadoSubida;
  readonly medio?: Medio;
  readonly motivo?: string;
}
export interface SubidaVista {
  readonly subidaId: string;
  readonly productoId: string;
  readonly tipo: TipoMedio;
  readonly estado: EstadoSubida;
  readonly motivo?: string;
}

export type CotizacionTablero =
  | { readonly mercado: string; readonly estado: 'vigente' | 'ultimo_verificado'; readonly par: string; readonly valor: number; readonly fecha: string; readonly fuente: string }
  | { readonly mercado: string; readonly estado: 'sin_cotizacion'; readonly motivo: string };

/** Causa de una reconstrucción fallida del sitio; `producto` es el nombre (nunca el id). */
export interface CausaReconstruccion {
  readonly codigo: CodigoCausaSitio;
  readonly mercado?: string;
  readonly producto?: string;
}

/** Resultado de la última reconstrucción del sitio (`null` si nunca hubo una). */
export interface UltimaReconstruccion {
  readonly estado: 'completada' | 'fallida';
  readonly version: number;
  /** Instante ISO. */
  readonly en: string;
  readonly etapa: EtapaFallaSitio | null;
  readonly enCurso: boolean;
  readonly causas: readonly CausaReconstruccion[];
}

export interface Tablero {
  readonly cambiosSinPublicar: number;
  readonly ultimoCambioEn: string;
  readonly publicadoEn: string | null;
  /** Publicación automática posterior a `publicadoEn` (cambio de producto o de redondeo); `null` si la vigente es manual. */
  readonly publicadoAutomatico: { readonly en: string; readonly motivo: 'producto' | 'redondeo' | 'logo' } | null;
  readonly versionPublicada: number;
  /** Si un retiro automático dejó el sitio sin productos o sin fotos (`en`: instante ISO del retiro); `null` si no hay aviso. */
  readonly avisoSitio: { readonly motivo: 'sin_productos' | 'sin_fotos'; readonly en: string } | null;
  readonly ultimaReconstruccion: UltimaReconstruccion | null;
  readonly cotizaciones: readonly CotizacionTablero[];
  readonly uso: {
    readonly productos: { readonly usados: number; readonly tope: number };
    readonly usuarios: { readonly usados: number; readonly tope: number };
    readonly originalesBytes: { readonly usados: number; readonly tope: number };
  };
}

export interface ResultadoPublicacion {
  readonly version: number;
  readonly productos: number;
  readonly decision: { readonly accion: string; readonly para?: number };
  readonly advertencias: readonly string[];
}

/** Error de una fila de importación: `columna` es el encabezado tal como viene en el archivo, o `null` si es de la fila entera. */
export interface ErrorFilaImportacion {
  readonly columna: string | null;
  readonly motivo: string;
  /** En «sku repetido»: línea del archivo donde el SKU apareció primero. */
  readonly filaPrevia?: number;
}

export interface FilaSimulada {
  /** Número de línea del archivo (el encabezado es la 1). */
  readonly linea: number;
  readonly id: string;
  readonly nombre?: string | undefined;
  readonly sku?: string | undefined;
  readonly accion: 'crear' | 'actualizar' | 'sin-cambios' | 'error';
  readonly errores: readonly ErrorFilaImportacion[];
  readonly advertencias: readonly string[];
  /** Campos que cambiarían (nombres canónicos de columna); vacío salvo en `actualizar`. */
  readonly cambios: readonly string[];
}

export interface Simulacion {
  readonly filas: readonly FilaSimulada[];
  readonly resumen: { readonly crear: number; readonly actualizar: number; readonly sinCambios: number; readonly errores: number };
  readonly columnasIgnoradas: readonly string[];
}

/**
 * Origen de una importación de productos: `archivo` es el .csv o .xlsx en base64 (hasta 2 MB; el servidor distingue por la
 * firma, no por la extensión) o `csv` es el texto. Uno solo.
 */
export type FuenteImportacion =
  | { readonly archivo: string; readonly csv?: undefined }
  | { readonly csv: string; readonly archivo?: undefined };

/** Resultado de una importación aplicada por tandas (no es «todo o nada» entre tandas). */
export interface ResultadoImportacion {
  /** `false` si se detuvo a mitad: lo ya aplicado queda; se reintenta con el mismo `operacionId`. */
  readonly completa: boolean;
  readonly creados: number;
  readonly actualizados: number;
  readonly sinCambios: number;
  /** Filas con error que se omitieron (`omitirErrores`). */
  readonly omitidas: number;
  readonly lotes: { readonly total: number; readonly aplicados: number };
  readonly productos: readonly string[];
  /** Motivo de la detención, si `completa` es `false`. */
  readonly detencion?: string;
  /** `true`: las filas con error ya no son las que se aceptaron omitir; no se escribió nada y `simulacion` es la nueva. */
  readonly desactualizada?: boolean;
  readonly simulacion: Simulacion;
}

// ---------------------------------------------------------------------------------------------------------------------
// Identidad, auditoría y cotizaciones (núcleo)
// ---------------------------------------------------------------------------------------------------------------------

/** Mercados y monedas del comercio de la sesión, tal como los entrega el servidor (nunca las fuentes del tipo de cambio). */
export interface VistaComercial {
  readonly mercados: readonly {
    readonly id: string;
    readonly nombre: string;
    readonly monedaVenta: string;
    readonly monedaBase: string;
    readonly tieneTipoCambio: boolean;
    /** Zona horaria IANA del mercado: decide «hoy» en el Tablero y los reportes. Ausente si el servidor no la entregó. */
    readonly zonaHoraria?: string;
  }[];
  readonly monedasCaja: readonly string[];
  /** Código de la moneda en que se declara el costo (nunca montos). Ausente si el servidor no lo entregó: no se supone ninguna. */
  readonly monedaCosto?: string;
}

/** Mercado declarado por el comercio, tal como lo entrega `configuracionComercial`. */
export type MercadoDeclarado = VistaComercial['mercados'][number];
/** Código ISO 4217 de una moneda declarada por el comercio (abierto: ya no se limita a BOB, USD y ARS). */
export type CodigoMoneda = string;
/** Identificador de un mercado declarado (dos letras mayúsculas). */
export type IdMercado = string;
/** Precios base por mercado, en centavos de la moneda base del mercado, con el id del mercado en minúsculas como clave. */
export type PreciosPorMercado = Readonly<Record<string, number>>;

export interface UsuarioVista {
  readonly uid: string;
  /** `null` si la cuenta no tiene correo. */
  readonly correo: string | null;
  /** Rol vigente; en una invitación pendiente, el rol reservado. */
  readonly rol: Rol;
  readonly verificado: boolean;
  /** `invitado`: invitación pendiente (ocupa un cupo y aún no tiene acceso). Ausente o `activo`: miembro. */
  readonly estado?: 'activo' | 'invitado';
  /** Solo en una invitación: instante (ms) en que caduca. */
  readonly venceEnMs?: number;
}

/** Referencia del banco central de un mercado (`estado`: vigente, desactualizada o vencida). */
export interface ReferenciaTipoCambio {
  readonly valor: number;
  readonly fecha: string;
  readonly fuente: string;
  readonly estado: string;
}

/** Tipo de cambio manual vigente: quién lo cargó se muestra por nombre o correo, nunca por uid. */
export interface ManualTipoCambio {
  readonly valor: number;
  readonly fecha: string;
  readonly actualizadoEn: string | null;
  readonly por: string;
}

export interface EntradaHistorialTipoCambio {
  readonly accion: 'fijar' | 'quitar';
  readonly valor: number | null;
  readonly antes: number | null;
  readonly fecha: string | null;
  readonly actualizadoEn: string | null;
  readonly por: string;
}

export interface MercadoTipoCambio {
  readonly mercado: IdMercado;
  /** Par `VENTA/BASE` (por ejemplo `BOB/USD`). */
  readonly par: string;
  /** Qué valor rige hoy: el manual, la referencia o ninguno. */
  readonly rige: 'manual' | 'referencia' | 'ninguna';
  readonly referencia: ReferenciaTipoCambio | null;
  readonly manual: ManualTipoCambio | null;
  readonly historial: readonly EntradaHistorialTipoCambio[];
}

/** Regla de redondeo del precio de una moneda de venta (misma forma que el núcleo). */
export type ReglaRedondeoVista =
  | { readonly tipo: 'decimales'; readonly decimales: number; readonly modo: 'cercano' | 'arriba' | 'abajo' }
  | { readonly tipo: 'multiplo'; readonly multiplo: number; readonly modo: 'cercano' | 'arriba' | 'abajo' };

/** Redondeo de precios del comercio: las reglas por moneda de venta y si quien pregunta puede cambiarlas (solo el operador). */
export interface VistaRedondeo {
  /** Monedas de venta del comercio, en el orden de sus mercados. */
  readonly monedas: readonly string[];
  readonly reglas: Readonly<Record<string, ReglaRedondeoVista>>;
  readonly puedeEditar: boolean;
  /** El documento de redondeo guardado es inválido: `reglas` son las de por defecto y el operador puede repararlo. */
  readonly invalido?: boolean;
}

export interface EntradaAuditoriaVista {
  readonly id: string;
  readonly fecha: string;
  readonly uid: string;
  readonly rol: Rol | 'propietario';
  readonly accion: string;
  readonly ruta: string;
  readonly motivo?: string;
}

export interface CotizacionVista {
  readonly cotizacionId: string;
  readonly par: string;
  readonly valor: number;
  readonly fecha: string;
  readonly fuente: string;
  readonly estado: 'vigente' | 'ultimo_verificado';
}
export type CotizacionesVigentes = Readonly<Record<string, CotizacionVista | null>>;

// «Mi reporte»: formas de `pos.resumenTurno`, `pos.misTurnos` y `pos.misVentas` (paquetes/pos/src/reporte.ts).

export interface CursorVenta {
  readonly creadoEnMs: number;
  readonly ventaId: string;
}
export interface CursorTurno {
  readonly abiertoEnMs: number;
  readonly turnoId: string;
}

export interface MontosPorMedioVista {
  readonly efectivo: number;
  readonly qr: number;
  readonly transferencia: number;
  readonly credito: number;
}

export interface ResumenMonedaVista {
  readonly ventas: number;
  readonly bruto: number;
  readonly descuentos: { readonly cantidad: number; readonly monto: number };
  readonly neto: number;
  readonly porMedio: MontosPorMedioVista;
  readonly anuladas: { readonly cantidad: number; readonly monto: number };
  readonly reembolsos: MontosPorMedioVista;
  readonly ingresos: number;
  readonly egresos: number;
}

export interface FilaTurnoVista {
  readonly turnoId: string;
  readonly cajaId: string;
  readonly cajeroUid: string;
  readonly estado: 'abierto' | 'cerrado' | 'cerrado_forzado';
  readonly abiertoEnMs: number;
  readonly cerradoEnMs?: number;
  readonly apertura: MontosPorMoneda;
  readonly totales: TotalesTurno;
}

export interface ResumenTurnoVista {
  readonly turno: FilaTurnoVista;
  readonly monedas: readonly string[];
  readonly porMoneda: Readonly<Record<string, ResumenMonedaVista>>;
  readonly truncado: boolean;
}

// ---- Tablero de inicio (Central, `consola.resumenInicio`, 29/11/2026) -------------------------------------------------

/** Período resuelto que viaja a los callables de resumen y reportes: instantes ISO semiabiertos y zona del negocio. */
export interface RangoPeriodoVista {
  readonly desde: string;
  readonly hasta: string;
  readonly zona: string;
}

/** Tipo de cambio de un mercado en el Tablero. */
export type CotizacionInicio =
  | { readonly mercado: string; readonly estado: 'vigente' | 'ultimo_verificado'; readonly par: string; readonly valor: number; readonly fecha: string; readonly fuente: string }
  | { readonly mercado: string; readonly estado: 'sin_cotizacion' };

/** Alerta del sistema (tipo de cambio): tipo, mercado y fecha; el texto lo arma el panel. */
export interface AlertaSistema {
  readonly id: string;
  readonly tipo: string;
  readonly mercado: string;
  readonly fecha: string;
}

/** Pendientes internos (D2). `null` = su módulo está apagado o la cifra no se pudo leer: no se muestra. */
export interface PendientesInicio {
  readonly aprobaciones: number | null;
  readonly mermas: number | null;
  readonly conteos: number | null;
  readonly recibosFallidos: number | null;
  readonly pedidosRechazados: number | null;
}

export interface ResumenInicio {
  readonly cotizaciones: readonly CotizacionInicio[];
  /** Hosts públicos del negocio, el principal primero (vacío si el operador aún no mapeó ninguno). */
  readonly sitio: { readonly hosts: readonly string[] };
  readonly alertas: readonly AlertaSistema[];
  readonly pendientes: PendientesInicio;
}

// Resumen de ventas y caja de un período: forma de `pos.resumenPeriodo` (paquetes/pos/src/resumen-periodo.ts). Por moneda, sin convertir.

export interface CantidadMontoVista {
  readonly cantidad: number;
  readonly monto: number;
}

export interface ResumenPeriodoMonedaVista {
  readonly vendido: { readonly cantidad: number; readonly bruto: number; readonly descuentos: CantidadMontoVista; readonly total: number };
  readonly anulado: CantidadMontoVista;
  /** `vendido.total` menos `anulado.monto`. */
  readonly neto: number;
  /** De lo vendido en el período, lo que hoy está anulado (informativo). */
  readonly luegoAnuladas: CantidadMontoVista;
  /** Solo lo cobrado en caja. */
  readonly cobradoPorMedio: MontosPorMedioVista;
  /** Lo cobrado por WhatsApp, neto de anulaciones; ausente si no hubo ninguno. */
  readonly whatsapp?: { readonly efectivo: number; readonly qr: number; readonly transferencia: number };
  readonly cobrosCredito: CantidadMontoVista;
  readonly ingresos: CantidadMontoPorTipoVista;
  readonly egresos: CantidadMontoPorTipoVista;
  /** Depósitos en banco del período (son egresos). */
  readonly depositos: ResumenDepositosVista;
}

export interface VentasYNetoVista {
  readonly ventas: number;
  readonly neto: number;
}

/** Agrupación (caja o cajero) → moneda → ventas y neto. */
export type AgrupadoPeriodoVista = Readonly<Record<string, Readonly<Record<string, VentasYNetoVista>>>>;

export interface ProyeccionMonedaVista {
  readonly apertura: number;
  readonly efectivoEsperado: number;
  readonly qr: number;
  readonly transferencia: number;
  readonly credito: number;
  readonly ingresos: number;
  readonly egresos: number;
}

export interface TurnoAbiertoPeriodoVista {
  readonly turnoId: string;
  readonly cajaId: string;
  readonly cajeroUid: string;
  readonly abiertoEnMs: number;
  readonly proyeccion: Readonly<Partial<Record<string, ProyeccionMonedaVista>>>;
  readonly abiertoAntesDelPeriodo: boolean;
}

export interface ResumenPeriodoVista {
  readonly resumen: {
    readonly monedas: readonly string[];
    readonly porMoneda: Readonly<Record<string, ResumenPeriodoMonedaVista>>;
    readonly porCaja: AgrupadoPeriodoVista;
    readonly porCajero: AgrupadoPeriodoVista;
    /** Hay más movimientos de los que el servidor suma: las cifras son parciales. */
    readonly truncado: boolean;
  };
  readonly turnoAbierto: TurnoAbiertoPeriodoVista | null;
  readonly periodo: { readonly desde: string; readonly hasta: string; readonly zona: string };
}

/** Una diferencia del diagnóstico de conciliación (ids, nunca datos de clientes). */
export interface DiferenciaConciliacion {
  readonly invariante: 'I1' | 'I2' | 'I3' | 'I4';
  readonly objeto: string;
  readonly detalle: string;
}

export interface ResultadoConciliacion {
  /** `false` si alguna colección tenía más documentos de los que se revisan. */
  readonly completo: boolean;
  readonly total: number;
  readonly diferencias: readonly DiferenciaConciliacion[];
  readonly revisados: { readonly ventas: number; readonly turnos: number; readonly movimientos: number; readonly productos: number };
}

// Reportes de ventas y caja de un período: forma de `pos.reporteVentas`, `reporteAnulaciones`, `reporteDescuentos`, `reporteCierres`,
// `reporteCaja`, `reporteCreditos` y `exportarReporteCsv` (paquetes/pos/src/reportes.ts). Montos en centavos, siempre por moneda.

export type AgrupacionReporteVista = 'vendedor' | 'caja' | 'turno' | 'moneda' | 'medio' | 'producto' | 'categoria' | 'marca';

export interface FilaVentasVista {
  readonly clave: string;
  readonly moneda: string;
  readonly ventas: number;
  readonly bruto: number;
  readonly descuentos: number;
  readonly total: number;
  readonly anulado: number;
  readonly neto: number;
}

export interface TotalVentasVista {
  readonly ventas: number;
  readonly bruto: number;
  readonly descuentos: number;
  readonly total: number;
  readonly anulado: number;
  readonly neto: number;
}

export interface FilaMedioVista {
  readonly clave: MedioPago;
  readonly moneda: string;
  readonly cobrado: number;
  /** Presente en las filas de ventas por WhatsApp; sin él, la fila es de caja. */
  readonly origen?: 'whatsapp';
}

export interface FilaProductoVista {
  readonly clave: string;
  /** Solo en el reporte por producto. */
  readonly productoId: string | null;
  readonly nombre: string;
  readonly moneda: string;
  readonly unidades: number;
  readonly importe: number;
}

interface BaseReporteVentasVista {
  readonly resumen: ResumenPeriodoVista['resumen'];
  readonly truncado: boolean;
  readonly periodo: { readonly desde: string; readonly hasta: string; readonly zona: string };
}

/** Vendedor, caja, turno o moneda. */
export interface ReporteVentasClaveVista extends BaseReporteVentasVista {
  readonly filas: readonly FilaVentasVista[];
  readonly totales: Readonly<Record<string, TotalVentasVista>>;
}

export interface ReporteVentasMedioVista extends BaseReporteVentasVista {
  readonly filas: readonly FilaMedioVista[];
  readonly totales: Readonly<Record<string, { readonly cobrado: number }>>;
}

/** Producto, categoría o marca (estos dos con `nota`). */
export interface ReporteVentasProductoVista extends BaseReporteVentasVista {
  readonly filas: readonly FilaProductoVista[];
  readonly totales: Readonly<Record<string, { readonly unidades: number; readonly importe: number }>>;
  readonly nota?: string;
}

/** La salida no repite la agrupación: quien llama sabe cuál pidió y elige la forma. */
export type ReporteVentasVista = ReporteVentasClaveVista | ReporteVentasMedioVista | ReporteVentasProductoVista;

interface BaseReportePeriodoVista {
  readonly truncado: boolean;
  readonly periodo: { readonly desde: string; readonly hasta: string; readonly zona: string };
}

export interface FilaAnulacionVista {
  readonly ventaId: string;
  readonly recibo: string;
  readonly moneda: string;
  readonly total: number;
  readonly motivo: string;
  readonly solicitadoPor: string;
  readonly aprobadoPor: string;
  readonly motivoAprobador: string;
  readonly creadoEnMs: number;
  readonly reembolsos: Readonly<Record<MedioPago, number>>;
  readonly creditoCancelado: number;
}

export interface ReporteAnulacionesVista extends BaseReportePeriodoVista {
  readonly filas: readonly FilaAnulacionVista[];
  readonly totales: Readonly<Record<string, { readonly cantidad: number; readonly total: number }>>;
}

export interface FilaDescuentoVista {
  readonly ventaId: string;
  readonly recibo: string;
  readonly cajeroUid: string;
  readonly moneda: string;
  readonly subtotal: number;
  readonly descuento: number;
  readonly motivo: string;
  /** `null`: el descuento estuvo dentro del tope del vendedor (sin aprobación). */
  readonly aprobadoPor: string | null;
  readonly estado: 'confirmada' | 'anulada';
  readonly creadoEnMs: number;
}

export interface ReporteDescuentosVista extends BaseReportePeriodoVista {
  readonly filas: readonly FilaDescuentoVista[];
  readonly totales: Readonly<Record<string, { readonly cantidad: number; readonly descuento: number }>>;
}

export interface FilaCierreVista {
  readonly turnoId: string;
  readonly cajaId: string;
  readonly cajeroUid: string;
  readonly estado: 'cerrado' | 'cerrado_forzado';
  readonly abiertoEnMs: number;
  readonly cerradoEnMs: number;
  readonly moneda: string;
  readonly apertura: number;
  readonly esperado: number;
  readonly contado: number;
  /** Contado menos esperado: faltante negativo, sobrante positivo. */
  readonly diferencia: number;
  readonly cerradoPor: string | null;
  readonly motivoCierre: string | null;
}

export interface TotalCierreVista {
  readonly turnos: number;
  readonly faltante: number;
  readonly sobrante: number;
  readonly diferencia: number;
}

export interface ReporteCierresVista extends BaseReportePeriodoVista {
  readonly filas: readonly FilaCierreVista[];
  readonly totales: Readonly<Record<string, TotalCierreVista>>;
}

export interface FilaCajaVista {
  readonly fecha: number;
  readonly turnoId: string;
  readonly tipo: 'ingreso' | 'egreso' | 'cobro-credito';
  readonly moneda: string;
  readonly monto: number;
  /** Solo en los cobros de crédito. */
  readonly medio: MedioPago | null;
  readonly motivo: string;
  readonly comprobante: string | null;
  readonly registradoPor: string;
  /** Id del movimiento (para anular un depósito); `null` en los cobros de crédito. */
  readonly movimientoId: string | null;
  readonly categoriaId: string | null;
  /** Tipo del movimiento; «Sin tipo» en los anteriores al catálogo. `null` en los cobros de crédito. */
  readonly categoria: string | null;
  readonly banco: string | null;
  readonly estado: 'vigente' | 'anulado';
  readonly anulacion: { readonly por: string; readonly motivo: string; readonly enMs: number; readonly efectoCaja: 'contramovimiento' | 'ninguno' } | null;
  /** Depósito que anula (en su contramovimiento), contramovimiento que lo anuló (en el depósito) o multa que salda (en su pago). */
  readonly referencia: string | null;
}

export interface TotalCajaVista {
  readonly ingresos: CantidadMontoPorTipoVista;
  readonly egresos: CantidadMontoPorTipoVista;
  readonly cobrosCredito: CantidadMontoVista;
  readonly depositos: ResumenDepositosVista;
}

export interface ReporteCajaVista extends BaseReportePeriodoVista {
  readonly filas: readonly FilaCajaVista[];
  readonly totales: Readonly<Record<string, TotalCajaVista>>;
}

export type TramoCreditoVista = '0-30' | '31-60' | '61-90' | '>90';

export interface FilaCreditoVista {
  readonly ventaId: string;
  readonly moneda: string;
  readonly monto: number;
  readonly cobrado: number;
  readonly saldo: number;
  /** `null`: créditos anteriores al 04/11/2026, sin quién los otorgó. */
  readonly cajeroUid: string | null;
  readonly creadoEnMs: number;
  readonly diasDeAntiguedad: number;
  readonly tramo: TramoCreditoVista;
}

export interface TotalCreditoVista {
  readonly cantidad: number;
  readonly saldo: number;
  readonly tramos: Readonly<Record<TramoCreditoVista, { readonly cantidad: number; readonly saldo: number }>>;
}

/** Sin período ni nombre del deudor: son los créditos pendientes de hoy. */
export interface ReporteCreditosVista {
  readonly filas: readonly FilaCreditoVista[];
  readonly totales: Readonly<Record<string, TotalCreditoVista>>;
  readonly truncado: boolean;
}

// Tipos de ingreso y de egreso de la caja y depósitos en banco (D12a): forma de `pos.leerTiposCaja`, `guardarTiposCaja`,
// `registrarDeposito` y `anularDeposito` (paquetes/pos/src/tipos-caja.ts y depositos.ts).

export interface TipoCajaVista {
  readonly id: string;
  readonly nombre: string;
  readonly activo: boolean;
  readonly exigeComprobante: boolean;
  /** `true`: lo pone el sistema (depósito en banco, anulación de depósito); no se edita ni se elige a mano. */
  readonly sistema?: boolean;
}

export interface CatalogoTiposCajaVista {
  readonly egreso: readonly TipoCajaVista[];
  readonly ingreso: readonly TipoCajaVista[];
  /** Tope de monto por multa, por moneda y en centavos, que no supera un supervisor. Sin entrada para una moneda, no hay tope. */
  readonly topeMulta: Readonly<Record<string, number>>;
}

/** Un tipo al guardar el catálogo: sin `id` es nuevo (el servidor lo genera). */
export interface TipoCajaEntrada {
  readonly id?: string;
  readonly nombre: string;
  readonly activo: boolean;
  readonly exigeComprobante: boolean;
}

export interface MontoPorTipoVista {
  readonly nombre: string;
  readonly cantidad: number;
  readonly monto: number;
}

export interface CantidadMontoPorTipoVista extends CantidadMontoVista {
  /** Clave: id del tipo; los movimientos anteriores al catálogo van a `sin-tipo`. */
  readonly porTipo: Readonly<Record<string, MontoPorTipoVista>>;
}

export interface ResumenDepositosVista {
  readonly cantidad: number;
  readonly monto: number;
  /** De lo depositado en el período, lo que hoy está anulado. */
  readonly luegoAnulados: CantidadMontoVista;
  /** `monto` menos lo anulado. */
  readonly neto: number;
}

export interface AnulacionDepositoVista {
  readonly requestId: string;
  readonly por: string;
  readonly rol: Rol;
  readonly motivo: string;
  readonly enMs: number;
  readonly efectoCaja: 'contramovimiento' | 'ninguno';
  readonly contramovimientoId?: string;
}

export interface DepositoEntrada {
  readonly moneda: string;
  readonly monto: number;
  readonly banco: string;
  readonly comprobante: string;
  readonly nota?: string;
}

// Multas a vendedores (D12b): forma de `pos.imponerMulta`, `pagarMulta`, `anularMulta`, `multas`, `misMultas` y `reporteMultas`
// (paquetes/pos/src/multas.ts y reportes.ts).

export type EstadoMultaVista = 'pendiente' | 'pagada' | 'anulada';

export interface MultaVista {
  readonly multaId: string;
  readonly vendedorUid: string;
  /** Rol de la persona multada al imponerse la multa: el supervisor solo ve las de vendedores. */
  readonly vendedorRol: Rol;
  readonly moneda: string;
  readonly monto: number;
  readonly motivo: string;
  readonly impuestaPor: string;
  readonly impuestaRol: Rol;
  readonly creadoEnMs: number;
  readonly estado: EstadoMultaVista;
  readonly pago?: { readonly movimientoId: string; readonly turnoId: string; readonly registradoPor: string; readonly enMs: number };
  readonly anulacion?: { readonly por: string; readonly rol: Rol; readonly motivo: string; readonly enMs: number };
}

export interface MultaEntrada {
  readonly vendedorUid: string;
  readonly moneda: string;
  readonly monto: number;
  readonly motivo: string;
}

export interface FilaMultaVista {
  readonly multaId: string;
  /** Instante en que se impuso. */
  readonly fecha: number;
  readonly vendedorUid: string;
  readonly moneda: string;
  readonly monto: number;
  readonly motivo: string;
  readonly estado: EstadoMultaVista;
  readonly impuestaPor: string;
  readonly pagadaEnMs: number | null;
  readonly anuladaEnMs: number | null;
}

export interface TotalMultasVendedorVista {
  readonly vendedorUid: string;
  readonly moneda: string;
  readonly impuestas: CantidadMontoVista;
  readonly pagadas: CantidadMontoVista;
  readonly pendientes: CantidadMontoVista;
  readonly anuladas: CantidadMontoVista;
}

export interface ReporteMultasVista extends BaseReportePeriodoVista {
  readonly filas: readonly FilaMultaVista[];
  readonly totales: readonly TotalMultasVendedorVista[];
}

// Margen y utilidad de un período (solo administrador): forma de `pos.reporteMargen` (paquetes/pos/src/margen.ts). Neto convertido,
// costo y margen van en `monedaCosto`; el neto de cada fila, además, en su moneda de venta. Montos en centavos.
export interface FilaMargenVista {
  readonly moneda: string;
  readonly ventas: number;
  readonly neto: number;
  readonly netoConvertido: number;
  readonly costo: number;
  readonly margen: number;
  readonly porcentaje: number;
}

export interface TotalMargenVista {
  readonly ventas: number;
  readonly netoConvertido: number;
  readonly costo: number;
  readonly margen: number;
  readonly porcentaje: number;
}

export interface ReporteMargenVista extends BaseReportePeriodoVista {
  readonly monedaCosto: string;
  readonly filas: readonly FilaMargenVista[];
  readonly totales: TotalMargenVista;
  /** Unidades vendidas sin costo cargado: si es mayor que 0, el margen es incompleto. */
  readonly sinCosto: number;
  readonly ventasSinConversion: number;
  readonly avisos: readonly string[];
}

// ---- Cotizaciones (módulo proformas; en el código «proforma», porque «cotización» ya es el tipo de cambio) ----
export const MONEDAS_PROFORMA = ['BOB', 'ARS', 'USD'] as const;
export type MonedaProforma = (typeof MONEDAS_PROFORMA)[number];

/** Moneda y mercado que se eligen juntos: hay un precio en dólares por país. */
export interface VarianteProforma {
  readonly moneda: MonedaProforma;
  readonly mercado: string;
  readonly nombreMercado: string;
  /** Monedas de las cuentas que sirven para cobrarla: la suya primero y, en USD, también la del país. */
  readonly monedasCuenta: readonly MonedaProforma[];
}

export interface CuentaCobro {
  readonly id: string;
  readonly titular: string;
  readonly banco: string;
  readonly numero: string;
  readonly moneda: MonedaProforma;
  readonly activa: boolean;
}

/** Porcentaje en puntos básicos (500 = 5 %) o monto en centavos, sobre la suma de productos. */
export type DescuentoPedido = { readonly tipo: 'porcentaje'; readonly bp: number } | { readonly tipo: 'monto'; readonly monto: number };

export interface LineaPedida {
  readonly productoId: string;
  readonly cantidad: number;
  readonly unidad?: string;
  /** Precio escrito por el administrador en lugar del de lista (centavos). */
  readonly precioUnitario?: number;
}

export interface PedidoCalculo {
  readonly moneda: MonedaProforma;
  /** Obligatorio en USD. */
  readonly mercado?: string;
  readonly lineas: readonly LineaPedida[];
  readonly descuento?: DescuentoPedido;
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
  readonly fecha?: string;
  readonly lugar?: string;
}

/** Cuentas de cobro con su versión: al guardar se manda la leída, y si otra persona guardó antes el servidor lo rechaza. */
export interface CuentasCobro {
  readonly cuentas: readonly CuentaCobro[];
  readonly version: number;
}

export interface PedidoProforma extends PedidoCalculo {
  readonly requestId: string;
  /** Total en pantalla (centavos): el servidor no emite si al recalcular difiere. */
  readonly totalVisto: number;
  readonly validezDias: number;
  readonly cuentaId: string;
  readonly cliente: ClienteProforma;
  readonly ejecutivo: EjecutivoProforma;
  readonly entrega?: EntregaProforma;
}

export interface LineaProforma {
  readonly productoId: string;
  readonly codigo?: string;
  readonly nombre: string;
  readonly unidad: string;
  readonly cantidad: number;
  readonly precioUnitario: number;
  /** Solo si el administrador cambió el precio: el de lista, o `null` si el producto no tenía. */
  readonly precioLista?: number | null;
  readonly total: number;
}

export interface DescuentoAplicado {
  readonly tipo: 'porcentaje' | 'monto';
  readonly bp?: number;
  readonly monto: number;
}

export interface CalculoProforma {
  readonly mercado: string;
  readonly moneda: MonedaProforma;
  readonly cotizacion: { readonly par: string; readonly valor: number; readonly fecha: string; readonly fuente: string } | null;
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

export interface Proforma extends CalculoProforma {
  readonly proformaId: string;
  readonly tenantId: string;
  readonly numero: number;
  readonly fecha: string;
  readonly emitidaEnMs: number;
  readonly validezDias: number;
  readonly validaHasta: string;
  readonly entrega?: EntregaProforma;
  readonly cliente: ClienteProforma;
  readonly ejecutivo: EjecutivoProforma;
  readonly negocio: NegocioProforma;
  readonly cuenta: Omit<CuentaCobro, 'activa'>;
  readonly emisor: { readonly uid: string; readonly rol: Rol };
}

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

export interface ConsultaProformas {
  readonly numero?: number;
  readonly cliente?: string;
  readonly desde?: string;
  readonly hasta?: string;
  readonly limite?: number;
  readonly antesDe?: number;
}

export interface PaginaProformas {
  readonly proformas: readonly ResumenProforma[];
  readonly siguiente?: number;
  readonly recortado: boolean;
}

export interface OpcionesProforma {
  readonly variantes: readonly VarianteProforma[];
  readonly cuentas: readonly CuentaCobro[];
  readonly topeDescuentoBp: number;
  readonly negocio: NegocioProforma;
}
