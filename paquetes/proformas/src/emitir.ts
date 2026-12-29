import { createHash } from 'node:crypto';
import { esFechaCivil, fechaEnZona, registrarAuditoria, sumarDias } from '@novutienda/nucleo';
import { calcularEn, mercadoDeMoneda, monedaDeCuentaAdmitida, variantesOfrecidas } from './calculo.js';
import { leerCuentasEn } from './cuentas.js';
import { ErrorProforma } from './errores.js';
import type { DepsProformas } from './puertos.js';
import { exigirProformaId, rutaContador, rutaProforma } from './rutas.js';
import type { ActorProforma, CalculoProforma, ClienteProforma, CuentaCobro, EjecutivoProforma, EntregaProforma, MonedaProforma, NegocioProforma, PedidoCalculo, PedidoProforma, Proforma, VarianteProforma } from './tipos.js';
import { correoOpcional, exigirRol, invalida, telefonoOpcional, textoObligatorio, textoOpcional } from './validar.js';

export const MAX_VALIDEZ_DIAS = 365;
const ROLES = ['sup', 'adm'] as const;
const puedeCambiarPrecios = (actor: ActorProforma): boolean => actor.rol === 'adm';

function canonico(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonico);
  if (typeof x !== 'object' || x === null) return x;
  const o = x as Record<string, unknown>;
  return Object.fromEntries(Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => [k, canonico(o[k])]));
}
/** Huella de lo pedido y de quién lo pidió: distingue un reintento de otra cotización con el mismo identificador. */
const huellaDe = (p: PedidoProforma, uid: string): string => createHash('sha256').update(JSON.stringify(canonico({ ...p, uid }))).digest('hex');

function datosCliente(c: ClienteProforma): ClienteProforma {
  const telefono = telefonoOpcional(c.telefono, 'El teléfono del cliente');
  const correo = correoOpcional(c.correo, 'El correo del cliente');
  return { nombre: textoObligatorio(c.nombre, 'Nombre del cliente', 120), ...(telefono !== undefined ? { telefono } : {}), ...(correo !== undefined ? { correo } : {}) };
}

function datosEjecutivo(e: EjecutivoProforma): EjecutivoProforma {
  const celular = telefonoOpcional(e.celular, 'El celular del ejecutivo');
  const correo = correoOpcional(e.correo, 'El correo del ejecutivo');
  return { nombre: textoObligatorio(e.nombre, 'Nombre del ejecutivo comercial', 120), ...(celular !== undefined ? { celular } : {}), ...(correo !== undefined ? { correo } : {}) };
}

function datosEntrega(e: EntregaProforma | undefined, hoy: string): EntregaProforma | undefined {
  if (e === undefined) return undefined;
  const lugar = textoOpcional(e.lugar, 'El lugar de entrega', 200);
  if (e.fecha !== undefined && !esFechaCivil(e.fecha)) throw invalida('La fecha de entrega no es válida');
  if (e.fecha !== undefined && e.fecha < hoy) throw invalida('La fecha de entrega no puede ser anterior a hoy');
  if (e.fecha === undefined && lugar === undefined) return undefined;
  return { ...(e.fecha !== undefined ? { fecha: e.fecha } : {}), ...(lugar !== undefined ? { lugar } : {}) };
}

/** Quita lo interno (`huella`) de un documento guardado y comprueba que sea de este comercio. */
export function proformaDesdeDocumento(tenantId: string, datos: Readonly<Record<string, unknown>> | undefined): Proforma {
  if (datos === undefined || datos['tenantId'] !== tenantId) throw new ErrorProforma('proforma-inexistente', 'La cotización no existe');
  if (!Number.isSafeInteger(datos['numero']) || !Array.isArray(datos['lineas']) || !Number.isSafeInteger(datos['total'])) {
    throw new ErrorProforma('dato-corrupto', 'La cotización guardada es inválida');
  }
  const publica: Record<string, unknown> = { ...datos };
  delete publica['huella'];
  return publica as unknown as Proforma;
}

export interface OpcionesProforma {
  /** Lo que se puede elegir: moneda y mercado. */
  readonly variantes: readonly VarianteProforma[];
  /** Sin USD: lo lee un panel abierto desde antes del 29/12/2026, que no sabe pedir el mercado. */
  readonly monedas: readonly MonedaProforma[];
  readonly cuentas: readonly CuentaCobro[];
  readonly topeDescuentoBp: number;
  readonly negocio: NegocioProforma;
}

/** Lo que la pantalla necesita para armar una cotización: monedas, cuentas activas, tope del rol y datos del negocio. */
export function leerOpciones(deps: DepsProformas, tenantId: string, actor: ActorProforma): Promise<OpcionesProforma> {
  exigirRol(actor, ROLES);
  return deps.db.runTransaction(async (tx) => {
    const { cuentas } = await leerCuentasEn(tx, tenantId);
    const n = await deps.negocio.leer(tx, tenantId, deps.comercial);
    const variantes = variantesOfrecidas(deps.comercial);
    const monedas = variantes.map((v) => v.moneda).filter((m) => m !== 'USD');
    return { variantes, monedas, cuentas: cuentas.filter((c) => c.activa && monedaDeCuentaAdmitida(deps.comercial, c.moneda)), topeDescuentoBp: n.topesDescuentoBp[actor.rol], negocio: n.negocio };
  });
}

/** Vista previa de los importes. No escribe nada. */
export function calcular(deps: DepsProformas, tenantId: string, actor: ActorProforma, p: PedidoCalculo): Promise<CalculoProforma> {
  exigirRol(actor, ROLES);
  return deps.db.runTransaction(async (tx) => {
    const n = await deps.negocio.leer(tx, tenantId, deps.comercial);
    return calcularEn(tx, deps, tenantId, p, n.topesDescuentoBp[actor.rol], puedeCambiarPrecios(actor));
  });
}

/**
 * Emite una cotización. En una sola transacción: lee todo, calcula y escribe ÚNICAMENTE el documento, su correlativo y la
 * auditoría. Lee existencias pero no las toca, ni ventas, caja ni eventos. Idempotente por `requestId`.
 */
export async function emitirProforma(deps: DepsProformas, tenantId: string, actor: ActorProforma, p: PedidoProforma): Promise<{ readonly proforma: Proforma; readonly repetida: boolean }> {
  exigirRol(actor, ROLES);
  const proformaId = exigirProformaId(p.requestId);
  const huella = huellaDe({ ...p, requestId: proformaId }, actor.uid);
  const ruta = rutaProforma(tenantId, proformaId);
  return deps.db.runTransaction(async (tx) => {
    const previa = await tx.get(ruta);
    if (previa.existe) {
      if (previa.data()?.['huella'] !== huella) throw new ErrorProforma('request-en-uso', 'Ya existe otra cotización con ese identificador; vuelva a empezar');
      return { proforma: proformaDesdeDocumento(tenantId, previa.data()), repetida: true };
    }
    const { mercado, monedasCuenta } = mercadoDeMoneda(deps.comercial, p.moneda, p.mercado);
    const ahora = deps.ahora();
    const fecha = fechaEnZona(ahora, mercado.zonaHoraria);
    if (!Number.isInteger(p.validezDias) || p.validezDias < 1 || p.validezDias > MAX_VALIDEZ_DIAS) throw invalida(`La validez debe ser de 1 a ${String(MAX_VALIDEZ_DIAS)} días`);
    const cliente = datosCliente(p.cliente);
    const ejecutivo = datosEjecutivo(p.ejecutivo);
    const entrega = datosEntrega(p.entrega, fecha);

    const cuenta = (await leerCuentasEn(tx, tenantId)).cuentas.find((c) => c.id === p.cuentaId && c.activa && monedasCuenta.includes(c.moneda));
    if (cuenta === undefined) throw new ErrorProforma('cuenta-inexistente', 'Elija una cuenta de cobro activa que sirva para esta cotización');
    const n = await deps.negocio.leer(tx, tenantId, deps.comercial);
    const calculo = await calcularEn(tx, deps, tenantId, p, n.topesDescuentoBp[actor.rol], puedeCambiarPrecios(actor));
    if (p.totalVisto !== undefined && p.totalVisto !== calculo.total) throw new ErrorProforma('importes-cambiaron', 'Los importes cambiaron desde que los vio. Revise el nuevo total y vuelva a emitir');
    const contador = await tx.get(rutaContador(tenantId));
    const ultimo = contador.existe ? contador.data()?.['ultimo'] : 0;
    if (typeof ultimo !== 'number' || !Number.isSafeInteger(ultimo) || ultimo < 0) throw new ErrorProforma('dato-corrupto', 'El correlativo de cotizaciones es inválido');

    const proforma: Proforma = {
      proformaId, tenantId, numero: ultimo + 1, fecha, emitidaEnMs: ahora, ...calculo,
      validezDias: p.validezDias, validaHasta: sumarDias(fecha, p.validezDias),
      ...(entrega !== undefined ? { entrega } : {}),
      cliente, ejecutivo, negocio: n.negocio,
      cuenta: { id: cuenta.id, titular: cuenta.titular, banco: cuenta.banco, numero: cuenta.numero, moneda: cuenta.moneda },
      emisor: { uid: actor.uid, rol: actor.rol },
    };
    tx.create(ruta, { ...proforma, huella });
    tx.set(rutaContador(tenantId), { ultimo: proforma.numero });
    const preciosCambiados = proforma.lineas.flatMap((l) => (l.precioLista === undefined ? [] : [{ productoId: l.productoId, lista: l.precioLista, cotizado: l.precioUnitario }]));
    registrarAuditoria(tx, {
      tenantId, uid: actor.uid, rol: actor.rol, accion: 'proformas.emitir', ruta,
      resumenDespues: {
        numero: proforma.numero, moneda: proforma.moneda, mercado: proforma.mercado, total: proforma.total, lineas: proforma.lineas.length,
        ...(preciosCambiados.length > 0 ? { preciosCambiados } : {}),
      },
    });
    return { proforma, repetida: false };
  });
}

export function leerProforma(deps: Pick<DepsProformas, 'db'>, tenantId: string, actor: ActorProforma, proformaId: string): Promise<Proforma> {
  exigirRol(actor, ROLES);
  return deps.db.runTransaction(async (tx) => proformaDesdeDocumento(tenantId, (await tx.get(rutaProforma(tenantId, proformaId))).data()));
}
