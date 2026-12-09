// Alta de tenant (L2-5): del `config.json` v2 de un tenant al documento `tenants/{t}`.
// Funciones puras salvo `aplicarAlta`, que recibe el almacén por inyección: aquí no hay red.
import { esEstadoTenant, esFirmaPedidos, validarEncendido, validarTenant } from '@novutienda/nucleo';
import { MENSAJE_FIRMA_HEREDADA, MENSAJE_HEREDADA_EN_COMUN } from './firma-pedidos.js';
import type { EstadoTenant, ManifiestoModulo, Resultado, Tenant } from '@novutienda/nucleo';

/** Forma de `tenants/<t>/config.json` (D2): los módulos son ids; las versiones salen del manifiesto. */
export interface ConfigTenantV2 {
  readonly version: 2;
  readonly plan: string;
  readonly zonaHoraria: string;
  readonly monedas: readonly string[];
  readonly modulos: readonly string[];
}

const CLAVES = ['version', 'plan', 'zonaHoraria', 'monedas', 'modulos'];
const esObjeto = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
/** El plan `pruebas` solo lo asigna `plan-tenant.mjs` en staging; el alta lo rechaza en todos los ambientes. */
export const MENSAJE_PLAN_PRUEBAS = 'el plan pruebas solo lo asigna plan-tenant.mjs en staging';
const fallo = (error: string): Resultado<never> => ({ ok: false, error });

/**
 * `config.json` v2 → documento `Tenant`. Rechaza versiones distintas de 2, claves desconocidas, módulos repetidos o
 * desconocidos y un encendido inválido (p. ej. pos sin recibos), y valida el resultado con `validarTenant`.
 * Cada módulo lleva la versión y los submódulos de su manifiesto. El estado no sale de la configuración: el resultado
 * lleva `estado: 'activo'`, que solo vale para un documento nuevo (`aplicarAlta` conserva el estado del existente).
 */
export function construirTenant(config: unknown, manifiestos: readonly ManifiestoModulo[]): Resultado<Tenant> {
  if (!esObjeto(config)) return fallo('config.json debe ser un objeto');
  if (config['version'] !== 2) return fallo('config.json debe ser versión 2');
  const sobran = Object.keys(config).filter((k) => !CLAVES.includes(k));
  if (sobran.length > 0) return fallo(`Claves no admitidas en config.json: ${sobran.join(', ')}`);
  if (config['plan'] === 'pruebas') return fallo(MENSAJE_PLAN_PRUEBAS);
  const ids = config['modulos'];
  if (!Array.isArray(ids) || !ids.every((i) => typeof i === 'string' && i !== '')) {
    return fallo('modulos debe ser una lista de ids');
  }
  if (new Set(ids).size !== ids.length) return fallo('modulos tiene ids repetidos');
  const encendido = validarEncendido(manifiestos, ids as string[]);
  if (!encendido.ok) return fallo(`Encendido inválido: ${encendido.errores.join('; ')}`);
  const modulos: Record<string, { version: string; submodulos: string[] }> = {};
  for (const id of ids as string[]) {
    const m = manifiestos.find((x) => x.id === id);
    if (m === undefined) return fallo(`${id} es un módulo desconocido`);
    modulos[id] = { version: m.version, submodulos: [...m.submodulos] };
  }
  const tenant = { estado: 'activo', plan: config['plan'], modulos, zonaHoraria: config['zonaHoraria'], monedas: config['monedas'] };
  return validarTenant(tenant);
}

/** Diferencias legibles (sin identificadores) entre el documento actual y el deseado; vacío = iguales. */
export function diferenciasTenant(actual: unknown, deseado: Tenant): string[] {
  if (actual === null || actual === undefined) return ['documento ausente: se creará'];
  if (!esObjeto(actual)) return ['documento actual inválido: se reemplazará'];
  const json = (x: unknown): string => JSON.stringify(x);
  const out: string[] = [];
  if (actual['estado'] !== deseado.estado) {
    out.push(`estado: ${actual['estado'] === undefined ? 'ausente' : json(actual['estado'])} -> ${json(deseado.estado)}`);
  }
  for (const k of ['plan', 'zonaHoraria'] as const) {
    if (actual[k] !== deseado[k]) out.push(`${k}: ${json(actual[k])} -> ${json(deseado[k])}`);
  }
  if (json(actual['monedas']) !== json(deseado.monedas)) {
    out.push(`monedas: ${json(actual['monedas'])} -> ${json(deseado.monedas)}`);
  }
  const act = esObjeto(actual['modulos']) ? actual['modulos'] : {};
  for (const id of new Set([...Object.keys(act), ...Object.keys(deseado.modulos)])) {
    const a = act[id];
    const d = deseado.modulos[id];
    if (d === undefined) out.push(`modulos.${id}: sobra -> se retira`);
    else if (a === undefined) out.push(`modulos.${id}: falta -> ${json(d)}`);
    else if (json(a) !== json(d)) out.push(`modulos.${id}: ${json(a)} -> ${json(d)}`);
  }
  // `firmaPedidos` y `urlSitio` los conserva el alta (los escribe ella al nacer o `sitios-tenant.mjs`): no son campos ajenos.
  for (const k of ['firmaPedidos', 'urlSitio'] as const) {
    if (deseado[k] !== actual[k]) out.push(`${k}: ${actual[k] === undefined ? 'ausente' : json(actual[k])} -> ${deseado[k] === undefined ? 'ausente' : json(deseado[k])}`);
  }
  const extra = Object.keys(actual).filter((k) => !['estado', 'plan', 'zonaHoraria', 'monedas', 'modulos', 'firmaPedidos', 'urlSitio'].includes(k));
  for (const k of extra) out.push(`${k}: campo ajeno -> se retira`);
  return out;
}

/** Almacén inyectable del documento del tenant (en producción, Admin SDK; en pruebas, memoria). */
export interface AlmacenTenant {
  leer(tenantId: string): Promise<unknown>;
  /**
   * Escribe el documento completo solo si sigue igual a `previo` (lo leído por `leer`; `null` si no existía). La
   * comprobación y la escritura van en la misma transacción: si otro cambio (p. ej. una suspensión) se coló, lanza.
   */
  escribir(tenantId: string, doc: Tenant, previo: unknown): Promise<void>;
  /** `true` si `tenants/{id}` tiene subcolecciones (con `listCollections` en producción). Debe fallar cerrado: ante un error, lanzar. */
  tieneSubcolecciones(tenantId: string): Promise<boolean>;
  /**
   * Compuerta de la firma de pedidos: `true` si el documento que se va a escribir (`deseado`) choca por la clave maestra con otro tenant
   * (`firmaHeredadaBloquea` con `exigirHostPropio` y `propio = deseado`). `escribir` la repite dentro de su transacción.
   */
  firmaHeredadaBloquea(tenantId: string, deseado: Tenant): Promise<boolean>;
  /**
   * `tenants/{id}/sitio/config` (la apariencia base del sitio, de la consola): `null` si no existe. Opcional: sin ella el alta
   * no toca el sitio. Solo se consulta si el tenant tiene la consola encendida.
   */
  leerConfigSitio?(tenantId: string): Promise<unknown>;
  /** Crea `sitio/config` solo si sigue ausente (en transacción); si ya existe, no hace nada: nunca sobreescribe. */
  crearConfigSitio?(tenantId: string, doc: ConfigSitioBase): Promise<void>;
}

/**
 * Plantilla de color con la que nace el sitio. Debe ser `PLANTILLAS[0]` de la consola (lo comprueba `pruebas/consola`): la zona
 * Plataforma no importa módulos, así que el valor se repite aquí y una prueba vigila que no se separe.
 */
export const PLANTILLA_SITIO_POR_DEFECTO = 'cielo';

/** Forma de `sitio/config` al nacer: plantilla por defecto, sin WhatsApp (lo escribe el comercio en «Apariencia») y sin mediciones. */
export interface ConfigSitioBase {
  readonly plantillaActiva: string;
  readonly whatsappNovuchat: string;
  readonly medicion: Readonly<Record<string, never>>;
}

export const CONFIG_SITIO_BASE: ConfigSitioBase = { plantillaActiva: PLANTILLA_SITIO_POR_DEFECTO, whatsappNovuchat: '', medicion: {} };
export const DIFERENCIA_CONFIG_SITIO = 'sitio/config: ausente -> se creará con la plantilla por defecto y sin WhatsApp (el comercio lo escribe en Apariencia)';

export interface ResultadoAlta {
  readonly diferencias: string[];
  readonly aplicado: boolean;
}

/**
 * Estado con el que queda el documento: nuevo -> 'activo'; existente -> conserva el suyo (la ausencia de estado de un
 * documento previo a este campo se normaliza a 'activo'). Lanza si el id fue dado de baja, si el estado es desconocido o si
 * el documento está ausente pero el id tiene subcolecciones (fantasma: datos previos sin documento).
 */
async function estadoResultante(tenantId: string, actual: unknown, almacen: AlmacenTenant): Promise<EstadoTenant> {
  if (actual === null || actual === undefined) {
    if (await almacen.tieneSubcolecciones(tenantId)) throw new Error('id con datos previos');
    return 'activo';
  }
  if (!esObjeto(actual)) return 'activo';
  const estado = actual['estado'];
  if (estado === undefined) return 'activo';
  if (!esEstadoTenant(estado)) throw new Error('estado desconocido en el documento actual');
  if (estado === 'baja') throw new Error('id dado de baja, no se reutiliza');
  return estado;
}

/**
 * Firma de pedidos del documento resultante: un documento nuevo nace `derivada`; uno existente conserva la suya (ausente = `heredada`,
 * sin escribir el campo: el alta nunca migra la clave de un tenant en uso). Un valor desconocido lanza.
 */
function firmaDeseada(actual: unknown): 'derivada' | 'heredada' | undefined {
  if (!esObjeto(actual)) return 'derivada';
  const f = actual['firmaPedidos'];
  if (f === undefined) return undefined;
  if (!esFirmaPedidos(f)) throw new Error('firmaPedidos desconocida en el documento actual');
  return f;
}

/**
 * Compara contra el documento actual (lectura) y, solo con `aplicar`, lo escribe si hay diferencias.
 * Lanza si la configuración es inválida: nunca escribe un documento que no valide. Nunca cambia el estado de un
 * documento existente (eso es de `estado.ts`); rechaza un id dado de baja y un id fantasma con subcolecciones.
 */
export async function aplicarAlta(opciones: {
  readonly tenantId: string;
  readonly config: unknown;
  readonly manifiestos: readonly ManifiestoModulo[];
  readonly almacen: AlmacenTenant;
  readonly aplicar: boolean;
  /** Proyecto de la producción común (varios clientes): rechaza todo tenant con firma de pedidos `heredada`. */
  readonly produccionComun?: boolean;
}): Promise<ResultadoAlta> {
  const r = construirTenant(opciones.config, opciones.manifiestos);
  if (!r.ok) throw new Error(r.error);
  const actual = await opciones.almacen.leer(opciones.tenantId);
  // Un documento que ya tiene `pruebas` (asignado por plan-tenant.mjs) lo conserva: el alta no lo revierte en silencio.
  const conservaPruebas = esObjeto(actual) && actual['plan'] === 'pruebas';
  const firmaPedidos = firmaDeseada(actual);
  const urlSitio = esObjeto(actual) && typeof actual['urlSitio'] === 'string' ? actual['urlSitio'] : undefined;
  const deseado: Tenant = {
    ...r.valor,
    ...(conservaPruebas ? { plan: 'pruebas' as const } : {}),
    ...(firmaPedidos !== undefined ? { firmaPedidos } : {}),
    ...(urlSitio !== undefined ? { urlSitio } : {}),
    estado: await estadoResultante(opciones.tenantId, actual, opciones.almacen),
  };
  if (opciones.produccionComun === true && deseado.firmaPedidos !== 'derivada') throw new Error(MENSAJE_HEREDADA_EN_COMUN);
  const reales = diferenciasTenant(actual, deseado);
  const diferencias = conservaPruebas ? [...reales, 'plan: pruebas se conserva (lo asigna plan-tenant.mjs)'] : reales;
  // También sin `aplicar`: --verificar muestra el rechazo. `escribir` lo repite dentro de la transacción.
  if (reales.length > 0 && (await opciones.almacen.firmaHeredadaBloquea(opciones.tenantId, deseado))) throw new Error(MENSAJE_FIRMA_HEREDADA);
  // Apariencia base del sitio: solo si la consola está encendida y la configuración aún no existe (nunca se sobreescribe).
  const leerSitio = opciones.almacen.leerConfigSitio;
  const crearSitio = opciones.almacen.crearConfigSitio;
  const faltaSitio = deseado.modulos['consola'] !== undefined && leerSitio !== undefined && crearSitio !== undefined && (await leerSitio.call(opciones.almacen, opciones.tenantId)) == null;
  const todas = faltaSitio ? [...diferencias, DIFERENCIA_CONFIG_SITIO] : diferencias;
  if (!opciones.aplicar || (reales.length === 0 && !faltaSitio)) return { diferencias: todas, aplicado: false };
  if (reales.length > 0) await opciones.almacen.escribir(opciones.tenantId, deseado, actual ?? null);
  if (faltaSitio) await crearSitio.call(opciones.almacen, opciones.tenantId, CONFIG_SITIO_BASE);
  return { diferencias: todas, aplicado: true };
}
