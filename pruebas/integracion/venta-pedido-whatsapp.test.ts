// Recibo por pedido de WhatsApp, de punta a punta con las piezas reales: cuerpo firmado (Inventarios), adaptador del
// coordinador, POS, bandeja con los consumidores de la plataforma (Recibos, Inventarios) y los puertos de reportes y
// conciliación. Plan `docs/arquitectura/plan-recibo-pedido-whatsapp.md`.
import { anularPedidoFirmado, confirmarPedidoFirmado, type DependenciasFirmadas, type RespuestaHttp } from '@novutienda/inventarios';
import type { IdModulo } from '@novutienda/nucleo';
import { calcularFirma } from '@novutienda/nucleo/servidor';
import { abrirTurno, aprobarAnulacion, confirmarVenta, ErrorPos, solicitarAnulacion, type Carrito } from '@novutienda/pos';
import type { Recibo } from '@novutienda/recibos';
import { beforeEach, describe, expect, it } from 'vitest';
import { traducirError } from '../../plataforma/conectores/firebase/errores.js';
import { conciliar, type DatosConciliacion } from '../../plataforma/coordinador/conciliacion.js';
import {
  crearLectorVentasRecientes, crearPuertoReportesPos, crearVentaPedido, idVentaDePedido, type FirestoreReportes, type FirestoreVentas,
} from '../../plataforma/coordinador/index.js';
import {
  T, T2, UUID, altaProducto, caj, cargarStock, catalogoEstandar, contar, doc, entornoListo, prepararTenant, producto, sup, type Entorno,
} from './entorno.js';
import { verificarInvariantes } from './invariantes.js';

const SECRETO = 'secreto-de-prueba';
const LAPIZ_BOB = 7_000; // 10 USD x 7
let e: Entorno;
let apagados: Set<IdModulo>;

/** Cuánto adelanta el reloj de la base respecto del de la función. */
let desfaseBaseMs = 0;
const marca = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1_000_000 });

/** `createTime` que difiere de `creadoEn`, por id de venta (confirmada después de atender la petición). */
let creadas: Map<string, number>;

/** La base fija `createTime` al confirmar; si la prueba no dice otra cosa, coincide con `creadoEn`. */
const createTimeDe = (id: string, datos: Record<string, unknown>) => {
  const deLaPrueba = creadas.get(id);
  if (deLaPrueba !== undefined) return marca(deLaPrueba);
  const creadoEn = datos['creadoEn'];
  return typeof creadoEn === 'object' && creadoEn !== null ? (creadoEn as ReturnType<typeof marca>) : marca(datos['creadoEnMs'] as number);
};

/** Lo mínimo de Firestore que usa el lector real de ventas recientes, sobre el doble de base. */
const firestoreVentas = (): FirestoreVentas => ({
  collection: (ruta) => ({
    where: (campo, _op, desde) => ({
      orderBy: () => ({
        limit: (max) => ({
          get: async () => ({
            readTime: marca(e.reloj.ahora + desfaseBaseMs),
            docs: e.db.coleccion(ruta)
              .filter((x) => (x.datos[campo] as number) >= desde)
              .sort((a, b) => (b.datos[campo] as number) - (a.datos[campo] as number))
              .slice(0, max)
              .map((x) => ({ createTime: createTimeDe(x.id, x.datos), data: () => ({ ...x.datos }) })),
          }),
        }),
      }),
    }),
  }),
});

function deps(): DependenciasFirmadas {
  const ventaPedido = crearVentaPedido({
    modulosDelTenant: async (t) => (Object.keys((e.db.dato(`tenants/${t}`)?.['modulos'] as object | undefined) ?? {}) as IdModulo[]).filter((m) => !apagados.has(m)),
    depsPos: async () => e.deps,
    ventasRecientes: crearLectorVentasRecientes(firestoreVentas()),
    ahora: () => e.reloj.ahora,
  });
  return { db: e.db, secreto: SECRETO, ahora: () => e.reloj.ahora, ventaPedido };
}

interface OpcionesVenta {
  readonly moneda?: 'BOB' | 'ARS';
  readonly formaPago?: 'qr' | 'transferencia' | 'efectivo';
  readonly precios?: Record<string, number>;
  readonly cliente?: { nombre?: string; celular?: string };
  readonly preciosAceptados?: true;
  readonly parecidas?: { unirA: string } | { ninguna: true; vistasHasta: string };
}
type Items = { productoId: string; cantidad: number }[];
const LISTA = { BOB: { lapiz: LAPIZ_BOB, celular: 70_000, servicio: LAPIZ_BOB }, ARS: { lapiz: 1_000_000, celular: 10_000_000, servicio: 1_000_000 } } as const;

function cuerpoConfirmar(pedidoId: string, items: Items, o: OpcionesVenta | 'sin-venta' = {}): string {
  const base = { pedidoId, items, confirmadoEn: new Date(e.reloj.ahora).toISOString() };
  if (o === 'sin-venta') return JSON.stringify(base);
  const moneda = o.moneda ?? 'BOB';
  const precios = items.map((i) => ({ productoId: i.productoId, precioCentavos: o.precios?.[i.productoId] ?? (LISTA[moneda] as Record<string, number>)[i.productoId] as number }));
  return JSON.stringify({
    ...base,
    venta: {
      formaPago: o.formaPago ?? 'qr', moneda, precios, totalCentavos: items.reduce((s, i, n) => s + i.cantidad * (precios[n]?.precioCentavos ?? 0), 0),
      ...(o.cliente !== undefined ? { cliente: o.cliente } : {}),
      ...(o.preciosAceptados !== undefined ? { preciosAceptados: true } : {}),
      ...(o.parecidas !== undefined ? { parecidas: o.parecidas } : {}),
    },
  });
}

function firmado(fn: typeof confirmarPedidoFirmado, cuerpo: string, tenantId = T): Promise<RespuestaHttp> {
  const marcaTiempo = String(e.reloj.ahora);
  return fn(deps(), { tenantId, marcaTiempo, firma: calcularFirma(SECRETO, marcaTiempo, cuerpo), cuerpo });
}
const confirmar = (pedidoId: string, items: Items, o: OpcionesVenta | 'sin-venta' = {}, tenantId = T): Promise<RespuestaHttp> =>
  firmado(confirmarPedidoFirmado, cuerpoConfirmar(pedidoId, items, o), tenantId);
const anular = (pedidoId: string, tenantId = T): Promise<RespuestaHttp> =>
  firmado(anularPedidoFirmado, JSON.stringify({ pedidoId, anuladoEn: new Date(e.reloj.ahora).toISOString(), tenantId }), tenantId);

const TURNO = UUID(900);
const CAJA_1 = UUID(1);
async function venderEnCaja(ventaId: string, lineas: Carrito['lineas'], totalCentavos: number, telefono = '70000000'): Promise<void> {
  if (doc(e, T, `turnos/${TURNO}`) === undefined) await abrirTurno(e.deps, T, caj, TURNO, { BOB: 0 });
  await confirmarVenta(e.deps, T, caj, ventaId, { mercado: 'BO', moneda: 'BOB', lineas, cliente: { nombre: 'Ana', telefono } }, [{ medio: 'efectivo', moneda: 'BOB', monto: totalCentavos }]);
}

const stock = (productoId: string, tenantId = T): unknown => doc(e, tenantId, `existencias/${productoId}__tienda`)?.['cantidad'];
const venta = (id: string, tenantId = T): Record<string, unknown> | undefined => doc(e, tenantId, `ventas/${id}`);
const recibo = (ventaId: string, tenantId = T): Recibo => doc(e, tenantId, `recibos/recibo-${ventaId}`) as unknown as Recibo;
const reciboDe = (r: RespuestaHttp): Record<string, unknown> => r.cuerpo['recibo'] as Record<string, unknown>;

function conciliacion(tenantId = T): ReturnType<typeof conciliar> {
  const col = (c: string) => e.db.coleccion(`tenants/${tenantId}/${c}`).map(({ id, datos }) => ({ id, datos }));
  const datos: DatosConciliacion = {
    ventas: col('ventas'), anulaciones: col('anulaciones'), operaciones: col('operaciones'), movimientos: col('movimientos'),
    existencias: col('existencias'), productos: col('productos'), turnos: col('turnos'), cobros: col('cobros_credito'), movimientosCaja: col('movimientos_caja'),
  };
  return conciliar(datos);
}

const reportes = () => crearPuertoReportesPos({
  doc: (ruta) => ({ get: async () => { const d = e.db.dato(ruta) as Record<string, unknown> | undefined; return { exists: d !== undefined, data: () => d }; } }),
  collection: (ruta) => ({ where: (campo, _op, valores) => ({ get: async () => ({ docs: e.db.coleccion(ruta).filter((x) => valores.includes(x.datos[campo] as string)).map((x) => ({ data: () => x.datos })) }) }) }),
} satisfies FirestoreReportes, async () => 'USD');

async function entregar(tenantId = T): Promise<void> {
  expect((await e.bandeja.entregar(tenantId, { duplicados: 1, orden: 'barajado' })).fallidas).toEqual([]);
}

beforeEach(async () => {
  e = await entornoListo();
  apagados = new Set();
  desfaseBaseMs = 0;
  creadas = new Map();
});

describe('identificador de la venta del pedido', () => {
  it('es determinista, distinto por comercio y pedido, y los callables lo aceptan como UUID', () => {
    const id = idVentaDePedido(T, 'pd-1');
    expect(id).toBe(idVentaDePedido(T, 'pd-1'));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set([id, idVentaDePedido(T2, 'pd-1'), idVentaDePedido(T, 'pd-2')]).size).toBe(3);
  });
});

describe('venta con recibo propio', () => {
  it.each(['BOB', 'ARS'] as const)('en %s: un descuento, una venta y un recibo, sin turno', async (moneda) => {
    const r = await confirmar('pd-1', [{ productoId: 'lapiz', cantidad: 2 }], { moneda, cliente: { nombre: 'Rosa', celular: '59170000001' } });
    const total = moneda === 'BOB' ? 14_000 : 2_000_000;
    const ventaId = idVentaDePedido(T, 'pd-1');
    expect(r).toEqual({ estado: 200, cuerpo: { ok: true, operacionId: 'nc-pd-1', repetida: false, recibo: { numero: 'A-000001', ventaId, unido: false, formaPago: 'qr', moneda, totalCentavos: total } } });
    expect(stock('lapiz')).toBe(8);
    expect(venta(ventaId)).toMatchObject({ origen: 'whatsapp', pedidoId: 'pd-1', turnoId: 'whatsapp', total, moneda });
    await entregar();
    expect(contar(e, T, 'recibos')).toBe(1);
    expect(recibo(ventaId)).toMatchObject({ estado: 'EMITIDO', numero: 'A-000001', origen: 'whatsapp', total, moneda });
    expect(stock('lapiz')).toBe(8);
    verificarInvariantes(e, T);
    expect(conciliacion()).toEqual([]);
  });

  it('el número es correlativo entre la caja y WhatsApp, y el turno abierto no cambia sus totales', async () => {
    await venderEnCaja(CAJA_1, [{ productoId: 'lapiz', cantidad: 1 }], LAPIZ_BOB);
    const antes = doc(e, T, `turnos/${TURNO}`);
    const r = await confirmar('pd-2', [{ productoId: 'celular', cantidad: 1 }], { formaPago: 'efectivo' });
    expect(reciboDe(r)['numero']).toBe('A-000002');
    expect(doc(e, T, `turnos/${TURNO}`)).toEqual(antes);
    await venderEnCaja(UUID(2), [{ productoId: 'lapiz', cantidad: 1 }], LAPIZ_BOB);
    expect(venta(UUID(2))).toMatchObject({ receiptNo: 3 });
  });

  it('el reintento con otra forma de pago devuelve lo registrado y no escribe nada', async () => {
    const uno = await confirmar('pd-3', [{ productoId: 'lapiz', cantidad: 1 }], { formaPago: 'qr' });
    const escrituras = [contar(e, T, 'movimientos'), contar(e, T, 'eventos'), contar(e, T, 'auditoria')];
    const dos = await confirmar('pd-3', [{ productoId: 'lapiz', cantidad: 1 }], { formaPago: 'efectivo', precios: { lapiz: 100 } });
    expect(dos.cuerpo).toEqual({ ...uno.cuerpo, repetida: true });
    expect([contar(e, T, 'movimientos'), contar(e, T, 'eventos'), contar(e, T, 'auditoria')]).toEqual(escrituras);
  });

  it('dos confirmaciones simultáneas: una venta, un descuento y un número', async () => {
    const rs = await Promise.all([confirmar('pd-4', [{ productoId: 'lapiz', cantidad: 3 }]), confirmar('pd-4', [{ productoId: 'lapiz', cantidad: 3 }])]);
    expect(rs.map((r) => r.estado)).toEqual([200, 200]);
    expect(rs.map((r) => r.cuerpo['repetida']).sort()).toEqual([false, true]);
    expect(reciboDe(rs[0] as RespuestaHttp)).toEqual(reciboDe(rs[1] as RespuestaHttp));
    expect([contar(e, T, 'ventas'), stock('lapiz'), doc(e, T, 'contadores/recibo_A')?.['ultimo']]).toEqual([1, 7, 1]);
  });

  it('precio fuera de rango: 409 sin escribir; aceptado, el recibo lleva el precio del pedido', async () => {
    const no = await confirmar('pd-5', [{ productoId: 'lapiz', cantidad: 1 }], { precios: { lapiz: 3_000 } });
    expect(no).toEqual({ estado: 409, cuerpo: { ok: false, error: 'precio-fuera-de-rango', lineas: [{ productoId: 'lapiz', enviadoCentavos: 3_000, listaCentavos: LAPIZ_BOB }] } });
    expect([contar(e, T, 'ventas'), stock('lapiz'), doc(e, T, 'operaciones/nc-pd-5')]).toEqual([0, 10, undefined]);
    const si = await confirmar('pd-5', [{ productoId: 'lapiz', cantidad: 1 }], { precios: { lapiz: 3_000 }, preciosAceptados: true });
    expect(reciboDe(si)).toMatchObject({ totalCentavos: 3_000 });
  });

  it('un producto sin control de stock entra en el recibo y no mueve inventario; el reintento no da conflicto', async () => {
    await altaProducto(e, T, producto('servicio', { controlaStock: false }));
    const items = [{ productoId: 'servicio', cantidad: 2 }, { productoId: 'lapiz', cantidad: 1 }];
    const r = await confirmar('pd-6', items);
    expect(r.estado).toBe(200);
    expect((venta(idVentaDePedido(T, 'pd-6'))?.['lineas'] as unknown[]).length).toBe(2);
    expect((await confirmar('pd-6', items)).cuerpo['repetida']).toBe(true);
    verificarInvariantes(e, T);
    expect(conciliacion()).toEqual([]);
  });

  it('la serie asignada (la más antigua) sale en el recibo', async () => {
    await confirmar('pd-7', [{ productoId: 'celular', cantidad: 1 }]);
    await entregar();
    expect(recibo(idVentaDePedido(T, 'pd-7')).lineas[0]).toMatchObject({ series: ['SN-A'] });
    expect(doc(e, T, 'unidades/celular__SN-A')).toMatchObject({ estado: 'vendida' });
  });

  it('un producto inexistente responde igual con recibo que sin él (409, no error del servidor)', async () => {
    const con = await confirmar('pd-8', [{ productoId: 'no-existe', cantidad: 1 }], { precios: { 'no-existe': 100 } });
    const sin = await confirmar('pd-9', [{ productoId: 'no-existe', cantidad: 1 }], 'sin-venta');
    expect(con).toEqual(sin);
    expect(con.estado).toBe(409);
  });

  it('el aislamiento entre comercios: mismo pedido, ventas, números y stock separados', async () => {
    await prepararTenant(e, T2);
    await catalogoEstandar(e, T2);
    await venderEnCaja(CAJA_1, [{ productoId: 'lapiz', cantidad: 1 }], LAPIZ_BOB);
    const otro = await confirmar('pd-1', [{ productoId: 'lapiz', cantidad: 1 }], { parecidas: { unirA: CAJA_1 } }, T2);
    expect(otro).toEqual({ estado: 409, cuerpo: { ok: false, error: 'venta-no-unible', motivo: 'inexistente' } });
    const r = await confirmar('pd-1', [{ productoId: 'lapiz', cantidad: 1 }], {}, T2);
    expect(reciboDe(r)).toMatchObject({ numero: 'A-000001', ventaId: idVentaDePedido(T2, 'pd-1') });
    expect([stock('lapiz'), stock('lapiz', T2)]).toEqual([9, 9]);
    expect(venta(idVentaDePedido(T2, 'pd-1'))).toBeUndefined();
    expect((await anular('pd-1')).estado).toBe(409);
  });
});

describe('sin recibo', () => {
  it('un cuerpo sin `venta` (NovuChat viejo) responde y escribe igual que antes', async () => {
    const r = await confirmar('pd-v', [{ productoId: 'lapiz', cantidad: 1 }], 'sin-venta');
    expect(r).toEqual({ estado: 200, cuerpo: { ok: true, operacionId: 'nc-pd-v', repetida: false } });
    expect([contar(e, T, 'ventas'), stock('lapiz')]).toEqual([0, 9]);
    // Un reintento de un NovuChat actualizado no crea un recibo retroactivo.
    expect((await confirmar('pd-v', [{ productoId: 'lapiz', cantidad: 1 }])).cuerpo).toMatchObject({ repetida: true, recibo: null, motivoSinRecibo: 'confirmado-sin-venta' });
  });

  it('con el POS apagado descuenta stock como antes y la anulación también', async () => {
    apagados = new Set<IdModulo>(['pos']);
    const r = await confirmar('pd-a', [{ productoId: 'lapiz', cantidad: 2 }]);
    expect(r.cuerpo).toMatchObject({ ok: true, recibo: null, motivoSinRecibo: 'modulo-apagado' });
    expect([contar(e, T, 'ventas'), stock('lapiz')]).toEqual([0, 8]);
    expect((await anular('pd-a')).cuerpo).toEqual({ ok: true, operacionId: 'nc-anula-pd-a', repetida: false });
    expect(stock('lapiz')).toBe(10);
  });

  it('cuerpos cruzados entre confirmar y anular: 400 y nada escrito', async () => {
    const enAnular = await firmado(anularPedidoFirmado, cuerpoConfirmar('pd-x', [{ productoId: 'lapiz', cantidad: 1 }]));
    const enConfirmar = await firmado(confirmarPedidoFirmado, JSON.stringify({ pedidoId: 'pd-x', anuladoEn: new Date(e.reloj.ahora).toISOString(), tenantId: T }));
    expect([enAnular.estado, enConfirmar.estado]).toEqual([400, 400]);
    expect([contar(e, T, 'ventas'), stock('lapiz')]).toEqual([0, 10]);
  });
});

describe('unión con una venta de caja', () => {
  it('con la última unidad ya vendida en caja ofrece la unión, no «sin stock»; unir y anular no mueven inventario', async () => {
    await venderEnCaja(CAJA_1, [{ productoId: 'celular', cantidad: 3, series: ['SN-A', 'SN-B', 'SN-C'] }], 210_000, '70000002');
    const items = [{ productoId: 'celular', cantidad: 1 }];
    const q = await confirmar('pd-u', items, { cliente: { celular: '59170000002' } });
    expect(q.estado).toBe(409);
    expect(q.cuerpo).toMatchObject({ ok: false, error: 'venta-parecida', totalParecidas: 1, parecidas: [{ ventaId: CAJA_1, numero: 'A-000001', mismoTelefono: true, exacta: false }] });
    expect(JSON.stringify(q.cuerpo)).not.toContain('70000002');
    expect(doc(e, T, 'operaciones/nc-pd-u')).toBeUndefined();

    const u = await confirmar('pd-u', items, { parecidas: { unirA: CAJA_1 } });
    const esperado = { numero: 'A-000001', ventaId: CAJA_1, unido: true, formaPago: 'efectivo', moneda: 'BOB', totalCentavos: 210_000 };
    expect(u.cuerpo).toMatchObject({ ok: true, repetida: false, recibo: esperado });
    expect((await confirmar('pd-u', items)).cuerpo).toMatchObject({ repetida: true, recibo: esperado });
    expect(venta(CAJA_1)).toMatchObject({ pedidoUnido: { pedidoId: 'pd-u' } });
    expect([contar(e, T, 'ventas'), stock('celular')]).toEqual([1, 0]);
    expect(conciliacion()).toEqual([]);
    // Una venta admite un solo pedido.
    expect((await confirmar('pd-u2', items, { parecidas: { unirA: CAJA_1 } })).cuerpo).toMatchObject({ error: 'venta-no-unible', motivo: 'ya-unida' });

    expect((await anular('pd-u')).cuerpo).toMatchObject({ ok: true, repetida: false, recibo: { numero: 'A-000001', unido: true } });
    expect(venta(CAJA_1)?.['pedidoUnido']).toBeUndefined();
    expect(venta(CAJA_1)).toMatchObject({ estado: 'confirmada' });
    expect([contar(e, T, 'anulaciones'), stock('celular')]).toEqual([0, 0]);
    expect(conciliacion()).toEqual([]);
  });

  const uno = [{ productoId: 'lapiz', cantidad: 1 }];
  const ninguna = (q: RespuestaHttp): OpcionesVenta => ({ parecidas: { ninguna: true, vistasHasta: q.cuerpo['vistasHasta'] as string } });

  it.each([['a los 20 segundos', 20_000], ['10 minutos después', 600_000]])('«ninguna» %s confirma a la primera una venta mostrada a los 5 segundos', async (_n, espera) => {
    await venderEnCaja(CAJA_1, uno, LAPIZ_BOB);
    e.reloj.ahora += 5_000;
    const q = await confirmar('pd-n', uno);
    expect(q.cuerpo).toMatchObject({ error: 'venta-parecida', vistasHasta: new Date(e.reloj.ahora).toISOString() });
    e.reloj.ahora += espera;
    const r = await confirmar('pd-n', uno, ninguna(q));
    expect(reciboDe(r)).toMatchObject({ unido: false, numero: 'A-000002' });
    expect(stock('lapiz')).toBe(8);
  });

  it('una venta empezada antes de la búsqueda y guardada después sí se ofrece', async () => {
    await venderEnCaja(CAJA_1, uno, LAPIZ_BOB);
    e.reloj.ahora += 10_000;
    const q = await confirmar('pd-n', uno);
    e.reloj.ahora -= 2_000;
    await venderEnCaja(UUID(2), uno, LAPIZ_BOB);
    const ruta = `tenants/${T}/ventas/${UUID(2)}`;
    e.db.poner(ruta, { ...e.db.dato(ruta), creadoEn: marca(e.reloj.ahora + 3_000) });
    e.reloj.ahora += 20_000;
    const otra = await confirmar('pd-n', uno, ninguna(q));
    expect(otra.cuerpo).toMatchObject({ error: 'venta-parecida', totalParecidas: 1, parecidas: [{ ventaId: UUID(2) }] });
    expect(reciboDe(await confirmar('pd-n', uno, ninguna(otra)))).toMatchObject({ unido: false, numero: 'A-000003' });
  });

  it('una venta con `creadoEn` anterior a la búsqueda y confirmada después sí se ofrece', async () => {
    await venderEnCaja(CAJA_1, uno, LAPIZ_BOB);
    e.reloj.ahora += 10_000;
    const q = await confirmar('pd-n', uno);
    const leido = e.reloj.ahora;
    e.reloj.ahora = leido - 50;
    await venderEnCaja(UUID(2), uno, LAPIZ_BOB);
    const ruta = `tenants/${T}/ventas/${UUID(2)}`;
    e.db.poner(ruta, { ...e.db.dato(ruta), creadoEn: marca(leido - 50) });
    creadas.set(UUID(2), leido + 30);
    e.reloj.ahora = leido + 20_000;
    const otra = await confirmar('pd-n', uno, ninguna(q));
    expect(otra.cuerpo).toMatchObject({ error: 'venta-parecida', totalParecidas: 1, parecidas: [{ ventaId: UUID(2) }] });
  });

  it('con el reloj de la base adelantado, el `vistasHasta` propio se acepta; más de 60 s, 400', async () => {
    await venderEnCaja(CAJA_1, uno, LAPIZ_BOB);
    desfaseBaseMs = 30_000;
    const q = await confirmar('pd-n', uno);
    const lejos = await confirmar('pd-n', uno, { parecidas: { ninguna: true, vistasHasta: new Date(e.reloj.ahora + 61_000).toISOString() } });
    expect(lejos.estado).toBe(400);
    expect(reciboDe(await confirmar('pd-n', uno, ninguna(q)))).toMatchObject({ unido: false });
  });

  it('anular en caja una venta unida devuelve su stock una sola vez; anular después el pedido no lo repite', async () => {
    await venderEnCaja(CAJA_1, [{ productoId: 'lapiz', cantidad: 2 }], 2 * LAPIZ_BOB);
    await confirmar('pd-c', [{ productoId: 'lapiz', cantidad: 2 }], { parecidas: { unirA: CAJA_1 } });
    await solicitarAnulacion(e.deps, T, caj, CAJA_1, 'devolución');
    await aprobarAnulacion(e.deps, T, sup, CAJA_1, 'aprobada');
    await entregar();
    expect(stock('lapiz')).toBe(10);
    expect((await anular('pd-c')).cuerpo).toMatchObject({ ok: true, recibo: { unido: true } });
    await entregar();
    expect(stock('lapiz')).toBe(10);
    verificarInvariantes(e, T);
    expect(conciliacion()).toEqual([]);
  });
});

describe('anulación del pedido con recibo propio', () => {
  it('anula venta y recibo y devuelve el stock una sola vez tras procesar los eventos', async () => {
    await confirmar('pd-r', [{ productoId: 'lapiz', cantidad: 2 }, { productoId: 'celular', cantidad: 1 }]);
    await entregar();
    const ventaId = idVentaDePedido(T, 'pd-r');
    const r = await anular('pd-r');
    expect(r.cuerpo).toEqual({ ok: true, operacionId: 'nc-anula-pd-r', repetida: false, recibo: { numero: 'A-000001', unido: false } });
    await entregar();
    expect((await anular('pd-r')).cuerpo).toMatchObject({ repetida: true, recibo: { numero: 'A-000001', unido: false } });
    await entregar();
    expect(venta(ventaId)).toMatchObject({ estado: 'anulada' });
    expect(recibo(ventaId)).toMatchObject({ estado: 'ANULADO', numero: 'A-000001' });
    expect([stock('lapiz'), stock('celular'), contar(e, T, 'anulaciones')]).toEqual([10, 3, 1]);
    verificarInvariantes(e, T);
    expect(conciliacion()).toEqual([]);
  });

  it('desde el panel no se puede anular: anulacion-en-novuchat, con su código de borde', async () => {
    await confirmar('pd-p', [{ productoId: 'lapiz', cantidad: 1 }]);
    await abrirTurno(e.deps, T, caj, TURNO, { BOB: 0 });
    const error = await solicitarAnulacion(e.deps, T, caj, idVentaDePedido(T, 'pd-p'), 'devolución').then(() => undefined, (x: unknown) => x);
    expect(error).toBeInstanceOf(ErrorPos);
    expect(traducirError(error)).toMatchObject({ code: 'failed-precondition', details: { codigo: 'anulacion-en-novuchat' }, interno: false });
  });
});

describe('costo de lo vendido y conciliación', () => {
  it('el costo de una venta de WhatsApp sale de la operación del pedido; el de la caja, de la suya', async () => {
    await altaProducto(e, T, producto('cable', { costoUSD: 250 }));
    await cargarStock(e, T, 'cable', 'tienda', 9);
    await venderEnCaja(CAJA_1, [{ productoId: 'cable', cantidad: 1 }], 7_000);
    await confirmar('pd-k', [{ productoId: 'cable', cantidad: 3 }], { precios: { cable: 7_000 }, parecidas: { ninguna: true, vistasHasta: new Date(e.reloj.ahora).toISOString() } });
    const deWhatsapp = idVentaDePedido(T, 'pd-k');
    const esperado = { [CAJA_1]: { monedaCosto: 'USD', costo: 250, sinCosto: 0 }, [deWhatsapp]: { monedaCosto: 'USD', costo: 750, sinCosto: 0 } };
    expect(await reportes().costoDeOperaciones(T, [CAJA_1, deWhatsapp])).toEqual(esperado);
    await anular('pd-k');
    expect(await reportes().costoDeOperaciones(T, [CAJA_1, deWhatsapp])).toEqual(esperado);
    expect(conciliacion()).toEqual([]);
  });

  it('el conciliador detecta una venta de WhatsApp que no cuadra con su pedido', async () => {
    await confirmar('pd-m', [{ productoId: 'lapiz', cantidad: 2 }]);
    const ruta = `tenants/${T}/movimientos/nc-pd-m__lapiz__tienda`;
    e.db.poner(ruta, { ...e.db.dato(ruta), delta: -1 });
    expect(conciliacion().find((d) => d.invariante === 'I1')?.objeto).toBe(`venta ${idVentaDePedido(T, 'pd-m')}`);
  });
});

describe('avisos de la búsqueda de ventas parecidas', () => {
  it('una venta dañada no frena la búsqueda y queda registrada solo con su id', async () => {
    const avisos: unknown[] = [];
    const puerto = crearVentaPedido({
      modulosDelTenant: async () => ['pos'], depsPos: async () => e.deps, ahora: () => e.reloj.ahora,
      ventasRecientes: async () => ({ leidoEnMs: e.reloj.ahora, ventas: [{ datos: { ventaId: CAJA_1, cliente: { nombre: 'Persona de prueba' } } }] }),
      avisar: (mensaje, detalle) => void avisos.push([mensaje, detalle]),
    });
    expect(await puerto.buscarParecidas(T, { items: [{ productoId: 'lapiz', cantidad: 1 }] })).toMatchObject({ total: 0, parecidas: [] });
    expect(avisos).toEqual([['pedido de WhatsApp: búsqueda de ventas parecidas incompleta', { codigo: 'venta-invalida', tenantId: T, ventaId: CAJA_1 }]]);
  });
});
