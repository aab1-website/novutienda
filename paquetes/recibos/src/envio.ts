import { registrarAuditoria } from '@novutienda/nucleo';
import { AccionNoPermitida, ErrorRecibo, ReciboNoEncontrado } from './errores.js';
import { rutaRecibo } from './rutas.js';
import { formatearMonto } from './vista.js';
import type { ActorAuditado, EjecutorRecibos, EstadoEnvio, Recibo } from './tipos.js';

export interface SolicitudEnvio {
  readonly tenantId: string;
  readonly reciboId: string;
  readonly numero: string;
  readonly nombreNegocio: string;
  readonly total: string;
  readonly telefono: string;
  /** URL https del PDF ya publicado por quien llama. */
  readonly enlacePdf: string;
}

/** Causa cerrada de un envío `fallido`; el panel muestra un texto claro para cada una. */
export type MotivoFallo = 'enlace_invalido' | 'telefono_corto' | 'telefono_largo' | 'pdf_no_generado' | 'firma_enlace' | 'error_envio';

export interface ResultadoEnvio {
  readonly estado: Exclude<EstadoEnvio, 'no_enviado' | 'sin_telefono'>;
  /** Solo con `fallido`. */
  readonly motivo?: MotivoFallo;
  /** Con `telefono_corto` o `telefono_largo`: cuántos dígitos tiene el teléfono (no el número). */
  readonly digitos?: number;
  /** Enlace que debe abrir la persona (wa.me); no se guarda en el comprobante. */
  readonly enlace?: string;
}

/** Puerto de envío del comprobante. El envío automático por la API de NovuChat/Meta NO se implementa aquí. */
export interface EnviadorRecibo {
  enviar(solicitud: SolicitudEnvio): Promise<ResultadoEnvio>;
}

/** Un enlace firmado de Cloud Storage (v4) mide cerca de 900 caracteres: el tope es holgado, sin espacios ni comillas. */
export const MAX_LARGO_ENLACE_PDF = 2048;
export const esEnlacePdf = (v: string): boolean => new RegExp(`^https://[^\\s"'<>\`\\\\]{1,${MAX_LARGO_ENLACE_PDF - 8}}$`, 'i').test(v);

/** Texto plano del mensaje (se codifica al armar el enlace). */
export function textoMensaje(s: SolicitudEnvio): string {
  const negocio = s.nombreNegocio === '' ? '' : ` de ${s.nombreNegocio}`;
  return `Su recibo${negocio} N.º ${s.numero} por ${s.total}: ${s.enlacePdf}`;
}

/** Número nacional argentino: 10 dígitos con código de área existente (11, 2… o 3…); así no pasan el 0 inicial ni el 15. */
const NACIONAL_AR = '(?:11\\d{8}|[23]\\d{9})';

/**
 * Celular completo (con código de país) para el recibo de un pedido de WhatsApp, cuyo número llega de fuera con o sin código.
 * La moneda de la venta indica cómo leer un número local. Solo se admiten formas conocidas: `undefined` para cualquier otra,
 * porque adivinar abriría el chat de otra persona. En los recibos de caja solo se usa con ventas en ARS y, si no reconoce la
 * forma, el teléfono queda como estaba.
 */
function celularDePedido(telefono: string | undefined, moneda: string): string | undefined {
  if (telefono === undefined) return undefined;
  const d = telefono.replace(/\D/g, '').replace(/^00/, '');
  // Con código de país: celular boliviano o argentino completo; vale en cualquier moneda.
  const es = (prefijo: string): boolean => new RegExp(`^${prefijo}${NACIONAL_AR}$`).test(d);
  if (/^591\d{8}$/.test(d) || es('549')) return d;
  if (moneda === 'BOB') return /^\d{8}$/.test(d) ? `591${d}` : undefined;
  if (moneda === 'ARS') {
    // Con «+» o «00» delante ya trae código de país: diez dígitos pueden ser un número completo de otro país (+354, +297…).
    const conCodigo = /^\s*(?:\+|00)/.test(telefono);
    if (!conCodigo && es('')) return `549${d}`;
    if (!conCodigo && es('9')) return `54${d}`;
    // Con código de país pero sin el 9 de los celulares.
    if (es('54')) return `549${d.slice(2)}`;
  }
  return undefined;
}

/**
 * Enlace `wa.me` con el texto y el enlace al PDF; sin costo. Abre el chat con el
 * mensaje preparado: lo envía la persona, por eso el estado es `enlace_generado`, nunca `enviado`.
 */
export class EnviadorWaMe implements EnviadorRecibo {
  constructor(private readonly codigoPais: string = '591') {
    if (!/^\d{1,3}$/.test(codigoPais)) throw new ErrorRecibo('codigoPais inválido');
  }

  enviar(s: SolicitudEnvio): Promise<ResultadoEnvio> {
    if (!esEnlacePdf(s.enlacePdf)) return Promise.resolve({ estado: 'fallido', motivo: 'enlace_invalido' });
    const digitos = s.telefono.replace(/\D/g, '');
    if (digitos.length < 6) return Promise.resolve({ estado: 'fallido', motivo: 'telefono_corto', digitos: digitos.length });
    if (digitos.length > 15) return Promise.resolve({ estado: 'fallido', motivo: 'telefono_largo', digitos: digitos.length });
    // Un número local (hasta 8 dígitos) lleva el código de país por defecto.
    const numero = digitos.length <= 8 ? `${this.codigoPais}${digitos}` : digitos;
    return Promise.resolve({ estado: 'enlace_generado', enlace: `https://wa.me/${numero}?text=${encodeURIComponent(textoMensaje(s))}` });
  }
}

/** Implementación simulada para pruebas: registra las solicitudes y devuelve un resultado fijo. */
export class EnviadorSimulado implements EnviadorRecibo {
  readonly solicitudes: SolicitudEnvio[] = [];
  constructor(private readonly resultado: ResultadoEnvio = { estado: 'enviado' }) {}

  enviar(s: SolicitudEnvio): Promise<ResultadoEnvio> {
    this.solicitudes.push(s);
    return Promise.resolve(this.resultado);
  }
}

/**
 * Envía el comprobante por el puerto y registra `envioWhatsapp.estado` con lo que ocurrió de verdad:
 * `sin_telefono` si la venta no trajo teléfono (no se llama al puerto), `fallido` si el puerto falla. En un pedido de WhatsApp,
 * `sin_telefono` cubre además un celular que no se puede completar sin adivinar (ver `celularDePedido`).
 * No se envían comprobantes anulados. Devuelve el resultado, con el enlace si lo hay.
 */
export async function enviarRecibo(
  ejecutor: EjecutorRecibos,
  enviador: EnviadorRecibo,
  p: { tenantId: string; reciboId: string; actor: ActorAuditado; enlacePdf?: string; telefono?: string; fallaPrevia?: 'pdf_no_generado' | 'firma_enlace' | 'enlace_invalido'; ahora?: () => string },
): Promise<ResultadoEnvio | { estado: 'sin_telefono' }> {
  const ruta = rutaRecibo(p.tenantId, p.reciboId);
  const datos = await ejecutor.transaccion((tx) => tx.leer(ruta));
  if (datos === undefined) throw new ReciboNoEncontrado('Comprobante inexistente');
  const r = datos as unknown as Recibo;
  if (r.tenantId !== p.tenantId) throw new ReciboNoEncontrado('Comprobante inexistente');
  if (r.estado === 'ANULADO') throw new AccionNoPermitida('No se envía un comprobante anulado');

  let resultado: ResultadoEnvio | { estado: 'sin_telefono' };
  // El teléfono de la venta manda; si no hay, se usa el que la persona escribió al preparar el mensaje (no se guarda).
  const escrito = p.telefono !== undefined && p.telefono.trim() !== '' ? p.telefono : undefined;
  // En un pedido de WhatsApp, un celular de la venta que no se puede completar tampoco vale y se usa el escrito.
  const deCaja = r.cliente?.telefono ?? escrito;
  // En caja solo se completa el celular en ARS: un número argentino sin código de país abriría el chat de otro país.
  const telefono = r.origen === 'whatsapp'
    ? celularDePedido(r.cliente?.telefono, r.moneda) ?? celularDePedido(escrito, r.moneda)
    : r.moneda === 'ARS' ? celularDePedido(deCaja, r.moneda) ?? deCaja : deCaja;
  if (telefono === undefined) {
    resultado = { estado: 'sin_telefono' };
  } else if (p.fallaPrevia !== undefined || p.enlacePdf === undefined) {
    resultado = { estado: 'fallido', motivo: p.fallaPrevia ?? 'firma_enlace' };
  } else {
    try {
      resultado = await enviador.enviar({
        tenantId: p.tenantId, reciboId: p.reciboId, numero: r.numero, nombreNegocio: r.plantilla.negocio.nombre,
        total: formatearMonto(r.total, r.moneda), telefono, enlacePdf: p.enlacePdf,
      });
    } catch {
      resultado = { estado: 'fallido', motivo: 'error_envio' };
    }
  }
  const instante = (p.ahora ?? ((): string => new Date().toISOString()))();
  await ejecutor.transaccion(async (tx) => {
    tx.actualizar(ruta, { envioWhatsapp: { estado: resultado.estado, ...('motivo' in resultado && resultado.motivo !== undefined && { motivo: resultado.motivo }), actualizadoEn: instante } });
    registrarAuditoria(tx, {
      tenantId: p.tenantId, uid: p.actor.uid, rol: p.actor.rol, accion: 'recibos.enviar', ruta,
      resumenDespues: { numero: r.numero, estadoEnvio: resultado.estado, ...('motivo' in resultado && resultado.motivo !== undefined && { motivo: resultado.motivo }) },
    });
  });
  return resultado;
}
