// Acciones de sistema del tenant (Central, plano §5.2): lo que todo comercio ve igual en su Tablero de inicio, tenga los
// módulos que tenga (encargo del 29/11/2026, PR-4). Viajan dentro del callable `consola` (`index.ts` las compone) para no
// cambiar el contrato del panel; los roles los declara el manifiesto del panel.
//
// `resumenInicio` junta en una lectura lo que el Tablero muestra fuera de las tarjetas de módulo: el tipo de cambio cargado
// de cada mercado, el enlace al sitio, las últimas alertas del sistema y los pendientes internos (D2). Las cifras de ventas
// y de inventario las aportan las tarjetas de cada módulo con sus propios callables.
import { logger } from 'firebase-functions';
import { HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { leerCotizacionDe, registrarAuditoria, SinCotizacionUtilizable, validarRangoPeriodo, zonaPrincipal } from '@novutienda/nucleo';
import { accion, moduloApagado, type TablaImplementaciones } from './marco.js';
import { LIMITE, MS, UID, VACIO, objeto, validarRango } from './comunes.js';
import { contarPendientes, hostsDelTenant, type FirestoreInicio } from '../../../coordinador/inicio.js';
import { conciliar, type DatosConciliacion, type DocConciliacion } from '../../../coordinador/conciliacion.js';

const ruta = (t: string, col: string): string => `tenants/${t}/${col}`;

/** Cuántas alertas recientes muestra el Tablero (el resto, en el Registro del sistema). */
export const ALERTAS_INICIO = 5;

const PERIODO = objeto({ desde: z.string().max(40), hasta: z.string().max(40), zona: z.string().max(64) });

/** Tipo de cambio de un mercado tal como lo ve el Tablero. */
export type CotizacionInicio =
  | { readonly mercado: string; readonly estado: 'vigente' | 'ultimo_verificado' | string; readonly par: string; readonly valor: number; readonly fecha: string; readonly fuente: string }
  | { readonly mercado: string; readonly estado: 'sin_cotizacion' };

/**
 * Alerta del sistema, sin datos de clientes ni el detalle técnico: tipo (`fallas_fuente`, `cotizacion_vieja`…), mercado y
 * fecha. El panel la traduce a palabras de usuaria.
 */
export interface AlertaInicio {
  readonly id: string;
  readonly tipo: string;
  readonly mercado: string;
  readonly fecha: string;
}

const fechaIso = (x: unknown): string => {
  if (typeof x === 'string') return x;
  const d = x as { toDate?: () => Date } | undefined;
  return typeof d?.toDate === 'function' ? d.toDate().toISOString() : '';
};

/** Proyección cerrada de una alerta: lista blanca de campos cortos. */
export function vistaAlerta(id: string, x: Record<string, unknown>): AlertaInicio {
  const texto = (k: string, max: number): string => (typeof x[k] === 'string' ? (x[k] as string).slice(0, max) : '');
  return { id: id.slice(0, 120), tipo: texto('tipo', 40) || 'sistema', mercado: texto('mercado', 2), fecha: fechaIso(x['creadaEn']) };
}

/** Acción de auditoría del inicio de sesión al panel (D9): sin IP ni dispositivo, solo quién y cuándo. */
export const ACCION_INICIO_SESION = 'panel.inicio-sesion';

/** Registros de inicio de sesión por persona y hora (más allá, el ingreso sigue pero no se vuelve a registrar). */
export const MAXIMO_INICIOS_SESION_POR_HORA = 6;
/** Un inicio de sesión se registra solo si el token nació hace menos de esto (ingreso real, no una sesión vieja). */
export const FRESCURA_INICIO_SESION_MS = 10 * 60_000;

/** Filas de auditoría que entran en la copia de seguridad (las más recientes; más allá, `recortado`). */
export const MAX_FILAS_RESPALDO_AUDITORIA = 20_000;
/**
 * El motivo es texto libre del personal: antes de salir del sistema en una planilla se recorta a 200 caracteres y se
 * enmascaran las secuencias que parecen teléfonos o documentos (7 o más dígitos) y los correos.
 */
export function motivoExportable(m: string): string {
  return m
    .slice(0, 200)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[correo]')
    .replace(/\d(?:[\s.-]?\d){6,}/g, '[número]');
}

/** Descargas de la copia de seguridad de auditoría por persona y hora. */
export const MAXIMO_RESPALDOS_POR_HORA = 5;
/** Diagnósticos de conciliación por comercio y hora (cada uno lee el kardex completo). */
export const MAXIMO_CONCILIACIONES_POR_HORA = 3;
/** Documentos que el diagnóstico lee como máximo por colección; más allá avisa que no revisó todo. */
export const MAX_DOCS_CONCILIACION = 5_000;
/** Diferencias que se devuelven como máximo (las primeras; el total sale aparte). */
export const MAX_DIFERENCIAS = 100;

/**
 * Colecciones del tenant que lee el diagnóstico y SOLO los campos que usa el conciliador (`select`): menos memoria y nada
 * de datos de clientes en la función (las ventas no traen `cliente`).
 */
const COLECCIONES_CONCILIACION: Readonly<Record<keyof DatosConciliacion, { readonly col: string; readonly campos: readonly string[] }>> = {
  ventas: { col: 'ventas', campos: ['estado', 'lineas', 'turnoId', 'moneda', 'pagos'] },
  anulaciones: { col: 'anulaciones', campos: ['turnoIdReembolso', 'moneda', 'reembolsos', 'creditoCancelado'] },
  operaciones: { col: 'operaciones', campos: ['tipo'] },
  movimientos: { col: 'movimientos', campos: ['operacionId', 'productoId', 'ubicacionId', 'delta'] },
  existencias: { col: 'existencias', campos: ['productoId', 'ubicacionId', 'cantidad'] },
  productos: { col: 'productos', campos: ['stockTotal'] },
  turnos: { col: 'turnos', campos: ['estado', 'totales'] },
  cobros: { col: 'cobros_credito', campos: ['turnoId', 'moneda', 'medio', 'monto'] },
  movimientosCaja: { col: 'movimientos_caja', campos: ['turnoId', 'moneda', 'tipo', 'monto'] },
};

/** Con acción y persona a la vez, cuántas entradas de esa acción se revisan para filtrar la persona. */
const VENTANA_AMBOS_FILTROS = 1000;

/** Tope de entradas por consulta del registro del sistema. */
export const MAX_ENTRADAS_REGISTRO = 200;

const datosDe = (d: { data(): unknown }): Record<string, unknown> => d.data() as Record<string, unknown>;

export const accionesSistema: TablaImplementaciones = {
  /**
   * Resumen del Tablero de inicio (sup, adm). Recibe el período ya resuelto por el panel; la zona se contrasta con la del
   * mercado principal del tenant (D7) y, si difiere, se rechaza: el servidor no cree a ciegas la zona del cliente.
   */
  resumenInicio: accion({
    esquema: objeto({ periodo: PERIODO }),
    ejecutar: async (c, d) => {
      const rango = validarRangoPeriodo(d.periodo);
      if (!rango.ok) throw new HttpsError('invalid-argument', 'El período no es válido.');
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      if (rango.valor.zona !== zonaPrincipal(comercial)) throw new HttpsError('invalid-argument', 'La zona horaria no es la del negocio. Recargue la página.');
      const modulos = await c.e.modulosDelTenant(c.tenantId);
      if (modulos === undefined) throw moduloApagado('Este negocio no está habilitado.');
      // El puerto pide solo lo que usa (colección, where, orderBy, limit, count, get); el tipo del Admin SDK lo cumple, pero sus
      // sobrecargas genéricas no calzan con una interfaz mínima, por eso la conversión.
      const db = c.e.firestore as unknown as FirestoreInicio;

      const cotizaciones = async (): Promise<CotizacionInicio[]> => {
        const salida: CotizacionInicio[] = [];
        for (const { id, tipoCambio } of comercial.mercados) {
          if (tipoCambio == null) continue;
          try {
            const k = await leerCotizacionDe(c.e.almacenCotizaciones, id, c.e.ahora(), { tenantId: c.tenantId, comercial });
            salida.push({ mercado: id, estado: k.estado, par: k.par, valor: k.valor, fecha: k.fecha, fuente: k.fuente });
          } catch (err) {
            if (!(err instanceof SinCotizacionUtilizable)) throw err;
            salida.push({ mercado: id, estado: 'sin_cotizacion' });
          }
        }
        return salida;
      };
      const alertas = async (): Promise<AlertaInicio[]> =>
        (await c.e.firestore.collection(ruta(c.tenantId, 'alertas')).orderBy('creadaEn', 'desc').limit(ALERTAS_INICIO).get()).docs.map((a) =>
          vistaAlerta(a.id, a.data()),
        );

      const [k, hosts, a, pendientes] = await Promise.all([
        cotizaciones(),
        hostsDelTenant(db, c.tenantId, process.env['GCLOUD_PROJECT'] ?? process.env['GOOGLE_CLOUD_PROJECT'] ?? ''),
        alertas(),
        contarPendientes(db, c.tenantId, [...modulos], rango.valor, (m, datos) => logger.warn(m, datos)),
      ]);
      return { cotizaciones: k, sitio: { hosts: [...hosts] }, alertas: a, pendientes };
    },
  }),

  /**
   * Alertas del sistema (sup, adm), de la más reciente a la más antigua. Movida desde consola (29/11/2026) para que un
   * comercio sin el módulo consola siga viéndolas. Ninguna pantalla la usaba; ahora devuelve la vista cerrada (tipo, mercado y
   * fecha), sin el detalle técnico.
   */
  alertas: accion({
    esquema: objeto({ limite: LIMITE.optional() }),
    ejecutar: async (c, d) => ({
      alertas: (await c.e.firestore.collection(ruta(c.tenantId, 'alertas')).orderBy('creadaEn', 'desc').limit(d.limite ?? 30).get()).docs.map((a) =>
        vistaAlerta(a.id, a.data()),
      ),
    }),
  }),

  /**
   * Auditoría del tenant (sup, adm), de la más reciente a la más antigua. Devuelve solo los campos de la vista (sin los
   * resúmenes antes/después). Rango por `en`. Con `accion` o con `uid` la consulta es EXACTA sobre los índices
   * auditoria(accion asc, en desc) y auditoria(uid asc, en desc); con los dos, exacta por acción y la persona se filtra en
   * una ventana de 1000. `truncado` avisa si hay más entradas. Movida desde consola (29/11/2026), mismo contrato.
   */
  auditoria: accion({
    esquema: objeto({ desde: MS.optional(), hasta: MS.optional(), accion: z.string().min(1).max(60).optional(), uid: UID.optional(), limite: z.number().int().min(1).max(MAX_ENTRADAS_REGISTRO).optional() }),
    ejecutar: async (c, d) => {
      validarRango(d.desde, d.hasta);
      const limite = d.limite ?? 100;
      // Con acción Y persona a la vez (contrato previo): consulta exacta por acción sobre su índice y la persona se
      // filtra sobre esa ventana de 1000; `truncado` avisa si la ventana no alcanzó.
      const ambos = d.accion !== undefined && d.uid !== undefined;
      let q = c.e.firestore.collection(ruta(c.tenantId, 'auditoria')) as FirebaseFirestore.Query;
      if (d.accion !== undefined) q = q.where('accion', '==', d.accion);
      else if (d.uid !== undefined) q = q.where('uid', '==', d.uid);
      if (d.desde !== undefined) q = q.where('en', '>=', new Date(d.desde));
      if (d.hasta !== undefined) q = q.where('en', '<=', new Date(d.hasta));
      const ventana = ambos ? VENTANA_AMBOS_FILTROS : limite + 1;
      const snap = await q.orderBy('en', 'desc').limit(ventana).get();
      const filtrados = ambos ? snap.docs.filter((e) => datosDe(e)['uid'] === d.uid) : snap.docs;
      const entradas = filtrados.slice(0, limite).map((e) => {
        const x = datosDe(e);
        return {
          id: e.id, fecha: fechaIso(x['en']), uid: x['uid'], rol: x['rol'], accion: x['accion'], ruta: x['ruta'],
          ...(typeof x['motivo'] === 'string' ? { motivo: x['motivo'] } : {}),
        };
      });
      return { entradas, truncado: filtrados.length > limite || (ambos && snap.docs.length >= VENTANA_AMBOS_FILTROS) };
    },
  }),

  /**
   * Deja en la auditoría el inicio de sesión al panel (D9, todos los roles): quién, con qué rol y cuándo (hora del
   * servidor). Sin IP, dispositivo ni correo. Lo llama el panel justo después de un ingreso con contraseña; es un dato
   * informativo (lo declara el cliente), no un control. Para que no se pueda inflar: solo cuenta si el token es de un
   * ingreso de hace menos de 10 minutos (`auth_time`) y a lo sumo 6 veces por persona y hora. Fuera de eso responde
   * `{ ok: true, registrado: false }` sin escribir: el ingreso de la persona nunca falla por esto.
   */
  registrarInicioSesion: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      if (c.rol === undefined) throw new HttpsError('permission-denied', 'No tiene permiso en este negocio.');
      const authTime = Number((c.sesion.claims as { auth_time?: unknown } | undefined)?.auth_time);
      if (!Number.isFinite(authTime) || c.e.ahora() - authTime * 1000 > FRESCURA_INICIO_SESION_MS) return { ok: true, registrado: false };
      const limite = (c.e as Partial<{ limiteInicioSesion: { intentar(clave: string, ahoraMs: number): Promise<{ permitido: boolean }> } }>).limiteInicioSesion;
      if (limite === undefined) throw new HttpsError('internal', 'Error interno.');
      if (!(await limite.intentar(`inicio-sesion:${c.tenantId}:${c.sesion.uid}`, c.e.ahora())).permitido) return { ok: true, registrado: false };
      const rol = c.rol;
      await c.e.db.runTransaction(async (tx) => {
        registrarAuditoria(tx, { tenantId: c.tenantId, uid: c.sesion.uid, rol, accion: ACCION_INICIO_SESION, ruta: 'panel' });
      });
      return { ok: true, registrado: true };
    },
  }),

  /**
   * Copia de seguridad completa (D8), parte de Central: la hoja «Auditoría» con la misma forma `{ hojas, recortado }` que
   * las exportaciones de los módulos (la pantalla que junta todas las hojas es de inventarios). Solo administrador, con
   * tope por hora y auditada. Lista blanca de campos, la misma del Registro del sistema: fecha, persona (uid), rol, acción,
   * ruta y motivo; nunca los resúmenes antes/después ni datos de clientes.
   */
  exportarRespaldo: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      if (c.rol !== 'adm') throw new HttpsError('permission-denied', 'Solo el administrador descarga la copia de seguridad.');
      const limite = (c.e as Partial<{ limiteRespaldo: { intentar(clave: string, ahoraMs: number): Promise<{ permitido: boolean; reintentarEnSeg?: number }> } }>).limiteRespaldo;
      if (limite === undefined) throw new HttpsError('internal', 'Error interno.');
      const r = await limite.intentar(`respaldo-auditoria:${c.tenantId}:${c.sesion.uid}`, c.e.ahora());
      if (!r.permitido) throw new HttpsError('resource-exhausted', 'Ya descargó la copia de seguridad varias veces en esta hora. Intente más tarde.', { codigo: 'limite-respaldo', reintentarEnSeg: r.reintentarEnSeg });
      // Solo los campos de la lista blanca: los resúmenes antes/después ni siquiera se leen (memoria y privacidad).
      const snap = await c.e.firestore.collection(ruta(c.tenantId, 'auditoria')).select('en', 'uid', 'rol', 'accion', 'ruta', 'motivo')
        .orderBy('en', 'desc').limit(MAX_FILAS_RESPALDO_AUDITORIA + 1).get();
      const recortado = snap.docs.length > MAX_FILAS_RESPALDO_AUDITORIA;
      const texto = (x: unknown): string => (typeof x === 'string' ? x : '');
      const filas = snap.docs.slice(0, MAX_FILAS_RESPALDO_AUDITORIA).map((e) => {
        const x = datosDe(e);
        return [fechaIso(x['en']), texto(x['uid']), texto(x['rol']), texto(x['accion']), texto(x['ruta']), motivoExportable(texto(x['motivo']))];
      });
      await c.e.db.runTransaction(async (tx) => {
        registrarAuditoria(tx, { tenantId: c.tenantId, uid: c.sesion.uid, rol: 'adm', accion: 'sistema.respaldo-auditoria', ruta: 'auditoria', resumenDespues: { filas: filas.length, recortado } });
      });
      return { hojas: [{ nombre: 'Auditoría', filas: [['Fecha', 'Persona (id)', 'Rol', 'Acción', 'Ruta', 'Motivo'], ...filas] }], recortado };
    },
  }),
  /**
   * Diagnóstico de conciliación en vivo (PR-13, solo administrador): corre las invariantes I1-I4 del coordinador sobre los
   * datos del negocio y devuelve las diferencias en palabras de usuaria (ids, nunca datos de clientes). Lee el kardex
   * completo, colección por colección (no en paralelo) y solo los campos que usa: a lo sumo 5 000 documentos por
   * colección y 3 veces por hora y comercio. Si alguna colección tiene más, NO concilia (con datos cortados saldrían
   * diferencias que no existen): responde `completo: false` sin diferencias.
   */
  conciliar: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      const limite = (c.e as Partial<{ limiteConciliar: { intentar(clave: string, ahoraMs: number): Promise<{ permitido: boolean; reintentarEnSeg?: number }> } }>).limiteConciliar;
      if (limite === undefined) throw new HttpsError('internal', 'Error interno.');
      const r = await limite.intentar(`conciliar:${c.tenantId}`, c.e.ahora());
      if (!r.permitido) throw new HttpsError('resource-exhausted', 'Ya se revisó varias veces en esta hora. Intente más tarde.', { codigo: 'limite-conciliar', reintentarEnSeg: r.reintentarEnSeg });
      const datos: Partial<Record<keyof DatosConciliacion, DocConciliacion[]>> = {};
      for (const [k, { col, campos }] of Object.entries(COLECCIONES_CONCILIACION) as [keyof DatosConciliacion, { col: string; campos: readonly string[] }][]) {
        const snap = await c.e.firestore.collection(ruta(c.tenantId, col)).select(...campos).limit(MAX_DOCS_CONCILIACION + 1).get();
        if (snap.docs.length > MAX_DOCS_CONCILIACION) {
          return { completo: false, total: 0, diferencias: [], revisados: { ventas: 0, turnos: 0, movimientos: 0, productos: 0 } };
        }
        datos[k] = snap.docs.map((d) => ({ id: d.id, datos: datosDe(d) }));
      }
      const completos = datos as DatosConciliacion;
      const diferencias = conciliar(completos);
      return {
        completo: true,
        total: diferencias.length,
        diferencias: diferencias.slice(0, MAX_DIFERENCIAS),
        revisados: { ventas: completos.ventas.length, turnos: completos.turnos.length, movimientos: completos.movimientos.length, productos: completos.productos.length },
      };
    },
  }),
};
