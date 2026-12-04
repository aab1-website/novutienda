// Callable `pos`: turno, venta, aprobaciones, anulaciones, caja, créditos, cierre y configuración, más las
// lecturas del vendedor «solo lo mío» y la supervisión en vivo de `sup`/`adm`.
import { logger } from 'firebase-functions';
import { HttpsError } from 'firebase-functions/v2/https';
import { AggregateField, FieldPath } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  abrirTurno, anularDeposito, anularMulta, imponerMulta, pagarMulta, leerMulta, reporteMultas, csvReporteMultas, ESTADOS_MULTA, armarRespaldoPos, guardarTiposCaja, leerTiposCaja, registrarDeposito, MAX_DOCS_RESPALDO, aprobarAnulacion, rechazarAnulacion, cancelarCarrito, crearCarrito, guardarCarrito, FILAS_POR_PAGINA, filaTurno, leerAnulacion, leerCarrito, leerCarritosAbiertos, MAX_DOCS_RESUMEN, misCarritos, paginar, resumirTurnoAgregado, resumirCarrito, cerrarTurno, cerrarTurnoForzado, cobrarCredito, confirmarVenta, csvMovimientosCaja, csvVentas, MAX_FILAS_CSV, recortarExportacion,
  guardarConfigPos, leerAnulacionPeriodo, leerCobroCredito, leerConfigPos, leerMovimientoCaja, leerTurno, leerVenta, MAX_DOCS_PERIODO, resumirPeriodo, proyectarTurno, registrarMovimientoCaja, resolverAprobacion, solicitarAnulacion, solicitarAprobacion,
  AGRUPACIONES_REPORTE, csvReporteAgrupado, csvReporteAnulaciones, csvReporteCaja, csvReporteCierres, csvReporteCreditos, csvReporteDescuentos, leerAnulacionDetalle, leerCreditoReporte, leerTurnoCerrado,
  reporteAgrupado, reporteAnulaciones, reporteCaja, reporteCierres, reporteCreditos, reporteDescuentos, reporteMargen, csvReporteMargen,
  type AgregadoVentasMoneda, type AgrupacionReporte, type CatalogoReporte, type CostoVenta, type Carrito, type CobroCreditoEntrada, type EntradaResumenPeriodo, type EstadoMulta, type MovimientoCaja, type MultaEntrada, type MovimientoCajaEntrada, type SolicitudAprobacion, type VentaPos,
} from '@novutienda/pos';
import { leerCotizacionDe, mercadosDe, monedaCostoDe, registrarAuditoria, validarRangoPeriodo, zonaPrincipal, SinCotizacionUtilizable, tieneTipoCambio, type CopiaCotizacion, type LimiteTasa } from '@novutienda/nucleo';
import { crearLimiteTasa } from '../../../conectores/firebase/index.js';
import { MAX_IDS_REPORTE } from '../../../coordinador/index.js';
import { accion, actorPos, type Contexto, type TablaImplementaciones } from './marco.js';
import { LIMITE, MS, OBJETO, UID, UUID, VACIO, objeto, validarRango, TEXTO } from './comunes.js';


const ruta = (t: string, col: string, id?: string): string => `tenants/${t}/${col}${id === undefined ? '' : `/${id}`}`;
const datosDe = (d: { data(): unknown }): Record<string, unknown> => d.data() as Record<string, unknown>;

/** Período `{ desde, hasta, zona }`: la forma la fija el esquema estricto; el contenido lo valida el núcleo en `validarPeriodo`. */
const ISO = z.string().max(40);
const ZONA = z.string().max(64);
const PERIODO = { desde: ISO, hasta: ISO, zona: ZONA };
const ENUM_AGRUPACION = z.enum(AGRUPACIONES_REPORTE as unknown as [AgrupacionReporte, ...AgrupacionReporte[]]);

/**
 * Valida el período `[desde, hasta)` con el núcleo (instantes ISO en UTC, desde < hasta, tope de días, zona IANA) y contrasta la
 * zona con la del mercado principal del negocio. Compartido por el resumen y todos los reportes.
 */
async function validarPeriodo(c: Contexto, d: { desde: string; hasta: string; zona: string }): Promise<{ desdeMs: number; hastaMs: number; monedas: readonly string[] }> {
  const rango = validarRangoPeriodo({ desde: d.desde, hasta: d.hasta, zona: d.zona });
  if (!rango.ok) throw new HttpsError('invalid-argument', rango.error);
  const comercial = await c.e.comercialDelTenant(c.tenantId);
  const zonaDelNegocio = zonaPrincipal(comercial);
  if (zonaDelNegocio !== undefined && rango.valor.zona !== zonaDelNegocio) throw new HttpsError('invalid-argument', 'La zona horaria del período no coincide con la del negocio.');
  return { desdeMs: rango.valor.desdeMs, hastaMs: rango.valor.hastaMs, monedas: comercial.monedas };
}

/** Una colección del período con un rango sobre un solo campo (sin índices compuestos), hasta `MAX_DOCS_PERIODO`. */
async function leerColeccionPeriodo(c: Contexto, col: string, campo: string, desdeMs: number, hastaMs: number): Promise<{ docs: Record<string, unknown>[]; truncado: boolean }> {
  const snap = await c.e.firestore.collection(ruta(c.tenantId, col)).where(campo, '>=', desdeMs).where(campo, '<', hastaMs).orderBy(campo, 'asc').limit(MAX_DOCS_PERIODO + 1).get();
  return { docs: snap.docs.slice(0, MAX_DOCS_PERIODO).map(datosDe), truncado: snap.size > MAX_DOCS_PERIODO };
}

/** Los documentos del período que alimentan `resumirPeriodo` y todos los reportes (mismas lecturas, mismas definiciones). */
async function leerPeriodo(c: Contexto, desdeMs: number, hastaMs: number, monedas: readonly string[]): Promise<EntradaResumenPeriodo> {
  const [creadas, anuladas, anulaciones, cobros, movimientos] = await Promise.all([
    leerColeccionPeriodo(c, 'ventas', 'creadoEnMs', desdeMs, hastaMs), leerColeccionPeriodo(c, 'ventas', 'anuladaEnMs', desdeMs, hastaMs),
    leerColeccionPeriodo(c, 'anulaciones', 'creadoEnMs', desdeMs, hastaMs), leerColeccionPeriodo(c, 'cobros_credito', 'creadoEnMs', desdeMs, hastaMs),
    leerColeccionPeriodo(c, 'movimientos_caja', 'creadoEnMs', desdeMs, hastaMs),
  ]);
  return {
    ventasCreadas: creadas.docs.map((x) => leerVenta(x)),
    ventasAnuladas: anuladas.docs.map((x) => leerVenta(x)),
    anulaciones: anulaciones.docs.map((x) => leerAnulacionPeriodo(x)),
    cobros: cobros.docs.map((x) => leerCobroCredito(x)),
    movimientos: movimientos.docs.map((x) => leerMovimientoCaja(x)),
    truncado: creadas.truncado || anuladas.truncado || anulaciones.truncado || cobros.truncado || movimientos.truncado,
    declaradas: monedas,
  };
}

/** Turnos cerrados en el período (`cerradoEnMs` en `[desde, hasta)`), hasta `MAX_DOCS_PERIODO`. */
async function leerCierresPeriodo(c: Contexto, desdeMs: number, hastaMs: number, monedas: readonly string[]): Promise<{ turnos: ReturnType<typeof leerTurnoCerrado>[]; truncado: boolean }> {
  const { docs, truncado } = await leerColeccionPeriodo(c, 'turnos', 'cerradoEnMs', desdeMs, hastaMs);
  return { turnos: docs.map((x) => leerTurnoCerrado(x, monedas)), truncado };
}

/** Créditos pendientes: `estado == pendiente` ordenado por `creadoEnMs` (índice existente), hasta `MAX_FILAS_CSV`; `truncado` si hay más. */
async function leerCreditosPendientes(c: Contexto): Promise<{ creditos: ReturnType<typeof leerCreditoReporte>[]; truncado: boolean }> {
  const snap = await c.e.firestore.collection(ruta(c.tenantId, 'creditos')).where('estado', '==', 'pendiente').orderBy('creadoEnMs', 'desc').limit(MAX_FILAS_CSV + 1).get();
  return { creditos: snap.docs.slice(0, MAX_FILAS_CSV).map((x) => leerCreditoReporte(datosDe(x))), truncado: snap.size > MAX_FILAS_CSV };
}

/** Partes de a lo sumo `n` elementos (el puerto del coordinador rechaza más de `MAX_IDS_REPORTE` ids por llamada). */
function enTandas<T>(xs: readonly T[], n: number): T[][] {
  const salida: T[][] = [];
  for (let i = 0; i < xs.length; i += n) salida.push(xs.slice(i, i + n));
  return salida;
}

/** Catálogo VIGENTE (categoría y marca de hoy) de los productos de las ventas del período, pedido por tandas al puerto del coordinador. */
async function catalogoDeVentas(c: Contexto, entrada: EntradaResumenPeriodo): Promise<CatalogoReporte> {
  const ids = new Set<string>();
  for (const v of [...entrada.ventasCreadas, ...entrada.ventasAnuladas]) for (const l of v.lineas) if (l.productoId !== '') ids.add(l.productoId);
  const catalogo: Record<string, { categoria: string | null; marca: string | null }> = {};
  for (const tanda of enTandas([...ids], MAX_IDS_REPORTE)) Object.assign(catalogo, await c.e.reportesPos.datosReporteProductos(c.tenantId, tanda));
  return catalogo;
}

/** Costo de lo vendido de las ventas del período (creadas y anuladas, únicas), pedido por tandas al puerto del coordinador. */
async function costosDeVentas(c: Contexto, entrada: EntradaResumenPeriodo): Promise<Record<string, CostoVenta>> {
  const ids = [...new Set([...entrada.ventasCreadas, ...entrada.ventasAnuladas].map((v) => v.ventaId))];
  const costos: Record<string, CostoVenta> = {};
  for (const tanda of enTandas(ids, MAX_IDS_REPORTE)) Object.assign(costos, await c.e.reportesPos.costoDeOperaciones(c.tenantId, tanda));
  return costos;
}

/**
 * Cada reporte lee solo lo que necesita y devuelve `{ ...reporte, truncado }`. Los de ventas por categoría y marca piden el
 * catálogo vigente al puerto del coordinador (la línea de venta no guarda ni categoría ni marca).
 */
async function armarReporte(c: Contexto, desdeMs: number, hastaMs: number, monedas: readonly string[], tipo: 'ventas' | 'anulaciones' | 'descuentos' | 'cierres' | 'caja' | 'creditos' | 'multas' | 'margen', agrupacion?: AgrupacionReporte): Promise<{ reporte: Record<string, unknown>; csv: () => string; truncado: boolean }> {
  switch (tipo) {
    case 'ventas': {
      const entrada = await leerPeriodo(c, desdeMs, hastaMs, monedas);
      const catalogo = agrupacion === 'categoria' || agrupacion === 'marca' ? await catalogoDeVentas(c, entrada) : undefined;
      const r = reporteAgrupado(entrada, agrupacion ?? 'moneda', catalogo);
      return { reporte: { ...r, resumen: resumirPeriodo(entrada) }, csv: () => csvReporteAgrupado(r), truncado: entrada.truncado };
    }
    case 'margen': {
      // Solo el administrador: revela el costo de la mercadería. La acción y el CSV lo exigen antes de leer nada.
      const entrada = await leerPeriodo(c, desdeMs, hastaMs, monedas);
      const r = reporteMargen(entrada, await costosDeVentas(c, entrada), monedaCostoDe(await c.e.comercialDelTenant(c.tenantId)));
      return { reporte: { ...r }, csv: () => csvReporteMargen(r), truncado: entrada.truncado };
    }
    case 'anulaciones': {
      const [an, ventas] = await Promise.all([leerColeccionPeriodo(c, 'anulaciones', 'creadoEnMs', desdeMs, hastaMs), leerColeccionPeriodo(c, 'ventas', 'anuladaEnMs', desdeMs, hastaMs)]);
      const r = reporteAnulaciones({ anulaciones: an.docs.map((x) => leerAnulacionDetalle(x)), ventasAnuladas: ventas.docs.map((x) => leerVenta(x)), declaradas: monedas });
      return { reporte: { ...r }, csv: () => csvReporteAnulaciones(r), truncado: an.truncado || ventas.truncado };
    }
    case 'descuentos': {
      const ventas = await leerColeccionPeriodo(c, 'ventas', 'creadoEnMs', desdeMs, hastaMs);
      const r = reporteDescuentos(ventas.docs.map((x) => leerVenta(x)), monedas);
      return { reporte: { ...r }, csv: () => csvReporteDescuentos(r), truncado: ventas.truncado };
    }
    case 'cierres': {
      const { turnos, truncado } = await leerCierresPeriodo(c, desdeMs, hastaMs, monedas);
      const r = reporteCierres(turnos, monedas);
      return { reporte: { ...r }, csv: () => csvReporteCierres(r), truncado };
    }
    case 'caja': {
      const [cobros, movs] = await Promise.all([leerColeccionPeriodo(c, 'cobros_credito', 'creadoEnMs', desdeMs, hastaMs), leerColeccionPeriodo(c, 'movimientos_caja', 'creadoEnMs', desdeMs, hastaMs)]);
      const r = reporteCaja({ movimientos: movs.docs.map((x) => leerMovimientoCaja(x)), cobros: cobros.docs.map((x) => leerCobroCredito(x)), declaradas: monedas });
      return { reporte: { ...r }, csv: () => csvReporteCaja(r), truncado: cobros.truncado || movs.truncado };
    }
    case 'creditos': {
      const { creditos, truncado } = await leerCreditosPendientes(c);
      const r = reporteCreditos(creditos, c.e.ahora(), monedas);
      return { reporte: { ...r }, csv: () => csvReporteCreditos(r), truncado };
    }
    case 'multas': {
      // Por fecha de imposición (`creadoEnMs`), con el estado vigente de cada multa.
      const { docs, truncado } = await leerColeccionPeriodo(c, 'multas', 'creadoEnMs', desdeMs, hastaMs);
      // El supervisor solo ve las multas de vendedores; las de supervisores, el administrador (el multado las ve por `misMultas`).
      const r = reporteMultas(docs.map((x) => leerMulta(x)).filter((m) => visibleParaRol(m, c.rol)), monedas);
      return { reporte: { ...r }, csv: () => csvReporteMultas(r), truncado };
    }
  }
}

export const MAXIMO_RESPALDOS_POS_POR_HORA = 5;
const VENTANA_RESPALDO_MS = 3_600_000;
const limitesRespaldo = new WeakMap<object, LimiteTasa>();

/** Tope de respaldos: 5 por hora por usuario de cada comercio (clave `respaldo-pos:{tenant}:{uid}`), en Firestore y global entre instancias. Misma regla que la descarga total de Inventarios. */
async function limitarRespaldo(c: Contexto): Promise<void> {
  let limite = limitesRespaldo.get(c.e.firestore);
  if (limite === undefined) {
    limite = crearLimiteTasa(c.e.firestore, { maximo: MAXIMO_RESPALDOS_POS_POR_HORA, ventanaMs: VENTANA_RESPALDO_MS, sal: 'respaldo-pos-v1' });
    limitesRespaldo.set(c.e.firestore, limite);
  }
  const r = await limite.intentar(`respaldo-pos:${c.tenantId}:${c.sesion.uid}`, c.e.ahora());
  if (!r.permitido) {
    logger.warn('respaldo de ventas limitado', { alerta: 'respaldo-pos', tenantId: c.tenantId });
    throw new HttpsError('resource-exhausted', 'Ya descargó el respaldo de ventas y caja varias veces en esta hora. Intente de nuevo en unos minutos.', { codigo: 'limite-respaldo-pos', reintentarEnSeg: r.reintentarEnSeg });
  }
}

const MAX_MIS_MULTAS = 500;
/** Documentos que `multas` revisa en memoria para un supervisor (filtra por `vendedorRol` sin un índice más). */
const MAX_ESCANEO_MULTAS = 1000;
/** Defensa en profundidad: el manifiesto ya limita `reporteMargen` a `adm`, pero el CSV de `exportarReporteCsv` lo comparte con `sup`. */
function exigirAdministrador(c: Contexto): void {
  if (c.rol !== 'adm') throw new HttpsError('permission-denied', 'Solo el administrador ve el margen y la utilidad.');
}
/** El administrador ve todas las multas; el supervisor, solo las de vendedores. */
const visibleParaRol = (m: { readonly vendedorRol: string }, rol: string | undefined): boolean => rol === 'adm' || m.vendedorRol === 'caj';

export const accionesPos: TablaImplementaciones = {
  // ---- Turno ------------------------------------------------------------------------------------------------
  abrirTurno: accion({
    esquema: objeto({ turnoId: UUID, apertura: OBJETO }),
    ejecutar: async (c, d) => abrirTurno(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.turnoId, d.apertura),
  }),
  cerrarTurno: accion({
    esquema: objeto({ turnoId: UUID, contado: OBJETO }),
    ejecutar: async (c, d) => cerrarTurno(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.turnoId, d.contado),
  }),
  cerrarTurnoForzado: accion({
    esquema: objeto({ turnoId: UUID, contado: OBJETO, motivo: TEXTO(200) }),
    ejecutar: async (c, d) => cerrarTurnoForzado(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.turnoId, d.contado, d.motivo),
  }),

  // ---- Venta ------------------------------------------------------------------------------------------------
  confirmarVenta: accion({
    maxCaracteres: 128_000,
    esquema: objeto({
      requestId: UUID,
      carrito: OBJETO,
      pagos: z.array(OBJETO).min(1).max(10),
      aprobacionId: UUID.optional(),
      aprobacionCreditoId: UUID.optional(),
      // Cobro de un carrito guardado: los dos campos van juntos.
      carritoId: UUID.optional(),
      carritoVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
    }).refine((d) => (d.carritoId === undefined) === (d.carritoVersion === undefined), 'carritoId y carritoVersion van juntos'),
    ejecutar: async (c, d) =>
      confirmarVenta(
        await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.requestId, d.carrito as unknown as Carrito, d.pagos, d.aprobacionId, d.aprobacionCreditoId,
        d.carritoId !== undefined && d.carritoVersion !== undefined ? { carritoId: d.carritoId, carritoVersion: d.carritoVersion } : undefined,
      ),
  }),

  // ---- Carritos guardados (en espera) --------------------------------------------------------------------------
  crearCarrito: accion({
    esquema: objeto({ carritoId: UUID, etiqueta: TEXTO(40).optional() }),
    ejecutar: async (c, d) => ({ carrito: await crearCarrito(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.carritoId, d.etiqueta) }),
  }),
  guardarCarrito: accion({
    maxCaracteres: 64_000,
    esquema: objeto({ carritoId: UUID, version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contenido: OBJETO.optional(), etiqueta: TEXTO(40).optional() }),
    ejecutar: async (c, d) =>
      ({ carrito: await guardarCarrito(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.carritoId, d.version, { contenido: d.contenido, etiqueta: d.etiqueta }) }),
  }),
  cancelarCarrito: accion({
    esquema: objeto({ carritoId: UUID, motivo: TEXTO(200) }),
    ejecutar: async (c, d) => ({ carrito: await cancelarCarrito(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.carritoId, d.motivo) }),
  }),
  /** Carritos abiertos del turno propio, con su contenido. */
  misCarritos: accion({
    esquema: VACIO,
    ejecutar: async (c) => misCarritos(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c)),
  }),

  // ---- Aprobaciones y anulaciones --------------------------------------------------------------------------
  solicitarAprobacion: accion({
    esquema: objeto({ aprobacionId: UUID, solicitud: OBJETO }),
    ejecutar: async (c, d) => solicitarAprobacion(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.aprobacionId, d.solicitud as unknown as SolicitudAprobacion),
  }),
  resolverAprobacion: accion({
    esquema: objeto({ aprobacionId: UUID, decision: z.enum(['aprobar', 'rechazar']), motivo: z.string().max(200).optional() }),
    ejecutar: async (c, d) => resolverAprobacion(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.aprobacionId, d.decision, d.motivo),
  }),
  solicitarAnulacion: accion({
    esquema: objeto({ ventaId: UUID, motivo: TEXTO(200) }),
    ejecutar: async (c, d) => solicitarAnulacion(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.ventaId, d.motivo),
  }),
  aprobarAnulacion: accion({
    esquema: objeto({ ventaId: UUID, motivo: TEXTO(200) }),
    ejecutar: async (c, d) => aprobarAnulacion(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.ventaId, d.motivo),
  }),
  rechazarAnulacion: accion({
    esquema: objeto({ ventaId: UUID, motivo: TEXTO(200) }),
    ejecutar: async (c, d) => rechazarAnulacion(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.ventaId, d.motivo),
  }),

  // ---- Caja y créditos --------------------------------------------------------------------------------------
  // El tipo es obligatorio en el borde (el módulo lo deja opcional para leer documentos anteriores).
  registrarMovimientoCaja: accion({
    esquema: objeto({
      requestId: UUID,
      movimiento: objeto({ tipo: z.enum(['ingreso', 'egreso']), moneda: z.string().max(10), monto: z.number(), motivo: z.string().max(400), comprobante: z.string().max(200).optional(), categoriaId: z.string().min(1).max(40) }),
    }),
    ejecutar: async (c, d) =>
      registrarMovimientoCaja(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.requestId, d.movimiento as unknown as MovimientoCajaEntrada),
  }),
  /** Depósito en banco del turno abierto: banco y comprobante obligatorios. Idempotente por `requestId`. */
  registrarDeposito: accion({
    esquema: objeto({ requestId: UUID, deposito: objeto({ moneda: z.string().max(10), monto: z.number(), banco: z.string().max(100), comprobante: z.string().max(200), nota: z.string().max(400).optional() }) }),
    ejecutar: async (c, d) => registrarDeposito(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.requestId, d.deposito),
  }),
  /** Anula un depósito (`sup`/`adm`, nunca quien lo registró): contramovimiento si su turno sigue abierto; si ya cerró, solo lo marca. */
  anularDeposito: accion({
    esquema: objeto({ requestId: UUID, depositoId: UUID, motivo: TEXTO(200) }),
    ejecutar: async (c, d) => anularDeposito(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.requestId, d.depositoId, d.motivo),
  }),
  // ---- Multas -----------------------------------------------------------------------------------------------
  /** Impone una multa (`sup` a vendedores; `adm` a vendedores y supervisores). Rige al imponerse; no toca ninguna caja. Idempotente por `requestId`. */
  imponerMulta: accion({
    esquema: objeto({ requestId: UUID, multa: objeto({ vendedorUid: UID, moneda: z.string().max(10), monto: z.number(), motivo: z.string().max(400) }) }),
    ejecutar: async (c, d) => imponerMulta(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.requestId, d.multa as MultaEntrada),
  }),
  /** Cobra la multa entera en efectivo y en su moneda, como ingreso del turno abierto. El vendedor solo paga la suya. */
  pagarMulta: accion({
    esquema: objeto({ requestId: UUID, multaId: UUID }),
    ejecutar: async (c, d) => pagarMulta(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.requestId, d.multaId),
  }),
  /** Anula una multa pendiente, con motivo: solo quien la impuso o un administrador; nunca el multado. */
  anularMulta: accion({
    esquema: objeto({ multaId: UUID, motivo: TEXTO(400) }),
    ejecutar: async (c, d) => anularMulta(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.multaId, d.motivo),
  }),
  cobrarCredito: accion({
    esquema: objeto({ requestId: UUID, ventaId: UUID, cobro: OBJETO }),
    ejecutar: async (c, d) => cobrarCredito(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.requestId, d.ventaId, d.cobro as unknown as CobroCreditoEntrada),
  }),

  // ---- Configuración ----------------------------------------------------------------------------------------
  leerConfig: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      return { config: await c.e.db.runTransaction((tx) => leerConfigPos(tx, c.tenantId, comercial)) };
    },
  }),
  guardarConfig: accion({
    esquema: objeto({ config: OBJETO }),
    ejecutar: async (c, d) => ({ config: await guardarConfigPos(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d.config) }),
  }),

  /** Tipos de ingreso y de egreso (`pos_config/tipos_caja`), con los del sistema marcados `sistema: true`. */
  leerTiposCaja: accion({
    esquema: VACIO,
    ejecutar: async (c) => leerTiposCaja(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c)),
  }),
  /** Solo `adm`. `topeMulta` (moneda → centavos) fija lo máximo que un supervisor puede imponer; sin la clave se conserva el anterior. */
  guardarTiposCaja: accion({
    esquema: objeto({ egreso: z.array(OBJETO).max(60), ingreso: z.array(OBJETO).max(60), topeMulta: z.record(z.string().max(10), z.number()).optional() }),
    ejecutar: async (c, d) => guardarTiposCaja(await c.e.depsPos(c.tenantId), c.tenantId, actorPos(c), d),
  }),

  // ---- Lecturas «solo lo mío» -------------------------------------------------------------------------------
  /** Turno abierto. El vendedor ve el suyo; si la caja la tiene otro, solo se le dice que está ocupada. */
  miTurno: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      const activo = (await c.e.firestore.doc(ruta(c.tenantId, 'pos_config', 'turno_activo')).get()).data();
      if (activo === undefined) return { turno: null, cajaOcupada: false };
      const turno = (await c.e.firestore.doc(ruta(c.tenantId, 'turnos', String(activo['turnoId']))).get()).data();
      if (turno === undefined) return { turno: null, cajaOcupada: false };
      if (c.rol === 'caj' && turno['cajeroUid'] !== c.sesion.uid) return { turno: null, cajaOcupada: true };
      const { monedas } = await c.e.comercialDelTenant(c.tenantId);
      // Lectura validada: una clave que no sea una moneda ISO de tres letras nunca llega a la respuesta.
      const valido = leerTurno(turno, monedas);
      return { turno: { ...turno, apertura: valido.apertura, totales: valido.totales }, cajaOcupada: false, proyeccion: proyectarTurno(valido, monedas) };
    },
  }),
  /**
   * Ventas: el vendedor solo las suyas; `sup`/`adm` todas (o solo las suyas con `soloMias`). Paginadas por cursor
   * `despuesDe {creadoEnMs, ventaId}`: la respuesta trae `siguiente` (o `null` si no hay más).
   * Índices: los de `ventas` ya existentes (cajeroUid/turnoId + creadoEnMs desc); el cursor usa el orden implícito por id.
   */
  misVentas: accion({
    esquema: objeto({
      turnoId: UUID.optional(), desde: MS.optional(), hasta: MS.optional(), limite: LIMITE.optional(), soloMias: z.boolean().optional(),
      despuesDe: objeto({ creadoEnMs: MS, ventaId: UUID }).optional(),
    }),
    ejecutar: async (c, d) => {
      validarRango(d.desde, d.hasta);
      const limite = d.limite ?? FILAS_POR_PAGINA;
      let q = c.e.firestore.collection(ruta(c.tenantId, 'ventas')).orderBy('creadoEnMs', 'desc').orderBy(FieldPath.documentId(), 'desc');
      if (c.rol === 'caj' || d.soloMias === true) q = q.where('cajeroUid', '==', c.sesion.uid);
      if (d.turnoId !== undefined) q = q.where('turnoId', '==', d.turnoId);
      if (d.desde !== undefined) q = q.where('creadoEnMs', '>=', d.desde);
      if (d.hasta !== undefined) q = q.where('creadoEnMs', '<=', d.hasta);
      if (d.despuesDe !== undefined) q = q.startAfter(d.despuesDe.creadoEnMs, d.despuesDe.ventaId);
      const snap = await q.limit(limite + 1).get();
      const { filas, siguiente } = paginar(snap.docs.map(datosDe), limite, (v) => ({ creadoEnMs: Number(v['creadoEnMs']), ventaId: String(v['ventaId']) }));
      return { ventas: filas, siguiente };
    },
  }),
  /**
   * Resumen de un turno (en vivo si está abierto). Sin `turnoId`, el turno abierto; si no hay, `{ resumen: null }`.
   * El vendedor solo pide los suyos; con `cajeroUid` (sup/adm), solo si el turno es de ese cajero. Las ventas se cuentan y suman con agregaciones de Firestore (no se leen documentos), por moneda;
   * las anulaciones (`turnoIdReembolso ==`) se leen, hasta `MAX_DOCS_RESUMEN`, con `truncado`.
   * Índices (ventas): ver docs/produccion/funciones.md.
   */
  resumenTurno: accion({
    esquema: objeto({ turnoId: UUID.optional(), cajeroUid: UID.optional() }),
    ejecutar: async (c, d) => {
      let turnoId = d.turnoId;
      if (turnoId === undefined) {
        const activo = (await c.e.firestore.doc(ruta(c.tenantId, 'pos_config', 'turno_activo')).get()).data();
        if (activo === undefined) return { resumen: null };
        turnoId = String(activo['turnoId']);
      }
      const doc = (await c.e.firestore.doc(ruta(c.tenantId, 'turnos', turnoId)).get()).data();
      if (doc === undefined) {
        if (d.turnoId === undefined) return { resumen: null };
        throw new HttpsError('not-found', 'El turno no existe.');
      }
      // `cajeroUid`: «Mi reporte» de sup/adm pide solo lo propio; un turno de otro cajero se trata como el ajeno del vendedor.
      if ((c.rol === 'caj' && doc['cajeroUid'] !== c.sesion.uid) || (d.cajeroUid !== undefined && doc['cajeroUid'] !== d.cajeroUid)) {
        if (d.turnoId === undefined) return { resumen: null };
        throw new HttpsError('permission-denied', 'Solo puede ver sus propios turnos.');
      }
      const { monedas } = await c.e.comercialDelTenant(c.tenantId);
      const turno = leerTurno(doc, monedas);
      const ventasDe = c.e.firestore.collection(ruta(c.tenantId, 'ventas')).where('turnoId', '==', turnoId);
      // Ventas por agregación (sin leer documentos): una consulta por moneda y estado. Las monedas posibles son las del comercio y las del turno.
      const monedasTurno = [...new Set([...monedas, ...Object.keys(turno.totales)])];
      const [agregados, an] = await Promise.all([
        Promise.all(monedasTurno.map(async (m): Promise<[string, AgregadoVentasMoneda]> => {
          const deMoneda = ventasDe.where('moneda', '==', m);
          const [conf, desc, anul] = await Promise.all([
            deMoneda.where('estado', '==', 'confirmada').aggregate({ n: AggregateField.count(), subtotal: AggregateField.sum('subtotal'), total: AggregateField.sum('total') }).get(),
            deMoneda.where('estado', '==', 'confirmada').where('descuento.monto', '>', 0).aggregate({ n: AggregateField.count() }).get(),
            deMoneda.where('estado', '==', 'anulada').aggregate({ n: AggregateField.count(), total: AggregateField.sum('total') }).get(),
          ]);
          const k = conf.data();
          const x = anul.data();
          return [m, { confirmadas: { cantidad: k.n, subtotal: k.subtotal, total: k.total }, conDescuento: desc.data().n, anuladas: { cantidad: x.n, total: x.total } }];
        })),
        c.e.firestore.collection(ruta(c.tenantId, 'anulaciones')).where('turnoIdReembolso', '==', turnoId).limit(MAX_DOCS_RESUMEN + 1).get(),
      ]);
      const truncado = an.size > MAX_DOCS_RESUMEN;
      const anulaciones = an.docs.slice(0, MAX_DOCS_RESUMEN).map((x) => leerAnulacion(datosDe(x)));
      return { resumen: resumirTurnoAgregado(turno, Object.fromEntries(agregados), anulaciones, truncado, monedas) };
    },
  }),
  /**
   * Turnos del vendedor con sus totales (`sup`/`adm`: todos, o los de `cajeroUid`), del más reciente al más antiguo, paginados por cursor
   * `despuesDe {abiertoEnMs, turnoId}`; la respuesta trae `siguiente` (o `null`). Índice nuevo: `turnos(cajeroUid ASC, abiertoEnMs DESC)`.
   */
  misTurnos: accion({
    esquema: objeto({
      desde: MS.optional(), hasta: MS.optional(), limite: z.number().int().min(1).max(FILAS_POR_PAGINA).optional(), cajeroUid: UID.optional(),
      despuesDe: objeto({ abiertoEnMs: MS, turnoId: UUID }).optional(),
    }),
    ejecutar: async (c, d) => {
      validarRango(d.desde, d.hasta);
      if (c.rol === 'caj' && d.cajeroUid !== undefined && d.cajeroUid !== c.sesion.uid) throw new HttpsError('permission-denied', 'Solo puede ver sus propios turnos.');
      const limite = d.limite ?? FILAS_POR_PAGINA;
      const cajero = c.rol === 'caj' ? c.sesion.uid : d.cajeroUid;
      let q = c.e.firestore.collection(ruta(c.tenantId, 'turnos')).orderBy('abiertoEnMs', 'desc').orderBy(FieldPath.documentId(), 'desc');
      if (cajero !== undefined) q = q.where('cajeroUid', '==', cajero);
      if (d.desde !== undefined) q = q.where('abiertoEnMs', '>=', d.desde);
      if (d.hasta !== undefined) q = q.where('abiertoEnMs', '<=', d.hasta);
      if (d.despuesDe !== undefined) q = q.startAfter(d.despuesDe.abiertoEnMs, d.despuesDe.turnoId);
      const snap = await q.limit(limite + 1).get();
      const { monedas } = await c.e.comercialDelTenant(c.tenantId);
      const { filas, siguiente } = paginar(snap.docs.map((x) => leerTurno(datosDe(x), monedas)), limite, (t) => ({ abiertoEnMs: t.abiertoEnMs, turnoId: t.turnoId }));
      return { turnos: filas.map(filaTurno), siguiente };
    },
  }),
  venta: accion({
    esquema: objeto({ ventaId: UUID }),
    ejecutar: async (c, d) => {
      const venta = (await c.e.firestore.doc(ruta(c.tenantId, 'ventas', d.ventaId)).get()).data();
      if (venta === undefined) throw new HttpsError('not-found', 'La venta no existe.');
      if (c.rol === 'caj' && venta['cajeroUid'] !== c.sesion.uid) throw new HttpsError('permission-denied', 'Solo puede ver sus propias ventas.');
      return { venta };
    },
  }),
  /** Aprobaciones: `sup`/`adm` ven las pendientes; el vendedor, las que él solicitó. */
  aprobaciones: accion({
    esquema: objeto({ estado: z.enum(['pendiente', 'aprobada', 'rechazada', 'usada']).optional(), limite: LIMITE.optional() }),
    ejecutar: async (c, d) => {
      let q = c.e.firestore.collection(ruta(c.tenantId, 'aprobaciones_descuento')).orderBy('solicitadoEnMs', 'desc');
      if (c.rol === 'caj') q = q.where('solicitadoPor', '==', c.sesion.uid);
      q = q.where('estado', '==', d.estado ?? 'pendiente');
      const snap = await q.limit(d.limite ?? 50).get();
      return { aprobaciones: snap.docs.map(datosDe) };
    },
  }),
  aprobacion: accion({
    esquema: objeto({ aprobacionId: UUID }),
    ejecutar: async (c, d) => {
      const a = (await c.e.firestore.doc(ruta(c.tenantId, 'aprobaciones_descuento', d.aprobacionId)).get()).data();
      if (a === undefined) throw new HttpsError('not-found', 'La solicitud no existe.');
      if (c.rol === 'caj' && a['solicitadoPor'] !== c.sesion.uid) throw new HttpsError('permission-denied', 'Solo puede ver sus propias solicitudes.');
      return { aprobacion: a };
    },
  }),
  movimientosCaja: accion({
    esquema: objeto({ turnoId: UUID, limite: LIMITE.optional() }),
    ejecutar: async (c, d) => {
      const turno = (await c.e.firestore.doc(ruta(c.tenantId, 'turnos', d.turnoId)).get()).data();
      if (turno === undefined) throw new HttpsError('not-found', 'El turno no existe.');
      if (c.rol === 'caj' && turno['cajeroUid'] !== c.sesion.uid) throw new HttpsError('permission-denied', 'Solo puede ver los movimientos de su turno.');
      const snap = await c.e.firestore.collection(ruta(c.tenantId, 'movimientos_caja')).where('turnoId', '==', d.turnoId).orderBy('creadoEnMs', 'desc').limit(d.limite ?? 100).get();
      return { movimientos: snap.docs.map(datosDe) };
    },
  }),
  /**
   * Créditos (estados `pendiente`, `cobrado` y `anulado`). `sup`/`adm` ven todos; el vendedor solo los de SUS ventas:
   * el crédito guarda `cajeroUid` y se consulta por él (índices `cajeroUid` + `creadoEnMs` y `cajeroUid` + `estado`
   * + `creadoEnMs`), sin el tope de ventas recientes.
   */
  creditos: accion({
    esquema: objeto({ estado: z.enum(['pendiente', 'cobrado', 'anulado']).optional(), limite: LIMITE.optional() }),
    ejecutar: async (c, d) => {
      const limite = d.limite ?? 100;
      let q = c.e.firestore.collection(ruta(c.tenantId, 'creditos')).orderBy('creadoEnMs', 'desc');
      if (c.rol === 'caj') q = q.where('cajeroUid', '==', c.sesion.uid);
      if (d.estado !== undefined) q = q.where('estado', '==', d.estado);
      const snap = await q.limit(limite).get();
      return { creditos: snap.docs.map(datosDe) };
    },
  }),
  /**
   * Multas, de la más reciente a la más antigua, con filtro de estado. El administrador ve todas; el supervisor, solo las de vendedores
   * (se filtra en memoria por `vendedorRol` sobre las últimas `MAX_ESCANEO_MULTAS`; `truncado` avisa si pudo quedar alguna sin revisar).
   * Índice: `multas(estado, creadoEnMs desc)`.
   */
  multas: accion({
    esquema: objeto({ estado: z.enum(ESTADOS_MULTA as unknown as [EstadoMulta, ...EstadoMulta[]]).optional(), limite: LIMITE.optional() }),
    ejecutar: async (c, d) => {
      const limite = d.limite ?? 100;
      const filtra = c.rol !== 'adm';
      let q = c.e.firestore.collection(ruta(c.tenantId, 'multas')).orderBy('creadoEnMs', 'desc');
      if (d.estado !== undefined) q = q.where('estado', '==', d.estado);
      const snap = await q.limit(filtra ? MAX_ESCANEO_MULTAS : limite).get();
      const visibles = snap.docs.map((x) => leerMulta(datosDe(x))).filter((m) => visibleParaRol(m, c.rol));
      return { multas: visibles.slice(0, limite), truncado: filtra && snap.size === MAX_ESCANEO_MULTAS && visibles.length < limite };
    },
  }),
  /**
   * Las multas propias (cualquier rol), con motivo: `vendedorUid ==` (más `estado ==` si se pide) ordenado por `creadoEnMs`. Índices:
   * `multas(vendedorUid, creadoEnMs desc)` y `multas(vendedorUid, estado, creadoEnMs desc)`. El filtro de estado lo hace la consulta, así que
   * ninguna pendiente se pierde por el tope; `truncado` avisa si hay más de `MAX_MIS_MULTAS`.
   */
  misMultas: accion({
    esquema: objeto({ estado: z.enum(ESTADOS_MULTA as unknown as [EstadoMulta, ...EstadoMulta[]]).optional() }),
    ejecutar: async (c, d) => {
      let q = c.e.firestore.collection(ruta(c.tenantId, 'multas')).where('vendedorUid', '==', c.sesion.uid);
      if (d.estado !== undefined) q = q.where('estado', '==', d.estado);
      const snap = await q.orderBy('creadoEnMs', 'desc').limit(MAX_MIS_MULTAS + 1).get();
      return { multas: snap.docs.slice(0, MAX_MIS_MULTAS).map((x) => leerMulta(datosDe(x))), truncado: snap.size > MAX_MIS_MULTAS };
    },
  }),
  /**
   * Cotizaciones vigentes de los mercados declarados (`null` si no hay una utilizable o el mercado no tiene tipo de cambio) y la política de redondeo del tenant,
   * para que el POS calcule el precio final con la misma regla que el servidor. No devuelve nada sensible.
   */
  cotizaciones: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      const cotizaciones: Record<string, CopiaCotizacion<string> | null> = {};
      for (const m of mercadosDe(comercial)) {
        cotizaciones[m] = null;
        if (!tieneTipoCambio(comercial, m)) continue;
        try {
          cotizaciones[m] = await leerCotizacionDe(c.e.almacenCotizaciones, m, c.e.ahora(), { tenantId: c.tenantId, comercial });
        } catch (error) {
          if (!(error instanceof SinCotizacionUtilizable)) throw error;
        }
      }
      return { cotizaciones, redondeo: await c.e.redondeoDelTenant(c.tenantId) };
    },
  }),

  // ---- Supervisión ------------------------------------------------------------------------------------------
  /** Supervisión de caja en vivo: turno abierto, proyección del efectivo esperado y últimas ventas. */
  supervision: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      const activo = (await c.e.firestore.doc(ruta(c.tenantId, 'pos_config', 'turno_activo')).get()).data();
      if (activo === undefined) return { turno: null };
      const turnoId = String(activo['turnoId']);
      const turno = (await c.e.firestore.doc(ruta(c.tenantId, 'turnos', turnoId)).get()).data();
      if (turno === undefined) return { turno: null };
      const ventas = await c.e.firestore.collection(ruta(c.tenantId, 'ventas')).where('turnoId', '==', turnoId).orderBy('creadoEnMs', 'desc').limit(20).get();
      const { monedas } = await c.e.comercialDelTenant(c.tenantId);
      const valido = leerTurno(turno, monedas);
      // Carritos abiertos del turno (resumen sin cliente, teléfono ni series), por el índice del turno.
      const ahora = c.e.ahora();
      const carritos = [];
      for (const id of leerCarritosAbiertos(turno) ?? []) {
        const doc = (await c.e.firestore.doc(ruta(c.tenantId, 'carritos', id)).get()).data();
        if (doc === undefined) continue;
        const carrito = leerCarrito(doc);
        if (carrito.estado === 'abierto') carritos.push(resumirCarrito(carrito, ahora));
      }
      return {
        turno: { ...turno, apertura: valido.apertura, totales: valido.totales },
        proyeccion: proyectarTurno(valido, monedas),
        ultimasVentas: ventas.docs.map(datosDe),
        carritos,
      };
    },
  }),
  /**
   * Resumen de ventas y caja de un período `[desde, hasta)` por moneda, sin convertir (`sup`/`adm`). Fuente única de las cifras de
   * Tablero, Reportes y CSV: todo sale de `resumirPeriodo`. Cada colección se lee con un rango sobre un solo campo (sin índices
   * compuestos), hasta `MAX_DOCS_PERIODO`; si alguna lo supera, `truncado`. Incluye el turno abierto con su proyección.
   */
  resumenPeriodo: accion({
    esquema: objeto(PERIODO),
    ejecutar: async (c, d) => {
      const { desdeMs, hastaMs, monedas } = await validarPeriodo(c, d);
      const [entrada, activo] = await Promise.all([leerPeriodo(c, desdeMs, hastaMs, monedas), c.e.firestore.doc(ruta(c.tenantId, 'pos_config', 'turno_activo')).get()]);
      const resumen = resumirPeriodo(entrada);
      // Turno abierto: igual que `supervision` (sin carritos ni ventas).
      let turnoAbierto: Record<string, unknown> | null = null;
      const activoDatos = activo.data();
      if (activoDatos !== undefined) {
        const doc = (await c.e.firestore.doc(ruta(c.tenantId, 'turnos', String(activoDatos['turnoId']))).get()).data();
        if (doc !== undefined) {
          const valido = leerTurno(doc, monedas);
          turnoAbierto = {
            turnoId: valido.turnoId, cajaId: valido.cajaId, cajeroUid: valido.cajeroUid, abiertoEnMs: valido.abiertoEnMs,
            proyeccion: proyectarTurno(valido, monedas), abiertoAntesDelPeriodo: valido.abiertoEnMs < desdeMs,
          };
        }
      }
      return { resumen, turnoAbierto, periodo: { desde: d.desde, hasta: d.hasta, zona: d.zona } };
    },
  }),
  // ---- Reportes del período (sup/adm): mismas lecturas y definiciones que `resumenPeriodo` ----------------------------
  /** Ventas del período agrupadas por vendedor, caja, turno, moneda, medio, producto, categoría o marca; trae también el `resumen` completo. */
  reporteVentas: accion({
    esquema: objeto({ ...PERIODO, agrupacion: ENUM_AGRUPACION }),
    ejecutar: async (c, d) => {
      const { desdeMs, hastaMs, monedas } = await validarPeriodo(c, d);
      const { reporte, truncado } = await armarReporte(c, desdeMs, hastaMs, monedas, 'ventas', d.agrupacion);
      const { filas, totales, resumen } = reporte as { filas: unknown; totales: unknown; resumen: unknown };
      return { filas, totales, resumen, truncado, ...(reporte['nota'] !== undefined ? { nota: reporte['nota'] } : {}), periodo: { desde: d.desde, hasta: d.hasta, zona: d.zona } };
    },
  }),
  reporteAnulaciones: accion({
    esquema: objeto(PERIODO),
    ejecutar: async (c, d) => {
      const { desdeMs, hastaMs, monedas } = await validarPeriodo(c, d);
      const { reporte, truncado } = await armarReporte(c, desdeMs, hastaMs, monedas, 'anulaciones');
      return { filas: reporte['filas'], totales: reporte['totales'], truncado, periodo: { desde: d.desde, hasta: d.hasta, zona: d.zona } };
    },
  }),
  reporteDescuentos: accion({
    esquema: objeto(PERIODO),
    ejecutar: async (c, d) => {
      const { desdeMs, hastaMs, monedas } = await validarPeriodo(c, d);
      const { reporte, truncado } = await armarReporte(c, desdeMs, hastaMs, monedas, 'descuentos');
      return { filas: reporte['filas'], totales: reporte['totales'], truncado, periodo: { desde: d.desde, hasta: d.hasta, zona: d.zona } };
    },
  }),
  /** Cierres de turno con `cerradoEnMs` en el período: faltantes y sobrantes por moneda. */
  reporteCierres: accion({
    esquema: objeto(PERIODO),
    ejecutar: async (c, d) => {
      const { desdeMs, hastaMs, monedas } = await validarPeriodo(c, d);
      const { reporte, truncado } = await armarReporte(c, desdeMs, hastaMs, monedas, 'cierres');
      return { filas: reporte['filas'], totales: reporte['totales'], truncado, periodo: { desde: d.desde, hasta: d.hasta, zona: d.zona } };
    },
  }),
  /** Multas impuestas en el período (por fecha de imposición), con su estado vigente, y totales por persona multada y moneda. El supervisor solo ve las de vendedores. */
  reporteMultas: accion({
    esquema: objeto(PERIODO),
    ejecutar: async (c, d) => {
      const { desdeMs, hastaMs, monedas } = await validarPeriodo(c, d);
      const { reporte, truncado } = await armarReporte(c, desdeMs, hastaMs, monedas, 'multas');
      return { filas: reporte['filas'], totales: reporte['totales'], truncado, periodo: { desde: d.desde, hasta: d.hasta, zona: d.zona } };
    },
  }),
  /** Margen y utilidad del período en la moneda de costo del comercio (solo `adm`): neto convertido − costo de lo vendido, con aviso de unidades sin costo. */
  reporteMargen: accion({
    esquema: objeto(PERIODO),
    ejecutar: async (c, d) => {
      exigirAdministrador(c);
      const { desdeMs, hastaMs, monedas } = await validarPeriodo(c, d);
      const { reporte, truncado } = await armarReporte(c, desdeMs, hastaMs, monedas, 'margen');
      const { monedaCosto, filas, totales, sinCosto, ventasSinConversion, avisos } = reporte as unknown as ReturnType<typeof reporteMargen>;
      return { monedaCosto, filas, totales, sinCosto, ventasSinConversion, avisos, truncado, periodo: { desde: d.desde, hasta: d.hasta, zona: d.zona } };
    },
  }),
  reporteCaja: accion({
    esquema: objeto(PERIODO),
    ejecutar: async (c, d) => {
      const { desdeMs, hastaMs, monedas } = await validarPeriodo(c, d);
      const { reporte, truncado } = await armarReporte(c, desdeMs, hastaMs, monedas, 'caja');
      return { filas: reporte['filas'], totales: reporte['totales'], truncado, periodo: { desde: d.desde, hasta: d.hasta, zona: d.zona } };
    },
  }),
  /** Créditos pendientes de cobro con su antigüedad (sin período ni nombre del deudor). */
  reporteCreditos: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      const { reporte, truncado } = await armarReporte(c, 0, 0, (await c.e.comercialDelTenant(c.tenantId)).monedas, 'creditos');
      return { filas: reporte['filas'], totales: reporte['totales'], truncado };
    },
  }),
  turnos: accion({
    esquema: objeto({ limite: LIMITE.optional() }),
    ejecutar: async (c, d) => {
      const snap = await c.e.firestore.collection(ruta(c.tenantId, 'turnos')).orderBy('abiertoEnMs', 'desc').limit(d.limite ?? 30).get();
      return { turnos: snap.docs.map(datosDe) };
    },
  }),

  // ---- Exportaciones (CSV con celdas neutralizadas por el módulo) -------------------------------------------
  exportarVentasCsv: accion({
    esquema: objeto({ desde: MS, hasta: MS }),
    ejecutar: async (c, d) => {
      validarRango(d.desde, d.hasta);
      const snap = await c.e.firestore.collection(ruta(c.tenantId, 'ventas')).where('creadoEnMs', '>=', d.desde).where('creadoEnMs', '<=', d.hasta).orderBy('creadoEnMs', 'asc').limit(MAX_FILAS_CSV + 1).get();
      // Si hay más filas que el tope, el CSV lleva las primeras y la respuesta lo avisa con `truncado`.
      const { filas, truncado } = recortarExportacion(snap.docs.map(datosDe));
      return { csv: csvVentas(filas as unknown as VentaPos[]), truncado };
    },
  }),
  exportarMovimientosCajaCsv: accion({
    esquema: objeto({ turnoId: UUID }),
    ejecutar: async (c, d) => {
      const snap = await c.e.firestore.collection(ruta(c.tenantId, 'movimientos_caja')).where('turnoId', '==', d.turnoId).orderBy('creadoEnMs', 'asc').limit(MAX_FILAS_CSV + 1).get();
      const { filas, truncado } = recortarExportacion(snap.docs.map(datosDe));
      return { csv: csvMovimientosCaja(filas as unknown as MovimientoCaja[]), truncado };
    },
  }),
  /** CSV de un reporte de período, desde las mismas funciones y filas que la acción del reporte. `creditos` no lleva período. */
  exportarReporteCsv: accion({
    esquema: objeto({
      reporte: z.enum(['ventas', 'anulaciones', 'descuentos', 'cierres', 'caja', 'creditos', 'multas', 'margen']),
      agrupacion: ENUM_AGRUPACION.optional(), desde: ISO.optional(), hasta: ISO.optional(), zona: ZONA.optional(),
    }),
    ejecutar: async (c, d) => {
      if (d.reporte === 'margen') exigirAdministrador(c);
      if (d.reporte === 'ventas' && d.agrupacion === undefined) throw new HttpsError('invalid-argument', 'Falta la agrupación del reporte de ventas.');
      let desdeMs = 0;
      let hastaMs = 0;
      let monedas: readonly string[];
      if (d.reporte !== 'creditos') {
        if (d.desde === undefined || d.hasta === undefined || d.zona === undefined) throw new HttpsError('invalid-argument', 'Faltan el inicio, el fin o la zona del período.');
        ({ desdeMs, hastaMs, monedas } = await validarPeriodo(c, { desde: d.desde, hasta: d.hasta, zona: d.zona }));
      } else monedas = (await c.e.comercialDelTenant(c.tenantId)).monedas;
      const { csv, truncado } = await armarReporte(c, desdeMs, hastaMs, monedas, d.reporte, d.agrupacion);
      return { csv: csv(), truncado };
    },
  }),
  /**
   * Respaldo de ventas y caja en hojas, solo `adm` (el panel escribe el .xlsx): ventas, líneas, pagos, anulaciones, turnos, movimientos de caja,
   * créditos (con el deudor) y cobros, los `MAX_DOCS_RESPALDO` más recientes de cada colección (`recortado` avisa si había más). Sin
   * datos en la auditoría. Mismo tope que la descarga total de Inventarios: 5 por hora por usuario.
   */
  exportarRespaldo: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      if (c.rol !== 'adm') throw new HttpsError('permission-denied', 'Solo el administrador descarga el respaldo de ventas y caja.');
      await limitarRespaldo(c);
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      const leer = async (col: string, campo: string): Promise<Record<string, unknown>[]> =>
        (await c.e.firestore.collection(ruta(c.tenantId, col)).orderBy(campo, 'desc').limit(MAX_DOCS_RESPALDO + 1).get()).docs.map(datosDe);
      const [ventas, turnos, anulaciones, movimientos, creditos, cobros] = await Promise.all([
        leer('ventas', 'creadoEnMs'), leer('turnos', 'abiertoEnMs'), leer('anulaciones', 'creadoEnMs'),
        leer('movimientos_caja', 'creadoEnMs'), leer('creditos', 'creadoEnMs'), leer('cobros_credito', 'creadoEnMs'),
      ]);
      const resultado = armarRespaldoPos({ comercial, ventas, turnos, anulaciones, movimientos, creditos, cobros });
      await c.e.db.runTransaction((tx) => {
        registrarAuditoria(tx, { tenantId: c.tenantId, uid: c.sesion.uid, rol: 'adm', accion: 'pos.respaldo-descargado', ruta: ruta(c.tenantId, 'ventas') });
        return Promise.resolve();
      });
      return resultado;
    },
  }),
};
