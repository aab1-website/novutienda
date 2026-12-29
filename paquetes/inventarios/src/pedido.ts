import {
  consumir,
  registrarAuditoria,
  type BaseDatosIdentidad,
  type DatosPedidoConfirmadoV1,
  type DatosVentaAnuladaV1,
  type DatosVentaAnuladaV2,
  type EjecutorTransacciones,
  type RedondeoPorMoneda,
  type SobreEvento,
  type TransaccionBandeja,
  type TransaccionIdentidad,
} from '@novutienda/nucleo';
import { EntradaInvalida, EstadoInvalido, ErrorInventario, OperacionConflicto, StockInsuficiente, type Faltante } from './errores.js';
import { hashSalida, aplicarReversion, aplicarSalida, idOperacionReversion, idOperacionSalida, prepararReversion, prepararSalida, type LineaResuelta, type ReferenciaSalida } from './puerto.js';
import { exigirCantidad, exigirProducto, exigirSegmento, exigirTenant, MAX_LINEAS } from './ids.js';
import { verificarFirma } from '@novutienda/nucleo/servidor';
import { Lector, Trabajo, ahoraMs, type Autor, type Datos } from './motor.js';
import type {
  FormaPagoPedido,
  LineaPrecioFueraDeRango,
  MotivoPuertoNoDisponible,
  MotivoSinRecibo,
  MotivoVentaNoUnible,
  PuertoVentaPedido,
  ReciboDePedido,
  VentaParecida,
  VentaPedido,
} from './venta-pedido.js';
import { valorarPedido, type OpcionesValorLista } from './valor-lista.js';


/** Actor de las operaciones originadas por el sistema (pedidos y anulaciones por evento). */
export const ACTOR_SISTEMA: Autor = { uid: 'sistema-pedidos', rol: 'sup' };
export const ALMACEN_PEDIDOS = 'tienda';
export const CONSUMIDOR = 'inventarios';

/**
 * Versiones de cada evento que Inventarios entiende. `venta.anulada` v2 solo cambia la moneda de los reembolsos,
 * que el manejador no lee; `pedido.confirmado` sigue en la 1 (los pedidos v2 aún no tienen emisor).
 */
export const VERSIONES_CONSUMO_INVENTARIOS = { 'venta.anulada': [1, 2], 'pedido.confirmado': [1] } as const;

/** El pedido ya fue anulado (`nc-anula-{id}`): confirmarlo no descuenta. El borde responde 409 `pedido-anulado`. */
export class PedidoAnulado extends ErrorInventario {
  constructor(readonly pedidoId: string) {
    super('failed-precondition', `El pedido ${pedidoId} ya fue anulado`);
    this.name = 'PedidoAnulado';
  }
}

export interface ItemPedido {
  readonly productoId: string;
  readonly cantidad: number;
}

export type ResultadoPedido =
  | { readonly ok: true; readonly operacionId: string; readonly repetida: boolean; readonly lineas: readonly LineaResuelta[] }
  | { readonly ok: false; readonly faltantes: readonly Faltante[] };

/** Cómo se trata el `venta` de un cuerpo firmado dentro de la transacción. */
interface VentaEnCurso {
  readonly puerto: PuertoVentaPedido | undefined;
  readonly datos: VentaCuerpo;
  /** Sin recibo por el estado del comercio: el pedido descuenta stock como siempre. */
  readonly motivoSinRecibo?: MotivoPuertoNoDisponible;
}

type ResultadoConfirmacion =
  | (Extract<ResultadoPedido, { ok: true }> & { readonly recibo?: ReciboDePedido | null; readonly motivoSinRecibo?: MotivoSinRecibo })
  | Extract<ResultadoPedido, { ok: false }>
  | { readonly ok: false; readonly error: 'precio-fuera-de-rango'; readonly lineas: readonly LineaPrecioFueraDeRango[] }
  | { readonly ok: false; readonly error: 'sin_cotizacion' | 'moneda-no-admitida' }
  | { readonly ok: false; readonly error: 'venta-no-unible'; readonly motivo: MotivoVentaNoUnible };

/**
 * Confirma un pedido de WhatsApp: descuenta SIEMPRE de `tienda` (la serie más antigua en los
 * productos con serie). Operación `nc-{pedidoId}`: mismo contenido = misma respuesta; otro
 * contenido = `OperacionConflicto`. Sin stock rechaza SIN escribir el pedido y devuelve los faltantes
 * (queda solo la auditoría), de modo que un reintento tras reponer puede confirmarse.
 */
export async function confirmarPedido(
  tx: TransaccionIdentidad,
  e: { tenantId: string; pedidoId: string; items: readonly ItemPedido[]; nota?: string },
  por: Autor = ACTOR_SISTEMA,
  opciones: OpcionesValorLista = {},
): Promise<ResultadoPedido> {
  // Sin `venta` no hay puerto: solo salen las dos formas de `ResultadoPedido`.
  return (await confirmar(tx, e, por, opciones)) as ResultadoPedido;
}

/** El puerto es opcional, pero un pedido con recibo registrado no se puede tratar sin él. */
function exigirPuerto(puerto: PuertoVentaPedido | undefined): PuertoVentaPedido {
  if (puerto === undefined) throw new Error('El pedido tiene recibo y no se entregó PuertoVentaPedido');
  return puerto;
}

const texto = (x: unknown): string | undefined => (typeof x === 'string' && x !== '' ? x : undefined);

type LineaPedida = { readonly productoId: string; readonly cantidad: number; readonly almacenId: string };

/**
 * La huella cubre TODAS las líneas pedidas. Las operaciones anteriores guardaban solo la de las líneas que controlan stock:
 * se acepta también esa (las operaciones con campos de recibo son posteriores y no la usan).
 */
async function mismaHuella(lector: Lector, previa: Datos, lineas: readonly LineaPedida[]): Promise<boolean> {
  if (previa['hashCarga'] === hashSalida(lineas)) return true;
  if (previa['ventaId'] !== undefined || previa['ventaUnidaId'] !== undefined || previa['motivoSinRecibo'] !== undefined) return false;
  const conStock = await Promise.all(lineas.map(async (l) => typeof (await lector.leer('productos', l.productoId))?.['stockTotal'] === 'number'));
  return previa['hashCarga'] === hashSalida(lineas.filter((_, i) => conStock[i]));
}

async function confirmar(
  tx: TransaccionIdentidad,
  e: { tenantId: string; pedidoId: string; items: readonly ItemPedido[]; nota?: string },
  por: Autor,
  opciones: OpcionesValorLista,
  venta?: VentaEnCurso,
): Promise<ResultadoConfirmacion> {
  const tenantId = exigirTenant(e.tenantId);
  const pedidoId = exigirSegmento(e.pedidoId, 'pedidoId');
  if (!Array.isArray(e.items) || e.items.length < 1 || e.items.length > MAX_LINEAS) throw new EntradaInvalida(`items debe tener entre 1 y ${MAX_LINEAS} elementos`);
  const lineas = e.items.map((i) => ({
    productoId: exigirProducto(i.productoId),
    cantidad: exigirCantidad(i.cantidad),
    almacenId: ALMACEN_PEDIDOS,
  }));
  const ref: ReferenciaSalida = { tipo: 'pedido', id: pedidoId };
  const opId = idOperacionSalida(ref);
  const lector = new Lector(tx, tenantId);
  const [previa, anulada] = await Promise.all([lector.leer('operaciones', opId), lector.leer('operaciones', idOperacionReversion(ref))]);
  if (anulada !== undefined) throw new PedidoAnulado(pedidoId);
  if (previa !== undefined) {
    if (!(await mismaHuella(lector, previa, lineas))) throw new OperacionConflicto(opId);
    const guardadas = ((previa['resultado'] as Datos | undefined)?.['lineas'] ?? []) as LineaResuelta[];
    const repetida = { ok: true, operacionId: opId, repetida: true, lineas: guardadas } as const;
    if (venta === undefined) return repetida;
    const motivo = texto(previa['motivoSinRecibo']) as MotivoSinRecibo | undefined;
    if (motivo !== undefined) return { ...repetida, recibo: null, motivoSinRecibo: motivo };
    const ventaUnidaId = texto(previa['ventaUnidaId']);
    const recibo = ventaUnidaId === undefined && texto(previa['ventaId']) === undefined
      ? null
      : await exigirPuerto(venta.puerto).leerRecibo(tx, tenantId, { pedidoId, ...(ventaUnidaId !== undefined ? { ventaUnidaId } : {}) });
    return recibo === null ? { ...repetida, recibo: null, motivoSinRecibo: 'confirmado-sin-venta' } : { ...repetida, recibo };
  }
  const nota = e.nota === undefined || e.nota === '' ? undefined : exigirNota(e.nota);
  const hashCarga = hashSalida(lineas);
  const items = lineas.map((l) => ({ productoId: l.productoId, cantidad: l.cantidad }));
  const conRecibo = venta !== undefined && venta.motivoSinRecibo === undefined ? venta.datos : undefined;

  // Unión con una venta de caja: sin precio ni stock; la operación queda sin líneas ni movimientos.
  if (conRecibo?.parecidas !== undefined && 'unirA' in conRecibo.parecidas) {
    const puerto = exigirPuerto(venta?.puerto);
    const union = await puerto.prepararUnion(tx, tenantId, { pedidoId, ventaId: conRecibo.parecidas.unirA, items });
    if (!union.ok) return { ok: false, error: union.error, motivo: union.motivo };
    const vacio = { ...new Trabajo(lector).plan(), tipo: 'salida' as const, lineas: [] };
    aplicarSalida(tx, vacio, ref, por, nota, undefined, { hashCarga, extra: { ventaUnidaId: conRecibo.parecidas.unirA } });
    puerto.aplicarUnion(tx, union.plan);
    return { ok: true, operacionId: opId, repetida: false, lineas: [], recibo: union.recibo };
  }

  try {
    let preparada: { readonly puerto: PuertoVentaPedido; readonly plan: unknown; readonly recibo: ReciboDePedido } | undefined;
    if (conRecibo !== undefined) {
      const puerto = exigirPuerto(venta?.puerto);
      const v = await puerto.prepararVenta(tx, tenantId, {
        pedidoId,
        items,
        formaPago: conRecibo.formaPago,
        moneda: conRecibo.moneda,
        precios: conRecibo.precios,
        totalCentavos: conRecibo.totalCentavos,
        ...(conRecibo.cliente !== undefined ? { cliente: conRecibo.cliente } : {}),
        preciosAceptados: conRecibo.preciosAceptados === true,
      });
      if (!v.ok) return v;
      preparada = { puerto, plan: v.plan, recibo: v.recibo };
    }
    const plan = await prepararSalida(tx, tenantId, lineas);
    // D1: valor a precio de lista y cotización del momento, congelados en la operación (lecturas antes de escribir).
    // Un pedido con recibo no lo lleva: su importe está en la venta.
    const valorLista = preparada === undefined ? await valorarPedido(tx, tenantId, lineas, ahoraMs(), opciones) : undefined;
    const extra = preparada !== undefined
      ? { ventaId: preparada.recibo.ventaId }
      : venta?.motivoSinRecibo !== undefined ? { motivoSinRecibo: venta.motivoSinRecibo } : undefined;
    aplicarSalida(tx, plan, ref, por, nota, valorLista, { hashCarga, ...(extra !== undefined ? { extra } : {}) });
    preparada?.puerto.aplicarVenta(tx, preparada.plan, plan.lineas);
    const hecho = { ok: true, operacionId: opId, repetida: false, lineas: plan.lineas } as const;
    if (venta === undefined) return hecho;
    if (preparada !== undefined) return { ...hecho, recibo: preparada.recibo };
    return { ...hecho, recibo: null, ...(venta.motivoSinRecibo !== undefined ? { motivoSinRecibo: venta.motivoSinRecibo } : {}) };
  } catch (error) {
    if (!(error instanceof StockInsuficiente)) throw error;
    registrarAuditoria(tx, {
      tenantId,
      uid: por.uid,
      rol: por.rol,
      accion: 'inventarios.pedido-rechazado',
      ruta: `operaciones/${opId}`,
      resumenDespues: {
        pedidoId,
        faltantes: error.faltantes.map((f) => ({ productoId: f.productoId, pedido: f.pedido, disponible: f.disponible })),
      },
    });
    return { ok: false, faltantes: error.faltantes };
  }
}

export type ResultadoAnulacion =
  | { readonly ok: true; readonly operacionId: string; readonly repetida: boolean; readonly recibo?: { readonly numero: string; readonly unido: boolean } }
  | { readonly ok: false; readonly error: 'pedido-no-encontrado' };

/**
 * Anula un pedido confirmado (completo, sin plazo): devuelve stock y series a la tienda y graba `nc-anula-{pedidoId}`.
 * Repetir la anulación no escribe nada. Un pedido sin confirmación registrada (incluido el rechazado por stock) devuelve
 * `pedido-no-encontrado`. Una serie que ya no está vendida en ese pedido o un producto borrado lanzan un error de inventario.
 * Con recibo, el puerto lo anula en la misma transacción; en un pedido unido no hay líneas que devolver.
 */
export async function anularPedido(
  tx: TransaccionIdentidad,
  e: { tenantId: string; pedidoId: string; anuladoEn?: string },
  por: Autor = ACTOR_SISTEMA,
  ventaPedido?: PuertoVentaPedido,
): Promise<ResultadoAnulacion> {
  const tenantId = exigirTenant(e.tenantId);
  const pedidoId = exigirSegmento(e.pedidoId, 'pedidoId');
  const ref: ReferenciaSalida = { tipo: 'pedido', id: pedidoId };
  const lector = new Lector(tx, tenantId);
  const [orig, previa] = await Promise.all([lector.leer('operaciones', idOperacionSalida(ref)), lector.leer('operaciones', idOperacionReversion(ref))]);
  if (orig === undefined) return { ok: false, error: 'pedido-no-encontrado' };
  const ventaUnidaId = texto(orig['ventaUnidaId']);
  let anulacion: Awaited<ReturnType<PuertoVentaPedido['prepararAnulacion']>> = null;
  if (previa === undefined && (ventaUnidaId !== undefined || texto(orig['ventaId']) !== undefined)) {
    anulacion = await exigirPuerto(ventaPedido).prepararAnulacion(tx, tenantId, { pedidoId, ...(ventaUnidaId !== undefined ? { ventaUnidaId } : {}) });
  }
  const plan = await prepararReversion(tx, tenantId, ref);
  const recibo = anulacion !== null
    ? { numero: anulacion.recibo.numero, unido: anulacion.recibo.unido }
    : (previa?.['recibo'] as { numero: string; unido: boolean } | undefined);
  aplicarReversion(tx, plan, ref, por, anulacion !== null ? { recibo } : undefined);
  if (anulacion !== null) exigirPuerto(ventaPedido).aplicarAnulacion(tx, anulacion.plan);
  if (!plan.repetida && e.anuladoEn !== undefined) {
    registrarAuditoria(tx, {
      tenantId,
      uid: por.uid,
      rol: por.rol,
      accion: 'inventarios.pedido-anulado',
      ruta: `operaciones/${idOperacionReversion(ref)}`,
      resumenDespues: { pedidoId, anuladoEn: e.anuladoEn },
    });
  }
  return { ok: true, operacionId: idOperacionReversion(ref), repetida: plan.repetida, ...(recibo !== undefined ? { recibo } : {}) };
}

/** Transacción con lo que necesitan a la vez las operaciones de inventario y la bandeja de eventos. */
export type TransaccionInventario = TransaccionIdentidad & TransaccionBandeja;

/** Adapta una base de datos de identidad al ejecutor que pide `consumir` (la bandeja del núcleo). */
export function ejecutorDesde(db: BaseDatosIdentidad): EjecutorTransacciones<TransaccionInventario> {
  return {
    transaccion: (fn) =>
      db.runTransaction((tx) =>
        fn({
          get: (r) => tx.get(r),
          set: (r, d) => {
            tx.set(r, d);
          },
          delete: (r) => {
            tx.delete(r);
          },
          create: (r, d) => {
            tx.create(r, d);
          },
          nuevoId: (c) => tx.nuevoId(c),
          marcaTiempoServidor: () => tx.marcaTiempoServidor(),
          existe: async (r) => (await tx.get(r)).existe,
        }),
      ),
  };
}

/** Consume `pedido.confirmado`: una sola vez por evento. Un rechazo por stock queda auditado y el evento se da por procesado. */
export function consumirPedidoConfirmado(
  ejecutor: EjecutorTransacciones<TransaccionInventario>,
  evento: SobreEvento,
): Promise<boolean> {
  return consumir(ejecutor, {
    consumidor: CONSUMIDOR,
    evento,
    versiones: VERSIONES_CONSUMO_INVENTARIOS['pedido.confirmado'],
    manejador: async (tx, ev) => {
      if (ev.tipo !== 'pedido.confirmado') throw new EntradaInvalida(`Tipo inesperado: ${ev.tipo}`);
      const d = ev.datos as DatosPedidoConfirmadoV1;
      try {
        await confirmarPedido(tx, { tenantId: ev.tenantId, pedidoId: d.pedidoId, items: d.lineas });
      } catch (error) {
        // Un pedido anulado antes de que llegue su evento no descuenta: el evento se da por procesado.
        if (!(error instanceof PedidoAnulado)) throw error;
        registrarAuditoria(tx, {
          tenantId: ev.tenantId,
          uid: ACTOR_SISTEMA.uid,
          rol: ACTOR_SISTEMA.rol,
          accion: 'inventarios.pedido-descartado-anulado',
          ruta: `operaciones/${idOperacionReversion({ tipo: 'pedido', id: d.pedidoId })}`,
          resumenDespues: { pedidoId: d.pedidoId },
        });
      }
    },
  });
}

/**
 * Consume `venta.anulada`: revierte stock y series de la venta. Las líneas del evento deben
 * coincidir con las que Inventarios descontó (cantidad y series); si no, falla.
 */
export function consumirVentaAnulada(
  ejecutor: EjecutorTransacciones<TransaccionInventario>,
  evento: SobreEvento,
): Promise<boolean> {
  return consumir(ejecutor, {
    consumidor: CONSUMIDOR,
    evento,
    versiones: VERSIONES_CONSUMO_INVENTARIOS['venta.anulada'],
    manejador: async (tx, ev) => {
      if (ev.tipo !== 'venta.anulada') throw new EntradaInvalida(`Tipo inesperado: ${ev.tipo}`);
      const d = ev.datos as DatosVentaAnuladaV1 | DatosVentaAnuladaV2;
      // La venta de un pedido de WhatsApp no descontó como `venta-{id}`: su salida es la del pedido, que la anulación ya devolvió.
      const ref: ReferenciaSalida = d.origen === 'whatsapp' && d.pedidoId !== undefined
        ? { tipo: 'pedido', id: exigirSegmento(d.pedidoId, 'pedidoId') }
        : { tipo: 'venta', id: exigirSegmento(d.ventaId, 'ventaId') };
      const plan = await prepararReversion(tx, ev.tenantId, ref);
      for (const l of plan.lineas) {
        const igual = d.lineas.some(
          (x) =>
            x.productoId === l.productoId &&
            x.almacenId === l.almacenId &&
            x.cantidad === l.cantidad &&
            [...x.series].sort().join('|') === [...l.series].sort().join('|'),
        );
        if (!igual) throw new EstadoInvalido(`Las líneas del evento no coinciden con la venta: ${l.productoId}`);
      }
      aplicarReversion(tx, plan, ref, { uid: d.aprobadoPor, rol: 'sup' });
    },
  });
}

// ---------------------------------------------------------------------------
// Endpoint firmado
// ---------------------------------------------------------------------------

export interface SolicitudConfirmarPedido {
  readonly tenantId: string;
  /** Cabecera con la marca de tiempo (ms Unix, 13 dígitos). */
  readonly marcaTiempo: string;
  /** Cabecera con la firma HMAC-SHA256 en hexadecimal. */
  readonly firma: string;
  /** Cuerpo EXACTO recibido (texto), el que se firmó. */
  readonly cuerpo: string;
}

export interface RespuestaHttp {
  readonly estado: 200 | 400 | 401 | 409 | 503;
  readonly cuerpo: Readonly<Record<string, unknown>>;
}

const MAX_CUERPO = 64 * 1024;
/** Holgura entre el reloj de la función y el de la base, que es el que fecha `vistasHasta`. */
const HOLGURA_RELOJ_MS = 60_000;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function leerObjeto(cuerpo: string): Record<string, unknown> {
  if (typeof cuerpo !== 'string' || cuerpo.length > MAX_CUERPO) throw new EntradaInvalida('cuerpo inválido o demasiado grande');
  let o: unknown;
  try {
    o = JSON.parse(cuerpo);
  } catch {
    throw new EntradaInvalida('El cuerpo no es JSON');
  }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) throw new EntradaInvalida('El cuerpo debe ser un objeto');
  return o as Record<string, unknown>;
}

export const MAX_NOTA = 500;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** Nota del cliente: texto de 1 a 500 caracteres (puntos de código), sin caracteres de control (tampoco saltos de línea: el carrito del sitio los convierte en espacio). */
function exigirNota(x: unknown): string {
  if (typeof x !== 'string') throw new EntradaInvalida('nota debe ser texto');
  const n = Array.from(x).length;
  if (n < 1 || n > MAX_NOTA) throw new EntradaInvalida(`nota debe tener de 1 a ${String(MAX_NOTA)} caracteres`);
  if (CONTROL.test(x)) throw new EntradaInvalida('nota no admite caracteres de control');
  return x;
}

/** Topes de importe de un pedido (centavos): cien millones por unidad y diez mil millones por pedido. */
export const MAX_PRECIO_PEDIDO_CENTAVOS = 10_000_000_000;
export const MAX_TOTAL_PEDIDO_CENTAVOS = 1_000_000_000_000;
export const MAX_NOMBRE_CLIENTE = 80;

const FORMAS_PAGO: readonly FormaPagoPedido[] = ['qr', 'transferencia', 'efectivo'];
const MONEDA = /^[A-Z]{3}$/;
const CELULAR = /^\d{8,15}$/;

/** El bloque `venta` del cuerpo firmado, ya validado. */
export interface VentaCuerpo {
  readonly formaPago: FormaPagoPedido;
  readonly moneda: string;
  readonly precios: VentaPedido['precios'];
  readonly totalCentavos: number;
  readonly cliente?: { readonly nombre?: string; readonly celular?: string };
  readonly preciosAceptados?: true;
  readonly parecidas?: { readonly unirA: string } | { readonly ninguna: true; readonly vistasHasta: string };
}

/** Objeto con exactamente las claves obligatorias y, a lo sumo, las opcionales. Los mensajes nunca repiten valores. */
function exigirClaves(x: unknown, nombre: string, obligatorias: readonly string[], opcionales: readonly string[] = []): Record<string, unknown> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new EntradaInvalida(`${nombre} debe ser un objeto`);
  const o = x as Record<string, unknown>;
  const claves = Object.keys(o);
  if (!obligatorias.every((k) => claves.includes(k)) || !claves.every((k) => obligatorias.includes(k) || opcionales.includes(k))) {
    throw new EntradaInvalida(`${nombre}: claves no admitidas o faltantes`);
  }
  return o;
}

const esIsoUtc = (x: unknown): x is string => typeof x === 'string' && ISO_UTC.test(x) && !Number.isNaN(Date.parse(x));
const enRango = (x: unknown, max: number): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0 && x <= max;

function leerCliente(x: unknown): { nombre?: string; celular?: string } {
  const c = exigirClaves(x, 'venta.cliente', [], ['nombre', 'celular']);
  const { nombre, celular } = c;
  if (nombre !== undefined && (typeof nombre !== 'string' || nombre.trim() === '' || Array.from(nombre).length > MAX_NOMBRE_CLIENTE || CONTROL.test(nombre))) {
    throw new EntradaInvalida(`venta.cliente.nombre debe tener de 1 a ${String(MAX_NOMBRE_CLIENTE)} caracteres, sin caracteres de control`);
  }
  if (celular !== undefined && (typeof celular !== 'string' || !CELULAR.test(celular))) throw new EntradaInvalida('venta.cliente.celular debe tener de 8 a 15 dígitos');
  return { ...(typeof nombre === 'string' ? { nombre } : {}), ...(typeof celular === 'string' ? { celular } : {}) };
}

function leerParecidas(x: unknown, ahora: number): NonNullable<VentaCuerpo['parecidas']> {
  if (typeof x === 'object' && x !== null && 'unirA' in x) {
    return { unirA: exigirSegmento(exigirClaves(x, 'venta.parecidas', ['unirA'])['unirA'], 'venta.parecidas.unirA') };
  }
  const p = exigirClaves(x, 'venta.parecidas', ['ninguna', 'vistasHasta']);
  const vistasHasta = p['vistasHasta'];
  if (p['ninguna'] !== true || !esIsoUtc(vistasHasta) || Date.parse(vistasHasta) > ahora + HOLGURA_RELOJ_MS) {
    throw new EntradaInvalida('venta.parecidas requiere ninguna: true y vistasHasta en ISO 8601 UTC, no futuro');
  }
  return { ninguna: true, vistasHasta };
}

function leerVentaDelCuerpo(x: unknown, items: readonly ItemPedido[], ahora: number): VentaCuerpo {
  const v = exigirClaves(x, 'venta', ['formaPago', 'moneda', 'precios', 'totalCentavos'], ['cliente', 'preciosAceptados', 'parecidas']);
  const formaPago = v['formaPago'] as FormaPagoPedido;
  if (!FORMAS_PAGO.includes(formaPago)) throw new EntradaInvalida('venta.formaPago no admitida');
  const moneda = v['moneda'];
  if (typeof moneda !== 'string' || !MONEDA.test(moneda)) throw new EntradaInvalida('venta.moneda no admitida');
  const cantidades = new Map(items.map((i) => [i.productoId, i.cantidad]));
  if (cantidades.size !== items.length) throw new EntradaInvalida('con venta, items no admite productos repetidos');
  const precios = v['precios'];
  if (!Array.isArray(precios) || precios.length !== items.length) throw new EntradaInvalida('venta.precios debe traer uno por producto de items');
  const vistos = new Set<string>();
  let suma = 0;
  const lista = precios.map((x: unknown) => {
    const p = exigirClaves(x, 'venta.precios[]', ['productoId', 'precioCentavos']);
    const productoId = exigirProducto(p['productoId']);
    const cantidad = cantidades.get(productoId);
    if (cantidad === undefined || vistos.has(productoId)) throw new EntradaInvalida('venta.precios debe traer los mismos productos que items');
    vistos.add(productoId);
    const precioCentavos = p['precioCentavos'];
    if (!enRango(precioCentavos, MAX_PRECIO_PEDIDO_CENTAVOS)) throw new EntradaInvalida('venta.precios: precioCentavos fuera de rango');
    suma += cantidad * precioCentavos;
    return { productoId, precioCentavos };
  });
  const totalCentavos = v['totalCentavos'];
  if (!enRango(totalCentavos, MAX_TOTAL_PEDIDO_CENTAVOS) || totalCentavos !== suma) throw new EntradaInvalida('venta.totalCentavos no coincide con los precios o está fuera de rango');
  if (v['preciosAceptados'] !== undefined && v['preciosAceptados'] !== true) throw new EntradaInvalida('venta.preciosAceptados solo admite true');
  return {
    formaPago,
    moneda,
    precios: lista,
    totalCentavos,
    ...(v['cliente'] !== undefined ? { cliente: leerCliente(v['cliente']) } : {}),
    ...(v['preciosAceptados'] === true ? { preciosAceptados: true as const } : {}),
    ...(v['parecidas'] !== undefined ? { parecidas: leerParecidas(v['parecidas'], ahora) } : {}),
  };
}

/**
 * Valida el cuerpo `{pedidoId, items[{productoId,cantidad}], confirmadoEn, nota?, venta?}` (claves exactas en todos los niveles;
 * `nota` ausente o "" = sin nota; `venta` según el contrato del recibo por pedido).
 */
export function leerCuerpoPedido(cuerpo: string, ahora: number = Date.now()): { pedidoId: string; items: ItemPedido[]; confirmadoEn: string; nota?: string; venta?: VentaCuerpo } {
  const r = leerObjeto(cuerpo);
  const claves = Object.keys(r).filter((k) => k !== 'nota' && k !== 'venta').sort().join(',');
  if (claves !== 'confirmadoEn,items,pedidoId') throw new EntradaInvalida('El cuerpo requiere pedidoId, items y confirmadoEn, y admite solo nota y venta como opcionales');
  const nota = 'nota' in r && r['nota'] !== '' ? exigirNota(r['nota']) : undefined;
  const confirmadoEn = r['confirmadoEn'];
  if (!esIsoUtc(confirmadoEn)) throw new EntradaInvalida('confirmadoEn debe ser ISO 8601 UTC');
  const items = r['items'];
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_LINEAS) throw new EntradaInvalida('items inválido');
  const lista = items.map((i: unknown) => {
    const it = i as Record<string, unknown> | null;
    if (typeof it !== 'object' || it === null || Object.keys(it).sort().join(',') !== 'cantidad,productoId') {
      throw new EntradaInvalida('cada item requiere exactamente productoId y cantidad');
    }
    return { productoId: exigirProducto(it['productoId']), cantidad: exigirCantidad(it['cantidad']) };
  });
  const venta = 'venta' in r ? leerVentaDelCuerpo(r['venta'], lista, ahora) : undefined;
  return { pedidoId: exigirSegmento(r['pedidoId'], 'pedidoId'), items: lista, confirmadoEn, ...(nota !== undefined ? { nota } : {}), ...(venta !== undefined ? { venta } : {}) };
}

const MAX_PARECIDAS = 3;
const MAX_ITEMS_PARECIDA = 10;

/** Solo lo que admite el contrato (NovuChat lee 16 KB de un 409): nunca nombre ni teléfono del cliente. */
const parecidaPublica = (p: VentaParecida): VentaParecida => ({
  ventaId: p.ventaId,
  numero: p.numero,
  fecha: p.fecha,
  moneda: p.moneda,
  totalCentavos: p.totalCentavos,
  exacta: p.exacta,
  mismoTelefono: p.mismoTelefono,
  items: p.items.slice(0, MAX_ITEMS_PARECIDA).map((i) => ({ productoId: i.productoId, nombre: Array.from(i.nombre).slice(0, MAX_NOMBRE_CLIENTE).join(''), cantidad: i.cantidad })),
  totalItems: p.totalItems,
});

const reciboPublico = (r: ReciboDePedido): ReciboDePedido => ({
  numero: r.numero, ventaId: r.ventaId, unido: r.unido, formaPago: r.formaPago, moneda: r.moneda, totalCentavos: r.totalCentavos,
});

/**
 * Lo que va fuera de la transacción cuando llega `venta`: un pedido ya registrado no se busca; si no, se mira si hay recibo
 * posible y, salvo que se pida unir, si hay ventas de caja parecidas (409 sin escribir nada, antes de precio y stock).
 */
async function antesDeConfirmar(
  deps: DependenciasFirmadas,
  tenantId: string,
  pedido: { readonly pedidoId: string; readonly items: readonly ItemPedido[]; readonly venta: VentaCuerpo },
): Promise<{ readonly respuesta: RespuestaHttp } | { readonly venta: VentaEnCurso }> {
  const { pedidoId, items, venta: datos } = pedido;
  const puerto = deps.ventaPedido;
  const enCurso = { puerto, datos };
  const ref: ReferenciaSalida = { tipo: 'pedido', id: pedidoId };
  const registrado = await deps.db.runTransaction(async (tx) => {
    const lector = new Lector(tx, tenantId);
    const ops = await Promise.all([lector.leer('operaciones', idOperacionSalida(ref)), lector.leer('operaciones', idOperacionReversion(ref))]);
    return ops.some((o) => o !== undefined);
  });
  if (registrado) return { venta: enCurso };
  const une = datos.parecidas !== undefined && 'unirA' in datos.parecidas;
  const d = puerto === undefined ? ({ ok: false, motivo: 'modulo-apagado' } as const) : await puerto.disponible(tenantId);
  if (puerto === undefined || !d.ok) {
    // Quien pide unir ya dijo que la compra está en caja: descontar aquí la contaría dos veces.
    if (une) return { respuesta: respuestaConfirmacion({ ok: false, error: 'venta-no-unible', motivo: 'inexistente' }) };
    return { venta: { ...enCurso, motivoSinRecibo: d.ok ? 'modulo-apagado' : d.motivo } };
  }
  if (une) return { venta: enCurso };
  const b = await puerto.buscarParecidas(tenantId, {
    items,
    ...(datos.cliente?.celular !== undefined ? { celular: datos.cliente.celular } : {}),
    ...(datos.parecidas !== undefined ? { despuesDe: datos.parecidas.vistasHasta } : {}),
  });
  if (b.total === 0) return { venta: enCurso };
  return {
    respuesta: {
      estado: 409,
      cuerpo: { ok: false, error: 'venta-parecida', vistasHasta: b.vistasHasta, totalParecidas: b.total, parecidas: b.parecidas.slice(0, MAX_PARECIDAS).map(parecidaPublica) },
    },
  };
}

/** Respuesta HTTP de la confirmación; `recibo` y `motivoSinRecibo` solo existen si llegó `venta`. */
function respuestaConfirmacion(r: ResultadoConfirmacion): RespuestaHttp {
  if (r.ok) {
    return {
      estado: 200,
      cuerpo: {
        ok: true,
        operacionId: r.operacionId,
        repetida: r.repetida,
        ...(r.recibo !== undefined ? { recibo: r.recibo === null ? null : reciboPublico(r.recibo) } : {}),
        ...(r.motivoSinRecibo !== undefined ? { motivoSinRecibo: r.motivoSinRecibo } : {}),
      },
    };
  }
  if ('faltantes' in r) return { estado: 409, cuerpo: { ok: false, error: 'stock-insuficiente', faltantes: r.faltantes } };
  if (r.error === 'precio-fuera-de-rango') return { estado: 409, cuerpo: { ok: false, error: r.error, lineas: r.lineas } };
  if (r.error === 'venta-no-unible') return { estado: 409, cuerpo: { ok: false, error: r.error, motivo: r.motivo } };
  return { estado: r.error === 'sin_cotizacion' ? 503 : 400, cuerpo: { ok: false, error: r.error } };
}

/**
 * Endpoint `confirmarPedido`: verifica la firma (HMAC-SHA256, ventana de 5 min), valida el cuerpo y
 * confirma el pedido en una transacción. `autorizado` (opcional) se evalúa tras la firma y antes de leer el cuerpo. Devuelve 200 (ok o repetido), 400, 401, 409 (faltantes,
 * contenido distinto, producto no vendible, venta parecida, precio fuera de rango o venta no unible) o 503 (`sin_cotizacion`). Otros errores se propagan (500 en el borde).
 */
export async function confirmarPedidoFirmado(
  deps: DependenciasFirmadas,
  s: SolicitudConfirmarPedido,
): Promise<RespuestaHttp> {
  const rechazo = await rechazarSinFirma(deps, s);
  if (rechazo !== undefined) return rechazo;
  try {
    const p = leerCuerpoPedido(s.cuerpo, (deps.ahora ?? Date.now)());
    let venta: VentaEnCurso | undefined;
    if (p.venta !== undefined) {
      const antes = await antesDeConfirmar(deps, s.tenantId, { pedidoId: p.pedidoId, items: p.items, venta: p.venta });
      if ('respuesta' in antes) return antes.respuesta;
      venta = antes.venta;
    }
    const opciones = await opcionesDeValor(deps);
    const r = await deps.db.runTransaction((tx) =>
      confirmar(tx, { tenantId: s.tenantId, pedidoId: p.pedidoId, items: p.items, ...(p.nota !== undefined ? { nota: p.nota } : {}) }, ACTOR_SISTEMA, opciones, venta),
    );
    return respuestaConfirmacion(r);
  } catch (error) {
    if (error instanceof PedidoAnulado) return { estado: 409, cuerpo: { ok: false, error: 'pedido-anulado', mensaje: error.message } };
    return errorDeBorde(error);
  }
}

/** Valida el cuerpo `{pedidoId, anuladoEn, tenantId}` (claves exactas; `anuladoEn` ISO 8601 UTC; el tenant liga la firma al host). */
export function leerCuerpoAnulacion(cuerpo: string): { pedidoId: string; anuladoEn: string; tenantId: string } {
  const r = leerObjeto(cuerpo);
  if (Object.keys(r).sort().join(',') !== 'anuladoEn,pedidoId,tenantId') throw new EntradaInvalida('El cuerpo requiere exactamente pedidoId, anuladoEn y tenantId');
  const anuladoEn = r['anuladoEn'];
  if (typeof anuladoEn !== 'string' || !ISO_UTC.test(anuladoEn) || Number.isNaN(Date.parse(anuladoEn))) {
    throw new EntradaInvalida('anuladoEn debe ser ISO 8601 UTC');
  }
  return { pedidoId: exigirSegmento(r['pedidoId'], 'pedidoId'), anuladoEn, tenantId: exigirSegmento(r['tenantId'], 'tenantId') };
}

/**
 * Endpoint `anularPedido`: misma firma, ventana y control de encendido que `confirmarPedidoFirmado`. Devuelve 200 (ok o repetida),
 * 400 (incluye `tenant-distinto`), 401 o 409 (`pedido-no-encontrado`, serie ya no vendida en el pedido o producto borrado). Otros errores se propagan.
 */
export async function anularPedidoFirmado(deps: DependenciasFirmadas, s: SolicitudConfirmarPedido): Promise<RespuestaHttp> {
  const rechazo = await rechazarSinFirma(deps, s);
  if (rechazo !== undefined) return rechazo;
  try {
    const p = leerCuerpoAnulacion(s.cuerpo);
    if (p.tenantId !== s.tenantId) return { estado: 400, cuerpo: { ok: false, error: 'tenant-distinto' } };
    const r = await deps.db.runTransaction((tx) => anularPedido(tx, { tenantId: s.tenantId, pedidoId: p.pedidoId, anuladoEn: p.anuladoEn }, ACTOR_SISTEMA, deps.ventaPedido));
    if (r.ok) return { estado: 200, cuerpo: { ok: true, operacionId: r.operacionId, repetida: r.repetida, ...(r.recibo !== undefined ? { recibo: r.recibo } : {}) } };
    return { estado: 409, cuerpo: { ok: false, error: r.error } };
  } catch (error) {
    return errorDeBorde(error);
  }
}

export interface DependenciasFirmadas {
  readonly db: BaseDatosIdentidad;
  readonly secreto: string;
  readonly ahora?: () => number;
  readonly autorizado?: () => Promise<boolean>;
  /** Política de redondeo efectiva del tenant para el valor a precio de lista (D1). Sin ella, la de su configuración comercial. */
  readonly redondeo?: () => Promise<RedondeoPorMoneda>;
  /** Recibo del pedido (POS, unido por el coordinador). Sin él, un cuerpo con `venta` queda `modulo-apagado`. */
  readonly ventaPedido?: PuertoVentaPedido;
}

/** D1: la política de redondeo efectiva; si su lector falla, el pedido se confirma igual con el valor `sin-redondeo`. */
async function opcionesDeValor(deps: DependenciasFirmadas): Promise<OpcionesValorLista> {
  if (deps.redondeo === undefined) return {};
  try {
    return { redondeo: await deps.redondeo() };
  } catch {
    return { redondeoNoDisponible: true };
  }
}

/** Firma y control de encendido (este solo tras una firma válida: no revela el estado de los módulos a un anónimo). */
async function rechazarSinFirma(deps: DependenciasFirmadas, s: SolicitudConfirmarPedido): Promise<RespuestaHttp | undefined> {
  const v = verificarFirma({
    secreto: deps.secreto,
    marcaTiempo: s.marcaTiempo,
    cuerpo: s.cuerpo,
    firma: s.firma,
    ahoraMs: (deps.ahora ?? Date.now)(),
  });
  if (!v.ok) return { estado: 401, cuerpo: { error: v.motivo } };
  if (deps.autorizado !== undefined && !(await deps.autorizado())) return { estado: 401, cuerpo: { error: 'credencial_invalida' } };
  return undefined;
}

function errorDeBorde(error: unknown): RespuestaHttp {
  if (error instanceof EntradaInvalida) return { estado: 400, cuerpo: { error: 'entrada-invalida', mensaje: error.message } };
  if (error instanceof ErrorInventario) return { estado: 409, cuerpo: { error: error.codigo, mensaje: error.message } };
  throw error;
}
