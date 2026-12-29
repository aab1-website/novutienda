// Callable `inventarios`: todas las operaciones de Inventarios (ingreso, traspaso, ajuste, mermas, conteo
// ciego, costos, ubicaciones, importación CSV) y sus lecturas. Cada operación lleva un `operacionId` del
// cliente: repetirla no duplica nada (lo garantiza el módulo). Las lecturas no devuelven costos salvo a `adm`
// ni los teóricos de un conteo ciego a quien cuenta.
import { logger } from 'firebase-functions';
import { HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import {
  abrirConteo, actualizarProducto, armarExportacionTotal, registrarDescargaTotal, MAX_MOVIMIENTOS_EXPORTACION, MAX_SERIES_EXPORTACION, type CotizacionTotal, type ProductoLeido, cancelarConteo, claveDePrecio, ajustar, cerrarConteo, conteosAbiertosDe, crearProducto, crearUbicacion, esDisponible, exportarProductosCsv, importarCsvPorLotes, leerArchivoImportacion, MAX_BYTES_ARCHIVO, type FuenteTabla, type LectorHojas, type LecturaSinBloqueo, type LeerCatalogo,
  filtrarUnidadesLista, ingresar, normalizarSerieBusqueda, ORIGEN_COMO_CERO, leerDocumentoProducto, marcaOcultamiento, mercadosSinPrecio, proyectarMovimiento, proyectarProducto, registrarLineaConteo, resolverMerma, simularImportacionCsv, solicitarMerma, traspasar, UBICACION_DISPONIBILIDAD,
  esConfirmacionPedido, esAnulacionPedido, pedidoDeOperacion, resumirPeriodoInventario, type AlertasInventario, type MovimientoReporte,
  candidatosSinMovimiento, fechaLocal, garantiasDeSeries, kardexProducto, operacionesDeInventario, pedidosPorEstado, precioEnMercado, quiebresDeStock, rotacionProductos, sinMovimiento, valorizarInventario,
  type MercadoValorizacion, type OperacionPedidoDetalle, type ProductoConStock, type ProductoRotable, type ProductoValorizable, type RechazoPedido, type UnidadGarantia,
  type Autor, type CambiosProducto, type Conteos, type EntradaProducto, type LineaAjuste, type LineaIngreso, type LineaTraspaso, type ProductoExportable,
} from '@novutienda/inventarios';
import { leerCotizacionDe, mercadosDe, monedaCostoDe, precioDeMercado, SinCotizacionUtilizable, validarRangoPeriodo, zonaPrincipal, type ConfiguracionComercial, type LimiteTasa, type ReglaRedondeo } from '@novutienda/nucleo';
import { crearLimiteTasa } from '../../../conectores/firebase/index.js';
import { accion, actorPos, type Contexto, type TablaImplementaciones } from './marco.js';
import { ID, ID_PRODUCTO, LIMITE, MS, TEXTO, UBICACION, VACIO, objeto, validarRango } from './comunes.js';


const autor = (c: Contexto): Autor => actorPos(c);

const ruta = (t: string, col: string, id?: string): string => `tenants/${t}/${col}${id === undefined ? '' : `/${id}`}`;
const datosDe = (d: { data(): unknown }): Record<string, unknown> => d.data() as Record<string, unknown>;
/** Un producto del archivo de exportación (CSV o Excel): precios solo de los mercados declarados y costo solo si viene. */
const productoExportable = (p: ProductoLeido, comercial: ConfiguracionComercial, costo?: unknown): ProductoExportable => ({
  id: p.productoId, nombre: p.nombre, categoria: p.categoria ?? '', ...(p.marca !== undefined ? { marca: p.marca } : {}), sku: p.sku ?? p.productoId,
  conSerie: p.conSerie, ...(p.garantiaMeses !== undefined ? { garantiaMeses: p.garantiaMeses } : {}), ...(p.minimo !== undefined ? { minimo: p.minimo } : {}),
  precioUSD: Object.fromEntries(mercadosDe(comercial).flatMap((id) => { const v = p.precioCentavos[claveDePrecio(id)]; return v === undefined ? [] : [[claveDePrecio(id), v] as const]; })),
  ...(typeof costo === 'number' ? { costoUSD: costo } : {}), activo: p.activo, publicado: p.publicado,
});
/** Fecha de un documento (marca de tiempo de Firestore, `Date` o texto) como texto ISO. */
const fechaIso = (v: unknown): string => {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object' && v !== null && typeof (v as { toDate?: unknown }).toDate === 'function') return (v as { toDate(): Date }).toDate().toISOString();
  return typeof v === 'string' ? v : '';
};
/** Documento de un conteo para `caj` (D9): sin los productos tomados «como 0» ni `mermas`, que delatan qué tenía existencia. */
const conteoParaCaj = (conteo: Record<string, unknown>, lineas: Record<string, unknown>[]): Record<string, unknown> => {
  const ocultos = new Set(lineas.filter((l) => l['origen'] === ORIGEN_COMO_CERO).map((l) => String(l['productoId'])));
  const { mermas: _m, ...resto } = conteo;
  void _m;
  return { ...resto, ...(Array.isArray(conteo['productos']) ? { productos: (conteo['productos'] as unknown[]).filter((p) => !ocultos.has(String(p))) } : {}) };
};
const unirUnidades = (a: Record<string, unknown>[], b: Record<string, unknown>[]): Record<string, unknown>[] => {
  const vistas = new Set<string>();
  return [...a, ...b].filter((u) => {
    const k = `${String(u['productoId'])}__${String(u['serie'])}`;
    if (vistas.has(k)) return false;
    vistas.add(k);
    return true;
  });
};
/** Una unidad hacia el cliente: sin el campo auxiliar `serieBusqueda`, para que el contrato `UnidadSerie` no cambie. */
const unidadDe = (d: { data(): unknown }): Record<string, unknown> => {
  const { serieBusqueda: _aux, ...resto } = datosDe(d);
  void _aux;
  return resto;
};
/**
 * Tiempo que la importación se da antes de detenerse limpiamente, contado desde que entra (simulación incluida); se retoma
 * con el mismo `operacionId`. El callable vive 120 s (`index.ts`) y el cliente de Firebase corta a los 70 s por defecto: con
 * 55 s no se inicia otra tanda pasado ese punto, y la que esté en curso termina antes del corte del cliente.
 */
const PRESUPUESTO_IMPORTACION_MS = 55_000;
/** Tope de unidades leídas por consulta cuando hay ocultamiento (ver `series`). */
const TOPE_SERIES_CON_OCULTAMIENTO = 5_000;

/** Lecturas de documentos sin transacción (sin bloqueos): la simulación no retiene nada contra la caja. */
const lecturaSinBloqueo = (c: Contexto): LecturaSinBloqueo => ({
  get: async (r) => {
    const snap = await c.e.firestore.doc(r).get();
    return { existe: snap.exists, data: () => snap.data() };
  },
});

/** Todos los productos del comercio (id, SKU y nombre), una sola vez: la importación reconoce filas sin id con ellos. */
const catalogoDe = (c: Contexto): LeerCatalogo => async () =>
  (await c.e.firestore.collection(ruta(c.tenantId, 'productos')).select('sku', 'nombre').get()).docs.map((p) => ({ id: p.id, sku: String(p.data()['sku'] ?? ''), nombre: String(p.data()['nombre'] ?? '') }));

/** Lector de hojas (.xlsx) que inyecta el coordinador en el entorno; sin él, un .xlsx se rechaza con un mensaje claro. */
const lectorDe = (c: Contexto): LectorHojas | undefined => c.e.lectorHojas;

/** Decodifica base64 estricto con tope de bytes (el archivo llega dentro del JSON). */
function base64(valor: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(valor) || valor.length % 4 !== 0) throw new HttpsError('invalid-argument', 'El archivo debe venir en base64.');
  const bytes = Buffer.from(valor, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_BYTES_ARCHIVO) throw new HttpsError('invalid-argument', 'El archivo está vacío o supera 2 MB.');
  return bytes;
}

/** Texto CSV o archivo (csv/xlsx) a tabla; los errores del paquete salen como `invalid-argument`/`failed-precondition`. */
async function leerTabla(c: Contexto, d: { csv?: string | undefined; archivo?: string | undefined }): Promise<FuenteTabla> {
  if (d.archivo !== undefined) return leerArchivoImportacion(base64(d.archivo), lectorDe(c));
  return d.csv as string;
}
const SERIES = z.array(z.string().min(1).max(60)).min(1).max(500);
const LINEA_INGRESO = objeto({ productoId: ID_PRODUCTO, cantidad: z.number().int().positive().max(1_000_000), series: SERIES.optional() });

const centavos = z.number().int().nonnegative().max(100_000_000_00);
/**
 * Precios por clave de mercado (`claveDePrecio`, centavos de la moneda base). Aquí solo se valida la forma; que haya UN precio por
 * CADA mercado que declara el tenant y ninguno más lo exige Inventarios con la configuración del tenant.
 */
const PRECIO = z.record(z.string().regex(/^[a-z]{2}$/), centavos).refine((r) => Object.keys(r).length <= 20, 'demasiados mercados');
const SKU = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/, 'sku inválido');
const GARANTIA = z.number().int().min(1).max(120);
const MINIMO = z.number().int().nonnegative().max(1_000_000_000);

/** Ids de productos con existencia en la ubicación de un conteo (solo uso interno del servidor: nunca se devuelven a quien cuenta). */
async function productosConExistenciaEn(c: Contexto, conteo: Record<string, unknown>): Promise<string[]> {
  if (typeof conteo['ubicacionId'] !== 'string') return [];
  const ex = await c.e.firestore.collection(ruta(c.tenantId, 'existencias')).where('ubicacionId', '==', conteo['ubicacionId']).limit(1000).get();
  return ex.docs.map(datosDe).filter((x) => Number(x['cantidad']) > 0 && typeof x['productoId'] === 'string').map((x) => String(x['productoId']));
}

const MIN_PREFIJO_SERIE = 4;
const MAX_RESULTADOS_SERIE = 10;
/** Unidades que se leen cuando hay que filtrar en memoria (ocultamiento o `productoId`) antes de quedarse con 10. */
const VENTANA_BUSQUEDA_SERIE = 200;
export const MAXIMO_BUSQUEDAS_SERIE_POR_MINUTO = 30;
export const MAXIMO_BUSQUEDAS_SERIE_POR_HORA = 300;

/** Puertos que el coordinador suma al `Entorno`: dos `LimiteTasa` (uno por usuario por minuto, otro por tenant por hora). */
export interface PuertosBusquedaSerie {
  readonly limiteBusquedaSerieUsuario: LimiteTasa;
  readonly limiteBusquedaSerieTenant: LimiteTasa;
}

async function limitarBusquedaSerie(c: Contexto): Promise<void> {
  const p = c.e as Partial<PuertosBusquedaSerie>;
  // Falla cerrado y sin detalles si el coordinador no conectó los puertos.
  if (p.limiteBusquedaSerieUsuario === undefined || p.limiteBusquedaSerieTenant === undefined) throw new HttpsError('internal', 'Error interno.');
  const ahora = c.e.ahora();
  const u = await p.limiteBusquedaSerieUsuario.intentar(`serie:${c.tenantId}:${c.sesion.uid}`, ahora);
  const t = u.permitido ? await p.limiteBusquedaSerieTenant.intentar(`serie:${c.tenantId}`, ahora) : u;
  if (!u.permitido || !t.permitido) {
    logger.warn('búsqueda de serie limitada', { alerta: 'busqueda-serie', tenantId: c.tenantId, alcance: u.permitido ? 'tenant' : 'usuario' });
    throw new HttpsError('resource-exhausted', 'Hizo demasiadas búsquedas de serie. Intente de nuevo en unos minutos.', { codigo: 'limite-busqueda-serie', reintentarEnSeg: t.reintentarEnSeg });
  }
}

/** Tope de resúmenes y reportes de período: 30 por minuto por usuario de cada comercio (cada uno lee hasta miles de documentos). */
export const MAXIMO_REPORTES_POR_MINUTO = 30;
const limitesReportes = new WeakMap<object, LimiteTasa>();

/** Límite de tasa de los resúmenes y reportes de período (clave `reportes:{tenant}:{uid}`), global entre instancias. */
async function limitarReportes(c: Contexto): Promise<void> {
  let limite = limitesReportes.get(c.e.firestore);
  if (limite === undefined) {
    limite = crearLimiteTasa(c.e.firestore, { maximo: MAXIMO_REPORTES_POR_MINUTO, ventanaMs: 60_000, sal: 'reportes-inventario-v1' });
    limitesReportes.set(c.e.firestore, limite);
  }
  const r = await limite.intentar(`reportes:${c.tenantId}:${c.sesion.uid}`, c.e.ahora());
  if (!r.permitido) {
    logger.warn('reportes de inventario limitados', { alerta: 'reportes-inventario', tenantId: c.tenantId });
    throw new HttpsError('resource-exhausted', 'Pidió demasiados reportes seguidos. Intente de nuevo en un minuto.', { codigo: 'limite-reportes', reintentarEnSeg: r.reintentarEnSeg });
  }
}

/** Valorización y garantías leen colecciones completas (productos, existencias, unidades): 5 por minuto por usuario, además del límite general. */
export const MAXIMO_REPORTES_PESADOS_POR_MINUTO = 5;
const limitesReportesPesados = new WeakMap<object, LimiteTasa>();
async function limitarReportesPesados(c: Contexto): Promise<void> {
  let limite = limitesReportesPesados.get(c.e.firestore);
  if (limite === undefined) {
    limite = crearLimiteTasa(c.e.firestore, { maximo: MAXIMO_REPORTES_PESADOS_POR_MINUTO, ventanaMs: 60_000, sal: 'reportes-inventario-pesados-v1' });
    limitesReportesPesados.set(c.e.firestore, limite);
  }
  const r = await limite.intentar(`reportes-pesados:${c.tenantId}:${c.sesion.uid}`, c.e.ahora());
  if (!r.permitido) {
    logger.warn('reportes pesados de inventario limitados', { alerta: 'reportes-inventario-pesados', tenantId: c.tenantId });
    throw new HttpsError('resource-exhausted', 'Pidió demasiadas veces este reporte. Intente de nuevo en un minuto.', { codigo: 'limite-reportes-pesados', reintentarEnSeg: r.reintentarEnSeg });
  }
}

export const MAXIMO_EXPORTACIONES_TOTALES_POR_HORA = 5;
const VENTANA_EXPORTACION_TOTAL_MS = 3_600_000;
const limitesExportacion = new WeakMap<object, LimiteTasa>();

/**
 * Tope de descargas totales: 5 por hora por usuario de cada comercio (clave `exportar-total:{tenant}:{uid}`), en Firestore y global entre
 * instancias. Es una lectura grande de la base: el tope evita que un uso repetido la encarezca. El limitador se arma aquí a partir del
 * Firestore del entorno (mismo patrón que `limiteBusquedaSerieUsuario`; pasarlo a un puerto del `Entorno` es de `entorno.ts`).
 */
async function limitarExportacionTotal(c: Contexto): Promise<void> {
  let limite = limitesExportacion.get(c.e.firestore);
  if (limite === undefined) {
    limite = crearLimiteTasa(c.e.firestore, { maximo: MAXIMO_EXPORTACIONES_TOTALES_POR_HORA, ventanaMs: VENTANA_EXPORTACION_TOTAL_MS, sal: 'exportar-total-v1' });
    limitesExportacion.set(c.e.firestore, limite);
  }
  const r = await limite.intentar(`exportar-total:${c.tenantId}:${c.sesion.uid}`, c.e.ahora());
  if (!r.permitido) {
    logger.warn('descarga total limitada', { alerta: 'exportar-total', tenantId: c.tenantId });
    throw new HttpsError('resource-exhausted', 'Ya descargó el inventario completo varias veces en esta hora. Intente de nuevo en unos minutos.', { codigo: 'limite-exportar-total', reintentarEnSeg: r.reintentarEnSeg });
  }
}

/**
 * Conteos abiertos del tenant y las ubicaciones existentes, para decidir qué existencias ve quien llama (`visibilidad.ts`).
 * La fuente es `conteoAbiertoId` de cada ubicación (el bloqueo real); `abiertoEn` sale del documento del conteo. Se llama DESPUÉS
 * de leer los datos a entregar: si un conteo se abre entre las dos lecturas, solo se oculta de más.
 */
async function conteosAbiertos(c: Contexto): Promise<{ conteos: Conteos; ubicaciones: string[] }> {
  const ubic = (await c.e.firestore.collection(ruta(c.tenantId, 'ubicaciones')).get()).docs.map((u) => ({ id: u.id, data: datosDe(u) }));
  const ids = ubic.map((u) => u.data['conteoAbiertoId']).filter((x): x is string => typeof x === 'string' && x !== '');
  const docs = await Promise.all(ids.map((id) => c.e.firestore.doc(ruta(c.tenantId, 'conteos', id)).get()));
  const porId = new Map(docs.filter((d) => d.exists).map((d) => [d.id, datosDe(d)]));
  return { conteos: conteosAbiertosDe(ubic, porId), ubicaciones: ubic.map((u) => u.id) };
}

/** Tope de series por ingreso: acota las consultas previas (una por cada 30 series) y las escrituras de la transacción. */
const MAX_SERIES_POR_INGRESO = 600;
const MENSAJE_VARIANTE_GENERICO = 'Esa serie ya existe con otras mayúsculas';

/** Cuenta las series de todas las líneas de un ingreso. */
const totalSeries = (lineas: readonly { series?: readonly string[] | undefined }[]): number => lineas.reduce((n, l) => n + (l.series?.length ?? 0), 0);

/**
 * Con un conteo abierto en el almacén de destino, quien no es `adm` no debe saber qué series existen: el mensaje «Ya existe como X»
 * se vuelve genérico (no revela la serie guardada).
 */
async function sinRevelarSerie<T>(c: Contexto, ubicacionId: string, f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    const variante = e instanceof Error && e.message.startsWith('Ya existe como ');
    if (variante && c.rol !== 'adm' && (await conteosAbiertos(c)).conteos.some((k) => k.ubicacionId === ubicacionId)) throw new HttpsError('already-exists', MENSAJE_VARIANTE_GENERICO);
    throw e;
  }
}

/**
 * Paso 25 (tercera ronda): una serie que ya existe en el mismo producto con otras mayúsculas se rechaza con `already-exists` y
 * «Ya existe como X». La garantía contra la carrera es la RESERVA `seriesClaves/{producto}__{serie en minúsculas}` que el módulo
 * crea dentro de la transacción del ingreso (`ingresar`). Esta consulta previa, por `serieBusqueda` (como `cerrarConteo`),
 * cubre solo las unidades anteriores a las reservas: agrupa todas las líneas en consultas de a 30 series y filtra por producto en
 * memoria, así que un ingreso cuesta como máximo MAX_SERIES_POR_INGRESO / 30 consultas.
 */
async function exigirSinVariantes(c: Contexto, lineas: readonly LineaIngreso[]): Promise<void> {
  const porNorma = new Map<string, { productoId: string; series: string[] }[]>();
  for (const l of lineas) for (const s of l.series ?? []) {
    const k = normalizarSerieBusqueda(s);
    porNorma.set(k, [...(porNorma.get(k) ?? []), { productoId: l.productoId, series: [s] }]);
  }
  const normas = [...porNorma.keys()];
  for (let i = 0; i < normas.length; i += 30) {
    const lote = normas.slice(i, i + 30);
    const docs = (await c.e.firestore.collection(ruta(c.tenantId, 'unidades')).where('serieBusqueda', 'in', lote).get()).docs;
    for (const u of docs) {
      const d = datosDe(u);
      const existente = String(d['serie'] ?? '');
      const pedidas = porNorma.get(normalizarSerieBusqueda(existente))?.filter((x) => x.productoId === d['productoId']) ?? [];
      if (existente !== '' && pedidas.length > 0 && !pedidas.some((x) => x.series.includes(existente))) throw new HttpsError('already-exists', `Ya existe como ${existente}`);
    }
  }
}

/** Tope de documentos leídos por colección en un resumen de período; con más, la respuesta lleva `truncado` y la pantalla avisa. */
export const TOPE_RESUMEN_PERIODO = 5_000;
/** Productos bajo el mínimo que se leen para elegir los 5 más críticos (la cifra total sale de un agregado, sin tope). */
const TOPE_CRITICOS = 500;
/** Rutas por `getAll`. */
const LOTE_LECTURA = 300;
const msDe = (v: unknown): number => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'object' && v !== null && typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as { toMillis(): number }).toMillis();
  return typeof v === 'string' ? Date.parse(v) : Number.NaN;
};
const referenciaDe = (v: unknown): { tipo: string; id: string } | undefined => {
  const r = v as { tipo?: unknown; id?: unknown } | undefined;
  return typeof r?.tipo === 'string' && typeof r.id === 'string' ? { tipo: r.tipo, id: r.id } : undefined;
};
const movimientoReporte = (m: Record<string, unknown>): MovimientoReporte => {
  const referencia = referenciaDe(m['referencia']);
  return {
    operacionId: String(m['operacionId'] ?? ''), tipo: String(m['tipo'] ?? ''), productoId: String(m['productoId'] ?? ''), ubicacionId: String(m['ubicacionId'] ?? ''),
    delta: Number(m['delta'] ?? 0), fechaMs: msDe(m['fecha']),
    ...(typeof m['costoUSDUnit'] === 'number' ? { costoUSDUnit: m['costoUSDUnit'] } : {}),
    ...(typeof m['saldoUbicacion'] === 'number' ? { saldoUbicacion: m['saldoUbicacion'] } : {}),
    ...(typeof m['saldoTotal'] === 'number' ? { saldoTotal: m['saldoTotal'] } : {}),
    ...(referencia !== undefined ? { referencia } : {}),
  };
};

/** Período `{desde, hasta, zona}` del contrato entre sesiones, validado por el núcleo (semiabierto, hasta 366 días). */
function periodoValido(d: unknown, comercial: ConfiguracionComercial): { desdeMs: number; hastaMs: number } {
  const r = validarRangoPeriodo(d);
  if (!r.ok) throw new HttpsError('invalid-argument', r.error);
  // La zona no se cree a ciegas: debe ser la del mercado principal del tenant (D7), la misma con que el panel resolvió el período.
  const zona = zonaPrincipal(comercial);
  if (zona === undefined) throw new HttpsError('failed-precondition', 'El negocio no tiene zona horaria configurada.');
  if (zona !== r.valor.zona) throw new HttpsError('invalid-argument', 'periodo: la zona horaria no es la del negocio');
  return r.valor;
}

/** Documentos de una colección con `campo` en [desde, hasta), hasta el tope; `truncado` si había más. */
async function delPeriodo(c: Contexto, coleccion: string, campo: string, p: { desdeMs: number; hastaMs: number }, igual?: readonly [string, string]): Promise<{ docs: { id: string; data: Record<string, unknown> }[]; truncado: boolean }> {
  let q = c.e.firestore.collection(ruta(c.tenantId, coleccion)).where(campo, '>=', new Date(p.desdeMs)).where(campo, '<', new Date(p.hastaMs));
  // Con un filtro de igualdad (p. ej. `tipo`) se usa el índice compuesto (igualdad, fecha) que ya existe.
  if (igual !== undefined) q = q.where(igual[0], '==', igual[1]);
  // Orden DESCENDENTE: los índices compuestos existentes son (igualdad ASC, fecha DESC) y Firestore no los recorre al revés. Se
  // devuelve en orden ascendente; con más del tope se conservan los más recientes y `truncado` lo avisa.
  const docs = (await q.orderBy(campo, 'desc').limit(TOPE_RESUMEN_PERIODO + 1).get()).docs;
  return { docs: docs.slice(0, TOPE_RESUMEN_PERIODO).reverse().map((x) => ({ id: x.id, data: datosDe(x) })), truncado: docs.length > TOPE_RESUMEN_PERIODO };
}

const unidadesDeLineas = (v: unknown): number => {
  const lineas = (v as { lineas?: unknown } | undefined)?.lineas;
  return Array.isArray(lineas) ? lineas.reduce((n: number, l: { cantidad?: unknown }) => n + (typeof l?.cantidad === 'number' ? l.cantidad : 0), 0) : 0;
};

/**
 * Pedidos de WhatsApp del período, UNA lectura para el resumen y para el reporte por estado: operaciones `nc-*` y `nc-anula-*` por fecha
 * de la operación (la anulación toma valor y unidades de su confirmación, quizá de otro período) y rechazos por stock de la auditoría.
 */
async function pedidosDelPeriodo(c: Contexto, p: { desdeMs: number; hastaMs: number }): Promise<{ operaciones: OperacionPedidoDetalle[]; rechazos: RechazoPedido[]; truncado: boolean }> {
  const rechazosQ = c.e.firestore.collection(ruta(c.tenantId, 'auditoria'))
    .where('accion', '==', 'inventarios.pedido-rechazado').where('en', '>=', new Date(p.desdeMs)).where('en', '<', new Date(p.hastaMs))
    .orderBy('en', 'desc').limit(TOPE_RESUMEN_PERIODO + 1);
  // Las operaciones de pedidos se hallan por sus movimientos (`pedido` y `anulacion`, índice (tipo, fecha)), sin recorrer todas las
  // operaciones del período (ventas de caja incluidas). Límite aceptado: un pedido cuyas líneas son todas de productos que no
  // controlan stock no mueve existencias y no aparece.
  const [movPedidos, movAnulaciones, rech] = await Promise.all([
    delPeriodo(c, 'movimientos', 'fecha', p, ['tipo', 'pedido']), delPeriodo(c, 'movimientos', 'fecha', p, ['tipo', 'anulacion']), rechazosQ.get(),
  ]);
  const ids = new Set<string>();
  for (const m of [...movPedidos.docs, ...movAnulaciones.docs]) {
    const id = String(m.data['operacionId'] ?? '');
    if (esConfirmacionPedido(id) || esAnulacionPedido(id)) ids.add(id);
  }
  // Una anulación vale lo que valió su confirmación (quizá de otro período): se leen también esas confirmaciones.
  const originales = [...ids].filter(esAnulacionPedido).map((id) => `nc-${pedidoDeOperacion(id)}`);
  const leidos = await leerPorLotes(c, [...new Set([...ids, ...originales])].map((id) => ruta(c.tenantId, 'operaciones', id)));
  const porId = new Map(leidos.filter((x) => x.existe).map((x) => [x.id, x.data]));
  const operaciones = [...ids].sort().flatMap((id): OperacionPedidoDetalle[] => {
    const op = porId.get(id);
    if (op === undefined) return [];
    const origen = esAnulacionPedido(id) ? porId.get(`nc-${pedidoDeOperacion(id)}`) : op;
    const valor = origen?.['valorLista'];
    // Con recibo (venta propia o unida) no se suma «a precio de lista».
    const conVenta = typeof origen?.['ventaId'] === 'string' || typeof origen?.['ventaUnidaId'] === 'string';
    return [{ id, fechaMs: msDe(op['fecha']), unidades: unidadesDeLineas(origen?.['resultado']), ...(valor !== undefined ? { valorLista: valor } : {}), ...(conVenta ? { conVenta } : {}) }];
  });
  const rechazos = rech.docs.slice(0, TOPE_RESUMEN_PERIODO).map((x): RechazoPedido => {
    const d = datosDe(x);
    const r = d['resumenDespues'] as { pedidoId?: unknown; faltantes?: unknown } | undefined;
    const faltantes = Array.isArray(r?.faltantes) ? (r.faltantes as { pedido?: unknown }[]) : [];
    return { pedidoId: typeof r?.pedidoId === 'string' ? r.pedidoId : x.id, fechaMs: msDe(d['en']), unidades: faltantes.reduce((n, f) => n + (typeof f.pedido === 'number' ? f.pedido : 0), 0) };
  });
  return { operaciones, rechazos, truncado: movPedidos.truncado || movAnulaciones.truncado || rech.docs.length > TOPE_RESUMEN_PERIODO };
}

/** Alertas del momento (T10). `null` si el rol no ve existencias por un conteo abierto (visibilidad.ts). */
async function alertasInventario(c: Contexto, oculto: boolean): Promise<AlertasInventario | null> {
  if (oculto) return null;
  const col = (n: string) => c.e.firestore.collection(ruta(c.tenantId, n));
  // Bajo el mínimo y agotados con el MISMO criterio: productos activos. Las cifras salen de agregados (sin tope); los críticos, de
  // una lectura acotada: con más de `TOPE_CRITICOS` bajo el mínimo, los 5 mostrados son los de menor stock entre esos.
  const activos = col('productos').where('activo', '==', true);
  const [bajos, nBajos, agotados, mermas, conteos] = await Promise.all([
    activos.where('bajoMinimo', '==', true).limit(TOPE_CRITICOS).get(),
    activos.where('bajoMinimo', '==', true).count().get(),
    activos.where('stockTotal', '==', 0).count().get(),
    col('mermas').where('estado', '==', 'solicitada').count().get(),
    col('conteos').where('estado', '==', 'abierto').count().get(),
  ]);
  const criticos = bajos.docs
    .map((x) => ({ productoId: x.id, nombre: String(x.data()['nombre'] ?? x.id), stock: Number(x.data()['stockTotal'] ?? 0), minimo: Number(x.data()['minimo'] ?? 0) }))
    .sort((a, b) => a.stock - b.stock || a.nombre.localeCompare(b.nombre, 'es'))
    .slice(0, 5);
  return { bajoMinimo: nBajos.data().count, agotados: agotados.data().count, mermasPorResolver: mermas.data().count, conteosAbiertos: conteos.data().count, criticos };
}

/** Lee documentos por ruta en lotes (un `getAll` con miles de rutas es una sola llamada enorme). */
async function leerPorLotes(c: Contexto, rutas: readonly string[]): Promise<{ id: string; existe: boolean; data: Record<string, unknown> }[]> {
  const salida: { id: string; existe: boolean; data: Record<string, unknown> }[] = [];
  for (let i = 0; i < rutas.length; i += LOTE_LECTURA) {
    const docs = await c.e.firestore.getAll(...rutas.slice(i, i + LOTE_LECTURA).map((r) => c.e.firestore.doc(r)));
    for (const d of docs) salida.push({ id: d.id, existe: d.exists, data: d.exists ? datosDe(d) : {} });
  }
  return salida;
}

// ---- Reportes de la página de Reportes (`inventarios.reporte`) -------------------------------------------------------------

const DIA_MS = 86_400_000;
const REPORTE = objeto({
  tipo: z.enum(['kardex', 'valorizacion', 'rotacion', 'sin-movimiento', 'quiebres', 'operaciones', 'pedidos', 'garantias']),
  desde: z.string().max(40), hasta: z.string().max(40), zona: z.string().max(64),
  productoId: ID_PRODUCTO.optional(), ubicacionId: UBICACION.optional(),
  dias: z.union([z.literal(30), z.literal(60), z.literal(90)]).optional(), criterio: z.enum(['unidades', 'monto']).optional(),
  subtipo: z.enum(['ingreso', 'traspaso', 'ajuste', 'merma', 'conteo']).optional(),
});

/** Documentos de una consulta acotada: hasta el tope; `truncado` si había más. */
async function acotada(q: { limit(n: number): { get(): Promise<{ docs: { id: string; data(): unknown }[] }> } }): Promise<{ docs: { id: string; data: Record<string, unknown> }[]; truncado: boolean }> {
  const docs = (await q.limit(TOPE_RESUMEN_PERIODO + 1).get()).docs;
  return { docs: docs.slice(0, TOPE_RESUMEN_PERIODO).map((x) => ({ id: x.id, data: datosDe(x) })), truncado: docs.length > TOPE_RESUMEN_PERIODO };
}

/**
 * Valorización de un mercado: precio de lista unitario con la misma cuenta del catálogo (`precioDeMercado` con el redondeo vigente del
 * tenant y la cotización de hoy). Un mercado con tipo de cambio y sin cotización utilizable no se valora (`sinCotizacion`).
 */
async function mercadoValorizable(c: Contexto, comercial: ConfiguracionComercial, m: ConfiguracionComercial['mercados'][number], regla: ReglaRedondeo | undefined): Promise<MercadoValorizacion> {
  let cot: { par: string; valor: number } | null = null;
  let sinCotizacion = false;
  if (m.tipoCambio != null) {
    try {
      const k = await leerCotizacionDe(c.e.almacenCotizaciones, m.id, c.e.ahora(), { tenantId: c.tenantId, comercial });
      cot = { par: k.par, valor: k.valor };
    } catch (error) {
      if (!(error instanceof SinCotizacionUtilizable)) throw error;
      sinCotizacion = true;
    }
  }
  return {
    id: m.id, nombre: m.nombre, moneda: m.monedaVenta, sinCotizacion,
    precioLista: (base) => {
      if (regla === undefined) return null;
      const r = precioDeMercado(base / 100, { ...m, redondeo: regla }, cot);
      return r.tipo === 'precio' ? r.centavos : null;
    },
  };
}

const textoOpcional = (v: unknown): { sku?: string } => (typeof v === 'string' && v !== '' ? { sku: v } : {});

async function reporteInventario(c: Contexto, d: z.infer<typeof REPORTE>): Promise<Record<string, unknown>> {
  // Primero se valida la entrada (parámetros requeridos y período) y solo después se cuentan los límites de uso.
  if (d.tipo === 'kardex' && d.productoId === undefined) throw new HttpsError('invalid-argument', 'Elija un producto para ver su kardex.');
  if (d.tipo === 'operaciones' && d.subtipo === undefined) throw new HttpsError('invalid-argument', 'El reporte de operaciones pide el tipo de operación.');
  const comercial = await c.e.comercialDelTenant(c.tenantId);
  // El núcleo valida el período con claves estrictas: se le pasa solo `{desde, hasta, zona}`, no el resto de la entrada del reporte.
  const p = periodoValido({ desde: d.desde, hasta: d.hasta, zona: d.zona }, comercial);
  await limitarReportes(c);
  if (d.tipo === 'valorizacion' || d.tipo === 'garantias') await limitarReportesPesados(c);
  const adm = c.rol === 'adm';
  const col = (n: string) => c.e.firestore.collection(ruta(c.tenantId, n));
  const dias = d.dias ?? 30;
  const ventanaMs = { desdeMs: p.hastaMs - dias * DIA_MS, hastaMs: p.hastaMs };
  // Los conteos abiertos se leen DESPUÉS de los datos a entregar (regla de `conteosAbiertos`): si un conteo se abre entre las dos
  // lecturas, solo se oculta de más.
  const visibilidad = async () => {
    const { conteos } = await conteosAbiertos(c);
    return { conteos, marca: marcaOcultamiento(c.rol, conteos), ocultas: adm ? [] : conteos.map((k) => k.ubicacionId) };
  };
  const productos = async () => (await col('productos').get()).docs.map((x) => ({ leido: leerDocumentoProducto(x.id, x.data(), comercial) }));
  const nombresDe = (ps: readonly { leido: ProductoLeido }[]) => new Map(ps.map((x) => [x.leido.productoId, x.leido.nombre]));
  const movimientosDe = (rows: { data: Record<string, unknown> }[]) => rows.map((m) => movimientoReporte(m.data));

  switch (d.tipo) {
    case 'kardex': {
      if (d.productoId === undefined) throw new HttpsError('invalid-argument', 'Elija un producto para ver su kardex.');
      const [movs, exis] = await Promise.all([
        acotada(col('movimientos').where('productoId', '==', d.productoId).where('fecha', '>=', new Date(p.desdeMs)).orderBy('fecha', 'desc')),
        col('existencias').where('productoId', '==', d.productoId).get(),
      ]);
      const { marca, ocultas } = await visibilidad();
      return {
        tipo: 'kardex',
        ...kardexProducto({
          productoId: d.productoId, movimientos: movimientosDe(movs.docs), desdeMs: p.desdeMs, hastaMs: p.hastaMs, conCostos: adm, ubicacionesOcultas: ocultas,
          existencias: exis.docs.map(datosDe).filter((x) => typeof x['ubicacionId'] === 'string' && typeof x['cantidad'] === 'number').map((x) => ({ ubicacionId: String(x['ubicacionId']), cantidad: Number(x['cantidad']) })),
          ...(d.ubicacionId !== undefined ? { ubicacionId: d.ubicacionId } : {}),
        }),
        monedaCosto: monedaCostoDe(comercial), ...(marca ?? {}), truncado: movs.truncado,
      };
    }
    case 'valorizacion': {
      const [prods, costos, exis, redondeo] = await Promise.all([
        productos(), adm ? col('costos').get() : Promise.resolve(undefined), col('existencias').get(), c.e.redondeoDelTenant(c.tenantId),
      ]);
      const costo = new Map(costos?.docs.filter((x) => typeof x.data()['costoUSD'] === 'number').map((x) => [x.id, Number(x.data()['costoUSD'])]) ?? []);
      const porProducto = new Map<string, Record<string, number>>();
      for (const x of exis.docs.map(datosDe)) {
        if (typeof x['productoId'] === 'string' && typeof x['ubicacionId'] === 'string' && typeof x['cantidad'] === 'number') {
          porProducto.set(x['productoId'], { ...(porProducto.get(x['productoId']) ?? {}), [x['ubicacionId']]: x['cantidad'] });
        }
      }
      const mercados = await Promise.all(comercial.mercados.map((m) => mercadoValorizable(c, comercial, m, redondeo[m.monedaVenta])));
      const { marca, ocultas } = await visibilidad();
      const lista: ProductoValorizable[] = prods.flatMap(({ leido: l }) => l.stockTotal === undefined ? [] : [{
        productoId: l.productoId, nombre: l.nombre, ...textoOpcional(l.sku), stockTotal: l.stockTotal, existencias: porProducto.get(l.productoId) ?? {},
        precioBase: Object.fromEntries(comercial.mercados.flatMap((m) => { const v = precioEnMercado(l, m.id); return v === null ? [] : [[m.id, v] as const]; })),
        ...(costo.has(l.productoId) ? { costoCentavos: costo.get(l.productoId) as number } : {}),
      }]);
      return { tipo: 'valorizacion', ...valorizarInventario({ productos: lista, mercados, conCostos: adm, monedaCosto: monedaCostoDe(comercial), ubicacionesOcultas: ocultas, ocultarTotales: marca !== undefined }), ...(marca ?? {}), truncado: false };
    }
    case 'rotacion': {
      const [ventas, pedidos, anulaciones, prods, redondeo] = await Promise.all([
        delPeriodo(c, 'movimientos', 'fecha', ventanaMs, ['tipo', 'venta']), delPeriodo(c, 'movimientos', 'fecha', ventanaMs, ['tipo', 'pedido']),
        delPeriodo(c, 'movimientos', 'fecha', ventanaMs, ['tipo', 'anulacion']), productos(), c.e.redondeoDelTenant(c.tenantId),
      ]);
      const principal = comercial.mercados[0] as ConfiguracionComercial['mercados'][number];
      const mercado = await mercadoValorizable(c, comercial, principal, redondeo[principal.monedaVenta]);
      const { marca } = await visibilidad();
      const lista: ProductoRotable[] = prods.flatMap(({ leido: l }) => {
        if (!l.activo || l.stockTotal === undefined) return [];
        const base = precioEnMercado(l, principal.id);
        return [{ productoId: l.productoId, nombre: l.nombre, ...textoOpcional(l.sku), stock: marca !== undefined ? null : l.stockTotal, precioListaCentavos: base === null || mercado.sinCotizacion ? null : mercado.precioLista(base) }];
      });
      return {
        tipo: 'rotacion',
        ...rotacionProductos({ movimientos: movimientosDe([...ventas.docs, ...pedidos.docs, ...anulaciones.docs]), productos: lista, dias, criterio: d.criterio ?? 'unidades', monedaLista: principal.monedaVenta }),
        ...(marca ?? {}), truncado: ventas.truncado || pedidos.truncado || anulaciones.truncado,
      };
    }
    case 'sin-movimiento': {
      const [movs, prods] = await Promise.all([delPeriodo(c, 'movimientos', 'fecha', ventanaMs), productos()]);
      // Depende de «stock > 0»: con un conteo abierto y sin ser `adm` revelaría qué productos tienen stock, así que se oculta.
      const { marca } = await visibilidad();
      if (marca !== undefined) return { tipo: 'sin-movimiento', dias, total: null, filas: null, ...marca, truncado: false };
      const conStock: ProductoConStock[] = prods.flatMap(({ leido: l }) => (l.activo && l.stockTotal !== undefined && l.stockTotal > 0 ? [{ productoId: l.productoId, nombre: l.nombre, ...textoOpcional(l.sku), stock: l.stockTotal }] : []));
      const primero = candidatosSinMovimiento(conStock, new Set(movs.docs.map((m) => String(m.data['productoId']))));
      const ultimo = new Map<string, number | null>();
      await Promise.all(primero.candidatos.map(async (x) => {
        const r = await col('movimientos').where('productoId', '==', x.productoId).where('fecha', '<', new Date(p.hastaMs)).orderBy('fecha', 'desc').limit(1).get();
        const f = r.docs[0]?.data()['fecha'];
        ultimo.set(x.productoId, f === undefined ? null : msDe(f));
      }));
      // Con la lectura de la ventana truncada, un producto con movimientos pudo no verse: se confirma cada candidato con su último
      // movimiento y se descartan los que sí se movieron dentro de la ventana.
      const candidatos = primero.candidatos.filter((x) => { const u = ultimo.get(x.productoId) ?? null; return u === null || u < ventanaMs.desdeMs; });
      const total = primero.total - (primero.candidatos.length - candidatos.length);
      return { tipo: 'sin-movimiento', ...sinMovimiento({ dias, hastaMs: p.hastaMs, total, candidatos, ultimo }), truncado: movs.truncado };
    }
    case 'quiebres': {
      const [movs, prods] = await Promise.all([delPeriodo(c, 'movimientos', 'fecha', p), productos()]);
      // Depende de `saldoTotal`: oculto con cualquier conteo abierto para quien no es `adm`.
      const { marca } = await visibilidad();
      if (marca !== undefined) return { tipo: 'quiebres', quiebres: null, ...marca, truncado: false };
      const stockActual = new Map(prods.flatMap(({ leido: l }) => (l.stockTotal === undefined ? [] : [[l.productoId, l.stockTotal] as const])));
      return { tipo: 'quiebres', quiebres: quiebresDeStock({ movimientos: movimientosDe(movs.docs), nombres: nombresDe(prods), stockActual }), truncado: movs.truncado };
    }
    case 'operaciones': {
      if (d.subtipo === undefined) throw new HttpsError('invalid-argument', 'El reporte de operaciones pide el tipo de operación.');
      const [movs, prods] = await Promise.all([delPeriodo(c, 'movimientos', 'fecha', p, ['tipo', d.subtipo]), productos()]);
      return {
        tipo: 'operaciones',
        ...operacionesDeInventario({ subtipo: d.subtipo, movimientos: movimientosDe(movs.docs), nombres: nombresDe(prods), conCostos: adm, monedaCosto: monedaCostoDe(comercial), ...(d.ubicacionId !== undefined ? { ubicacionId: d.ubicacionId } : {}) }),
        truncado: movs.truncado,
      };
    }
    case 'pedidos': {
      const r = await pedidosDelPeriodo(c, p);
      return { tipo: 'pedidos', ...pedidosPorEstado({ operaciones: r.operaciones, rechazos: r.rechazos }), truncado: r.truncado };
    }
    case 'garantias': {
      const [unid, prods] = await Promise.all([acotada(col('unidades').orderBy('__name__')), productos()]);
      const { conteos, marca } = await visibilidad();
      const visibles = filtrarUnidadesLista(c.rol, conteos, unid.docs.map((u) => u.data as Record<string, unknown> & { estado: unknown; ubicacionId: unknown }));
      const unidades: UnidadGarantia[] = visibles.map((u) => {
        const v = u['ventaRef'] as { tipo?: unknown; id?: unknown } | undefined;
        return {
          productoId: String(u['productoId']), serie: String(u['serie']), estado: String(u['estado']),
          ...(typeof v?.tipo === 'string' && typeof v.id === 'string' ? { ventaRef: { tipo: v.tipo, id: v.id } } : {}),
          ...(typeof u['garantiaHasta'] === 'string' ? { garantiaHasta: u['garantiaHasta'] } : {}),
        };
      });
      const r = garantiasDeSeries({ unidades, nombres: nombresDe(prods), hoy: fechaLocal(new Date(c.e.ahora()).toISOString(), d.zona) });
      // Las disponibles de una ubicación en conteo se quitaron: el número que queda sería un stock parcial, así que se oculta.
      return { tipo: 'garantias', ...r, conteo: { ...r.conteo, disponible: marca !== undefined ? null : r.conteo.disponible }, ...(marca ?? {}), truncado: unid.truncado };
    }
  }
}

export const accionesInventarios: TablaImplementaciones = {
  // ---- Operaciones ------------------------------------------------------------------------------------------
  ingresar: accion({
    maxCaracteres: 256_000,
    esquema: objeto({ operacionId: ID, ubicacionId: UBICACION, lineas: z.array(LINEA_INGRESO).min(1).max(50).refine((l) => totalSeries(l) <= MAX_SERIES_POR_INGRESO, `Un ingreso admite hasta ${String(MAX_SERIES_POR_INGRESO)} series; divídalo en varios.`) }),
    ejecutar: (c, d) => sinRevelarSerie(c, d.ubicacionId, async () => {
      await exigirSinVariantes(c, d.lineas as unknown as LineaIngreso[]);
      return c.e.db.runTransaction((tx) =>
        ingresar(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), ubicacionId: d.ubicacionId, lineas: d.lineas as unknown as LineaIngreso[] }),
      );
    }),
  }),
  traspasar: accion({
    maxCaracteres: 256_000,
    esquema: objeto({ operacionId: ID, origenId: UBICACION, destinoId: UBICACION, lineas: z.array(LINEA_INGRESO).min(1).max(50) }),
    ejecutar: (c, d) =>
      c.e.db.runTransaction((tx) =>
        traspasar(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), origenId: d.origenId, destinoId: d.destinoId, lineas: d.lineas as unknown as LineaTraspaso[] }),
      ),
  }),
  ajustar: accion({
    esquema: objeto({
      operacionId: ID, motivo: TEXTO(500),
      lineas: z.array(objeto({ productoId: ID_PRODUCTO, ubicacionId: UBICACION, delta: z.number().int().min(-1_000_000).max(1_000_000) })).min(1).max(50),
    }),
    ejecutar: (c, d) =>
      c.e.db.runTransaction((tx) => ajustar(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), motivo: d.motivo, lineas: d.lineas as LineaAjuste[] })),
  }),
  solicitarMerma: accion({
    esquema: objeto({ operacionId: ID, productoId: ID_PRODUCTO, ubicacionId: UBICACION, cantidad: z.number().int().positive().max(1_000_000), series: SERIES.optional(), motivo: TEXTO(500) }),
    ejecutar: (c, d) =>
      c.e.db.runTransaction((tx) =>
        solicitarMerma(tx, {
          tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), productoId: d.productoId, ubicacionId: d.ubicacionId, cantidad: d.cantidad,
          ...(d.series !== undefined ? { series: d.series } : {}), motivo: d.motivo,
        }),
      ),
  }),
  resolverMerma: accion({
    esquema: objeto({ operacionId: ID, mermaId: ID, decision: z.enum(['aprobada', 'rechazada']), motivo: TEXTO(500).optional() }).refine(
      (d) => d.decision !== 'rechazada' || (d.motivo !== undefined && d.motivo.trim() !== ''),
      { message: 'El motivo del rechazo es obligatorio.', path: ['motivo'] },
    ),
    ejecutar: (c, d) =>
      c.e.db.runTransaction((tx) =>
        resolverMerma(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), mermaId: d.mermaId, decision: d.decision, ...(d.motivo !== undefined ? { motivo: d.motivo } : {}) }),
      ),
  }),
  abrirConteo: accion({
    esquema: objeto({ operacionId: ID, conteoId: ID, ubicacionId: UBICACION }),
    ejecutar: (c, d) =>
      c.e.db.runTransaction((tx) => abrirConteo(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), conteoId: d.conteoId, ubicacionId: d.ubicacionId })),
  }),
  registrarLineaConteo: accion({
    esquema: objeto({ operacionId: ID, conteoId: ID, productoId: ID_PRODUCTO, contado: z.number().int().nonnegative().max(1_000_000).optional(), series: z.array(z.string().min(1).max(60)).max(500).optional() }),
    ejecutar: async (c, d) => {
      const r = await c.e.db.runTransaction((tx) =>
        registrarLineaConteo(tx, {
          tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), conteoId: d.conteoId, productoId: d.productoId,
          ...(d.contado !== undefined ? { contado: d.contado } : {}), ...(d.series !== undefined ? { series: d.series } : {}),
        }),
      );
      // Conteo ciego: quien cuenta no recibe el teórico, aunque el módulo lo devolviera.
      const { teorico: _t, esperado: _e, ...resultado } = r.resultado as Record<string, unknown>;
      void _t; void _e;
      return { resultado, repetida: r.repetida };
    },
  }),
  cerrarConteo: accion({
    esquema: objeto({ operacionId: ID, conteoId: ID, sinContar: z.enum(['igual', 'cero']).optional() }),
    ejecutar: async (c, d) => {
      // Solo con 'cero' se consultan los productos con existencia en la ubicación: los que nadie contó se toman como 0.
      const sinContar = d.sinContar ?? 'igual';
      let productosConExistencia: string[] = [];
      if (sinContar === 'cero') {
        const conteo = (await c.e.firestore.doc(ruta(c.tenantId, 'conteos', d.conteoId)).get()).data();
        productosConExistencia = conteo === undefined ? [] : await productosConExistenciaEn(c, conteo);
      }
      return c.e.db.runTransaction((tx) => cerrarConteo(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), conteoId: d.conteoId, productosConExistencia, sinContar }));
    },
  }),
  cancelarConteo: accion({
    esquema: objeto({ operacionId: ID, conteoId: ID, motivo: z.string().trim().min(1).max(500) }),
    ejecutar: (c, d) =>
      c.e.db.runTransaction((tx) => cancelarConteo(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), conteoId: d.conteoId, motivo: d.motivo })),
  }),
  crearUbicacion: accion({
    esquema: objeto({ operacionId: ID, ubicacionId: UBICACION, nombre: TEXTO(60) }),
    ejecutar: (c, d) =>
      c.e.db.runTransaction((tx) => crearUbicacion(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), ubicacionId: d.ubicacionId, nombre: d.nombre })),
  }),
  /** Alta de un producto (solo `adm`); respeta el tope de productos del plan. Precios en centavos de la moneda base del mercado; costo en centavos de la moneda de costo del comercio (`monedaCostoDe`). */
  crearProducto: accion({
    esquema: objeto({
      operacionId: ID,
      producto: objeto({
        id: ID_PRODUCTO, nombre: TEXTO(120), categoria: TEXTO(60), marca: TEXTO(60).optional(), sku: SKU, activo: z.boolean().optional(),
        publicado: z.boolean().optional(), conSerie: z.boolean().optional(), garantiaMeses: GARANTIA.optional(), minimo: MINIMO.optional(),
        precioUSD: PRECIO, costoUSD: centavos.optional(), controlaStock: z.boolean().optional(),
      }),
    }),
    ejecutar: async (c, d) => {
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      return c.e.db.runTransaction((tx) =>
        crearProducto(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), producto: d.producto as unknown as EntradaProducto, comercial }),
      );
    },
  }),
  /**
   * Edición de la ficha de inventario (solo `adm`). Campo ausente = sin cambio; `null` vacía marca, garantía, mínimo o costo.
   * Nombre, categoría y precios no se vacían. `conSerie` no cambia tras el primer movimiento.
   */
  editarProducto: accion({
    esquema: objeto({
      operacionId: ID, productoId: ID_PRODUCTO,
      cambios: objeto({
        nombre: TEXTO(120).optional(), categoria: TEXTO(60).optional(), marca: TEXTO(60).nullable().optional(), activo: z.boolean().optional(),
        publicado: z.boolean().optional(), conSerie: z.boolean().optional(), garantiaMeses: GARANTIA.nullable().optional(),
        minimo: MINIMO.nullable().optional(), precioUSD: PRECIO.optional(), costoUSD: centavos.nullable().optional(),
      }),
    }),
    ejecutar: async (c, d) => {
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      return c.e.db.runTransaction((tx) =>
        actualizarProducto(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), productoId: d.productoId, cambios: d.cambios as unknown as CambiosProducto, comercial }),
      );
    },
  }),
  /** Cambia el precio base por mercado del tenant (solo `adm`): centavos de la moneda base de cada mercado. La auditoría guarda el precio anterior y el nuevo. */
  cambiarPrecioUSD: accion({
    esquema: objeto({ operacionId: ID, productoId: ID_PRODUCTO, precioUSD: PRECIO }),
    ejecutar: async (c, d) => {
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      return c.e.db.runTransaction((tx) =>
        actualizarProducto(tx, { tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), productoId: d.productoId, cambios: { precioUSD: d.precioUSD }, comercial }),
      );
    },
  }),
  /**
   * Importación de productos desde CSV (solo `adm`): CREA los nuevos y ACTUALIZA los existentes (se identifican por `id`;
   * celda vacía = sin cambio). Hasta 1000 filas. Con `simular: true` no escribe nada ni usa `operacionId`: devuelve
   * `{ simular: true, simulacion }` con el plan fila por fila. Sin `simular` exige `operacionId` y aplica por tandas
   * (una transacción por tanda, no «todo o nada» entre tandas); ver `importarCsvPorLotes`. El stock solo entra con
   * `cargaInicial`, en productos sin serie nuevos o ya existentes sin movimientos ni existencias.
   */
  importarProductosCsv: accion({
    maxCaracteres: 2_900_000,
    esquema: objeto({
      operacionId: ID.optional(), cargaInicial: z.boolean().optional(),
      simular: z.boolean().optional(), omitirErrores: z.boolean().optional(),
      /** Líneas con error que la persona vio en la simulación y acepta omitir; obligatoria con `omitirErrores`. */
      lineasOmitidas: z.array(z.number().int().min(2).max(1_001)).max(1_000).optional(),
      /** Texto CSV (compatibilidad). */
      csv: z.string().min(1).max(262_144).optional(),
      /** Bytes del archivo .csv o .xlsx en base64 (hasta 2 MB); se distingue por la firma, no por la extensión. */
      archivo: z.string().min(4).max(2_900_000).optional(),
    }).refine((d) => (d.csv === undefined) !== (d.archivo === undefined), { message: 'Envíe `archivo` (base64) o `csv`, uno solo.' }),
    ejecutar: async (c, d) => {
      const tabla = await leerTabla(c, d);
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      if (d.simular === true) {
        const simulacion = await simularImportacionCsv(lecturaSinBloqueo(c), {
          tenantId: c.tenantId, por: autor(c), csv: tabla, comercial, catalogo: catalogoDe(c), ...(d.cargaInicial !== undefined ? { cargaInicial: d.cargaInicial } : {}),
        });
        return { simular: true, simulacion };
      }
      if (d.operacionId === undefined) throw new HttpsError('invalid-argument', 'Falta operacionId: solo la simulación puede omitirlo.');
      const r = await importarCsvPorLotes(c.e.db, {
        tenantId: c.tenantId, operacionId: d.operacionId, por: autor(c), csv: tabla, comercial, presupuestoMs: PRESUPUESTO_IMPORTACION_MS, lectura: lecturaSinBloqueo(c), catalogo: catalogoDe(c),
        ...(d.lineasOmitidas !== undefined ? { lineasOmitidas: d.lineasOmitidas } : {}),
        ...(d.cargaInicial !== undefined ? { cargaInicial: d.cargaInicial } : {}), ...(d.omitirErrores !== undefined ? { omitirErrores: d.omitirErrores } : {}),
      });
      return { simular: false, ...r };
    },
  }),

  // ---- Lecturas ---------------------------------------------------------------------------------------------
  /**
   * Productos con existencias por almacén y disponibilidad (regla única de Inventarios). Sin costos. Para `caj`/`sup`, mientras hay
   * un conteo abierto, se aplica `visibilidad.ts`: la respuesta lleva `existenciasOcultas: true` y `conteosAbiertos`, y por producto
   * que controla stock las existencias de la ubicación en conteo, `stockTotal`, `bajoMinimo` y (si la tienda está en conteo)
   * `disponible` salen como `null`. `soloBajoMinimo` se RECHAZA en ese caso (filtrar por «bajo el mínimo» revelaría qué productos
   * están bajo el mínimo).
   */
  listarProductos: accion({
    esquema: objeto({ soloBajoMinimo: z.boolean().optional() }),
    ejecutar: async (c, d) => {
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      const [prods, exis] = await Promise.all([
        c.e.firestore.collection(ruta(c.tenantId, 'productos')).get(),
        c.e.firestore.collection(ruta(c.tenantId, 'existencias')).get(),
      ]);
      const { conteos, ubicaciones } = await conteosAbiertos(c);
      const marca = marcaOcultamiento(c.rol, conteos);
      if (marca !== undefined && d.soloBajoMinimo === true) {
        throw new HttpsError('failed-precondition', 'El filtro «bajo el mínimo» no está disponible mientras hay un conteo abierto.', { codigo: 'existencias-ocultas', ...marca });
      }
      const porProducto = new Map<string, Record<string, number>>();
      for (const x of exis.docs) {
        const dd = x.data();
        if (typeof dd['productoId'] === 'string' && typeof dd['ubicacionId'] === 'string' && typeof dd['cantidad'] === 'number') {
          porProducto.set(dd['productoId'], { ...(porProducto.get(dd['productoId']) ?? {}), [dd['ubicacionId']]: dd['cantidad'] });
        }
      }
      const productos = prods.docs
        .map((p) => ({ leido: leerDocumentoProducto(p.id, p.data(), comercial), bajoMinimo: p.data()['bajoMinimo'] === true }))
        .filter((p) => d.soloBajoMinimo !== true || p.bajoMinimo)
        .map(({ leido: p, bajoMinimo }) => {
          const existencias = porProducto.get(p.productoId) ?? {};
          const visible = proyectarProducto(c.rol, conteos, {
            ...(p.stockTotal !== undefined ? { stockTotal: p.stockTotal } : {}), bajoMinimo, existencias,
            disponible: esDisponible({ activo: p.activo, ...(p.stockTotal !== undefined ? { stockTotal: p.stockTotal } : {}) }, existencias[UBICACION_DISPONIBILIDAD] ?? 0),
          }, ubicaciones);
          return {
            id: p.productoId, nombre: p.nombre, categoria: p.categoria ?? '', marca: p.marca, sku: p.sku, activo: p.activo, publicado: p.publicado, conSerie: p.conSerie,
            garantiaMeses: p.garantiaMeses, minimo: p.minimo, precioCentavosUSD: p.precioCentavos, stockTotal: visible.stockTotal, bajoMinimo: visible.bajoMinimo,
            existencias: visible.existencias, disponible: visible.disponible, sinPrecio: mercadosSinPrecio(p, comercial),
          };
        });
      return { productos, ...(marca ?? {}) };
    },
  }),
  ubicaciones: accion({
    esquema: VACIO,
    ejecutar: async (c) => ({ ubicaciones: (await c.e.firestore.collection(ruta(c.tenantId, 'ubicaciones')).get()).docs.map((u) => ({ id: u.id, ...u.data() })) }),
  }),
  costos: accion({
    esquema: VACIO,
    ejecutar: async (c) => ({ costos: (await c.e.firestore.collection(ruta(c.tenantId, 'costos')).get()).docs.filter((x) => typeof x.data()['costoUSD'] === 'number').map((x) => ({ productoId: x.id, costoUSD: x.data()['costoUSD'] })) }),
  }),
  /**
   * Búsqueda por serie: estado, almacén, venta y vencimiento de garantía. Una serie a la vez: confirma que existe y está disponible
   * en su ubicación, sin lista ni número de disponibles; es lo que permite vender un producto con serie escrita o escaneada
   * aunque su almacén esté en conteo (no se oculta a propósito). Límite conocido: no hay tope de intentos, así que series
   * predecibles (consecutivas) pueden enumerarse una a una.
   * Con `porInicio` (solo `sup` y `adm`) busca por el comienzo de la serie, desde 4 caracteres, con 10 resultados como máximo.
   * Es un oráculo de enumeración acotado: con un conteo abierto se aplica el mismo ocultamiento que en `series` (no se devuelven
   * disponibles de la ubicación en conteo) y hay límite de tasa: 30 por minuto por usuario y 300 por hora por tenant.
   */
  buscarSerie: accion({
    esquema: objeto({ serie: TEXTO(60), productoId: ID_PRODUCTO.optional(), porInicio: z.literal(true).optional() }),
    ejecutar: async (c, d) => {
      if (d.porInicio !== true) {
        // No distingue mayúsculas (`serieBusqueda`) y suma la serie exacta, para las unidades que el relleno aún no tocó.
        const consultar = async (campo: 'serie' | 'serieBusqueda', valor: string): Promise<Record<string, unknown>[]> => {
          let q = c.e.firestore.collection(ruta(c.tenantId, 'unidades')).where(campo, '==', valor);
          if (d.productoId !== undefined) q = q.where('productoId', '==', d.productoId);
          return (await q.limit(20).get()).docs.map(unidadDe);
        };
        const [porNorma, exactas] = await Promise.all([consultar('serieBusqueda', normalizarSerieBusqueda(d.serie)), consultar('serie', d.serie)]);
        return { unidades: unirUnidades(porNorma, exactas).slice(0, 20) };
      }
      if (c.rol !== 'sup' && c.rol !== 'adm') throw new HttpsError('permission-denied', 'No tiene permiso para buscar por el comienzo de la serie.');
      const prefijo = d.serie.trim();
      if (prefijo.length < MIN_PREFIJO_SERIE) throw new HttpsError('invalid-argument', `Escriba al menos ${MIN_PREFIJO_SERIE} caracteres de la serie.`);
      await limitarBusquedaSerie(c);
      // Con `productoId` se filtra en memoria sobre una ventana acotada: igualdad más rango sobre otro campo pediría un índice compuesto.
      const { conteos } = await conteosAbiertos(c);
      const marca = marcaOcultamiento(c.rol, conteos);
      const tope = d.productoId === undefined && marca === undefined ? MAX_RESULTADOS_SERIE : VENTANA_BUSQUEDA_SERIE;
      // Sin distinguir mayúsculas (rango sobre `serieBusqueda`), unido al rango sobre la serie (unidades aún sin relleno).
      const porRango = async (campo: 'serie' | 'serieBusqueda', desde: string): Promise<Record<string, unknown>[]> =>
        (await c.e.firestore.collection(ruta(c.tenantId, 'unidades')).where(campo, '>=', desde).where(campo, '<', `${desde}\uf8ff`).orderBy(campo).limit(tope).get()).docs.map(unidadDe);
      const [porNorma, porSerie] = await Promise.all([porRango('serieBusqueda', normalizarSerieBusqueda(prefijo)), porRango('serie', prefijo)]);
      let unidades = unirUnidades(porNorma, porSerie).sort((a, b) => String(a['serie']).toLowerCase().localeCompare(String(b['serie']).toLowerCase())).slice(0, tope);
      if (d.productoId !== undefined) unidades = unidades.filter((u) => u['productoId'] === d.productoId);
      if (marca !== undefined) unidades = filtrarUnidadesLista(c.rol, conteos, unidades as never) as unknown as typeof unidades;
      return { unidades: unidades.slice(0, MAX_RESULTADOS_SERIE), ...(marca ?? {}) };
    },
  }),
  /**
   * Unidades con serie de un producto (sin costos: la unidad no guarda costo). Filtros de igualdad, que no piden índice
   * compuesto. Devuelve solo los campos de la vista (la referencia de venta como id de venta).
   */
  series: accion({
    esquema: objeto({ productoId: ID_PRODUCTO, ubicacionId: UBICACION.optional(), soloDisponibles: z.boolean().optional(), limite: LIMITE.optional() }),
    ejecutar: async (c, d) => {
      let q = c.e.firestore.collection(ruta(c.tenantId, 'unidades')).where('productoId', '==', d.productoId);
      if (d.ubicacionId !== undefined) q = q.where('ubicacionId', '==', d.ubicacionId);
      if (d.soloDisponibles === true) q = q.where('estado', '==', 'disponible');
      // Los conteos se leen ANTES de la consulta: con ocultamiento, el número de filas devuelto no puede depender de cuántas
      // unidades se ocultan (variando `limite` se contarían). Entonces se lee el conjunto completo (con un tope alto), se
      // quitan las ocultas y SOLO después se aplica `limite`. No hay cursor: la respuesta no tiene otra vía de paginación.
      const { conteos } = await conteosAbiertos(c);
      const marca = marcaOcultamiento(c.rol, conteos);
      const snap = await q.limit(marca === undefined ? (d.limite ?? 200) : TOPE_SERIES_CON_OCULTAMIENTO).get();
      const unidades = snap.docs.map((u) => {
        const x = datosDe(u);
        const ref = x['ventaRef'] as { id?: unknown } | undefined;
        return {
          productoId: x['productoId'], serie: x['serie'], estado: x['estado'], ubicacionId: x['ubicacionId'],
          ...(typeof ref?.id === 'string' ? { ventaRef: ref.id } : {}),
          ...(typeof x['garantiaHasta'] === 'string' ? { garantiaHasta: x['garantiaHasta'] } : {}),
        };
      });
      unidades.sort((a, b) => String(a.serie).localeCompare(String(b.serie)));
      // Con un conteo abierto, `caj`/`sup` no reciben las unidades disponibles de la ubicación en conteo (su número es el stock).
      if (marca === undefined) return { unidades };
      return { unidades: filtrarUnidadesLista(c.rol, conteos, unidades).slice(0, d.limite ?? 200), ...marca };
    },
  }),
  /**
   * Movimientos. El costo unitario (`costoUSDUnit`) es solo del administrador. Los filtros `tipo` y `uid` (autor) se
   * aplican sobre una ventana de los últimos 1000 movimientos del resto de los filtros, para no exigir índices
   * compuestos nuevos.
   */
  movimientos: accion({
    esquema: objeto({
      productoId: ID_PRODUCTO.optional(), desde: MS.optional(), hasta: MS.optional(), limite: LIMITE.optional(),
      tipo: z.string().regex(/^[a-z][a-z-]{0,29}$/).optional(), uid: z.string().min(1).max(128).optional(),
    }),
    ejecutar: async (c, d) => {
      validarRango(d.desde, d.hasta);
      const limite = d.limite ?? 100;
      const filtraEnMemoria = d.tipo !== undefined || d.uid !== undefined;
      let q = c.e.firestore.collection(ruta(c.tenantId, 'movimientos')).orderBy('fecha', 'desc');
      if (d.productoId !== undefined) q = q.where('productoId', '==', d.productoId);
      if (d.desde !== undefined) q = q.where('fecha', '>=', new Date(d.desde));
      if (d.hasta !== undefined) q = q.where('fecha', '<=', new Date(d.hasta));
      // Se pide uno más que el límite para saber si la lista vino cortada; con filtros en memoria la ventana es de 1000.
      const ventana = filtraEnMemoria ? 1000 : limite + 1;
      const docs = (await q.limit(ventana).get()).docs;
      const coinciden = docs
        .map(datosDe)
        .filter((m) => (d.tipo === undefined || m['tipo'] === d.tipo) && (d.uid === undefined || m['por'] === d.uid));
      const cortada = coinciden.length > limite || (filtraEnMemoria && docs.length === ventana);
      const filas = coinciden.slice(0, limite);
      const sinCostos = c.rol === 'adm' ? filas : filas.map(({ costoUSDUnit: _costo, ...resto }) => { void _costo; return resto; });
      // Con un conteo abierto, `sup` no recibe saldos (D3): los movimientos se entregan, sin `saldoTotal` ni `saldoUbicacion` de la ubicación en conteo.
      const { conteos } = await conteosAbiertos(c);
      const marca = marcaOcultamiento(c.rol, conteos);
      if (marca === undefined) return { movimientos: sinCostos, cortada };
      return { movimientos: sinCostos.map((m) => proyectarMovimiento(c.rol, conteos, m)), cortada, ...marca };
    },
  }),
  mermas: accion({
    esquema: objeto({ estado: z.enum(['solicitada', 'aprobada', 'rechazada']).optional(), limite: LIMITE.optional() }),
    ejecutar: async (c, d) => {
      const limite = d.limite ?? 100;
      // Más recientes primero. Con `estado`, el filtro se aplica en memoria sobre una ventana de las 1000 más recientes: ordenar y
      // filtrar por igualdad a la vez pediría un índice compuesto (estado + solicitadaEn) en `firestore.indexes.json`, que no es de
      // este módulo; ordenar por un solo campo no pide índice. Límite: una merma de ese estado más vieja que las 1000 últimas no sale.
      const filtra = d.estado !== undefined;
      const ventana = filtra ? 1000 : limite + 1;
      const docs = (await c.e.firestore.collection(ruta(c.tenantId, 'mermas')).orderBy('solicitadaEn', 'desc').limit(ventana).get()).docs;
      const coinciden = docs.filter((m) => !filtra || m.data()['estado'] === d.estado);
      return {
        mermas: coinciden.slice(0, limite).map((m) => ({ id: m.id, ...m.data() })),
        cortada: coinciden.length > limite || (filtra && docs.length === ventana),
      };
    },
  }),
  /**
   * Conteo ciego: quien cuenta ve sus líneas y la lista de productos a contar, nunca los teóricos ni nada derivado de las
   * existencias. `resultado` (teórico, contado, diferencia por producto) lo reciben `sup`/`adm` SOLO con el conteo cerrado;
   * con el conteo abierto no se lee `conteoTeoricos` ni `existencias`.
   */
  conteo: accion({
    esquema: objeto({ conteoId: ID }),
    ejecutar: async (c, d) => {
      const conteo = (await c.e.firestore.doc(ruta(c.tenantId, 'conteos', d.conteoId)).get()).data();
      if (conteo === undefined) throw new HttpsError('not-found', 'El conteo no existe.');
      const lineas = await c.e.firestore.collection(ruta(c.tenantId, 'conteoLineas')).where('conteoId', '==', d.conteoId).limit(500).get();
      const filas = lineas.docs.map(datosDe);
      if (conteo['estado'] === 'cancelado') return { conteo, lineas: filas };
      if (conteo['estado'] !== 'cerrado') {
        // Conteo abierto, para TODOS los roles: lo que hay que contar (id, nombre, sku, serie) y nada que dependa de las
        // existencias: ni cantidades, ni «bajo el mínimo», ni cuántos faltan (su variación al contar delataría qué productos
        // tienen stock). El cierre cuenta en 0 lo no contado y lo informa en su resultado.
        const comercial = await c.e.comercialDelTenant(c.tenantId);
        const prods = await c.e.firestore.collection(ruta(c.tenantId, 'productos')).get();
        const productos = prods.docs
          .map((p) => leerDocumentoProducto(p.id, p.data(), comercial))
          .filter((p) => p.stockTotal !== undefined)
          .map((p) => ({ productoId: p.productoId, nombre: p.nombre, sku: p.sku, categoria: p.categoria ?? '', ...(p.marca !== undefined ? { marca: p.marca } : {}), conSerie: p.conSerie }))
          .sort((x, y) => x.nombre.localeCompare(y.nombre));
        return { conteo, lineas: filas, productos };
      }
      // D9: `caj` no recibe las líneas que el cierre generó para lo no contado (`origen` «cierre-como-cero»): revelarían qué
      // productos tenían existencia. Tampoco esos productos en la lista del conteo.
      if (c.rol === 'caj') {
        const propias = filas.filter((l) => l['origen'] !== ORIGEN_COMO_CERO);
        return { conteo: conteoParaCaj(conteo, filas), lineas: propias };
      }
      const teoricos = await c.e.firestore.collection(ruta(c.tenantId, 'conteoTeoricos')).where('conteoId', '==', d.conteoId).limit(500).get();
      const porProducto = new Map(teoricos.docs.map((t) => [String(t.data()['productoId']), Number(t.data()['cantidad'])]));
      const resultado = filas.map((l) => {
        const teorico = porProducto.get(String(l['productoId'])) ?? 0;
        const contado = Number(l['contado']);
        return { productoId: l['productoId'], teorico, contado, diferencia: contado - teorico };
      });
      return { conteo, lineas: filas, resultado };
    },
  }),
  conteos: accion({
    esquema: objeto({ estado: z.enum(['abierto', 'cerrado', 'cancelado']).optional(), limite: LIMITE.optional() }),
    ejecutar: async (c, d) => {
      let q = c.e.firestore.collection(ruta(c.tenantId, 'conteos')).limit(d.limite ?? 50);
      if (d.estado !== undefined) q = q.where('estado', '==', d.estado);
      const docs = (await q.get()).docs;
      if (c.rol !== 'caj') return { conteos: docs.map((x) => ({ id: x.id, ...x.data() })) };
      // D9: a `caj` se le quitan los productos tomados «como 0» (hay que leer sus líneas) y `mermas`, como en `conteo`.
      const conteos = await Promise.all(
        docs.map(async (x) => {
          const datos = x.data() as Record<string, unknown>;
          if (datos['estado'] !== 'cerrado') return { id: x.id, ...conteoParaCaj(datos, []) };
          const lineas = (await c.e.firestore.collection(ruta(c.tenantId, 'conteoLineas')).where('conteoId', '==', x.id).limit(500).get()).docs.map(datosDe);
          const { mermas: _m, ...resto } = conteoParaCaj(datos, lineas);
          void _m;
          return { id: x.id, ...resto };
        }),
      );
      return { conteos };
    },
  }),
  /**
   * Descarga total del inventario, solo `adm`: devuelve FILAS de cinco hojas (el panel escribe el .xlsx), no bytes. Productos con
   * costos, existencias por almacén, series (hasta 20.000), los últimos 5.000 movimientos (`recortado` avisa si había más) y el margen por
   * mercado con el tipo de cambio de hoy. No incluye ventas ni cajas (son del POS).
   */
  exportarTotal: accion({
    esquema: VACIO,
    ejecutar: async (c) => {
      if (c.rol !== 'adm') throw new HttpsError('permission-denied', 'Solo el administrador descarga todo el inventario.');
      await limitarExportacionTotal(c);
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      const col = (n: string) => c.e.firestore.collection(ruta(c.tenantId, n));
      const [prods, costos, ubic, exis, unid, movs] = await Promise.all([
        col('productos').get(), col('costos').get(), col('ubicaciones').get(), col('existencias').get(),
        col('unidades').orderBy('__name__').limit(MAX_SERIES_EXPORTACION + 1).get(),
        col('movimientos').orderBy('fecha', 'desc').limit(MAX_MOVIMIENTOS_EXPORTACION + 1).get(),
      ]);
      const costo = new Map(costos.docs.map((x) => [x.id, x.data()['costoUSD']]));
      const productos = prods.docs.map((x) => productoExportable(leerDocumentoProducto(x.id, x.data(), comercial), comercial, costo.get(x.id)))
        .sort((x, y) => x.nombre.localeCompare(y.nombre, 'es'));
      const cotizaciones: Record<string, CotizacionTotal> = {};
      for (const m of comercial.mercados) {
        if (m.tipoCambio == null) continue;
        try {
          const k = await leerCotizacionDe(c.e.almacenCotizaciones, m.id, c.e.ahora(), { tenantId: c.tenantId, comercial });
          cotizaciones[m.id] = { par: k.par, valor: k.valor, fecha: k.fecha };
        } catch (error) {
          if (!(error instanceof SinCotizacionUtilizable)) throw error;
        }
      }
      const resultado = armarExportacionTotal({
        productos, comercial, cotizaciones,
        almacenes: ubic.docs.map((u) => ({ id: u.id, nombre: typeof u.data()['nombre'] === 'string' ? String(u.data()['nombre']) : u.id })),
        existencias: exis.docs.map(datosDe).filter((x) => typeof x['productoId'] === 'string' && typeof x['ubicacionId'] === 'string' && typeof x['cantidad'] === 'number')
          .map((x) => ({ productoId: String(x['productoId']), ubicacionId: String(x['ubicacionId']), cantidad: Number(x['cantidad']) })),
        unidades: unid.docs.map(unidadDe).map((x) => ({
          productoId: String(x['productoId']), serie: String(x['serie']), estado: String(x['estado']), ubicacionId: String(x['ubicacionId']),
          ...(typeof x['garantiaHasta'] === 'string' ? { garantiaHasta: x['garantiaHasta'] } : {}),
        })),
        movimientos: movs.docs.map(datosDe).map((m) => {
          const ref = m['referencia'] as { tipo?: unknown; id?: unknown } | undefined;
          return {
            fecha: fechaIso(m['fecha']), tipo: String(m['tipo']), productoId: String(m['productoId']), ubicacionId: String(m['ubicacionId']), delta: Number(m['delta']),
            ...(typeof ref?.tipo === 'string' ? { referencia: `${ref.tipo}:${String(ref.id ?? '')}` } : {}),
          };
        }),
      });
      // D8: cada descarga total queda en la auditoría (quién, cuándo, filas por hoja), antes de entregarla.
      await c.e.db.runTransaction(async (tx) => registrarDescargaTotal(tx, { tenantId: c.tenantId, por: autor(c), resultado }));
      return resultado;
    },
  }),
  exportarCsv: accion({
    esquema: objeto({ conCostos: z.boolean().optional() }),
    ejecutar: async (c, d) => {
      const conCostos = d.conCostos === true;
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      if (conCostos && c.rol !== 'adm') throw new HttpsError('permission-denied', 'Solo el administrador exporta costos.');
      const [prods, costos] = await Promise.all([
        c.e.firestore.collection(ruta(c.tenantId, 'productos')).get(),
        conCostos ? c.e.firestore.collection(ruta(c.tenantId, 'costos')).get() : Promise.resolve(undefined),
      ]);
      const costo = new Map(costos?.docs.map((x) => [x.id, x.data()['costoUSD']]) ?? []);
      const filas = prods.docs.map((x) => productoExportable(leerDocumentoProducto(x.id, x.data(), comercial), comercial, costo.get(x.id)));
      return { csv: exportarProductosCsv(filas, comercial) };
    },
  }),
  /**
   * Resumen del período para el Tablero (plan §2.2: T8 pedidos de WhatsApp, T9 movimientos, T10 alertas) e ingresos de mercadería
   * a costo vigente (D3; el valor solo para `adm`, D5). Recibe el período ya resuelto `{desde, hasta, zona}` (contrato entre
   * sesiones). Pedidos: confirmados y anulados POR LA FECHA DE SU OPERACIÓN; el dinero es «a precio de lista» (D1) y la anulación
   * resta el valor de su confirmación original. Rechazados por stock: pedidos distintos auditados en el período.
   */
  resumenPeriodo: accion({
    esquema: objeto({ desde: z.string().max(40), hasta: z.string().max(40), zona: z.string().max(64) }),
    ejecutar: async (c, d) => {
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      const p = periodoValido(d, comercial);
      await limitarReportes(c);
      const [movs, pedidos] = await Promise.all([delPeriodo(c, 'movimientos', 'fecha', p), pedidosDelPeriodo(c, p)]);
      const rechazados = new Set(pedidos.rechazos.map((r) => r.pedidoId)).size;
      // Las alertas se leen ANTES de los conteos abiertos; si al final hay ocultamiento, se descartan.
      const alertas = await alertasInventario(c, false);
      const { conteos } = await conteosAbiertos(c);
      const oculto = marcaOcultamiento(c.rol, conteos) !== undefined;
      return resumirPeriodoInventario({
        movimientos: movs.docs.map((m) => movimientoReporte(m.data)),
        operacionesPedido: pedidos.operaciones,
        rechazados,
        alertas: oculto ? null : alertas,
        conCostos: c.rol === 'adm',
        monedaCosto: monedaCostoDe(comercial),
        truncado: movs.truncado || pedidos.truncado,
      });
    },
  }),
  /**
   * Reportes de la página de Reportes (`sup` y `adm`): kardex, valorización, rotación, sin movimiento, quiebres, operaciones, pedidos de
   * WhatsApp por estado y garantías. Los costos solo llegan a `adm`; con un conteo abierto a quien no es `adm` se le entregan `null`
   * en lo que se calcula con saldos o stock y la respuesta lleva la marca de ocultamiento. Los reportes de período acotan cada lectura
   * con `TOPE_RESUMEN_PERIODO` y dicen `truncado`; valorización y garantías leen colecciones completas (productos, existencias,
   * unidades) y tienen además un límite propio de 5 por minuto. Sin datos personales: nunca la nota del pedido ni datos del cliente.
   */
  reporte: accion({
    esquema: REPORTE,
    ejecutar: (c, d) => reporteInventario(c, d),
  }),
};
