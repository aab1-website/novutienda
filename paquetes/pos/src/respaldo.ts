// Respaldo del POS en hojas (para un libro de Excel): funciones puras, sin lectura de base. El servidor lee las colecciones con tope
// (`llamadas/pos.ts`, acción `exportarRespaldo`) y el panel escribe el .xlsx. Es la copia de seguridad del propio comercio, solo para
// el administrador: incluye los datos que el sistema guarda (cliente, teléfono, deudor). Las celdas van SIN neutralizar: el escritor
// del .xlsx neutraliza todo texto que empiece con = + - @ (neutralizar aquí también lo haría dos veces).
import { zonaPrincipal } from '@novutienda/nucleo';
import { formatearNumeroRecibo } from './contexto.js';
import { ordenarMonedas } from './lectura.js';
import { NOMBRE_SIN_TIPO } from './tipos-caja.js';
import { ORIGEN_WHATSAPP } from './tipos.js';

/** Documentos que se leen como máximo por colección; el borde pide uno más para saber si había más. */
export const MAX_DOCS_RESPALDO = 5_000;
/** Filas de las hojas que salen de las ventas (líneas y pagos): una venta trae varias. */
export const MAX_FILAS_DERIVADAS_RESPALDO = 20_000;

export const HOJAS_RESPALDO_POS = [
  'Ventas', 'Líneas de venta', 'Pagos', 'Anulaciones', 'Turnos', 'Movimientos de caja', 'Créditos', 'Cobros de crédito',
] as const;

export type CeldaRespaldo = string | number;
export interface HojaRespaldo {
  readonly nombre: string;
  readonly filas: readonly (readonly CeldaRespaldo[])[];
}
export type DocRespaldo = Readonly<Record<string, unknown>>;

export interface EntradaRespaldoPos {
  /** Lo que se usa de la configuración comercial: la zona del primer mercado y el orden de las monedas. */
  readonly comercial: { readonly mercados: readonly { readonly zonaHoraria?: string }[]; readonly monedas: readonly string[] };
  /** Todas, de la más reciente a la más antigua; pueden traer UNA más que el tope (se recorta aquí). */
  readonly ventas: readonly DocRespaldo[];
  readonly turnos: readonly DocRespaldo[];
  readonly anulaciones: readonly DocRespaldo[];
  readonly movimientos: readonly DocRespaldo[];
  readonly creditos: readonly DocRespaldo[];
  readonly cobros: readonly DocRespaldo[];
}

export interface ResultadoRespaldo {
  readonly hojas: readonly HojaRespaldo[];
  /** Alguna colección o alguna hoja superó su tope: se escribieron solo las más recientes. */
  readonly recortado: boolean;
}

const MEDIOS: Readonly<Record<string, string>> = { efectivo: 'Efectivo', qr: 'QR', transferencia: 'Transferencia', credito: 'Crédito' };
const ESTADOS_VENTA: Readonly<Record<string, string>> = { confirmada: 'Confirmada', anulada: 'Anulada' };
const ESTADOS_TURNO: Readonly<Record<string, string>> = { abierto: 'Abierto', cerrado: 'Cerrado', cerrado_forzado: 'Cerrado por la administración' };
const ESTADOS_CREDITO: Readonly<Record<string, string>> = { pendiente: 'Pendiente', cobrado: 'Cobrado', anulado: 'Anulado' };
const TIPOS_MOVIMIENTO: Readonly<Record<string, string>> = { ingreso: 'Ingreso', egreso: 'Egreso' };
const ALMACENES: Readonly<Record<string, string>> = { tienda: 'Tienda', 'deposito-1': 'Depósito 1', 'deposito-2': 'Depósito 2' };
const etiqueta = (t: Readonly<Record<string, string>>, k: string): string => (k === '' ? '' : (t[k] ?? k));

const txt = (d: DocRespaldo, k: string): string => (typeof d[k] === 'string' ? d[k] : '');
const num = (d: DocRespaldo, k: string): number | undefined => (typeof d[k] === 'number' && Number.isFinite(d[k]) ? d[k] : undefined);
const obj = (x: unknown): DocRespaldo | undefined => (typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as DocRespaldo) : undefined);
const lista = (x: unknown): readonly DocRespaldo[] => (Array.isArray(x) ? x.map(obj).filter((y): y is DocRespaldo => y !== undefined) : []);
/** Centavos a unidades como número (la hoja lo guarda numérico para que Excel pueda sumarlo); vacío si falta. */
const unidades = (c: number | undefined): CeldaRespaldo => (c === undefined ? '' : c / 100);
const monto = (d: DocRespaldo, k: string): CeldaRespaldo => unidades(num(d, k));

// DEUDA: la función de fecha («AAAA-MM-DD HH:MM» en una zona) y el tipo de hoja (`HojaRespaldo`) deberían vivir una sola vez en el núcleo;
// hoy hay copias en inventarios, pos y recibos.
const formatos = new Map<string, Intl.DateTimeFormat>();
function formatoDe(zona: string): Intl.DateTimeFormat {
  let f = formatos.get(zona);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    formatos.set(zona, f);
  }
  return f;
}

/** Instante (milisegundos) a «AAAA-MM-DD HH:MM» en la zona dada. Texto vacío si no es una fecha. */
export function fechaHoraDeMs(ms: number | undefined, zona: string): string {
  if (ms === undefined || !Number.isFinite(ms)) return '';
  const fecha = new Date(ms);
  if (Number.isNaN(fecha.getTime())) return '';
  const p = Object.fromEntries(formatoDe(zona).formatToParts(fecha).map((x) => [x.type, x.value]));
  return `${p['year']}-${p['month']}-${p['day']} ${p['hour']}:${p['minute']}`;
}

/** Zona de las fechas y cómo se anuncia en los encabezados. */
export function zonaDeFechas(comercial: { readonly mercados: readonly { readonly zonaHoraria?: string }[] }): { zona: string; aclaracion: string } {
  const z = zonaPrincipal(comercial);
  return z === undefined ? { zona: 'UTC', aclaracion: 'hora UTC, el negocio no tiene zona horaria' } : { zona: z, aclaracion: `hora de ${z}` };
}

const reciboDe = (v: DocRespaldo | undefined): string => {
  const n = v === undefined ? undefined : num(v, 'receiptNo');
  return v === undefined || n === undefined || txt(v, 'serie') === '' ? '' : formatearNumeroRecibo(txt(v, 'serie'), n);
};

/** Monedas de un conjunto de mapas por moneda, en el orden del comercio. */
const monedasDe = (mapas: readonly (DocRespaldo | undefined)[], declaradas: readonly string[]): string[] =>
  ordenarMonedas(mapas.flatMap((m) => (m === undefined ? [] : Object.keys(m))), declaradas);

/** Una venta de WhatsApp no tiene cajero, caja ni turno: se rotula así. */
const rotulo = (x: string): string => (x === ORIGEN_WHATSAPP ? 'WhatsApp' : x);

/** Arma las ocho hojas del respaldo del POS. */
export function armarRespaldoPos(e: EntradaRespaldoPos): ResultadoRespaldo {
  const { zona, aclaracion } = zonaDeFechas(e.comercial);
  const encFecha = `Fecha (${aclaracion})`;
  const corte = (docs: readonly DocRespaldo[]): { filas: readonly DocRespaldo[]; mas: boolean } => ({ filas: docs.slice(0, MAX_DOCS_RESPALDO), mas: docs.length > MAX_DOCS_RESPALDO });
  const v = corte(e.ventas); const t = corte(e.turnos); const a = corte(e.anulaciones); const m = corte(e.movimientos); const cr = corte(e.creditos); const co = corte(e.cobros);
  let recortado = v.mas || t.mas || a.mas || m.mas || cr.mas || co.mas;
  const fecha = (ms: number | undefined): string => fechaHoraDeMs(ms, zona);

  const ventaPorId = new Map(v.filas.map((x) => [txt(x, 'ventaId'), x]));
  const reciboDeVenta = (ventaId: string): string => reciboDe(ventaPorId.get(ventaId));
  const turnoPorId = new Map(t.filas.map((x) => [txt(x, 'turnoId'), x]));
  /** El turno se nombra por su apertura (así se reconoce en la hoja de turnos); si no está en el archivo, por su identificador. */
  const turnoDe = (id: string): string => {
    const turno = turnoPorId.get(id);
    return turno === undefined ? rotulo(id) : fecha(num(turno, 'abiertoEnMs')) || id;
  };

  const ventas = v.filas.map((x) => {
    const desc = obj(x['descuento']);
    const cli = obj(x['cliente']);
    return [
      reciboDe(x), fecha(num(x, 'creadoEnMs')), rotulo(txt(x, 'cajeroUid')), rotulo(txt(x, 'cajaId')), turnoDe(txt(x, 'turnoId')), rotulo(txt(x, 'turnoId')), etiqueta(ESTADOS_VENTA, txt(x, 'estado')), txt(x, 'moneda'),
      monto(x, 'subtotal'), desc === undefined ? '' : monto(desc, 'monto'), desc === undefined ? '' : txt(desc, 'motivo'), desc === undefined ? '' : txt(desc, 'aprobadoPor'),
      monto(x, 'total'), cli === undefined ? '' : txt(cli, 'nombre'), cli === undefined ? '' : txt(cli, 'telefono'), fecha(num(x, 'anuladaEnMs')),
    ];
  });

  // Líneas y pagos: al llegar al tope se marca `recortado` y no se agrega nada más (no se arma todo para recortar después).
  const lineas: CeldaRespaldo[][] = [];
  const pagos: CeldaRespaldo[][] = [];
  for (const x of v.filas) {
    const recibo = reciboDe(x);
    for (const l of lista(x['lineas'])) {
      if (lineas.length >= MAX_FILAS_DERIVADAS_RESPALDO) { recortado = true; break; }
      lineas.push([
        recibo, txt(l, 'productoId'), txt(l, 'nombre'), num(l, 'cantidad') ?? '', monto(l, 'precioUnitario'), etiqueta(ALMACENES, txt(l, 'almacenId')),
        Array.isArray(l['series']) ? l['series'].filter((s): s is string => typeof s === 'string').join(', ') : '',
      ]);
    }
    for (const p of lista(x['pagos'])) {
      if (pagos.length >= MAX_FILAS_DERIVADAS_RESPALDO) { recortado = true; break; }
      pagos.push([recibo, etiqueta(MEDIOS, txt(p, 'medio')), txt(p, 'moneda'), monto(p, 'monto'), monto(p, 'cambio'), txt(p, 'referencia')]);
    }
  }

  const anulaciones = a.filas.map((x) => {
    const reembolsos = lista(x['reembolsos']);
    const por = (medio: string): number => reembolsos.filter((r) => r['medio'] === medio).reduce((s, r) => s + (num(r, 'monto') ?? 0), 0);
    const totalDevuelto = reembolsos.reduce((s, r) => s + (num(r, 'monto') ?? 0), 0);
    return [
      fecha(num(x, 'creadoEnMs')), reciboDeVenta(txt(x, 'ventaId')), txt(x, 'ventaId'), txt(x, 'moneda'), txt(x, 'motivo'), txt(x, 'motivoAprobador'), rotulo(txt(x, 'solicitadoPor')), rotulo(txt(x, 'aprobadoPor')),
      turnoDe(txt(x, 'turnoId')), rotulo(txt(x, 'turnoId')), turnoDe(txt(x, 'turnoIdReembolso')), rotulo(txt(x, 'turnoIdReembolso')),
      unidades(por('efectivo')), unidades(por('qr')), unidades(por('transferencia')), monto(x, 'creditoCancelado'), unidades(totalDevuelto),
    ];
  });

  // Una fila por turno y moneda: los montos de un turno viven en mapas por moneda.
  const turnos = t.filas.flatMap((x) => {
    const apertura = obj(x['apertura']); const totales = obj(x['totales']); const contado = obj(x['contado']); const esperado = obj(x['esperado']); const diferencia = obj(x['diferencia']);
    const monedas = monedasDe([apertura, totales, contado, esperado, diferencia], e.comercial.monedas);
    return monedas.map((mon) => {
      const tot = obj(totales?.[mon]);
      return [
        fecha(num(x, 'abiertoEnMs')), fecha(num(x, 'cerradoEnMs')), txt(x, 'turnoId'), txt(x, 'cajaId'), txt(x, 'cajeroUid'), etiqueta(ESTADOS_TURNO, txt(x, 'estado')), mon,
        apertura === undefined ? '' : monto(apertura, mon),
        tot === undefined ? '' : monto(tot, 'efectivo'), tot === undefined ? '' : monto(tot, 'qr'), tot === undefined ? '' : monto(tot, 'transferencia'), tot === undefined ? '' : monto(tot, 'credito'),
        tot === undefined ? '' : monto(tot, 'ingresos'), tot === undefined ? '' : monto(tot, 'egresos'),
        contado === undefined ? '' : monto(contado, mon), esperado === undefined ? '' : monto(esperado, mon), diferencia === undefined ? '' : monto(diferencia, mon),
        txt(x, 'cerradoPor'), txt(x, 'motivoCierre'),
      ];
    });
  });

  const movimientos = m.filas.map((x) => {
    const anulacion = obj(x['anulacion']);
    return [
      fecha(num(x, 'creadoEnMs')), turnoDe(txt(x, 'turnoId')), txt(x, 'turnoId'), etiqueta(TIPOS_MOVIMIENTO, txt(x, 'tipo')), txt(x, 'moneda'), monto(x, 'monto'), txt(x, 'motivo'), txt(x, 'comprobante'), txt(x, 'registradoPor'),
      // Un movimiento anterior a los tipos no trae categoría: «Sin tipo». El estado solo cambia en un depósito anulado.
      txt(x, 'categoriaNombre') || NOMBRE_SIN_TIPO, txt(x, 'banco'), anulacion === undefined ? 'Vigente' : 'Anulado',
      anulacion === undefined ? '' : txt(anulacion, 'por'), anulacion === undefined ? '' : txt(anulacion, 'motivo'), txt(x, 'anulaA'),
    ];
  });

  const creditos = cr.filas.map((x) => [
    fecha(num(x, 'creadoEnMs')), reciboDeVenta(txt(x, 'ventaId')), txt(x, 'ventaId'), txt(x, 'deudor'), txt(x, 'moneda'), monto(x, 'monto'), monto(x, 'cobrado'), monto(x, 'saldo'),
    etiqueta(ESTADOS_CREDITO, txt(x, 'estado')), txt(x, 'aprobadoPor'), txt(x, 'cajeroUid'), turnoDe(txt(x, 'turnoId')), txt(x, 'turnoId'),
  ]);

  const cobros = co.filas.map((x) => [
    fecha(num(x, 'creadoEnMs')), reciboDeVenta(txt(x, 'ventaId')), txt(x, 'ventaId'), turnoDe(txt(x, 'turnoId')), txt(x, 'turnoId'), etiqueta(MEDIOS, txt(x, 'medio')), txt(x, 'moneda'), monto(x, 'monto'), txt(x, 'referencia'), txt(x, 'registradoPor'),
  ]);

  const hojas: HojaRespaldo[] = [
    { nombre: HOJAS_RESPALDO_POS[0], filas: [[
      'Recibo', encFecha, 'Cajero (usuario)', 'Caja', 'Turno (apertura)', 'Turno (id)', 'Estado', 'Moneda', 'Subtotal', 'Descuento', 'Motivo del descuento', 'Descuento aprobado por (usuario)', 'Total',
      'Cliente', 'Teléfono del cliente', 'Anulada el',
    ], ...ventas] },
    { nombre: HOJAS_RESPALDO_POS[1], filas: [['Recibo', 'Código del producto', 'Producto', 'Cantidad', 'Precio unitario', 'Almacén', 'Series'], ...lineas] },
    { nombre: HOJAS_RESPALDO_POS[2], filas: [['Recibo', 'Medio de pago', 'Moneda', 'Monto', 'Cambio entregado', 'Referencia'], ...pagos] },
    { nombre: HOJAS_RESPALDO_POS[3], filas: [[
      encFecha, 'Recibo', 'Venta (id)', 'Moneda', 'Motivo de la solicitud', 'Motivo de la aprobación', 'Solicitada por (usuario)', 'Aprobada por (usuario)', 'Turno de la venta (apertura)', 'Turno de la venta (id)',
      'Turno del reembolso (apertura)', 'Turno del reembolso (id)',
      'Devuelto en efectivo', 'Devuelto por QR', 'Devuelto por transferencia', 'Crédito cancelado', 'Total devuelto',
    ], ...anulaciones] },
    { nombre: HOJAS_RESPALDO_POS[4], filas: [[
      `Apertura (${aclaracion})`, `Cierre (${aclaracion})`, 'Turno (id)', 'Caja', 'Cajero (usuario)', 'Estado', 'Moneda', 'Monto de apertura', 'Efectivo', 'QR', 'Transferencia', 'Crédito', 'Ingresos', 'Egresos',
      'Contado al cierre', 'Esperado al cierre', 'Diferencia', 'Cerrado por (usuario)', 'Motivo del cierre',
    ], ...turnos] },
    { nombre: HOJAS_RESPALDO_POS[5], filas: [[encFecha, 'Turno (apertura)', 'Turno (id)', 'Tipo', 'Moneda', 'Monto', 'Motivo', 'Comprobante', 'Registrado por (usuario)', 'Tipo de movimiento', 'Banco', 'Estado', 'Anulado por (usuario)', 'Motivo de la anulación', 'Anula a (movimiento)'], ...movimientos] },
    { nombre: HOJAS_RESPALDO_POS[6], filas: [[
      encFecha, 'Recibo', 'Venta (id)', 'Deudor', 'Moneda', 'Monto del crédito', 'Cobrado', 'Saldo', 'Estado', 'Aprobado por (usuario)', 'Cajero (usuario)', 'Turno (apertura)', 'Turno (id)',
    ], ...creditos] },
    { nombre: HOJAS_RESPALDO_POS[7], filas: [[encFecha, 'Recibo', 'Venta (id)', 'Turno (apertura)', 'Turno (id)', 'Medio de pago', 'Moneda', 'Monto', 'Referencia', 'Registrado por (usuario)'], ...cobros] },
  ];
  return { hojas, recortado };
}
