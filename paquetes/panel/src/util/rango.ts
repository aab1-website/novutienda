import { fechaEnZona, inicioDelDia, sumarDias } from '@novutienda/nucleo';

/**
 * Zona horaria con que el panel decide «hoy»: la del mercado principal del negocio de la sesión (D7, 29/11/2026). La fija
 * `cargarComercial` al recibir la configuración comercial. Hasta entonces rige la zona del navegador (no se supone la de
 * ningún tenant); nunca un desfase fijo de horas.
 */
const zonaDelNavegador = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
let zonaDeSesion: string = zonaDelNavegador();

export function fijarZonaSesion(zona: string): void {
  zonaDeSesion = zona;
}

/** Al cerrar la sesión no queda la zona de ese comercio para quien entre después. */
export function restablecerZonaSesion(): void {
  zonaDeSesion = zonaDelNavegador();
}

export const zonaSesion = (): string => zonaDeSesion;

/** Fecha de calendario «aaaa-mm-dd» de un instante en la zona dada (por omisión, la del negocio de la sesión). */
export function fechaLocal(ms: number, zona: string = zonaDeSesion): string {
  return fechaEnZona(ms, zona);
}

const formatosHora = new Map<string, Intl.DateTimeFormat>();

/** «dd/mm/aaaa hh:mm» de un instante en la zona dada (por omisión, la del negocio de la sesión). */
export function fechaHoraLocal(ms: number, zona: string = zonaDeSesion): string {
  let f = formatosHora.get(zona);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    formatosHora.set(zona, f);
  }
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
  return `${p['day']}/${p['month']}/${p['year']} ${p['hour']}:${p['minute']}`;
}

/** Instante del comienzo (o del último milisegundo) del día civil `fecha` en la zona dada (por omisión, la de la sesión). */
export function msDeDia(fecha: string, fin: boolean, zona: string = zonaDeSesion): number {
  return fin ? inicioDelDia(sumarDias(fecha, 1), zona) - 1 : inicioDelDia(fecha, zona);
}

/**
 * @deprecated Use `fechaLocal`. Conserva el nombre para las pantallas que aún lo importan; ya no resta 4 horas fijas: usa la
 * zona del negocio de la sesión.
 */
export function fechaLaPaz(ms: number): string {
  return fechaLocal(ms);
}

/** Resta meses de calendario; si el día no existe en el mes destino, queda el último día de ese mes. */
export function restarMeses(fecha: string, meses: number): string {
  const [a = 0, m = 1, d = 1] = fecha.split('-').map(Number);
  const total = a * 12 + (m - 1) - meses;
  const anio = Math.floor(total / 12);
  const mes = total % 12;
  const ultimo = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
  return `${String(anio).padStart(4, '0')}-${String(mes + 1).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
}

/** Último mes por defecto: desde hace un mes hasta hoy (calendario de la zona del negocio). */
export function rangoUltimoMes(ahoraMs: number, zona: string = zonaDeSesion): { desde: string; hasta: string } {
  const hasta = fechaLocal(ahoraMs, zona);
  return { desde: restarMeses(hasta, 1), hasta };
}

/** Días de calendario que abarca el rango, contando ambos extremos. */
export function diasDelRango(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000) + 1;
}

/** El servidor de POS acepta hasta 366 días por exportación. */
export const MAX_DIAS_EXPORTACION = 366;

/** Mensaje de error del rango (o `null` si es válido). */
export function validarRango(desde: string, hasta: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) return 'Indique las fechas Desde y Hasta.';
  if (desde > hasta) return 'La fecha Desde no puede ser posterior a Hasta.';
  if (diasDelRango(desde, hasta) > MAX_DIAS_EXPORTACION) return `El rango puede abarcar hasta ${MAX_DIAS_EXPORTACION} días. Acórtelo.`;
  return null;
}
