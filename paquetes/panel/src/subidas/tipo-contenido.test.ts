import { describe, expect, it } from 'vitest';
import { errorDeSubida } from './errores-storage.js';
import { tipoDeContenido } from './tipo-contenido.js';

describe('tipoDeContenido', () => {
  it('deduce image/heic de un .HEIC con type vacío (Chrome de escritorio)', () => {
    expect(tipoDeContenido('IMG_2135.HEIC', '')).toBe('image/heic');
  });
  it('deduce por extensión cuando el tipo es genérico', () => {
    expect(tipoDeContenido('a.jpeg', 'application/octet-stream')).toBe('image/jpeg');
    expect(tipoDeContenido('a.heif', '')).toBe('image/heic');
    expect(tipoDeContenido('a.m4v', '')).toBe('video/mp4');
    expect(tipoDeContenido('a.MOV', '')).toBe('video/quicktime');
    expect(tipoDeContenido('a.webm', '')).toBe('video/webm');
  });
  it('respeta un tipo admitido y normaliza equivalentes', () => {
    expect(tipoDeContenido('a.png', 'image/png')).toBe('image/png');
    expect(tipoDeContenido('a.m4v', 'video/x-m4v')).toBe('video/mp4');
    expect(tipoDeContenido('a.heic', 'image/heif')).toBe('image/heic');
  });
  it('sin tipo ni extensión conocida no inventa', () => {
    expect(tipoDeContenido('a.xyz', '')).toBeUndefined();
  });
});

describe('errorDeSubida', () => {
  it('storage/unauthorized dice causa y qué hacer, no el genérico', () => {
    const m = errorDeSubida({ code: 'storage/unauthorized' }, 'x.heic').message;
    expect(m).toContain('El servidor no aceptó «x.heic»');
    expect(m).toContain('JPG, PNG, WebP o HEIC');
    expect(m).not.toMatch(/inesperado/);
  });
  it.each(['storage/quota-exceeded', 'storage/canceled', 'storage/retry-limit-exceeded', 'storage/unknown'])('%s tiene mensaje propio', (code) => {
    expect(errorDeSubida({ code }, 'x.jpg').message).not.toMatch(/inesperado/);
  });
  it('un error de red sin código tampoco cae en el genérico', () => {
    expect(errorDeSubida(new TypeError('Failed to fetch')).message).toMatch(/conexión/);
  });
});
