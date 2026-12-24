// Logo del PDF de cotizaciones, sin emulador: conversión a JPEG RGB con un bucket simulado, rutas rechazadas y mapeo de errores.
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { Bucket } from '../../plataforma/conectores/firebase/index.js';
import { crearLectorLogoPdf, traducirError } from '../../plataforma/conectores/firebase/index.js';
import { ErrorProforma, type CodigoErrorProforma } from '@novutienda/proformas';

const RUTA = `tenants/tienda-uno/publico/medios/_negocio/${'a'.repeat(32)}-logo512.png`;
function bucket(bytes: Buffer, tamano = bytes.length): { b: Bucket; pedidas: string[] } {
  const pedidas: string[] = [];
  const b = { file: (r: string) => { pedidas.push(r); return { getMetadata: () => Promise.resolve([{ size: tamano }]), download: () => Promise.resolve([bytes]) }; } };
  return { b: b as unknown as Bucket, pedidas };
}
const png = (canales: 3 | 4, ancho = 300, alto = 100): Promise<Buffer> =>
  sharp({ create: { width: ancho, height: alto, channels: canales, background: canales === 4 ? { r: 0, g: 0, b: 0, alpha: 0 } : '#336699' } }).png().toBuffer();

describe('logo para el PDF', () => {
  it('convierte a JPEG RGB y lo transparente queda blanco', async () => {
    const l = await crearLectorLogoPdf(bucket(await png(4)).b)(RUTA);
    expect([l.ancho, l.alto]).toEqual([300, 100]);
    const { data, info } = await sharp(l.jpeg).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(3);
    expect(Math.min(...data)).toBeGreaterThan(250);
  });
  it('un logo en escala de grises también sale en RGB', async () => {
    const gris = await sharp(await png(3)).toColourspace('b-w').png().toBuffer();
    const l = await crearLectorLogoPdf(bucket(gris).b)(RUTA);
    expect((await sharp(l.jpeg).metadata()).channels).toBe(3);
  });
  it('rechaza rutas ajenas al logo sin tocar el bucket', async () => {
    const { b, pedidas } = bucket(await png(3));
    for (const r of ['tenants/tienda-uno/privado/recibos/x.pdf', `tenants/tienda-uno/publico/medios/tv/${'a'.repeat(32)}-imagen640.webp`, `${RUTA}/../x`, 'https://ejemplo.test/logo.png']) {
      await expect(crearLectorLogoPdf(b)(r)).rejects.toThrow(RangeError);
    }
    expect(pedidas).toEqual([]);
  });
  it('rechaza un objeto demasiado grande o que no es una imagen', async () => {
    await expect(crearLectorLogoPdf(bucket(await png(3), 3 * 1024 * 1024).b)(RUTA)).rejects.toThrow(/tamaño/);
    await expect(crearLectorLogoPdf(bucket(Buffer.from('no es imagen')).b)(RUTA)).rejects.toThrow();
  });
});

it('los errores del módulo llegan al panel con su código', () => {
  const casos: readonly (readonly [CodigoErrorProforma, string])[] = [
    ['entrada-invalida', 'invalid-argument'], ['no-autorizado', 'permission-denied'], ['request-en-uso', 'already-exists'], ['proforma-inexistente', 'not-found'],
    ['descuento-excede-tope', 'failed-precondition'], ['sin-existencias', 'failed-precondition'], ['cuenta-inexistente', 'failed-precondition'], ['dato-corrupto', 'internal'],
  ];
  for (const [codigo, code] of casos) expect(traducirError(new ErrorProforma(codigo, 'x'))).toMatchObject({ code, details: { codigo }, interno: code === 'internal' });
});
