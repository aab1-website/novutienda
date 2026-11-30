// Depósitos en banco: un egreso del turno abierto con banco y comprobante obligatorios, y su anulación. Nada se borra ni se
// excluye del arqueo: anular un depósito de un turno abierto agrega un ingreso («Anulación de depósito») en ese turno; si el turno
// ya cerró, solo se marca el depósito y no se toca ninguna caja.
import { efectivoDisponible, sumarTotales } from './arqueo.js';
import { exigirOperarTurno, type AnulacionDeposito, type MovimientoCaja } from './caja.js';
import {
  ahoraDe, auditar, exigirActor, exigirCentavos, exigirConfiguracionSoportada, exigirMonedaDeCaja, exigirRol, exigirTenant, exigirTexto, exigirUuid, leerObligatorio,
  rutaMovimiento, rutaTurno, type DepsPos,
} from './contexto.js';
import { ErrorPos } from './errores.js';
import { enteroDe, textoDe } from './lectura.js';
import { ID_ANULACION_DEPOSITO, ID_DEPOSITO_BANCO, TIPO_ANULACION_DEPOSITO, TIPO_DEPOSITO_BANCO } from './tipos-caja.js';
import type { ActorPos } from './tipos.js';
import { leerTurnoAbierto } from './turno.js';

export interface DepositoEntrada {
  readonly moneda: string;
  readonly monto: number;
  readonly banco: string;
  /** Número de la boleta de depósito. */
  readonly comprobante: string;
  readonly nota?: string | undefined;
}

/** Registra un depósito en banco en el turno abierto. Idempotente por `requestId`; no puede superar el efectivo de esa moneda. */
export async function registrarDeposito(
  deps: DepsPos,
  tenantId: string,
  actor: ActorPos,
  requestIdEntrada: string,
  d: DepositoEntrada,
): Promise<{ movimiento: MovimientoCaja; repetido: boolean }> {
  exigirConfiguracionSoportada(deps);
  exigirTenant(tenantId);
  exigirActor(actor);
  const requestId = exigirUuid(requestIdEntrada, 'requestId');
  exigirMonedaDeCaja(deps, d.moneda);
  const monto = exigirCentavos(d.monto, 'monto', 1);
  const banco = exigirTexto(d.banco, 'El banco', 60);
  const comprobante = exigirTexto(d.comprobante, 'El número de comprobante', 100);
  const nota = d.nota === undefined ? undefined : exigirTexto(d.nota, 'La nota');
  const ahora = ahoraDe(deps);
  return deps.db.runTransaction(async (tx) => {
    const previo = await leerObligatorio(tx, rutaMovimiento(tenantId, requestId));
    if (previo !== undefined) {
      if (textoDe(previo, 'registradoPor') !== actor.uid || previo['categoriaId'] !== ID_DEPOSITO_BANCO) throw new ErrorPos('request-en-uso', 'Ese identificador ya se usó');
      return { movimiento: previo as unknown as MovimientoCaja, repetido: true };
    }
    const abierto = await leerTurnoAbierto(tx, tenantId, deps.comercial.monedas);
    if (abierto === undefined) throw new ErrorPos('sin-turno', 'No hay un turno abierto');
    exigirOperarTurno(abierto.turno, actor);
    if (monto > efectivoDisponible(abierto.turno, d.moneda)) throw new ErrorPos('egreso-excede-efectivo', `El depósito supera el efectivo disponible en ${d.moneda}`);
    const movimiento: MovimientoCaja = {
      requestId,
      tipo: 'egreso',
      moneda: d.moneda,
      monto,
      motivo: nota ?? TIPO_DEPOSITO_BANCO.nombre,
      comprobante,
      categoriaId: TIPO_DEPOSITO_BANCO.id,
      categoriaNombre: TIPO_DEPOSITO_BANCO.nombre,
      banco,
      turnoId: abierto.turno.turnoId,
      registradoPor: actor.uid,
      creadoEnMs: ahora,
    };
    tx.set(rutaMovimiento(tenantId, requestId), { ...movimiento, creadoEn: tx.marcaTiempoServidor() });
    tx.set(rutaTurno(tenantId, abierto.turno.turnoId), { ...abierto.raw, totales: sumarTotales(abierto.turno.totales, d.moneda, { egresos: monto }) });
    auditar(tx, tenantId, actor, {
      accion: 'pos.caja.deposito',
      ruta: rutaMovimiento(tenantId, requestId),
      despues: { turnoId: abierto.turno.turnoId, moneda: d.moneda, monto },
      motivo: movimiento.motivo,
    });
    return { movimiento, repetido: false };
  });
}

function leerAnulacionDeposito(x: unknown): AnulacionDeposito {
  const a = x as Record<string, unknown> | null;
  if (typeof a !== 'object' || a === null || Array.isArray(a)) throw new ErrorPos('dato-corrupto', 'La anulación del depósito es inválida');
  const efecto = a['efectoCaja'];
  if (efecto !== 'contramovimiento' && efecto !== 'ninguno') throw new ErrorPos('dato-corrupto', 'La anulación del depósito es inválida');
  return a as unknown as AnulacionDeposito;
}

export interface ResultadoAnulacionDeposito {
  readonly deposito: MovimientoCaja;
  /** El ingreso que repone el efectivo; solo si el turno del depósito seguía abierto. */
  readonly contramovimiento?: MovimientoCaja;
  readonly repetido: boolean;
}

/**
 * Anula un depósito (solo `sup`/`adm`, con motivo, y nunca quien lo registró). Idempotente por `requestId`.
 * Turno del depósito abierto: contramovimiento de ingreso en ese turno. Turno cerrado: solo se marca el depósito.
 */
export async function anularDeposito(
  deps: DepsPos,
  tenantId: string,
  actor: ActorPos,
  requestIdEntrada: string,
  depositoIdEntrada: string,
  motivoEntrada: string,
): Promise<ResultadoAnulacionDeposito> {
  exigirTenant(tenantId);
  exigirActor(actor);
  exigirRol(actor, ['sup', 'adm'], 'anular depósitos');
  const requestId = exigirUuid(requestIdEntrada, 'requestId');
  const depositoId = exigirUuid(depositoIdEntrada, 'depositoId');
  const motivo = exigirTexto(motivoEntrada, 'El motivo');
  if (requestId === depositoId) throw new ErrorPos('entrada-invalida', 'requestId y depositoId deben ser distintos');
  const ahora = ahoraDe(deps);
  return deps.db.runTransaction(async (tx) => {
    const raw = await leerObligatorio(tx, rutaMovimiento(tenantId, depositoId));
    if (raw === undefined || raw['categoriaId'] !== ID_DEPOSITO_BANCO || raw['tipo'] !== 'egreso') throw new ErrorPos('movimiento-inexistente', 'El depósito no existe');
    const deposito = raw as unknown as MovimientoCaja;
    if (deposito.registradoPor === actor.uid) throw new ErrorPos('autoaprobacion', 'Nadie puede anular un depósito que registró');
    if (raw['anulacion'] !== undefined) {
      const previa = leerAnulacionDeposito(raw['anulacion']);
      if (previa.requestId === requestId && previa.por === actor.uid) {
        const contra = previa.contramovimientoId === undefined ? undefined : await leerObligatorio(tx, rutaMovimiento(tenantId, previa.contramovimientoId));
        return { deposito, ...(contra !== undefined ? { contramovimiento: contra as unknown as MovimientoCaja } : {}), repetido: true };
      }
      throw new ErrorPos('movimiento-ya-anulado', 'El depósito ya está anulado');
    }
    if ((await tx.get(rutaMovimiento(tenantId, requestId))).existe) throw new ErrorPos('request-en-uso', 'Ese identificador ya se usó');
    const abierto = await leerTurnoAbierto(tx, tenantId, deps.comercial.monedas);
    const enTurnoAbierto = abierto !== undefined && abierto.turno.turnoId === textoDe(raw, 'turnoId');
    const base = { requestId, por: actor.uid, rol: actor.rol, motivo, enMs: ahora };
    if (!enTurnoAbierto || abierto === undefined) {
      const anulacion: AnulacionDeposito = { ...base, efectoCaja: 'ninguno' };
      tx.set(rutaMovimiento(tenantId, depositoId), { ...raw, anulacion });
      auditar(tx, tenantId, actor, {
        accion: 'pos.caja.deposito_anular',
        ruta: rutaMovimiento(tenantId, depositoId),
        despues: { depositoId, efectoCaja: 'ninguno' },
        motivo,
      });
      return { deposito: { ...deposito, anulacion }, repetido: false };
    }
    // Agrega estado de caja: en un comercio que requiere eventos v2 se rechaza antes de escribir.
    exigirConfiguracionSoportada(deps);
    const moneda = textoDe(raw, 'moneda');
    const monto = enteroDe(raw, 'monto');
    const contramovimiento: MovimientoCaja = {
      requestId,
      tipo: 'ingreso',
      moneda,
      monto,
      motivo,
      categoriaId: ID_ANULACION_DEPOSITO,
      categoriaNombre: TIPO_ANULACION_DEPOSITO.nombre,
      anulaA: depositoId,
      turnoId: abierto.turno.turnoId,
      registradoPor: actor.uid,
      creadoEnMs: ahora,
    };
    const anulacion: AnulacionDeposito = { ...base, efectoCaja: 'contramovimiento', contramovimientoId: requestId };
    tx.set(rutaMovimiento(tenantId, requestId), { ...contramovimiento, creadoEn: tx.marcaTiempoServidor() });
    tx.set(rutaMovimiento(tenantId, depositoId), { ...raw, anulacion });
    tx.set(rutaTurno(tenantId, abierto.turno.turnoId), { ...abierto.raw, totales: sumarTotales(abierto.turno.totales, moneda, { ingresos: monto }) });
    auditar(tx, tenantId, actor, {
      accion: 'pos.caja.deposito_anular',
      ruta: rutaMovimiento(tenantId, depositoId),
      despues: { depositoId, turnoId: abierto.turno.turnoId, moneda, monto, efectoCaja: 'contramovimiento' },
      motivo,
    });
    return { deposito: { ...deposito, anulacion }, contramovimiento, repetido: false };
  });
}
