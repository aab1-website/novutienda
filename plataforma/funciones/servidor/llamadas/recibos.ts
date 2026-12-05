// Callable `recibos`: plantilla, archivo de comprobantes, referencia de la factura SUMA, vista, PDF y envío por
// WhatsApp (enlace `wa.me` que la persona envía; el envío automático se cotiza aparte). El vendedor solo ve y
// envía los comprobantes de SUS ventas: el comprobante no guarda quién vendió, así que se cruza con la venta.
import { logger } from 'firebase-functions';
import { HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { registrarAuditoria, type LimiteTasa } from '@novutienda/nucleo';
import {
  armarRespaldoRecibos, MAX_RECIBOS_RESPALDO, buscarComprobantes, EnviadorWaMe, enviarRecibo, generarPdfRecibo, guardarPlantilla, plantillaVigente, referenciarFacturaSuma,
  renderizarReciboHtml, ReciboCorrupto, rutaPlantilla, rutaRecibo, type LecturaRecibos, type Recibo,
} from '@novutienda/recibos';
import { crearLimiteTasa } from '../../../conectores/firebase/index.js';
import { accion, actorPos, type Contexto, type TablaImplementaciones } from './marco.js';
import { ID, LIMITE, OBJETO, VACIO, objeto } from './comunes.js';

export const MAXIMO_RESPALDOS_RECIBOS_POR_HORA = 5;
const VENTANA_RESPALDO_MS = 3_600_000;
const limitesRespaldo = new WeakMap<object, LimiteTasa>();

/** Tope de respaldos: 5 por hora por usuario de cada comercio (clave `respaldo-recibos:{tenant}:{uid}`), en Firestore y global entre instancias. Misma regla que la descarga total de Inventarios. */
async function limitarRespaldo(c: Contexto): Promise<void> {
  let limite = limitesRespaldo.get(c.e.firestore);
  if (limite === undefined) {
    limite = crearLimiteTasa(c.e.firestore, { maximo: MAXIMO_RESPALDOS_RECIBOS_POR_HORA, ventanaMs: VENTANA_RESPALDO_MS, sal: 'respaldo-recibos-v1' });
    limitesRespaldo.set(c.e.firestore, limite);
  }
  const r = await limite.intentar(`respaldo-recibos:${c.tenantId}:${c.sesion.uid}`, c.e.ahora());
  if (!r.permitido) {
    logger.warn('respaldo de recibos limitado', { alerta: 'respaldo-recibos', tenantId: c.tenantId });
    throw new HttpsError('resource-exhausted', 'Ya descargó el respaldo de recibos varias veces en esta hora. Intente de nuevo en unos minutos.', { codigo: 'limite-respaldo-recibos', reintentarEnSeg: r.reintentarEnSeg });
  }
}

const MONEDA_ISO = /^[A-Z]{3}$/;
/** Lector mínimo de un comprobante guardado para el respaldo: número legible, moneda ISO y total entero; otra cosa es dato corrupto. */
function reciboParaRespaldo(id: string, dato: unknown): Recibo {
  const d = typeof dato === 'object' && dato !== null && !Array.isArray(dato) ? (dato as Record<string, unknown>) : undefined;
  if (d === undefined) throw new ReciboCorrupto(`Comprobante inválido: ${id}`);
  if (typeof d['numero'] !== 'string' || d['numero'] === '') throw new ReciboCorrupto(`Comprobante inválido: ${id}: número`);
  if (typeof d['moneda'] !== 'string' || !MONEDA_ISO.test(d['moneda'])) throw new ReciboCorrupto(`Comprobante inválido: ${id}: moneda`);
  if (typeof d['total'] !== 'number' || !Number.isSafeInteger(d['total'])) throw new ReciboCorrupto(`Comprobante inválido: ${id}: total`);
  if (typeof d['emitidoEn'] !== 'string') throw new ReciboCorrupto(`Comprobante inválido: ${id}: emitidoEn`);
  return d as unknown as Recibo;
}

const RECIBO_ID = ID;
/** Teléfono escrito al preparar el mensaje: formato libre con un «+» inicial; el envío exige de 6 a 15 dígitos. No se guarda en el recibo. */
const TELEFONO = z.string().max(30).regex(/^\+?[\d\s\-()]*$/u).refine((t) => {
  const n = t.replace(/\D/gu, '').length;
  return n === 0 || (n >= 6 && n <= 15);
}, 'El teléfono debe tener de 6 a 15 dígitos.');
const FECHA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function leerRecibo(c: Contexto, reciboId: string): Promise<Recibo> {
  const doc = (await c.e.firestore.doc(rutaRecibo(c.tenantId, reciboId)).get()).data();
  if (doc === undefined || doc['tenantId'] !== c.tenantId) throw new HttpsError('not-found', 'El comprobante no existe.');
  const recibo = doc as unknown as Recibo;
  if (c.rol === 'caj') {
    const venta = (await c.e.firestore.doc(`tenants/${c.tenantId}/ventas/${recibo.ventaId}`).get()).data();
    if (venta?.['cajeroUid'] !== c.sesion.uid) throw new HttpsError('permission-denied', 'Solo puede ver los comprobantes de sus ventas.');
  }
  return recibo;
}

/**
 * Lectura del vendedor: descarta los comprobantes de ventas ajenas ANTES de que `buscarComprobantes` ordene y aplique
 * el límite, para que el filtro «solo lo mío» nunca recorte el resultado después. El comprobante no guarda quién vendió:
 * se cruza con la venta por id.
 */
function lecturaDelVendedor(c: Contexto): LecturaRecibos {
  return {
    async consultar(tenantId, filtro) {
      const candidatos = await c.e.lecturaRecibos.consultar(tenantId, filtro);
      if (candidatos.length === 0) return candidatos;
      const ventas = await c.e.firestore.getAll(...candidatos.map((r) => c.e.firestore.doc(`tenants/${tenantId}/ventas/${r.ventaId}`)), { fieldMask: ['cajeroUid'] });
      const mias = new Set(ventas.filter((v) => v.get('cajeroUid') === c.sesion.uid).map((v) => v.id));
      return candidatos.filter((r) => mias.has(r.ventaId));
    },
  };
}

/** Solo `name` y `code` del error: el mensaje puede traer la URL firmada o rutas. */
function nombreYCodigo(e: unknown): string {
  if (!(e instanceof Error)) return 'desconocido';
  const code = (e as { code?: unknown }).code;
  return `${e.name}${typeof code === 'string' || typeof code === 'number' ? ` ${String(code)}` : ''}`;
}

/** El enlace firmado debe ser https, de storage.googleapis.com y apuntar al PDF privado de ESTE comprobante. */
export function enlacePdfEsDelRecibo(enlace: string, bucket: string, tenantId: string, reciboId: string): boolean {
  let u: URL;
  try {
    u = new URL(enlace);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'storage.googleapis.com') return false;
  try {
    return decodeURIComponent(u.pathname) === `/${bucket}/tenants/${tenantId}/privado/recibos/${reciboId}.pdf`;
  } catch {
    return false;
  }
}

export const accionesRecibos: TablaImplementaciones = {
  leerPlantilla: accion({
    esquema: VACIO,
    ejecutar: async (c) => ({ plantilla: plantillaVigente((await c.e.firestore.doc(rutaPlantilla(c.tenantId)).get()).data()) }),
  }),
  guardarPlantilla: accion({
    esquema: objeto({ plantilla: OBJETO }),
    ejecutar: async (c, d) => {
      await guardarPlantilla(c.e.ejecutorRecibos, { tenantId: c.tenantId, actor: actorPos(c), plantilla: d.plantilla });
      return { ok: true };
    },
  }),
  buscarComprobantes: accion({
    esquema: objeto({ numero: z.string().min(1).max(30).optional(), desde: FECHA.optional(), hasta: FECHA.optional(), cliente: z.string().min(1).max(100).optional(), limite: LIMITE.optional() }),
    ejecutar: async (c, d) => {
      const consulta = {
        ...(d.numero !== undefined ? { numero: d.numero } : {}), ...(d.desde !== undefined ? { desde: d.desde } : {}),
        ...(d.hasta !== undefined ? { hasta: d.hasta } : {}), ...(d.cliente !== undefined ? { cliente: d.cliente } : {}),
        limite: d.limite ?? 50,
      };
      const lectura = c.rol === 'caj' ? lecturaDelVendedor(c) : c.e.lecturaRecibos;
      return { recibos: await buscarComprobantes(lectura, c.tenantId, consulta) };
    },
  }),
  leerRecibo: accion({
    esquema: objeto({ reciboId: RECIBO_ID }),
    ejecutar: async (c, d) => ({ recibo: await leerRecibo(c, d.reciboId) }),
  }),
  referenciarFacturaSuma: accion({
    esquema: objeto({ reciboId: RECIBO_ID, facturaSuma: z.string().min(1).max(40) }),
    ejecutar: async (c, d) => {
      await referenciarFacturaSuma(c.e.ejecutorRecibos, { tenantId: c.tenantId, reciboId: d.reciboId, facturaSuma: d.facturaSuma, actor: actorPos(c) });
      return { ok: true };
    },
  }),
  htmlRecibo: accion({
    esquema: objeto({ reciboId: RECIBO_ID }),
    ejecutar: async (c, d) => ({ html: renderizarReciboHtml(await leerRecibo(c, d.reciboId)) }),
  }),
  /** PDF generado en el servidor (texto escapado), en base64. */
  pdfRecibo: accion({
    esquema: objeto({ reciboId: RECIBO_ID }),
    ejecutar: async (c, d) => ({ pdfBase64: Buffer.from(generarPdfRecibo(await leerRecibo(c, d.reciboId))).toString('base64') }),
  }),
  /** Genera el PDF, lo guarda en una ruta privada y devuelve el enlace `wa.me` para que la persona lo envíe. */
  enviarRecibo: accion({
    esquema: objeto({ reciboId: RECIBO_ID, codigoPais: z.string().regex(/^\d{1,3}$/).optional(), telefono: TELEFONO.optional() }),
    ejecutar: async (c, d) => {
      const recibo = await leerRecibo(c, d.reciboId);
      const base = { tenantId: c.tenantId, reciboId: d.reciboId, actor: actorPos(c), ...(d.telefono !== undefined ? { telefono: d.telefono } : {}), ahora: () => new Date(c.e.ahora()).toISOString() };
      let pdf: Uint8Array;
      try {
        pdf = generarPdfRecibo(recibo);
      } catch (e) {
        logger.error('recibo: no se pudo generar el PDF', { alerta: 'recibo-pdf', tenantId: c.tenantId, reciboId: d.reciboId, error: nombreYCodigo(e) });
        return enviarRecibo(c.e.ejecutorRecibos, new EnviadorWaMe(d.codigoPais ?? '591'), { ...base, fallaPrevia: 'pdf_no_generado' });
      }
      let enlacePdf: string;
      try {
        enlacePdf = await c.e.emisorEnlacePdf.publicar(c.tenantId, d.reciboId, pdf);
      } catch (e) {
        logger.error('recibo: no se pudo guardar el PDF o firmar su enlace', { alerta: 'recibo-enlace', tenantId: c.tenantId, reciboId: d.reciboId, error: nombreYCodigo(e) });
        return enviarRecibo(c.e.ejecutorRecibos, new EnviadorWaMe(d.codigoPais ?? '591'), { ...base, fallaPrevia: 'firma_enlace' });
      }
      if (!enlacePdfEsDelRecibo(enlacePdf, c.e.bucket.name, c.tenantId, d.reciboId)) {
        logger.error('recibo: el enlace firmado no apunta al PDF del comprobante', { alerta: 'recibo-enlace-invalido', tenantId: c.tenantId, reciboId: d.reciboId });
        return enviarRecibo(c.e.ejecutorRecibos, new EnviadorWaMe(d.codigoPais ?? '591'), { ...base, fallaPrevia: 'enlace_invalido' });
      }
      const r = await enviarRecibo(c.e.ejecutorRecibos, new EnviadorWaMe(d.codigoPais ?? '591'), { ...base, enlacePdf });
      if (r.estado === 'fallido') logger.warn('recibo: envío fallido', { alerta: 'recibo-envio', tenantId: c.tenantId, reciboId: d.reciboId, motivo: 'motivo' in r ? r.motivo : undefined });
      return r;
    },
  }),
  /**
   * Respaldo de los comprobantes en una hoja, solo `adm` (el panel escribe el .xlsx): los `MAX_RECIBOS_RESPALDO` más recientes, con los campos de la
   * pantalla Recibos (`recortado` avisa si había más). Sin datos en la auditoría. 5 por hora por usuario.
   */
  exportarRespaldo: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      if (c.rol !== 'adm') throw new HttpsError('permission-denied', 'Solo el administrador descarga el respaldo de recibos.');
      await limitarRespaldo(c);
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      const snap = await c.e.firestore.collection(`tenants/${c.tenantId}/recibos`).orderBy('emitidoEn', 'desc').limit(MAX_RECIBOS_RESPALDO + 1).get();
      const resultado = armarRespaldoRecibos({ comercial, recibos: snap.docs.map((d) => reciboParaRespaldo(d.id, d.data())) });
      await c.e.db.runTransaction((tx) => {
        registrarAuditoria(tx, { tenantId: c.tenantId, uid: c.sesion.uid, rol: 'adm', accion: 'recibos.respaldo-descargado', ruta: `tenants/${c.tenantId}/recibos` });
        return Promise.resolve();
      });
      return resultado;
    },
  }),
};
