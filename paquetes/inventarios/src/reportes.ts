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
}

/** Operación `nc-{id}` (confirmación) o `nc-anula-{id}` (anulación) de un pedido de WhatsApp. */
export interface OperacionPedidoReporte {
  readonly id: string;
  readonly fechaMs: number;
  /** `valorLista` de la confirmación (D1). En una anulación, el de la confirmación original. Ausente en pedidos anteriores a D1. */
  readonly valorLista?: unknown;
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
    // Un traspaso deja dos movimientos por línea (sale de un almacén y entra a otro): se cuenta una vez, por su entrada.
    if (!(m.tipo === 'traspaso' && m.delta < 0)) {
      t.movimientos += 1;
      t.unidades += Math.abs(m.delta);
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
  for (const op of e.operacionesPedido) {
    const anula = esAnulacionPedido(op.id);
    if (!anula && !esConfirmacionPedido(op.id)) continue;
    if (anula) anulados += 1;
    else confirmados += 1;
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
