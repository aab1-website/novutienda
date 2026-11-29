// Valor «a precio de lista» de un pedido de WhatsApp (decisión D1 de Andres, 29/11/2026). NovuChat no envía montos en
// `pedidos/confirmar` (el contrato no cambia): al confirmar, Inventarios congela el precio de lista vigente de cada línea en el
// mercado principal del tenant y la cotización del momento, con el MISMO cálculo que el catálogo que NovuChat muestra
// (`precioDeMercado` con la regla de redondeo de la moneda de venta). Puede diferir de lo cobrado si hubo descuento en el chat:
// por eso todo reporte lo rotula «a precio de lista». Nunca impide confirmar: sin configuración, cotización o regla, el valor
// queda `sin-valor` con su motivo y el pedido se confirma igual (el stock manda). Un fallo de LECTURA de Firestore sí se
// propaga: la transacción del pedido fallaría igual y el remitente reintenta.
import {
  leerCotizacionDe,
  precioDeMercado,
  redondeoPorMoneda,
  SinCotizacionUtilizable,
  type AlmacenCotizaciones,
  type ConfiguracionComercial,
  type CopiaCotizacion,
  type RedondeoPorMoneda,
  type ReglaRedondeo,
  type TransaccionMin,
} from '@novutienda/nucleo';
import { resolverComercial } from './comercial.js';
import { EstadoInvalido } from './errores.js';
import { leerDocumentoProducto, precioEnMercado, ProductoCorrupto } from './lectura.js';
import { Lector } from './motor.js';

export interface LineaValorLista {
  readonly productoId: string;
  readonly cantidad: number;
  /** Precio unitario de lista en centavos de la moneda de venta; `null` = sin precio en el mercado (no suma al total). */
  readonly precioUnitCentavos: number | null;
}

export type MotivoSinValor = 'sin-configuracion' | 'sin-cotizacion' | 'sin-redondeo';

/** Lo que se guarda en `operaciones/nc-{id}.valorLista`. Solo valores JSON. */
export type ValorLista =
  | {
      readonly version: 1;
      /** `completo`: todas las líneas con precio; `parcial`: alguna sin precio (el total suma solo las que tienen). */
      readonly estado: 'completo' | 'parcial';
      readonly mercado: string;
      readonly moneda: string;
      /** Copia de la cotización usada; `null` si el mercado no tiene tipo de cambio. */
      readonly cotizacion: CopiaCotizacion<string> | null;
      /** Regla de redondeo aplicada y de dónde salió: `efectiva` (la del catálogo, inyectada por el borde) o `comercial`. */
      readonly redondeo: ReglaRedondeo;
      readonly fuenteRedondeo: 'efectiva' | 'comercial';
      readonly lineas: readonly LineaValorLista[];
      readonly totalCentavos: number;
      readonly lineasSinPrecio: number;
    }
  | { readonly version: 1; readonly estado: 'sin-valor'; readonly motivo: MotivoSinValor };

export interface OpcionesValorLista {
  /**
   * Política de redondeo EFECTIVA del tenant (la que usa el catálogo: configuración comercial más la sobrescritura
   * `config/redondeo`), inyectada por el borde. Sin ella rige la de la configuración comercial (`redondeoPorMoneda`).
   */
  readonly redondeo?: RedondeoPorMoneda;
  /** El borde intentó leer la política efectiva y falló: el valor queda `sin-redondeo` (no se usa otra regla en silencio). */
  readonly redondeoNoDisponible?: true;
  readonly comercial?: ConfiguracionComercial;
}

/** Almacén de cotizaciones de SOLO LECTURA sobre la transacción (como el POS): el pedido no escribe cotizaciones. */
function almacenDe(tx: Pick<TransaccionMin, 'get'>): AlmacenCotizaciones {
  return {
    leer: async (r) => {
      const d = await tx.get(r);
      return d.existe ? (d.data() ?? null) : null;
    },
    transaccion: () => Promise.reject(new Error('El pedido solo lee la cotización')),
  };
}

/**
 * SOLO LECTURAS (va antes de las escrituras del pedido). Valor de lista de las líneas pedidas, agrupadas por producto en el
 * orden de llegada. No lanza por falta de datos: devuelve `sin-valor` con el motivo.
 */
export async function valorarPedido(
  tx: Pick<TransaccionMin, 'get'>,
  tenantId: string,
  items: readonly { readonly productoId: string; readonly cantidad: number }[],
  ahoraMs: number,
  opciones: OpcionesValorLista = {},
): Promise<ValorLista> {
  const lector = new Lector(tx, tenantId);
  let comercial: ConfiguracionComercial;
  try {
    comercial = await resolverComercial(lector, tenantId, opciones.comercial);
  } catch (error) {
    if (error instanceof EstadoInvalido) return { version: 1, estado: 'sin-valor', motivo: 'sin-configuracion' };
    throw error;
  }
  const mercado = comercial.mercados[0];
  if (mercado === undefined) return { version: 1, estado: 'sin-valor', motivo: 'sin-configuracion' };
  if (opciones.redondeoNoDisponible === true) return { version: 1, estado: 'sin-valor', motivo: 'sin-redondeo' };
  const regla = (opciones.redondeo ?? redondeoPorMoneda(comercial))[mercado.monedaVenta];
  if (regla === undefined) return { version: 1, estado: 'sin-valor', motivo: 'sin-redondeo' };
  // Mercado sin tipo de cambio (precio base = precio): no hay cotización que leer; `precioDeMercado` redondea el precio base.
  let cotizacion: CopiaCotizacion<string> | null = null;
  if (mercado.tipoCambio !== null) {
    try {
      cotizacion = await leerCotizacionDe(almacenDe(tx), mercado.id, ahoraMs, { tenantId, comercial });
    } catch (error) {
      if (error instanceof SinCotizacionUtilizable) return { version: 1, estado: 'sin-valor', motivo: 'sin-cotizacion' };
      throw error;
    }
  }
  const cantidades = new Map<string, number>();
  for (const i of items) cantidades.set(i.productoId, (cantidades.get(i.productoId) ?? 0) + i.cantidad);
  const lineas: LineaValorLista[] = [];
  let totalCentavos = 0;
  let lineasSinPrecio = 0;
  for (const [productoId, cantidad] of cantidades) {
    const datos = await lector.leer('productos', productoId);
    let precioUnitCentavos: number | null = null;
    if (datos !== undefined) {
      try {
        const base = precioEnMercado(leerDocumentoProducto(productoId, datos, comercial), mercado.id);
        if (base !== null) {
          const p = precioDeMercado(base / 100, { ...mercado, redondeo: regla }, cotizacion);
          if (p.tipo === 'precio') precioUnitCentavos = p.centavos;
        }
      } catch (error) {
        if (!(error instanceof ProductoCorrupto)) throw error;
        precioUnitCentavos = null; // producto con datos inválidos: sin precio, el pedido sigue
      }
    }
    if (precioUnitCentavos === null) lineasSinPrecio += 1;
    else totalCentavos += precioUnitCentavos * cantidad;
    lineas.push({ productoId, cantidad, precioUnitCentavos });
  }
  return {
    version: 1,
    estado: lineasSinPrecio === 0 ? 'completo' : 'parcial',
    mercado: mercado.id,
    moneda: mercado.monedaVenta,
    cotizacion,
    redondeo: regla,
    fuenteRedondeo: opciones.redondeo === undefined ? 'comercial' : 'efectiva',
    lineas,
    totalCentavos,
    lineasSinPrecio,
  };
}
