// Reportes de Inventarios (plan del Tablero, §2.2 T8–T10 y §3): funciones PURAS. El borde (`llamadas/inventarios.ts`) lee los
// documentos del período y se los entrega; aquí se define UNA vez cada cifra, para que el Tablero, la página de Reportes y el CSV
// digan lo mismo (invariante I6). Montos en centavos enteros y SIEMPRE por moneda, sin conversión (D4).

/** Movimiento de stock tal como lo guarda `aplicarPlan`, con la fecha ya en milisegundos. */
export interface MovimientoReporte {
  readonly operacionId: string;
  readonly tipo: string;
  readonly productoId: string;
  readonly ubicacionId: string;
  readonly delta: number;
  readonly fechaMs: number;
  /** Costo vigente unitario al momento del movimiento, en centavos de la moneda de costo del comercio. */
  readonly costoUSDUnit?: number;
  readonly referencia?: { readonly tipo: string; readonly id: string };
  /** Existencia de la ubicación y total del producto DESPUÉS del movimiento (los usan el kardex y los quiebres). */
  readonly saldoUbicacion?: number;
  readonly saldoTotal?: number;
}

/** Operación `nc-{id}` (confirmación) o `nc-anula-{id}` (anulación) de un pedido de WhatsApp. */
export interface OperacionPedidoReporte {
  readonly id: string;
  readonly fechaMs: number;
  /** `valorLista` de la confirmación (D1). En una anulación, el de la confirmación original. Ausente en pedidos anteriores a D1. */
  readonly valorLista?: unknown;
  /** El pedido tiene recibo (propio o unido): cuenta en cantidades, no «a precio de lista» (su importe está en la venta). */
  readonly conVenta?: boolean;
}

/** Alertas de inventario del momento (no dependen del período). `null` = ocultas por un conteo abierto (rol distinto de `adm`). */
export interface AlertasInventario {
  readonly bajoMinimo: number;
  readonly agotados: number;
  readonly mermasPorResolver: number;
  readonly conteosAbiertos: number;
  /** Hasta 5 productos bajo el mínimo, los de menor stock primero (sin datos del cliente). */
  readonly criticos: readonly { readonly productoId: string; readonly nombre: string; readonly stock: number; readonly minimo: number }[];
}

export interface EntradaResumenInventario {
  readonly movimientos: readonly MovimientoReporte[];
  /** Operaciones de pedidos de WhatsApp del período (`nc-*` y `nc-anula-*`). */
  readonly operacionesPedido: readonly OperacionPedidoReporte[];
  /** Pedidos rechazados por stock en el período (auditoría `inventarios.pedido-rechazado`). */
  readonly rechazados: number;
  readonly alertas: AlertasInventario | null;
  /** Con costos (solo `adm`, D5): valoriza los ingresos de mercadería. */
  readonly conCostos: boolean;
  readonly monedaCosto: string;
  /** Alguna lectura llegó a su tope: las cifras son parciales y la pantalla debe avisarlo. */
  readonly truncado: boolean;
}

export interface MontoPorMoneda {
  readonly moneda: string;
  readonly confirmadoCentavos: number;
  readonly anuladoCentavos: number;
  readonly netoCentavos: number;
}

export interface ResumenInventario {
  /** Por tipo de movimiento: cuántos movimientos y cuántas unidades movidas (Σ |delta|; el traspaso, solo por su entrada). */
  readonly movimientosPorTipo: Readonly<Record<string, { readonly movimientos: number; readonly unidades: number }>>;
  readonly pedidosWhatsapp: {
    readonly confirmados: number;
    readonly anulados: number;
    readonly rechazados: number;
    readonly unidadesConfirmadas: number;
    readonly unidadesAnuladas: number;
    readonly unidadesNetas: number;
    /** «A precio de lista» (D1): por moneda, confirmados del período menos anulados del período. */
    readonly aPrecioLista: readonly MontoPorMoneda[];
    /** Confirmaciones y anulaciones con recibo, fuera de `aPrecioLista` y de `sinValor`; ausente si no hay ninguna. */
    readonly conVenta?: number;
    /** Pedidos del período sin valor de lista (anteriores a D1 o sin cotización/configuración). */
    readonly sinValor: number;
    /** Pedidos del período con alguna línea sin precio en el mercado (su total no la incluye). */
    readonly parciales: number;
  };
  /** «Ingresos de mercadería a costo vigente» (D3): nunca «compras». */
  readonly ingresosMercaderia: {
    readonly ingresos: number;
    readonly unidades: number;
    /** Solo con costos: Σ unidades × costo vigente, en la moneda de costo. */
    readonly valorCosto?: { readonly moneda: string; readonly centavos: number; readonly unidadesSinCosto: number };
  };
  readonly alertas: AlertasInventario | null;
  readonly truncado: boolean;
}

const PREFIJO_CONFIRMACION = 'nc-';
const PREFIJO_ANULACION = 'nc-anula-';

export const esAnulacionPedido = (id: string): boolean => id.startsWith(PREFIJO_ANULACION);
export const esConfirmacionPedido = (id: string): boolean => id.startsWith(PREFIJO_CONFIRMACION) && !esAnulacionPedido(id);
/** Id del pedido a partir del id de su operación (`nc-{id}` o `nc-anula-{id}`). */
export const pedidoDeOperacion = (id: string): string => (esAnulacionPedido(id) ? id.slice(PREFIJO_ANULACION.length) : id.slice(PREFIJO_CONFIRMACION.length));

/** Lectura defensiva del `valorLista` guardado (D1): moneda y total, o el motivo por el que no suma. */
export function leerValorLista(v: unknown): { readonly moneda: string; readonly totalCentavos: number; readonly parcial: boolean } | 'sin-valor' {
  if (typeof v !== 'object' || v === null) return 'sin-valor';
  const o = v as Record<string, unknown>;
  if (o['estado'] !== 'completo' && o['estado'] !== 'parcial') return 'sin-valor';
  const total = o['totalCentavos'];
  if (typeof o['moneda'] !== 'string' || typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) return 'sin-valor';
  return { moneda: o['moneda'], totalCentavos: total, parcial: o['estado'] === 'parcial' };
}

/**
 * Unidades de un movimiento según su tipo: UNA definición para el resumen y para el reporte de operaciones (I6). Un traspaso deja dos
 * movimientos por línea (sale de un almacén y entra a otro): cuenta una vez, por su entrada; los demás, |delta|.
 */
export const cuentaMovimiento = (m: { readonly tipo: string; readonly delta: number }): boolean => !(m.tipo === 'traspaso' && m.delta < 0);
export const unidadesDeMovimiento = (m: { readonly tipo: string; readonly delta: number }): number => (cuentaMovimiento(m) ? Math.abs(m.delta) : 0);

/** Resumen del período de Inventarios para el Tablero (T8 pedidos de WhatsApp, T9 movimientos, T10 alertas) e ingresos (D3). */
export function resumirPeriodoInventario(e: EntradaResumenInventario): ResumenInventario {
  const porTipo: Record<string, { movimientos: number; unidades: number }> = {};
  let unidadesConfirmadas = 0;
  let unidadesAnuladas = 0;
  let unidadesIngreso = 0;
  let valorIngreso = 0;
  let unidadesSinCosto = 0;
  const operacionesIngreso = new Set<string>();
  for (const m of e.movimientos) {
    const t = (porTipo[m.tipo] ??= { movimientos: 0, unidades: 0 });
    if (cuentaMovimiento(m)) {
      t.movimientos += 1;
      t.unidades += unidadesDeMovimiento(m);
    }
    if (m.tipo === 'pedido') unidadesConfirmadas += -m.delta;
    if (m.tipo === 'anulacion' && m.referencia?.tipo === 'pedido') unidadesAnuladas += m.delta;
    if (m.tipo === 'ingreso') {
      operacionesIngreso.add(m.operacionId);
      unidadesIngreso += m.delta;
      if (m.costoUSDUnit === undefined) unidadesSinCosto += m.delta;
      else valorIngreso += m.delta * m.costoUSDUnit;
    }
  }
  const montos = new Map<string, { confirmado: number; anulado: number }>();
  let confirmados = 0;
  let anulados = 0;
  let sinValor = 0;
  let parciales = 0;
  let conVenta = 0;
  for (const op of e.operacionesPedido) {
    const anula = esAnulacionPedido(op.id);
    if (!anula && !esConfirmacionPedido(op.id)) continue;
    if (anula) anulados += 1;
    else confirmados += 1;
    if (op.conVenta === true) {
      conVenta += 1;
      continue;
    }
    const v = leerValorLista(op.valorLista);
    if (v === 'sin-valor') {
      sinValor += 1;
      continue;
    }
    if (v.parcial) parciales += 1;
    const acc = montos.get(v.moneda) ?? { confirmado: 0, anulado: 0 };
    if (anula) acc.anulado += v.totalCentavos;
    else acc.confirmado += v.totalCentavos;
    montos.set(v.moneda, acc);
  }
  const aPrecioLista = [...montos.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([moneda, x]) => ({ moneda, confirmadoCentavos: x.confirmado, anuladoCentavos: x.anulado, netoCentavos: x.confirmado - x.anulado }));
  return {
    movimientosPorTipo: porTipo,
    pedidosWhatsapp: {
      confirmados, anulados, rechazados: e.rechazados, unidadesConfirmadas, unidadesAnuladas, unidadesNetas: unidadesConfirmadas - unidadesAnuladas,
      aPrecioLista, sinValor, parciales,
      ...(conVenta > 0 ? { conVenta } : {}),
    },
    ingresosMercaderia: {
      ingresos: operacionesIngreso.size,
      unidades: unidadesIngreso,
      ...(e.conCostos ? { valorCosto: { moneda: e.monedaCosto, centavos: valorIngreso, unidadesSinCosto } } : {}),
    },
    alertas: e.alertas,
    truncado: e.truncado,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reportes de la página de Reportes (PR-9). Cada función recibe datos ya leídos y entrega la forma que viaja al panel.
// Reglas comunes: montos en centavos y por moneda sin convertir (D4); costos solo si `conCostos` (adm, D5); lo que un conteo
// abierto oculta a quien no es `adm` sale como `null` (no se omite), porque la ausencia significa otra cosa.
// ---------------------------------------------------------------------------------------------------------------------

export const referenciaTexto = (r: { readonly tipo: string; readonly id: string } | undefined): string | undefined => (r === undefined ? undefined : `${r.tipo}:${r.id}`);

// ---- 1. Kardex --------------------------------------------------------------------------------------------------------

export interface EntradaKardex {
  readonly productoId: string;
  /** Movimientos del producto con `fecha >= desde` (también los posteriores a `hasta`: sirven para retroceder el saldo). */
  readonly movimientos: readonly MovimientoReporte[];
  /** Existencia ACTUAL por ubicación. */
  readonly existencias: readonly { readonly ubicacionId: string; readonly cantidad: number }[];
  readonly desdeMs: number;
  readonly hastaMs: number;
  readonly ubicacionId?: string;
  readonly conCostos: boolean;
  /** Ubicaciones con conteo abierto que quien llama no puede ver: sus saldos salen `null`. */
  readonly ubicacionesOcultas: readonly string[];
}

export interface LineaKardex {
  readonly fechaMs: number;
  readonly tipo: string;
  readonly operacionId: string;
  readonly referencia?: string;
  readonly delta: number;
  /** Saldo corrido de la ubicación tras el movimiento; `null` si la ubicación está oculta. */
  readonly saldo: number | null;
  readonly costoUnitCentavos?: number;
}

export interface KardexUbicacion {
  readonly ubicacionId: string;
  readonly saldoInicial: number | null;
  readonly entradas: number;
  readonly salidas: number;
  readonly saldoFinal: number | null;
  /** Invariante I3: el `saldoUbicacion` guardado del último movimiento coincide con el saldo corrido. `null` = no se puede comprobar. */
  readonly coincide: boolean | null;
  readonly lineas: readonly LineaKardex[];
}

export interface Kardex {
  readonly productoId: string;
  readonly ubicaciones: readonly KardexUbicacion[];
}

const porFecha = (a: MovimientoReporte, b: MovimientoReporte): number => a.fechaMs - b.fechaMs || a.operacionId.localeCompare(b.operacionId);

/** Kardex de un producto: por ubicación, saldo inicial, entradas, salidas, saldo final y los movimientos con su saldo corrido. */
export function kardexProducto(e: EntradaKardex): Kardex {
  const ocultas = new Set(e.ubicacionesOcultas);
  const delProducto = e.movimientos.filter((m) => m.productoId === e.productoId);
  // Las ubicaciones ocultas entran SIEMPRE (con saldos null), tengan o no documento: su ausencia delataría cuáles existen.
  const ids = new Set<string>([...e.ubicacionesOcultas, ...e.existencias.map((x) => x.ubicacionId), ...delProducto.filter((m) => m.fechaMs >= e.desdeMs && m.fechaMs < e.hastaMs).map((m) => m.ubicacionId)]);
  const ubicaciones = [...ids].filter((u) => e.ubicacionId === undefined || u === e.ubicacionId).sort((a, b) => a.localeCompare(b));
  return {
    productoId: e.productoId,
    ubicaciones: ubicaciones.map((u): KardexUbicacion => {
      const movs = delProducto.filter((m) => m.ubicacionId === u).sort(porFecha);
      const actual = e.existencias.filter((x) => x.ubicacionId === u).reduce((n, x) => n + x.cantidad, 0);
      const posteriores = movs.filter((m) => m.fechaMs >= e.hastaMs).reduce((n, m) => n + m.delta, 0);
      const periodo = movs.filter((m) => m.fechaMs >= e.desdeMs && m.fechaMs < e.hastaMs);
      const saldoFinal = actual - posteriores;
      const saldoInicial = saldoFinal - periodo.reduce((n, m) => n + m.delta, 0);
      const oculta = ocultas.has(u);
      let corrido = saldoInicial;
      const lineas = periodo.map((m): LineaKardex => {
        corrido += m.delta;
        const ref = referenciaTexto(m.referencia);
        return {
          fechaMs: m.fechaMs, tipo: m.tipo, operacionId: m.operacionId, ...(ref !== undefined ? { referencia: ref } : {}), delta: m.delta, saldo: oculta ? null : corrido,
          ...(e.conCostos && m.costoUSDUnit !== undefined ? { costoUnitCentavos: m.costoUSDUnit } : {}),
        };
      });
      let coincide: boolean | null = null;
      if (!oculta && periodo.length > 0) {
        const ultimaFecha = periodo[periodo.length - 1]?.fechaMs;
        const guardados = periodo.filter((m) => m.fechaMs === ultimaFecha && m.saldoUbicacion !== undefined);
        if (guardados.length > 0) coincide = guardados.some((m) => m.saldoUbicacion === saldoFinal);
      }
      return {
        ubicacionId: u,
        saldoInicial: oculta ? null : saldoInicial,
        entradas: periodo.filter((m) => m.delta > 0).reduce((n, m) => n + m.delta, 0),
        salidas: periodo.filter((m) => m.delta < 0).reduce((n, m) => n - m.delta, 0),
        saldoFinal: oculta ? null : saldoFinal,
        coincide,
        lineas,
      };
    }),
  };
}

// ---- 2. Valorización --------------------------------------------------------------------------------------------------

export interface MercadoValorizacion {
  readonly id: string;
  readonly nombre: string;
  readonly moneda: string;
  /** El mercado tiene tipo de cambio y no hay cotización utilizable: no se valora. */
  readonly sinCotizacion: boolean;
  /** Precio de lista unitario (centavos de la moneda de venta) a partir del precio base, calculado como el catálogo; `null` = sin precio. */
  readonly precioLista: (baseCentavos: number) => number | null;
}

export interface ProductoValorizable {
  readonly productoId: string;
  readonly nombre: string;
  readonly sku?: string;
  /** Precio base por id de mercado (centavos de la moneda base); ausente = sin precio en ese mercado. */
  readonly precioBase: Readonly<Record<string, number>>;
  readonly stockTotal: number;
  readonly existencias: Readonly<Record<string, number>>;
  readonly costoCentavos?: number;
}

export interface EntradaValorizacion {
  /** Solo productos que controlan stock. */
  readonly productos: readonly ProductoValorizable[];
  readonly mercados: readonly MercadoValorizacion[];
  readonly conCostos: boolean;
  readonly monedaCosto: string;
  readonly ubicacionesOcultas: readonly string[];
  /** Hay algún conteo abierto y quien llama no es `adm`: el stock total y todo lo que sale de él se oculta. */
  readonly ocultarTotales: boolean;
}

export interface FilaValorizacion {
  readonly productoId: string;
  readonly nombre: string;
  readonly sku?: string;
  readonly stockTotal: number | null;
  readonly porAlmacen: Readonly<Record<string, number | null>>;
  readonly costoUnitCentavos?: number | null;
  readonly valorCostoCentavos?: number | null;
  readonly precios: Readonly<Record<string, { readonly precioCentavos: number | null; readonly valorCentavos: number | null }>>;
}

export interface Valorizacion {
  readonly filas: readonly FilaValorizacion[];
  /** Solo con costos. `null` = oculto por un conteo abierto. */
  readonly totalCosto?: { readonly moneda: string; readonly centavos: number } | null;
  /** Total a precio de lista por mercado y en su moneda de venta (sin convertir). `null` = oculto o sin cotización. */
  readonly totalesPorMercado: readonly { readonly mercadoId: string; readonly nombre: string; readonly moneda: string; readonly centavos: number | null }[];
  /** Solo con costos: productos sin costo cargado. */
  readonly sinCosto?: number;
  /** Productos sin precio de lista, por mercado. */
  readonly sinPrecio: Readonly<Record<string, number>>;
  readonly sinCotizacion: readonly string[];
}

/** Foto del inventario «al momento»: cuánto vale a costo vigente (solo `adm`) y a precio de lista de cada mercado. */
export function valorizarInventario(e: EntradaValorizacion): Valorizacion {
  const ocultas = new Set(e.ubicacionesOcultas);
  const sinCotizacion = e.mercados.filter((m) => m.sinCotizacion).map((m) => m.id);
  const totalMercado = new Map<string, number>(e.mercados.map((m) => [m.id, 0]));
  const sinPrecio: Record<string, number> = Object.fromEntries(e.mercados.filter((m) => !m.sinCotizacion).map((m) => [m.id, 0]));
  let totalCosto = 0;
  let sinCosto = 0;
  const filas = [...e.productos].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).map((p): FilaValorizacion => {
    const precios: Record<string, { precioCentavos: number | null; valorCentavos: number | null }> = {};
    for (const m of e.mercados) {
      const base = p.precioBase[m.id];
      const precio = m.sinCotizacion || base === undefined ? null : m.precioLista(base);
      if (!m.sinCotizacion && precio === null) sinPrecio[m.id] = (sinPrecio[m.id] ?? 0) + 1;
      const valor = precio === null || e.ocultarTotales ? null : precio * p.stockTotal;
      if (valor !== null) totalMercado.set(m.id, (totalMercado.get(m.id) ?? 0) + valor);
      precios[m.id] = { precioCentavos: precio, valorCentavos: valor };
    }
    const porAlmacen: Record<string, number | null> = {};
    // Un almacén en conteo sale null en TODAS las filas, tenga o no documento de existencia para ese producto.
    for (const u of ocultas) porAlmacen[u] = null;
    for (const [u, n] of Object.entries(p.existencias)) if (!ocultas.has(u)) porAlmacen[u] = n;
    const costo = p.costoCentavos;
    if (e.conCostos && costo === undefined) sinCosto += 1;
    const valorCosto = costo === undefined || e.ocultarTotales ? null : costo * p.stockTotal;
    if (e.conCostos && valorCosto !== null) totalCosto += valorCosto;
    return {
      productoId: p.productoId, nombre: p.nombre, ...(p.sku !== undefined ? { sku: p.sku } : {}),
      stockTotal: e.ocultarTotales ? null : p.stockTotal, porAlmacen,
      ...(e.conCostos ? { costoUnitCentavos: costo ?? null, valorCostoCentavos: valorCosto } : {}),
      precios,
    };
  });
  return {
    filas,
    ...(e.conCostos ? { totalCosto: e.ocultarTotales ? null : { moneda: e.monedaCosto, centavos: totalCosto }, sinCosto } : {}),
    totalesPorMercado: e.mercados.map((m) => ({ mercadoId: m.id, nombre: m.nombre, moneda: m.moneda, centavos: m.sinCotizacion || e.ocultarTotales ? null : (totalMercado.get(m.id) ?? 0) })),
    sinPrecio,
    sinCotizacion,
  };
}

// ---- 3. Rotación ------------------------------------------------------------------------------------------------------

export type CriterioRotacion = 'unidades' | 'monto';

export interface ProductoRotable {
  readonly productoId: string;
  readonly nombre: string;
  readonly sku?: string;
  /** Stock actual; `null` = oculto por un conteo abierto. */
  readonly stock: number | null;
  /** Precio de lista VIGENTE del mercado principal (centavos de su moneda de venta); `null` = sin precio. */
  readonly precioListaCentavos: number | null;
}

export interface EntradaRotacion {
  /** Movimientos `venta`, `pedido` y `anulacion` de la ventana. */
  readonly movimientos: readonly MovimientoReporte[];
  /** Productos activos que controlan stock (todos: los de 0 unidades también). */
  readonly productos: readonly ProductoRotable[];
  readonly dias: number;
  readonly criterio: CriterioRotacion;
  readonly monedaLista: string;
}

export interface FilaRotacion {
  readonly productoId: string;
  readonly nombre: string;
  readonly sku?: string;
  /** Unidades netas: salidas de venta y pedido menos devoluciones por anulación. */
  readonly unidades: number;
  /** Unidades × precio de lista de HOY del mercado principal; `null` = sin precio. */
  readonly montoCentavos: number | null;
  readonly stock: number | null;
  readonly ventaDiaria: number;
  /** Días que alcanza el stock al ritmo de la ventana; `null` si no vendió o el stock está oculto. */
  readonly coberturaDias: number | null;
}

export interface Rotacion {
  readonly dias: number;
  readonly criterio: CriterioRotacion;
  readonly monedaLista: string;
  readonly filas: readonly FilaRotacion[];
}

/** Rotación por producto en la ventana: ordenada por el criterio (mayor primero); la pantalla arma las vistas de mayor venta, baja rotación y cobertura. */
export function rotacionProductos(e: EntradaRotacion): Rotacion {
  const unidades = new Map<string, number>();
  for (const m of e.movimientos) {
    const cuenta = m.tipo === 'venta' || m.tipo === 'pedido' || (m.tipo === 'anulacion' && (m.referencia?.tipo === 'venta' || m.referencia?.tipo === 'pedido'));
    if (cuenta) unidades.set(m.productoId, (unidades.get(m.productoId) ?? 0) - m.delta);
  }
  const filas = e.productos.map((p): FilaRotacion => {
    const u = unidades.get(p.productoId) ?? 0;
    const ventaDiaria = u / e.dias;
    return {
      productoId: p.productoId, nombre: p.nombre, ...(p.sku !== undefined ? { sku: p.sku } : {}), unidades: u,
      montoCentavos: p.precioListaCentavos === null ? null : u * p.precioListaCentavos,
      stock: p.stock, ventaDiaria, coberturaDias: p.stock === null || u <= 0 ? null : p.stock / ventaDiaria,
    };
  });
  const clave = (f: FilaRotacion): number => (e.criterio === 'monto' ? (f.montoCentavos ?? Number.NEGATIVE_INFINITY) : f.unidades);
  filas.sort((a, b) => clave(b) - clave(a) || b.unidades - a.unidades || a.nombre.localeCompare(b.nombre, 'es'));
  return { dias: e.dias, criterio: e.criterio, monedaLista: e.monedaLista, filas };
}

// ---- 4. Sin movimiento ------------------------------------------------------------------------------------------------

export const MAX_SIN_MOVIMIENTO = 200;

export interface ProductoConStock {
  readonly productoId: string;
  readonly nombre: string;
  readonly sku?: string;
  readonly stock: number;
}

/** Productos activos con stock > 0 sin ningún movimiento en la ventana: el total y los primeros 200 (más stock parado primero). */
export function candidatosSinMovimiento(productos: readonly ProductoConStock[], conMovimiento: ReadonlySet<string>, limite: number = MAX_SIN_MOVIMIENTO): { total: number; candidatos: ProductoConStock[] } {
  const sin = productos.filter((p) => p.stock > 0 && !conMovimiento.has(p.productoId))
    .sort((a, b) => b.stock - a.stock || a.nombre.localeCompare(b.nombre, 'es'));
  return { total: sin.length, candidatos: sin.slice(0, limite) };
}

export interface FilaSinMovimiento {
  readonly productoId: string;
  readonly nombre: string;
  readonly sku?: string;
  readonly stock: number;
  /** Fecha del último movimiento conocido, o `null` si el producto nunca tuvo uno. */
  readonly ultimoMovimientoMs: number | null;
  readonly diasSinMovimiento: number | null;
}

export interface SinMovimiento {
  readonly dias: number;
  readonly total: number;
  readonly filas: readonly FilaSinMovimiento[];
}

export function sinMovimiento(e: { readonly dias: number; readonly hastaMs: number; readonly total: number; readonly candidatos: readonly ProductoConStock[]; readonly ultimo: ReadonlyMap<string, number | null> }): SinMovimiento {
  return {
    dias: e.dias,
    total: e.total,
    filas: e.candidatos.map((p) => {
      const ms = e.ultimo.get(p.productoId) ?? null;
      return {
        productoId: p.productoId, nombre: p.nombre, ...(p.sku !== undefined ? { sku: p.sku } : {}), stock: p.stock,
        ultimoMovimientoMs: ms, diasSinMovimiento: ms === null ? null : Math.max(0, Math.floor((e.hastaMs - ms) / 86_400_000)),
      };
    }),
  };
}

// ---- 5. Quiebres de stock ---------------------------------------------------------------------------------------------

export interface QuiebreStock {
  readonly productoId: string;
  readonly nombre: string;
  readonly agotadoEnMs: number;
  readonly causaTipo: string;
  readonly causaReferencia?: string;
  /** Primer movimiento posterior del período con stock; `null` si no se repuso dentro del período. */
  readonly repuestoEnMs: number | null;
  readonly sigueAgotado: boolean;
}

const permutaciones = <T,>(a: readonly T[]): T[][] => (a.length <= 1 ? [[...a]] : a.flatMap((x, i) => permutaciones([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));

/**
 * Saldo total al terminar una operación para un producto, a partir de sus movimientos (en cualquier orden). Un orden es válido si el
 * saldo corrido (inicial = saldo₁ − delta₁) coincide con el saldoTotal de cada movimiento; si todos los órdenes válidos terminan igual,
 * ese es el saldo. `null` si ninguno es válido, si terminan distinto o si hay demasiados movimientos para probar.
 */
function saldoFinalDeOperacion(movs: readonly MovimientoReporte[]): number | null {
  if (movs.length > 3) return null;
  const finales = new Set<number>();
  for (const orden of permutaciones(movs)) {
    let saldo = (orden[0]?.saldoTotal ?? 0) - (orden[0]?.delta ?? 0);
    const valido = orden.every((m) => {
      saldo += m.delta;
      return saldo === m.saldoTotal;
    });
    if (valido) finales.add(saldo);
  }
  return finales.size === 1 ? ([...finales][0] as number) : null;
}

/** Movimientos del período cuyo saldo total quedó en 0 tras una salida. */
export function quiebresDeStock(e: {
  readonly movimientos: readonly MovimientoReporte[];
  readonly nombres: ReadonlyMap<string, string>;
  /** Stock total actual por producto. */
  readonly stockActual: ReadonlyMap<string, number>;
}): QuiebreStock[] {
  const orden = [...e.movimientos].filter((m) => m.saldoTotal !== undefined).sort(porFecha);
  const salida: QuiebreStock[] = [];
  // Una operación puede mover varias veces el mismo producto (uno por almacén, a lo sumo 3), todos con la misma fecha y el saldo total
  // que dejó el motor tras cada uno. Llegan ordenados por id, no por el orden del motor: se evalúa UNA vez por (operación, producto) con
  // el saldo FINAL de la operación, que se reconstruye probando los órdenes posibles.
  const grupos = new Map<string, { movs: MovimientoReporte[]; ultimoIndice: number }>();
  orden.forEach((m, i) => {
    const k = `${m.productoId}|${m.operacionId}`;
    const g = grupos.get(k) ?? { movs: [], ultimoIndice: i };
    g.movs.push(m);
    g.ultimoIndice = i;
    grupos.set(k, g);
  });
  for (const { movs, ultimoIndice } of grupos.values()) {
    const delta = movs.reduce((n, m) => n + m.delta, 0);
    if (delta >= 0) continue;
    const primero = movs[0] as MovimientoReporte;
    const otra = (x: MovimientoReporte): boolean => x.productoId === primero.productoId && x.operacionId !== primero.operacionId;
    const posterior = orden.slice(ultimoIndice + 1).find(otra);
    let final = saldoFinalDeOperacion(movs);
    if (final === null) {
      // Orden no reconstruible: el saldo anterior al siguiente movimiento del producto (otra operación) o, si no hay, el stock actual.
      final = posterior !== undefined ? (posterior.saldoTotal as number) - posterior.delta : (e.stockActual.get(primero.productoId) ?? null);
    }
    if (final !== 0) continue;
    const repuesto = orden.slice(ultimoIndice + 1).find((x) => otra(x) && (x.saldoTotal ?? 0) > 0);
    const ref = referenciaTexto(primero.referencia);
    salida.push({
      productoId: primero.productoId, nombre: e.nombres.get(primero.productoId) ?? primero.productoId, agotadoEnMs: primero.fechaMs, causaTipo: primero.tipo, ...(ref !== undefined ? { causaReferencia: ref } : {}),
      repuestoEnMs: repuesto?.fechaMs ?? null, sigueAgotado: repuesto === undefined && e.stockActual.get(primero.productoId) === 0,
    });
  }
  salida.sort((a, b) => a.agotadoEnMs - b.agotadoEnMs || a.productoId.localeCompare(b.productoId));
  return salida;
}

// ---- 6. Operaciones ---------------------------------------------------------------------------------------------------

export type SubtipoOperacion = 'ingreso' | 'traspaso' | 'ajuste' | 'merma' | 'conteo';
export const SUBTIPOS_OPERACION: readonly SubtipoOperacion[] = ['ingreso', 'traspaso', 'ajuste', 'merma', 'conteo'];

export interface FilaOperacion {
  readonly fechaMs: number;
  readonly operacionId: string;
  readonly productoId: string;
  readonly nombre: string;
  readonly ubicacionId: string;
  readonly delta: number;
  /** Solo `adm`: delta × costo vigente al momento; `null` = el movimiento no guardó costo. */
  readonly valorCostoCentavos?: number | null;
}

export interface OperacionesInventario {
  readonly subtipo: SubtipoOperacion;
  readonly filas: readonly FilaOperacion[];
  readonly totales: {
    readonly entraron: number;
    readonly salieron: number;
    /** Σ |delta|: la misma cifra que `movimientosPorTipo[subtipo].unidades` del resumen (I6). */
    readonly unidades: number;
    /** Solo `adm`, en la moneda de costo. */
    readonly valorNeto?: { readonly moneda: string; readonly centavos: number; readonly movimientosSinCosto: number };
  };
  /** Solo `conteo`: una línea por cierre de conteo (operación) con sus diferencias. */
  readonly porOperacion?: readonly { readonly operacionId: string; readonly fechaMs: number; readonly diferencias: number; readonly entraron: number; readonly salieron: number; readonly valorNetoCentavos?: number }[];
}

export function operacionesDeInventario(e: {
  readonly subtipo: SubtipoOperacion;
  readonly movimientos: readonly MovimientoReporte[];
  readonly nombres: ReadonlyMap<string, string>;
  readonly ubicacionId?: string;
  readonly conCostos: boolean;
  readonly monedaCosto: string;
}): OperacionesInventario {
  const movs = e.movimientos.filter((m) => m.tipo === e.subtipo && (e.ubicacionId === undefined || m.ubicacionId === e.ubicacionId)).sort(porFecha);
  const valor = (m: MovimientoReporte): number | null => (m.costoUSDUnit === undefined ? null : m.delta * m.costoUSDUnit);
  const filas = movs.map((m): FilaOperacion => ({
    fechaMs: m.fechaMs, operacionId: m.operacionId, productoId: m.productoId, nombre: e.nombres.get(m.productoId) ?? m.productoId, ubicacionId: m.ubicacionId, delta: m.delta,
    ...(e.conCostos ? { valorCostoCentavos: valor(m) } : {}),
  }));
  const entraron = movs.filter((m) => m.delta > 0).reduce((n, m) => n + m.delta, 0);
  const salieron = movs.filter((m) => m.delta < 0).reduce((n, m) => n - m.delta, 0);
  const porOp = new Map<string, MovimientoReporte[]>();
  for (const m of movs) porOp.set(m.operacionId, [...(porOp.get(m.operacionId) ?? []), m]);
  return {
    subtipo: e.subtipo,
    filas,
    totales: {
      entraron, salieron, unidades: movs.reduce((n, m) => n + unidadesDeMovimiento(m), 0),
      ...(e.conCostos ? { valorNeto: { moneda: e.monedaCosto, centavos: movs.reduce((n, m) => n + (valor(m) ?? 0), 0), movimientosSinCosto: movs.filter((m) => m.costoUSDUnit === undefined).length } } : {}),
    },
    ...(e.subtipo === 'conteo'
      ? {
          porOperacion: [...porOp.entries()].map(([operacionId, ms]) => ({
            operacionId, fechaMs: Math.min(...ms.map((m) => m.fechaMs)), diferencias: ms.length,
            entraron: ms.filter((m) => m.delta > 0).reduce((n, m) => n + m.delta, 0), salieron: ms.filter((m) => m.delta < 0).reduce((n, m) => n - m.delta, 0),
            ...(e.conCostos ? { valorNetoCentavos: ms.reduce((n, m) => n + (valor(m) ?? 0), 0) } : {}),
          })).sort((a, b) => a.fechaMs - b.fechaMs),
        }
      : {}),
  };
}

// ---- 7. Pedidos de WhatsApp por estado --------------------------------------------------------------------------------

export type EstadoPedido = 'confirmado' | 'anulado' | 'rechazado';

export interface OperacionPedidoDetalle extends OperacionPedidoReporte {
  /** Unidades de `resultado.lineas` de la confirmación (en una anulación, las de la confirmación original). */
  readonly unidades: number;
}

export interface RechazoPedido {
  readonly pedidoId: string;
  readonly fechaMs: number;
  /** Unidades pedidas de lo que faltaba. */
  readonly unidades: number;
}

export interface FilaPedido {
  readonly pedidoId: string;
  readonly fechaMs: number;
  readonly estado: EstadoPedido;
  readonly unidades: number;
  readonly montoCentavos: number | null;
  readonly moneda: string | null;
  /** El valor de lista no incluye alguna línea sin precio. */
  readonly parcial: boolean;
  /** 1 si el pedido tiene recibo (su monto está en las ventas, por eso va sin monto); ausente si no. */
  readonly conVenta?: number;
}

export interface PedidosPorEstado {
  readonly filas: readonly FilaPedido[];
  /** `conVenta`: cuántos pedidos del grupo tienen recibo; ausente si ninguno. */
  readonly porEstado: readonly { readonly estado: EstadoPedido; readonly pedidos: number; readonly unidades: number; readonly conVenta?: number }[];
  /** Mismos números que `pedidosWhatsapp.aPrecioLista` del resumen (I6). */
  readonly aPrecioLista: readonly MontoPorMoneda[];
  readonly sinValor: number;
  readonly parciales: number;
}

/** Pedidos de WhatsApp del período por estado (confirmado, anulado, rechazado por falta de stock). Sin notas, teléfonos ni nombres. */
export function pedidosPorEstado(e: { readonly operaciones: readonly OperacionPedidoDetalle[]; readonly rechazos: readonly RechazoPedido[] }): PedidosPorEstado {
  const ops = e.operaciones.filter((o) => esAnulacionPedido(o.id) || esConfirmacionPedido(o.id));
  const resumen = resumirPeriodoInventario({ movimientos: [], operacionesPedido: ops, rechazados: 0, alertas: null, conCostos: false, monedaCosto: '', truncado: false }).pedidosWhatsapp;
  const filas: FilaPedido[] = ops.map((o) => {
    const v = leerValorLista(o.conVenta === true ? undefined : o.valorLista);
    return {
      pedidoId: pedidoDeOperacion(o.id), fechaMs: o.fechaMs, estado: esAnulacionPedido(o.id) ? 'anulado' : 'confirmado', unidades: o.unidades,
      montoCentavos: v === 'sin-valor' ? null : v.totalCentavos, moneda: v === 'sin-valor' ? null : v.moneda, parcial: v !== 'sin-valor' && v.parcial,
      ...(o.conVenta === true ? { conVenta: 1 } : {}),
    };
  });
  const vistos = new Set<string>();
  for (const r of [...e.rechazos].sort((a, b) => b.fechaMs - a.fechaMs)) {
    if (vistos.has(r.pedidoId)) continue;
    vistos.add(r.pedidoId);
    filas.push({ pedidoId: r.pedidoId, fechaMs: r.fechaMs, estado: 'rechazado', unidades: r.unidades, montoCentavos: null, moneda: null, parcial: false });
  }
  filas.sort((a, b) => a.fechaMs - b.fechaMs || a.pedidoId.localeCompare(b.pedidoId));
  const total = (s: EstadoPedido) => {
    const f = filas.filter((x) => x.estado === s);
    const conVenta = f.filter((x) => x.conVenta !== undefined).length;
    return { estado: s, pedidos: f.length, unidades: f.reduce((n, x) => n + x.unidades, 0), ...(conVenta > 0 ? { conVenta } : {}) };
  };
  return { filas, porEstado: [total('confirmado'), total('anulado'), total('rechazado')], aPrecioLista: resumen.aPrecioLista, sinValor: resumen.sinValor, parciales: resumen.parciales };
}

// ---- 8. Garantías y series --------------------------------------------------------------------------------------------

export type EstadoGarantia = 'vigente' | 'por vencer' | 'vencida';
export const DIAS_POR_VENCER = 30;

export interface UnidadGarantia {
  readonly productoId: string;
  readonly serie: string;
  readonly estado: string;
  readonly ventaRef?: { readonly tipo: string; readonly id: string };
  /** Fecha de calendario `AAAA-MM-DD`. */
  readonly garantiaHasta?: string;
}

export interface FilaGarantia {
  readonly productoId: string;
  readonly nombre: string;
  readonly serie: string;
  readonly ventaRef?: string;
  readonly garantiaHasta: string;
  readonly estado: EstadoGarantia;
  readonly diasRestantes: number;
}

export interface GarantiasInventario {
  readonly conteo: { readonly disponible: number; readonly vendida: number; readonly merma: number };
  readonly filas: readonly FilaGarantia[];
}

const diaDe = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);

/** Series por estado y, de las vendidas con garantía, cuáles siguen vigentes, vencen en 30 días o menos, o ya vencieron. `hoy` = fecha de calendario en la zona del negocio. */
export function garantiasDeSeries(e: { readonly unidades: readonly UnidadGarantia[]; readonly nombres: ReadonlyMap<string, string>; readonly hoy: string }): GarantiasInventario {
  const conteo = { disponible: 0, vendida: 0, merma: 0 };
  const filas: FilaGarantia[] = [];
  for (const u of e.unidades) {
    if (u.estado === 'disponible' || u.estado === 'vendida' || u.estado === 'merma') conteo[u.estado] += 1;
    if (u.estado !== 'vendida' || u.garantiaHasta === undefined || Number.isNaN(diaDe(u.garantiaHasta))) continue;
    const dias = Math.round((diaDe(u.garantiaHasta) - diaDe(e.hoy)) / 86_400_000);
    const ref = referenciaTexto(u.ventaRef);
    filas.push({
      productoId: u.productoId, nombre: e.nombres.get(u.productoId) ?? u.productoId, serie: u.serie, ...(ref !== undefined ? { ventaRef: ref } : {}),
      garantiaHasta: u.garantiaHasta, estado: dias < 0 ? 'vencida' : dias <= DIAS_POR_VENCER ? 'por vencer' : 'vigente', diasRestantes: dias,
    });
  }
  filas.sort((a, b) => a.garantiaHasta.localeCompare(b.garantiaHasta) || a.serie.localeCompare(b.serie));
  return { conteo, filas };
}
