// Catálogos de tipos de ingreso y de egreso de la caja (`pos_config/tipos_caja`, documento aparte: guardar la configuración
// del POS no los toca). Lo que se elige a mano vive aquí; los tipos del sistema son constantes y nunca se eligen ni se editan.
import type { Resumen, TransaccionIdentidad } from '@novutienda/nucleo';
import { ahoraDe, auditar, exigirActor, exigirCentavos, exigirMonedaDeCaja, exigirRol, exigirTenant, leerObligatorio, rutaTiposCaja, type DepsPos } from './contexto.js';
import { ErrorPos } from './errores.js';
import { MONEDA_ISO, type ActorPos } from './tipos.js';

export interface TipoCaja {
  /** Slug del nombre, lo genera el servidor y no cambia nunca. */
  readonly id: string;
  readonly nombre: string;
  readonly activo: boolean;
  readonly exigeComprobante: boolean;
}

export type ListaTipos = 'ingreso' | 'egreso';

/** Tope de monto por multa, por moneda, en centavos. Sin entrada para una moneda, no hay tope. Solo lo fija el administrador y solo limita al supervisor. */
export type TopeMulta = Readonly<Record<string, number>>;

export interface CatalogoTiposCaja {
  readonly egreso: readonly TipoCaja[];
  readonly ingreso: readonly TipoCaja[];
  readonly topeMulta?: TopeMulta;
}

/** El catálogo tal como lo ve una pantalla: editables y del sistema, y el tope de multas (vacío si no hay ninguno). */
export interface CatalogoVista {
  readonly egreso: readonly TipoCajaVista[];
  readonly ingreso: readonly TipoCajaVista[];
  readonly topeMulta: TopeMulta;
}

export interface TipoCajaVista extends TipoCaja {
  /** `true`: lo pone el sistema; no se edita ni se elige a mano. */
  readonly sistema?: boolean;
}

export const ID_DEPOSITO_BANCO = 'deposito-banco';
export const ID_ANULACION_DEPOSITO = 'anulacion-deposito';
/** Tipo del sistema del pago de una multa (D12b). */
export const ID_PAGO_MULTA = 'pago-multa';
/** Solo para leer documentos anteriores a los tipos: nunca se guarda. */
export const ID_SIN_TIPO = 'sin-tipo';
export const NOMBRE_SIN_TIPO = 'Sin tipo';

export const TIPOS_RESERVADOS: readonly string[] = [ID_DEPOSITO_BANCO, ID_ANULACION_DEPOSITO, ID_PAGO_MULTA, ID_SIN_TIPO];

export const TIPO_DEPOSITO_BANCO: TipoCajaVista = { id: ID_DEPOSITO_BANCO, nombre: 'Depósito en banco', activo: true, exigeComprobante: true, sistema: true };
export const TIPO_ANULACION_DEPOSITO: TipoCajaVista = { id: ID_ANULACION_DEPOSITO, nombre: 'Anulación de depósito', activo: true, exigeComprobante: false, sistema: true };
export const TIPO_PAGO_MULTA: TipoCajaVista = { id: ID_PAGO_MULTA, nombre: 'Pago de multa', activo: true, exigeComprobante: false, sistema: true };

/** Tipos del sistema por lista. */
export const TIPOS_SISTEMA: Readonly<Record<ListaTipos, readonly TipoCajaVista[]>> = {
  egreso: [TIPO_DEPOSITO_BANCO],
  ingreso: [TIPO_ANULACION_DEPOSITO, TIPO_PAGO_MULTA],
};

/** Valores iniciales de un comercio sin documento. */
export const CATALOGO_INICIAL: CatalogoTiposCaja = {
  egreso: [{ id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false }],
  ingreso: [{ id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false }],
};

export const MAX_TIPOS_POR_LISTA = 30;
/** Nombres que ningún tipo editable puede usar: los de los tipos del sistema, el de las multas y el de «Sin tipo». */
const NOMBRES_RESERVADOS: readonly string[] = [TIPO_DEPOSITO_BANCO.nombre, TIPO_ANULACION_DEPOSITO.nombre, 'Pago de multa', NOMBRE_SIN_TIPO];
const ID_TIPO = /^[a-z0-9-]{1,40}$/;

type Obj = Readonly<Record<string, unknown>>;
const esObjeto = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const invalido = (m: string): ErrorPos => new ErrorPos('entrada-invalida', `Tipos de caja: ${m}`);

/** Compara nombres sin distinguir mayúsculas, acentos ni espacios repetidos. */
export const claveNombre = (n: string): string => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function slug(nombre: string): string {
  const s = claveNombre(nombre).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s === '' ? 'tipo' : s;
}

function leerLista(x: unknown, que: string): TipoCaja[] {
  if (!Array.isArray(x)) throw new ErrorPos('dato-corrupto', `Los tipos de ${que} guardados son inválidos`);
  return x.map((t: unknown) => {
    if (!esObjeto(t) || typeof t['id'] !== 'string' || !ID_TIPO.test(t['id']) || typeof t['nombre'] !== 'string' || typeof t['activo'] !== 'boolean' || typeof t['exigeComprobante'] !== 'boolean') {
      throw new ErrorPos('dato-corrupto', `Los tipos de ${que} guardados son inválidos`);
    }
    return { id: t['id'], nombre: t['nombre'], activo: t['activo'], exigeComprobante: t['exigeComprobante'] };
  });
}

/** Catálogo dentro de la transacción: sin documento, los valores iniciales. */
export async function leerCatalogoTx(tx: TransaccionIdentidad, tenantId: string): Promise<CatalogoTiposCaja> {
  const d = await leerObligatorio(tx, rutaTiposCaja(tenantId));
  if (d === undefined) return CATALOGO_INICIAL;
  const tope = d['topeMulta'];
  return { egreso: leerLista(d['egreso'], 'egreso'), ingreso: leerLista(d['ingreso'], 'ingreso'), ...(tope === undefined ? {} : { topeMulta: leerTope(tope) }) };
}

function leerTope(x: unknown): TopeMulta {
  if (!esObjeto(x)) throw new ErrorPos('dato-corrupto', 'El tope de multas guardado es inválido');
  const salida: Record<string, number> = {};
  for (const [moneda, v] of Object.entries(x)) {
    if (!MONEDA_ISO.test(moneda) || typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new ErrorPos('dato-corrupto', 'El tope de multas guardado es inválido');
    salida[moneda] = v;
  }
  return salida;
}

/** Valida el tope que llega a guardar: monedas de la caja del comercio y centavos enteros positivos. */
function validarTope(deps: DepsPos, x: unknown): TopeMulta {
  if (!esObjeto(x)) throw invalido('topeMulta debe ser un objeto de moneda a monto');
  const salida: Record<string, number> = {};
  for (const [moneda, v] of Object.entries(x)) {
    exigirMonedaDeCaja(deps, moneda, 'Tope de multa');
    salida[moneda] = exigirCentavos(v, `El tope de multa en ${moneda}`, 1);
  }
  return salida;
}

/** Catálogo completo para pantalla: los editables y los del sistema (marcados `sistema: true`). */
export function conTiposDelSistema(c: CatalogoTiposCaja): CatalogoVista {
  return { egreso: [...c.egreso, ...TIPOS_SISTEMA.egreso], ingreso: [...c.ingreso, ...TIPOS_SISTEMA.ingreso], topeMulta: c.topeMulta ?? {} };
}

/** Lo puede ver cualquiera que opere la caja: los tipos son los de su propio comercio. */
export async function leerTiposCaja(deps: DepsPos, tenantId: string, actor: ActorPos): Promise<CatalogoVista> {
  exigirTenant(tenantId);
  exigirActor(actor);
  return conTiposDelSistema(await deps.db.runTransaction((tx) => leerCatalogoTx(tx, tenantId)));
}

/**
 * Valida el tipo elegido para un movimiento: existe en la lista correcta, está activo y no es del sistema ni reservado.
 * Si el tipo exige comprobante, el comprobante es obligatorio.
 */
export function exigirTipoElegible(c: CatalogoTiposCaja, lista: ListaTipos, categoriaId: unknown, comprobante: string | undefined): TipoCaja {
  if (typeof categoriaId !== 'string' || categoriaId === '') throw new ErrorPos('entrada-invalida', 'Elija el tipo del movimiento');
  if (TIPOS_RESERVADOS.includes(categoriaId)) throw new ErrorPos('entrada-invalida', 'Ese tipo lo pone el sistema y no se puede elegir');
  const tipo = c[lista].find((t) => t.id === categoriaId);
  if (tipo === undefined) throw new ErrorPos('entrada-invalida', `El tipo elegido no existe entre los de ${lista === 'ingreso' ? 'ingreso' : 'egreso'}`);
  if (!tipo.activo) throw new ErrorPos('entrada-invalida', 'El tipo elegido está desactivado');
  if (tipo.exigeComprobante && comprobante === undefined) throw new ErrorPos('entrada-invalida', `El tipo «${tipo.nombre}» exige el número de comprobante`);
  return tipo;
}

function validarEntradaLista(x: unknown, lista: ListaTipos, previa: readonly TipoCaja[]): TipoCaja[] {
  if (!Array.isArray(x)) throw invalido(`${lista} debe ser una lista`);
  if (x.length > MAX_TIPOS_POR_LISTA) throw invalido(`cada lista admite hasta ${MAX_TIPOS_POR_LISTA} tipos`);
  const prevIds = new Set(previa.map((t) => t.id));
  const usados = new Set<string>(TIPOS_RESERVADOS);
  const nombres = new Set<string>(NOMBRES_RESERVADOS.map(claveNombre));
  const vistos = new Set<string>();
  const salida: TipoCaja[] = [];
  const pendientes: { nombre: string; activo: boolean; exigeComprobante: boolean; indice: number }[] = [];
  x.forEach((t: unknown, indice) => {
    if (!esObjeto(t)) throw invalido('cada tipo debe ser un objeto');
    for (const k of Object.keys(t)) if (!['id', 'nombre', 'activo', 'exigeComprobante'].includes(k)) throw invalido(`un tipo no admite «${k}»`);
    const nombreCrudo = t['nombre'];
    if (typeof nombreCrudo !== 'string') throw invalido('el nombre es obligatorio');
    const nombre = nombreCrudo.trim().replace(/\s+/g, ' ');
    if (nombre.length < 2 || nombre.length > 60) throw invalido('el nombre debe tener entre 2 y 60 caracteres');
    if (typeof t['activo'] !== 'boolean' || typeof t['exigeComprobante'] !== 'boolean') throw invalido('«activo» y «exigeComprobante» deben ser sí o no');
    const clave = claveNombre(nombre);
    if (nombres.has(clave)) throw invalido(`el nombre «${nombre}» está repetido o es de un tipo del sistema`);
    nombres.add(clave);
    const id = t['id'];
    if (id === undefined) {
      pendientes.push({ nombre, activo: t['activo'], exigeComprobante: t['exigeComprobante'], indice });
      salida.push(undefined as unknown as TipoCaja);
      return;
    }
    if (typeof id !== 'string' || !ID_TIPO.test(id)) throw invalido('identificador de tipo inválido');
    if (TIPOS_RESERVADOS.includes(id)) throw invalido('ese identificador está reservado por el sistema');
    if (!prevIds.has(id)) throw invalido('el identificador lo genera el servidor: un tipo con id debe existir ya');
    if (vistos.has(id)) throw invalido('identificador repetido');
    vistos.add(id);
    salida.push({ id, nombre, activo: t['activo'], exigeComprobante: t['exigeComprobante'] });
  });
  for (const p of previa) if (!vistos.has(p.id)) throw invalido(`el tipo «${p.nombre}» no se puede quitar: desactívelo`);
  for (const id of vistos) usados.add(id);
  for (const p of previa) usados.add(p.id);
  for (const p of pendientes) {
    const base = slug(p.nombre).slice(0, 40);
    let id = base;
    for (let n = 2; usados.has(id); n++) {
      const sufijo = `-${n}`;
      id = `${base.slice(0, 40 - sufijo.length)}${sufijo}`;
    }
    usados.add(id);
    salida[p.indice] = { id, nombre: p.nombre, activo: p.activo, exigeComprobante: p.exigeComprobante };
  }
  return salida;
}

/** Qué cambió, por id y solo lo que cambió (los tipos nuevos llevan `null` en lo anterior). Sin datos personales: nombres de tipos de caja. */
function cambiosDelCatalogo(previo: CatalogoTiposCaja, nuevo: CatalogoTiposCaja): Resumen[] {
  const salida: Resumen[] = [];
  for (const lista of ['egreso', 'ingreso'] as const) {
    const antes = new Map(previo[lista].map((t) => [t.id, t]));
    for (const t of nuevo[lista]) {
      const a = antes.get(t.id);
      if (a !== undefined && a.nombre === t.nombre && a.activo === t.activo && a.exigeComprobante === t.exigeComprobante) continue;
      salida.push({
        lista, id: t.id,
        nombreAntes: a?.nombre ?? null, nombreDespues: t.nombre,
        activoAntes: a?.activo ?? null, activoDespues: t.activo,
        exigeComprobanteAntes: a?.exigeComprobante ?? null, exigeComprobanteDespues: t.exigeComprobante,
      });
    }
  }
  return salida;
}

/** Guarda los dos catálogos (solo el administrador). Un tipo existente no desaparece: se desactiva. */
export async function guardarTiposCaja(deps: DepsPos, tenantId: string, actor: ActorPos, entrada: unknown): Promise<CatalogoVista> {
  exigirTenant(tenantId);
  exigirActor(actor);
  exigirRol(actor, ['adm'], 'cambiar los tipos de ingreso y egreso');
  if (!esObjeto(entrada)) throw invalido('debe ser un objeto');
  for (const k of Object.keys(entrada)) if (k !== 'egreso' && k !== 'ingreso' && k !== 'topeMulta') throw invalido(`no admite «${k}»`);
  const ahora = ahoraDe(deps);
  const nuevo = await deps.db.runTransaction(async (tx) => {
    const previo = await leerCatalogoTx(tx, tenantId);
    // Sin `topeMulta` en la entrada se conserva el anterior; con él se reemplaza entero (una moneda omitida queda sin tope).
    const tope = entrada['topeMulta'] === undefined ? (previo.topeMulta ?? {}) : validarTope(deps, entrada['topeMulta']);
    const catalogo: CatalogoTiposCaja = {
      egreso: validarEntradaLista(entrada['egreso'], 'egreso', previo.egreso),
      ingreso: validarEntradaLista(entrada['ingreso'], 'ingreso', previo.ingreso),
      ...(Object.keys(tope).length === 0 ? {} : { topeMulta: tope }),
    };
    tx.set(rutaTiposCaja(tenantId), { egreso: catalogo.egreso, ingreso: catalogo.ingreso, ...(catalogo.topeMulta === undefined ? {} : { topeMulta: catalogo.topeMulta }), actualizadoPor: actor.uid, actualizadoEnMs: ahora });
    auditar(tx, tenantId, actor, {
      accion: 'pos.tipos_caja.guardar',
      ruta: rutaTiposCaja(tenantId),
      antes: { egresos: previo.egreso.length, ingresos: previo.ingreso.length, topeMulta: { ...(previo.topeMulta ?? {}) } },
      despues: { egresos: catalogo.egreso.length, ingresos: catalogo.ingreso.length, cambios: cambiosDelCatalogo(previo, catalogo), topeMulta: { ...(catalogo.topeMulta ?? {}) } },
    });
    return catalogo;
  });
  return conTiposDelSistema(nuevo);
}

// ---- Agrupación por tipo (compartida por el resumen del período y el reporte de caja) ------------------------------------

export interface MontoPorTipo {
  readonly nombre: string;
  readonly cantidad: number;
  readonly monto: number;
}

/** Clave y nombre con que un movimiento entra al desglose: los documentos viejos, sin tipo, van a «Sin tipo». */
export const tipoDeMovimiento = (m: { readonly categoriaId?: string | undefined; readonly categoriaNombre?: string | undefined }): { id: string; nombre: string } =>
  m.categoriaId === undefined ? { id: ID_SIN_TIPO, nombre: NOMBRE_SIN_TIPO } : { id: m.categoriaId, nombre: m.categoriaNombre ?? m.categoriaId };

export function sumarPorTipo(acc: Record<string, { nombre: string; cantidad: number; monto: number }>, m: Parameters<typeof tipoDeMovimiento>[0] & { readonly monto: number }): void {
  const { id, nombre } = tipoDeMovimiento(m);
  const x = (acc[id] ??= { nombre, cantidad: 0, monto: 0 });
  // El nombre de un tipo es el del movimiento más reciente: quien llama recorre los movimientos de la más antigua a la más nueva.
  x.nombre = nombre;
  x.cantidad += 1;
  x.monto += m.monto;
}

export interface ResumenDepositos {
  readonly cantidad: number;
  readonly monto: number;
  /** De lo depositado en el período, lo que hoy está anulado (informativo). */
  readonly luegoAnulados: { readonly cantidad: number; readonly monto: number };
  /** monto − luegoAnulados.monto. */
  readonly neto: number;
}

export const esDeposito = (m: { readonly tipo: string; readonly categoriaId?: string | undefined }): boolean => m.tipo === 'egreso' && m.categoriaId === ID_DEPOSITO_BANCO;

export function resumirDepositos(movs: readonly { readonly tipo: string; readonly categoriaId?: string | undefined; readonly monto: number; readonly anulacion?: unknown }[]): ResumenDepositos {
  let cantidad = 0, monto = 0, an = 0, anMonto = 0;
  for (const m of movs) {
    if (!esDeposito(m)) continue;
    cantidad += 1;
    monto += m.monto;
    if (m.anulacion !== undefined) {
      an += 1;
      anMonto += m.monto;
    }
  }
  return { cantidad, monto, luegoAnulados: { cantidad: an, monto: anMonto }, neto: monto - anMonto };
}
