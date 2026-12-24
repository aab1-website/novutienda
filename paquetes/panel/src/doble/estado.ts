import { fechaEnZona, type RedondeoPorMoneda, type Rol } from '@novutienda/nucleo';
import { ErrorApi } from '../api/errores.js';
import { UBICACIONES } from '../api/tipos.js';
import type {
  AprobacionPos, Carrusel, ConteoAbierto, MarcaOcultamiento, CobroCredito, ConfigPos, TotalesMoneda, ConfigSitio, ConteoVista, CotizacionesVigentes, CreditoVista, EntradaAuditoriaVista,
  EntradaHistorialTipoCambio, FichaWeb, NegocioSitio, Medio, MedioLogo, MermaVista, MovimientoCaja, MovimientoVista, PlantillaRecibo, ProductoPanel, Recibo, Seccion, SubidaVista, TipoSubida, TurnoPos,
  UbicacionId, UnidadSerie, UsuarioVista, VentaPos, VistaComercial,
  Tablero,
} from '../api/tipos.js';

/** Producto interno del doble: igual que ProductoPanel pero con el costo siempre presente. */
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type ProductoInterno = Mutable<Omit<ProductoPanel, 'bajoMinimo' | 'disponible' | 'costoUSD' | 'existencias'>> & { costoUSD: number; existencias: Record<UbicacionId, number> };

export interface EstadoDoble {
  productos: Map<string, ProductoInterno>;
  unidades: Map<string, UnidadSerie>;
  movimientos: MovimientoVista[];
  operaciones: Map<string, { hash: string; resultado: Record<string, unknown> }>;
  mermas: MermaVista[];
  conteos: Map<string, ConteoVista & { teoricos: Map<string, number> }>;
  cotizaciones: CotizacionesVigentes;
  /** Tipo de cambio manual por mercado: la referencia del banco central que quedó debajo, el manual vigente y el historial (el más nuevo primero). */
  tipoCambio: Record<string, { referencia: CotizacionesVigentes[string]; manual: { valor: number; fecha: string; actualizadoEn: string; por: string } | null; historial: EntradaHistorialTipoCambio[] }>;
  turnos: Map<string, TurnoPos>;
  ventas: Map<string, VentaPos>;
  aprobaciones: Map<string, AprobacionPos>;
  movCaja: Map<string, MovimientoCaja>;
  creditos: Map<string, CreditoVista & { cobrosPorMedio: Record<string, number> }>;
  cobros: Map<string, CobroCredito>;
  recibos: Map<string, Recibo>;
  contadorRecibo: Map<string, number>;
  configPos: ConfigPos;
  plantilla: PlantillaRecibo;
  auditoria: EntradaAuditoriaVista[];
  fichas: Map<string, FichaWeb>;
  medios: Map<string, Medio>;
  /** Logo vigente del negocio (un solo logo): su medio y el instante de la última subida; `null` si no hay. */
  logo: { medio: MedioLogo; actualizadoEn: number } | null;
  subidas: Map<string, Omit<SubidaVista, 'tipo'> & { tipo: TipoSubida; productoId: string; bytes: number; /** Instante (reloj real) de la primera consulta de estado: sirve al disparador simulado. */ consultadaDesde?: number }>;
  /** Disparador de Storage simulado: resuelve la subida `demoraMs` después de la primera consulta de estado (`Infinity` = disparador caído). */
  disparador: { demoraMs: number; rechazo?: string };
  secciones: Seccion[];
  carruseles: Map<string, Carrusel>;
  configSitio: ConfigSitio | null;
  /** `sitio/negocio`: lo guardado y su versión (0 = sin guardar). */
  negocioSitio: { negocio: NegocioSitio | null; version: number };
  cambiosSinPublicar: number;
  ultimoCambioEn: string;
  publicadoEn: string | null;
  publicadoAutomatico: { en: string; motivo: 'producto' | 'redondeo' | 'logo' } | null;
  versionPublicada: number;
  /** Aviso de sitio incompleto que devuelve el tablero; una publicación correcta lo deja en `null`. */
  avisoSitio: Tablero['avisoSitio'];
  /** Resultado de la última reconstrucción que devuelve el tablero; publicar lo deja en «completada». Una prueba puede sembrar una falla. */
  ultimaReconstruccion: Tablero['ultimaReconstruccion'];
  usuarios: Mutable<UsuarioVista>[];
  /** Módulos encendidos del negocio (el doble los enciende todos; una prueba puede apagar alguno). */
  modulos: string[];
  /** Mercados y monedas del comercio (por omisión, el de tres monedas de referencia). Una prueba puede reemplazarlo. */
  comercial: VistaComercial;
  /** Reglas de redondeo por moneda de venta que devuelve `pos.cotizaciones`. */
  redondeo: RedondeoPorMoneda;
  /** La sesión es del operador de NovuTienda (propietario): solo él fija el redondeo. El administrador del comercio solo lo ve. */
  operador: boolean;
  /** Cuentas de Firebase Auth que existen pero aún no son miembros de este negocio (el panel no crea cuentas). */
  cuentasSinRol: Mutable<UsuarioVista>[];
  /** Invitaciones: instantes de los envíos de la última hora (límite de 5 por hora) y uid de las cuentas nacidas con una invitación. */
  invitaciones: { envios: number[]; cuentasCreadas: Set<string>; siguiente: number };
  bytesOriginales: number;
  /**
   * Importación de productos por tandas (como el servidor, que parte el archivo por peso de escrituras): `filasPorTanda`
   * fija el tamaño de la tanda y `fallaEnTanda` (base 1) detiene el proceso en esa tanda, para ensayar `completa: false`.
   */
  importacion: { filasPorTanda: number; fallaEnTanda?: number };
}

const HTTPS_DE_MODULO: Readonly<Record<string, string>> = {
  'entrada-invalida': 'invalid-argument', 'no-autorizado': 'permission-denied', 'sin-permiso': 'permission-denied', 'no-encontrado': 'not-found',
  'producto-inexistente': 'not-found', 'venta-inexistente': 'not-found', 'aprobacion-inexistente': 'not-found', 'credito-inexistente': 'not-found',
  'operacion-conflicto': 'already-exists', conflicto: 'already-exists', 'request-en-uso': 'already-exists', limite: 'resource-exhausted',
  'cuota-excedida': 'resource-exhausted', 'proforma-inexistente': 'not-found', 'moneda-no-ofrecida': 'invalid-argument', 'limite-del-plan': 'failed-precondition', 'limite-invitaciones': 'resource-exhausted', 'limite-tipo-cambio': 'resource-exhausted',
};

/** Error del módulo con su código HTTPS (por omisión `failed-precondition`). */
export function fallo(codigo: string, mensaje = codigo, extra: Record<string, unknown> = {}): ErrorApi {
  return new ErrorApi(HTTPS_DE_MODULO[codigo] ?? 'failed-precondition', mensaje, { codigo, ...extra });
}

export interface Contexto {
  readonly e: EstadoDoble;
  readonly uid: string;
  readonly rol: Rol;
  readonly ahora: number;
  readonly tenantId: string;
}

export const iso = (ms: number): string => new Date(ms).toISOString();
/** Día civil en la zona del mercado principal del doble (BO, America/La_Paz), como lo resuelve el núcleo: sin desfase fijo. */
export const fechaLaPaz = (ms: number): string => fechaEnZona(ms, 'America/La_Paz');

export function auditar(c: Contexto, accion: string, ruta: string, motivo?: string): void {
  c.e.auditoria.push({
    id: `a-${c.e.auditoria.length + 1}`, fecha: iso(c.ahora), uid: c.uid, rol: c.rol, accion, ruta,
    ...(motivo !== undefined ? { motivo } : {}),
  });
}

export function exigirRol(c: Contexto, permitidos: readonly Rol[]): void {
  if (!permitidos.includes(c.rol)) throw fallo('no-autorizado', 'Sin permiso');
}

export function crearEstado(ahora: number): EstadoDoble {
  const mk = (id: string, nombre: string, categoria: string, marca: string, conSerie: boolean, garantia: number | undefined, bo: number, ar: number, costo: number, minimo: number, ex: [number, number, number]): ProductoInterno => ({
    id, nombre, categoria, marca, sku: id.toUpperCase(), activo: true, publicado: true, conSerie,
    ...(garantia !== undefined ? { garantiaMeses: garantia } : {}), minimo, precioUSD: { bo, ar }, costoUSD: costo,
    stockTotal: ex[0] + ex[1] + ex[2], existencias: { tienda: ex[0], 'deposito-1': ex[1], 'deposito-2': ex[2] },
  });
  const productos = new Map<string, ProductoInterno>();
  for (const p of [
    mk('tv-55', 'Televisor 55 pulgadas', 'televisores', 'Aurora', true, 12, 45000, 48000, 30000, 2, [3, 2, 0]),
    mk('cel-a1', 'Celular A1 128 GB', 'celulares', 'Nova', true, 6, 18000, 19000, 12000, 2, [2, 0, 0]),
    mk('cable-hdmi', 'Cable HDMI 2 m', 'accesorios', 'Cabletec', false, undefined, 800, 900, 300, 10, [25, 10, 0]),
    mk('parlante', 'Parlante portátil', 'audio', 'Sonar', false, 3, 2500, 2700, 1500, 3, [1, 0, 0]),
    mk('audifonos', 'Audífonos inalámbricos', 'audio', 'Sonar', false, undefined, 1500, 1600, 800, 2, [0, 0, 5]),
  ]) productos.set(p.id, p);

  const unidades = new Map<string, UnidadSerie>();
  const serie = (productoId: string, s: string, u: UbicacionId): void => void unidades.set(`${productoId}__${s}`, { productoId, serie: s, estado: 'disponible', ubicacionId: u });
  ['TV55-001', 'TV55-002', 'TV55-003'].forEach((s) => serie('tv-55', s, 'tienda'));
  ['TV55-004', 'TV55-005'].forEach((s) => serie('tv-55', s, 'deposito-1'));
  ['CELA1-001', 'CELA1-002'].forEach((s) => serie('cel-a1', s, 'tienda'));

  return {
    productos, unidades, movimientos: [], operaciones: new Map(), mermas: [], conteos: new Map(),
    cotizaciones: {
      BO: { cotizacionId: 'BO-demo', par: 'BOB/USD', valor: 6.96, fecha: iso(ahora).slice(0, 10), fuente: 'BCB', estado: 'vigente' },
      AR: { cotizacionId: 'AR-demo', par: 'ARS/USD', valor: 1000, fecha: iso(ahora).slice(0, 10), fuente: 'BNA', estado: 'vigente' },
    },
    tipoCambio: {},
    turnos: new Map(), ventas: new Map(), aprobaciones: new Map(), movCaja: new Map(), creditos: new Map(), cobros: new Map(),
    recibos: new Map(), contadorRecibo: new Map(),
    configPos: {
      negocio: { nombre: 'Negocio de ejemplo', direccion: 'Calle Ejemplo 123', telefono: '70000000' },
      colores: { primario: '#0077b3', secundario: '#f4f6f9' },
      mediosHabilitados: ['efectivo', 'qr', 'transferencia', 'credito'], monedaPorDefecto: 'BOB',
      topesDescuentoBp: { caj: 500, sup: 10000, adm: 10000 }, textoRecibo: 'Gracias por su compra.', serieRecibo: 'A',
    },
    plantilla: { negocio: { nombre: 'Negocio de ejemplo', direccion: 'Calle Ejemplo 123', telefono: '70000000' }, pie: 'Comprobante no fiscal.', politicaGarantia: 'Garantía según ficha del producto.', politicaCambios: 'Cambios dentro de 7 días con el comprobante.' },
    auditoria: [], fichas: new Map(), medios: new Map(), logo: null, subidas: new Map(), disparador: { demoraMs: 15 }, secciones: [], carruseles: new Map(),
    negocioSitio: { negocio: null, version: 0 },
    configSitio: { plantillaActiva: 'cielo', whatsappNovuchat: '59170000000', medicion: {} },
    cambiosSinPublicar: 0, ultimoCambioEn: iso(ahora), publicadoEn: null, publicadoAutomatico: null, versionPublicada: 0, avisoSitio: null, ultimaReconstruccion: null,
    modulos: ['inventarios', 'pos', 'recibos', 'consola', 'website', 'proformas'],
    comercial: {
      mercados: [
        { id: 'BO', nombre: 'Bolivia', monedaVenta: 'BOB', monedaBase: 'USD', tieneTipoCambio: true, zonaHoraria: 'America/La_Paz' },
        { id: 'AR', nombre: 'Argentina', monedaVenta: 'ARS', monedaBase: 'USD', tieneTipoCambio: true, zonaHoraria: 'America/Argentina/Buenos_Aires' },
      ],
      monedasCaja: ['BOB', 'USD', 'ARS'],
      monedaCosto: 'USD',
    },
    operador: false,
    redondeo: { BOB: { tipo: 'decimales', decimales: 2, modo: 'cercano' }, ARS: { tipo: 'multiplo', multiplo: 100, modo: 'cercano' } },
    usuarios: [
      { uid: 'u-adm', correo: 'adm@ejemplo.test', rol: 'adm', verificado: true },
      { uid: 'u-sup', correo: 'sup@ejemplo.test', rol: 'sup', verificado: true },
      { uid: 'u-caj', correo: 'caj@ejemplo.test', rol: 'caj', verificado: true },
    ],
    cuentasSinRol: [
      { uid: 'u-nueva', correo: 'nueva@ejemplo.test', rol: 'caj', verificado: true },
      { uid: 'u-pendiente', correo: 'pendiente@ejemplo.test', rol: 'caj', verificado: false },
    ],
    invitaciones: { envios: [], cuentasCreadas: new Set(), siguiente: 1 },
    bytesOriginales: 0,
    importacion: { filasPorTanda: 40 },
  };
}

/**
 * Datos ficticios mínimos para recorrer las listas sin hacer antes todo el flujo: un turno cerrado de ayer con dos ventas (una con
 * anulación solicitada y otra a crédito), una aprobación pendiente, un crédito, dos movimientos de inventario y una merma. Es
 * opcional (el humo la pide con `?semilla` en la dirección): las suites de los módulos parten del estado vacío.
 */
export function sembrarEjemplos(e: EstadoDoble, ahora: number): void {
  // Un turno cerrado de ayer con dos ventas (una con anulación solicitada y otra a crédito), una
  // aprobación pendiente, un crédito, movimientos de inventario y mermas. Con ellos las pantallas de listas tienen filas.
  const ayer = ahora - 24 * 3600_000;
  const cobro = (monto: number): TotalesMoneda => ({ efectivo: monto, qr: 0, transferencia: 0, credito: 0, ingresos: 0, egresos: 0 });
  for (const [k, v] of [
    ['t-semilla', { turnoId: 't-semilla', cajaId: 'caja-1', cajeroUid: 'u-caj', estado: 'cerrado', apertura: { BOB: 10000 }, totales: { BOB: { ...cobro(80000), credito: 20000 } }, abiertoEnMs: ayer, cerradoEnMs: ayer + 8 * 3600_000, cerradoPor: 'u-caj', contado: { BOB: 90000 }, esperado: { BOB: 90000 }, diferencia: { BOB: 0 } }],
  ] as const) e.turnos.set(k, v);
  const venta = (id: string, n: number, total: number, extra: Partial<VentaPos> = {}): VentaPos => ({
    ventaId: id, turnoId: 't-semilla', cajaId: 'caja-1', cajeroUid: 'u-caj', estado: 'confirmada', moneda: 'BOB', mercado: 'BO', cotizacion: null,
    lineas: [{ productoId: 'cable-hdmi', nombre: 'Cable HDMI 2 m', cantidad: 1, precioUnitario: total, almacenId: 'tienda', series: [] }],
    subtotal: total, total, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: total }], serie: 'S', receiptNo: n, creadoEnMs: ayer + n * 3600_000, ...extra,
  });
  for (const [k, v] of [
    ['v-semilla-1', venta('v-semilla-1', 1, 80000, { solicitudAnulacion: { por: 'u-caj', motivo: 'Producto equivocado', enMs: ayer + 5 * 3600_000 } })],
    ['v-semilla-2', venta('v-semilla-2', 2, 20000, { pagos: [{ medio: 'credito', moneda: 'BOB', monto: 20000 }], cliente: { nombre: 'Cliente de ejemplo' } })],
  ] as const) e.ventas.set(k, v);
  const aprobaciones: [string, AprobacionPos][] = [
    ['ap-semilla', { aprobacionId: 'ap-semilla', tipo: 'descuento', estado: 'pendiente', moneda: 'BOB', monto: 1000, motivo: 'Cliente frecuente', solicitadoPor: 'u-caj', solicitadoEnMs: ayer + 2 * 3600_000 }],
  ];
  for (const [k, v] of aprobaciones) e.aprobaciones.set(k, v);
  const creditos: [string, CreditoVista & { cobrosPorMedio: Record<string, number> }][] = [
    ['v-semilla-2', { ventaId: 'v-semilla-2', deudor: 'Cliente de ejemplo', moneda: 'BOB', monto: 20000, saldo: 20000, cobrado: 0, estado: 'pendiente', aprobadoPor: 'u-sup', turnoId: 't-semilla', creadoEnMs: ayer + 2 * 3600_000, cobrosPorMedio: {} }],
  ];
  for (const [k, v] of creditos) e.creditos.set(k, v);
  e.movimientos.push(
    { id: 'm-semilla-1', operacionId: 'op-semilla-1', productoId: 'cable-hdmi', ubicacionId: 'tienda', tipo: 'ingreso', delta: 10, saldoUbicacion: 25, series: [], por: 'u-adm', rol: 'adm', fecha: iso(ayer), motivo: 'Compra a proveedor' },
    { id: 'm-semilla-2', operacionId: 'op-semilla-2', productoId: 'cable-hdmi', ubicacionId: 'tienda', tipo: 'merma', delta: -1, saldoUbicacion: 24, series: [], por: 'u-sup', rol: 'sup', fecha: iso(ayer + 3600_000), motivo: 'Cable dañado' },
  );
  e.mermas.push(
    { mermaId: 'mm-semilla-1', productoId: 'cable-hdmi', ubicacionId: 'tienda', cantidad: 1, series: [], motivo: 'Cable dañado en el almacén', estado: 'solicitada', solicitadaPor: 'u-sup', fecha: iso(ayer + 3600_000) },
  );
}

export function vistaProducto(p: ProductoInterno, verCosto: boolean): ProductoPanel {
  const { costoUSD, ...resto } = p;
  const sinStock = p.stockTotal === undefined;
  return {
    ...resto,
    ...(verCosto ? { costoUSD } : {}),
    bajoMinimo: !sinStock && p.minimo !== undefined && (p.stockTotal ?? 0) <= p.minimo,
    disponible: p.activo && (sinStock || p.existencias.tienda > 0),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Ocultamiento de existencias durante un conteo abierto (mismas reglas que paquetes/inventarios/src/visibilidad.ts)
// ---------------------------------------------------------------------------------------------------------------------

/** Conteos abiertos del doble (uno por almacén), ordenados por almacén. */
export function conteosAbiertosDoble(e: EstadoDoble): ConteoAbierto[] {
  return [...e.conteos.values()]
    .filter((k) => k.estado === 'abierto')
    .map((k) => ({ ubicacionId: k.ubicacionId, conteoId: k.conteoId, abiertoEn: k.fecha }))
    .sort((a, b) => a.ubicacionId.localeCompare(b.ubicacionId));
}

/** `adm` ve siempre; los demás ven un almacén solo si no tiene un conteo abierto. */
export function puedeVerExistencias(c: Contexto, ubicacionId: string): boolean {
  return c.rol === 'adm' || !conteosAbiertosDoble(c.e).some((k) => k.ubicacionId === ubicacionId);
}

/** La marca de la respuesta, o `undefined` si a este rol no se le oculta nada. */
export function marcaDoble(c: Contexto): MarcaOcultamiento | undefined {
  const conteos = conteosAbiertosDoble(c.e);
  return c.rol !== 'adm' && conteos.length > 0 ? { existenciasOcultas: true, conteosAbiertos: conteos } : undefined;
}

/**
 * Producto visible para el rol: con ocultamiento, en los que controlan stock el total y «bajo el mínimo» salen `null`, las
 * existencias de cada almacén en conteo también y «disponible» solo si la tienda está en conteo. Lo demás se conserva.
 */
export function proyectarProductoDoble(c: Contexto, v: ProductoPanel): ProductoPanel {
  if (marcaDoble(c) === undefined || v.stockTotal === undefined) return v;
  const existencias = Object.fromEntries(UBICACIONES.map((u) => [u, puedeVerExistencias(c, u) ? v.existencias[u] : null])) as Record<UbicacionId, number | null>;
  return { ...v, stockTotal: null, bajoMinimo: null, existencias, disponible: puedeVerExistencias(c, 'tienda') ? v.disponible : null };
}

/**
 * Detalle de un stock insuficiente para el rol (lo que hace el coordinador): con cualquier conteo abierto en el tenant y
 * no es `adm`, solo `faltantesOcultos: true` (sin lista, ids ni cantidades); si no, la lista completa.
 */
export function detalleDeFaltantes<F extends { readonly almacenId: string }>(c: Contexto, faltantes: readonly F[]): { faltantes: readonly F[] } | { faltantesOcultos: true } {
  return marcaDoble(c) !== undefined ? { faltantesOcultos: true } : { faltantes };
}

export function recalcular(p: ProductoInterno): void {
  if (p.stockTotal !== undefined) p.stockTotal = p.existencias.tienda + p.existencias['deposito-1'] + p.existencias['deposito-2'];
}
