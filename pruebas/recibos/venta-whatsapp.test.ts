// Recibo de un pedido de WhatsApp confirmado: origen guardado y rotulado en pantalla, impresión (HTML) y PDF. Los recibos de caja
// no cambian en nada.
import { describe, expect, it } from 'vitest';
import { validarEvento, type SobreEvento } from '@novutienda/nucleo';
import {
  armarRespaldoRecibos, enviarRecibo, EnviadorWaMe, generarPdfRecibo, lineasDeTexto, manejarVentaAnulada, manejarVentaConfirmada,
  renderizarReciboHtml, rutaRecibo, type Recibo,
} from '@novutienda/recibos';
import { DobleDb } from './doble-db.js';

const ROTULO = 'Venta por WhatsApp';
const PEDIDO = 'pedido-prueba-77';
const AHORA = { ahora: () => '2026-11-04T15:00:01Z' };
const ORIGEN = { origen: 'whatsapp', pedidoId: PEDIDO } as const;

function sobre(tipo: string, datos: unknown, id: string, clave = id): SobreEvento {
  return { id, tipo, version: 1, tenantId: 't1', origen: 'pos', ocurridoEn: '2026-11-04T15:00:00Z', claveIdempotencia: clave, datos };
}

function confirmada(extra: Record<string, unknown> = {}, id = 'ev-v1', clave = id): SobreEvento {
  return sobre('venta.confirmada', {
    ventaId: 'v1', turnoId: 'whatsapp', cajaId: 'whatsapp', cajeroUid: 'whatsapp', numeroRecibo: 'A-000009', moneda: 'BOB', total: 5000,
    cotizacion: { cotizacionId: 'BO-1', par: 'BOB/USD', valor: 6.96, fecha: '2026-11-04', fuente: 'BCB', estado: 'vigente' },
    lineas: [{ productoId: 'p1', nombre: 'Foco', cantidad: 1, precioUnitario: 5000, almacenId: 'tienda', series: [] }],
    pagos: [{ medio: 'transferencia', moneda: 'BOB', monto: 5000 }],
    cliente: { nombre: 'Cliente de WhatsApp', telefono: '59170000000' },
    ...ORIGEN,
    ...extra,
  }, id, clave);
}

function anulada(): SobreEvento {
  return sobre('venta.anulada', {
    ventaId: 'v1', turnoId: 'whatsapp', motivo: 'Pedido anulado', anuladaPor: 'whatsapp', aprobadoPor: 'whatsapp',
    lineas: [{ productoId: 'p1', cantidad: 1, almacenId: 'tienda', series: [] }],
    reembolsos: [{ medio: 'transferencia', moneda: 'BOB', monto: 5000 }], turnoIdReembolso: 'whatsapp',
    ...ORIGEN,
  }, 'an-v1');
}

const leer = (db: DobleDb): Recibo => db.dato(rutaRecibo('t1', 'recibo-v1')) as unknown as Recibo;
const textoPdf = (r: Recibo): string => Buffer.from(generarPdfRecibo(r)).toString('latin1');

async function emitido(extra: Record<string, unknown> = {}): Promise<Recibo> {
  const db = new DobleDb();
  await manejarVentaConfirmada(db, confirmada(extra), AHORA);
  return leer(db);
}

/** El mismo recibo como si fuera de caja: sin las claves de origen. */
function deCaja(r: Recibo): Recibo {
  const copia: Record<string, unknown> = { ...r };
  delete copia['origen'];
  delete copia['pedidoId'];
  return copia as unknown as Recibo;
}

describe('recibo de un pedido de WhatsApp', () => {
  it('los eventos de prueba cumplen el contrato del núcleo', () => {
    expect(validarEvento(confirmada()).ok).toBe(true);
    expect(validarEvento(anulada()).ok).toBe(true);
  });

  it('guarda origen y pedido; muestra el rótulo y la forma de pago en HTML y PDF, sin el identificador del pedido', async () => {
    const r = await emitido();
    expect(r).toMatchObject({ ...ORIGEN, numero: 'A-000009', estado: 'EMITIDO' });
    for (const salida of [lineasDeTexto(r).join('\n'), renderizarReciboHtml(r), textoPdf(r)]) {
      expect(salida).toContain(ROTULO);
      expect(salida).toContain('Transferencia');
      expect(salida).not.toContain(PEDIDO);
    }
  });

  it('el rótulo es la única diferencia con un recibo de caja, que no guarda ni muestra origen', async () => {
    const r = await emitido();
    expect(renderizarReciboHtml(r).replace(`<p>${ROTULO}</p>\n`, '')).toBe(renderizarReciboHtml(deCaja(r)));
    expect(lineasDeTexto(r).filter((l) => l !== ROTULO)).toEqual(lineasDeTexto(deCaja(r)));
    const caja = await emitido({ origen: undefined, pedidoId: undefined });
    expect(Object.keys(caja)).not.toContain('origen');
    expect(Object.keys(caja)).not.toContain('pedidoId');
    expect(renderizarReciboHtml(caja)).not.toContain(ROTULO);
    expect(textoPdf(caja)).not.toContain(ROTULO);
  });

  it('un evento repetido (mismo id o misma clave) no genera otro comprobante', async () => {
    const db = new DobleDb();
    expect(await manejarVentaConfirmada(db, confirmada(), AHORA)).toBe(true);
    const primero = leer(db);
    expect(await manejarVentaConfirmada(db, confirmada(), AHORA)).toBe(false);
    expect(await manejarVentaConfirmada(db, confirmada({}, 'ev-otro', 'ev-v1'), AHORA)).toBe(false);
    expect(leer(db)).toEqual(primero);
    expect(db.coleccion('tenants/t1/recibos')).toHaveLength(1);
  });

  it.each(['antes', 'después'])('anulación %s de la emisión: queda ANULADO y conserva el origen', async (orden) => {
    const db = new DobleDb();
    if (orden === 'antes') await manejarVentaAnulada(db, anulada(), AHORA);
    await manejarVentaConfirmada(db, confirmada(), AHORA);
    if (orden === 'después') await manejarVentaAnulada(db, anulada(), AHORA);
    const r = leer(db);
    expect(r).toMatchObject({ ...ORIGEN, estado: 'ANULADO', anulacion: { motivo: 'Pedido anulado' } });
    expect(textoPdf(r)).toContain('*** ANULADO ***');
    expect(renderizarReciboHtml(r)).toContain(ROTULO);
  });

  it('el texto que llega de fuera se escapa en el PDF y en el HTML', async () => {
    const r = await emitido({ cliente: { nombre: 'A) Tj ET (B \\ <b>ñ</b> 😀' } });
    expect(textoPdf(r)).toContain('(Cliente: A\\) Tj ET \\(B \\\\ <b>\\361</b> ?) Tj');
    expect(renderizarReciboHtml(r)).not.toContain('<b>ñ');
  });

  it('respaldo: la columna «Origen» aparece solo si hay ventas de WhatsApp y las filas de caja no cambian', async () => {
    const r = await emitido();
    const comercial = { mercados: [{ zonaHoraria: 'America/La_Paz' }] };
    const filas = (recibos: Recibo[]) => armarRespaldoRecibos({ comercial, recibos }).hojas[0]!.filas;
    const sin = filas([deCaja(r)]);
    expect(sin[0]).toHaveLength(8);
    expect(sin[1]).toHaveLength(8);
    const con = filas([deCaja(r), r]);
    expect(con[0]).toEqual([...sin[0]!, 'Origen']);
    expect(con[1]).toEqual(sin[1]);
    expect(con[2]).toEqual([...sin[1]!, ROTULO]);
    expect(con.flat()).not.toContain(PEDIDO);
  });
});

type Telefonos = { venta?: string | undefined; escrito?: string | undefined; moneda?: string; caja?: boolean };

/** Emite el recibo y prepara el enlace con el enviador real de `wa.me`; devuelve el número al que abre, o el estado. */
async function preparar({ venta, escrito, moneda = 'BOB', caja = false }: Telefonos): Promise<string> {
  const db = new DobleDb();
  await manejarVentaConfirmada(db, confirmada({
    moneda,
    pagos: [{ medio: 'transferencia', moneda, monto: 5000 }],
    cotizacion: moneda === 'USD' ? null : { cotizacionId: 'C-1', par: `${moneda}/USD`, valor: 7, fecha: '2026-11-04', fuente: 'manual', estado: 'vigente' },
    cliente: { nombre: 'Ana', ...(venta !== undefined && { telefono: venta }) },
    ...(caja && { origen: undefined, pedidoId: undefined }),
  }), AHORA);
  const r = await enviarRecibo(db, new EnviadorWaMe('591'), {
    tenantId: 't1', reciboId: 'recibo-v1', actor: { uid: 'u-sup', rol: 'sup' }, enlacePdf: 'https://archivos.test/r.pdf',
    ...(escrito !== undefined && { telefono: escrito }),
  });
  expect(leer(db).envioWhatsapp.estado).toBe(r.estado);
  return 'enlace' in r && r.enlace !== undefined ? (/^https:\/\/wa\.me\/(\d+)\?/.exec(r.enlace)?.[1] ?? '') : r.estado;
}

describe('celular del recibo de un pedido de WhatsApp', () => {
  it.each([
    ['ARS', '1100000000', '5491100000000'],
    ['ARS', '91100000000', '5491100000000'],
    ['ARS', '5491100000000', '5491100000000'],
    ['ARS', '541100000000', '5491100000000'],
    ['ARS', '59170000000', '59170000000'],
    ['ARS', '+54 9 11 0000-0000', '5491100000000'],
    ['ARS', '00541100000000', '5491100000000'],
    ['BOB', '70000000', '59170000000'],
    ['BOB', '59170000000', '59170000000'],
    ['BOB', '0059170000000', '59170000000'],
    ['BOB', '5491100000000', '5491100000000'],
    ['USD', '59170000000', '59170000000'],
    ['USD', '5491100000000', '5491100000000'],
    ['ARS', '2210000000', '5492210000000'],
    ['ARS', '93510000000', '5493510000000'],
    ['ARS', '542210000000', '5492210000000'],
    ['BOB', '5493510000000', '5493510000000'],
  ])('%s con %s abre %s, venga de la venta o escrito a mano', async (moneda, telefono, numero) => {
    expect(await preparar({ moneda, venta: telefono })).toBe(numero);
    expect(await preparar({ moneda, escrito: telefono })).toBe(numero);
  });

  it.each([
    ['BOB', '1100000000'],
    ['BOB', '91100000000'],
    ['BOB', '541100000000'],
    ['BOB', '7000000'],
    ['BOB', '700000000'],
    ['ARS', '70000000'],
    ['ARS', '+354 600 0000'],
    ['ARS', '110000000'],
    ['ARS', '81100000000'],
    ['ARS', '549110000000'],
    ['ARS', '54911000000000'],
    ['USD', '70000000'],
    ['USD', '1100000000'],
    ['ARS', '0111234567'],
    ['ARS', '1512345678'],
    ['ARS', '1012345678'],
    ['ARS', '4112345678'],
    ['ARS', '90111234567'],
    ['ARS', '91512345678'],
    ['ARS', '540111234567'],
    ['ARS', '541512345678'],
    ['ARS', '5490111234567'],
    ['ARS', '5491512345678'],
    ['BOB', '5491512345678'],
    ['USD', '5490111234567'],
  ])('%s con %s no genera enlace: queda sin_telefono', async (moneda, telefono) => {
    expect(await preparar({ moneda, venta: telefono })).toBe('sin_telefono');
    expect(await preparar({ moneda, escrito: telefono })).toBe('sin_telefono');
  });

  it('si el celular de la venta no sirve, vale el escrito a mano; si sirve, manda el de la venta', async () => {
    expect(await preparar({ venta: '7000000', escrito: '70000001' })).toBe('59170000001');
    expect(await preparar({ venta: '70000000', escrito: '70000001' })).toBe('59170000000');
  });

  it.each([
    ['ARS', '1100000000', '5491100000000'],
    ['ARS', '91100000000', '5491100000000'],
    ['ARS', '0059170000000', '59170000000'],
    // Lo que no se puede completar sin adivinar queda como antes.
    ['ARS', '7000000', '5917000000'],
    ['ARS', '70000000', '59170000000'],
    // Con «+» o «00» ya trae código de país: no se toma por argentino.
    ['ARS', '+354 600 0000', '3546000000'],
    ['ARS', '003546000000', '003546000000'],
    // Solo cambia ARS: BOB y USD quedan como antes.
    ['BOB', '1100000000', '1100000000'],
    ['BOB', '91100000000', '91100000000'],
    ['BOB', '0059170000000', '0059170000000'],
    ['BOB', '70000000', '59170000000'],
    ['USD', '1100000000', '1100000000'],
  ])('recibo de caja en %s: %s abre %s, venga de la venta o escrito a mano', async (moneda, telefono, numero) => {
    expect(await preparar({ caja: true, moneda, venta: telefono, escrito: '70000001' })).toBe(numero);
    expect(await preparar({ caja: true, moneda, escrito: telefono })).toBe(numero);
  });
});
