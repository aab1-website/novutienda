/**
 * Período de consulta (Tablero, Reportes, CSV): «hoy», «ayer», «esta semana» (lunes a hoy, D6), «este mes» o «entre fechas»,
 * resuelto a un intervalo SEMIABIERTO [desde, hasta) de instantes, en la zona horaria del mercado principal del tenant (D7).
 *
 * Una sola definición para el panel y el servidor: el panel resuelve el período y manda `{ desde, hasta, zona }` (ISO), y cada
 * callable de resumen o reporte lo valida con `validarRangoPeriodo`. Nadie más calcula «hoy» con un desfase fijo: el cambio de
 * horario de verano de una zona (p. ej. si un mercado lo tuviera) se resuelve con `Intl`, no con una resta de horas.
 *
 * Funciones puras: el instante «ahora» lo pasa quien llama.
 */
import type { Resultado } from '../contratos/claim.js';
import { esZonaHorariaValida, type ConfiguracionComercial } from '../tenant/mercados.js';

export const TIPOS_PERIODO = ['hoy', 'ayer', 'semana', 'mes', 'entre'] as const;
export type TipoPeriodo = (typeof TIPOS_PERIODO)[number];

/** Tope de días de un período (igual que la exportación de ventas): más largo, se acorta. */
export const MAX_DIAS_PERIODO = 366;

/** Un período resuelto. `desde`/`hasta` son instantes ISO (UTC); `fechaDesde`/`fechaHasta` son los días civiles que abarca, ambos incluidos. */
export interface Periodo {
  readonly tipo: TipoPeriodo;
  readonly zona: string;
  /** Instante ISO de inicio, incluido. */
  readonly desde: string;
  /** Instante ISO de fin, excluido. */
  readonly hasta: string;
  readonly desdeMs: number;
  readonly hastaMs: number;
  /** Primer día civil del período (aaaa-mm-dd, en `zona`). */
  readonly fechaDesde: string;
  /** Último día civil del período, incluido (aaaa-mm-dd, en `zona`). */
  readonly fechaHasta: string;
}

/** Lo que viaja a un callable de resumen o reporte (contrato entre sesiones del 29/11/2026). */
export interface RangoPeriodo {
  readonly desde: string;
  readonly hasta: string;
  readonly zona: string;
}

const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
const DIA_MS = 86_400_000;

const formatos = new Map<string, Intl.DateTimeFormat>();
function formatoDe(zona: string): Intl.DateTimeFormat {
  let f = formatos.get(zona);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    formatos.set(zona, f);
  }
  return f;
}

/** Hora de pared de `ms` en `zona`, leída como si fuera UTC (sirve para medir el desfase). */
function paredComoUtc(ms: number, zona: string): number {
  const p: Record<string, number> = {};
  for (const x of formatoDe(zona).formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return Date.UTC(p['year'] ?? 0, (p['month'] ?? 1) - 1, p['day'] ?? 1, p['hour'] ?? 0, p['minute'] ?? 0, p['second'] ?? 0);
}

/** Desfase de la zona en el instante `ms` (hora local − UTC), en milisegundos. */
const desfase = (ms: number, zona: string): number => paredComoUtc(ms - (ms % 1000), zona) - (ms - (ms % 1000));

/** Día civil «aaaa-mm-dd» de un instante en una zona IANA. */
export function fechaEnZona(ms: number, zona: string): string {
  return new Date(paredComoUtc(ms, zona)).toISOString().slice(0, 10);
}

/** ¿Es una fecha civil «aaaa-mm-dd» que existe? */
export function esFechaCivil(x: unknown): x is string {
  if (typeof x !== 'string') return false;
  const m = FECHA.exec(x);
  if (m === null) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === x;
}

/** Instante en que empieza el día civil `fecha` en `zona` (00:00 local). */
export function inicioDelDia(fecha: string, zona: string): number {
  const base = Date.parse(`${fecha}T00:00:00Z`);
  const primero = base - desfase(base, zona);
  // Segunda pasada: el desfase en el instante hallado puede diferir (cambio de horario entre medianoche UTC y la local).
  const candidato = base - desfase(primero, zona);
  if (fechaEnZona(candidato, zona) === fecha) return candidato;
  // La medianoche local no existe (el reloj salta de 23:59 a 01:00, p. ej. Chile): el día empieza en el salto. Con el desfase
  // de antes del salto se llega justo a ese instante.
  return base - desfase(base - DIA_MS / 2, zona);
}

/** Suma `n` días (negativo resta) a una fecha civil. */
export function sumarDias(fecha: string, n: number): string {
  return new Date(Date.parse(`${fecha}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
}

/** Días civiles de `desde` a `hasta`, ambos incluidos. */
export function diasCiviles(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / DIA_MS) + 1;
}

/** Lunes de la semana de `fecha` (la semana va de lunes a domingo). */
export function lunesDe(fecha: string): string {
  const dow = new Date(`${fecha}T00:00:00Z`).getUTCDay(); // 0 = domingo
  return sumarDias(fecha, -((dow + 6) % 7));
}

/** Zona horaria con que el Tablero y los reportes deciden «hoy»: la del mercado principal (el primero declarado, D7). */
export function zonaPrincipal(c: { readonly mercados: readonly { readonly zonaHoraria?: string }[] } | Pick<ConfiguracionComercial, 'mercados'>): string | undefined {
  const z = c.mercados[0]?.zonaHoraria;
  return z === undefined || z === '' ? undefined : z;
}

/** Arma el período de los días civiles `fechaDesde`..`fechaHasta` (ambos incluidos). */
export function periodoDeFechas(tipo: TipoPeriodo, fechaDesde: string, fechaHasta: string, zona: string): Periodo {
  const desdeMs = inicioDelDia(fechaDesde, zona);
  const hastaMs = inicioDelDia(sumarDias(fechaHasta, 1), zona);
  return { tipo, zona, desde: new Date(desdeMs).toISOString(), hasta: new Date(hastaMs).toISOString(), desdeMs, hastaMs, fechaDesde, fechaHasta };
}

export interface PedidoPeriodo {
  readonly tipo: TipoPeriodo;
  readonly ahoraMs: number;
  readonly zona: string;
  /** Solo para `entre`: primer día (aaaa-mm-dd). */
  readonly desde?: string;
  /** Solo para `entre`: último día, incluido (aaaa-mm-dd). */
  readonly hasta?: string;
}

/**
 * Resuelve un período. «Hoy» y «ayer» son días civiles enteros; «semana» va del lunes a hoy (D6); «mes», del día 1 a hoy;
 * «entre», de `desde` a `hasta`, ambos incluidos, con un tope de `MAX_DIAS_PERIODO` días. Falla con un mensaje para el usuario.
 */
export function resolverPeriodo(p: PedidoPeriodo): Resultado<Periodo> {
  if (!(TIPOS_PERIODO as readonly unknown[]).includes(p.tipo)) return { ok: false, error: 'El período no es válido.' };
  if (!esZonaHorariaValida(p.zona)) return { ok: false, error: 'La zona horaria del negocio no es válida.' };
  if (!Number.isFinite(p.ahoraMs)) return { ok: false, error: 'La hora actual no es válida.' };
  const hoy = fechaEnZona(p.ahoraMs, p.zona);
  switch (p.tipo) {
    case 'hoy': return { ok: true, valor: periodoDeFechas('hoy', hoy, hoy, p.zona) };
    case 'ayer': { const ayer = sumarDias(hoy, -1); return { ok: true, valor: periodoDeFechas('ayer', ayer, ayer, p.zona) }; }
    case 'semana': return { ok: true, valor: periodoDeFechas('semana', lunesDe(hoy), hoy, p.zona) };
    case 'mes': return { ok: true, valor: periodoDeFechas('mes', `${hoy.slice(0, 8)}01`, hoy, p.zona) };
    case 'entre': {
      if (!esFechaCivil(p.desde) || !esFechaCivil(p.hasta)) return { ok: false, error: 'Indique las fechas Desde y Hasta.' };
      if (p.desde > p.hasta) return { ok: false, error: 'La fecha Desde no puede ser posterior a Hasta.' };
      if (diasCiviles(p.desde, p.hasta) > MAX_DIAS_PERIODO) return { ok: false, error: `El período puede abarcar hasta ${MAX_DIAS_PERIODO} días. Acórtelo.` };
      return { ok: true, valor: periodoDeFechas('entre', p.desde, p.hasta, p.zona) };
    }
  }
}

/** Último día del mes de `fecha`. */
const ultimoDiaDelMes = (anio: number, mes1: number): number => new Date(Date.UTC(anio, mes1, 0)).getUTCDate();

/**
 * Período anterior comparable (comparativo C32): hoy → ayer; ayer → anteayer; semana (lunes a hoy) → los mismos días de la
 * semana pasada; mes (1 a hoy) → los mismos días del mes anterior (recortado al último día si el mes es más corto); entre →
 * la misma cantidad de días justo antes.
 */
export function periodoAnterior(p: Periodo): Periodo {
  if (p.tipo === 'semana') return periodoDeFechas('semana', sumarDias(p.fechaDesde, -7), sumarDias(p.fechaHasta, -7), p.zona);
  if (p.tipo === 'mes') {
    const [a = 0, m = 1] = p.fechaDesde.split('-').map(Number);
    const anio = m === 1 ? a - 1 : a;
    const mes = m === 1 ? 12 : m - 1;
    const pref = `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}`;
    const dia = Math.min(Number(p.fechaHasta.slice(8, 10)), ultimoDiaDelMes(anio, mes));
    return periodoDeFechas('mes', `${pref}-01`, `${pref}-${String(dia).padStart(2, '0')}`, p.zona);
  }
  const n = diasCiviles(p.fechaDesde, p.fechaHasta);
  return periodoDeFechas(p.tipo, sumarDias(p.fechaDesde, -n), sumarDias(p.fechaHasta, -n), p.zona);
}

/** Lo que manda el panel a un callable. */
export const rangoDe = (p: Periodo): RangoPeriodo => ({ desde: p.desde, hasta: p.hasta, zona: p.zona });

/** El texto ISO describe exactamente ese instante (rechaza fechas que no existen, como el 30 de febrero). */
const esInstanteExacto = (texto: string, ms: number): boolean => new Date(ms).toISOString().slice(0, 19) === texto.slice(0, 19);

/** Escritura canónica de una zona IANA (`america/la_paz` → `America/La_Paz`). */
export const zonaCanonica = (zona: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: zona }).resolvedOptions().timeZone;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** Rango validado en el borde de un callable. */
export interface RangoValidado {
  readonly desdeMs: number;
  readonly hastaMs: number;
  readonly zona: string;
}

/**
 * Valida en el servidor el `{ desde, hasta, zona }` que llega del panel: instantes ISO en UTC, `desde < hasta`, a lo sumo
 * `MAX_DIAS_PERIODO` + 1 días (un día de margen por cambios de horario) y zona IANA válida en su escritura canónica. Claves
 * extra se rechazan. La zona que llega del panel NO se cree a ciegas: el callable la compara con `zonaPrincipal` del tenant
 * (leída en el servidor) y rechaza o usa la del tenant si difieren.
 */
export function validarRangoPeriodo(x: unknown): Resultado<RangoValidado> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return { ok: false, error: 'periodo: debe ser un objeto' };
  const o = x as Record<string, unknown>;
  const extra = Object.keys(o).find((k) => k !== 'desde' && k !== 'hasta' && k !== 'zona');
  if (extra !== undefined) return { ok: false, error: `periodo: la clave ${extra} no está permitida` };
  const { desde, hasta, zona } = o;
  if (typeof desde !== 'string' || !ISO.test(desde) || typeof hasta !== 'string' || !ISO.test(hasta)) {
    return { ok: false, error: 'periodo: desde y hasta deben ser instantes ISO en UTC' };
  }
  const desdeMs = Date.parse(desde);
  const hastaMs = Date.parse(hasta);
  if (!Number.isFinite(desdeMs) || !Number.isFinite(hastaMs) || !esInstanteExacto(desde, desdeMs) || !esInstanteExacto(hasta, hastaMs)) {
    return { ok: false, error: 'periodo: fecha inválida' };
  }
  if (desdeMs >= hastaMs) return { ok: false, error: 'periodo: desde debe ser anterior a hasta' };
  if (hastaMs - desdeMs > (MAX_DIAS_PERIODO + 1) * DIA_MS) return { ok: false, error: `periodo: abarca más de ${MAX_DIAS_PERIODO} días` };
  if (!esZonaHorariaValida(zona) || zonaCanonica(zona) !== zona) return { ok: false, error: 'periodo: la zona horaria no es válida' };
  return { ok: true, valor: { desdeMs, hastaMs, zona } };
}
