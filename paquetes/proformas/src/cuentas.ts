import { registrarAuditoria, type BaseDatosIdentidad, type ConfiguracionComercial } from '@novutienda/nucleo';
import { monedaDeCuentaAdmitida } from './calculo.js';
import { ErrorProforma } from './errores.js';
import type { SoloLectura } from './puertos.js';
import { rutaCuentas } from './rutas.js';
import { MONEDAS_PROFORMA, type ActorProforma, type CuentaCobro } from './tipos.js';
import { exigirRol, invalida, textoObligatorio } from './validar.js';

export const MAX_CUENTAS = 20;
const ID_CUENTA = /^[A-Za-z0-9-]{1,40}$/;
const CLAVES = ['id', 'titular', 'banco', 'numero', 'moneda', 'activa'];

/** Valida la lista completa. Los mensajes nombran la posición y el campo, nunca el dato bancario. */
export function validarCuentas(x: unknown): CuentaCobro[] {
  if (!Array.isArray(x) || x.length > MAX_CUENTAS) throw invalida(`Se admiten hasta ${String(MAX_CUENTAS)} cuentas`);
  const cuentas = x.map((c: unknown, i): CuentaCobro => {
    const n = `Cuenta ${String(i + 1)}`;
    if (typeof c !== 'object' || c === null || Array.isArray(c)) throw invalida(`${n}: datos inválidos`);
    const o = c as Record<string, unknown>;
    if (Object.keys(o).some((k) => !CLAVES.includes(k))) throw invalida(`${n}: tiene un campo no admitido`);
    if (typeof o['id'] !== 'string' || !ID_CUENTA.test(o['id'])) throw invalida(`${n}: identificador inválido`);
    const moneda = MONEDAS_PROFORMA.find((m) => m === o['moneda']);
    if (moneda === undefined) throw invalida(`${n}: elija bolivianos, pesos argentinos o dólares`);
    if (typeof o['activa'] !== 'boolean') throw invalida(`${n}: indique si está activa`);
    return {
      id: o['id'],
      titular: textoObligatorio(o['titular'], `${n}, nombre del titular`, 120),
      banco: textoObligatorio(o['banco'], `${n}, banco`, 80),
      numero: textoObligatorio(o['numero'], `${n}, número o alias`, 40),
      moneda,
      activa: o['activa'],
    };
  });
  if (new Set(cuentas.map((c) => c.id)).size !== cuentas.length) throw invalida('Hay dos cuentas con el mismo identificador');
  return cuentas;
}

/** `version` sube con cada guardado: quien guarda manda la que leyó, y si otra persona guardó antes se rechaza. */
export interface CuentasGuardadas {
  readonly cuentas: readonly CuentaCobro[];
  readonly version: number;
}

/** Lee las cuentas; sin documento, lista vacía; con un documento inválido, falla (nunca se muestra una cuenta dudosa). */
export async function leerCuentasEn(tx: SoloLectura, tenantId: string): Promise<CuentasGuardadas> {
  const d = await tx.get(rutaCuentas(tenantId));
  if (!d.existe) return { cuentas: [], version: 0 };
  const version = d.data()?.['version'] ?? 0;
  try {
    if (typeof version !== 'number' || !Number.isSafeInteger(version)) throw invalida('Versión inválida');
    return { cuentas: validarCuentas(d.data()?.['cuentas']), version };
  } catch {
    throw new ErrorProforma('dato-corrupto', 'Las cuentas de cobro guardadas son inválidas');
  }
}

export function leerCuentas(db: BaseDatosIdentidad, tenantId: string, actor: ActorProforma): Promise<CuentasGuardadas> {
  exigirRol(actor, ['adm']);
  return db.runTransaction((tx) => leerCuentasEn(tx, tenantId));
}

const CAMPOS = ['titular', 'banco', 'numero', 'moneda', 'activa'] as const;

/** Qué cambió, por identificador y nombre de campo: permite rastrear un cambio de número sin guardar el dato bancario. */
function diferencias(antes: readonly CuentaCobro[], despues: readonly CuentaCobro[]): Record<string, unknown> {
  const previas = new Map(antes.map((c) => [c.id, c]));
  const quedan = new Set(despues.map((c) => c.id));
  return {
    agregadas: despues.filter((c) => !previas.has(c.id)).map((c) => c.id),
    quitadas: antes.filter((c) => !quedan.has(c.id)).map((c) => c.id),
    modificadas: despues.flatMap((c) => {
      const p = previas.get(c.id);
      const campos = p === undefined ? [] : CAMPOS.filter((k) => p[k] !== c[k]);
      return campos.length === 0 ? [] : [{ id: c.id, campos }];
    }),
  };
}

/** Reemplaza la lista de cuentas (solo el administrador). La auditoría guarda cuántas hay y qué campos cambiaron, nunca sus datos. */
export async function guardarCuentas(
  deps: { readonly db: BaseDatosIdentidad; readonly comercial: ConfiguracionComercial; readonly ahora: () => number },
  tenantId: string, actor: ActorProforma, entrada: unknown, version: number,
): Promise<CuentasGuardadas> {
  exigirRol(actor, ['adm']);
  const cuentas = validarCuentas(entrada);
  // Una cuenta inactiva puede quedar en una moneda que el comercio dejó de vender; una activa, no.
  for (const c of cuentas) if (c.activa && !monedaDeCuentaAdmitida(deps.comercial, c.moneda)) throw new ErrorProforma('moneda-no-ofrecida', 'El comercio no vende en esa moneda');
  const ruta = rutaCuentas(tenantId);
  return deps.db.runTransaction(async (tx) => {
    const previa = await leerCuentasEn(tx, tenantId);
    if (previa.version !== version) throw new ErrorProforma('cuentas-cambiaron', 'Otra persona cambió las cuentas de cobro. Cierre, revíselas y vuelva a intentar');
    const nueva = { cuentas, version: version + 1 };
    tx.set(ruta, { ...nueva, actualizadoPor: actor.uid, actualizadoEnMs: deps.ahora() });
    registrarAuditoria(tx, {
      tenantId, uid: actor.uid, rol: actor.rol, accion: 'proformas.cuentas.guardar', ruta,
      resumenAntes: { cantidad: previa.cuentas.length },
      resumenDespues: { cantidad: cuentas.length, activas: cuentas.filter((c) => c.activa).length, ...diferencias(previa.cuentas, cuentas) },
    });
    return nueva;
  });
}
