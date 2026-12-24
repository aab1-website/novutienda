// CONTRATO REAL con el servidor (docs/produccion/funciones.md §2-§3) y su traducción desde las operaciones del panel.
//
// El servidor expone UNA Cloud Function por módulo (`pos`, `inventarios`, `consola`, `recibos`, `medios`) que se llama
// con `{ accion, tenantId, datos }`. Cada operación del panel (`contrato.ts`) se traduce aquí a una o varias acciones
// reales: nombre, forma de `datos` y forma de la respuesta. El cliente real (`firebase.ts`) y el doble en memoria
// (`doble/transporte.ts`) pasan por esta misma traducción.
//
// Unidades: el panel trabaja en centavos y el servidor también (precios y costos en centavos de USD); `usd()` solo
// convierte para mostrar.
//
// Todas las acciones que el panel usa existen en el servidor (`ROLES_ACCION`); lo que falte se pide al dueño de las
// funciones, nunca se inventa en el panel.
import type { Entrada, NombreCallable, Salida } from './contrato.js';
import { ROLES_ACCION } from './acciones.generado.js';
import { ErrorApi } from './errores.js';
import { ponerMarca } from './marca.js';
import type {
  AprobacionPos, CarritoGuardado, ResumenCarritoSupervision, ConteoAbierto, ConteoVista, ListaConMarca, MarcaOcultamiento, ProductoDeConteo, CotizacionesVigentes, CreditoVista, Medio, MedioLogo, MermaVista, MovimientoVista, ProductoPanel,
  Rol, TurnoPos, UbicacionId, UnidadSerie, UsuarioVista, VentaPos, VistaComercial, VistaRedondeo, CotizacionInicio, ResumenInicio,
} from './tipos.js';
import { ID_NEGOCIO } from './tipos.js';
import { fijarRedondeo } from '../util/precio.js';
import { msDeDia } from '../util/rango.js';
import { esFechaCivil } from '@novutienda/nucleo';

export type Modulo = 'pos' | 'inventarios' | 'consola' | 'recibos' | 'medios' | 'proformas';
export type ClaveAccion = `${Modulo}.${string}`;

const TODOS: readonly Rol[] = ['caj', 'sup', 'adm'];

/** Roles de cada acción real: derivados del registro (`pnpm registro:generar`), sin tabla a mano. */
export { ROLES_ACCION };

export const rolesDeAccion = (clave: string): readonly Rol[] => ROLES_ACCION[clave] ?? [];

/** Lo que una traducción necesita para hablar con el servidor. */
export interface ContextoReal {
  /** Una llamada al callable `modulo` con `{ accion, tenantId, datos }`. */
  llamar(modulo: Modulo, accion: string, datos?: object): Promise<unknown>;
  /** Rol de quien llama (solo para elegir entre acciones; el servidor decide el permiso). */
  readonly rol: Rol | undefined;
  /** Verdadero si la sesión que hizo la llamada sigue siendo la vigente; una respuesta tardía de otra sesión no debe fijar estado global. */
  sesionVigente(): boolean;
  /** Espera entre reintentos (inyectable en las pruebas). */
  esperar(ms: number): Promise<void>;
}

export interface Traduccion<N extends NombreCallable> {
  /** Acciones reales que invoca (para roles y pruebas de conformidad). */
  readonly usa: readonly ClaveAccion[];
  /** Roles de la operación del panel si difieren de las acciones que usa. */
  readonly roles?: readonly Rol[];
  ejecutar(c: ContextoReal, e: Entrada<N>): Promise<Salida<N>>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Ayudas de traducción
// ---------------------------------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const OK = { ok: true } as const;

/** Centavos de USD → dólares decimales. Ninguna acción vigente lo pide (todas van en centavos); queda como utilidad de presentación. */
export const usd = (centavos: number): number => centavos / 100;

/** aaaa-mm-dd (calendario de la zona del negocio) → milisegundos Unix, al inicio o al final del día. */
export function msDeFecha(fecha: string, fin: boolean): number {
  if (!esFechaCivil(fecha)) throw new ErrorApi('invalid-argument', 'La fecha debe tener la forma aaaa-mm-dd.');
  return msDeDia(fecha, fin);
}

const quitar = (o: object, ...claves: string[]): Obj => Object.fromEntries(Object.entries(o).filter(([k]) => !claves.includes(k)));
const lista = (r: unknown, clave: string): Obj[] => {
  const v = (r as Obj | null)?.[clave];
  return Array.isArray(v) ? (v as Obj[]) : [];
};
/**
 * Marca de ocultamiento de una respuesta (`existenciasOcultas: true` + `conteosAbiertos`), o `undefined`. Falla cerrado: si llega
 * `existenciasOcultas` sin una lista válida, la marca queda con lista vacía en lugar de perderse.
 */
function marcaDeRespuesta(r: unknown): MarcaOcultamiento | undefined {
  const o = (r ?? {}) as Obj;
  if (o['existenciasOcultas'] !== true) return undefined;
  const conteosAbiertos = (Array.isArray(o['conteosAbiertos']) ? (o['conteosAbiertos'] as Obj[]) : []).map(
    (c): ConteoAbierto => ({ ubicacionId: String(c['ubicacionId']), conteoId: String(c['conteoId']), abiertoEn: typeof c['abiertoEn'] === 'string' ? c['abiertoEn'] : null }),
  );
  return { existenciasOcultas: true, conteosAbiertos };
}
/** La lista con la marca como propiedades no enumerables y de solo lectura (solo si la respuesta la trae). */
const conMarcaDe = <T>(items: T[], r: unknown): ListaConMarca<T> => ponerMarca(items, marcaDeRespuesta(r));
/** Cantidad que puede venir oculta: `null` se conserva (oculto), un número sirve, ausente es 0 (sin documento de existencia). */
const cantidadOculta = (v: unknown): number | null => (v === null ? null : typeof v === 'number' ? v : 0);

/** Forma defensiva de la vista comercial del servidor: lo que no cumple el tipo se descarta, nunca se inventa. */
function vistaComercialDe(r: unknown): VistaComercial {
  const o = (r ?? {}) as Obj;
  const crudos = Array.isArray(o['mercados']) ? (o['mercados'] as unknown[]) : [];
  const monedas = Array.isArray(o['monedasCaja']) ? (o['monedasCaja'] as unknown[]) : [];
  const mercados: Array<VistaComercial['mercados'][number]> = [];
  for (const x of crudos) {
    if (typeof x !== 'object' || x === null) continue;
    const m = x as Obj;
    const { id, nombre, monedaVenta, monedaBase, tieneTipoCambio } = m;
    if (typeof id !== 'string' || typeof nombre !== 'string' || typeof monedaVenta !== 'string' || typeof monedaBase !== 'string' || typeof tieneTipoCambio !== 'boolean') continue;
    const zona = m['zonaHoraria'];
    mercados.push({ id, nombre, monedaVenta, monedaBase, tieneTipoCambio, ...(typeof zona === 'string' && zona !== '' ? { zonaHoraria: zona } : {}) });
  }
  return {
    mercados,
    monedasCaja: monedas.filter((x): x is string => typeof x === 'string'),
    ...(typeof o['monedaCosto'] === 'string' ? { monedaCosto: o['monedaCosto'] } : {}),
  };
}

const campo = <T>(r: unknown, clave: string): T => (r as Obj)[clave] as T;
const sinVacios = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** Traducción directa: misma acción, mismos `datos`, misma respuesta. */
const directa = <N extends NombreCallable>(modulo: Modulo, accion: string): Traduccion<N> => ({
  usa: [`${modulo}.${accion}`],
  ejecutar: async (c, e) => (await c.llamar(modulo, accion, e as object)) as Salida<N>,
});

/** Acción de escritura de la consola que responde `{ ok: true }` (o `{ productoId }`/`{ claim }`): el panel solo necesita el éxito. */
const comoOk = <N extends NombreCallable>(modulo: Modulo, accion: string, datos: (e: Entrada<N>) => object): Traduccion<N> => ({
  usa: [`${modulo}.${accion}`],
  ejecutar: async (c, e) => {
    await c.llamar(modulo, accion, datos(e));
    return OK as Salida<N>;
  },
});

export const REINTENTOS_FINALIZAR = 8;
export const ESPERA_FINALIZAR_MS = 1500;
/**
 * Espera máxima a que el servidor termine de procesar una subida cuando la llamada se corta por tiempo o por red
 * (un video de 200 MB tarda más de un minuto y el SDK corta las llamadas largas): se reintenta con retroceso.
 */
export const ESPERA_SUBIDA_MAXIMA_MS = 120_000;
export const ESPERA_SUBIDA_TOPE_MS = 8000;

const ESTADOS_APROBACION = ['pendiente', 'aprobada', 'rechazada', 'usada'] as const;

// ---------------------------------------------------------------------------------------------------------------------
// Lecturas con forma distinta a la del panel
// ---------------------------------------------------------------------------------------------------------------------

function aProducto(p: Obj, costos: ReadonlyMap<string, number> | undefined): ProductoPanel {
  const ex = (p['existencias'] ?? {}) as Record<string, unknown>;
  const existencias = { tienda: cantidadOculta(ex['tienda']), 'deposito-1': cantidadOculta(ex['deposito-1']), 'deposito-2': cantidadOculta(ex['deposito-2']) } as Record<UbicacionId, number | null>;
  const id = String(p['id']);
  const costo = costos?.get(id);
  return sinVacios({
    id,
    nombre: String(p['nombre']),
    categoria: String(p['categoria'] ?? ''),
    marca: p['marca'] as string | undefined,
    sku: String(p['sku'] ?? id),
    activo: p['activo'] === true,
    publicado: p['publicado'] === true,
    conSerie: p['conSerie'] === true,
    garantiaMeses: p['garantiaMeses'] as number | undefined,
    minimo: p['minimo'] as number | undefined,
    precioUSD: p['precioCentavosUSD'] as ProductoPanel['precioUSD'],
    sinPrecio: Array.isArray(p['sinPrecio']) ? (p['sinPrecio'] as unknown[]).filter((x): x is string => typeof x === 'string') : undefined,
    costoUSD: costo,
    // `null` = oculto por un conteo abierto; ausente = no controla stock; un número (incluso 0) es la existencia real.
    stockTotal: p['stockTotal'] === null ? null : (p['stockTotal'] as number | undefined),
    existencias,
    bajoMinimo: p['bajoMinimo'] === null ? null : p['bajoMinimo'] === true,
    disponible: p['disponible'] === null ? null : p['disponible'] === true,
  }) as ProductoPanel;
}

function aMovimiento(m: Obj): MovimientoVista {
  const ref = (m['referencia'] ?? {}) as Obj;
  const referencia = typeof ref['tipo'] === 'string' ? `${ref['tipo']}:${String(ref['id'] ?? '')}` : undefined;
  return sinVacios({
    id: `${String(m['operacionId'])}~${String(m['productoId'])}~${String(m['ubicacionId'])}`,
    operacionId: String(m['operacionId']),
    productoId: String(m['productoId']),
    ubicacionId: m['ubicacionId'] as UbicacionId,
    tipo: m['tipo'] as MovimientoVista['tipo'],
    delta: Number(m['delta']),
    // Ausente (no 0) cuando el servidor lo quita por un conteo abierto.
    saldoUbicacion: typeof m['saldoUbicacion'] === 'number' ? m['saldoUbicacion'] : undefined,
    series: (m['series'] as string[] | undefined) ?? [],
    referencia,
    por: String(m['por']),
    rol: m['rol'] as Rol,
    fecha: String(m['fecha']),
    motivo: m['motivo'] as string | undefined,
    nota: typeof m['nota'] === 'string' ? m['nota'] : undefined,
  }) as MovimientoVista;
}

function aMerma(m: Obj): MermaVista {
  return sinVacios({
    mermaId: String(m['id']),
    productoId: String(m['productoId']),
    ubicacionId: m['ubicacionId'] as UbicacionId,
    cantidad: Number(m['cantidad']),
    series: (m['series'] as string[] | undefined) ?? [],
    motivo: String(m['motivo'] ?? ''),
    estado: m['estado'] as MermaVista['estado'],
    solicitadaPor: String(m['solicitadaPor']),
    resueltaPor: m['resueltaPor'] as string | undefined,
    motivoResolucion: m['resolucionMotivo'] as string | undefined,
    fecha: String(m['solicitadaEn'] ?? ''),
  }) as MermaVista;
}

function aMedio(m: Obj): Medio {
  return { ...(quitar(m, 'id') as unknown as Medio), id: String(m['id']) };
}
function aMedioLogo(m: Obj): MedioLogo {
  return { ...(quitar(m, 'id') as unknown as MedioLogo), id: String(m['id']) };
}

/**
 * `finalizarSubida` con reintentos. El disparador de Storage también finaliza la subida al llegar el original: si gana él,
 * esta llamada responde «ya fue resuelta» (failed-precondition) aunque el medio ya esté listo. La acción es idempotente: se
 * reintenta hasta que devuelva el medio; si la subida fue rechazada de verdad, el error persiste y se muestra.
 */
async function finalizarConReintentos<T>(c: Parameters<Traduccion<'finalizarSubida'>['ejecutar']>[0], e: { subidaId: string }, convertir: (m: Obj) => T): Promise<T> {
  let intentosResuelta = 0;
  let esperado = 0;
  let espera = ESPERA_FINALIZAR_MS;
  for (;;) {
    try {
      return convertir(campo(await c.llamar('medios', 'finalizarSubida', e), 'medio') as Obj);
    } catch (err) {
      if (!(err instanceof ErrorApi)) throw err;
      if (err.codigoHttps === 'failed-precondition' && (intentosResuelta += 1) < REINTENTOS_FINALIZAR) {
        await c.esperar(ESPERA_FINALIZAR_MS);
      } else if ((err.codigoHttps === 'deadline-exceeded' || err.codigoHttps === 'unavailable') && esperado < ESPERA_SUBIDA_MAXIMA_MS) {
        // La llamada se cortó, pero el servidor puede seguir procesando: se reintenta con retroceso (hasta ~2 minutos).
        await c.esperar(espera);
        esperado += espera;
        espera = Math.min(Math.round(espera * 1.5), ESPERA_SUBIDA_TOPE_MS);
      } else throw err;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Tabla de traducciones: una por operación del panel
// ---------------------------------------------------------------------------------------------------------------------

export const TRADUCCION: { readonly [N in NombreCallable]: Traduccion<N> } = {
  // ---- POS ----
  abrirTurno: directa('pos', 'abrirTurno'),
  cerrarTurno: directa('pos', 'cerrarTurno'),
  cerrarTurnoForzado: directa('pos', 'cerrarTurnoForzado'),
  confirmarVenta: directa('pos', 'confirmarVenta'),
  crearCarrito: { usa: ['pos.crearCarrito'], ejecutar: async (c, e) => campo(await c.llamar('pos', 'crearCarrito', e), 'carrito') },
  guardarCarrito: { usa: ['pos.guardarCarrito'], ejecutar: async (c, e) => campo(await c.llamar('pos', 'guardarCarrito', e), 'carrito') },
  cancelarCarrito: { usa: ['pos.cancelarCarrito'], ejecutar: async (c, e) => campo(await c.llamar('pos', 'cancelarCarrito', e), 'carrito') },
  misCarritos: { usa: ['pos.misCarritos'], ejecutar: async (c) => lista(await c.llamar('pos', 'misCarritos', {}), 'carritos') as unknown as CarritoGuardado[] },
  // Solo los carritos de la supervisión; si no hay turno abierto el servidor responde `{ turno: null }` y no hay carritos.
  carritosSupervision: { usa: ['pos.supervision'], ejecutar: async (c) => lista(await c.llamar('pos', 'supervision', {}), 'carritos') as unknown as ResumenCarritoSupervision[] },
  solicitarAprobacion: directa('pos', 'solicitarAprobacion'),
  resolverAprobacion: directa('pos', 'resolverAprobacion'),
  solicitarAnulacion: directa('pos', 'solicitarAnulacion'),
  aprobarAnulacion: directa('pos', 'aprobarAnulacion'),
  rechazarAnulacion: directa('pos', 'rechazarAnulacion'),
  registrarMovimientoCaja: directa('pos', 'registrarMovimientoCaja'),
  cobrarCredito: directa('pos', 'cobrarCredito'),
  guardarConfigPos: { usa: ['pos.guardarConfig'], ejecutar: async (c, e) => campo(await c.llamar('pos', 'guardarConfig', { config: e.config }), 'config') },
  leerConfigPos: { usa: ['pos.leerConfig'], ejecutar: async (c) => campo(await c.llamar('pos', 'leerConfig', {}), 'config') },
  turnoActual: { usa: ['pos.miTurno'], ejecutar: async (c) => (campo<TurnoPos | null>(await c.llamar('pos', 'miTurno', {}), 'turno') ?? null) },
  listarTurnos: {
    usa: ['pos.turnos'],
    ejecutar: async (c, e) => {
      const turnos = lista(await c.llamar('pos', 'turnos', { limite: 200 }), 'turnos') as unknown as TurnoPos[];
      return turnos.filter((t) => (e.estado === undefined ? true : e.estado === 'abierto' ? t.estado === 'abierto' : t.estado !== 'abierto'));
    },
  },
  listarVentas: {
    usa: ['pos.misVentas'],
    ejecutar: async (c, e) => {
      const datos = sinVacios({
        turnoId: e.turnoId,
        desde: e.desde === undefined ? undefined : msDeFecha(e.desde, false),
        hasta: e.hasta === undefined ? undefined : msDeFecha(e.hasta, true),
        limite: 200,
      });
      const ventas = lista(await c.llamar('pos', 'misVentas', datos), 'ventas') as unknown as VentaPos[];
      return e.conSolicitudAnulacion === true ? ventas.filter((v) => v.solicitudAnulacion !== undefined && v.estado === 'confirmada') : ventas;
    },
  },
  resumenTurno: {
    usa: ['pos.resumenTurno'],
    ejecutar: async (c, e) => {
      const r = await c.llamar('pos', 'resumenTurno', sinVacios({ turnoId: e.turnoId, cajeroUid: e.cajeroUid }));
      return ((r as { resumen?: unknown }).resumen ?? null) as never;
    },
  },
  misTurnos: {
    usa: ['pos.misTurnos'],
    ejecutar: async (c, e) =>
      (await c.llamar('pos', 'misTurnos', sinVacios({
        desde: e.desde === undefined ? undefined : msDeFecha(e.desde, false),
        hasta: e.hasta === undefined ? undefined : msDeFecha(e.hasta, true),
        cajeroUid: e.cajeroUid,
        despuesDe: e.despuesDe,
      }))) as never,
  },
  misVentas: {
    usa: ['pos.misVentas'],
    ejecutar: async (c, e) =>
      (await c.llamar('pos', 'misVentas', sinVacios({
        turnoId: e.turnoId,
        desde: e.desde === undefined ? undefined : msDeFecha(e.desde, false),
        hasta: e.hasta === undefined ? undefined : msDeFecha(e.hasta, true),
        despuesDe: e.despuesDe,
        limite: 50,
      }))) as never,
  },
  listarAprobaciones: {
    usa: ['pos.aprobaciones'],
    ejecutar: async (c, e) => {
      // El servidor, sin `estado`, devuelve solo las pendientes: para «todas» se piden los cuatro estados.
      const estados = e.estado === undefined ? ESTADOS_APROBACION : [e.estado];
      const partes = await Promise.all(estados.map(async (estado) => lista(await c.llamar('pos', 'aprobaciones', { estado, limite: 200 }), 'aprobaciones')));
      return (partes.flat() as unknown as AprobacionPos[]).sort((a, b) => b.solicitadoEnMs - a.solicitadoEnMs);
    },
  },
  listarMovimientosCaja: {
    usa: ['pos.movimientosCaja'],
    ejecutar: async (c, e) => {
      if (e.turnoId === undefined) throw new ErrorApi('invalid-argument', 'Indique el turno.');
      return lista(await c.llamar('pos', 'movimientosCaja', { turnoId: e.turnoId, limite: 200 }), 'movimientos') as never;
    },
  },
  listarCreditos: {
    usa: ['pos.creditos'],
    // El vendedor solo recibe los créditos de sus ventas (lo filtra el servidor).
    ejecutar: async (c, e) => {
      const creditos = lista(await c.llamar('pos', 'creditos', e.estado === 'pendiente' || e.estado === 'cobrado' || e.estado === 'anulado' ? { estado: e.estado, limite: 200 } : { limite: 200 }), 'creditos') as unknown as CreditoVista[];
      return creditos;
    },
  },
  exportarVentasCsv: {
    usa: ['pos.exportarVentasCsv'],
    ejecutar: async (c, e) => {
      // El servidor exige un rango acotado (hasta 366 días): sin fechas se pide el último año.
      const hasta = e.hasta === undefined ? Date.now() : msDeFecha(e.hasta, true);
      const desde = e.desde === undefined ? Math.max(0, hasta - 365 * 86_400_000) : msDeFecha(e.desde, false);
      const r = await c.llamar('pos', 'exportarVentasCsv', { desde, hasta });
      return { csv: String(campo(r, 'csv')), truncado: campo(r, 'truncado') === true };
    },
  },
  exportarRespaldoPos: {
    usa: ['pos.exportarRespaldo'],
    ejecutar: async (c) => {
      const r = await c.llamar('pos', 'exportarRespaldo', {});
      return { hojas: campo<Salida<'exportarRespaldoPos'>['hojas']>(r, 'hojas'), recortado: campo(r, 'recortado') === true };
    },
  },
  exportarRespaldoRecibos: {
    usa: ['recibos.exportarRespaldo'],
    ejecutar: async (c) => {
      const r = await c.llamar('recibos', 'exportarRespaldo', {});
      return { hojas: campo<Salida<'exportarRespaldoRecibos'>['hojas']>(r, 'hojas'), recortado: campo(r, 'recortado') === true };
    },
  },
  listarAuditoria: {
    usa: ['consola.auditoria'],
    ejecutar: async (c, e) => lista(await c.llamar('consola', 'auditoria', sinVacios({ desde: e.desde === undefined ? undefined : msDeFecha(e.desde, false), hasta: e.hasta === undefined ? undefined : msDeFecha(e.hasta, true), accion: e.accion, uid: e.uid, limite: e.limite })), 'entradas') as never,
  },
  resumenPeriodo: {
    usa: ['pos.resumenPeriodo'],
    ejecutar: async (c, e) => (await c.llamar('pos', 'resumenPeriodo', { desde: e.desde, hasta: e.hasta, zona: e.zona })) as never,
  },
  reporteVentas: {
    usa: ['pos.reporteVentas'],
    ejecutar: async (c, e) => (await c.llamar('pos', 'reporteVentas', { desde: e.desde, hasta: e.hasta, zona: e.zona, agrupacion: e.agrupacion })) as never,
  },
  reporteAnulaciones: {
    usa: ['pos.reporteAnulaciones'],
    ejecutar: async (c, e) => (await c.llamar('pos', 'reporteAnulaciones', { desde: e.desde, hasta: e.hasta, zona: e.zona })) as never,
  },
  reporteDescuentos: {
    usa: ['pos.reporteDescuentos'],
    ejecutar: async (c, e) => (await c.llamar('pos', 'reporteDescuentos', { desde: e.desde, hasta: e.hasta, zona: e.zona })) as never,
  },
  reporteCierres: {
    usa: ['pos.reporteCierres'],
    ejecutar: async (c, e) => (await c.llamar('pos', 'reporteCierres', { desde: e.desde, hasta: e.hasta, zona: e.zona })) as never,
  },
  reporteCaja: {
    usa: ['pos.reporteCaja'],
    ejecutar: async (c, e) => (await c.llamar('pos', 'reporteCaja', { desde: e.desde, hasta: e.hasta, zona: e.zona })) as never,
  },
  reporteCreditos: {
    usa: ['pos.reporteCreditos'],
    ejecutar: async (c) => (await c.llamar('pos', 'reporteCreditos', {})) as never,
  },
  exportarReporteCsv: {
    usa: ['pos.exportarReporteCsv'],
    ejecutar: async (c, e) => (await c.llamar('pos', 'exportarReporteCsv', sinVacios({ reporte: e.reporte, agrupacion: e.agrupacion, desde: e.desde, hasta: e.hasta, zona: e.zona }))) as never,
  },
  // Tipos de ingreso y egreso de la caja y depósitos en banco.
  leerTiposCaja: directa('pos', 'leerTiposCaja'),
  guardarTiposCaja: directa('pos', 'guardarTiposCaja'),
  registrarDeposito: directa('pos', 'registrarDeposito'),
  anularDeposito: directa('pos', 'anularDeposito'),
  // Multas a vendedores.
  imponerMulta: directa('pos', 'imponerMulta'),
  pagarMulta: directa('pos', 'pagarMulta'),
  anularMulta: directa('pos', 'anularMulta'),
  listarMultas: {
    usa: ['pos.multas'],
    ejecutar: async (c, e) => lista(await c.llamar('pos', 'multas', sinVacios({ estado: e.estado, limite: 200 })), 'multas') as never,
  },
  misMultas: {
    usa: ['pos.misMultas'],
    ejecutar: async (c, e) => lista(await c.llamar('pos', 'misMultas', sinVacios({ estado: e.estado })), 'multas') as never,
  },
  reporteMultas: {
    usa: ['pos.reporteMultas'],
    ejecutar: async (c, e) => (await c.llamar('pos', 'reporteMultas', { desde: e.desde, hasta: e.hasta, zona: e.zona })) as never,
  },

  // ---- Inventarios ----
  // Alta, edición y cambio de precio viven en Inventarios: precios y costo en centavos de USD, sin conversión; `null` vacía
  // marca, garantía, mínimo o costo; la repetición con el mismo `operacionId` devuelve `repetida`.
  crearProducto: directa('inventarios', 'crearProducto'),
  actualizarProducto: {
    usa: ['inventarios.editarProducto'],
    ejecutar: async (c, e) => {
      if (Object.keys(e.cambios).length === 0) throw new ErrorApi('invalid-argument', 'No hay cambios que guardar.');
      return (await c.llamar('inventarios', 'editarProducto', e)) as Salida<'actualizarProducto'>;
    },
  },
  ingresar: directa('inventarios', 'ingresar'),
  traspasar: directa('inventarios', 'traspasar'),
  ajustar: directa('inventarios', 'ajustar'),
  solicitarMerma: directa('inventarios', 'solicitarMerma'),
  resolverMerma: directa('inventarios', 'resolverMerma'),
  abrirConteo: directa('inventarios', 'abrirConteo'),
  registrarLineaConteo: directa('inventarios', 'registrarLineaConteo'),
  cerrarConteo: directa('inventarios', 'cerrarConteo'),
  cancelarConteo: directa('inventarios', 'cancelarConteo'),
  simularImportacionProductos: {
    usa: ['inventarios.importarProductosCsv'],
    ejecutar: async (c, e) => campo(await c.llamar('inventarios', 'importarProductosCsv', { ...e, simular: true }), 'simulacion'),
  },
  importarProductosCsv: {
    usa: ['inventarios.importarProductosCsv'],
    ejecutar: async (c, e) => quitar((await c.llamar('inventarios', 'importarProductosCsv', sinVacios({ ...e }))) as Obj, 'simular') as never,
  },
  exportarProductosCsv: {
    usa: ['inventarios.exportarCsv'],
    ejecutar: async (c) => ({ csv: String(campo(await c.llamar('inventarios', 'exportarCsv', c.rol === 'adm' ? { conCostos: true } : {}), 'csv')) }),
  },
  exportarInventarioTotal: {
    usa: ['inventarios.exportarTotal'],
    ejecutar: async (c) => {
      const r = await c.llamar('inventarios', 'exportarTotal', {});
      return { hojas: campo<Salida<'exportarInventarioTotal'>['hojas']>(r, 'hojas'), recortado: campo(r, 'recortado') === true, seriesRecortadas: campo(r, 'seriesRecortadas') === true };
    },
  },
  resumenPeriodoInventario: {
    usa: ['inventarios.resumenPeriodo'],
    ejecutar: async (c, e) => (await c.llamar('inventarios', 'resumenPeriodo', { desde: e.periodo.desde, hasta: e.periodo.hasta, zona: e.periodo.zona })) as unknown as Salida<'resumenPeriodoInventario'>,
  },
  reporteInventario: {
    usa: ['inventarios.reporte'],
    ejecutar: async (c, e) => (await c.llamar('inventarios', 'reporte', {
      tipo: e.tipo, desde: e.periodo.desde, hasta: e.periodo.hasta, zona: e.periodo.zona,
      ...(e.productoId !== undefined ? { productoId: e.productoId } : {}), ...(e.ubicacionId !== undefined ? { ubicacionId: e.ubicacionId } : {}),
      ...(e.dias !== undefined ? { dias: e.dias } : {}), ...(e.criterio !== undefined ? { criterio: e.criterio } : {}), ...(e.subtipo !== undefined ? { subtipo: e.subtipo } : {}),
    })) as unknown as Salida<'reporteInventario'>,
  },
  listarProductos: {
    usa: ['inventarios.listarProductos', 'inventarios.costos'],
    roles: TODOS,
    ejecutar: async (c) => {
      const respuesta = await c.llamar('inventarios', 'listarProductos', {});
      const productos = lista(respuesta, 'productos');
      // Los costos son solo del administrador (`inventarios.costos`): al resto ni se le piden.
      let costos: Map<string, number> | undefined;
      if (c.rol === 'adm') {
        costos = new Map(lista(await c.llamar('inventarios', 'costos', {}), 'costos').map((x) => [String(x['productoId']), Number(x['costoUSD'])]));
      }
      return conMarcaDe(productos.map((p) => aProducto(p, costos)), respuesta);
    },
  },
  listarSeries: {
    usa: ['inventarios.series'],
    ejecutar: async (c, e) => {
      const r = await c.llamar('inventarios', 'series', sinVacios({ productoId: e.productoId, ubicacionId: e.ubicacionId, soloDisponibles: e.soloDisponibles }));
      return conMarcaDe(lista(r, 'unidades') as unknown as UnidadSerie[], r);
    },
  },
  buscarSerie: {
    usa: ['inventarios.buscarSerie'],
    ejecutar: async (c, e) => lista(await c.llamar('inventarios', 'buscarSerie', { serie: e.serie.trim(), ...(e.productoId !== undefined ? { productoId: e.productoId } : {}), ...(e.porInicio === true ? { porInicio: true } : {}) }), 'unidades') as unknown as UnidadSerie[],
  },
  listarMovimientos: {
    usa: ['inventarios.movimientos'],
    ejecutar: async (c, e) => {
      const datos = sinVacios({
        productoId: e.productoId,
        desde: e.desde === undefined ? undefined : msDeFecha(e.desde, false),
        hasta: e.hasta === undefined ? undefined : msDeFecha(e.hasta, true),
        tipo: e.tipo,
        uid: e.usuario,
        limite: e.limite ?? 200,
      });
      // El servidor filtra por tipo y por persona; `costoUSDUnit` solo llega al administrador y la vista no lo usa.
      const r = await c.llamar('inventarios', 'movimientos', datos);
      return { movimientos: lista(r, 'movimientos').map(aMovimiento), cortada: campo(r, 'cortada') === true, ...marcaDeRespuesta(r) };
    },
  },
  listarMermas: {
    usa: ['inventarios.mermas'],
    ejecutar: async (c, e) => {
      const r = await c.llamar('inventarios', 'mermas', sinVacios({ estado: e.estado, limite: 200 }));
      return { mermas: lista(r, 'mermas').map(aMerma), cortada: campo(r, 'cortada') === true };
    },
  },
  listarConteos: {
    usa: ['inventarios.conteos', 'inventarios.conteo'],
    roles: TODOS,
    ejecutar: async (c) => {
      const conteos = lista(await c.llamar('inventarios', 'conteos', { limite: 50 }), 'conteos');
      return Promise.all(
        conteos.map(async (k): Promise<ConteoVista> => {
          const detalle = await c.llamar('inventarios', 'conteo', { conteoId: String(k['id']) });
          const lineas = lista(detalle, 'lineas').map((l) => sinVacios({ productoId: String(l['productoId']), contado: Number(l['contado']), series: l['series'] as string[] | undefined }));
          const cabecera = ((detalle as Obj)['conteo'] ?? {}) as Obj;
          return sinVacios({
            conteoId: String(k['id']), ubicacionId: k['ubicacionId'] as UbicacionId, estado: k['estado'] as ConteoVista['estado'], abiertoPor: String(k['abiertoPor']),
            cerradoPor: k['cerradoPor'] as string | undefined,
            canceladoPor: (k['canceladoPor'] ?? cabecera['canceladoPor']) as string | undefined,
            motivoCancelacion: (k['motivo'] ?? cabecera['motivo']) as string | undefined, fecha: String(k['abiertoEn'] ?? ''), lineas,
            // Con el conteo abierto, la lista a contar (sin existencias) llega a todo rol.
            productos: Array.isArray((detalle as Obj)['productos']) ? ((detalle as Obj)['productos'] as ProductoDeConteo[]) : undefined,
            // `resultado` (teórico, contado, diferencia) solo llega a sup/adm y con el conteo cerrado.
            resultado: (detalle as Obj)['resultado'] as ConteoVista['resultado'],
          }) as ConteoVista;
        }),
      );
    },
  },
  cotizacionesVigentes: {
    // Para todos los roles; además trae la política de redondeo del negocio, que el panel adopta para calcular precios.
    usa: ['pos.cotizaciones'],
    roles: TODOS,
    ejecutar: async (c) => {
      const r = (await c.llamar('pos', 'cotizaciones', {})) as Obj;
      if (c.sesionVigente()) fijarRedondeo(r['redondeo']);
      return (r['cotizaciones'] ?? {}) as CotizacionesVigentes;
    },
  },

  // ---- Cotizaciones ----
  opcionesProforma: directa('proformas', 'leerOpciones'),
  calcularProforma: directa('proformas', 'calcular'),
  emitirProforma: directa('proformas', 'emitir'),
  proformas: directa('proformas', 'listar'),
  proforma: { usa: ['proformas.leer'], ejecutar: async (c, e) => campo(await c.llamar('proformas', 'leer', e), 'proforma') },
  pdfProforma: directa('proformas', 'pdf'),
  leerCuentasCobro: directa('proformas', 'leerCuentas'),
  guardarCuentasCobro: directa('proformas', 'guardarCuentas'),

  // ---- Recibos ----
  buscarComprobantes: {
    usa: ['recibos.buscarComprobantes'],
    ejecutar: async (c, e) => lista(await c.llamar('recibos', 'buscarComprobantes', e.consulta), 'recibos') as never,
  },
  enviarRecibo: directa('recibos', 'enviarRecibo'),
  referenciarFacturaSuma: comoOk('recibos', 'referenciarFacturaSuma', (e) => e),
  guardarPlantilla: comoOk('recibos', 'guardarPlantilla', (e) => e),
  leerPlantilla: { usa: ['recibos.leerPlantilla'], ejecutar: async (c) => campo(await c.llamar('recibos', 'leerPlantilla', {}), 'plantilla') },
  obtenerRecibo: {
    usa: ['recibos.leerRecibo'],
    ejecutar: async (c, e) => {
      try {
        // Id determinista del comprobante de una venta (`reciboIdDe` de @novutienda/recibos); el comprobante puede tardar en emitirse.
        return campo(await c.llamar('recibos', 'leerRecibo', { reciboId: `recibo-${e.ventaId}` }), 'recibo');
      } catch (err) {
        if (err instanceof ErrorApi && err.codigoHttps === 'not-found') return null;
        throw err;
      }
    },
  },

  // ---- Consola ----
  obtenerTablero: directa('consola', 'tablero'),
  publicarSitio: directa('consola', 'publicarSitio'),
  cambiarPrecioUSD: comoOk('inventarios', 'cambiarPrecioUSD', (e) => ({ operacionId: e.operacionId, productoId: e.productoId, precioUSD: e.precioUSD })),
  guardarFicha: comoOk('consola', 'guardarFicha', (e) => e),
  reservarSubida: directa('medios', 'reservarSubida'),
  reservarSubidaLogo: {
    usa: ['medios.reservarSubida'],
    ejecutar: async (c, e) => (await c.llamar('medios', 'reservarSubida', { subidaId: e.subidaId, productoId: ID_NEGOCIO, tipo: 'logo', bytes: e.bytes })) as never,
  },
  estadoSubidaLogo: {
    usa: ['medios.estadoSubida'],
    ejecutar: async (c, e) => {
      const r = (await c.llamar('medios', 'estadoSubida', e)) as Obj;
      const medio = r['medio'];
      return { estado: r['estado'] as never, ...(typeof medio === 'object' && medio !== null ? { medio: aMedioLogo(medio as Obj) } : {}), ...(typeof r['motivo'] === 'string' ? { motivo: r['motivo'] } : {}) };
    },
  },
  leerLogo: { usa: ['consola.leerLogo'], ejecutar: async (c) => (campo(await c.llamar('consola', 'leerLogo', {}), 'logo') ?? null) as never },
  quitarLogo: directa('consola', 'quitarLogo'),
  leerNegocioSitio: directa('consola', 'leerNegocioSitio'),
  guardarNegocioSitio: directa('consola', 'guardarNegocioSitio'),
  estadoSubida: {
    usa: ['medios.estadoSubida'],
    ejecutar: async (c, e) => {
      const r = (await c.llamar('medios', 'estadoSubida', e)) as Obj;
      const medio = r['medio'];
      return { estado: r['estado'] as never, ...(typeof medio === 'object' && medio !== null ? { medio: aMedio(medio as Obj) } : {}), ...(typeof r['motivo'] === 'string' ? { motivo: r['motivo'] } : {}) };
    },
  },
  finalizarSubida: { usa: ['medios.finalizarSubida'], ejecutar: (c, e) => finalizarConReintentos(c, e, aMedio) },
  finalizarSubidaLogo: { usa: ['medios.finalizarSubida'], ejecutar: (c, e) => finalizarConReintentos(c, e, aMedioLogo) },
  borrarMedio: comoOk('medios', 'borrarMedio', (e) => e),
  guardarSeccion: comoOk('consola', 'guardarSeccion', (e) => e),
  eliminarSeccion: comoOk('consola', 'eliminarSeccion', (e) => e),
  ordenarSecciones: comoOk('consola', 'ordenarSecciones', (e) => e),
  guardarCarrusel: comoOk('consola', 'guardarCarrusel', (e) => e),
  guardarConfigSitio: comoOk('consola', 'guardarConfigSitio', (e) => e),
  buscarUsuarioPorCorreo: {
    usa: ['consola.buscarUsuarioPorCorreo'],
    ejecutar: async (c, e) => {
      const r = (await c.llamar('consola', 'buscarUsuarioPorCorreo', { correo: e.correo.trim() })) as Obj;
      return { uid: String(r['uid']), correoVerificado: r['correoVerificado'] === true, conContrasena: r['conContrasena'] === true };
    },
  },
  asignarRol: comoOk('consola', 'asignarRol', (e) => e),
  quitarRol: comoOk('consola', 'quitarRol', (e) => e),
  invitarUsuario: {
    usa: ['consola.invitarUsuario'],
    ejecutar: async (c, e) => {
      await c.llamar('consola', 'invitarUsuario', { correo: e.correo.trim(), rol: e.rol });
      return { ok: true, mensaje: 'Invitación enviada' }; // texto fijo del panel: el mismo en todos los casos
    },
  },
  anularInvitacion: comoOk('consola', 'anularInvitacion', (e) => e),
  reenviarInvitacion: {
    usa: ['consola.reenviarInvitacion'],
    ejecutar: async (c, e) => {
      const r = (await c.llamar('consola', 'reenviarInvitacion', { uid: e.uid })) as Obj;
      return { ok: true, mensaje: 'Invitación enviada', venceEnMs: typeof r['venceEnMs'] === 'number' ? r['venceEnMs'] : 0 };
    },
  },
  listarFichas: { usa: ['consola.fichas'], ejecutar: async (c) => lista(await c.llamar('consola', 'fichas', {}), 'fichas') as never },
  listarMedios: {
    usa: ['medios.listarMedios'],
    ejecutar: async (c, e) => lista(await c.llamar('medios', 'listarMedios', { productoId: e.productoId }), 'medios').map(aMedio),
  },
  leerConfigSitio: { usa: ['consola.configSitio'], ejecutar: async (c) => (campo(await c.llamar('consola', 'configSitio', {}), 'config') ?? null) as never },
  listarSecciones: { usa: ['consola.secciones'], ejecutar: async (c) => lista(await c.llamar('consola', 'secciones', {}), 'secciones') as never },
  listarCarruseles: { usa: ['consola.carruseles'], ejecutar: async (c) => lista(await c.llamar('consola', 'carruseles', {}), 'carruseles') as never },
  listarUsuarios: {
    usa: ['consola.listarUsuarios'],
    ejecutar: async (c) =>
      lista(await c.llamar('consola', 'listarUsuarios', {}), 'usuarios').map(
        (u): UsuarioVista =>
          u['estado'] === 'invitado'
            ? { uid: String(u['uid']), correo: typeof u['correo'] === 'string' ? u['correo'] : '', rol: u['rolReservado'] as Rol, verificado: false, estado: 'invitado', venceEnMs: typeof u['venceEnMs'] === 'number' ? u['venceEnMs'] : 0 }
            : { uid: String(u['uid']), correo: typeof u['correo'] === 'string' ? u['correo'] : '', rol: u['rol'] as Rol, verificado: u['correoVerificado'] === true },
      ),
  },
  modulosActivos: {
    usa: ['consola.modulosActivos'],
    ejecutar: async (c) => {
      const m = campo<unknown>(await c.llamar('consola', 'modulosActivos', {}), 'modulos');
      return (Array.isArray(m) ? m.filter((x): x is string => typeof x === 'string') : []) as never;
    },
  },
  configuracionComercial: {
    usa: ['consola.configuracionComercial'],
    ejecutar: async (c) => vistaComercialDe(await c.llamar('consola', 'configuracionComercial', {})),
  },
  verTipoCambio: {
    usa: ['consola.verTipoCambio'],
    ejecutar: async (c) => lista(await c.llamar('consola', 'verTipoCambio', {}), 'mercados') as never,
  },
  verRedondeo: {
    usa: ['consola.verRedondeo'],
    ejecutar: async (c) => {
      const r = (await c.llamar('consola', 'verRedondeo', {})) as Obj;
      return {
        monedas: Array.isArray(r['monedas']) ? r['monedas'].filter((m): m is string => typeof m === 'string') : [],
        reglas: (r['reglas'] ?? {}) as VistaRedondeo['reglas'],
        puedeEditar: r['puedeEditar'] === true,
        ...(r['invalido'] === true ? { invalido: true } : {}),
      };
    },
  },
  cambiarRedondeo: {
    usa: ['consola.cambiarRedondeo'],
    // Solo el operador de NovuTienda (sesión con Google) la ejecuta en el servidor; el panel de comercio se limita a ofrecer la pantalla a quien el servidor dijo `puedeEditar`.
    roles: ['adm'],
    ejecutar: async (c, e) => {
      const r = (await c.llamar('consola', 'cambiarRedondeo', { reglas: e.reglas, esperadas: e.esperadas, ...(e.motivo === undefined ? {} : { motivo: e.motivo }) })) as Obj;
      // Lo que se cobra en esta sesión ya es la regla nueva, sin esperar a la próxima carga de cotizaciones.
      if (r['estado'] === 'fijado' && c.sesionVigente()) fijarRedondeo(r['reglas']);
      return { estado: r['estado'] === 'fijado' ? 'fijado' : 'sin-cambios' };
    },
  },
  cotizacionManual: {
    usa: ['consola.cotizacionManual'],
    ejecutar: async (c, e) => {
      await c.llamar('consola', 'cotizacionManual', { mercado: e.mercado, valor: e.valor, ...(e.confirmarSalto === true ? { confirmarSalto: true } : {}) });
      return { ok: true };
    },
  },
  quitarCotizacionManual: {
    usa: ['consola.quitarCotizacionManual'],
    ejecutar: async (c, e) => {
      await c.llamar('consola', 'quitarCotizacionManual', { mercado: e.mercado, confirmar: e.confirmar });
      return { ok: true };
    },
  },
  registroAuditoria: {
    usa: ['consola.auditoria'],
    ejecutar: async (c, e) => {
      // El servidor toma `hasta` inclusive; el período es semiabierto: se pide hasta el milisegundo anterior.
      const r = (await c.llamar('consola', 'auditoria', sinVacios({ desde: e.desdeMs, hasta: e.hastaMs - 1, accion: e.accion, uid: e.uid, limite: e.limite }))) as Obj;
      return { entradas: lista(r, 'entradas') as never, truncado: r['truncado'] === true };
    },
  },
  alertasSistema: {
    usa: ['consola.alertas'],
    ejecutar: async (c, e) =>
      lista(await c.llamar('consola', 'alertas', sinVacios({ limite: e.limite })), 'alertas').map((a) => ({ id: texto(a['id']), tipo: texto(a['tipo']), mercado: texto(a['mercado']), fecha: texto(a['fecha']) })),
  },
  exportarRespaldoAuditoria: {
    usa: ['consola.exportarRespaldo'],
    ejecutar: async (c) => {
      const r = (await c.llamar('consola', 'exportarRespaldo', {})) as Obj;
      const hojas = lista(r, 'hojas').map((h) => ({
        nombre: texto(h['nombre']),
        filas: (Array.isArray(h['filas']) ? h['filas'] : []).map((f) => (Array.isArray(f) ? f.map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x) : '')) : [])),
      }));
      return { hojas, recortado: r['recortado'] === true };
    },
  },
  conciliar: {
    usa: ['consola.conciliar'],
    ejecutar: async (c) => {
      const r = (await c.llamar('consola', 'conciliar', {})) as Obj;
      const rev = (r['revisados'] ?? {}) as Obj;
      const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
      return {
        completo: r['completo'] === true,
        total: n(r['total']),
        diferencias: lista(r, 'diferencias')
          .filter((d) => d['invariante'] === 'I1' || d['invariante'] === 'I2' || d['invariante'] === 'I3' || d['invariante'] === 'I4')
          .map((d) => ({ invariante: d['invariante'] as 'I1', objeto: texto(d['objeto']), detalle: texto(d['detalle']) })),
        revisados: { ventas: n(rev['ventas']), turnos: n(rev['turnos']), movimientos: n(rev['movimientos']), productos: n(rev['productos']) },
      };
    },
  },
  registrarInicioSesion: {
    usa: ['consola.registrarInicioSesion'],
    ejecutar: async (c) => {
      await c.llamar('consola', 'registrarInicioSesion', {});
      return { ok: true };
    },
  },
  resumenInicio: {
    usa: ['consola.resumenInicio'],
    ejecutar: async (c, e) => resumenInicioDe(await c.llamar('consola', 'resumenInicio', { periodo: { desde: e.periodo.desde, hasta: e.periodo.hasta, zona: e.periodo.zona } })),
  },
  reporteMargen: {
    usa: ['pos.reporteMargen'],
    ejecutar: async (c, e) => (await c.llamar('pos', 'reporteMargen', { desde: e.desde, hasta: e.hasta, zona: e.zona })) as never,
  },
};

const numeroONulo = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
const texto = (x: unknown): string => (typeof x === 'string' ? x : '');

/** Lectura defensiva del Tablero de inicio: lo que no tiene la forma esperada se descarta (nunca se inventa una cifra). */
function resumenInicioDe(r: unknown): ResumenInicio {
  const o = (r ?? {}) as Obj;
  const cotizaciones: CotizacionInicio[] = [];
  for (const k of lista(o, 'cotizaciones')) {
    const mercado = texto(k['mercado']);
    if (mercado === '') continue;
    if (k['estado'] === 'sin_cotizacion') cotizaciones.push({ mercado, estado: 'sin_cotizacion' });
    else if ((k['estado'] === 'vigente' || k['estado'] === 'ultimo_verificado') && typeof k['valor'] === 'number') {
      cotizaciones.push({ mercado, estado: k['estado'], par: texto(k['par']), valor: k['valor'], fecha: texto(k['fecha']), fuente: texto(k['fuente']) });
    }
  }
  const sitio = (o['sitio'] ?? {}) as Obj;
  const hosts = Array.isArray(sitio['hosts']) ? sitio['hosts'].filter((h): h is string => typeof h === 'string' && /^[a-z0-9.-]+$/.test(h)) : [];
  const p = (o['pendientes'] ?? {}) as Obj;
  return {
    cotizaciones,
    sitio: { hosts },
    alertas: lista(o, 'alertas').map((a) => ({ id: texto(a['id']), tipo: texto(a['tipo']), mercado: texto(a['mercado']), fecha: texto(a['fecha']) })),
    pendientes: {
      aprobaciones: numeroONulo(p['aprobaciones']), mermas: numeroONulo(p['mermas']), conteos: numeroONulo(p['conteos']),
      recibosFallidos: numeroONulo(p['recibosFallidos']), pedidosRechazados: numeroONulo(p['pedidosRechazados']),
    },
  };
}

export const NOMBRES_CALLABLE = Object.keys(TRADUCCION) as NombreCallable[];

const interseccion = (a: readonly Rol[], b: readonly Rol[]): readonly Rol[] => a.filter((r) => b.includes(r));

/** Quién puede pedir cada operación del panel: los roles de la traducción o la intersección de las acciones reales que usa. */
export const ROLES_CALLABLE: Readonly<Record<NombreCallable, readonly Rol[]>> = Object.fromEntries(
  NOMBRES_CALLABLE.map((n) => {
    const t = TRADUCCION[n] as Traduccion<NombreCallable>;
    // Las operaciones de varios pasos (alta + costo) exigen el rol más estricto de sus pasos.
    const roles = t.roles ?? t.usa.map(rolesDeAccion).reduce<readonly Rol[]>((acc, r) => interseccion(acc, r), TODOS);
    return [n, roles];
  }),
) as Record<NombreCallable, readonly Rol[]>;
