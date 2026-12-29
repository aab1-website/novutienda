// Venta de un pedido de WhatsApp confirmado: recibo propio, unión a una venta de caja y anulación
// (docs/arquitectura/plan-recibo-pedido-whatsapp.md, secciones A, C, D y G). El POS no abre la transacción
// ni descuenta stock: lo hace quien lleva el pedido. `preparar*` solo lee y `aplicar*` solo escribe. Los
// tipos son propios (misma forma que el puerto del pedido); el coordinador une ambos lados.
import { mercadoDe, SinCotizacionUtilizable, type CopiaCotizacion, type TransaccionIdentidad } from '@novutienda/nucleo';
import { TOTAL_MAXIMO } from './calculo.js';
import { leerConfigPos } from './config.js';
import {
  ahoraDe, auditar, cotizacionVigente, esUuid, exigirCentavos, exigirConfiguracionSoportada, exigirTenant, exigirTexto, exigirUuid, formatearNumeroRecibo,
  leerObligatorio, publicar, rutaAnulacion, rutaContadorRecibo, rutaVenta, type DepsPos,
} from './contexto.js';
import { ErrorPos } from './errores.js';
import { leerVenta } from './lectura.js';
import { centavosDeLinea } from './precio.js';
import { ORIGEN_WHATSAPP, type ActorPos, type LineaVenta, type MedioPago, type PagoVentaPos, type VentaPos } from './tipos.js';

export type FormaPagoPedido = 'qr' | 'transferencia' | 'efectivo';
const FORMAS_PAGO: readonly FormaPagoPedido[] = ['qr', 'transferencia', 'efectivo'];

/** Días hacia atrás en que una venta de caja puede ser la misma compra que un pedido. */
export const DIAS_PARECIDA = 7;
/** Ventas recientes que se leen como máximo al buscar parecidas. */
export const MAX_VENTAS_PARECIDAS_LEIDAS = 500;
/** Candidatas que viajan en la respuesta; `total` cuenta todas. */
export const MAX_PARECIDAS = 3;
/** Ítems por candidata y largo de cada nombre: quien consume la respuesta lee un cuerpo acotado. */
const MAX_ITEMS_PARECIDA = 10;
const MAX_NOMBRE_PARECIDA = 80;
/** Largo máximo del nombre del cliente, en puntos de código (el mismo que admite el pedido). */
const MAX_NOMBRE_CLIENTE = 80;
/** Diferencia máxima, en puntos básicos sobre el precio de lista, que no exige que una persona acepte el precio. */
export const TOLERANCIA_PRECIO_BP = 2_000;
export const CLIENTE_SIN_NOMBRE = 'Cliente de WhatsApp';
const MOTIVO_ANULACION = 'Anulación del pedido de WhatsApp';

/** Quien figura en la auditoría: no es una persona del comercio (mismo criterio que los pedidos en Inventarios). */
const ACTOR: ActorPos = { uid: ORIGEN_WHATSAPP, rol: 'sup' };

export interface ItemPedido {
  readonly productoId: string;
  readonly cantidad: number;
}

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
  readonly items: readonly ItemPedido[];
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

export interface EntradaParecidas {
  readonly items: readonly ItemPedido[];
  readonly celular?: string;
  /** ISO 8601: solo ventas posteriores. */
  readonly despuesDe?: string;
}

export interface ResultadoParecidas {
  readonly vistasHasta: string;
  readonly total: number;
  readonly parecidas: readonly VentaParecida[];
}

export interface VentaReciente {
  /** El documento de la venta. */
  readonly datos: Readonly<Record<string, unknown>>;
  /** Cuándo la guardó la base (marca del servidor); sin ella se usa `creadoEnMs`. */
  readonly guardadoEnMs?: number;
}

export interface LecturaVentasRecientes {
  /** Hora de la lectura según la base: la consulta contiene todo lo guardado hasta ese instante. */
  readonly leidoEnMs: number;
  readonly ventas: readonly VentaReciente[];
}

/**
 * Consulta fuera de la transacción (las transacciones no admiten consultas): las ventas con `creadoEnMs >= desdeMs`,
 * de la más reciente a la más antigua, a lo sumo `maximo`. La implementa el coordinador.
 */
export type LectorVentasRecientes = (tenantId: string, desdeMs: number, maximo: number) => Promise<LecturaVentasRecientes>;

/** Avisos de la búsqueda para el registro del servidor: solo identificadores, nunca datos de clientes. */
export type AvisoParecidas =
  | { readonly codigo: 'venta-invalida'; readonly tenantId: string; readonly ventaId: string | null }
  | { readonly codigo: 'tope-de-ventas-leidas'; readonly tenantId: string; readonly maximo: number };

/** Línea de stock asignada por quien lleva el pedido (almacén y series ya elegidos). */
export interface LineaStockPedido {
  readonly productoId: string;
  readonly almacenId: string;
  readonly cantidad: number;
  readonly series: readonly string[];
}

export type ResultadoPrepararVenta =
  | { readonly ok: true; readonly plan: unknown; readonly recibo: ReciboDePedido }
  | {
    readonly ok: false;
    readonly error: 'precio-fuera-de-rango';
    readonly lineas: readonly { readonly productoId: string; readonly enviadoCentavos: number; readonly listaCentavos: number | null }[];
  }
  | { readonly ok: false; readonly error: 'sin_cotizacion' | 'moneda-no-admitida' };

export type MotivoNoUnible = 'inexistente' | 'anulada' | 'ya-unida' | 'no-coincide';
export type ResultadoPrepararUnion =
  | { readonly ok: true; readonly plan: unknown; readonly recibo: ReciboDePedido }
  | { readonly ok: false; readonly error: 'venta-no-unible'; readonly motivo: MotivoNoUnible };

type Datos = Readonly<Record<string, unknown>>;

/** La venta de WhatsApp usa los eventos v1: un comercio que exige v2 no puede tener recibo todavía. */
export function configuracionSoportaVentaPedido(deps: DepsPos): boolean {
  try {
    exigirConfiguracionSoportada(deps);
    return true;
  } catch (e) {
    if (e instanceof ErrorPos) return false;
    throw e;
  }
}

/** Cantidad por producto, sumando líneas (almacenes) repetidas. */
function cantidades(lineas: readonly ItemPedido[]): Map<string, number> {
  const r = new Map<string, number>();
  for (const l of lineas) r.set(l.productoId, (r.get(l.productoId) ?? 0) + l.cantidad);
  return r;
}

function validarItems(items: readonly ItemPedido[]): Map<string, number> {
  if (!Array.isArray(items) || items.length === 0) throw new ErrorPos('entrada-invalida', 'El pedido no tiene productos');
  for (const i of items as readonly ItemPedido[]) {
    if (typeof i?.productoId !== 'string' || i.productoId === '' || i.productoId.includes('/')) throw new ErrorPos('entrada-invalida', 'productoId inválido');
    exigirCentavos(i.cantidad, 'cantidad', 1);
  }
  return cantidades(items);
}

/** Solo dígitos, sin el código de país de Bolivia (quedan 8) o de Argentina (quedan 10). */
function telefonoComparable(t: string): string {
  const d = t.replace(/\D/g, '');
  for (const [prefijo, resto] of [['591', 8], ['549', 10], ['54', 10]] as const) {
    if (d.startsWith(prefijo) && d.length === prefijo.length + resto) return d.slice(prefijo.length);
  }
  return d;
}

export function mismoTelefono(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  const x = telefonoComparable(a);
  return x !== '' && x === telefonoComparable(b);
}

/** Venta de caja confirmada, sin anulación pedida ni pedido unido, de los últimos días y con todo lo pedido en cantidad igual o mayor. */
function esParecida(v: VentaPos, pedido: ReadonlyMap<string, number>, ahora: number): boolean {
  if (v.estado !== 'confirmada' || v.origen !== undefined || v.pedidoUnido !== undefined || v.solicitudAnulacion !== undefined) return false;
  if (v.creadoEnMs < ahora - DIAS_PARECIDA * 86_400_000) return false;
  const vendido = cantidades(v.lineas);
  return [...pedido].every(([p, n]) => (vendido.get(p) ?? 0) >= n);
}

const numeroDe = (v: VentaPos): string => formatearNumeroRecibo(v.serie, v.receiptNo);

/** Un documento que no alcanza para compararlo y mostrarlo. */
function leerCandidata(d: Datos): VentaPos {
  const v = leerVenta(d);
  const lineaValida = (l: unknown): boolean => {
    const x = l as Partial<LineaVenta> | null;
    return typeof x?.productoId === 'string' && typeof x.nombre === 'string' && Number.isSafeInteger(x.cantidad);
  };
  if (!v.lineas.every(lineaValida) || !Number.isSafeInteger(v.creadoEnMs) || typeof v.serie !== 'string' || !Number.isSafeInteger(v.receiptNo)) {
    throw new ErrorPos('dato-corrupto', 'Documento inválido: venta');
  }
  numeroDe(v);
  new Date(v.creadoEnMs).toISOString();
  const telefono = (v.cliente as { readonly telefono?: unknown } | undefined)?.telefono;
  if (telefono !== undefined && typeof telefono !== 'string') throw new ErrorPos('dato-corrupto', 'Documento inválido: venta');
  return v;
}

/** Ventas de caja que podrían ser la misma compra: primero mismo teléfono, luego coincidencia exacta, luego la más reciente. */
export async function buscarVentasParecidas(
  deps: Pick<DepsPos, 'ahora'> & { readonly avisar?: (aviso: AvisoParecidas) => void },
  leerVentasRecientes: LectorVentasRecientes,
  tenantId: string,
  entrada: EntradaParecidas,
): Promise<ResultadoParecidas> {
  exigirTenant(tenantId);
  const pedido = validarItems(entrada.items);
  const ahora = (deps.ahora ?? Date.now)();
  const despuesMs = entrada.despuesDe === undefined ? undefined : Date.parse(entrada.despuesDe);
  // Lo futuro lo rechaza quien recibe el cuerpo: aquí el reloj propio no es el de la base que fechó la lectura.
  if (despuesMs !== undefined && !Number.isFinite(despuesMs)) throw new ErrorPos('entrada-invalida', 'despuesDe inválido');
  const { leidoEnMs, ventas: docs } = await leerVentasRecientes(tenantId, ahora - DIAS_PARECIDA * 86_400_000, MAX_VENTAS_PARECIDAS_LEIDAS);
  if (docs.length >= MAX_VENTAS_PARECIDAS_LEIDAS) deps.avisar?.({ codigo: 'tope-de-ventas-leidas', tenantId, maximo: MAX_VENTAS_PARECIDAS_LEIDAS });
  const candidatas = docs
    .flatMap(({ datos: d, guardadoEnMs }) => {
      // Un documento dañado no frena el pedido; al unir o cobrar, el mismo documento sí falla.
      try {
        const v = leerCandidata(d);
        // Ya vista: estaba guardada cuando se hizo la búsqueda anterior.
        return despuesMs === undefined || (guardadoEnMs ?? v.creadoEnMs) > despuesMs ? [v] : [];
      } catch (e) {
        if (!(e instanceof ErrorPos || e instanceof RangeError)) throw e;
        deps.avisar?.({ codigo: 'venta-invalida', tenantId, ventaId: esUuid(d['ventaId']) ? d['ventaId'] : null });
        return [];
      }
    })
    .filter((v) => esParecida(v, pedido, ahora))
    .map((v) => {
      const vendido = cantidades(v.lineas);
      return {
        v,
        vendido,
        mismoTelefono: mismoTelefono(entrada.celular, v.cliente?.telefono),
        exacta: vendido.size === pedido.size && [...pedido].every(([p, n]) => vendido.get(p) === n),
      };
    })
    .sort((a, b) => Number(b.mismoTelefono) - Number(a.mismoTelefono) || Number(b.exacta) - Number(a.exacta) || b.v.creadoEnMs - a.v.creadoEnMs);
  const parecidas = candidatas.slice(0, MAX_PARECIDAS).map(({ v, vendido, exacta, mismoTelefono: igual }): VentaParecida => ({
    ventaId: v.ventaId,
    numero: numeroDe(v),
    fecha: new Date(v.creadoEnMs).toISOString(),
    moneda: v.moneda,
    totalCentavos: v.total,
    exacta,
    mismoTelefono: igual,
    // Primero los productos del pedido, para que el recorte no los deje fuera.
    items: [...vendido]
      .sort(([a], [b]) => Number(pedido.has(b)) - Number(pedido.has(a)))
      .slice(0, MAX_ITEMS_PARECIDA)
      .map(([productoId, cantidad]) => ({
        productoId,
        nombre: Array.from(v.lineas.find((l) => l.productoId === productoId)?.nombre ?? '').slice(0, MAX_NOMBRE_PARECIDA).join(''),
        cantidad,
      })),
    totalItems: vendido.size,
  }));
  return { vistasHasta: new Date(leidoEnMs).toISOString(), total: candidatas.length, parecidas };
}

// ---- Venta con recibo propio -----------------------------------------------------------------------------------

interface PlanVenta {
  readonly tenantId: string;
  readonly pedido: VentaPedido;
  readonly ventaId: string;
  readonly ahora: number;
  readonly mercado: string;
  readonly cotizacion: CopiaCotizacion<string> | null;
  readonly serie: string;
  readonly receiptNo: number;
  readonly cliente?: { readonly nombre: string; readonly telefono?: string };
  readonly productos: ReadonlyMap<string, { readonly nombre: string; readonly garantiaMeses?: number; readonly precio: number; readonly lista: number | null }>;
  readonly diferencias: readonly { readonly productoId: string; readonly enviadoCentavos: number; readonly listaCentavos: number | null }[];
}

function clienteDe(c: VentaPedido['cliente']): PlanVenta['cliente'] {
  const celular = c?.celular;
  if (celular !== undefined && (typeof celular !== 'string' || !/^\d{8,15}$/.test(celular))) throw new ErrorPos('entrada-invalida', 'El celular debe tener de 8 a 15 dígitos');
  const crudo = c?.nombre;
  if (crudo !== undefined && (typeof crudo !== 'string' || crudo.trim() === '' || Array.from(crudo).length > MAX_NOMBRE_CLIENTE)) {
    throw new ErrorPos('entrada-invalida', `cliente.nombre es obligatorio (texto de hasta ${MAX_NOMBRE_CLIENTE} caracteres)`);
  }
  const nombre = crudo?.trim();
  if (nombre === undefined && celular === undefined) return undefined;
  return { nombre: nombre ?? CLIENTE_SIN_NOMBRE, ...(celular !== undefined ? { telefono: celular } : {}) };
}

/**
 * Lee precios, cotización y contador y arma la venta (no escribe). El número es el correlativo de la misma serie de
 * la caja. No exige turno. El precio es el del pedido; si difiere más de 20 % del de lista, o no hay precio de lista,
 * exige `preciosAceptados`.
 */
export async function prepararVentaPedido(
  deps: DepsPos,
  tx: TransaccionIdentidad,
  tenantId: string,
  entrada: VentaPedido & { readonly ventaId: string },
): Promise<ResultadoPrepararVenta> {
  exigirTenant(tenantId);
  exigirConfiguracionSoportada(deps);
  const ventaId = exigirUuid(entrada.ventaId, 'ventaId');
  exigirTexto(entrada.pedidoId, 'pedidoId');
  const pedido = validarItems(entrada.items);
  if (pedido.size !== entrada.items.length) throw new ErrorPos('entrada-invalida', 'Un producto no puede repetirse en el pedido');
  if (!FORMAS_PAGO.includes(entrada.formaPago)) throw new ErrorPos('pagos-invalidos', 'Forma de pago desconocida');
  const precios = new Map(entrada.precios.map((p) => [p.productoId, exigirCentavos(p.precioCentavos, 'precioCentavos', 1)]));
  if (precios.size !== entrada.precios.length || precios.size !== pedido.size || [...pedido.keys()].some((p) => !precios.has(p))) {
    throw new ErrorPos('entrada-invalida', 'Los precios deben corresponder a los productos del pedido, uno por producto');
  }
  const total = [...pedido].reduce((s, [p, n]) => s + n * (precios.get(p) as number), 0);
  if (!Number.isSafeInteger(total) || total > TOTAL_MAXIMO) throw new ErrorPos('entrada-invalida', 'El total de la venta es demasiado grande');
  if (entrada.totalCentavos !== total) throw new ErrorPos('entrada-invalida', 'El total no coincide con las cantidades y precios');
  const cliente = clienteDe(entrada.cliente);
  const mercado = deps.comercial.mercados.find((m) => m.monedaVenta === entrada.moneda);
  if (mercado === undefined) return { ok: false, error: 'moneda-no-admitida' };
  const ahora = ahoraDe(deps);
  let cotizacion: CopiaCotizacion<string> | null = null;
  if (mercadoDe(deps.comercial, mercado.id)?.tipoCambio != null) {
    try {
      cotizacion = await cotizacionVigente(deps, tx, tenantId, mercado.id);
    } catch (e) {
      if (e instanceof SinCotizacionUtilizable) return { ok: false, error: 'sin_cotizacion' };
      throw e;
    }
  }
  const productos = new Map<string, { nombre: string; garantiaMeses?: number; precio: number; lista: number | null }>();
  const diferencias: { productoId: string; enviadoCentavos: number; listaCentavos: number | null }[] = [];
  const fuera: { productoId: string; enviadoCentavos: number; listaCentavos: number | null }[] = [];
  for (const { productoId } of entrada.items) {
    const prod = await deps.catalogo.leerProducto(tx, tenantId, productoId, deps.comercial);
    if (prod === null) throw new ErrorPos('producto-inexistente', 'El producto no existe');
    let lista: number | null = null;
    try {
      lista = centavosDeLinea({ mercado, moneda: entrada.moneda, base: prod.preciosBase[mercado.id], nombre: prod.nombre, cotizacion, redondeo: deps.redondeo });
    } catch (e) {
      if (!(e instanceof ErrorPos && e.codigo === 'sin-precio')) throw e;
    }
    const precio = precios.get(productoId) as number;
    productos.set(productoId, { nombre: prod.nombre, precio, lista, ...(prod.garantiaMeses !== undefined ? { garantiaMeses: prod.garantiaMeses } : {}) });
    const linea = { productoId, enviadoCentavos: precio, listaCentavos: lista };
    if (precio !== lista) diferencias.push(linea);
    // En enteros: el 20 % exacto queda dentro.
    if (lista === null || Math.abs(precio - lista) * 10_000 > TOLERANCIA_PRECIO_BP * lista) fuera.push(linea);
  }
  if (fuera.length > 0 && entrada.preciosAceptados !== true) return { ok: false, error: 'precio-fuera-de-rango', lineas: fuera };
  const config = await leerConfigPos(tx, tenantId, deps.comercial);
  const cont = await leerObligatorio(tx, rutaContadorRecibo(tenantId, config.serieRecibo));
  const ultimo = cont === undefined ? 0 : cont['ultimo'];
  if (typeof ultimo !== 'number' || !Number.isSafeInteger(ultimo) || ultimo < 0) throw new ErrorPos('dato-corrupto', 'El contador del recibo es inválido');
  const receiptNo = ultimo + 1;
  const plan: PlanVenta = {
    tenantId, pedido: entrada, ventaId, ahora, mercado: mercado.id, cotizacion, serie: config.serieRecibo, receiptNo, productos, diferencias,
    ...(cliente !== undefined ? { cliente } : {}),
  };
  const recibo: ReciboDePedido = {
    numero: formatearNumeroRecibo(config.serieRecibo, receiptNo), ventaId, unido: false, formaPago: entrada.formaPago, moneda: entrada.moneda, totalCentavos: total,
  };
  return { ok: true, plan, recibo };
}

/**
 * Escribe la venta, el contador, el evento y la auditoría. `lineas` es el stock asignado, que solo trae los productos
 * que controlan stock: los demás entran en la venta igual (como en la caja), en `tienda` y sin series.
 */
export function aplicarVentaPedido(tx: TransaccionIdentidad, planOpaco: unknown, lineas: readonly LineaStockPedido[]): void {
  const plan = planOpaco as PlanVenta;
  const { tenantId, ventaId, ahora, pedido } = plan;
  const pedidas = cantidades(pedido.items);
  const asignadas = cantidades(lineas);
  if ([...asignadas].some(([p, n]) => pedidas.get(p) !== n)) throw new ErrorPos('entrada-invalida', 'Las líneas de stock no coinciden con el pedido');
  const todas: readonly LineaStockPedido[] = [
    ...lineas,
    ...pedido.items.filter((i) => !asignadas.has(i.productoId)).map((i) => ({ productoId: i.productoId, cantidad: i.cantidad, almacenId: 'tienda', series: [] })),
  ];
  const lineasVenta: LineaVenta[] = todas.map((l) => {
    const p = plan.productos.get(l.productoId);
    if (p === undefined) throw new ErrorPos('entrada-invalida', 'Las líneas de stock no coinciden con el pedido');
    return {
      productoId: l.productoId, nombre: p.nombre, cantidad: l.cantidad, precioUnitario: p.precio, almacenId: l.almacenId, series: [...l.series],
      ...(p.garantiaMeses !== undefined ? { garantiaMeses: p.garantiaMeses } : {}),
      ...(p.lista !== null ? { precioLista: p.lista } : {}),
    };
  });
  const total = pedido.totalCentavos;
  const pago: PagoVentaPos = {
    medio: pedido.formaPago, moneda: pedido.moneda, monto: total, ...(pedido.formaPago === 'qr' ? { registradoPor: ORIGEN_WHATSAPP } : {}),
  };
  const venta: VentaPos = {
    ventaId,
    turnoId: ORIGEN_WHATSAPP,
    cajaId: ORIGEN_WHATSAPP,
    cajeroUid: ORIGEN_WHATSAPP,
    origen: ORIGEN_WHATSAPP,
    pedidoId: pedido.pedidoId,
    estado: 'confirmada',
    moneda: pedido.moneda,
    mercado: plan.mercado,
    cotizacion: plan.cotizacion,
    lineas: lineasVenta,
    subtotal: total,
    total,
    pagos: [pago],
    ...(plan.cliente !== undefined ? { cliente: plan.cliente } : {}),
    serie: plan.serie,
    receiptNo: plan.receiptNo,
    creadoEnMs: ahora,
  };
  const numeroRecibo = formatearNumeroRecibo(plan.serie, plan.receiptNo);
  tx.set(rutaContadorRecibo(tenantId, plan.serie), { ultimo: plan.receiptNo, serie: plan.serie });
  tx.create(rutaVenta(tenantId, ventaId), { ...venta, creadoEn: tx.marcaTiempoServidor() });
  publicar(tx, {
    tenantId,
    tipo: 'venta.confirmada',
    clave: `venta-confirmada.${ventaId}`,
    ocurridoEnMs: ahora,
    datos: {
      ventaId,
      turnoId: ORIGEN_WHATSAPP,
      cajaId: ORIGEN_WHATSAPP,
      cajeroUid: ORIGEN_WHATSAPP,
      numeroRecibo,
      moneda: venta.moneda,
      total,
      cotizacion: plan.cotizacion,
      // El precio de lista es de la venta guardada; el contrato del evento no lo lleva.
      lineas: lineasVenta.map((l) => ({
        productoId: l.productoId, nombre: l.nombre, cantidad: l.cantidad, precioUnitario: l.precioUnitario, almacenId: l.almacenId, series: l.series,
        ...(l.garantiaMeses !== undefined ? { garantiaMeses: l.garantiaMeses } : {}),
      })),
      pagos: [{ medio: pago.medio, moneda: pago.moneda, monto: pago.monto }],
      ...(plan.cliente !== undefined ? { cliente: plan.cliente } : {}),
      origen: ORIGEN_WHATSAPP,
      pedidoId: pedido.pedidoId,
    },
  });
  auditar(tx, tenantId, ACTOR, {
    accion: 'pos.venta.whatsapp',
    ruta: rutaVenta(tenantId, ventaId),
    despues: {
      ventaId, pedidoId: pedido.pedidoId, moneda: venta.moneda, total, receiptNo: numeroRecibo, lineas: lineasVenta.length,
      ...(plan.diferencias.length > 0
        ? { diferenciasDePrecio: plan.diferencias.map((d) => ({ ...d })), preciosAceptados: pedido.preciosAceptados }
        : {}),
    },
  });
}

// ---- Unión con una venta de caja ---------------------------------------------------------------------------------

function formaDePago(v: VentaPos): ReciboDePedido['formaPago'] {
  const medios = new Set<MedioPago>(v.pagos.map((p) => p.medio));
  const [unico] = [...medios];
  return medios.size === 1 && unico !== undefined ? unico : 'mixto';
}

const reciboDeVenta = (v: VentaPos, unido: boolean): ReciboDePedido => ({
  numero: numeroDe(v), ventaId: v.ventaId, unido, formaPago: formaDePago(v), moneda: v.moneda, totalCentavos: v.total,
});

async function leerVentaSiExiste(tx: TransaccionIdentidad, tenantId: string, ventaId: string): Promise<{ raw: Datos; venta: VentaPos } | null> {
  const raw = await leerObligatorio(tx, rutaVenta(tenantId, ventaId));
  return raw === undefined ? null : { raw, venta: leerVenta(raw) };
}

interface PlanUnion {
  readonly tenantId: string;
  readonly pedidoId: string;
  readonly ventaId: string;
  readonly raw: Datos;
  readonly ahora: number;
}

/** `ventaId` es la venta de caja elegida: debe cumplir el criterio de parecida. Precio, pago y cliente son los de ella. */
export async function prepararUnionPedido(
  deps: DepsPos,
  tx: TransaccionIdentidad,
  tenantId: string,
  entrada: { readonly pedidoId: string; readonly ventaId: string; readonly items: readonly ItemPedido[] },
): Promise<ResultadoPrepararUnion> {
  exigirTenant(tenantId);
  const pedidoId = exigirTexto(entrada.pedidoId, 'pedidoId');
  const pedido = validarItems(entrada.items);
  const no = (motivo: MotivoNoUnible): ResultadoPrepararUnion => ({ ok: false, error: 'venta-no-unible', motivo });
  if (!esUuid(entrada.ventaId)) return no('inexistente');
  const ventaId = entrada.ventaId.toLowerCase();
  const leida = await leerVentaSiExiste(tx, tenantId, ventaId);
  if (leida === null) return no('inexistente');
  const { venta, raw } = leida;
  if (venta.estado === 'anulada') return no('anulada');
  if (venta.pedidoUnido !== undefined) return no('ya-unida');
  const ahora = ahoraDe(deps);
  if (!esParecida(venta, pedido, ahora)) return no('no-coincide');
  const plan: PlanUnion = { tenantId, pedidoId, ventaId, raw, ahora };
  return { ok: true, plan, recibo: reciboDeVenta(venta, true) };
}

/** La venta de caja solo gana `pedidoUnido`: no cambia su origen, sus totales ni su turno. */
export function aplicarUnionPedido(tx: TransaccionIdentidad, planOpaco: unknown): void {
  const p = planOpaco as PlanUnion;
  tx.set(rutaVenta(p.tenantId, p.ventaId), { ...p.raw, pedidoUnido: { pedidoId: p.pedidoId, enMs: p.ahora } });
  auditar(tx, p.tenantId, ACTOR, { accion: 'pos.venta.unir-pedido', ruta: rutaVenta(p.tenantId, p.ventaId), despues: { ventaId: p.ventaId, pedidoId: p.pedidoId } });
}

// ---- Lectura y anulación -------------------------------------------------------------------------------------------

export interface ReferenciaReciboPedido {
  readonly pedidoId: string;
  /** El `ventaId` derivado del pedido (venta con recibo propio). */
  readonly ventaId: string;
  /** Presente si el pedido se unió a una venta de caja. */
  readonly ventaUnidaId?: string;
}

/** Lo registrado para un pedido ya confirmado (respuesta `repetida`), o `null` si no tiene recibo. */
export async function leerReciboPedido(tx: TransaccionIdentidad, tenantId: string, ref: ReferenciaReciboPedido): Promise<ReciboDePedido | null> {
  exigirTenant(tenantId);
  const unida = ref.ventaUnidaId !== undefined;
  const leida = await leerVentaSiExiste(tx, tenantId, exigirUuid(ref.ventaUnidaId ?? ref.ventaId, 'ventaId'));
  if (leida === null || (!unida && leida.venta.pedidoId !== ref.pedidoId)) return null;
  return reciboDeVenta(leida.venta, unida);
}

type PlanAnulacion =
  | { readonly tipo: 'nada' }
  | { readonly tipo: 'desunir'; readonly tenantId: string; readonly pedidoId: string; readonly ventaId: string; readonly raw: Datos }
  | { readonly tipo: 'anular'; readonly tenantId: string; readonly pedidoId: string; readonly raw: Datos; readonly venta: VentaPos; readonly ahora: number };

/** Solo lee. `null`: el pedido no tiene recibo. No exige turno ni toca la caja. */
export async function prepararAnulacionPedido(
  deps: DepsPos,
  tx: TransaccionIdentidad,
  tenantId: string,
  ref: ReferenciaReciboPedido,
): Promise<{ readonly plan: unknown; readonly recibo: { readonly numero: string; readonly unido: boolean } } | null> {
  exigirTenant(tenantId);
  const unido = ref.ventaUnidaId !== undefined;
  const ventaId = exigirUuid(ref.ventaUnidaId ?? ref.ventaId, 'ventaId');
  const leida = await leerVentaSiExiste(tx, tenantId, ventaId);
  if (leida === null) return null;
  const { venta, raw } = leida;
  const recibo = { numero: numeroDe(venta), unido };
  let plan: PlanAnulacion;
  if (unido) {
    plan = venta.pedidoUnido?.pedidoId === ref.pedidoId ? { tipo: 'desunir', tenantId, pedidoId: ref.pedidoId, ventaId, raw } : { tipo: 'nada' };
  } else {
    if (venta.pedidoId !== ref.pedidoId) return null;
    const yaAnulada = venta.estado === 'anulada' || (await tx.get(rutaAnulacion(tenantId, ventaId))).existe;
    plan = yaAnulada ? { tipo: 'nada' } : { tipo: 'anular', tenantId, pedidoId: ref.pedidoId, raw, venta, ahora: ahoraDe(deps) };
  }
  return { plan, recibo };
}

/** El stock lo devuelve quien lleva el pedido; aquí se anula la venta (recibo propio) o se quita la unión. */
export function aplicarAnulacionPedido(tx: TransaccionIdentidad, planOpaco: unknown): void {
  const p = planOpaco as PlanAnulacion;
  if (p.tipo === 'nada') return;
  if (p.tipo === 'desunir') {
    const sinUnion: Record<string, unknown> = { ...p.raw };
    delete sinUnion['pedidoUnido'];
    tx.set(rutaVenta(p.tenantId, p.ventaId), sinUnion);
    auditar(tx, p.tenantId, ACTOR, { accion: 'pos.venta.desunir-pedido', ruta: rutaVenta(p.tenantId, p.ventaId), despues: { ventaId: p.ventaId, pedidoId: p.pedidoId } });
    return;
  }
  const { tenantId, venta, ahora, pedidoId } = p;
  const { ventaId } = venta;
  const reembolsos = venta.pagos
    .filter((x) => x.medio !== 'credito')
    .map((x) => ({ medio: x.medio, moneda: x.moneda, monto: x.monto - (x.cambio ?? 0) }));
  tx.set(rutaVenta(tenantId, ventaId), { ...p.raw, estado: 'anulada', anuladaEnMs: ahora });
  tx.create(rutaAnulacion(tenantId, ventaId), {
    ventaId,
    turnoId: ORIGEN_WHATSAPP,
    turnoIdReembolso: ORIGEN_WHATSAPP,
    origen: ORIGEN_WHATSAPP,
    pedidoId,
    moneda: venta.moneda,
    motivo: MOTIVO_ANULACION,
    motivoAprobador: '',
    solicitadoPor: ORIGEN_WHATSAPP,
    aprobadoPor: ORIGEN_WHATSAPP,
    reembolsos,
    creditoCancelado: 0,
    creadoEnMs: ahora,
    creadoEn: tx.marcaTiempoServidor(),
  });
  publicar(tx, {
    tenantId,
    tipo: 'venta.anulada',
    clave: `venta-anulada.${ventaId}`,
    ocurridoEnMs: ahora,
    datos: {
      ventaId,
      turnoId: ORIGEN_WHATSAPP,
      motivo: MOTIVO_ANULACION,
      anuladaPor: ORIGEN_WHATSAPP,
      aprobadoPor: ORIGEN_WHATSAPP,
      lineas: venta.lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad, almacenId: l.almacenId, series: l.series })),
      reembolsos,
      turnoIdReembolso: ORIGEN_WHATSAPP,
      origen: ORIGEN_WHATSAPP,
      pedidoId,
    },
  });
  auditar(tx, tenantId, ACTOR, {
    accion: 'pos.anulacion.whatsapp',
    ruta: rutaAnulacion(tenantId, ventaId),
    antes: { estado: 'confirmada' },
    despues: { estado: 'anulada', pedidoId, reembolso: reembolsos.reduce((s, r) => s + r.monto, 0) },
  });
}
