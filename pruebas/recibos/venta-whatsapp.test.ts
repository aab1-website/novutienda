// Recibo de un pedido de WhatsApp confirmado: origen guardado y rotulado en pantalla, impresión (HTML) y PDF. Los recibos de caja
// no cambian en nada.
import { describe, expect, it } from 'vitest';
import { validarEvento, type SobreEvento } from '@novutienda/nucleo';
import {
  armarRespaldoRecibos, EnviadorWaMe, generarPdfRecibo, lineasDeTexto, manejarVentaAnulada, manejarVentaConfirmada,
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

  it.each([
    ['70000000', '59170000000'],
    ['59170000000', '59170000000'],
    ['5491100000000', '5491100000000'],
  ])('wa.me con el celular %s abre el número %s', async (telefono, numero) => {
    const r = await new EnviadorWaMe('591').enviar({
      tenantId: 't1', reciboId: 'recibo-v1', numero: 'A-000009', nombreNegocio: '', total: '50.00 BOB', telefono, enlacePdf: 'https://archivos.test/r.pdf',
    });
    expect(r.enlace?.startsWith(`https://wa.me/${numero}?text=`)).toBe(true);
  });
});
