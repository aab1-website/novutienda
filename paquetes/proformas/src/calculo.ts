import { aCentavos, leerCotizacionDe, precioDeMercado, type AlmacenCotizaciones, type ConfiguracionComercial, type MercadoTenant } from '@novutienda/nucleo';
import { ErrorProforma } from './errores.js';
import type { DepsProformas, ProductoCotizable, SoloLectura } from './puertos.js';
import { MONEDAS_PROFORMA, type CalculoProforma, type DescuentoAplicado, type DescuentoPedido, type LineaProforma, type MonedaProforma, type PedidoCalculo, type VarianteProforma } from './tipos.js';
import { invalida, textoOpcional } from './validar.js';

export const MAX_LINEAS = 50;
export const MAX_CANTIDAD = 100_000;
/** Tope de cualquier importe (centavos): mantiene la aritmética en enteros seguros, también en `monto × 10000`. */
export const IMPORTE_MAXIMO = 100_000_000_000;
export const UNIDAD_POR_DEFECTO = 'Unidad';

/** Lo que se puede elegir al cotizar: BOB y ARS en el primer mercado que vende en ellas, y USD en cada mercado con precio base en dólares. */
export const variantesOfrecidas = (c: ConfiguracionComercial): readonly VarianteProforma[] =>
  MONEDAS_PROFORMA.flatMap((moneda) => {
    const mercados = moneda === 'USD' ? c.mercados.filter((m) => m.monedaBase === 'USD') : c.mercados.filter((m) => m.monedaVenta === moneda).slice(0, 1);
    return mercados.map((m) => ({
      moneda, mercado: m.id, nombreMercado: m.nombre,
      monedasCuenta: [moneda, ...MONEDAS_PROFORMA.filter((x) => x !== moneda && x === m.monedaVenta)],
    }));
  });

/** ¿Alguna cotización de este comercio puede usar una cuenta en esa moneda? */
export const monedaDeCuentaAdmitida = (c: ConfiguracionComercial, cuenta: MonedaProforma): boolean => variantesOfrecidas(c).some((v) => v.monedasCuenta.includes(cuenta));

export function mercadoDeMoneda(c: ConfiguracionComercial, moneda: unknown, idMercado?: string): { readonly mercado: MercadoTenant; readonly moneda: MonedaProforma; readonly monedasCuenta: readonly MonedaProforma[] } {
  // En USD el mercado va siempre explícito: suponer uno daría el precio de otro país.
  const v = variantesOfrecidas(c).find((x) => x.moneda === moneda && (idMercado === undefined ? x.moneda !== 'USD' : x.mercado === idMercado));
  const mercado = v === undefined ? undefined : c.mercados.find((m) => m.id === v.mercado);
  if (v === undefined || mercado === undefined) throw new ErrorProforma('moneda-no-ofrecida', 'El comercio no vende en esa moneda');
  return { mercado, moneda: v.moneda, monedasCuenta: v.monedasCuenta };
}

/** Suma acotada: ningún importe supera el tope. */
function acotar(x: number): number {
  if (!Number.isSafeInteger(x) || x < 0 || x > IMPORTE_MAXIMO) throw invalida('El importe de la cotización es demasiado grande');
  return x;
}

/**
 * Descuento sobre la suma de productos, con el tope del rol. Misma regla que la caja: se rechaza si
 * monto / subtotal > tope / 10000, en aritmética entera. El porcentaje se compara con lo pedido, no con el monto ya
 * redondeado: el redondeo al centavo de un 5 % exacto no puede rechazar un 5 % permitido.
 */
export function aplicarDescuento(subtotal: number, d: DescuentoPedido | undefined, topeBp: number): DescuentoAplicado | undefined {
  if (d === undefined) return undefined;
  const excede = (): ErrorProforma => new ErrorProforma('descuento-excede-tope', `El descuento supera el máximo permitido para su rol (${String(topeBp / 100).replace('.', ',')} %)`);
  if (d.tipo === 'porcentaje') {
    if (!Number.isInteger(d.bp) || d.bp < 1 || d.bp > 10_000) throw invalida('El porcentaje de descuento debe estar entre 0,01 y 100');
    if (d.bp > topeBp) throw excede();
    return { tipo: 'porcentaje', bp: d.bp, monto: Math.round((subtotal * d.bp) / 10_000) };
  }
  if (!Number.isSafeInteger(d.monto) || d.monto < 1) throw invalida('El descuento debe ser un monto mayor que cero');
  if (d.monto > subtotal) throw invalida('El descuento no puede ser mayor que la suma de los productos');
  if (d.monto * 10_000 > topeBp * subtotal) throw excede();
  return { tipo: 'monto', monto: d.monto };
}

/** Adaptador de solo lectura para leer el tipo de cambio dentro de la misma transacción. */
function almacenDe(tx: SoloLectura): AlmacenCotizaciones {
  return {
    leer: async (ruta) => {
      const d = await tx.get(ruta);
      return d.existe ? (d.data() ?? null) : null;
    },
    transaccion: () => Promise.reject(new Error('Las proformas solo leen el tipo de cambio')),
  };
}

type Precio = (prod: ProductoCotizable) => number | null;

/** Precio de lista en centavos, o `null` si el producto no lo tiene. En USD es el precio base del mercado, sin tipo de cambio ni redondeo comercial. */
async function precioDeLista(tx: SoloLectura, deps: Omit<DepsProformas, 'db'>, tenantId: string, moneda: MonedaProforma, mercado: MercadoTenant): Promise<{ readonly cotizacion: CalculoProforma['cotizacion']; readonly precio: Precio }> {
  if (moneda === 'USD') {
    return {
      cotizacion: null,
      precio: (prod) => {
        const centavos = aCentavos(prod.preciosBase[mercado.id] ?? 0);
        return centavos > 0 ? centavos : null;
      },
    };
  }
  const regla = deps.redondeo[mercado.monedaVenta];
  if (regla === undefined) throw new ErrorProforma('dato-corrupto', 'Falta la regla de redondeo de la moneda');
  const cotizacion = mercado.tipoCambio === null ? null : await leerCotizacionDe(almacenDe(tx), mercado.id, deps.ahora(), { tenantId, comercial: deps.comercial });
  return {
    cotizacion,
    precio: (prod) => {
      const base = prod.preciosBase[mercado.id];
      const p = base === undefined ? undefined : precioDeMercado(base, { ...mercado, redondeo: regla }, cotizacion);
      return p?.tipo === 'precio' ? p.centavos : null;
    },
  };
}

/**
 * Calcula precios y totales SOLO con lecturas: producto y precio vigentes, tipo de cambio del mercado y redondeo del comercio.
 * Rechaza cotizar más unidades que las que hay sumando todos los almacenes. No las aparta. El mensaje no dice cuántas hay: durante
 * un conteo ciego esa cantidad se oculta al supervisor.
 * `puedeCambiarPrecios`: solo el administrador (decisión de Andres del 29/12/2026); no tiene tope y no toca el precio del producto.
 */
export async function calcularEn(tx: SoloLectura, deps: Omit<DepsProformas, 'db'>, tenantId: string, p: PedidoCalculo, topeBp: number, puedeCambiarPrecios: boolean): Promise<CalculoProforma> {
  const { mercado, moneda } = mercadoDeMoneda(deps.comercial, p.moneda, p.mercado);
  if (!Array.isArray(p.lineas) || p.lineas.length < 1 || p.lineas.length > MAX_LINEAS) throw invalida(`La cotización debe tener entre 1 y ${String(MAX_LINEAS)} productos`);
  if (new Set(p.lineas.map((l) => l.productoId)).size !== p.lineas.length) throw invalida('Hay un producto repetido: junte las cantidades en una sola línea');
  if (!puedeCambiarPrecios && p.lineas.some((l) => l.precioUnitario !== undefined)) throw new ErrorProforma('no-autorizado', 'Solo el administrador puede cambiar los precios de una cotización');
  const { cotizacion, precio: precioLista } = await precioDeLista(tx, deps, tenantId, moneda, mercado);

  const lineas: LineaProforma[] = [];
  let subtotal = 0;
  for (const l of p.lineas) {
    if (!Number.isInteger(l.cantidad) || l.cantidad < 1 || l.cantidad > MAX_CANTIDAD) throw invalida('La cantidad debe ser un número entero mayor que cero');
    const unidad = textoOpcional(l.unidad, 'La unidad', 20) ?? UNIDAD_POR_DEFECTO;
    const prod = await deps.catalogo.leerProducto(tx, tenantId, l.productoId, deps.comercial);
    if (prod === null) throw new ErrorProforma('producto-inexistente', 'Uno de los productos ya no existe');
    if (!prod.activo) throw new ErrorProforma('producto-inactivo', `El producto «${prod.nombre}» está desactivado`);
    if (prod.existencias !== undefined && l.cantidad > prod.existencias) throw new ErrorProforma('sin-existencias', `No hay existencias suficientes de «${prod.nombre}» para cotizar esa cantidad`);
    if (l.precioUnitario !== undefined && (!Number.isSafeInteger(l.precioUnitario) || l.precioUnitario < 1)) throw invalida('El precio debe ser un monto mayor que cero');
    const lista = precioLista(prod);
    const precioUnitario = l.precioUnitario ?? lista;
    if (precioUnitario === null) throw new ErrorProforma('sin-precio', `El producto «${prod.nombre}» no tiene precio en ${mercado.nombre}`);
    const total = acotar(precioUnitario * l.cantidad);
    subtotal = acotar(subtotal + total);
    lineas.push({ productoId: l.productoId, ...(prod.codigo !== undefined ? { codigo: prod.codigo } : {}), nombre: prod.nombre, unidad, cantidad: l.cantidad, precioUnitario, ...(precioUnitario !== lista ? { precioLista: lista } : {}), total });
  }
  const descuento = aplicarDescuento(subtotal, p.descuento, topeBp);
  if (p.envio !== undefined && (!Number.isSafeInteger(p.envio) || p.envio < 0)) throw invalida('El monto de envío no es válido');
  const envio = p.envio === undefined || p.envio === 0 ? undefined : acotar(p.envio);
  return {
    mercado: mercado.id, moneda, cotizacion, lineas, subtotal,
    ...(descuento !== undefined ? { descuento } : {}),
    ...(envio !== undefined ? { envio } : {}),
    total: acotar(subtotal - (descuento?.monto ?? 0) + (envio ?? 0)),
  };
}
