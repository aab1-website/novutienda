// Logo del negocio listo para incrustar en un PDF: lee el objeto del bucket público y lo convierte a JPEG RGB sobre fondo blanco.
// La ruta llega ya validada por el coordinador y se vuelve a comprobar aquí. Nunca descarga direcciones externas.
import sharp from 'sharp';
import type { LogoPdf } from '@novutienda/proformas';
import { RUTA_PUBLICA, type Bucket } from './almacen-medios.js';

/** La consola guarda versiones de hasta 512 px de lado: con esto sobra y un objeto anómalo no agota la memoria. */
const BYTES_MAX = 2 * 1024 * 1024;
const PIXELES_MAX = 4_000_000;
const LADO_MAX = 512;

export type LectorLogoPdf = (ruta: string) => Promise<LogoPdf>;

/** Lanza ante cualquier problema; quien llama decide seguir sin logo. */
export function crearLectorLogoPdf(publico: Bucket): LectorLogoPdf {
  return async (ruta) => {
    if (!RUTA_PUBLICA.test(ruta) || !ruta.includes('/_negocio/')) throw new RangeError('ruta de logo no admitida');
    const archivo = publico.file(ruta);
    const [meta] = await archivo.getMetadata();
    const bytes = Number(meta.size);
    if (!Number.isFinite(bytes) || bytes > BYTES_MAX) throw new RangeError('el logo supera el tamaño máximo');
    const [original] = await archivo.download();
    const { data, info } = await sharp(original, { limitInputPixels: PIXELES_MAX, failOn: 'error' })
      .resize({ width: LADO_MAX, height: LADO_MAX, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .jpeg({ quality: 90, progressive: false })
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) throw new RangeError('el logo no quedó en RGB');
    return { jpeg: new Uint8Array(data), ancho: info.width, alto: info.height };
  };
}
