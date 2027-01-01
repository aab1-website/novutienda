import { mensajeCategoriaInvalida, mensajeCostoSobreTope, mensajeGuardadoInvalido } from '@novutienda/nucleo';
import { describe, expect, it } from 'vitest';
import { AHORA, crearEntorno, uuid } from '../ayuda-pruebas.js';
import { archivoExcelDoble } from './inventario/importacion.js';
import { NOMBRES_CALLABLE, ROLES_CALLABLE } from '../api/contrato.js';
import { ErrorApi, mensajeDeError } from '../api/errores.js';
import type { Carrito, PagoEntrada } from '../api/tipos.js';

const carritoTv = (extra: Partial<Carrito> = {}, cantidad = 1, series: string[] = ['TV55-001']): Carrito => ({
  mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'tv-55', cantidad, series }], ...extra,
});
const efectivo = (monto: number): PagoEntrada[] => [{ medio: 'efectivo', moneda: 'BOB', monto }];

async function conTurno(rol: 'caj' | 'sup' | 'adm' = 'caj') {
  const e = crearEntorno(rol);
  const turnoId = uuid();
  await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 10000 } });
  return { e, turnoId };
}

async function falla(p: Promise<unknown>): Promise<ErrorApi> {
  try {
    await p;
  } catch (x) {
    expect(x).toBeInstanceOf(ErrorApi);
    return x as ErrorApi;
  }
  throw new Error('Debía fallar');
}

describe('doble: permisos del contrato', () => {
  it('cada callable rechaza a los roles que no están en su lista', async () => {
    for (const nombre of NOMBRES_CALLABLE) {
      for (const rol of ['caj', 'sup', 'adm'] as const) {
        if (ROLES_CALLABLE[nombre].includes(rol)) continue;
        const e = crearEntorno(rol);
        const err = await falla(e.api.llamar(nombre, {} as never));
        expect(err.codigoHttps).toBe('permission-denied');
        expect(err.detalle.codigo).toBe('no-autorizado');
      }
    }
  });
  it('el vendedor no ve el costo; el administrador sí', async () => {
    const caj = await crearEntorno('caj').api.llamar('listarProductos', {});
    expect(caj.every((p) => p.costoUSD === undefined)).toBe(true);
    const adm = await crearEntorno('adm').api.llamar('listarProductos', {});
    expect(adm.every((p) => typeof p.costoUSD === 'number')).toBe(true);
  });
});

describe('doble: turnos y arqueo', () => {
  it('no hay venta sin turno ni segundo turno abierto', async () => {
    const e = crearEntorno('caj');
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: carritoTv(), pagos: efectivo(1) }))).detalle.codigo).toBe('sin-turno');
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 0 } });
    expect((await falla(e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 0 } }))).detalle.codigo).toBe('turno-ya-abierto');
  });
  it('abrir el mismo turno dos veces es idempotente y valida los montos', async () => {
    const e = crearEntorno('caj');
    const turnoId = uuid();
    const a = await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 500 } });
    const b = await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 500 } });
    expect(b).toEqual(a);
    expect((await falla(e.api.llamar('abrirTurno', { turnoId: 'no-uuid', apertura: { BOB: 1 } }))).detalle.codigo).toBe('entrada-invalida');
  });
  it('el cierre conserva la diferencia negativa (no se tapa en cero)', async () => {
    const { e, turnoId } = await conTurno();
    const r = await e.api.llamar('cerrarTurno', { turnoId, contado: { BOB: 9000 } });
    expect(r.arqueo.BOB).toEqual({ esperado: 10000, contado: 9000, diferencia: -1000 });
    expect(r.turno.diferencia?.BOB).toBe(-1000);
    expect((await falla(e.api.llamar('cerrarTurno', { turnoId, contado: { BOB: 9000 } }))).detalle.codigo).toBe('turno-no-abierto');
  });
  it('exige contar todas las monedas con movimiento', async () => {
    const e = crearEntorno('caj');
    const turnoId = uuid();
    await e.api.llamar('abrirTurno', { turnoId, apertura: { BOB: 100, USD: 100 } });
    expect((await falla(e.api.llamar('cerrarTurno', { turnoId, contado: { BOB: 100 } }))).detalle.codigo).toBe('conteo-faltante');
  });
  it('solo el administrador fuerza el cierre, con motivo', async () => {
    const { e, turnoId } = await conTurno();
    e.como('adm');
    await falla(e.api.llamar('cerrarTurnoForzado', { turnoId, contado: { BOB: 10000 }, motivo: '  ' }));
    const r = await e.api.llamar('cerrarTurnoForzado', { turnoId, contado: { BOB: 10000 }, motivo: 'Se fue sin cerrar' });
    expect(r.turno.estado).toBe('cerrado_forzado');
  });
  it('la supervisión ve todos los turnos; el vendedor, solo el suyo', async () => {
    const { e } = await conTurno('caj');
    expect((await falla(e.api.llamar('listarTurnos', { estado: 'abierto' }))).codigoHttps).toBe('permission-denied');
    expect(await e.api.llamar('turnoActual', {})).not.toBeNull();
    e.como('sup');
    expect(await e.api.llamar('listarTurnos', { estado: 'abierto' })).toHaveLength(1);
    expect(await e.api.llamar('turnoActual', {})).not.toBeNull();
  });
});

describe('doble: venta', () => {
  it('cobra en efectivo con cambio, descuenta stock y serie, emite recibo y es idempotente', async () => {
    const { e } = await conTurno();
    const requestId = uuid();
    const r1 = await e.api.llamar('confirmarVenta', { requestId, carrito: carritoTv(), pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 320000, cambio: 6800 }] });
    // 450 USD * 6,96 = 3132,00 Bs.
    expect(r1.venta.total).toBe(313200);
    expect(r1.repetida).toBe(false);
    const r2 = await e.api.llamar('confirmarVenta', { requestId, carrito: carritoTv(), pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 320000, cambio: 6800 }] });
    expect(r2.repetida).toBe(true);
    const tv = (await e.api.llamar('listarProductos', {})).find((p) => p.id === 'tv-55');
    expect(tv?.existencias.tienda).toBe(2);
    const series = await e.api.llamar('listarSeries', { productoId: 'tv-55', soloDisponibles: true });
    expect(series.map((s) => s.serie)).not.toContain('TV55-001');
    const recibo = await e.api.llamar('obtenerRecibo', { ventaId: requestId });
    expect(recibo?.numero).toBe('A-000001');
    expect(recibo?.lineas[0]?.garantiaHasta).toBe('2027-11-04');
  });
  it('recalcula el precio: un precio o total alterado se rechaza', async () => {
    const { e } = await conTurno();
    const c = carritoTv();
    const alterado = { ...c, lineas: [{ productoId: 'tv-55', cantidad: 1, series: ['TV55-001'], precioMostrado: 1 }] };
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: alterado, pagos: efectivo(313200) }))).detalle.codigo).toBe('precio-alterado');
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { ...c, totalMostrado: 5 }, pagos: efectivo(313200) }))).detalle.codigo).toBe('precio-alterado');
  });
  it('el ARS se redondea al múltiplo de 100 y el USD no usa cotización', async () => {
    const { e } = await conTurno();
    await e.api.llamar('cerrarTurno', { turnoId: (await e.api.llamar('turnoActual', {}))?.turnoId ?? '', contado: { BOB: 10000 } });
    const turnoId = uuid();
    await e.api.llamar('abrirTurno', { turnoId, apertura: { ARS: 0, USD: 0 } });
    const ars = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'AR', moneda: 'ARS', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }, pagos: [{ medio: 'efectivo', moneda: 'ARS', monto: 900000 }] });
    expect(ars.venta.total).toBe(900000);
    expect(ars.venta.total % 10000).toBe(0); // múltiplo de 100 pesos
    const usd = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'USD', lineas: [{ productoId: 'cable-hdmi', cantidad: 2 }] }, pagos: [{ medio: 'efectivo', moneda: 'USD', monto: 1600 }] });
    expect(usd.venta.cotizacion).toBeNull();
    expect(usd.venta.total).toBe(1600);
  });
  it('rechaza pagos que no suman, otra moneda, cambio fuera del efectivo y QR sin referencia', async () => {
    const { e } = await conTurno();
    const c: Carrito = { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] };
    const total = 5568;
    const intentar = (pagos: PagoEntrada[]) => falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: c, pagos }));
    expect((await intentar(efectivo(total - 1))).detalle.codigo).toBe('pagos-invalidos');
    expect((await intentar([{ medio: 'efectivo', moneda: 'USD', monto: total }])).detalle.codigo).toBe('pagos-invalidos');
    expect((await intentar([{ medio: 'transferencia', moneda: 'BOB', monto: total + 100, cambio: 100 }])).detalle.codigo).toBe('pagos-invalidos');
    expect((await intentar([{ medio: 'qr', moneda: 'BOB', monto: total }])).detalle.codigo).toBe('pagos-invalidos');
  });
  it('QR se guarda como registrado por el usuario y no suma al efectivo', async () => {
    const { e } = await conTurno();
    const r = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }, pagos: [{ medio: 'qr', moneda: 'BOB', monto: 5568, referencia: 'REF-1' }] });
    expect(r.venta.pagos[0]?.registradoPor).toBe('u-caj');
    const t = await e.api.llamar('turnoActual', {});
    expect(t?.totales.BOB?.qr).toBe(5568);
    expect(t?.totales.BOB?.efectivo).toBe(0);
  });
  it('stock insuficiente y serie vendida abortan; el stock no cambia', async () => {
    const { e } = await conTurno();
    const grande: Carrito = { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'parlante', cantidad: 5 }] };
    const err = await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: grande, pagos: efectivo(87000) }));
    expect(err.detalle.codigo).toBe('stock-insuficiente');
    expect(mensajeDeError(err)).toContain('pidió 5');
    await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: carritoTv(), pagos: efectivo(313200) });
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: carritoTv(), pagos: efectivo(313200) }))).detalle.codigo).toBe('serie-no-disponible');
  });
  it('producto con serie exige una serie por unidad; sin serie, ninguna', async () => {
    const { e } = await conTurno();
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: carritoTv({}, 2, ['TV55-001']), pagos: efectivo(1) }))).detalle.codigo).toBe('series-invalidas');
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1, series: ['X'] }] }, pagos: efectivo(1) }))).detalle.codigo).toBe('series-invalidas');
  });
  describe('tope de unidades con serie por venta', () => {
    // Siembra series válidas en el estado de la prueba (no en los datos por omisión).
    const sembrar = async (nTv: number, nCel: number) => {
      const { e } = await conTurno();
      const est = e.api.estado;
      const tv = est.productos.get('tv-55');
      const cel = est.productos.get('cel-a1');
      if (tv === undefined || cel === undefined) throw new Error('Faltan productos del doble');
      tv.precioUSD = { bo: 100, ar: 100 };
      cel.precioUSD = { bo: 100, ar: 100 };
      tv.existencias.tienda = nTv;
      cel.existencias.tienda = nCel;
      const series = (pref: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${pref}-${i}`);
      const tvS = series('TOPE-TV', nTv);
      const celS = series('TOPE-CEL', nCel);
      for (const [id, ss] of [['tv-55', tvS], ['cel-a1', celS]] as const) {
        for (const s of ss) est.unidades.set(`${id}__${s}`, { productoId: id, serie: s, estado: 'disponible', ubicacionId: 'tienda' });
      }
      const carrito: Carrito = {
        mercado: 'BO', moneda: 'USD',
        lineas: [{ productoId: 'tv-55', cantidad: nTv, series: tvS }, { productoId: 'cel-a1', cantidad: nCel, series: celS }],
      };
      return { e, carrito };
    };
    it('101 unidades con serie válidas se rechazan con el mensaje del tope', async () => {
      const { e, carrito } = await sembrar(60, 41);
      const err = await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito, pagos: [{ medio: 'efectivo', moneda: 'USD', monto: 101 * 100 }] }));
      expect(err.detalle.codigo).toBe('series-invalidas');
      expect(mensajeDeError(err)).toBe('Una venta admite hasta 100 unidades con serie');
    });
    it('exactamente 100 unidades con serie pasan el tope', async () => {
      const { e, carrito } = await sembrar(60, 40);
      const r = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito, pagos: [{ medio: 'efectivo', moneda: 'USD', monto: 100 * 100 }] });
      expect(r.venta.lineas.reduce((n, l) => n + l.series.length, 0)).toBe(100);
    });
  });
  it('producto sin precio (a consultar) y moneda que no corresponde a la lista', async () => {
    const { e } = await conTurno('adm');
    await e.api.llamar('cambiarPrecioUSD', { operacionId: uuid(), productoId: 'cable-hdmi', precioUSD: { bo: 0, ar: 9 } });
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }, pagos: efectivo(1) }))).detalle.codigo).toBe('sin-precio');
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'ARS', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }, pagos: efectivo(1) }))).detalle.codigo).toBe('entrada-invalida');
  });
});

describe('doble: descuentos y aprobaciones', () => {
  const montoDesc = 20000; // 63,9 % del subtotal del cable ×? se usa sobre el televisor (313200): 6,4 %
  it('hasta 5 % pasa sin permiso; por encima exige aprobación de un solo uso', async () => {
    const { e } = await conTurno();
    const chico = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: carritoTv({ descuento: { monto: 15000, motivo: 'Cliente frecuente' } }), pagos: efectivo(298200) });
    expect(chico.venta.descuento?.aprobacionId).toBeUndefined();
    const segundo = carritoTv({ descuento: { monto: montoDesc, motivo: 'Pidió rebaja' } }, 1, ['TV55-002']);
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: segundo, pagos: efectivo(293200) }))).detalle.codigo).toBe('descuento-sin-aprobacion');
    const aprobacionId = uuid();
    await e.api.llamar('solicitarAprobacion', { aprobacionId, solicitud: { tipo: 'descuento', moneda: 'BOB', monto: montoDesc, motivo: 'Pidió rebaja' } });
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: segundo, pagos: efectivo(293200), aprobacionId }))).detalle.codigo).toBe('aprobacion-no-aprobada');
    e.como('sup');
    await e.api.llamar('resolverAprobacion', { aprobacionId, decision: 'aprobar' });
    e.como('caj');
    const ok = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: segundo, pagos: efectivo(293200), aprobacionId });
    expect(ok.venta.descuento?.aprobadoPor).toBe('u-sup');
    const tercero = carritoTv({ descuento: { monto: montoDesc, motivo: 'Otra vez' } }, 1, ['TV55-003']);
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: tercero, pagos: efectivo(293200), aprobacionId }))).detalle.codigo).toBe('aprobacion-usada');
  });
  it('la solicitud de aprobación exige una moneda de la caja del comercio', async () => {
    const e = crearEntorno('sup');
    const fallo = await falla(e.api.llamar('solicitarAprobacion', { aprobacionId: uuid(), solicitud: { tipo: 'descuento', moneda: 'XXX', monto: 100, motivo: 'x' } }));
    expect(fallo.detalle.codigo).toBe('entrada-invalida');
  });
  it('nadie aprueba su propia solicitud ni se resuelve dos veces', async () => {
    const e = crearEntorno('sup');
    const aprobacionId = uuid();
    await e.api.llamar('solicitarAprobacion', { aprobacionId, solicitud: { tipo: 'descuento', moneda: 'BOB', monto: 100, motivo: 'x' } });
    expect((await falla(e.api.llamar('resolverAprobacion', { aprobacionId, decision: 'aprobar' }))).detalle.codigo).toBe('autoaprobacion');
    e.como('adm');
    await e.api.llamar('resolverAprobacion', { aprobacionId, decision: 'rechazar' });
    expect((await falla(e.api.llamar('resolverAprobacion', { aprobacionId, decision: 'aprobar' }))).detalle.codigo).toBe('estado');
  });
  it('una aprobación de otro solicitante o por menos monto no sirve', async () => {
    const { e } = await conTurno();
    const aprobacionId = uuid();
    await e.api.llamar('solicitarAprobacion', { aprobacionId, solicitud: { tipo: 'descuento', moneda: 'BOB', monto: 100, motivo: 'poco' } });
    e.como('sup');
    await e.api.llamar('resolverAprobacion', { aprobacionId, decision: 'aprobar' });
    e.como('caj');
    const c = carritoTv({ descuento: { monto: montoDesc, motivo: 'más' } });
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: c, pagos: efectivo(293200), aprobacionId }))).detalle.codigo).toBe('aprobacion-no-coincide');
  });
});

describe('doble: carritos guardados', () => {
  const contenidoTv = { mercadoId: 'BO', moneda: 'BOB', lineas: [{ productoId: 'tv-55', almacenId: 'tienda', cantidad: 1, series: ['TV55-001'] }] };
  async function conCarrito() {
    const ctx = await conTurno();
    const carritoId = uuid();
    const k = await ctx.e.api.llamar('crearCarrito', { carritoId });
    return { ...ctx, carritoId, k };
  }
  it('crea idempotente, etiqueta por omisión, índice en el turno y lista los propios', async () => {
    const { e, carritoId, k } = await conCarrito();
    expect(k).toMatchObject({ estado: 'abierto', version: 1, etiqueta: 'Cliente 1', requestId: carritoId });
    expect(await e.api.llamar('crearCarrito', { carritoId })).toEqual(k);
    const dos = await e.api.llamar('crearCarrito', { carritoId: uuid() });
    expect(dos.etiqueta).toBe('Cliente 2');
    expect((await e.api.llamar('misCarritos', {})).map((x) => x.carritoId)).toContain(carritoId);
    expect((await e.api.llamar('turnoActual', {}))?.carritosAbiertos).toHaveLength(2);
  });
  it('tope de 10 abiertos por turno y no hay carrito sin turno', async () => {
    const { e } = await conTurno();
    for (let i = 0; i < 10; i++) await e.api.llamar('crearCarrito', { carritoId: uuid() });
    expect((await falla(e.api.llamar('crearCarrito', { carritoId: uuid() }))).detalle.codigo).toBe('limite-carritos');
    expect((await falla(crearEntorno('caj').api.llamar('crearCarrito', { carritoId: uuid() }))).detalle.codigo).toBe('sin-turno');
  });
  it('guardar sube la versión; versión vieja da conflicto con el carrito vigente', async () => {
    const { e, carritoId } = await conCarrito();
    const g = await e.api.llamar('guardarCarrito', { carritoId, version: 1, contenido: contenidoTv });
    expect(g.version).toBe(2);
    expect(g.contenido?.lineas).toHaveLength(1);
    const err = await falla(e.api.llamar('guardarCarrito', { carritoId, version: 1, etiqueta: 'Otro' }));
    expect(err.detalle.codigo).toBe('carrito-conflicto');
    expect(err.detalle.carrito?.version).toBe(2);
  });
  it('un carrito ajeno no se guarda; sup cancela con motivo y el cajero no cancela ajenos', async () => {
    const { e, carritoId } = await conCarrito();
    e.como('adm');
    expect((await falla(e.api.llamar('guardarCarrito', { carritoId, version: 1, etiqueta: 'x' }))).detalle.codigo).toBe('carrito-ajeno');
    expect((await falla(e.api.llamar('cancelarCarrito', { carritoId, motivo: '  ' }))).detalle.codigo).toBe('entrada-invalida');
    const c = await e.api.llamar('cancelarCarrito', { carritoId, motivo: 'Abandonado' });
    expect(c).toMatchObject({ estado: 'cancelado', motivoCancelacion: 'Abandonado', canceladoPor: 'u-adm' });
    expect(c.contenido).toBeUndefined();
    e.como('caj');
    expect((await e.api.llamar('turnoActual', {}))?.carritosAbiertos).toEqual([]);
    expect((await falla(e.api.llamar('guardarCarrito', { carritoId, version: 3, etiqueta: 'x' }))).detalle.codigo).toBe('carrito-cerrado');
  });
  it('el cierre normal se bloquea con carritos-abiertos; el forzado los cancela', async () => {
    const { e, turnoId, carritoId } = await conCarrito();
    await e.api.llamar('guardarCarrito', { carritoId, version: 1, contenido: contenidoTv });
    const err = await falla(e.api.llamar('cerrarTurno', { turnoId, contado: { BOB: 10000 } }));
    expect(err.detalle.codigo).toBe('carritos-abiertos');
    expect(err.detalle.carritos).toEqual([{ carritoId, etiqueta: 'Cliente 1' }]);
    e.como('adm');
    await e.api.llamar('cerrarTurnoForzado', { turnoId, contado: { BOB: 10000 }, motivo: 'Fin de jornada' });
    expect((await e.api.llamar('listarAuditoria', { accion: 'pos.carrito.cancelar_forzado' })).length).toBe(1);
    e.como('caj');
    expect(await e.api.llamar('misCarritos', {})).toEqual([]);
  });
  it('confirmarVenta con carrito lo cierra sin contenido; versión vieja da conflicto', async () => {
    const { e, carritoId } = await conCarrito();
    await e.api.llamar('guardarCarrito', { carritoId, version: 1, contenido: contenidoTv });
    const base = { requestId: carritoId, carrito: carritoTv(), pagos: efectivo(313200) };
    expect((await falla(e.api.llamar('confirmarVenta', { ...base, carritoId, carritoVersion: 1 }))).detalle.codigo).toBe('carrito-conflicto');
    const r = await e.api.llamar('confirmarVenta', { ...base, carritoId, carritoVersion: 2 });
    expect(r.venta.ventaId).toBe(carritoId);
    expect(await e.api.llamar('misCarritos', {})).toEqual([]);
    expect((await e.api.llamar('turnoActual', {}))?.carritosAbiertos).toEqual([]);
    expect((await falla(e.api.llamar('guardarCarrito', { carritoId, version: 3, etiqueta: 'x' }))).detalle.codigo).toBe('carrito-cerrado');
  });
  it('una aprobación ligada a otro carrito se rechaza; una sin carrito no sirve con carrito', async () => {
    const { e, carritoId } = await conCarrito();
    const otro = uuid();
    await e.api.llamar('crearCarrito', { carritoId: otro });
    const aprobacionId = uuid();
    await e.api.llamar('solicitarAprobacion', { aprobacionId, solicitud: { tipo: 'descuento', moneda: 'BOB', monto: 20000, motivo: 'Rebaja', carritoId: otro } });
    e.como('sup');
    await e.api.llamar('resolverAprobacion', { aprobacionId, decision: 'aprobar' });
    e.como('caj');
    const carrito = carritoTv({ descuento: { monto: 20000, motivo: 'Rebaja' } });
    const err = await falla(e.api.llamar('confirmarVenta', { requestId: carritoId, carrito, pagos: efectivo(293200), aprobacionId, carritoId, carritoVersion: 1 }));
    expect(err.detalle.codigo).toBe('aprobacion-no-coincide');
    const ok = await e.api.llamar('confirmarVenta', { requestId: otro, carrito, pagos: efectivo(293200), aprobacionId, carritoId: otro, carritoVersion: 1 });
    expect(ok.venta.descuento?.aprobacionId).toBe(aprobacionId);
  });
});

describe('doble: carritos, mismas comprobaciones que el servidor', () => {
  const base = { mercadoId: 'BO', moneda: 'BOB' };
  const linea = (extra: Record<string, unknown> = {}) => ({ productoId: 'tv-55', almacenId: 'tienda', cantidad: 1, series: [], ...extra });
  it('rechaza el contenido que el servidor rechaza', async () => {
    const { e, carritoId } = await (async () => {
      const ctx = await conTurno();
      const carritoId = uuid();
      await ctx.e.api.llamar('crearCarrito', { carritoId });
      return { ...ctx, carritoId };
    })();
    const malos: [Record<string, unknown>, string][] = [
      [{ ...base, lineas: [linea({ productoId: 'a/b' })] }, 'entrada-invalida'],
      [{ ...base, lineas: [linea({ productoId: 'p'.repeat(129) })] }, 'entrada-invalida'],
      [{ ...base, lineas: [linea({ almacenId: 'bodega-x' })] }, 'entrada-invalida'],
      [{ ...base, lineas: [linea({ cantidad: 100_001 })] }, 'entrada-invalida'],
      [{ ...base, lineas: [linea({ series: [''] })] }, 'series-invalidas'],
      [{ ...base, lineas: [linea({ series: ['x'.repeat(101)] })] }, 'series-invalidas'],
      [{ ...base, lineas: [linea({ series: 'S1' })] }, 'series-invalidas'],
      [{ ...base, lineas: [linea()], cliente: { nombre: 'n'.repeat(101) } }, 'entrada-invalida'],
      [{ ...base, lineas: [linea()], cliente: { nombre: 'Ana', telefono: '7'.repeat(31) } }, 'entrada-invalida'],
      [{ ...base, lineas: [linea()], aprobacionDescuentoId: 'no-uuid' }, 'entrada-invalida'],
      [{ ...base, lineas: [linea()], solicitudCreditoId: 'no-uuid' }, 'entrada-invalida'],
    ];
    for (const [contenido, codigo] of malos) {
      const err = await falla(e.api.llamar('guardarCarrito', { carritoId, version: 1, contenido: contenido as never }));
      expect(err.detalle.codigo).toBe(codigo);
    }
    const ok = await e.api.llamar('guardarCarrito', { carritoId, version: 1, contenido: { ...base, lineas: [linea()], cliente: { nombre: 'Ana', telefono: '70000000' } } as never });
    expect(ok.version).toBe(2);
  });
  it('choques con una venta existente, como en el servidor', async () => {
    const { e } = await conTurno();
    const id = uuid();
    await e.api.llamar('confirmarVenta', { requestId: id, carrito: carritoTv(), pagos: efectivo(313200) });
    expect((await falla(e.api.llamar('crearCarrito', { carritoId: id }))).detalle.codigo).toBe('request-en-uso');
    const err = await falla(e.api.llamar('confirmarVenta', { requestId: id, carrito: carritoTv(), pagos: efectivo(313200), carritoId: id, carritoVersion: 1 }));
    expect(err.detalle.codigo).toBe('request-en-uso');
    expect((await e.api.llamar('confirmarVenta', { requestId: id, carrito: carritoTv(), pagos: efectivo(313200) })).repetida).toBe(true);
  });
  it('la supervisión devuelve los carritos resumidos, sin cliente, teléfono ni series', async () => {
    const { e, carritoId } = await (async () => {
      const ctx = await conTurno();
      const carritoId = uuid();
      await ctx.e.api.llamar('crearCarrito', { carritoId });
      return { ...ctx, carritoId };
    })();
    await e.api.llamar('guardarCarrito', { carritoId, version: 1, contenido: { ...base, lineas: [linea({ cantidad: 2, series: ['S1', 'S2'] })], cliente: { nombre: 'Ana', telefono: '70000000' } } as never });
    e.como('sup');
    const r = (await e.api.transporte.invocar('pos', { accion: 'supervision', tenantId: 'demo' })) as { carritos: Record<string, unknown>[] };
    expect(r.carritos).toHaveLength(1);
    expect(Object.keys(r.carritos[0] ?? {}).sort()).toEqual(['actualizadoEnMs', 'antiguedadMs', 'cajeroUid', 'carritoId', 'creadoEnMs', 'etiqueta', 'lineas', 'unidades'].sort());
    expect(r.carritos[0]).toMatchObject({ carritoId, lineas: 1, unidades: 2 });
    expect(JSON.stringify(r.carritos)).not.toMatch(/Ana|70000000|S1/);
  });
  it('carritosSupervision traduce pos.supervision: los carritos del turno, o vacío si no hay turno', async () => {
    const { e, carritoId } = await (async () => {
      const ctx = await conTurno();
      const carritoId = uuid();
      await ctx.e.api.llamar('crearCarrito', { carritoId });
      return { ...ctx, carritoId };
    })();
    e.como('sup');
    const r = await e.api.llamar('carritosSupervision', {});
    expect(r.map((k) => k.carritoId)).toEqual([carritoId]);
    expect(await crearEntorno('sup').api.llamar('carritosSupervision', {})).toEqual([]);
  });
});

describe('doble: crédito, caja y anulaciones', () => {
  it('el crédito exige deudor y, si vende un vendedor, la aprobación de crédito', async () => {
    const { e } = await conTurno();
    const base: Carrito = { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] };
    const pagos: PagoEntrada[] = [{ medio: 'credito', moneda: 'BOB', monto: 5568 }];
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: base, pagos }))).detalle.codigo).toBe('pagos-invalidos');
    const conDeudor = { ...base, cliente: { nombre: 'Ana Pérez' } };
    expect((await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: conDeudor, pagos }))).detalle.codigo).toBe('aprobacion-inexistente');
    const aprobacionId = uuid();
    await e.api.llamar('solicitarAprobacion', { aprobacionId, solicitud: { tipo: 'credito', moneda: 'BOB', monto: 5568, motivo: 'Crédito', deudor: 'Ana Pérez' } });
    e.como('sup');
    await e.api.llamar('resolverAprobacion', { aprobacionId, decision: 'aprobar' });
    e.como('caj');
    const v = await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: conDeudor, pagos, aprobacionCreditoId: aprobacionId });
    e.como('sup');
    const [credito] = await e.api.llamar('listarCreditos', { estado: 'pendiente' });
    e.como('caj');
    expect(credito?.saldo).toBe(5568);
    // Cobro del crédito en efectivo: entra al turno y baja el saldo.
    const cobro = await e.api.llamar('cobrarCredito', { requestId: uuid(), ventaId: v.venta.ventaId, cobro: { medio: 'efectivo', monto: 2000 } });
    expect(cobro.repetido).toBe(false);
    expect((await e.api.llamar('turnoActual', {}))?.totales.BOB?.efectivo).toBe(2000);
    expect((await falla(e.api.llamar('cobrarCredito', { requestId: uuid(), ventaId: v.venta.ventaId, cobro: { medio: 'efectivo', monto: 99999 } }))).detalle.codigo).toBe('credito-saldo-insuficiente');
    expect((await falla(e.api.llamar('cobrarCredito', { requestId: uuid(), ventaId: v.venta.ventaId, cobro: { medio: 'qr', monto: 1 } }))).detalle.codigo).toBe('entrada-invalida');
  });
  it('un egreso mayor al efectivo se rechaza y los movimientos son idempotentes', async () => {
    const { e, turnoId } = await conTurno();
    expect((await falla(e.api.llamar('registrarMovimientoCaja', { requestId: uuid(), movimiento: { tipo: 'egreso', moneda: 'BOB', monto: 10001, motivo: 'Compra', categoriaId: 'otro-egreso' } }))).detalle.codigo).toBe('egreso-excede-efectivo');
    const requestId = uuid();
    await e.api.llamar('registrarMovimientoCaja', { requestId, movimiento: { tipo: 'egreso', moneda: 'BOB', monto: 4000, motivo: 'Compra de bolsas', categoriaId: 'otro-egreso' } });
    const r = await e.api.llamar('registrarMovimientoCaja', { requestId, movimiento: { tipo: 'egreso', moneda: 'BOB', monto: 4000, motivo: 'Compra de bolsas', categoriaId: 'otro-egreso' } });
    expect(r.repetido).toBe(true);
    expect((await e.api.llamar('turnoActual', {}))?.totales.BOB?.egresos).toBe(4000);
    expect(await e.api.llamar('listarMovimientosCaja', { turnoId })).toHaveLength(1);
  });
  it('anulación: la solicita el vendedor, la aprueba otra persona y reembolsa por los medios originales', async () => {
    const { e } = await conTurno();
    const ventaId = uuid();
    await e.api.llamar('confirmarVenta', { requestId: ventaId, carrito: carritoTv(), pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 200000 }, { medio: 'qr', moneda: 'BOB', monto: 113200, referencia: 'R9' }] });
    expect((await falla(e.api.llamar('aprobarAnulacion', { ventaId, motivo: 'Aprobada tras revisar' }))).codigoHttps).toBe('permission-denied');
    const sol = await e.api.llamar('solicitarAnulacion', { ventaId, motivo: 'Cliente devolvió' });
    expect(sol.solicitudAnulacion?.por).toBe('u-caj');
    expect((await falla(e.api.llamar('aprobarAnulacion', { ventaId, motivo: 'Aprobada tras revisar' }))).codigoHttps).toBe('permission-denied');
    e.como('sup');
    // El reembolso entra en el turno abierto de la caja (la caja es única), aunque lo apruebe otra persona.
    const r = await e.api.llamar('aprobarAnulacion', { ventaId, motivo: 'Aprobada tras revisar' });
    expect(r.reembolsos).toEqual([{ medio: 'efectivo', moneda: 'BOB', monto: 200000 }, { medio: 'qr', moneda: 'BOB', monto: 113200 }]);
    const t = await e.api.llamar('turnoActual', {});
    expect(t?.totales.BOB?.efectivo).toBe(0); // lo cobrado menos lo reembolsado
    expect(t?.totales.BOB?.qr).toBe(0);
    expect((await falla(e.api.llamar('aprobarAnulacion', { ventaId, motivo: 'Aprobada tras revisar' }))).detalle.codigo).toBe('venta-ya-anulada');
    const tv = (await e.api.llamar('listarProductos', {})).find((p) => p.id === 'tv-55');
    expect(tv?.existencias.tienda).toBe(3);
    expect((await e.api.llamar('obtenerRecibo', { ventaId }))?.estado).toBe('ANULADO');
  });
  it('rechazar una anulación: solo sup/adm, motivo obligatorio, idempotente; la venta sigue confirmada y puede volver a pedirse', async () => {
    const { e } = await conTurno();
    const ventaId = uuid();
    await e.api.llamar('confirmarVenta', { requestId: ventaId, carrito: carritoTv(), pagos: efectivo(313200) });
    expect((await falla(e.api.llamar('rechazarAnulacion', { ventaId, motivo: 'No procede' }))).codigoHttps).toBe('permission-denied');
    await e.api.llamar('solicitarAnulacion', { ventaId, motivo: 'Cliente devolvió' });
    expect((await falla(e.api.llamar('rechazarAnulacion', { ventaId, motivo: 'No procede' }))).codigoHttps).toBe('permission-denied');
    e.como('sup');
    expect((await falla(e.api.llamar('rechazarAnulacion', { ventaId, motivo: '  ' }))).detalle.codigo).toBe('entrada-invalida');
    const v = await e.api.llamar('rechazarAnulacion', { ventaId, motivo: 'No procede' });
    expect(v).toMatchObject({ estado: 'confirmada', rechazoAnulacion: { motivo: 'No procede', por: 'u-sup', solicitadoPor: 'u-caj' } });
    expect(v.solicitudAnulacion).toBeUndefined();
    expect((await e.api.llamar('rechazarAnulacion', { ventaId, motivo: 'otra vez' })).rechazoAnulacion?.motivo).toBe('No procede');
    expect(await e.api.llamar('listarVentas', { conSolicitudAnulacion: true })).toHaveLength(0);
    expect((await falla(e.api.llamar('aprobarAnulacion', { ventaId, motivo: 'Aprobada tras revisar' }))).detalle.codigo).toBe('anulacion-sin-solicitud');
    e.como('caj');
    const nueva = await e.api.llamar('solicitarAnulacion', { ventaId, motivo: 'Insisto' });
    expect(nueva.rechazoAnulacion).toBeUndefined();
    expect(nueva.solicitudAnulacion?.motivo).toBe('Insisto');
  });
  it('quien solicita no aprueba su propia anulación y un vendedor no anula ventas ajenas', async () => {
    const { e } = await conTurno('adm');
    const ventaId = uuid();
    await e.api.llamar('confirmarVenta', { requestId: ventaId, carrito: carritoTv(), pagos: efectivo(313200) });
    await e.api.llamar('solicitarAnulacion', { ventaId, motivo: 'error' });
    const propia = await falla(e.api.llamar('aprobarAnulacion', { ventaId, motivo: 'Aprobada tras revisar' }));
    expect(propia.detalle.codigo).toBe('autoaprobacion');
    expect(mensajeDeError(propia)).toBe('No puedes aprobar la anulación de una venta que vendiste o pediste anular');
    e.como('caj');
    expect((await falla(e.api.llamar('solicitarAnulacion', { ventaId, motivo: 'x' }))).detalle.codigo).toBe('no-autorizado');
  });
  it('listados: ventas propias, auditoría filtrada y configuración del POS', async () => {
    const { e } = await conTurno();
    await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }, pagos: efectivo(5568) });
    expect(await e.api.llamar('listarVentas', {})).toHaveLength(1);
    e.como('sup');
    expect((await e.api.llamar('listarAuditoria', { accion: 'pos.venta.confirmar' })).length).toBeGreaterThan(0);
    expect(await e.api.llamar('listarAuditoria', { accion: 'no-existe' })).toHaveLength(0);
    e.como('adm');
    const cfg = await e.api.llamar('leerConfigPos', {});
    expect((await falla(e.api.llamar('guardarConfigPos', { config: { ...cfg, serieRecibo: 'mal serie' } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await e.api.llamar('guardarConfigPos', { config: { ...cfg, serieRecibo: 'B' } })).serieRecibo).toBe('B');
    expect((await falla(e.api.llamar('guardarConfigPos', { config: { ...cfg, topesDescuentoBp: { caj: 20000, sup: 1, adm: 1 } } }))).detalle.codigo).toBe('entrada-invalida');
  });
});

describe('doble: inventarios', () => {
  it('la misma operacionId es idempotente y con otro contenido falla', async () => {
    const e = crearEntorno('sup');
    const operacionId = uuid();
    const linea = [{ productoId: 'cable-hdmi', cantidad: 5 }];
    expect((await e.api.llamar('ingresar', { operacionId, ubicacionId: 'tienda', lineas: linea })).repetida).toBe(false);
    expect((await e.api.llamar('ingresar', { operacionId, ubicacionId: 'tienda', lineas: linea })).repetida).toBe(true);
    expect((await falla(e.api.llamar('ingresar', { operacionId, ubicacionId: 'tienda', lineas: [{ productoId: 'cable-hdmi', cantidad: 6 }] }))).detalle.codigo).toBe('operacion-conflicto');
    const p = (await e.api.llamar('listarProductos', {})).find((x) => x.id === 'cable-hdmi');
    expect(p?.existencias.tienda).toBe(30);
    expect(p?.stockTotal).toBe(40);
  });
  it('ingreso con series crea las unidades; repetir una serie falla; sin series en un producto con serie falla', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('ingresar', { operacionId: uuid(), ubicacionId: 'deposito-2', lineas: [{ productoId: 'cel-a1', cantidad: 2, series: ['SN-1', 'SN-2'] }] });
    expect((await e.api.llamar('buscarSerie', { serie: 'SN-1' }))[0]?.ubicacionId).toBe('deposito-2');
    expect((await falla(e.api.llamar('ingresar', { operacionId: uuid(), ubicacionId: 'tienda', lineas: [{ productoId: 'cel-a1', cantidad: 1, series: ['SN-1'] }] }))).detalle.codigo).toBe('estado-invalido');
    expect((await falla(e.api.llamar('ingresar', { operacionId: uuid(), ubicacionId: 'tienda', lineas: [{ productoId: 'cel-a1', cantidad: 1 }] }))).detalle.codigo).toBe('entrada-invalida');
    expect(await e.api.llamar('buscarSerie', { serie: '  ' })).toEqual([]);
  });
  it('buscarSerie: exacta sin distinguir mayúsculas; porInicio solo sup y adm, desde 4 caracteres y con 10 como máximo', async () => {
    const e = crearEntorno('sup');
    const series = Array.from({ length: 12 }, (_, i) => `ZZ-${String(i + 1).padStart(3, '0')}`);
    await e.api.llamar('ingresar', { operacionId: uuid(), ubicacionId: 'tienda', lineas: [{ productoId: 'cel-a1', cantidad: 12, series }] });
    expect(await e.api.llamar('buscarSerie', { serie: 'ZZ-00' })).toEqual([]);
    expect(await e.api.llamar('buscarSerie', { serie: 'ZZ-001' })).toHaveLength(1);
    expect(await e.api.llamar('buscarSerie', { serie: 'zz-001' })).toHaveLength(1); // no distingue mayúsculas
    expect(await e.api.llamar('buscarSerie', { serie: 'zz-0', porInicio: true })).toHaveLength(10);
    expect(await e.api.llamar('buscarSerie', { serie: 'ZZ-0', porInicio: true })).toHaveLength(10);
    expect((await falla(e.api.llamar('buscarSerie', { serie: 'ZZ-', porInicio: true }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(crearEntorno('caj').api.llamar('buscarSerie', { serie: 'ZZ-001', porInicio: true }))).detalle.codigo).toBe('no-autorizado');
  });
  it('traspaso mueve stock y series; origen igual a destino o sin stock falla', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('traspasar', { operacionId: uuid(), origenId: 'deposito-1', destinoId: 'tienda', lineas: [{ productoId: 'tv-55', cantidad: 1, series: ['TV55-004'] }] });
    expect((await e.api.llamar('listarSeries', { productoId: 'tv-55', ubicacionId: 'tienda' })).map((s) => s.serie)).toContain('TV55-004');
    expect((await falla(e.api.llamar('traspasar', { operacionId: uuid(), origenId: 'tienda', destinoId: 'tienda', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }))).detalle.codigo).toBe('entrada-invalida');
    const err = await falla(e.api.llamar('traspasar', { operacionId: uuid(), origenId: 'deposito-2', destinoId: 'tienda', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] }));
    expect(err.detalle.codigo).toBe('stock-insuficiente');
    expect((await e.api.llamar('listarMovimientos', { tipo: 'traspaso' })).movimientos.length).toBe(2);
  });
  it('el ajuste es de administrador, exige motivo y no admite productos con serie', async () => {
    const e = crearEntorno('adm');
    await falla(e.api.llamar('ajustar', { operacionId: uuid(), motivo: ' ', lineas: [{ productoId: 'cable-hdmi', ubicacionId: 'tienda', delta: 1 }] }));
    expect((await falla(e.api.llamar('ajustar', { operacionId: uuid(), motivo: 'Rotura', lineas: [{ productoId: 'tv-55', ubicacionId: 'tienda', delta: -1 }] }))).detalle.codigo).toBe('estado-invalido');
    await e.api.llamar('ajustar', { operacionId: uuid(), motivo: 'Rotura', lineas: [{ productoId: 'cable-hdmi', ubicacionId: 'tienda', delta: -5 }] });
    expect((await e.api.llamar('listarProductos', {})).find((p) => p.id === 'cable-hdmi')?.existencias.tienda).toBe(20);
    expect((await falla(e.api.llamar('ajustar', { operacionId: uuid(), motivo: 'Mucho', lineas: [{ productoId: 'cable-hdmi', ubicacionId: 'tienda', delta: -999 }] }))).detalle.codigo).toBe('stock-insuficiente');
    e.como('sup');
    expect((await falla(e.api.llamar('ajustar', { operacionId: uuid(), motivo: 'x', lineas: [] }))).codigoHttps).toBe('permission-denied');
  });
  it('merma: quien solicita no la resuelve; aprobada descuenta y pasa la serie a merma; no se resuelve dos veces', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('solicitarMerma', { operacionId: 'op-merma-1', productoId: 'tv-55', ubicacionId: 'tienda', cantidad: 1, series: ['TV55-002'], motivo: 'Pantalla rota' });
    const [m] = (await e.api.llamar('listarMermas', { estado: 'solicitada' })).mermas;
    expect(m?.estado).toBe('solicitada');
    const mermaId = m?.mermaId ?? '';
    expect((await falla(e.api.llamar('resolverMerma', { operacionId: uuid(), mermaId, decision: 'aprobada' }))).detalle.codigo).toBe('estado-invalido');
    e.como('adm');
    await e.api.llamar('resolverMerma', { operacionId: uuid(), mermaId, decision: 'aprobada' });
    expect((await e.api.llamar('buscarSerie', { serie: 'TV55-002' }))[0]?.estado).toBe('merma');
    expect((await falla(e.api.llamar('resolverMerma', { operacionId: uuid(), mermaId, decision: 'rechazada', motivo: 'x' }))).detalle.codigo).toBe('estado-invalido');
    await falla(e.api.llamar('solicitarMerma', { operacionId: uuid(), productoId: 'tv-55', ubicacionId: 'tienda', cantidad: 1, series: ['TV55-002'], motivo: 'otra vez' }));
  });
  it('conteo ciego: el teórico no viaja mientras está abierto; al cerrar, faltante genera merma y sobrante ingresa', async () => {
    const e = crearEntorno('sup');
    const conteoId = 'conteo-1';
    await e.api.llamar('abrirConteo', { operacionId: uuid(), conteoId, ubicacionId: 'tienda' });
    expect((await falla(e.api.llamar('abrirConteo', { operacionId: uuid(), conteoId: 'conteo-2', ubicacionId: 'tienda' }))).detalle.codigo).toBe('estado-invalido');
    await e.api.llamar('registrarLineaConteo', { operacionId: uuid(), conteoId, productoId: 'cable-hdmi', contado: 20 });
    await e.api.llamar('registrarLineaConteo', { operacionId: uuid(), conteoId, productoId: 'parlante', contado: 3 });
    const abierto = (await e.api.llamar('listarConteos', {}))[0];
    expect(JSON.stringify(abierto)).not.toContain('teorico');
    expect(abierto?.resultado).toBeUndefined();
    const cierre = await e.api.llamar('cerrarConteo', { operacionId: uuid(), conteoId, sinContar: 'cero' });
    expect(cierre.resultado['sinContar']).toEqual(expect.arrayContaining(['tv-55']));
    expect(String(cierre.resultado['avisos'])).toContain('nadie contó');
    expect((await e.api.llamar('listarMermas', {})).mermas.some((m) => m.productoId === 'tv-55')).toBe(true);
    const cerrado = (await e.api.llamar('listarConteos', {}))[0];
    expect(cerrado?.resultado).toEqual([{ productoId: 'cable-hdmi', teorico: 25, contado: 20, diferencia: -5 }, { productoId: 'parlante', teorico: 1, contado: 3, diferencia: 2 }]);
    expect((await e.api.llamar('listarMermas', {})).mermas.some((m) => m.productoId === 'cable-hdmi' && m.cantidad === 5)).toBe(true);
    expect((await e.api.llamar('listarProductos', {})).find((p) => p.id === 'parlante')?.existencias.tienda).toBe(3);
    expect((await falla(e.api.llamar('cerrarConteo', { operacionId: uuid(), conteoId }))).detalle.codigo).toBe('estado-invalido');
    e.como('caj');
    expect((await e.api.llamar('listarConteos', {}))[0]?.resultado).toBeUndefined();
  });
  it('conteo: por defecto lo no contado queda igual; sin líneas no cierra; \'cero\' lo toma como 0', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('abrirConteo', { operacionId: uuid(), conteoId: 'conteo-i', ubicacionId: 'tienda' });
    expect((await falla(e.api.llamar('cerrarConteo', { operacionId: uuid(), conteoId: 'conteo-i' }))).detalle.codigo).toBe('estado-invalido');
    expect((await falla(e.api.llamar('cerrarConteo', { operacionId: uuid(), conteoId: 'conteo-i', sinContar: 'x' as 'cero' }))).detalle.codigo).toBe('entrada-invalida');
    await e.api.llamar('registrarLineaConteo', { operacionId: uuid(), conteoId: 'conteo-i', productoId: 'parlante', contado: 3 });
    const cierre = await e.api.llamar('cerrarConteo', { operacionId: uuid(), conteoId: 'conteo-i' });
    expect(cierre.resultado['sinContar']).toEqual([]);
    expect((await e.api.llamar('listarMermas', {})).mermas.some((m) => m.productoId === 'tv-55')).toBe(false);
  });
  it('conteo: cancelar es solo de adm, pide motivo, no mueve stock y libera el almacén', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('abrirConteo', { operacionId: uuid(), conteoId: 'conteo-c', ubicacionId: 'tienda' });
    await e.api.llamar('registrarLineaConteo', { operacionId: uuid(), conteoId: 'conteo-c', productoId: 'parlante', contado: 9 });
    expect((await falla(e.api.llamar('cancelarConteo', { operacionId: uuid(), conteoId: 'conteo-c', motivo: 'x' }))).detalle.codigo).toBe('no-autorizado');
    e.como('adm');
    expect((await falla(e.api.llamar('cancelarConteo', { operacionId: uuid(), conteoId: 'conteo-c', motivo: '  ' }))).detalle.codigo).toBe('entrada-invalida');
    const op = uuid();
    await e.api.llamar('cancelarConteo', { operacionId: op, conteoId: 'conteo-c', motivo: ' Error de almacén ' });
    expect((await e.api.llamar('cancelarConteo', { operacionId: op, conteoId: 'conteo-c', motivo: 'Error de almacén' })).repetida).toBe(true);
    expect((await falla(e.api.llamar('cancelarConteo', { operacionId: uuid(), conteoId: 'conteo-c', motivo: 'otra vez' }))).detalle.codigo).toBe('estado-invalido');
    const k = (await e.api.llamar('listarConteos', {}))[0];
    expect(k).toMatchObject({ estado: 'cancelado', motivoCancelacion: 'Error de almacén' });
    expect(k?.canceladoPor).toBeDefined();
    expect(k?.resultado).toBeUndefined();
    expect(k?.productos).toBeUndefined();
    expect(k?.lineas).toHaveLength(1);
    expect((await e.api.llamar('listarProductos', {})).find((p) => p.id === 'parlante')?.existencias.tienda).toBe(1);
    await e.api.llamar('abrirConteo', { operacionId: uuid(), conteoId: 'conteo-d', ubicacionId: 'tienda' });
  });
  it('productos: alta con tope de 200, SKU único, conSerie inmutable tras un movimiento; CSV sin costo para sup', async () => {
    const e = crearEntorno('adm');
    const nuevo = { id: 'mouse-1', nombre: 'Mouse', categoria: 'accesorios', sku: 'MOUSE-1', precioUSD: { bo: 1000, ar: 1100 }, costoUSD: 500 };
    await e.api.llamar('crearProducto', { operacionId: uuid(), producto: nuevo });
    expect((await falla(e.api.llamar('crearProducto', { operacionId: uuid(), producto: nuevo }))).detalle.codigo).toBe('estado-invalido');
    expect((await falla(e.api.llamar('crearProducto', { operacionId: uuid(), producto: { ...nuevo, id: 'Malo' } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('crearProducto', { operacionId: uuid(), producto: { ...nuevo, id: 'mouse-2' } }))).detalle.codigo).toBe('estado-invalido');
    await e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'mouse-1', cambios: { minimo: 4 } });
    await falla(e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'mouse-1', cambios: {} }));
    await e.api.llamar('ingresar', { operacionId: uuid(), ubicacionId: 'tienda', lineas: [{ productoId: 'mouse-1', cantidad: 1 }] });
    expect((await falla(e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'mouse-1', cambios: { conSerie: true } }))).detalle.codigo).toBe('estado-invalido');
    expect((await e.api.llamar('exportarProductosCsv', {})).csv).toContain('costoUSD');
    e.como('sup');
    expect((await e.api.llamar('exportarProductosCsv', {})).csv).not.toContain('costoUSD');
  });
  it('el CSV de exportación neutraliza celdas que empiezan con = + - @', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('crearProducto', { operacionId: uuid(), producto: { id: 'formula-1', nombre: '=HYPERLINK("x")', categoria: 'cmd', marca: '+cmd', sku: 'F-1', precioUSD: { bo: 100, ar: 100 } } });
    const { csv } = await e.api.llamar('exportarProductosCsv', {});
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain("'+cmd");
  });
  it('importación CSV: crea productos, rechaza ids repetidos y filas fuera de rango', async () => {
    const e = crearEntorno('adm');
    const csv = 'id,nombre,categoria,sku,precioUSDbo,precioUSDar\r\nnuevo-1,Nuevo,cat,N-1,1000,1100\r\n';
    const r = await e.api.llamar('importarProductosCsv', { operacionId: uuid(), csv });
    expect(r).toMatchObject({ completa: true, creados: 1, actualizados: 0, omitidas: 0, lotes: { total: 1, aplicados: 1 }, productos: ['nuevo-1'] });
    expect((await e.api.llamar('listarProductos', {})).find((p) => p.id === 'nuevo-1')?.precioUSD).toEqual({ bo: 1000, ar: 1100 });
    // Repetir el archivo con otro operacionId: el producto ya existe y no cambia nada.
    expect(await e.api.llamar('importarProductosCsv', { operacionId: uuid(), csv })).toMatchObject({ creados: 0, sinCambios: 1 });
    expect((await falla(e.api.llamar('importarProductosCsv', { operacionId: uuid(), csv: 'id,nombre\r\nx,y\r\n' }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('importarProductosCsv', { operacionId: uuid(), csv: 'nombre\r\nx\r\n' }))).detalle.codigo).toBe('entrada-invalida');
  });
  it('importación: la simulación marca errores por fila y columna; una fila nueva sin SKU es error; el stock se ignora', async () => {
    const e = crearEntorno('adm');
    const csv = 'id,nombre,categoria,sku,precioBO,precioAR,stock\r\nok-1,Uno,cat,S1,10.50,11,50\r\nMAL ID,Dos,cat,S2,1,1,1\r\nsin-sku,Tres,cat,,1,1,0\r\ntv-55,Televisor nuevo nombre,,,500,520,0\r\ncable-hdmi,Cable HDMI 2 m,,,,,\r\n';
    const sim = await e.api.llamar('simularImportacionProductos', { csv });
    expect(sim.resumen).toEqual({ crear: 1, actualizar: 1, sinCambios: 1, errores: 2 });
    expect(sim.columnasIgnoradas[0]).toContain('el CSV no modifica el stock');
    expect(sim.filas[1]).toMatchObject({ linea: 3, accion: 'error', errores: [{ columna: 'id' }] });
    expect(sim.filas[2]).toMatchObject({ linea: 4, accion: 'error', errores: [{ columna: 'sku', motivo: 'es obligatorio para crear' }] });
    expect(sim.filas[3]).toMatchObject({ accion: 'actualizar', cambios: ['nombre', 'precioUSD'] });
    // La simulación no escribe nada ni consume operacionId.
    expect((await e.api.llamar('listarProductos', {})).some((p) => p.id === 'ok-1')).toBe(false);
    const err = await falla(e.api.llamar('importarProductosCsv', { operacionId: uuid(), csv }));
    expect(err.detalle.codigo).toBe('entrada-invalida');
    const r = await e.api.llamar('importarProductosCsv', { operacionId: uuid(), csv, omitirErrores: true, lineasOmitidas: [3, 4] });
    expect(r).toMatchObject({ completa: true, creados: 1, actualizados: 1, sinCambios: 1, omitidas: 2 });
    const ok = (await e.api.llamar('listarProductos', {})).find((p) => p.id === 'ok-1');
    expect(ok?.existencias.tienda).toBe(0);
    expect(ok?.precioUSD).toEqual({ bo: 1050, ar: 1100 });
    // La simulación del servidor viaja con `simular: true` y la importación sin ella.
    const enviadas = e.api.transporte.invocaciones.filter((i) => i.accion === 'importarProductosCsv').map((i) => i.datos as Record<string, unknown>);
    expect(enviadas[0]).toMatchObject({ simular: true });
    expect(enviadas[0]).not.toHaveProperty('operacionId');
    expect(enviadas.at(-1)).not.toHaveProperty('simular');
  });
  it('importación: omitirErrores exige lineasOmitidas y, si no coinciden con la simulación nueva, no escribe nada y devuelve desactualizada', async () => {
    const e = crearEntorno('adm');
    const csv = 'id,nombre,categoria,sku\r\nok-1,Uno,cat,S1\r\nMAL ID,Dos,cat,S2\r\n';
    const sin = await falla(e.api.llamar('importarProductosCsv', { operacionId: uuid(), csv, omitirErrores: true } as never));
    expect(sin.detalle.codigo).toBe('entrada-invalida');
    expect(sin.codigoHttps).toBe('invalid-argument');
    const operacionId = uuid();
    const r = await e.api.llamar('importarProductosCsv', { operacionId, csv, omitirErrores: true, lineasOmitidas: [2] });
    expect(r).toMatchObject({ completa: false, desactualizada: true, creados: 0, omitidas: 0, lotes: { total: 0, aplicados: 0 } });
    expect(r.detencion).toContain('No se escribió nada');
    expect(r.simulacion.resumen.errores).toBe(1);
    expect((await e.api.llamar('listarProductos', {})).some((p) => p.id === 'ok-1')).toBe(false);
    const ok = await e.api.llamar('importarProductosCsv', { operacionId, csv, omitirErrores: true, lineasOmitidas: [3] });
    expect(ok).toMatchObject({ completa: true, creados: 1, omitidas: 1 });
    expect(ok.desactualizada).toBeUndefined();
  });
  it('merma: rechazar sin motivo falla; aprobar no lo exige', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('solicitarMerma', { operacionId: uuid(), productoId: 'cable-hdmi', ubicacionId: 'tienda', cantidad: 1, motivo: 'Dañado' });
    const mermaId = (await e.api.llamar('listarMermas', { estado: 'solicitada' })).mermas[0]?.mermaId ?? '';
    e.como('adm');
    expect((await falla(e.api.llamar('resolverMerma', { operacionId: uuid(), mermaId, decision: 'rechazada' } as never))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('resolverMerma', { operacionId: uuid(), mermaId, decision: 'rechazada', motivo: '  ' }))).detalle.codigo).toBe('entrada-invalida');
    expect((await e.api.llamar('listarMermas', { estado: 'solicitada' })).mermas).toHaveLength(1);
    await e.api.llamar('resolverMerma', { operacionId: uuid(), mermaId, decision: 'aprobada' });
  });
  it('importación: carga inicial admite stock; sin ella, las columnas de stock se rechazan', async () => {
    const e = crearEntorno('adm');
    const csv = 'id,nombre,categoria,sku,stockTienda\r\ncarga-1,Uno,cat,C1,7\r\n';
    expect((await falla(e.api.llamar('simularImportacionProductos', { csv }))).detalle.codigo).toBe('entrada-invalida');
    await e.api.llamar('importarProductosCsv', { operacionId: uuid(), csv, cargaInicial: true });
    expect((await e.api.llamar('listarProductos', {})).find((p) => p.id === 'carga-1')?.existencias.tienda).toBe(7);
  });
  it('importación: acepta archivo Excel y CSV en base64; exige uno solo y solo el administrador importa', async () => {
    const e = crearEntorno('adm');
    const hoja = 'id,nombre,categoria,sku\r\nxl-1,Desde Excel,cat,XL1\r\n';
    const sim = await e.api.llamar('simularImportacionProductos', { archivo: archivoExcelDoble(hoja) });
    expect(sim.resumen.crear).toBe(1);
    expect(sim.filas[0]?.advertencias[0]).toContain('a consultar');
    expect((await e.api.llamar('simularImportacionProductos', { archivo: btoa(hoja) })).resumen.crear).toBe(1);
    await e.api.llamar('importarProductosCsv', { operacionId: uuid(), archivo: archivoExcelDoble(hoja) });
    expect((await e.api.llamar('listarProductos', {})).some((p) => p.id === 'xl-1')).toBe(true);
    expect((await falla(e.api.llamar('simularImportacionProductos', { archivo: '***' }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('simularImportacionProductos', { csv: hoja, archivo: btoa(hoja) } as never))).detalle.codigo).toBe('entrada-invalida');
    e.como('sup');
    expect((await falla(e.api.llamar('importarProductosCsv', { operacionId: uuid(), csv: hoja }))).codigoHttps).toBe('permission-denied');
  });
  it('importación por tandas: si una tanda falla el resultado es incompleto y se retoma con el mismo operacionId', async () => {
    const e = crearEntorno('adm');
    e.api.estado.importacion = { filasPorTanda: 1, fallaEnTanda: 2 };
    const csv = 'id,nombre,categoria,sku\r\nlote-1,Uno,cat,L1\r\nlote-2,Dos,cat,L2\r\nlote-3,Tres,cat,L3\r\n';
    const operacionId = uuid();
    const parcial = await e.api.llamar('importarProductosCsv', { operacionId, csv });
    expect(parcial).toMatchObject({ completa: false, creados: 1, lotes: { total: 3, aplicados: 1 }, productos: ['lote-1'] });
    expect(parcial.detencion).toContain('Tanda 2 de 3');
    expect((await e.api.llamar('listarProductos', {})).some((p) => p.id === 'lote-2')).toBe(false);
    e.api.estado.importacion = { filasPorTanda: 1 };
    const completo = await e.api.llamar('importarProductosCsv', { operacionId, csv });
    expect(completo).toMatchObject({ completa: true, creados: 3, lotes: { total: 3, aplicados: 3 } });
    expect((await e.api.llamar('listarProductos', {})).filter((p) => p.id.startsWith('lote-'))).toHaveLength(3);
  });
  it('conteo ciego: con el conteo abierto todo rol recibe la lista a contar sin existencias y ya no llega «faltan»', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('abrirConteo', { operacionId: uuid(), conteoId: 'conteo-f', ubicacionId: 'tienda' });
    for (const rol of ['sup', 'caj'] as const) {
      e.como(rol);
      const k = (await e.api.llamar('listarConteos', {}))[0];
      expect(k?.productos?.map((p) => p.productoId)).toEqual(expect.arrayContaining(['cable-hdmi', 'tv-55']));
      expect(Object.keys(k?.productos?.[0] ?? {}).sort()).toEqual(expect.arrayContaining(['conSerie', 'nombre', 'productoId', 'sku']));
      expect(JSON.stringify(k)).not.toMatch(/existencias|stockTotal|bajoMinimo|faltan|teorico/);
      expect(k).not.toHaveProperty('faltan');
    }
    e.como('sup');
    await e.api.llamar('cerrarConteo', { operacionId: uuid(), conteoId: 'conteo-f', sinContar: 'cero' });
    expect((await e.api.llamar('listarConteos', {}))[0]?.productos).toBeUndefined();
  });
  it('movimientos y mermas avisan cuando la lista viene cortada', async () => {
    const e = crearEntorno('sup');
    for (let i = 0; i < 3; i++) await e.api.llamar('ingresar', { operacionId: uuid(), ubicacionId: 'tienda', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }] });
    expect(await e.api.llamar('listarMovimientos', { limite: 2 })).toMatchObject({ cortada: true });
    expect((await e.api.llamar('listarMovimientos', { limite: 2 })).movimientos).toHaveLength(2);
    expect(await e.api.llamar('listarMovimientos', { limite: 50 })).toMatchObject({ cortada: false });
    expect(await e.api.llamar('listarMermas', {})).toEqual({ mermas: [], cortada: false });
  });
  it('rechazar una merma guarda el motivo de la resolución', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('solicitarMerma', { operacionId: 'op-merma-r', productoId: 'cable-hdmi', ubicacionId: 'tienda', cantidad: 1, motivo: 'Dañado' });
    const mermaId = (await e.api.llamar('listarMermas', { estado: 'solicitada' })).mermas[0]?.mermaId ?? '';
    e.como('adm');
    await e.api.llamar('resolverMerma', { operacionId: uuid(), mermaId, decision: 'rechazada', motivo: 'Está en buen estado' });
    expect((await e.api.llamar('listarMermas', { estado: 'rechazada' })).mermas[0]).toMatchObject({ mermaId, estado: 'rechazada', motivoResolucion: 'Está en buen estado' });
    expect((await e.api.llamar('listarMermas', { estado: 'solicitada' })).mermas).toEqual([]);
  });
});

describe('doble: recibos', () => {
  async function conVenta() {
    const { e } = await conTurno();
    const ventaId = uuid();
    await e.api.llamar('confirmarVenta', { requestId: ventaId, carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }], cliente: { nombre: 'José Núñez', telefono: '70012345' } }, pagos: efectivo(5568) });
    const recibo = await e.api.llamar('obtenerRecibo', { ventaId });
    return { e, ventaId, reciboId: recibo?.reciboId ?? '' };
  }
  it('busca por número, cliente (sin tildes) y fecha; el vendedor ve solo los suyos', async () => {
    const { e } = await conVenta();
    expect(await e.api.llamar('buscarComprobantes', { consulta: { numero: 'a-000001' } })).toHaveLength(1);
    expect(await e.api.llamar('buscarComprobantes', { consulta: { cliente: 'jose nunez' } })).toHaveLength(1);
    expect(await e.api.llamar('buscarComprobantes', { consulta: { desde: '2026-11-05' } })).toHaveLength(0);
    expect((await falla(e.api.llamar('buscarComprobantes', { consulta: { desde: '04/11/2026' } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('buscarComprobantes', { consulta: { limite: 999 } }))).detalle.codigo).toBe('entrada-invalida');
    e.como('adm');
    expect(await e.api.llamar('buscarComprobantes', { consulta: {} })).toHaveLength(1);
  });
  it('el enlace de WhatsApp lo arma el servidor (wa.me) y queda el estado; sin teléfono no hay enlace', async () => {
    const { e, reciboId } = await conVenta();
    const r = await e.api.llamar('enviarRecibo', { reciboId });
    expect(r.estado).toBe('enlace_generado');
    expect(r.enlace).toMatch(/^https:\/\/wa\.me\/59170012345\?text=/);
    expect((await e.api.llamar('buscarComprobantes', { consulta: {} }))[0]?.envioWhatsapp.estado).toBe('enlace_generado');
    expect((await e.api.llamar('enviarRecibo', { reciboId, codigoPais: '54' })).enlace).toMatch(/^https:\/\/wa\.me\/\d+\?text=/);
    await falla(e.api.llamar('enviarRecibo', { reciboId: 'no-existe' }));
  });
  it.each([
    ['1100000000', '5491100000000'],
    ['91100000000', '5491100000000'],
    ['0059170000000', '59170000000'],
    ['7000000', '5917000000'],
    ['70000000', '59170000000'],
    ['+354 600 0000', '3546000000'],
    ['003546000000', '003546000000'],
  ])('recibo de caja en ARS: %s abre %s, venga de la venta o escrito a mano', async (telefono, numero) => {
    const { e } = await conTurno();
    await e.api.llamar('cerrarTurno', { turnoId: (await e.api.llamar('turnoActual', {}))?.turnoId ?? '', contado: { BOB: 10000 } });
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { ARS: 0 } });
    for (const deLaVenta of [true, false]) {
      const ventaId = uuid();
      const cliente = { nombre: 'Ana', ...(deLaVenta && { telefono }) };
      await e.api.llamar('confirmarVenta', { requestId: ventaId, carrito: { mercado: 'AR', moneda: 'ARS', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }], cliente }, pagos: [{ medio: 'efectivo', moneda: 'ARS', monto: 900000 }] });
      const reciboId = (await e.api.llamar('obtenerRecibo', { ventaId }))?.reciboId ?? '';
      const r = await e.api.llamar('enviarRecibo', { reciboId, ...(!deLaVenta && { telefono }) });
      expect(r.enlace?.split('?')[0]).toBe(`https://wa.me/${numero}`);
    }
  });
  it('referencia de factura SUMA solo para sup/adm, con formato válido', async () => {
    const { e, reciboId } = await conVenta();
    expect((await falla(e.api.llamar('referenciarFacturaSuma', { reciboId, facturaSuma: '123' }))).codigoHttps).toBe('permission-denied');
    e.como('sup');
    expect((await falla(e.api.llamar('referenciarFacturaSuma', { reciboId, facturaSuma: '<script>' }))).detalle.codigo).toBe('entrada-invalida');
    await e.api.llamar('referenciarFacturaSuma', { reciboId, facturaSuma: 'F-2026/123' });
    expect((await e.api.llamar('buscarComprobantes', { consulta: {} }))[0]?.facturaSuma).toBe('F-2026/123');
  });
  it('la plantilla valida el nombre y que el logo sea https', async () => {
    const e = crearEntorno('adm');
    expect((await falla(e.api.llamar('guardarPlantilla', { plantilla: { negocio: { nombre: ' ' } } }))).detalle.codigo).toBe('plantilla-invalida');
    expect((await falla(e.api.llamar('guardarPlantilla', { plantilla: { negocio: { nombre: 'X' }, logoUrl: 'http://x' } }))).detalle.codigo).toBe('plantilla-invalida');
    await e.api.llamar('guardarPlantilla', { plantilla: { negocio: { nombre: 'X' }, pie: 'Gracias' } });
    expect((await e.api.llamar('leerPlantilla', {})).pie).toBe('Gracias');
  });
});

describe('doble: catálogo y sitio', () => {
  it('flujo de subida: reservar, subir, finalizar; topes de 5 fotos y 1 video; tamaño máximo', async () => {
    const e = crearEntorno('sup');
    const reservar = (tipo: 'foto' | 'video', bytes = 1000, subidaId = uuid()) => e.api.llamar('reservarSubida', { subidaId, productoId: 'tv-55', tipo, bytes });
    for (let i = 0; i < 5; i++) {
      const r = await reservar('foto');
      await e.almacen.subir(r.rutaOriginal, new Blob(['x']), () => undefined);
      expect((await e.api.llamar('finalizarSubida', { subidaId: r.subidaId })).tipo).toBe('foto');
    }
    expect((await falla(reservar('foto'))).detalle.codigo).toBe('limite');
    await reservar('video');
    expect((await falla(reservar('video'))).detalle.codigo).toBe('limite');
    expect((await falla(e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'cable-hdmi', tipo: 'foto', bytes: 16 * 1024 * 1024 }))).detalle.codigo).toBe('limite');
    expect((await falla(e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'cable-hdmi', tipo: 'video', bytes: 201 * 1024 * 1024 }))).detalle.codigo).toBe('limite');
    expect((await falla(e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'inexistente', tipo: 'foto', bytes: 1 }))).detalle.codigo).toBe('no-encontrado');
    // Reintento de la misma reserva: idempotente.
    const id = uuid();
    const a = await e.api.llamar('reservarSubida', { subidaId: id, productoId: 'cable-hdmi', tipo: 'foto', bytes: 10 });
    expect(await e.api.llamar('reservarSubida', { subidaId: id, productoId: 'cable-hdmi', tipo: 'foto', bytes: 10 })).toEqual(a);
    expect((await falla(e.api.llamar('reservarSubida', { subidaId: id, productoId: 'cable-hdmi', tipo: 'foto', bytes: 11 }))).detalle.codigo).toBe('conflicto');
  });
  it('logo: solo adm, tope de 2 MiB, un solo logo vigente, quitar idempotente', async () => {
    const adm = crearEntorno('adm');
    const MIB = 1024 * 1024;
    expect(await adm.api.llamar('leerLogo', {})).toBeNull();
    expect((await falla(adm.api.llamar('reservarSubidaLogo', { subidaId: uuid(), bytes: 2 * MIB + 1 }))).detalle.codigo).toBe('limite');
    expect((await falla(adm.api.llamar('reservarSubidaLogo', { subidaId: uuid(), bytes: 0 }))).detalle.codigo).toBe('entrada-invalida');
    const primero = uuid();
    const r = await adm.api.llamar('reservarSubidaLogo', { subidaId: primero, bytes: 2 * MIB });
    expect(await adm.api.llamar('reservarSubidaLogo', { subidaId: primero, bytes: 2 * MIB })).toEqual(r);
    expect((await falla(adm.api.llamar('reservarSubidaLogo', { subidaId: primero, bytes: 10 }))).detalle.codigo).toBe('conflicto');
    await adm.almacen.subir(r.rutaOriginal, new Blob(['x']), () => undefined);
    const medio = await adm.api.llamar('finalizarSubidaLogo', { subidaId: primero });
    expect(medio).toMatchObject({ id: primero, tipo: 'logo', productoId: '_negocio' });
    expect((await adm.api.llamar('finalizarSubidaLogo', { subidaId: primero })).id).toBe(primero);
    const vigente = await adm.api.llamar('leerLogo', {});
    expect(vigente?.medioId).toBe(primero);
    expect(vigente?.versiones.map((v) => v.formato).sort()).toEqual(['png', 'webp']);
    // El logo no es una foto de producto: no aparece entre sus medios y no cuenta contra su tope.
    expect(await adm.api.llamar('listarMedios', { productoId: '_negocio' })).toEqual([]);
    // Un logo nuevo reemplaza al vigente y la cuota se libera.
    const segundo = uuid();
    await adm.api.llamar('reservarSubidaLogo', { subidaId: segundo, bytes: 1000 });
    await adm.api.llamar('finalizarSubidaLogo', { subidaId: segundo });
    expect((await adm.api.llamar('leerLogo', {}))?.medioId).toBe(segundo);
    expect(adm.api.estado.bytesOriginales).toBe(1000);
    expect(await adm.api.llamar('quitarLogo', {})).toEqual({ quitado: true });
    expect(await adm.api.llamar('quitarLogo', {})).toEqual({ quitado: false });
    expect(await adm.api.llamar('leerLogo', {})).toBeNull();
    expect(adm.api.estado.bytesOriginales).toBe(0);
  });
  it('logo: el disparador simulado lo resuelve y un rechazo lo deja rechazado sin logo', async () => {
    const e = crearEntorno('adm');
    const id = uuid();
    await e.api.llamar('reservarSubidaLogo', { subidaId: id, bytes: 100 });
    expect(await e.api.llamar('estadoSubidaLogo', { subidaId: id })).toEqual({ estado: 'reservada' });
    await new Promise((x) => setTimeout(x, 30));
    const listo = await e.api.llamar('estadoSubidaLogo', { subidaId: id });
    expect(listo.estado).toBe('procesada');
    expect(listo.medio).toMatchObject({ id, tipo: 'logo' });
    e.api.estado.disparador.rechazo = 'El archivo no es una imagen JPG, PNG o WebP';
    const malo = uuid();
    await e.api.llamar('reservarSubidaLogo', { subidaId: malo, bytes: 100 });
    await e.api.llamar('estadoSubidaLogo', { subidaId: malo });
    await new Promise((x) => setTimeout(x, 30));
    expect(await e.api.llamar('estadoSubidaLogo', { subidaId: malo })).toMatchObject({ estado: 'rechazada', motivo: 'El archivo no es una imagen JPG, PNG o WebP' });
    expect((await e.api.llamar('leerLogo', {}))?.medioId).toBe(id);
  });
  it('logo: sup lo lee pero no lo sube ni lo quita; caj no lo ve', async () => {
    const adm = crearEntorno('adm');
    const id = uuid();
    await adm.api.llamar('reservarSubidaLogo', { subidaId: id, bytes: 100 });
    await adm.api.llamar('finalizarSubidaLogo', { subidaId: id });
    const sup = crearEntorno('sup');
    expect(await sup.api.llamar('leerLogo', {})).toBeNull();
    expect((await falla(sup.api.llamar('reservarSubidaLogo', { subidaId: uuid(), bytes: 100 }))).codigoHttps).toBe('permission-denied');
    expect((await falla(sup.api.llamar('quitarLogo', {}))).codigoHttps).toBe('permission-denied');
    // Una subida de logo reservada por el administrador: la supervisora tampoco puede finalizarla.
    sup.api.estado.subidas.set(id, { subidaId: id, productoId: '_negocio', tipo: 'logo', estado: 'reservada', bytes: 100 });
    expect((await falla(sup.api.llamar('finalizarSubidaLogo', { subidaId: id }))).codigoHttps).toBe('permission-denied');
    expect((await falla(crearEntorno('caj').api.llamar('leerLogo', {}))).codigoHttps).toBe('permission-denied');
  });
  it('estadoSubida: el disparador simulado resuelve la subida unos milisegundos después; finalizarSubida queda como respaldo', async () => {
    const e = crearEntorno('sup');
    const reservar = (subidaId = uuid()) => e.api.llamar('reservarSubida', { subidaId, productoId: 'tv-55', tipo: 'foto', bytes: 100 });
    const r = await reservar();
    expect(await e.api.llamar('estadoSubida', { subidaId: r.subidaId })).toEqual({ estado: 'reservada' });
    await new Promise((x) => setTimeout(x, 30));
    const listo = await e.api.llamar('estadoSubida', { subidaId: r.subidaId });
    expect(listo.estado).toBe('procesada');
    expect(listo.medio).toMatchObject({ id: r.subidaId, productoId: 'tv-55', tipo: 'foto' });
    expect((await e.api.llamar('listarMedios', { productoId: 'tv-55' })).map((m) => m.id)).toEqual([r.subidaId]);
    // Idempotente con el respaldo: no duplica el medio.
    expect((await e.api.llamar('finalizarSubida', { subidaId: r.subidaId })).id).toBe(r.subidaId);
    expect(await e.api.llamar('listarMedios', { productoId: 'tv-55' })).toHaveLength(1);
    // Disparador caído: sigue reservada y el respaldo la procesa.
    e.api.estado.disparador.demoraMs = Number.POSITIVE_INFINITY;
    const b = await reservar();
    await e.api.llamar('estadoSubida', { subidaId: b.subidaId });
    await new Promise((x) => setTimeout(x, 30));
    expect((await e.api.llamar('estadoSubida', { subidaId: b.subidaId })).estado).toBe('reservada');
    expect((await e.api.llamar('finalizarSubida', { subidaId: b.subidaId })).id).toBe(b.subidaId);
    expect((await e.api.llamar('estadoSubida', { subidaId: b.subidaId })).estado).toBe('procesada');
    // Rechazo: estado y motivo, y libera la cuota.
    e.api.estado.disparador = { demoraMs: 0, rechazo: 'no es una imagen' };
    const malo = await reservar();
    const cuota = e.api.estado.bytesOriginales;
    expect(await e.api.llamar('estadoSubida', { subidaId: malo.subidaId })).toEqual({ estado: 'rechazada', motivo: 'no es una imagen' });
    expect(e.api.estado.bytesOriginales).toBe(cuota - 100);
    expect((await falla(e.api.llamar('estadoSubida', { subidaId: uuid() }))).detalle.codigo).toBe('no-encontrado');
  });
  it('tablero: el aviso del sitio incompleto es configurable y una publicación correcta lo limpia', async () => {
    const e = crearEntorno('adm');
    expect((await e.api.llamar('obtenerTablero', {})).avisoSitio).toBeNull();
    for (const motivo of ['sin_productos', 'sin_fotos'] as const) {
      e.api.estado.avisoSitio = { motivo, en: '2026-11-16T10:00:00.000Z' };
      expect((await e.api.llamar('obtenerTablero', {})).avisoSitio).toEqual({ motivo, en: '2026-11-16T10:00:00.000Z' });
    }
    await e.api.llamar('publicarSitio', {});
    expect((await e.api.llamar('obtenerTablero', {})).avisoSitio).toBeNull();
  });
  it('tablero: la última reconstrucción empieza en null, es sembrable y publicar la deja completada', async () => {
    const e = crearEntorno('adm');
    expect((await e.api.llamar('obtenerTablero', {})).ultimaReconstruccion).toBeNull();
    e.api.estado.ultimaReconstruccion = { estado: 'fallida', version: 3, en: '2026-11-16T10:00:00.000Z', etapa: 'generar', enCurso: false, causas: [{ codigo: 'precio_fuera_de_tope', producto: 'Mesa' }] };
    expect((await e.api.llamar('obtenerTablero', {})).ultimaReconstruccion?.causas).toHaveLength(1);
    await e.api.llamar('publicarSitio', {});
    expect((await e.api.llamar('obtenerTablero', {})).ultimaReconstruccion).toMatchObject({ estado: 'completada', etapa: null, enCurso: false, causas: [] });
  });

  it('ficha: slug único, texto alternativo, medios del producto; publicar la deja en el tablero', async () => {
    const e = crearEntorno('sup');
    const r = await e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'tv-55', tipo: 'foto', bytes: 10 });
    const medio = await e.api.llamar('finalizarSubida', { subidaId: r.subidaId });
    const base = { slug: 'tv-55', descripcion: 'Un televisor', garantia: '12 meses', medios: [{ medioId: medio.id, alt: 'Frente' }], seo: { titulo: 'TV', descripcion: 'x' }, estado: 'publicado' as const };
    await e.api.llamar('guardarFicha', { productoId: 'tv-55', ficha: base });
    expect((await falla(e.api.llamar('guardarFicha', { productoId: 'cel-a1', ficha: { ...base, medios: [] } }))).detalle.codigo).toBe('conflicto');
    expect((await falla(e.api.llamar('guardarFicha', { productoId: 'tv-55', ficha: { ...base, descripcion: '' } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('guardarFicha', { productoId: 'tv-55', ficha: { ...base, medios: [{ medioId: medio.id, alt: ' ' }] } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('guardarFicha', { productoId: 'cel-a1', ficha: { ...base, slug: 'cel', medios: [{ medioId: medio.id, alt: 'x' }] } }))).detalle.codigo).toBe('no-encontrado');
    expect((await falla(e.api.llamar('guardarFicha', { productoId: 'tv-55', ficha: { ...base, slug: 'Mal Slug' } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await e.api.llamar('listarFichas', {}))).toHaveLength(1);
    const t = await e.api.llamar('obtenerTablero', {});
    expect(t.cambiosSinPublicar).toBeGreaterThan(0);
    expect(t.uso.originalesBytes.usados).toBe(10);
    expect(t.cotizaciones.map((c) => c.estado)).toEqual(['vigente', 'vigente']);
    expect((await falla(e.api.llamar('publicarSitio', {}))).codigoHttps).toBe('permission-denied');
    e.como('adm');
    const p = await e.api.llamar('publicarSitio', {});
    expect(p.version).toBe(1);
    expect((await e.api.llamar('obtenerTablero', {})).cambiosSinPublicar).toBe(0);
    // Borrar el medio lo quita de la ficha.
    e.como('sup');
    await e.api.llamar('borrarMedio', { medioId: medio.id });
    expect((await e.api.llamar('listarFichas', {}))[0]?.ficha.medios).toEqual([]);
    await falla(e.api.llamar('borrarMedio', { medioId: 'no-existe' }));
  });
  it('secciones: máximo 5, enlaces con lista blanca, orden exacto y medio en uso no se borra', async () => {
    const e = crearEntorno('adm');
    const r = await e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'tv-55', tipo: 'foto', bytes: 10 });
    const m = await e.api.llamar('finalizarSubida', { subidaId: r.subidaId });
    for (let i = 1; i <= 5; i++) await e.api.llamar('guardarSeccion', { seccion: { id: `s${i}`, titulo: `Sección ${i}`, visible: true, bloques: [{ tipo: i === 1 ? 'imagen' : 'texto', ...(i === 1 ? { medioId: m.id, alt: 'foto' } : { titulo: 'T', parrafos: ['p'] }) } as never] } });
    expect((await falla(e.api.llamar('guardarSeccion', { seccion: { id: 's6', titulo: 'Seis', visible: true, bloques: [{ tipo: 'texto', titulo: 'T', parrafos: [] }] } }))).detalle.codigo).toBe('limite');
    expect((await falla(e.api.llamar('guardarSeccion', { seccion: { id: 's1', titulo: 'Uno', visible: true, bloques: [{ tipo: 'enlaces', items: [{ texto: 'x', url: 'javascript:alert(1)' }] }] } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('guardarSeccion', { seccion: { id: 's1', titulo: 'Uno', visible: true, bloques: [{ tipo: 'enlaces', items: [{ texto: 'x', url: '//evil.test' }] }] } }))).detalle.codigo).toBe('entrada-invalida');
    await e.api.llamar('ordenarSecciones', { orden: ['s5', 's4', 's3', 's2', 's1'] });
    expect((await e.api.llamar('listarSecciones', {})).map((s) => s.id)).toEqual(['s5', 's4', 's3', 's2', 's1']);
    expect((await falla(e.api.llamar('ordenarSecciones', { orden: ['s1'] }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('borrarMedio', { medioId: m.id }))).detalle.codigo).toBe('conflicto');
    await e.api.llamar('eliminarSeccion', { seccionId: 's1' });
    await falla(e.api.llamar('eliminarSeccion', { seccionId: 's1' }));
    await e.api.llamar('borrarMedio', { medioId: m.id });
  });
  it('apariencia: plantilla de lista cerrada, WhatsApp válido, medición válida y carrusel con fotos', async () => {
    const e = crearEntorno('adm');
    const cfg = { plantillaActiva: 'ambar' as const, whatsappNovuchat: '59170000000', medicion: { ga4: 'G-ABC12345' } };
    await e.api.llamar('guardarConfigSitio', { config: cfg });
    expect((await e.api.llamar('leerConfigSitio', {}))?.plantillaActiva).toBe('ambar');
    expect((await falla(e.api.llamar('guardarConfigSitio', { config: { ...cfg, plantillaActiva: 'rosa' as never } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('guardarConfigSitio', { config: { ...cfg, whatsappNovuchat: '123' } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('guardarConfigSitio', { config: { ...cfg, medicion: { ga4: 'xx' } } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('guardarCarrusel', { carrusel: { plantilla: 'ambar', items: [{ medioId: 'no-existe', alt: 'x' }] } }))).detalle.codigo).toBe('no-encontrado');
    const r = await e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'tv-55', tipo: 'foto', bytes: 5 });
    const m = await e.api.llamar('finalizarSubida', { subidaId: r.subidaId });
    await e.api.llamar('guardarCarrusel', { carrusel: { plantilla: 'ambar', items: [{ medioId: m.id, alt: 'Portada' }] } });
    expect(await e.api.llamar('listarCarruseles', {})).toHaveLength(1);
    expect(await e.api.llamar('listarMedios', { productoId: 'tv-55' })).toHaveLength(1);
  });
  it('productos de Inventarios: precios y costo en centavos, tope de 200 y edición', async () => {
    const e = crearEntorno('adm');
    const nuevo = { id: 'nuevo-x', nombre: 'X', categoria: 'c', sku: 'NX', precioUSD: { bo: 1250, ar: 1300 }, costoUSD: 700 };
    await e.api.llamar('crearProducto', { operacionId: uuid(), producto: nuevo });
    const creado = (await e.api.llamar('listarProductos', {})).find((p) => p.id === 'nuevo-x');
    expect(creado?.precioUSD).toEqual({ bo: 1250, ar: 1300 });
    expect(creado?.costoUSD).toBe(700);
    // En el cable del servidor (inventarios) precios y costo viajan en centavos, dentro de la misma llamada.
    const alta = e.api.transporte.invocaciones.find((i) => i.accion === 'crearProducto');
    expect(alta?.datos).toMatchObject({ producto: { precioUSD: { bo: 1250, ar: 1300 }, costoUSD: 700 } });
    expect(e.api.transporte.invocaciones.some((i) => i.accion === 'fijarCosto')).toBe(false);
    expect((await falla(e.api.llamar('crearProducto', { operacionId: uuid(), producto: nuevo }))).detalle.codigo).toBe('estado-invalido');
    expect((await falla(e.api.llamar('cambiarPrecioUSD', { operacionId: uuid(), productoId: 'nuevo-x', precioUSD: { bo: 123.4, ar: 100 } }))).detalle.codigo).toBe('entrada-invalida');
    await e.api.llamar('cambiarPrecioUSD', { operacionId: uuid(), productoId: 'nuevo-x', precioUSD: { bo: 1999, ar: 2000 } });
    expect(e.api.transporte.invocaciones.filter((i) => i.accion === 'cambiarPrecioUSD').at(-1)?.datos).toMatchObject({ precioUSD: { bo: 1999, ar: 2000 } });
    await e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'nuevo-x', cambios: { nombre: 'Equis', marca: 'M', garantiaMeses: 12, minimo: 3 } });
    // `null` vacía marca, garantía, mínimo y costo.
    await e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'nuevo-x', cambios: { marca: null, garantiaMeses: null, minimo: null, costoUSD: null } });
    const vaciado = (await e.api.llamar('listarProductos', {})).find((p) => p.id === 'nuevo-x');
    expect(vaciado?.marca).toBeUndefined();
    expect(vaciado?.garantiaMeses).toBeUndefined();
    expect(vaciado?.minimo).toBeUndefined();
    expect(vaciado?.costoUSD).toBe(0);
    await falla(e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'nada', cambios: { nombre: 'a' } }));
    await falla(e.api.llamar('cambiarPrecioUSD', { operacionId: uuid(), productoId: 'nada', precioUSD: { bo: 100, ar: 100 } }));
  });
  it('lo guardado que no cumple obliga a corregirlo al editar y al importar, con los mensajes del núcleo', async () => {
    const e = crearEntorno('adm');
    const p = e.api.estado.productos.get('tv-55');
    if (p === undefined) throw new Error('falta el producto de partida');
    p.categoria = 'Audio';
    p.costoUSD = 200_000_000;
    p.precioUSD = { ...p.precioUSD, ar: 200_000_000 };
    const editar = async (cambios: Record<string, unknown>): Promise<string> =>
      mensajeDeError(await falla(e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'tv-55', cambios: cambios as never })));
    expect(await editar({ nombre: 'Otro' })).toBe(mensajeGuardadoInvalido('La categoría guardada «Audio»', mensajeCategoriaInvalida('Audio')));
    p.categoria = 'audio';
    expect(await editar({ nombre: 'Otro' })).toContain('El precio guardado de');
    expect(await editar({ nombre: 'Otro' })).toContain('pesos argentinos');
    p.precioUSD = { ...p.precioUSD, ar: 1300 };
    expect(await editar({ nombre: 'Otro' })).toBe(mensajeGuardadoInvalido('El costo guardado', mensajeCostoSobreTope('USD')));
    await e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'tv-55', cambios: { nombre: 'Otro', costoUSD: 100 } });
    // Importación: la fila no trae categoría ni costo, pero lo guardado no cumple.
    p.categoria = 'Audio';
    p.costoUSD = 200_000_000;
    const sim = await e.api.llamar('simularImportacionProductos', { csv: `sku,nombre\n${p.sku},Otro nombre\n` });
    const errores = sim.filas[0]?.errores ?? [];
    expect(errores.map((x) => x.columna)).toEqual(['categoria', 'costo']);
    expect(errores[0]?.motivo).toBe(mensajeGuardadoInvalido('La categoría guardada «Audio»', mensajeCategoriaInvalida('Audio')));
    expect(errores[1]?.motivo).toBe(mensajeGuardadoInvalido('El costo guardado', mensajeCostoSobreTope('USD')));
  });
  it('la consola ya no importa ni crea productos ni exporta el catálogo', async () => {
    const e = crearEntorno('adm');
    for (const accion of ['crearProducto', 'editarProducto', 'cambiarPrecioUSD', 'simularImportacion', 'importarProductos']) {
      await expect(e.api.transporte.invocar('consola', { accion, tenantId: 'demo', datos: {} })).rejects.toMatchObject({ codigoHttps: 'invalid-argument' });
    }
    await expect(e.api.transporte.invocar('consola', { accion: 'exportarProductosCsv', tenantId: 'demo', datos: {} })).rejects.toMatchObject({ codigoHttps: 'invalid-argument' });
  });
});

describe('doble: usuarios', () => {
  it('asigna y quita roles de vendedor y supervisor; nunca toca a un administrador', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('asignarRol', { uid: 'u-caj', rol: 'sup' });
    expect((await e.api.llamar('listarUsuarios', {})).find((u) => u.uid === 'u-caj')?.rol).toBe('sup');
    expect((await falla(e.api.llamar('asignarRol', { uid: 'u-caj', rol: 'adm' }))).detalle.codigo).toBe('jerarquia');
    expect((await falla(e.api.llamar('quitarRol', { uid: 'u-adm' }))).detalle.codigo).toBe('jerarquia');
    expect((await falla(e.api.llamar('asignarRol', { uid: 'nadie', rol: 'caj' }))).detalle.codigo).toBe('no-miembro');
    await e.api.llamar('quitarRol', { uid: 'u-sup' });
    expect(await e.api.llamar('listarUsuarios', {})).toHaveLength(2);
    expect((await falla(e.api.llamar('quitarRol', { uid: 'nadie' }))).detalle.codigo).toBe('no-miembro');
  });
});

describe('doble: alta de personal', () => {
  it('asigna rol a una cuenta existente con correo verificado, respeta el tope de 3 y exige verificación', async () => {
    const e = crearEntorno('adm');
    expect((await e.api.llamar('buscarUsuarioPorCorreo', { correo: 'pendiente@ejemplo.test' })).correoVerificado).toBe(false);
    expect((await falla(e.api.llamar('asignarRol', { uid: 'u-nueva', rol: 'caj' }))).codigoHttps).toBe('resource-exhausted');
    await e.api.llamar('quitarRol', { uid: 'u-sup' });
    expect((await falla(e.api.llamar('asignarRol', { uid: 'u-pendiente', rol: 'caj' }))).detalle.codigo).toBe('correo-no-verificado');
    await e.api.llamar('asignarRol', { uid: 'u-nueva', rol: 'sup' });
    expect((await e.api.llamar('listarUsuarios', {})).map((u) => u.uid)).toContain('u-nueva');
  });
});

describe('doble: aislamiento de la entrada', () => {
  it('el servidor no comparte objetos con el cliente y registra las llamadas', async () => {
    const e = crearEntorno('caj');
    const entrada = { turnoId: uuid(), apertura: { BOB: 100 } };
    const t = await e.api.llamar('abrirTurno', entrada);
    (entrada.apertura as { BOB: number }).BOB = 999;
    (t.apertura as { BOB?: number }).BOB = 555;
    expect((await e.api.llamar('turnoActual', {}))?.apertura.BOB).toBe(100);
    expect(e.api.llamadas.map((l) => l.nombre)).toEqual(['abrirTurno', 'turnoActual']);
    expect(AHORA).toBeGreaterThan(0);
  });
  it('un error no tipado se convierte en ErrorApi', async () => {
    const e = crearEntorno('caj');
    const err = await falla(e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: null as never, pagos: [] }));
    expect(err).toBeInstanceOf(ErrorApi);
  });
});

describe('doble: buscar usuario por correo y exportar ventas', () => {
  it('buscarUsuarioPorCorreo: solo el administrador; devuelve uid y estado de la cuenta; sin cuenta → no encontrado', async () => {
    const e = crearEntorno('adm');
    const [u] = await e.api.llamar('listarUsuarios', {});
    const r = await e.api.llamar('buscarUsuarioPorCorreo', { correo: ` ${(u?.correo ?? '').toUpperCase()} ` });
    expect(r).toEqual({ uid: u?.uid, correoVerificado: u?.verificado, conContrasena: true });
    expect((await falla(e.api.llamar('buscarUsuarioPorCorreo', { correo: 'nadie@ejemplo.test' }))).codigoHttps).toBe('not-found');
    expect((await falla(crearEntorno('sup').api.llamar('buscarUsuarioPorCorreo', { correo: 'a@b.co' }))).codigoHttps).toBe('permission-denied');
  });
  it('exportarVentasCsv: sup/adm reciben el CSV de las ventas del rango; el vendedor no', async () => {
    const { e } = await conTurno('adm');
    await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: carritoTv(), pagos: efectivo(313200) }).catch(() => undefined);
    const { csv } = await e.api.llamar('exportarVentasCsv', {});
    expect(csv.split('\r\n')[0]).toContain('ventaId');
    expect((await e.api.llamar('exportarVentasCsv', { desde: '2000-01-01', hasta: '2000-01-02' })).csv.trim().split('\r\n')).toHaveLength(1);
    expect((await falla(crearEntorno('caj').api.llamar('exportarVentasCsv', {}))).codigoHttps).toBe('permission-denied');
  });
});

describe('doble: configuracionComercial', () => {
  it('cualquier rol recibe la forma de tres monedas del tenant de referencia', async () => {
    for (const rol of ['caj', 'sup', 'adm'] as const) {
      const v = await crearEntorno(rol).api.llamar('configuracionComercial', {});
      expect(v.monedasCaja).toEqual(['BOB', 'USD', 'ARS']);
      expect(v.mercados.map((m) => [m.id, m.monedaVenta, m.monedaBase, m.tieneTipoCambio])).toEqual([['BO', 'BOB', 'USD', true], ['AR', 'ARS', 'USD', true]]);
    }
  });
});

describe('doble: precio por mercado abierto', () => {
  it('un comercio con un solo mercado crea y edita su precio y rechaza uno de otro mercado', async () => {
    const e = crearEntorno('adm', () => AHORA, {
      comercial: { mercados: [{ id: 'PE', nombre: 'Perú', monedaVenta: 'PEN', monedaBase: 'USD', tieneTipoCambio: true }], monedasCaja: ['PEN', 'USD'], monedaCosto: 'USD' },
      redondeo: { PEN: { tipo: 'decimales', decimales: 2, modo: 'cercano' } },
    });
    const producto = { id: 'solo-pe', nombre: 'Solo PE', categoria: 'varios', sku: 'SP-1' };
    await e.api.llamar('crearProducto', { operacionId: uuid(), producto: { ...producto, precioUSD: { pe: 1500 } } });
    expect((await e.api.llamar('listarProductos', {})).find((p) => p.id === 'solo-pe')?.precioUSD).toEqual({ pe: 1500 });
    await e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'solo-pe', cambios: { precioUSD: { pe: 1800 } } });
    expect((await e.api.llamar('listarProductos', {})).find((p) => p.id === 'solo-pe')?.precioUSD).toEqual({ pe: 1800 });
    expect((await falla(e.api.llamar('crearProducto', { operacionId: uuid(), producto: { ...producto, id: 'solo-bo', sku: 'SB-1', precioUSD: { bo: 1500 } } }))).detalle.codigo).toBe('entrada-invalida');
    expect((await falla(e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'solo-pe', cambios: { precioUSD: { bo: 100 } } }))).detalle.codigo).toBe('entrada-invalida');
  });
});

describe('borrarMedio y carruseles guardados (humo2, catálogo)', () => {
  it('una foto en un carrusel ya no da «conflicto»: se borra y sale del carrusel; en una sección sigue dando «conflicto»', async () => {
    const e = crearEntorno('adm');
    const subir = async (): Promise<string> => {
      const r = await e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'tv-55', tipo: 'foto', bytes: 10 });
      return (await e.api.llamar('finalizarSubida', { subidaId: r.subidaId })).id;
    };
    const a = await subir();
    const b = await subir();
    await e.api.llamar('guardarCarrusel', { carrusel: { plantilla: 'ambar', items: [{ medioId: a, alt: 'A' }, { medioId: b, alt: 'B' }] } });
    await e.api.llamar('borrarMedio', { medioId: a });
    const [k] = await e.api.llamar('listarCarruseles', {});
    expect(k?.items.map((i) => i.medioId)).toEqual([b]);
    expect(await e.api.llamar('listarMedios', { productoId: 'tv-55' })).toHaveLength(1);
    await e.api.llamar('guardarSeccion', { seccion: { id: 's1', titulo: 'Uno', visible: true, bloques: [{ tipo: 'imagen', medioId: b, alt: 'B' }] } });
    expect((await falla(e.api.llamar('borrarMedio', { medioId: b }))).detalle.codigo).toBe('conflicto');
  });
});

describe('borrarMedio: solo el administrador quita una foto de un carrusel guardado', () => {
  it('un supervisor recibe «conflicto» con el aviso y no cambia nada', async () => {
    const e = crearEntorno('sup');
    e.api.estado.medios.set('m-tv', { id: 'm-tv', productoId: 'tv-55', tipo: 'foto', bytesOriginal: 1000, ancho: 800, alto: 600, creadoEn: 1, por: 'u' });
    e.api.estado.carruseles.set('ambar', { plantilla: 'ambar', items: [{ medioId: 'm-tv', alt: 'x' }] });
    const err = await falla(e.api.llamar('borrarMedio', { medioId: 'm-tv' }));
    expect(err.detalle.codigo).toBe('conflicto');
    expect(mensajeDeError(err)).toContain('Esta foto está en el carrusel de la portada; pídale al administrador que la quite');
    expect(e.api.estado.medios.has('m-tv')).toBe(true);
    expect(e.api.estado.carruseles.get('ambar')?.items).toHaveLength(1);
  });
});
