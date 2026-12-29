// Recibo por pedido de WhatsApp (plan `plan-recibo-pedido-whatsapp.md`): cuerpo firmado, stock, unión y anulación, con un doble del puerto.
import { beforeEach, describe, expect, it } from 'vitest';
import type { SobreEvento, TransaccionIdentidad } from '@novutienda/nucleo';
import { calcularFirma } from '@novutienda/nucleo/servidor';
import {
  anularPedidoFirmado,
  confirmarPedidoFirmado,
  consumirVentaAnulada,
  ejecutorDesde,
  leerCuerpoPedido,
  pedidosPorEstado,
  resumirPeriodoInventario,
  type PuertoVentaPedido,
  type ReciboDePedido,
  type VentaPedido,
} from './api.js';
import type { DobleDb } from './doble-db.js';
import { altaProducto, cargar, doc, nuevoEntorno, producto, T, verificarInvariantes } from './entorno.js';

const secreto = 'secreto-de-prueba';
const ahora = Date.parse('2026-11-04T12:00:00Z');
const marca = String(ahora);
const ANTES = '2026-11-04T11:00:00Z';

type Resultado<M extends keyof PuertoVentaPedido> = Awaited<ReturnType<Extract<PuertoVentaPedido[M], (...a: never[]) => unknown>>>;

/** Doble del puerto: cada `preparar*` lee y cada `aplicar*` escribe en `ventasDoble`, para probar orden y atomicidad. */
class PuertoDoble implements PuertoVentaPedido {
  llamadas: string[] = [];
  ventas: VentaPedido[] = [];
  consultas: unknown[] = [];
  lineas: unknown;
  estado: Resultado<'disponible'> = { ok: true };
  parecidas: Resultado<'buscarParecidas'> = { vistasHasta: ANTES, total: 0, parecidas: [] };
  rechazoVenta: Extract<Resultado<'prepararVenta'>, { ok: false }> | undefined;
  rechazoUnion: Extract<Resultado<'prepararUnion'>, { ok: false }> | undefined;

  private readonly ruta = (id: string): string => `tenants/${T}/ventasDoble/${id}`;

  async disponible(): Promise<Resultado<'disponible'>> {
    this.llamadas.push('disponible');
    return this.estado;
  }
  async buscarParecidas(_t: string, consulta: unknown): Promise<Resultado<'buscarParecidas'>> {
    this.llamadas.push('buscarParecidas');
    this.consultas.push(consulta);
    return this.parecidas;
  }
  async prepararVenta(tx: TransaccionIdentidad, _t: string, v: VentaPedido): Promise<Resultado<'prepararVenta'>> {
    this.llamadas.push('prepararVenta');
    await tx.get(this.ruta('contador'));
    if (this.rechazoVenta !== undefined) return this.rechazoVenta;
    this.ventas.push(v);
    const recibo: ReciboDePedido = { numero: 'R-1', ventaId: `venta-de-${v.pedidoId}`, unido: false, formaPago: v.formaPago, moneda: v.moneda, totalCentavos: v.totalCentavos };
    return { ok: true, plan: recibo, recibo };
  }
  aplicarVenta(tx: TransaccionIdentidad, plan: unknown, lineas: unknown): void {
    this.llamadas.push('aplicarVenta');
    this.lineas = lineas;
    const r = plan as ReciboDePedido;
    tx.create(this.ruta(r.ventaId), { ...r, anulada: false });
  }
  async prepararUnion(tx: TransaccionIdentidad, _t: string, u: { pedidoId: string; ventaId: string }): Promise<Resultado<'prepararUnion'>> {
    this.llamadas.push('prepararUnion');
    await tx.get(this.ruta(u.ventaId));
    if (this.rechazoUnion !== undefined) return this.rechazoUnion;
    const recibo: ReciboDePedido = { numero: 'C-9', ventaId: u.ventaId, unido: true, formaPago: 'mixto', moneda: 'BOB', totalCentavos: 12345 };
    return { ok: true, plan: { ...recibo, pedidoId: u.pedidoId }, recibo };
  }
  aplicarUnion(tx: TransaccionIdentidad, plan: unknown): void {
    this.llamadas.push('aplicarUnion');
    const p = plan as ReciboDePedido & { pedidoId: string };
    tx.set(this.ruta(p.ventaId), { ...p, pedidoUnido: p.pedidoId });
  }
  async leerRecibo(tx: TransaccionIdentidad, _t: string, c: { pedidoId: string; ventaUnidaId?: string }): Promise<ReciboDePedido | null> {
    this.llamadas.push('leerRecibo');
    const d = (await tx.get(this.ruta(c.ventaUnidaId ?? `venta-de-${c.pedidoId}`))).data();
    if (d === undefined) return null;
    const { numero, ventaId, unido, formaPago, moneda, totalCentavos } = d as unknown as ReciboDePedido;
    return { numero, ventaId, unido, formaPago, moneda, totalCentavos };
  }
  async prepararAnulacion(tx: TransaccionIdentidad, _t: string, c: { pedidoId: string; ventaUnidaId?: string }): Promise<{ plan: unknown; recibo: { numero: string; unido: boolean } } | null> {
    this.llamadas.push('prepararAnulacion');
    const id = c.ventaUnidaId ?? `venta-de-${c.pedidoId}`;
    const d = (await tx.get(this.ruta(id))).data();
    if (d === undefined) return null;
    return { plan: { id, d, unido: c.ventaUnidaId !== undefined }, recibo: { numero: String(d['numero']), unido: c.ventaUnidaId !== undefined } };
  }
  aplicarAnulacion(tx: TransaccionIdentidad, plan: unknown): void {
    this.llamadas.push('aplicarAnulacion');
    const p = plan as { id: string; d: Record<string, unknown>; unido: boolean };
    tx.set(this.ruta(p.id), p.unido ? { ...p.d, pedidoUnido: null } : { ...p.d, anulada: true });
  }
}

let db: DobleDb;
let puerto: PuertoDoble;

beforeEach(async () => {
  db = await nuevoEntorno();
  puerto = new PuertoDoble();
  await altaProducto(db, producto('lapiz'));
  await altaProducto(db, producto('celular', { conSerie: true, garantiaMeses: 6 }));
  await cargar(db, 'lapiz', 'tienda', 5);
  await cargar(db, 'celular', 'tienda', 2, ['SN-A', 'SN-B']);
  // Producto sin control de stock (sin `stockTotal`).
  await altaProducto(db, producto('servicio'));
  const ruta = `tenants/${T}/productos/servicio`;
  const sinStock = { ...(db.dato(ruta) as Record<string, unknown>) };
  delete sinStock['stockTotal'];
  db.poner(ruta, sinStock);
});

const foto = (): string => JSON.stringify([...db.docs]);
const solicitud = (c: string) => ({ tenantId: T, marcaTiempo: marca, firma: calcularFirma(secreto, marca, c), cuerpo: c });
const deps = (ventaPedido: PuertoVentaPedido | undefined = puerto) => ({ db, secreto, ahora: () => ahora, ...(ventaPedido !== undefined ? { ventaPedido } : {}) });
const confirmar = (c: unknown, p?: PuertoVentaPedido) => confirmarPedidoFirmado(deps(p), solicitud(JSON.stringify(c)));
const anular = (pedidoId: string, p?: PuertoVentaPedido) =>
  anularPedidoFirmado(deps(p), solicitud(JSON.stringify({ pedidoId, anuladoEn: '2026-11-04T11:59:30Z', tenantId: T })));

const items = [{ productoId: 'lapiz', cantidad: 2 }, { productoId: 'celular', cantidad: 1 }];
const venta = (extra: Record<string, unknown> = {}) => ({
  formaPago: 'qr',
  moneda: 'BOB',
  precios: [{ productoId: 'lapiz', precioCentavos: 1000 }, { productoId: 'celular', precioCentavos: 5000 }],
  totalCentavos: 7000,
  ...extra,
});
const viejo = (extra: Record<string, unknown> = {}) => ({ pedidoId: 'p1', items, confirmadoEn: '2026-11-04T11:59:00Z', ...extra });
const nuevo = (v: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => viejo({ venta: venta(v), ...extra });
const unir = () => nuevo({ parecidas: { unirA: 'caja-1' } });
const stock = (id: string) => doc(db, 'productos', id)?.['stockTotal'];

describe('cuerpo sin venta (NovuChat anterior)', () => {
  it('misma respuesta y mismas escrituras, sin tocar el puerto', async () => {
    const r = await confirmar(viejo());
    expect(r).toEqual({ estado: 200, cuerpo: { ok: true, operacionId: 'nc-p1', repetida: false } });
    expect(puerto.llamadas).toEqual([]);
    const op = doc(db, 'operaciones', 'nc-p1') as Record<string, unknown>;
    expect(Object.keys(op).sort()).toEqual(['fecha', 'hashCarga', 'por', 'resultado', 'rol', 'tipo', 'valorLista']);
    expect(await confirmar(viejo())).toEqual({ estado: 200, cuerpo: { ok: true, operacionId: 'nc-p1', repetida: true } });
    expect(await anular('p1')).toEqual({ estado: 200, cuerpo: { ok: true, operacionId: 'nc-anula-p1', repetida: false } });
    expect(doc(db, 'operaciones', 'nc-anula-p1')).not.toHaveProperty('recibo');
    expect(puerto.llamadas).toEqual([]);
  });
});

describe('validación de venta', () => {
  const precios = (a: unknown, b: unknown = 5000) => [{ productoId: 'lapiz', precioCentavos: a }, { productoId: 'celular', precioCentavos: b }];
  const malos: [string, unknown][] = [
    ['venta null', viejo({ venta: null })],
    ['clave de más en el cuerpo', viejo({ venta: venta(), extra: 1 })],
    ['clave de más en venta', nuevo({ descuento: 1 })],
    ['falta formaPago', nuevo({ formaPago: undefined })],
    ['forma de pago', nuevo({ formaPago: 'credito' })],
    ['moneda', nuevo({ moneda: 'bs' })],
    ['clave de más en precios', nuevo({ precios: [{ productoId: 'lapiz', precioCentavos: 1000, x: 1 }, precios(1000)[1]] })],
    ['precio cero', nuevo({ precios: precios(0), totalCentavos: 5000 })],
    ['precio decimal', nuevo({ precios: precios(1.5, 5000), totalCentavos: 5003 })],
    ['precio sobre el tope', nuevo({ precios: precios(10_000_000_001), totalCentavos: 20_000_005_002 })],
    ['precio de otro producto', nuevo({ precios: [precios(1000)[0], { productoId: 'servicio', precioCentavos: 5000 }] })],
    ['precio repetido', nuevo({ precios: [precios(1000)[0], precios(1000)[0]], totalCentavos: 4000 })],
    ['faltan precios', nuevo({ precios: [precios(1000)[0]], totalCentavos: 2000 })],
    ['total distinto', nuevo({ totalCentavos: 7001 })],
    ['total sobre el tope', viejo({ items: [{ productoId: 'lapiz', cantidad: 200 }], venta: venta({ precios: [{ productoId: 'lapiz', precioCentavos: 10_000_000_000 }], totalCentavos: 2_000_000_000_000 }) })],
    ['items repetidos', viejo({ items: [{ productoId: 'lapiz', cantidad: 1 }, { productoId: 'lapiz', cantidad: 1 }], venta: venta({ precios: [precios(1000)[0], precios(1000)[0]], totalCentavos: 2000 }) })],
    ['clave de más en cliente', nuevo({ cliente: { nombre: 'Ana', ci: '1' } })],
    ['nombre vacío', nuevo({ cliente: { nombre: '' } })],
    ['nombre largo', nuevo({ cliente: { nombre: 'a'.repeat(81) } })],
    ['nombre con control', nuevo({ cliente: { nombre: 'a\nb' } })],
    ['celular corto', nuevo({ cliente: { celular: '1234567' } })],
    ['celular largo', nuevo({ cliente: { celular: '1'.repeat(16) } })],
    ['celular con signo', nuevo({ cliente: { celular: '+59170000000' } })],
    ['preciosAceptados false', nuevo({ preciosAceptados: false })],
    ['parecidas vacía', nuevo({ parecidas: {} })],
    ['unirA y ninguna', nuevo({ parecidas: { unirA: 'v', ninguna: true } })],
    ['unirA vacío', nuevo({ parecidas: { unirA: '' } })],
    ['ninguna false', nuevo({ parecidas: { ninguna: false, vistasHasta: ANTES } })],
    ['sin vistasHasta', nuevo({ parecidas: { ninguna: true } })],
    ['vistasHasta mal formado', nuevo({ parecidas: { ninguna: true, vistasHasta: '2026-11-04 11:00' } })],
    ['vistasHasta futuro', nuevo({ parecidas: { ninguna: true, vistasHasta: '2026-11-04T12:01:01Z' } })],
  ];
  it.each(malos)('400: %s', async (_n, cuerpo) => {
    const antes = foto();
    expect((await confirmar(cuerpo)).estado).toBe(400);
    expect(foto()).toBe(antes);
    expect(puerto.llamadas).toEqual([]);
  });

  it('acepta los límites justos (nombre de 80, celular de 8 y 15, vistasHasta hasta 60 s adelantado)', () => {
    for (const v of [{ cliente: { nombre: 'ñ'.repeat(80), celular: '12345678' } }, { cliente: { celular: '1'.repeat(15) } }, { cliente: {} }, { parecidas: { ninguna: true, vistasHasta: '2026-11-04T12:00:00Z' } }, { parecidas: { ninguna: true, vistasHasta: '2026-11-04T12:01:00Z' } }]) {
      expect(() => leerCuerpoPedido(JSON.stringify(nuevo(v)), ahora)).not.toThrow();
    }
  });
});

describe('confirmar con venta', () => {
  it('descuenta, crea el recibo en la misma transacción y entrega al puerto las series asignadas', async () => {
    const r = await confirmar(nuevo({ cliente: { nombre: 'Persona Ficticia', celular: '59170000000' } }));
    expect(r).toEqual({
      estado: 200,
      cuerpo: { ok: true, operacionId: 'nc-p1', repetida: false, recibo: { numero: 'R-1', ventaId: 'venta-de-p1', unido: false, formaPago: 'qr', moneda: 'BOB', totalCentavos: 7000 } },
    });
    expect(puerto.llamadas).toEqual(['disponible', 'buscarParecidas', 'prepararVenta', 'aplicarVenta']);
    expect(puerto.consultas).toEqual([{ items, celular: '59170000000' }]);
    expect(puerto.ventas[0]).toMatchObject({ pedidoId: 'p1', preciosAceptados: false, cliente: { nombre: 'Persona Ficticia' } });
    expect(puerto.lineas).toContainEqual({ productoId: 'celular', almacenId: 'tienda', cantidad: 1, series: ['SN-A'] });
    expect(doc(db, 'operaciones', 'nc-p1')).toMatchObject({ ventaId: 'venta-de-p1' });
    expect(doc(db, 'operaciones', 'nc-p1')).not.toHaveProperty('valorLista');
    expect(stock('lapiz')).toBe(3);
    // Los datos personales solo van al puerto: ni operación, ni movimientos, ni auditoría.
    expect(foto()).not.toContain('Persona Ficticia');
    expect(foto()).not.toContain('59170000000');
    verificarInvariantes(db);
  });

  it('repetida: devuelve lo registrado aunque cambien pago y precios, sin buscar parecidas', async () => {
    const primero = await confirmar(nuevo());
    puerto.llamadas = [];
    puerto.parecidas = { vistasHasta: ANTES, total: 1, parecidas: [] };
    const otro = await confirmar(nuevo({ formaPago: 'efectivo', totalCentavos: 2002, precios: [{ productoId: 'lapiz', precioCentavos: 1 }, { productoId: 'celular', precioCentavos: 2000 }] }));
    expect(otro.cuerpo).toEqual({ ...primero.cuerpo, repetida: true });
    expect(puerto.llamadas).toEqual(['leerRecibo']);
    expect((await confirmar(nuevo({}, { items: [items[0], { productoId: 'celular', cantidad: 2 }], venta: venta({ totalCentavos: 12000 }) }))).estado).toBe(409);
  });

  it('409 venta-parecida antes de precio y stock, sin escribir ni exponer datos de más', async () => {
    const candidata = {
      ventaId: 'caja-1', numero: 'C-9', fecha: ANTES, moneda: 'BOB', totalCentavos: 7000, exacta: true, mismoTelefono: false, totalItems: 12,
      items: Array.from({ length: 12 }, (_, i) => ({ productoId: `x${i}`, nombre: 'n'.repeat(90), cantidad: 1 })),
    };
    puerto.parecidas = { vistasHasta: ANTES, total: 5, parecidas: Array.from({ length: 4 }, () => ({ ...candidata, cliente: 'reservado' })) };
    puerto.rechazoVenta = { ok: false, error: 'sin_cotizacion' };
    const antes = foto();
    const r = await confirmar(viejo({ items: [{ productoId: 'lapiz', cantidad: 99 }], venta: venta({ precios: [{ productoId: 'lapiz', precioCentavos: 1 }], totalCentavos: 99 }) }));
    expect(r.estado).toBe(409);
    expect(r.cuerpo).toMatchObject({ ok: false, error: 'venta-parecida', vistasHasta: ANTES, totalParecidas: 5 });
    const vistas = r.cuerpo['parecidas'] as (typeof candidata)[];
    expect(vistas).toHaveLength(3);
    expect(vistas[0]?.items).toHaveLength(10);
    expect(vistas[0]?.items[0]?.nombre).toHaveLength(80);
    expect(JSON.stringify(r.cuerpo)).not.toContain('reservado');
    expect(puerto.llamadas).toEqual(['disponible', 'buscarParecidas']);
    expect(foto()).toBe(antes);
  });

  it('con ninguna, solo se buscan ventas posteriores a vistasHasta', async () => {
    expect((await confirmar(nuevo({ parecidas: { ninguna: true, vistasHasta: ANTES } }))).estado).toBe(200);
    expect(puerto.consultas).toEqual([{ items, despuesDe: ANTES }]);
  });

  it.each([
    ['precio-fuera-de-rango', { ok: false, error: 'precio-fuera-de-rango', lineas: [{ productoId: 'lapiz', enviadoCentavos: 1000, listaCentavos: null }] }, 409],
    ['sin_cotizacion', { ok: false, error: 'sin_cotizacion' }, 503],
    ['moneda-no-admitida', { ok: false, error: 'moneda-no-admitida' }, 400],
  ] as const)('%s: antes del stock y sin escribir', async (_n, rechazo, estado) => {
    puerto.rechazoVenta = rechazo;
    const antes = foto();
    const sinStock = viejo({ items: [{ productoId: 'lapiz', cantidad: 99 }], venta: venta({ precios: [{ productoId: 'lapiz', precioCentavos: 1000 }], totalCentavos: 99000 }) });
    expect(await confirmar(sinStock)).toEqual({ estado, cuerpo: { ...rechazo } });
    expect(foto()).toBe(antes);
  });

  it('sin stock: 409 y solo la auditoría de rechazo; el puerto no escribe', async () => {
    const r = await confirmar(viejo({ items: [{ productoId: 'lapiz', cantidad: 99 }], venta: venta({ precios: [{ productoId: 'lapiz', precioCentavos: 1000 }], totalCentavos: 99000 }) }));
    expect(r).toMatchObject({ estado: 409, cuerpo: { ok: false, error: 'stock-insuficiente' } });
    expect(puerto.llamadas).not.toContain('aplicarVenta');
    expect(doc(db, 'operaciones', 'nc-p1')).toBeUndefined();
    expect(stock('lapiz')).toBe(5);
  });

  it('unirA: sin precio ni stock; operación sin líneas ni movimientos con ventaUnidaId', async () => {
    const movimientos = db.coleccion(`tenants/${T}/movimientos`).length;
    puerto.rechazoVenta = { ok: false, error: 'sin_cotizacion' };
    const r = await confirmar(viejo({ items: [{ productoId: 'lapiz', cantidad: 99 }], venta: venta({ precios: [{ productoId: 'lapiz', precioCentavos: 1 }], totalCentavos: 99, parecidas: { unirA: 'caja-1' } }) }));
    expect(r).toMatchObject({ estado: 200, cuerpo: { recibo: { numero: 'C-9', ventaId: 'caja-1', unido: true, formaPago: 'mixto' } } });
    expect(puerto.llamadas).toEqual(['disponible', 'prepararUnion', 'aplicarUnion']);
    expect(doc(db, 'operaciones', 'nc-p1')).toMatchObject({ ventaUnidaId: 'caja-1', resultado: { lineas: [] } });
    expect(db.coleccion(`tenants/${T}/movimientos`)).toHaveLength(movimientos);
    expect(stock('lapiz')).toBe(5);
  });

  it.each(['inexistente', 'anulada', 'ya-unida', 'no-coincide'] as const)('409 venta-no-unible (%s) sin escribir', async (motivo) => {
    puerto.rechazoUnion = { ok: false, error: 'venta-no-unible', motivo };
    const antes = foto();
    expect(await confirmar(unir())).toEqual({ estado: 409, cuerpo: { ok: false, error: 'venta-no-unible', motivo } });
    expect(foto()).toBe(antes);
  });
});

describe('sin recibo', () => {
  it.each(['modulo-apagado', 'configuracion-no-soportada'] as const)('%s: descuenta como hoy y lo recuerda en el reintento', async (motivo) => {
    puerto.estado = { ok: false, motivo };
    const r = await confirmar(nuevo());
    expect(r.cuerpo).toEqual({ ok: true, operacionId: 'nc-p1', repetida: false, recibo: null, motivoSinRecibo: motivo });
    expect(puerto.llamadas).toEqual(['disponible']);
    expect(doc(db, 'operaciones', 'nc-p1')).toHaveProperty('valorLista');
    expect(stock('lapiz')).toBe(3);
    puerto.estado = { ok: true };
    expect((await confirmar(nuevo())).cuerpo).toMatchObject({ repetida: true, recibo: null, motivoSinRecibo: motivo });
  });

  it('sin puerto: modulo-apagado', async () => {
    const r = await confirmarPedidoFirmado({ db, secreto, ahora: () => ahora }, solicitud(JSON.stringify(nuevo())));
    expect(r.cuerpo).toMatchObject({ recibo: null, motivoSinRecibo: 'modulo-apagado' });
  });

  it.each(['sin puerto', 'modulo-apagado', 'configuracion-no-soportada'] as const)('%s con unirA: 409 venta-no-unible sin escribir ni descontar', async (caso) => {
    if (caso !== 'sin puerto') puerto.estado = { ok: false, motivo: caso };
    const antes = foto();
    const d = caso === 'sin puerto' ? { db, secreto, ahora: () => ahora } : deps();
    expect(await confirmarPedidoFirmado(d, solicitud(JSON.stringify(unir())))).toEqual({ estado: 409, cuerpo: { ok: false, error: 'venta-no-unible', motivo: 'inexistente' } });
    expect(foto()).toBe(antes);
  });

  it('un pedido ya unido sigue respondiendo repetida aunque el módulo se apague', async () => {
    const primero = await confirmar(unir());
    puerto.estado = { ok: false, motivo: 'modulo-apagado' };
    expect(await confirmar(unir())).toEqual({ estado: 200, cuerpo: { ...primero.cuerpo, repetida: true } });
  });

  it('un pedido ya confirmado sin venta responde repetida aunque pida unir sin puerto', async () => {
    await confirmar(viejo());
    const r = await confirmarPedidoFirmado({ db, secreto, ahora: () => ahora }, solicitud(JSON.stringify(unir())));
    expect(r).toMatchObject({ estado: 200, cuerpo: { repetida: true, motivoSinRecibo: 'confirmado-sin-venta' } });
  });

  it('confirmado-sin-venta: ya lo confirmó un cuerpo sin venta', async () => {
    await confirmar(viejo());
    expect((await confirmar(nuevo())).cuerpo).toEqual({ ok: true, operacionId: 'nc-p1', repetida: true, recibo: null, motivoSinRecibo: 'confirmado-sin-venta' });
    expect(puerto.llamadas).toEqual([]);
  });
});

describe('huella con productos sin control de stock', () => {
  const mixto = viejo({ items: [{ productoId: 'lapiz', cantidad: 1 }, { productoId: 'servicio', cantidad: 1 }] });

  it('reintentar el mismo pedido responde repetida', async () => {
    expect((await confirmar(mixto)).estado).toBe(200);
    expect((await confirmar(mixto)).cuerpo).toMatchObject({ repetida: true });
  });

  it('acepta la huella anterior (solo las líneas con stock)', async () => {
    await confirmar(viejo({ items: [{ productoId: 'lapiz', cantidad: 1 }] }));
    // La operación quedó como la guardaba la versión anterior: huella de la línea con stock únicamente.
    expect((await confirmar(mixto)).cuerpo).toMatchObject({ repetida: true });
    expect((await confirmar(viejo({ items: [{ productoId: 'lapiz', cantidad: 2 }, { productoId: 'servicio', cantidad: 1 }] }))).estado).toBe(409);
  });
});

describe('anulación', () => {
  it('con recibo propio: devuelve stock, anula el recibo y repetir no escribe', async () => {
    await confirmar(nuevo());
    expect(await anular('p1')).toEqual({ estado: 200, cuerpo: { ok: true, operacionId: 'nc-anula-p1', repetida: false, recibo: { numero: 'R-1', unido: false } } });
    expect(doc(db, 'ventasDoble', 'venta-de-p1')).toMatchObject({ anulada: true });
    expect(stock('lapiz')).toBe(5);
    const antes = foto();
    puerto.llamadas = [];
    expect((await anular('p1')).cuerpo).toMatchObject({ repetida: true, recibo: { numero: 'R-1', unido: false } });
    expect(puerto.llamadas).toEqual([]);
    expect(foto()).toBe(antes);
    expect((await confirmar(nuevo())).cuerpo).toMatchObject({ error: 'pedido-anulado' });
    verificarInvariantes(db);
  });

  it('unido: nc-anula sin líneas, quita la unión y no devuelve stock', async () => {
    await confirmar(unir());
    const movimientos = db.coleccion(`tenants/${T}/movimientos`).length;
    expect((await anular('p1')).cuerpo).toMatchObject({ ok: true, recibo: { numero: 'C-9', unido: true } });
    expect(doc(db, 'ventasDoble', 'caja-1')).toMatchObject({ pedidoUnido: null });
    expect(doc(db, 'operaciones', 'nc-anula-p1')).toMatchObject({ resultado: { lineas: [] } });
    expect(db.coleccion(`tenants/${T}/movimientos`)).toHaveLength(movimientos);
    expect(stock('lapiz')).toBe(5);
  });

  it('sin recibo (módulo apagado): como hoy', async () => {
    puerto.estado = { ok: false, motivo: 'modulo-apagado' };
    await confirmar(nuevo());
    puerto.llamadas = [];
    expect((await anular('p1')).cuerpo).toEqual({ ok: true, operacionId: 'nc-anula-p1', repetida: false });
    expect(puerto.llamadas).toEqual([]);
    expect(stock('lapiz')).toBe(5);
  });

  it('un pedido con recibo no se anula a medias si falta el puerto', async () => {
    await confirmar(nuevo());
    const antes = foto();
    await expect(anularPedidoFirmado({ db, secreto, ahora: () => ahora }, solicitud(JSON.stringify({ pedidoId: 'p1', anuladoEn: ANTES, tenantId: T })))).rejects.toThrow(/PuertoVentaPedido/);
    expect(foto()).toBe(antes);
  });

  it('cuerpos cruzados: confirmar y anular no se aceptan en la otra ruta', async () => {
    const anulacion = { pedidoId: 'p1', anuladoEn: ANTES, tenantId: T };
    expect((await confirmar(anulacion)).estado).toBe(400);
    expect((await confirmar({ ...nuevo(), anuladoEn: ANTES })).estado).toBe(400);
    expect((await confirmar({ ...nuevo(), tenantId: T })).estado).toBe(400);
    expect((await anularPedidoFirmado(deps(), solicitud(JSON.stringify(nuevo())))).estado).toBe(400);
  });

  it('venta.anulada de WhatsApp: no devuelve stock dos veces', async () => {
    await confirmar(nuevo());
    await anular('p1');
    const antes = stock('lapiz');
    const ev: SobreEvento = {
      id: 'e-1', tipo: 'venta.anulada', version: 1, tenantId: T, origen: 'pos', ocurridoEn: ANTES, claveIdempotencia: 'venta-de-p1',
      datos: {
        ventaId: 'venta-de-p1', turnoId: 'whatsapp', motivo: 'anulado en el chat', anuladaPor: 'whatsapp', aprobadoPor: 'whatsapp',
        lineas: [{ productoId: 'lapiz', cantidad: 2, almacenId: 'tienda', series: [] }], reembolsos: [], turnoIdReembolso: 'whatsapp', origen: 'whatsapp', pedidoId: 'p1',
      },
    };
    expect(await consumirVentaAnulada(ejecutorDesde(db), ev)).toBe(true);
    expect(stock('lapiz')).toBe(antes);
    expect(doc(db, 'operaciones', 'venta-anula-venta-de-p1')).toBeUndefined();
    verificarInvariantes(db);
  });
});

describe('reportes', () => {
  it('un pedido con venta cuenta en cantidades pero no «a precio de lista»', () => {
    const valorLista = { version: 1, estado: 'completo', moneda: 'BOB', totalCentavos: 100 };
    const operaciones = [
      { id: 'nc-a', fechaMs: 1, unidades: 2, conVenta: true },
      { id: 'nc-b', fechaMs: 2, unidades: 1, valorLista },
      { id: 'nc-anula-c', fechaMs: 3, unidades: 1, conVenta: true, valorLista },
    ];
    const resumen = resumirPeriodoInventario({ movimientos: [], operacionesPedido: operaciones, rechazados: 0, alertas: null, conCostos: false, monedaCosto: 'USD', truncado: false }).pedidosWhatsapp;
    expect(resumen).toMatchObject({ confirmados: 2, anulados: 1, sinValor: 0, aPrecioLista: [{ moneda: 'BOB', confirmadoCentavos: 100, anuladoCentavos: 0, netoCentavos: 100 }] });
    const porEstado = pedidosPorEstado({ operaciones, rechazos: [] });
    expect(porEstado.filas.map((f) => [f.pedidoId, f.unidades, f.montoCentavos])).toEqual([['a', 2, null], ['b', 1, 100], ['c', 1, null]]);
  });
});
