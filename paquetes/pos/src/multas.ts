// Multas a vendedores: las impone un supervisor (a vendedores) o un administrador (a vendedores y supervisores), rigen al imponerse
// y sin aprobación, y nadie se multa a sí mismo. Un supervisor no supera el tope por moneda que fija el administrador. Solo la anula
// quien la impuso o un administrador, nunca el multado. Lo que el supervisor ve de ellas lo filtra `vendedorRol`. Se paga entera, en efectivo y en su moneda, como ingreso del
// turno abierto (tipo del sistema «Pago de multa»), y queda pagada; una multa pagada no se anula. Un solo dueño del dato: `multas/{multaId}`.
import { leerMiembroActivo } from '@novutienda/nucleo';
import { sumarTotales } from './arqueo.js';
import { exigirOperarTurno, type MovimientoCaja } from './caja.js';
import {
  ahoraDe, auditar, exigirActor, exigirCentavos, exigirConfiguracionSoportada, exigirMonedaDeCaja, exigirRol, exigirTenant, exigirTexto, exigirUuid, leerObligatorio,
  rutaMovimiento, rutaMulta, rutaTurno, type DepsPos,
} from './contexto.js';
import { ErrorPos } from './errores.js';
import { enteroDe, textoDe } from './lectura.js';
import { leerMovimientoCaja } from './resumen-periodo.js';
import { ID_PAGO_MULTA, leerCatalogoTx, TIPO_PAGO_MULTA } from './tipos-caja.js';
import { MONEDA_ISO, type ActorPos } from './tipos.js';
import { leerTurnoAbierto } from './turno.js';

export type EstadoMulta = 'pendiente' | 'pagada' | 'anulada';
export const ESTADOS_MULTA: readonly EstadoMulta[] = ['pendiente', 'pagada', 'anulada'];

export interface PagoMulta {
  readonly movimientoId: string;
  readonly turnoId: string;
  readonly registradoPor: string;
  readonly enMs: number;
}

export interface AnulacionMulta {
  readonly por: string;
  readonly rol: ActorPos['rol'];
  readonly motivo: string;
  readonly enMs: number;
}

export interface Multa {
  readonly multaId: string;
  readonly vendedorUid: string;
  /** Rol vigente de la persona multada al imponerse la multa: decide quién la ve (el supervisor, solo las de vendedores). */
  readonly vendedorRol: ActorPos['rol'];
  readonly moneda: string;
  readonly monto: number;
  readonly motivo: string;
  readonly impuestaPor: string;
  readonly impuestaRol: ActorPos['rol'];
  readonly creadoEnMs: number;
  readonly estado: EstadoMulta;
  readonly pago?: PagoMulta;
  readonly anulacion?: AnulacionMulta;
}

export interface MultaEntrada {
  readonly vendedorUid: string;
  readonly moneda: string;
  readonly monto: number;
  readonly motivo: string;
}

type Datos = Readonly<Record<string, unknown>>;
const corrupto = (que: string): ErrorPos => new ErrorPos('dato-corrupto', `Documento inválido: ${que}`);
const esObjeto = (x: unknown): x is Datos => typeof x === 'object' && x !== null && !Array.isArray(x);
const esRolPos = (x: unknown): x is ActorPos['rol'] => x === 'caj' || x === 'sup' || x === 'adm';

/** Lee y valida una multa guardada (falla con `dato-corrupto`). */
export function leerMulta(d: Datos | undefined): Multa {
  if (!esObjeto(d)) throw corrupto('multa');
  const moneda = d['moneda'];
  if (typeof moneda !== 'string' || !MONEDA_ISO.test(moneda)) throw corrupto('moneda de la multa');
  const estado = d['estado'];
  if (!ESTADOS_MULTA.includes(estado as EstadoMulta)) throw corrupto('estado de la multa');
  if (!esRolPos(d['impuestaRol'])) throw corrupto('rol de quien impuso la multa');
  if (!esRolPos(d['vendedorRol'])) throw corrupto('rol de la persona multada');
  let pago: PagoMulta | undefined;
  if (d['pago'] !== undefined) {
    const p = d['pago'];
    if (!esObjeto(p)) throw corrupto('pago de la multa');
    pago = { movimientoId: textoDe(p, 'movimientoId'), turnoId: textoDe(p, 'turnoId'), registradoPor: textoDe(p, 'registradoPor'), enMs: enteroDe(p, 'enMs') };
  }
  let anulacion: AnulacionMulta | undefined;
  if (d['anulacion'] !== undefined) {
    const a = d['anulacion'];
    if (!esObjeto(a) || !esRolPos(a['rol'])) throw corrupto('anulación de la multa');
    anulacion = { por: textoDe(a, 'por'), rol: a['rol'], motivo: typeof a['motivo'] === 'string' ? a['motivo'] : '', enMs: enteroDe(a, 'enMs') };
  }
  if ((estado === 'pagada') !== (pago !== undefined) || (estado === 'anulada') !== (anulacion !== undefined)) throw corrupto('estado de la multa');
  return {
    multaId: textoDe(d, 'multaId'), vendedorUid: textoDe(d, 'vendedorUid'), vendedorRol: d['vendedorRol'], moneda, monto: enteroDe(d, 'monto'), motivo: typeof d['motivo'] === 'string' ? d['motivo'] : '',
    impuestaPor: textoDe(d, 'impuestaPor'), impuestaRol: d['impuestaRol'], creadoEnMs: enteroDe(d, 'creadoEnMs'), estado: estado as EstadoMulta,
    ...(pago !== undefined ? { pago } : {}), ...(anulacion !== undefined ? { anulacion } : {}),
  };
}

/** A quién puede multar cada rol: el supervisor, a vendedores; el administrador, a vendedores y supervisores. */
const MULTABLES: Readonly<Record<'sup' | 'adm', readonly ActorPos['rol'][]>> = { sup: ['caj'], adm: ['caj', 'sup'] };

function exigirUid(x: unknown, nombre: string): string {
  if (typeof x !== 'string' || x.trim() === '' || x.length > 128 || x.includes('/')) throw new ErrorPos('entrada-invalida', `${nombre} es inválido`);
  return x;
}

/** Rol vigente de quien actúa, leído dentro de la transacción: si ya no es supervisor ni administrador activo, no puede actuar. */
async function rolVigenteDelActor(tx: Parameters<typeof leerMiembroActivo>[0], tenantId: string, actor: ActorPos, que: string): Promise<'sup' | 'adm'> {
  const miembro = await leerMiembroActivo(tx, tenantId, actor.uid);
  if (miembro === undefined || (miembro.rol !== 'sup' && miembro.rol !== 'adm')) throw new ErrorPos('no-autorizado', `Su rol actual no permite ${que}`);
  return miembro.rol;
}

/** Impone una multa (`sup`/`adm`). Idempotente por `requestId`. No toca ningún turno ni ninguna caja. Un supervisor no supera el tope de la moneda. */
export async function imponerMulta(deps: DepsPos, tenantId: string, actor: ActorPos, requestIdEntrada: string, m: MultaEntrada): Promise<{ multa: Multa; repetido: boolean }> {
  exigirTenant(tenantId);
  exigirActor(actor);
  exigirRol(actor, ['sup', 'adm'], 'imponer multas');
  const multaId = exigirUuid(requestIdEntrada, 'requestId');
  const vendedorUid = exigirUid(m?.vendedorUid, 'El usuario a multar');
  exigirMonedaDeCaja(deps, m.moneda);
  const monto = exigirCentavos(m.monto, 'monto', 1);
  const motivo = exigirTexto(m.motivo, 'El motivo', 400);
  if (vendedorUid === actor.uid) throw new ErrorPos('automulta', 'Nadie puede multarse a sí mismo');
  const ahora = ahoraDe(deps);
  return deps.db.runTransaction(async (tx) => {
    const rolActor = await rolVigenteDelActor(tx, tenantId, actor, 'imponer multas');
    const previo = await leerObligatorio(tx, rutaMulta(tenantId, multaId));
    if (previo !== undefined) {
      const existente = leerMulta(previo);
      if (existente.impuestaPor !== actor.uid || existente.vendedorUid !== vendedorUid || existente.monto !== monto || existente.moneda !== m.moneda) {
        throw new ErrorPos('request-en-uso', 'Ese identificador ya se usó');
      }
      return { multa: existente, repetido: true };
    }
    const miembro = await leerMiembroActivo(tx, tenantId, vendedorUid);
    if (miembro === undefined) throw new ErrorPos('entrada-invalida', 'El usuario a multar no existe o no está activo');
    if (!MULTABLES[rolActor].includes(miembro.rol)) throw new ErrorPos('no-autorizado', 'Su rol no permite multar a ese usuario');
    if (rolActor === 'sup') {
      const tope = (await leerCatalogoTx(tx, tenantId)).topeMulta?.[m.moneda];
      if (tope !== undefined && monto > tope) throw new ErrorPos('multa-supera-tope', `El monto supera el tope de multa para ${m.moneda}: pida a un administrador que la imponga`);
    }
    const multa: Multa = {
      multaId, vendedorUid, vendedorRol: miembro.rol, moneda: m.moneda, monto, motivo, impuestaPor: actor.uid, impuestaRol: rolActor, creadoEnMs: ahora, estado: 'pendiente',
    };
    tx.set(rutaMulta(tenantId, multaId), { ...multa, creadoEn: tx.marcaTiempoServidor() });
    auditar(tx, tenantId, actor, {
      accion: 'pos.multa.imponer',
      ruta: rutaMulta(tenantId, multaId),
      // Sin motivo, monto ni multado: la auditoría la leen los supervisores y las multas a supervisores son reservadas.
      despues: { estado: 'pendiente' },
    });
    return { multa, repetido: false };
  });
}

export interface ResultadoPagoMulta {
  readonly multa: Multa;
  readonly movimiento: MovimientoCaja;
  readonly repetido: boolean;
}

/**
 * Cobra una multa entera, en efectivo y en su moneda, como ingreso del turno abierto (`caj` solo la suya; `sup`/`adm` operan el turno).
 * Una sola transacción: el movimiento, los totales del turno y el estado de la multa. Idempotente por `requestId`.
 */
export async function pagarMulta(deps: DepsPos, tenantId: string, actor: ActorPos, requestIdEntrada: string, multaIdEntrada: string): Promise<ResultadoPagoMulta> {
  exigirConfiguracionSoportada(deps);
  exigirTenant(tenantId);
  exigirActor(actor);
  const requestId = exigirUuid(requestIdEntrada, 'requestId');
  const multaId = exigirUuid(multaIdEntrada, 'multaId');
  if (requestId === multaId) throw new ErrorPos('entrada-invalida', 'requestId y multaId deben ser distintos');
  const ahora = ahoraDe(deps);
  return deps.db.runTransaction(async (tx) => {
    const raw = await leerObligatorio(tx, rutaMulta(tenantId, multaId));
    if (raw === undefined) throw new ErrorPos('multa-inexistente', 'La multa no existe');
    const multa = leerMulta(raw);
    if (actor.rol === 'caj' && multa.vendedorUid !== actor.uid) throw new ErrorPos('no-autorizado', 'Solo puede pagar sus propias multas');
    const previo = await leerObligatorio(tx, rutaMovimiento(tenantId, requestId));
    if (previo !== undefined) {
      if (textoDe(previo, 'registradoPor') !== actor.uid || previo['categoriaId'] !== ID_PAGO_MULTA || previo['multaId'] !== multaId) throw new ErrorPos('request-en-uso', 'Ese identificador ya se usó');
      return { multa, movimiento: leerMovimientoCaja(previo), repetido: true };
    }
    if (multa.estado !== 'pendiente') throw new ErrorPos('multa-no-pendiente', 'La multa ya no está pendiente');
    exigirMonedaDeCaja(deps, multa.moneda);
    const abierto = await leerTurnoAbierto(tx, tenantId, deps.comercial.monedas);
    if (abierto === undefined) throw new ErrorPos('sin-turno', 'No hay un turno abierto');
    exigirOperarTurno(abierto.turno, actor);
    const movimiento: MovimientoCaja = {
      requestId,
      tipo: 'ingreso',
      moneda: multa.moneda,
      monto: multa.monto,
      motivo: TIPO_PAGO_MULTA.nombre,
      categoriaId: ID_PAGO_MULTA,
      categoriaNombre: TIPO_PAGO_MULTA.nombre,
      multaId,
      turnoId: abierto.turno.turnoId,
      registradoPor: actor.uid,
      creadoEnMs: ahora,
    };
    const pago: PagoMulta = { movimientoId: requestId, turnoId: abierto.turno.turnoId, registradoPor: actor.uid, enMs: ahora };
    tx.set(rutaMovimiento(tenantId, requestId), { ...movimiento, creadoEn: tx.marcaTiempoServidor() });
    tx.set(rutaTurno(tenantId, abierto.turno.turnoId), { ...abierto.raw, totales: sumarTotales(abierto.turno.totales, multa.moneda, { ingresos: multa.monto }) });
    tx.set(rutaMulta(tenantId, multaId), { ...raw, estado: 'pagada', pago });
    auditar(tx, tenantId, actor, {
      accion: 'pos.multa.pagar',
      ruta: rutaMulta(tenantId, multaId),
      despues: { turnoId: abierto.turno.turnoId, moneda: multa.moneda, monto: multa.monto, movimientoId: requestId },
    });
    return { multa: { ...multa, estado: 'pagada', pago }, movimiento, repetido: false };
  });
}

/** Anula una multa pendiente, con motivo: solo quien la impuso o un administrador, nunca el multado. No toca ninguna caja. Idempotente por estado. */
export async function anularMulta(deps: DepsPos, tenantId: string, actor: ActorPos, multaIdEntrada: string, motivoEntrada: string): Promise<{ multa: Multa; repetido: boolean }> {
  exigirTenant(tenantId);
  exigirActor(actor);
  exigirRol(actor, ['sup', 'adm'], 'anular multas');
  const multaId = exigirUuid(multaIdEntrada, 'multaId');
  const motivo = exigirTexto(motivoEntrada, 'El motivo', 400);
  const ahora = ahoraDe(deps);
  return deps.db.runTransaction(async (tx) => {
    const rolActor = await rolVigenteDelActor(tx, tenantId, actor, 'anular multas');
    const raw = await leerObligatorio(tx, rutaMulta(tenantId, multaId));
    if (raw === undefined) throw new ErrorPos('multa-inexistente', 'La multa no existe');
    const multa = leerMulta(raw);
    if (multa.vendedorUid === actor.uid) throw new ErrorPos('multa-propia', 'Nadie puede anular una multa que le impusieron');
    if (rolActor !== 'adm' && multa.impuestaPor !== actor.uid) throw new ErrorPos('no-autorizado', 'Solo quien impuso la multa o un administrador puede anularla');
    if (multa.estado === 'anulada' && multa.anulacion?.por === actor.uid) return { multa, repetido: true };
    if (multa.estado !== 'pendiente') throw new ErrorPos('multa-no-pendiente', 'La multa ya no está pendiente');
    const anulacion: AnulacionMulta = { por: actor.uid, rol: rolActor, motivo, enMs: ahora };
    tx.set(rutaMulta(tenantId, multaId), { ...raw, estado: 'anulada', anulacion });
    auditar(tx, tenantId, actor, {
      accion: 'pos.multa.anular',
      ruta: rutaMulta(tenantId, multaId),
      antes: { estado: 'pendiente' },
      despues: { estado: 'anulada' },
    });
    return { multa: { ...multa, estado: 'anulada', anulacion }, repetido: false };
  });
}
