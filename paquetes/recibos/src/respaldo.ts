// Respaldo de los comprobantes en una hoja (para un libro de Excel): función pura, sin lectura de base. El servidor lee la colección
// con tope (`llamadas/recibos.ts`, acción `exportarRespaldo`) y el panel escribe el .xlsx. Trae los mismos campos que la pantalla
// Recibos. Las celdas van SIN neutralizar: el escritor del .xlsx neutraliza todo texto que empiece con = + - @.
import { zonaPrincipal } from '@novutienda/nucleo';
import type { EstadoEnvio, Recibo } from './tipos.js';
import { ROTULO_ORIGEN } from './vista.js';

/** Comprobantes que entran al archivo; el borde pide uno más para saber si había más. */
export const MAX_RECIBOS_RESPALDO = 5_000;
export const HOJA_RESPALDO_RECIBOS = 'Recibos';

export type CeldaRespaldo = string | number;
export interface HojaRespaldo {
  readonly nombre: string;
  readonly filas: readonly (readonly CeldaRespaldo[])[];
}
export interface ResultadoRespaldoRecibos {
  readonly hojas: readonly HojaRespaldo[];
  readonly recortado: boolean;
}

const TEXTO_ENVIO: Readonly<Record<EstadoEnvio, string>> = {
  no_enviado: 'Sin enviar', sin_telefono: 'Sin teléfono del cliente', enlace_generado: 'Enlace preparado', enviado: 'Enviado', fallido: 'No se pudo preparar',
};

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

/** Instante ISO a «AAAA-MM-DD HH:MM» en la zona dada. Texto vacío si no es una fecha. */
export function fechaHoraRecibo(iso: string, zona: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const p = Object.fromEntries(formatoDe(zona).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p['year']}-${p['month']}-${p['day']} ${p['hour']}:${p['minute']}`;
}

/**
 * Arma la hoja «Recibos» (los más recientes primero, tal como llegan). `recibos` puede traer UNO más que el tope: se recorta aquí y se
 * marca `recortado`. El total va en unidades (centavos / 100) con su moneda en otra columna.
 */
export function armarRespaldoRecibos(e: { readonly comercial: { readonly mercados: readonly { readonly zonaHoraria?: string }[] }; readonly recibos: readonly Recibo[] }): ResultadoRespaldoRecibos {
  const z = zonaPrincipal(e.comercial);
  const zona = z ?? 'UTC';
  const aclaracion = z === undefined ? 'hora UTC, el negocio no tiene zona horaria' : `hora de ${z}`;
  const recortado = e.recibos.length > MAX_RECIBOS_RESPALDO;
  const incluidos = e.recibos.slice(0, MAX_RECIBOS_RESPALDO);
  // La columna «Origen» existe solo si hay alguna venta que no salió de la caja; las filas de caja no cambian.
  const conOrigen = incluidos.some((r) => r.origen !== undefined);
  const filas = incluidos.map((r) => [
    r.numero, fechaHoraRecibo(r.emitidoEn, zona), r.cliente?.nombre ?? '', r.moneda, typeof r.total === 'number' ? r.total / 100 : '',
    r.estado === 'ANULADO' ? 'Anulado' : 'Emitido', r.facturaSuma ?? '', TEXTO_ENVIO[r.envioWhatsapp?.estado] ?? 'Estado desconocido',
    ...(r.origen !== undefined ? [ROTULO_ORIGEN[r.origen]] : []),
  ]);
  return { hojas: [{ nombre: HOJA_RESPALDO_RECIBOS, filas: [['Número', `Fecha (${aclaracion})`, 'Cliente', 'Moneda', 'Total', 'Estado', 'Factura SUMA', 'WhatsApp', ...(conOrigen ? ['Origen'] : [])], ...filas] }], recortado };
}
