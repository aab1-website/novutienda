// Carga de stock por el operador (`scripts/stock-tenant.mjs`): ajustes de existencias e ingresos de mercadería desde una lista
// (por ejemplo, una lista de empaque), con la lógica del módulo dueño (Inventarios) y no con escrituras a mano.
//
// La zona Plataforma no importa módulos: `ajustar` e `ingresar` llegan INYECTADOS (el script los toma de `plataforma/registro.ts`).
// Ellos hacen el trabajo del dueño del dato: validan, mueven existencias, escriben movimientos, auditoría y eventos, y son
// idempotentes por `operacionId` + hash del contenido.
//
// Orden de trabajo:
//  1. Entrada estricta (`validarEntradaStock`): claves desconocidas, tipos o cantidades inválidas se rechazan, nunca se corrigen.
//  2. Ensayo SIEMPRE, sobre una capa en memoria: las lecturas van a la base y las escrituras se quedan en la capa, de modo que cada
//     operación ve el efecto de las anteriores (un ingreso seguido de un ajuste que lo consume). Es todo o nada: si una operación
//     falla en el ensayo, no se escribe ninguna.
//  3. Con `aplicar`, una transacción por operación, en el orden de la entrada. Si una falla (carrera con otra escritura), las
//     siguientes no se ejecutan y el informe lo dice; repetir el comando es seguro: las ya aplicadas salen como «ya aplicada».
// `operacionId` = `opstock-<sha256 del contenido canónico>` (con sufijo `-2`, `-3`… si hay operaciones idénticas en la misma
// entrada). `referencia` (texto libre del operador, p. ej. el número de la lista) entra al hash y al informe, no al módulo.
// Costo: el ingreso toma el costo vigente del módulo (`costos/<producto>`); el simulacro avisa las líneas sin costo vigente.
import { createHash } from 'node:crypto';
import { esTenantIdValido } from '@novutienda/nucleo';
import type { BaseDatosIdentidad, TransaccionIdentidad } from '@novutienda/nucleo';
import { esIdProducto } from './ajuste-catalogo.js';
import { operadorDe } from './personal.js';

/** Error propio de la carga: su mensaje no lleva identificadores y puede mostrarse tal cual. */
export class ErrorStock extends Error {
  override readonly name = 'ErrorStock';
}

export type Datos = Readonly<Record<string, unknown>>;
export interface Autor {
  readonly uid: string;
  readonly rol: 'adm';
}
export interface ResultadoPuerto {
  readonly resultado: Datos;
  /** `true` si ya existía con el mismo contenido: no se escribió nada. */
  readonly repetida: boolean;
}
interface BaseOp {
  readonly tenantId: string;
  readonly operacionId: string;
  readonly por: Autor;
}
/** Operaciones de Inventarios que el script usa (`ajustar` e `ingresar` de `@novutienda/inventarios`, vía el registro). */
export interface PuertosStock {
  ajustar(tx: TransaccionIdentidad, e: BaseOp & { motivo: string; lineas: readonly LineaAjuste[] }): Promise<ResultadoPuerto>;
  ingresar(tx: TransaccionIdentidad, e: BaseOp & { ubicacionId: string; lineas: readonly LineaIngreso[] }): Promise<ResultadoPuerto>;
}

export interface LineaAjuste {
  readonly productoId: string;
  readonly ubicacionId: string;
  readonly delta: number;
}
export interface LineaIngreso {
  readonly productoId: string;
  readonly cantidad: number;
}
export interface OperacionAjuste {
  readonly tipo: 'ajuste';
  readonly motivo: string;
  readonly lineas: readonly LineaAjuste[];
}
export interface OperacionIngreso {
  readonly tipo: 'ingreso';
  readonly ubicacionId: string;
  readonly referencia?: string;
  readonly lineas: readonly LineaIngreso[];
}
export type OperacionStock = OperacionAjuste | OperacionIngreso;
export interface EntradaStock {
  readonly operaciones: readonly OperacionStock[];
}

const MAX_OPERACIONES = 200;
const MAX_LINEAS_OP = 500;
const MAX_ENTERO = 1_000_000;

const esObjeto = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const exigirClaves = (o: Record<string, unknown>, permitidas: readonly string[], donde: string): void => {
  for (const k of Object.keys(o)) if (!permitidas.includes(k)) throw new ErrorStock(`${donde}: clave desconocida «${k.slice(0, 40)}»`);
};
const entero = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && Math.abs(x) <= MAX_ENTERO;
const texto = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim() !== '' && x.length <= max;

/** Valida la entrada completa; lanza `ErrorStock` ante cualquier forma inválida. No copia claves ajenas. */
export function validarEntradaStock(x: unknown): EntradaStock {
  if (!esObjeto(x)) throw new ErrorStock('la entrada debe ser un objeto');
  exigirClaves(x, ['operaciones'], 'entrada');
  const ops = x['operaciones'];
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > MAX_OPERACIONES) throw new ErrorStock(`operaciones debe tener entre 1 y ${String(MAX_OPERACIONES)} elementos`);
  const operaciones = ops.map((o, i): OperacionStock => {
    const donde = `operación ${String(i + 1)}`;
    if (!esObjeto(o)) throw new ErrorStock(`${donde}: debe ser un objeto`);
    const lineasCrudas = o['lineas'];
    if (!Array.isArray(lineasCrudas) || lineasCrudas.length < 1 || lineasCrudas.length > MAX_LINEAS_OP) throw new ErrorStock(`${donde}: lineas debe tener entre 1 y ${String(MAX_LINEAS_OP)} elementos`);
    if (o['tipo'] === 'ajuste') {
      exigirClaves(o, ['tipo', 'motivo', 'lineas'], donde);
      const motivo = o['motivo'];
      if (!texto(motivo, 500)) throw new ErrorStock(`${donde}: motivo obligatorio (hasta 500 caracteres)`);
      const lineas = lineasCrudas.map((l, j): LineaAjuste => {
        const dl = `${donde}, línea ${String(j + 1)}`;
        if (!esObjeto(l)) throw new ErrorStock(`${dl}: debe ser un objeto`);
        exigirClaves(l, ['productoId', 'ubicacionId', 'delta'], dl);
        if (!esIdProducto(l['productoId'])) throw new ErrorStock(`${dl}: productoId inválido`);
        if (!texto(l['ubicacionId'], 60)) throw new ErrorStock(`${dl}: ubicacionId inválido`);
        const delta = l['delta'];
        if (!entero(delta) || delta === 0) throw new ErrorStock(`${dl}: delta debe ser un entero distinto de cero`);
        return { productoId: l['productoId'], ubicacionId: l['ubicacionId'], delta };
      });
      return { tipo: 'ajuste', motivo, lineas };
    }
    if (o['tipo'] === 'ingreso') {
      exigirClaves(o, ['tipo', 'ubicacionId', 'referencia', 'lineas'], donde);
      if (!texto(o['ubicacionId'], 60)) throw new ErrorStock(`${donde}: ubicacionId inválido`);
      const referencia = o['referencia'];
      if (referencia !== undefined && !texto(referencia, 200)) throw new ErrorStock(`${donde}: referencia inválida (hasta 200 caracteres)`);
      const lineas = lineasCrudas.map((l, j): LineaIngreso => {
        const dl = `${donde}, línea ${String(j + 1)}`;
        if (!esObjeto(l)) throw new ErrorStock(`${dl}: debe ser un objeto`);
        exigirClaves(l, ['productoId', 'cantidad'], dl);
        if (!esIdProducto(l['productoId'])) throw new ErrorStock(`${dl}: productoId inválido`);
        const cantidad = l['cantidad'];
        if (!entero(cantidad) || cantidad < 1) throw new ErrorStock(`${dl}: cantidad debe ser un entero positivo`);
        return { productoId: l['productoId'], cantidad };
      });
      return { tipo: 'ingreso', ubicacionId: o['ubicacionId'] as string, ...(referencia !== undefined ? { referencia } : {}), lineas };
    }
    throw new ErrorStock(`${donde}: tipo debe ser «ajuste» o «ingreso»`);
  });
  return { operaciones };
}

/** JSON canónico (claves ordenadas). */
function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** Ids de operación: hash del contenido canónico (líneas ordenadas) y sufijo ordinal si hay idénticas en la misma entrada. */
export function idsDeOperacion(operaciones: readonly OperacionStock[]): string[] {
  const vistos = new Map<string, number>();
  return operaciones.map((o) => {
    const lineas = [...o.lineas].sort((a, b) => canonico(a).localeCompare(canonico(b)));
    const hash = createHash('sha256').update(canonico({ ...o, lineas })).digest('hex');
    const n = (vistos.get(hash) ?? 0) + 1;
    vistos.set(hash, n);
    return `opstock-${hash}${n > 1 ? `-${String(n)}` : ''}`;
  });
}

export type EstadoOperacion = 'ok' | 'aplicada' | 'ya-aplicada' | 'fallida' | 'no-ejecutada';
export interface DetalleOperacion {
  readonly indice: number;
  readonly operacionId: string;
  readonly tipo: 'ajuste' | 'ingreso';
  readonly estado: EstadoOperacion;
  readonly lineas: number;
  readonly referencia?: string;
  /** Solo ingresos: productos sin costo vigente en el módulo. Va al informe, no a la consola. */
  readonly sinCosto?: readonly string[];
  readonly error?: { readonly codigo: string; readonly mensaje: string };
}
export interface InformeStock {
  readonly aplicado: boolean;
  /** `false` si alguna operación falló (en el ensayo no se escribe nada; al aplicar, quedan las ya aplicadas). */
  readonly ok: boolean;
  readonly operaciones: { readonly total: number; readonly ok: number; readonly yaAplicadas: number; readonly fallidas: number; readonly noEjecutadas: number };
  readonly lineas: number;
  readonly lineasIngresoSinCosto: number;
  /** Detalle con ids y mensajes: solo para el informe de archivo, nunca para la consola. */
  readonly detalle: readonly DetalleOperacion[];
}

export interface OpcionesStock {
  readonly tenantId: string;
  readonly db: BaseDatosIdentidad;
  readonly puertos: PuertosStock;
  /** Cuenta que corre el script; el autor queda como `operador:<cuenta>` con rol `adm`. */
  readonly operador: string;
  readonly entrada: unknown;
  readonly aplicar: boolean;
}

/** Capa en memoria: lecturas a la transacción real, escrituras a la capa; la transacción real no escribe nada. */
function conCapa(tx: TransaccionIdentidad, capa: Map<string, Datos | undefined>): TransaccionIdentidad {
  let secuencia = 0;
  return {
    get: async (ruta) => {
      if (capa.has(ruta)) {
        const d = capa.get(ruta);
        return { existe: d !== undefined, data: () => d };
      }
      return tx.get(ruta);
    },
    set: (ruta, datos) => void capa.set(ruta, datos),
    create: (ruta, datos) => void capa.set(ruta, datos),
    delete: (ruta) => void capa.set(ruta, undefined),
    nuevoId: () => `ensayo${String((secuencia += 1))}`,
    marcaTiempoServidor: () => tx.marcaTiempoServidor(),
  };
}

const errorDe = (e: unknown): { codigo: string; mensaje: string } => {
  const x = e as { codigo?: unknown; code?: unknown; name?: unknown; message?: unknown };
  return {
    codigo: typeof x.codigo === 'string' ? x.codigo : typeof x.code === 'string' || typeof x.code === 'number' ? String(x.code) : typeof x.name === 'string' ? x.name : 'desconocido',
    mensaje: typeof x.message === 'string' ? x.message : 'error desconocido',
  };
};

export async function cargarStock(o: OpcionesStock): Promise<InformeStock> {
  const t = o.tenantId;
  if (!esTenantIdValido(t)) throw new ErrorStock('el tenant no es un identificador válido');
  const entrada = validarEntradaStock(o.entrada);
  if (!(await o.db.runTransaction((tx) => tx.get(`tenants/${t}`))).existe) throw new ErrorStock('el tenant no existe');
  const por: Autor = { uid: operadorDe(o.operador), rol: 'adm' };
  const ids = idsDeOperacion(entrada.operaciones);

  const ejecutar = (op: OperacionStock, operacionId: string, tx: TransaccionIdentidad): Promise<ResultadoPuerto> =>
    op.tipo === 'ajuste'
      ? o.puertos.ajustar(tx, { tenantId: t, operacionId, por, motivo: op.motivo, lineas: op.lineas })
      : o.puertos.ingresar(tx, { tenantId: t, operacionId, por, ubicacionId: op.ubicacionId, lineas: op.lineas });

  // Ensayo (siempre): una sola transacción de lectura; ninguna escritura llega a la base.
  const capa = new Map<string, Datos | undefined>();
  const detalle: DetalleOperacion[] = await o.db.runTransaction(async (tx) => {
    capa.clear(); // un reintento de la transacción repite el ensayo desde cero
    const salida: DetalleOperacion[] = [];
    const virtual = conCapa(tx, capa);
    for (const [i, op] of entrada.operaciones.entries()) {
      const operacionId = ids[i] as string;
      const base = { indice: i + 1, operacionId, tipo: op.tipo, lineas: op.lineas.length, ...(op.tipo === 'ingreso' && op.referencia !== undefined ? { referencia: op.referencia } : {}) };
      const sinCosto: string[] = [];
      if (op.tipo === 'ingreso') {
        for (const l of op.lineas) {
          const c = (await tx.get(`tenants/${t}/costos/${l.productoId}`)).data()?.['costoUSD'];
          if (!(typeof c === 'number' && Number.isFinite(c) && c >= 0)) sinCosto.push(l.productoId);
        }
      }
      const extra = op.tipo === 'ingreso' && sinCosto.length > 0 ? { sinCosto } : {};
      try {
        const r = await ejecutar(op, operacionId, virtual);
        salida.push({ ...base, ...extra, estado: r.repetida ? 'ya-aplicada' : 'ok' });
      } catch (e) {
        salida.push({ ...base, ...extra, estado: 'fallida', error: errorDe(e) });
        // Todo o nada: la siguiente operación dependería de una que no ocurrirá.
        for (const [j, resto] of entrada.operaciones.entries()) {
          if (j > i) salida.push({ indice: j + 1, operacionId: ids[j] as string, tipo: resto.tipo, lineas: resto.lineas.length, estado: 'no-ejecutada' });
        }
        break;
      }
    }
    return salida;
  });

  let final = detalle;
  if (o.aplicar && detalle.every((d) => d.estado === 'ok' || d.estado === 'ya-aplicada')) {
    final = [];
    let cortado = false;
    for (const [i, op] of entrada.operaciones.entries()) {
      const previo = detalle[i] as DetalleOperacion;
      if (cortado) {
        final.push({ ...previo, estado: 'no-ejecutada' });
        continue;
      }
      try {
        const r = await o.db.runTransaction((tx) => ejecutar(op, previo.operacionId, tx));
        final.push({ ...previo, estado: r.repetida ? 'ya-aplicada' : 'aplicada' });
      } catch (e) {
        cortado = true;
        final.push({ ...previo, estado: 'fallida', error: errorDe(e) });
      }
    }
  }

  const cuenta = (...e: EstadoOperacion[]): number => final.filter((d) => e.includes(d.estado)).length;
  return {
    aplicado: o.aplicar,
    ok: final.every((d) => d.estado !== 'fallida' && d.estado !== 'no-ejecutada'),
    operaciones: { total: final.length, ok: cuenta('ok', 'aplicada'), yaAplicadas: cuenta('ya-aplicada'), fallidas: cuenta('fallida'), noEjecutadas: cuenta('no-ejecutada') },
    lineas: entrada.operaciones.reduce((s, op) => s + op.lineas.length, 0),
    lineasIngresoSinCosto: final.reduce((s, d) => s + (d.sinCosto?.length ?? 0), 0),
    detalle: final,
  };
}
