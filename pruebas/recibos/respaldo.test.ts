// Respaldo de recibos en una hoja: forma, montos en unidades, fechas en la zona del negocio, texto sin neutralizar y tope.
import { describe, expect, it } from 'vitest';
import { armarRespaldoRecibos, manifiestoRecibos, MAX_RECIBOS_RESPALDO, type Recibo } from '@novutienda/recibos';

const comercial = (zona?: string) => ({ mercados: [zona === undefined ? {} : { zonaHoraria: zona }] });
const recibo = (extra: Partial<Recibo> = {}): Recibo => ({
  reciboId: 'recibo-v1', tenantId: 't', ventaId: 'v1', numero: 'A-000006', estado: 'EMITIDO', fecha: '2026-11-09', emitidoEn: '2026-11-10T03:30:00.000Z', moneda: 'BOB', total: 12_550,
  cotizacion: null, lineas: [], pagos: [], plantilla: { negocio: { nombre: 'Tienda' } }, envioWhatsapp: { estado: 'enlace_generado' }, cliente: { nombre: 'Ana Pérez', telefono: '70000001' }, ...extra,
});

describe('respaldo de recibos', () => {
  it('una hoja «Recibos» con los campos de la pantalla y el total en unidades', () => {
    const r = armarRespaldoRecibos({ comercial: comercial('America/La_Paz'), recibos: [recibo(), recibo({ numero: 'A-000007', estado: 'ANULADO', facturaSuma: 'F-77', envioWhatsapp: { estado: 'no_enviado' } })] });
    expect(r.recortado).toBe(false);
    expect(r.hojas).toHaveLength(1);
    const { nombre, filas } = r.hojas[0]!;
    expect(nombre).toBe('Recibos');
    expect(filas[0]).toEqual(['Número', 'Fecha (hora de America/La_Paz)', 'Cliente', 'Moneda', 'Total', 'Estado', 'Factura SUMA', 'WhatsApp']);
    expect(filas[1]).toEqual(['A-000006', '2026-11-09 23:30', 'Ana Pérez', 'BOB', 125.5, 'Emitido', '', 'Enlace preparado']);
    expect(filas[2]).toEqual(['A-000007', '2026-11-09 23:30', 'Ana Pérez', 'BOB', 125.5, 'Anulado', 'F-77', 'Sin enviar']);
  });

  it('la fecha va en La Paz, en Buenos Aires o en UTC según el negocio', () => {
    const fecha = (z?: string) => armarRespaldoRecibos({ comercial: comercial(z), recibos: [recibo()] }).hojas[0]!.filas;
    expect(fecha('America/La_Paz')[1]![1]).toBe('2026-11-09 23:30');
    expect(fecha('America/Argentina/Buenos_Aires')[1]![1]).toBe('2026-11-10 00:30');
    expect(fecha(undefined)[1]![1]).toBe('2026-11-10 03:30');
    expect(String(fecha(undefined)[0]![1])).toMatch(/UTC/);
  });

  it('sin cliente la celda queda vacía; una celda «=HYPERLINK(…)» llega sin tocar (el escritor del .xlsx la neutraliza)', () => {
    const peligro = '=HYPERLINK("http://malo","clic")';
    const f = armarRespaldoRecibos({ comercial: comercial('America/La_Paz'), recibos: [(() => { const { cliente: _c, ...sin } = recibo(); void _c; return sin as Recibo; })(), recibo({ cliente: { nombre: peligro } })] }).hojas[0]!.filas;
    expect(f[1]![2]).toBe('');
    expect(f[2]![2]).toBe(peligro);
  });

  it('recortado: un comprobante de más se descarta y se avisa; justo en el tope no', () => {
    const muchos = Array.from({ length: MAX_RECIBOS_RESPALDO + 1 }, (_, i) => recibo({ numero: `A-${String(i)}` }));
    const r = armarRespaldoRecibos({ comercial: comercial('America/La_Paz'), recibos: muchos });
    expect(r.recortado).toBe(true);
    expect(r.hojas[0]!.filas).toHaveLength(MAX_RECIBOS_RESPALDO + 1);
    expect(armarRespaldoRecibos({ comercial: comercial('America/La_Paz'), recibos: muchos.slice(0, MAX_RECIBOS_RESPALDO) }).recortado).toBe(false);
  });

  it('no muta la entrada congelada', () => {
    const r = Object.freeze(recibo({ numero: 'A-000001' }));
    expect(armarRespaldoRecibos({ comercial: Object.freeze(comercial('America/La_Paz')), recibos: Object.freeze([r]) }).recortado).toBe(false);
  });

  it('el manifiesto declara exportarRespaldo solo para el administrador', () => {
    expect(manifiestoRecibos.acciones?.find((a) => a.nombre === 'exportarRespaldo')?.roles).toEqual(['adm']);
  });
});
