import { describe, expect, it } from 'vitest';
import { accionesRecibos, enlacePdfEsDelRecibo } from '../../plataforma/funciones/servidor/llamadas/recibos.js';

const B = 'bucket-ejemplo.firebasestorage.app';
const ruta = 'tenants/tenant-a/privado/recibos/recibo-1.pdf';
const ok = `https://storage.googleapis.com/${B}/${ruta}?X-Goog-Signature=abc`;

describe('enlace firmado del recibo: validación en el borde', () => {
  it('acepta el enlace del PDF de este comprobante (también con la ruta codificada)', () => {
    expect(enlacePdfEsDelRecibo(ok, B, 'tenant-a', 'recibo-1')).toBe(true);
    expect(enlacePdfEsDelRecibo(`https://storage.googleapis.com/${B}/${ruta.replaceAll('/', '%2F')}?x=1`, B, 'tenant-a', 'recibo-1')).toBe(true);
  });

  it.each([
    ['http', ok.replace('https', 'http')],
    ['otro host', ok.replace('storage.googleapis.com', 'evil.test')],
    ['host con prefijo', ok.replace('storage.googleapis.com', 'storage.googleapis.com.evil.test')],
    ['otro bucket', ok.replace(B, 'otro-bucket')],
    ['otro tenant', ok.replace('tenant-a', 'tenant-b')],
    ['otro recibo', ok.replace('recibo-1', 'recibo-2')],
    ['ruta que sigue después del .pdf', ok.replace('recibo-1.pdf', 'recibo-1.pdf%2F..%2Fotro')],
    ['no es URL', 'esto no es una url'],
    ['codificación rota', `https://storage.googleapis.com/${B}/%E0%A4%A`],
  ])('rechaza: %s', (_n, enlace) => {
    expect(enlacePdfEsDelRecibo(enlace, B, 'tenant-a', 'recibo-1')).toBe(false);
  });
});

describe('teléfono de enviarRecibo: validación en el borde', () => {
  const ejecutar = async (telefono?: string): Promise<unknown> => {
    const ctx = { tenantId: 't1', rol: 'adm', sesion: { uid: 'u1' }, e: { firestore: { doc: () => ({ get: () => Promise.reject(new Error('lectura')) }) } } } as never;
    return accionesRecibos['enviarRecibo']?.ejecutar(ctx, { reciboId: 'recibo-1', ...(telefono !== undefined ? { telefono } : {}) });
  };

  // Un teléfono válido pasa el esquema y llega a leer el recibo (aquí falla la lectura simulada); uno inválido se rechaza antes.
  it.each(['70012345', '+591 7001-2345', '(591) 70012345', ''])('acepta %j', async (t) => {
    await expect(ejecutar(t)).rejects.toThrow('lectura');
  });
  it('acepta la entrada sin teléfono', async () => {
    await expect(ejecutar()).rejects.toThrow('lectura');
  });
  it.each(['123', '1234567890123456', 'abc', '7001 2345 x'])('rechaza %j como entrada inválida', async (t) => {
    await expect(ejecutar(t)).rejects.toMatchObject({ code: 'invalid-argument', message: 'Los datos enviados no son válidos.' });
  });
});
