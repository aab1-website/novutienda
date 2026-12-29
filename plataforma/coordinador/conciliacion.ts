// Conciliación entre módulos (encargo del 29/11/2026, plan §3.2; PR-6 y PR-13): revisa que ventas, pedidos, inventario
// y caja cuadren entre sí. Cruza pos e inventarios, por eso vive en el coordinador (prueba de ubicación, pregunta 6).
//
// Función PURA sobre documentos ya leídos: la usan la prueba de conciliación (escenario completo en memoria) y el
// diagnóstico en vivo del administrador (`consola.conciliar`). Concilia por IDENTIDAD de operación, nunca por hora (I8): la
// hora de un movimiento la pone Firestore y la de una venta el servidor de funciones; cerca de la medianoche difieren.
//
// Invariantes:
//  I1 ventas ↔ inventario: cada venta tiene su operación `venta-{id}` y, por producto y almacén, la salida de sus movimientos
//     es la cantidad de sus líneas; una venta anulada tiene además `venta-anula-{id}` que devuelve exactamente lo mismo. Las
//     líneas de productos que no controlan stock (sin `stockTotal`, `controlaStock: false`) no mueven inventario y no cuentan.
//     La venta de un pedido de WhatsApp (`origen`, `pedidoId`) no tiene operación propia: su salida es `nc-{pedidoId}` y su
//     devolución `nc-anula-{pedidoId}`. Un pedido unido a una venta de caja (`nc-` sin líneas) no suma nada a la venta.
//  I2 pedidos de WhatsApp ↔ inventario: cada `nc-anula-{id}` tiene su `nc-{id}` y devuelve exactamente lo que salió.
//  I3 kardex: por producto y almacén, la suma de todos los movimientos es la existencia (y no hay movimientos sin
//     existencia); el stock total del producto es la suma de sus existencias. Necesita el kardex completo del tenant.
//  I4/I5 caja: los totales guardados de cada turno cerrado son los que salen de reconstruirlos desde sus ventas, cobros,
//     movimientos de caja y anulaciones (la fórmula del arqueo, `reconstruirTotales` de pos).
import { reconstruirTotales, type OperacionesTurno } from '@novutienda/pos';

export interface DocConciliacion {
  readonly id: string;
  readonly datos: Readonly<Record<string, unknown>>;
}

export interface DatosConciliacion {
  readonly ventas: readonly DocConciliacion[];
  readonly anulaciones: readonly DocConciliacion[];
  readonly operaciones: readonly DocConciliacion[];
  readonly movimientos: readonly DocConciliacion[];
  readonly existencias: readonly DocConciliacion[];
  readonly productos: readonly DocConciliacion[];
  readonly turnos: readonly DocConciliacion[];
  readonly cobros: readonly DocConciliacion[];
  readonly movimientosCaja: readonly DocConciliacion[];
}

export type Invariante = 'I1' | 'I2' | 'I3' | 'I4';

export interface Diferencia {
  readonly invariante: Invariante;
  /** Qué no cuadra: la venta, el pedido, el producto y almacén o el turno (ids, nunca datos de clientes). */
  readonly objeto: string;
  /** En palabras de usuaria, con las dos cifras. */
  readonly detalle: string;
}

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
const txt = (x: unknown): string => (typeof x === 'string' ? x : '');
const lista = (x: unknown): readonly Record<string, unknown>[] => (Array.isArray(x) ? (x as Record<string, unknown>[]) : []);

/** Por operación, la suma de deltas de cada `producto__almacén`. */
function deltasPorOperacion(movs: readonly DocConciliacion[]): Map<string, Map<string, number>> {
  const m = new Map<string, Map<string, number>>();
  for (const x of movs) {
    const op = txt(x.datos['operacionId']);
    if (op === '') continue;
    const k = `${txt(x.datos['productoId'])}__${txt(x.datos['ubicacionId'])}`;
    const porClave = m.get(op) ?? new Map<string, number>();
    porClave.set(k, (porClave.get(k) ?? 0) + num(x.datos['delta']));
    m.set(op, porClave);
  }
  return m;
}

const totalDe = (m: ReadonlyMap<string, number> | undefined): number => [...(m?.values() ?? [])].reduce((a, b) => a + b, 0);

/** Primera clave en que dos mapas difieren (cero y ausente son lo mismo), o `undefined` si son iguales. */
function primeraDiferencia(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): string | undefined {
  for (const k of new Set([...a.keys(), ...b.keys()])) if ((a.get(k) ?? 0) !== (b.get(k) ?? 0)) return k;
  return undefined;
}

/** Totales sin las cifras en cero, con claves ordenadas: dos totales iguales dan el mismo texto. */
function normalizar(t: unknown): string {
  const salida: Record<string, Record<string, number>> = {};
  if (typeof t === 'object' && t !== null) {
    for (const moneda of Object.keys(t).sort()) {
      const porMedio = (t as Record<string, unknown>)[moneda];
      if (typeof porMedio !== 'object' || porMedio === null) continue;
      const limpio: Record<string, number> = {};
      for (const k of Object.keys(porMedio).sort()) {
        const v = num((porMedio as Record<string, unknown>)[k]);
        if (v !== 0) limpio[k] = v;
      }
      if (Object.keys(limpio).length > 0) salida[moneda] = limpio;
    }
  }
  return JSON.stringify(salida);
}

export function conciliar(d: DatosConciliacion): Diferencia[] {
  const dif: Diferencia[] = [];
  const ops = new Set(d.operaciones.map((o) => o.id));
  const deltas = deltasPorOperacion(d.movimientos);

  // I1: ventas ↔ inventario, por producto y almacén, solo con los productos que controlan stock.
  const controla = new Set(d.productos.filter((p) => typeof p.datos['stockTotal'] === 'number').map((p) => p.id));
  for (const v of d.ventas) {
    const esperado = new Map<string, number>();
    for (const l of lista(v.datos['lineas'])) {
      if (!controla.has(txt(l['productoId']))) continue;
      const k = `${txt(l['productoId'])}__${txt(l['almacenId'])}`;
      esperado.set(k, (esperado.get(k) ?? 0) + num(l['cantidad']));
    }
    const pedidoId = v.datos['origen'] === 'whatsapp' ? txt(v.datos['pedidoId']) : '';
    const salida = pedidoId === '' ? `venta-${v.id}` : `nc-${pedidoId}`;
    const salio = new Map([...(deltas.get(salida) ?? new Map<string, number>())].map(([k, x]) => [k, -x] as const));
    if (!ops.has(salida)) dif.push({ invariante: 'I1', objeto: `venta ${v.id}`, detalle: 'La venta no tiene su salida de inventario.' });
    else {
      const k = primeraDiferencia(esperado, salio);
      if (k !== undefined) dif.push({ invariante: 'I1', objeto: `venta ${v.id}`, detalle: `En ${k} la venta tiene ${esperado.get(k) ?? 0} unidades y el inventario descontó ${salio.get(k) ?? 0}.` });
    }
    const vuelta = pedidoId === '' ? `venta-anula-${v.id}` : `nc-anula-${pedidoId}`;
    if (v.datos['estado'] === 'anulada') {
      if (!ops.has(vuelta)) dif.push({ invariante: 'I1', objeto: `venta ${v.id}`, detalle: 'La venta está anulada y el inventario no devolvió la mercadería.' });
      else {
        const k = primeraDiferencia(esperado, deltas.get(vuelta) ?? new Map<string, number>());
        if (k !== undefined) dif.push({ invariante: 'I1', objeto: `venta ${v.id}`, detalle: `En ${k} la anulación debía devolver ${esperado.get(k) ?? 0} unidades y devolvió ${deltas.get(vuelta)?.get(k) ?? 0}.` });
      }
    } else if (ops.has(vuelta)) {
      dif.push({ invariante: 'I1', objeto: `venta ${v.id}`, detalle: 'El inventario devolvió la mercadería de una venta que no está anulada.' });
    }
  }

  // I2: pedidos de WhatsApp ↔ inventario.
  for (const id of ops) {
    if (!id.startsWith('nc-anula-')) continue;
    const pedido = id.slice('nc-anula-'.length);
    if (!ops.has(`nc-${pedido}`)) {
      dif.push({ invariante: 'I2', objeto: `pedido ${pedido}`, detalle: 'Hay una anulación de un pedido que no se confirmó.' });
      continue;
    }
    const salio = new Map([...(deltas.get(`nc-${pedido}`) ?? new Map<string, number>())].map(([k, x]) => [k, -x] as const));
    const volvio = deltas.get(id) ?? new Map<string, number>();
    if (primeraDiferencia(salio, volvio) !== undefined) {
      dif.push({ invariante: 'I2', objeto: `pedido ${pedido}`, detalle: `El pedido sacó ${totalDe(salio)} unidades y su anulación devolvió ${totalDe(volvio)}.` });
    }
  }

  // I3: kardex por producto y almacén, y stock total del producto.
  const sumaMovs = new Map<string, number>();
  for (const x of d.movimientos) {
    const k = `${txt(x.datos['productoId'])}__${txt(x.datos['ubicacionId'])}`;
    sumaMovs.set(k, (sumaMovs.get(k) ?? 0) + num(x.datos['delta']));
  }
  const porProducto = new Map<string, number>();
  const conExistencia = new Set<string>();
  for (const e of d.existencias) {
    const producto = txt(e.datos['productoId']);
    const k = `${producto}__${txt(e.datos['ubicacionId'])}`;
    const cantidad = num(e.datos['cantidad']);
    porProducto.set(producto, (porProducto.get(producto) ?? 0) + cantidad);
    conExistencia.add(k);
    const movida = sumaMovs.get(k) ?? 0;
    if (movida !== cantidad) dif.push({ invariante: 'I3', objeto: `existencia ${k}`, detalle: `La existencia es ${cantidad} y la suma de sus movimientos da ${movida}.` });
  }
  for (const [k, movida] of sumaMovs) {
    if (!conExistencia.has(k) && movida !== 0) dif.push({ invariante: 'I3', objeto: `existencia ${k}`, detalle: `Hay movimientos que suman ${movida} y no existe la existencia.` });
  }
  for (const p of d.productos) {
    if (typeof p.datos['stockTotal'] !== 'number') continue; // stock oculto o sin control: no se concilia
    const suma = porProducto.get(p.id) ?? 0;
    if (suma !== p.datos['stockTotal']) dif.push({ invariante: 'I3', objeto: `producto ${p.id}`, detalle: `El stock total es ${String(p.datos['stockTotal'])} y la suma de sus almacenes da ${suma}.` });
  }

  // I4/I5: caja. Los totales del turno, reconstruidos con la fórmula del arqueo.
  const operacionesTurno: OperacionesTurno = {
    ventas: d.ventas.map((v) => ({ turnoId: txt(v.datos['turnoId']), moneda: txt(v.datos['moneda']), pagos: lista(v.datos['pagos']) as never })),
    cobrosCredito: d.cobros.map((c) => c.datos as never),
    movimientos: d.movimientosCaja.map((m) => m.datos as never),
    anulaciones: d.anulaciones.map((a) => ({
      turnoIdReembolso: txt(a.datos['turnoIdReembolso']), moneda: txt(a.datos['moneda']), reembolsos: lista(a.datos['reembolsos']) as never, creditoCancelado: num(a.datos['creditoCancelado']),
    })),
  };
  for (const t of d.turnos) {
    if (t.datos['estado'] === 'abierto') continue; // un turno abierto todavía cambia
    const guardado = normalizar(t.datos['totales']);
    const calculado = normalizar(reconstruirTotales(t.id, operacionesTurno));
    if (guardado !== calculado) dif.push({ invariante: 'I4', objeto: `turno ${t.id}`, detalle: `Los totales guardados del turno (${guardado}) no son los de sus operaciones (${calculado}).` });
  }
  return dif;
}
