// Resumen de ventas y caja de un período, por moneda y SIN convertir monedas. Es la fuente única de las cifras del
// Tablero, los Reportes y los CSV: funciones puras; el borde lee los documentos y las llama.
import { acumularTotales, TOTALES_VACIOS, type OperacionesTurno } from './arqueo.js';
import type { CobroCredito } from './creditos.js';
import { ErrorPos } from './errores.js';
import { enteroDe, ordenarMonedas, textoDe } from './lectura.js';
import { leerAnulacion, type AnulacionReporte } from './reporte.js';
import { MEDIOS_PAGO, MONEDA_ISO, ORDEN_MONEDAS_POR_OMISION, ORIGEN_WHATSAPP, type MedioPago, type VentaPos } from './tipos.js';
import type { AnulacionDeposito, MovimientoCaja } from './caja.js';
import { resumirDepositos, sumarPorTipo, type MontoPorTipo, type ResumenDepositos } from './tipos-caja.js';

/** Documentos que el resumen de un período lee como máximo por colección; si hay más, `truncado`. */
export const MAX_DOCS_PERIODO = 2000;

type Datos = Readonly<Record<string, unknown>>;
const corrupto = (que: string): ErrorPos => new ErrorPos('dato-corrupto', `Documento inválido: ${que}`);
const esObjeto = (x: unknown): x is Datos => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Anulación del período: lo del reporte más su instante (`anulaciones/{ventaId}.creadoEnMs`). */
export interface AnulacionPeriodo extends AnulacionReporte {
  readonly creadoEnMs: number;
}

export function leerAnulacionPeriodo(d: Datos | undefined): AnulacionPeriodo {
  const base = leerAnulacion(d);
  return { ...base, creadoEnMs: enteroDe(d as Datos, 'creadoEnMs') };
}

/** Cobro de crédito (`cobros_credito/{id}`): valida lo que usa el resumen. */
export function leerCobroCredito(d: Datos | undefined): CobroCredito {
  if (!esObjeto(d)) throw corrupto('cobro de crédito');
  const medio = d['medio'];
  const moneda = d['moneda'];
  if (typeof moneda !== 'string' || !MONEDA_ISO.test(moneda)) throw corrupto('moneda del cobro');
  if (!MEDIOS_PAGO.includes(medio as MedioPago) || medio === 'credito') throw corrupto('medio del cobro');
  return {
    requestId: textoDe(d, 'requestId'), ventaId: textoDe(d, 'ventaId'), turnoId: textoDe(d, 'turnoId'), moneda, medio: medio as CobroCredito['medio'],
    monto: enteroDe(d, 'monto'), registradoPor: textoDe(d, 'registradoPor'), creadoEnMs: enteroDe(d, 'creadoEnMs'),
  };
}

const conTexto = (clave: string, valor: string | undefined): Record<string, string> => (valor === undefined ? {} : { [clave]: valor });

/** Texto opcional de un movimiento: ausente o vacío = no hay; de otro tipo = dato corrupto. */
function textoOpcional(d: Datos, campo: string): string | undefined {
  const x = d[campo];
  if (x === undefined || x === null || x === '') return undefined;
  if (typeof x !== 'string') throw corrupto(`${campo} del movimiento`);
  return x;
}

function leerAnulacionMovimiento(x: unknown): AnulacionDeposito | undefined {
  if (x === undefined || x === null) return undefined;
  if (!esObjeto(x)) throw corrupto('anulación del depósito');
  const efecto = x['efectoCaja'];
  if (efecto !== 'contramovimiento' && efecto !== 'ninguno') throw corrupto('efecto de la anulación');
  const rol = x['rol'];
  if (rol !== 'caj' && rol !== 'sup' && rol !== 'adm') throw corrupto('rol de la anulación');
  const contra = textoOpcional(x, 'contramovimientoId');
  return {
    requestId: textoDe(x, 'requestId'), por: textoDe(x, 'por'), rol, motivo: typeof x['motivo'] === 'string' ? x['motivo'] : '', enMs: enteroDe(x, 'enMs'), efectoCaja: efecto,
    ...(contra !== undefined ? { contramovimientoId: contra } : {}),
  };
}

/** Movimiento de caja (`movimientos_caja/{id}`): valida lo que usa el resumen. Los campos de tipo son opcionales (documentos anteriores). */
export function leerMovimientoCaja(d: Datos | undefined): MovimientoCaja {
  if (!esObjeto(d)) throw corrupto('movimiento de caja');
  const tipo = d['tipo'];
  const moneda = d['moneda'];
  if (tipo !== 'ingreso' && tipo !== 'egreso') throw corrupto('tipo del movimiento');
  if (typeof moneda !== 'string' || !MONEDA_ISO.test(moneda)) throw corrupto('moneda del movimiento');
  const anulacion = leerAnulacionMovimiento(d['anulacion']);
  return {
    requestId: textoDe(d, 'requestId'), tipo, moneda, monto: enteroDe(d, 'monto'), motivo: typeof d['motivo'] === 'string' ? d['motivo'] : '',
    ...(typeof d['comprobante'] === 'string' && d['comprobante'] !== '' ? { comprobante: d['comprobante'] } : {}),
    ...conTexto('categoriaId', textoOpcional(d, 'categoriaId')), ...conTexto('categoriaNombre', textoOpcional(d, 'categoriaNombre')),
    ...conTexto('banco', textoOpcional(d, 'banco')), ...conTexto('multaId', textoOpcional(d, 'multaId')), ...conTexto('anulaA', textoOpcional(d, 'anulaA')),
    ...(anulacion !== undefined ? { anulacion } : {}),
    turnoId: textoDe(d, 'turnoId'), registradoPor: textoDe(d, 'registradoPor'), creadoEnMs: enteroDe(d, 'creadoEnMs'),
  };
}

export interface EntradaResumenPeriodo {
  /** Ventas creadas en el período, de cualquier estado. */
  readonly ventasCreadas: readonly VentaPos[];
  /** Ventas con `anuladaEnMs` en el período, de cualquier fecha de creación. */
  readonly ventasAnuladas: readonly VentaPos[];
  /** Anulaciones con `creadoEnMs` en el período. */
  readonly anulaciones: readonly AnulacionPeriodo[];
  readonly cobros: readonly CobroCredito[];
  readonly movimientos: readonly MovimientoCaja[];
  readonly truncado: boolean;
  readonly declaradas?: readonly string[];
}

export interface CantidadMonto {
  readonly cantidad: number;
  readonly monto: number;
}

export interface ResumenPeriodoMoneda {
  readonly vendido: { readonly cantidad: number; readonly bruto: number; readonly descuentos: CantidadMonto; readonly total: number };
  readonly anulado: CantidadMonto;
  /** vendido.total − anulado.monto. */
  readonly neto: number;
  /** De lo creado en el período, lo que hoy está anulado (informativo). */
  readonly luegoAnuladas: CantidadMonto;
  /** Solo lo cobrado en caja. */
  readonly cobradoPorMedio: { readonly efectivo: number; readonly qr: number; readonly transferencia: number; readonly credito: number };
  /** Lo cobrado por pedidos de WhatsApp, neto de anulaciones; ausente si no hubo ninguno. */
  readonly whatsapp?: { readonly efectivo: number; readonly qr: number; readonly transferencia: number };
  readonly cobrosCredito: CantidadMonto;
  readonly ingresos: CantidadMontoPorTipo;
  readonly egresos: CantidadMontoPorTipo;
  /** Depósitos en banco del período (son egresos; «luego anulados» es informativo). */
  readonly depositos: ResumenDepositos;
}

/** Cantidad y monto con su desglose por tipo (clave: id del tipo; los movimientos sin tipo van a `sin-tipo`). */
export interface CantidadMontoPorTipo extends CantidadMonto {
  readonly porTipo: Readonly<Record<string, MontoPorTipo>>;
}

export interface VentasYNeto {
  readonly ventas: number;
  readonly neto: number;
}

export interface ResumenPeriodo {
  readonly monedas: readonly string[];
  readonly porMoneda: Readonly<Record<string, ResumenPeriodoMoneda>>;
  readonly porCaja: Readonly<Record<string, Readonly<Record<string, VentasYNeto>>>>;
  readonly porCajero: Readonly<Record<string, Readonly<Record<string, VentasYNeto>>>>;
  readonly truncado: boolean;
}

interface Acumulador {
  cantidad: number;
  bruto: number;
  total: number;
  conDescuento: number;
  anuladoN: number;
  anuladoMonto: number;
  luegoN: number;
  luegoMonto: number;
  cobrosN: number;
  cobrosMonto: number;
  ingN: number;
  ingMonto: number;
  egrN: number;
  egrMonto: number;
  ingTipos: Record<string, { nombre: string; cantidad: number; monto: number }>;
  egrTipos: Record<string, { nombre: string; cantidad: number; monto: number }>;
  movs: MovimientoCaja[];
}

const vacio = (): Acumulador => ({
  cantidad: 0, bruto: 0, total: 0, conDescuento: 0, anuladoN: 0, anuladoMonto: 0, luegoN: 0, luegoMonto: 0,
  cobrosN: 0, cobrosMonto: 0, ingN: 0, ingMonto: 0, egrN: 0, egrMonto: 0, ingTipos: {}, egrTipos: {}, movs: [],
});

type Agrupado = Record<string, Record<string, { ventas: number; total: number; anulado: number }>>;

function sumarGrupo(g: Agrupado, clave: string, moneda: string, delta: { ventas?: number; total?: number; anulado?: number }): void {
  const porMoneda = (g[clave] ??= {});
  const x = (porMoneda[moneda] ??= { ventas: 0, total: 0, anulado: 0 });
  x.ventas += delta.ventas ?? 0;
  x.total += delta.total ?? 0;
  x.anulado += delta.anulado ?? 0;
}

const aVentasYNeto = (g: Agrupado): Record<string, Record<string, VentasYNeto>> =>
  Object.fromEntries(Object.entries(g).map(([k, porMoneda]) => [k, Object.fromEntries(Object.entries(porMoneda).map(([m, x]) => [m, { ventas: x.ventas, neto: x.total - x.anulado }]))]));

/** Resume un período por moneda. Nunca convierte ni suma monedas entre sí; no incluye datos del cliente. */
export function resumirPeriodo(entrada: EntradaResumenPeriodo): ResumenPeriodo {
  const acc: Record<string, Acumulador> = {};
  const de = (m: string): Acumulador => (acc[m] ??= vacio());
  const cajas: Agrupado = {};
  const cajeros: Agrupado = {};

  for (const v of entrada.ventasCreadas) {
    const a = de(v.moneda);
    a.cantidad += 1;
    a.bruto += v.subtotal;
    a.total += v.total;
    if ((v.descuento?.monto ?? 0) > 0) a.conDescuento += 1;
    if (v.estado === 'anulada') {
      a.luegoN += 1;
      a.luegoMonto += v.total;
    }
    sumarGrupo(cajas, v.cajaId, v.moneda, { ventas: 1, total: v.total });
    sumarGrupo(cajeros, v.cajeroUid, v.moneda, { ventas: 1, total: v.total });
  }
  for (const v of entrada.ventasAnuladas) {
    const a = de(v.moneda);
    a.anuladoN += 1;
    a.anuladoMonto += v.total;
    sumarGrupo(cajas, v.cajaId, v.moneda, { anulado: v.total });
    sumarGrupo(cajeros, v.cajeroUid, v.moneda, { anulado: v.total });
  }
  for (const c of entrada.cobros) {
    const a = de(c.moneda);
    a.cobrosN += 1;
    a.cobrosMonto += c.monto;
  }
  // De la más antigua a la más reciente: el nombre de cada tipo en el desglose es el del movimiento más reciente.
  for (const m of [...entrada.movimientos].sort((x, y) => x.creadoEnMs - y.creadoEnMs)) {
    const a = de(m.moneda);
    a.movs.push(m);
    if (m.tipo === 'ingreso') {
      a.ingN += 1;
      a.ingMonto += m.monto;
      sumarPorTipo(a.ingTipos, m);
    } else {
      a.egrN += 1;
      a.egrMonto += m.monto;
      sumarPorTipo(a.egrTipos, m);
    }
  }
  for (const a of entrada.anulaciones) de(a.moneda);

  // Mismo núcleo que los totales de turno: todas las operaciones del período pertenecen.
  // WhatsApp cuenta como venta, pero no es dinero de ninguna caja: se suma aparte.
  const deWhatsapp = (x: { readonly origen?: string }): boolean => x.origen === ORIGEN_WHATSAPP;
  const ops: OperacionesTurno = {
    ventas: entrada.ventasCreadas.filter((v) => !deWhatsapp(v)),
    cobrosCredito: entrada.cobros,
    movimientos: entrada.movimientos,
    anulaciones: entrada.anulaciones.filter((a) => !deWhatsapp(a)),
  };
  const totales = acumularTotales(ops, () => true);
  const whatsapp = acumularTotales(
    { ventas: entrada.ventasCreadas.filter(deWhatsapp), cobrosCredito: [], movimientos: [], anulaciones: entrada.anulaciones.filter(deWhatsapp) },
    () => true,
  );

  const monedas = ordenarMonedas(Object.keys(acc), entrada.declaradas ?? ORDEN_MONEDAS_POR_OMISION);
  const porMoneda: Record<string, ResumenPeriodoMoneda> = {};
  for (const m of monedas) {
    const a = de(m);
    const t = totales[m] ?? TOTALES_VACIOS;
    const w = whatsapp[m];
    porMoneda[m] = {
      vendido: { cantidad: a.cantidad, bruto: a.bruto, descuentos: { cantidad: a.conDescuento, monto: a.bruto - a.total }, total: a.total },
      anulado: { cantidad: a.anuladoN, monto: a.anuladoMonto },
      neto: a.total - a.anuladoMonto,
      luegoAnuladas: { cantidad: a.luegoN, monto: a.luegoMonto },
      cobradoPorMedio: { efectivo: t.efectivo, qr: t.qr, transferencia: t.transferencia, credito: t.credito },
      ...(w !== undefined ? { whatsapp: { efectivo: w.efectivo, qr: w.qr, transferencia: w.transferencia } } : {}),
      cobrosCredito: { cantidad: a.cobrosN, monto: a.cobrosMonto },
      ingresos: { cantidad: a.ingN, monto: a.ingMonto, porTipo: a.ingTipos },
      egresos: { cantidad: a.egrN, monto: a.egrMonto, porTipo: a.egrTipos },
      depositos: resumirDepositos(a.movs),
    };
  }
  return { monedas, porMoneda, porCaja: aVentasYNeto(cajas), porCajero: aVentasYNeto(cajeros), truncado: entrada.truncado };
}
