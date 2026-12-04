// Fotos HEIC de iPhone: el sharp prebuilt de Functions no decodifica HEVC, así que el procesador las convierte con libheif
// (WebAssembly). Sin emulador: un bucket en memoria. El fixture es sintético (ver `fixtures/generar-heic.mjs`): HEVC 64×48, mitad
// izquierda roja y mitad derecha azul, con `irot` = 90° antihorario (la orientación de un iPhone).
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ArchivoNoAdmitido, planificarProcesamiento } from '@novutienda/consola';
import { MENSAJE_HEIC_DEMASIADO_GRANDE, MENSAJE_HEIC_NO_CONVERTIDO, procesadorImagenes } from '../../plataforma/conectores/firebase/procesador-medios.js';
import type { Bucket } from '../../plataforma/conectores/firebase/almacen-medios.js';

const HEIC = readFileSync(new URL('./fixtures/heic-hevc-64x48-irot90.heic', import.meta.url));

function bucketEnMemoria(inicial: Record<string, Buffer>): { readonly bucket: Bucket; readonly objetos: Map<string, Buffer> } {
  const objetos = new Map(Object.entries(inicial));
  const bucket = {
    file: (ruta: string) => ({
      getMetadata: () => Promise.resolve([{ size: String(objetos.get(ruta)?.length ?? 0) }]),
      download: () => Promise.resolve([objetos.get(ruta)]),
      save: (bytes: Buffer) => {
        objetos.set(ruta, bytes);
        return Promise.resolve();
      },
    }),
  } as unknown as Bucket;
  return { bucket, objetos };
}

describe('procesador de imágenes: HEIC con HEVC', () => {
  it('el sharp de Functions no decodifica el fixture (el defecto que se corrige)', async () => {
    await expect(sharp(HEIC).webp().toBuffer()).rejects.toThrow(/HEVC|compression format|heif/i);
  });

  it('inspecciona con las dimensiones ya orientadas (48×64, no 64×48)', async () => {
    const { bucket } = bucketEnMemoria({ 'o/foto.heic': HEIC });
    expect(await procesadorImagenes(bucket).inspeccionar('o/foto.heic', 'foto')).toEqual({ ancho: 48, alto: 64 });
  });

  it('convierte a AVIF y WebP sin ampliar, derecha (rotada una sola vez) y sin metadatos', async () => {
    const { bucket, objetos } = bucketEnMemoria({ 'o/foto.heic': HEIC });
    const plan = planificarProcesamiento('foto', 48, 64);
    const versiones = await procesadorImagenes(bucket).procesar({ origen: 'o/foto.heic', tipo: 'foto', plan, destinoTemporal: 'tmp' });
    expect(versiones.length).toBe(plan.items.length);
    expect(new Set(versiones.map((v) => v.formato))).toEqual(new Set(['avif', 'webp']));
    for (const v of versiones) {
      const bytes = objetos.get(v.rutaTemporal);
      expect(bytes).toBeDefined();
      const m = await sharp(bytes).metadata();
      expect([m.width, m.height]).toEqual([48, 64]); // withoutEnlargement: nunca más grande que el original
      expect(m.exif).toBeUndefined();
      expect(m.icc).toBeUndefined();
    }
    // Rojo abajo y azul arriba: `irot` 90° antihorario aplicado exactamente una vez.
    const webp = versiones.find((v) => v.formato === 'webp');
    const { data, info } = await sharp(objetos.get(webp?.rutaTemporal ?? '')).raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number): number[] => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    const [rArriba, , bArriba] = pixel(24, 8) as [number, number, number];
    const [rAbajo, , bAbajo] = pixel(24, 56) as [number, number, number];
    expect(bArriba).toBeGreaterThan(rArriba + 100);
    expect(rAbajo).toBeGreaterThan(bAbajo + 100);
  });

  it('un HEIC que no se puede decodificar se rechaza con un motivo para el usuario', async () => {
    const roto = Buffer.concat([HEIC.subarray(0, HEIC.length - 200), Buffer.alloc(200)]);
    const { bucket } = bucketEnMemoria({ 'o/roto.heic': roto, 'o/corto.heic': HEIC.subarray(0, 100) });
    const p = procesadorImagenes(bucket);
    await expect(p.inspeccionar('o/corto.heic', 'foto')).rejects.toSatisfy((e) => e instanceof ArchivoNoAdmitido && e.message === MENSAJE_HEIC_NO_CONVERTIDO);
    const plan = planificarProcesamiento('foto', 48, 64);
    await expect(p.procesar({ origen: 'o/roto.heic', tipo: 'foto', plan, destinoTemporal: 'tmp' })).rejects.toSatisfy((e) => e instanceof ArchivoNoAdmitido && e.message === MENSAJE_HEIC_NO_CONVERTIDO);
  });
  it('un HEIC pequeño que declara 10000×10000 se rechaza antes de decodificar, con causa y qué hacer', async () => {
    // Bomba: se reescribe la caja `ispe` (ancho y alto) de un archivo de pocos KB; decodificarla costaría >1 GiB.
    const bomba = Buffer.from(HEIC);
    const at = bomba.indexOf('ispe');
    expect(at).toBeGreaterThan(0);
    bomba.writeUInt32BE(10_000, at + 8);
    bomba.writeUInt32BE(10_000, at + 12);
    const { bucket } = bucketEnMemoria({ 'o/bomba.heic': bomba });
    const p = procesadorImagenes(bucket);
    await expect(p.inspeccionar('o/bomba.heic', 'foto')).rejects.toSatisfy((e) => e instanceof ArchivoNoAdmitido && e.message === MENSAJE_HEIC_DEMASIADO_GRANDE);
    const plan = planificarProcesamiento('foto', 48, 64);
    await expect(p.procesar({ origen: 'o/bomba.heic', tipo: 'foto', plan, destinoTemporal: 'tmp' })).rejects.toSatisfy((e) => e instanceof ArchivoNoAdmitido && e.message === MENSAJE_HEIC_DEMASIADO_GRANDE);
  });

  it('decodificar muchas veces seguidas y a la vez no hace crecer la memoria (contexto de libheif liberado, de a una)', async () => {
    const { bucket } = bucketEnMemoria({ 'o/foto.heic': HEIC });
    const p = procesadorImagenes(bucket);
    await Promise.all(Array.from({ length: 5 }, () => p.inspeccionar('o/foto.heic', 'foto'))); // calentamiento
    const antes = process.memoryUsage().rss;
    for (let i = 0; i < 40; i += 1) await Promise.all([p.inspeccionar('o/foto.heic', 'foto'), p.inspeccionar('o/foto.heic', 'foto'), p.inspeccionar('o/foto.heic', 'foto')]);
    expect(process.memoryUsage().rss - antes).toBeLessThan(40 * 1024 * 1024);
  });
});
