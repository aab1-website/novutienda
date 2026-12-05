import { beforeEach, describe, expect, it, vi } from 'vitest';

const subida = vi.hoisted(() => ({ uploadBytesResumable: vi.fn(), ref: vi.fn(() => 'ref') }));
vi.mock('firebase/app', () => ({ getApp: vi.fn() }));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(), ref: subida.ref, uploadBytesResumable: subida.uploadBytesResumable }));

import { AlmacenSubidasFirebase } from './firebase.js';

const archivo = (nombre: string, tipo: string): File => new File(['x'], nombre, { type: tipo });
const tareaQue = (fin: 'ok' | { code: string }) => ({
  on: (_: string, _p: unknown, err: (e: unknown) => void, ok: () => void) => (fin === 'ok' ? ok() : err(fin)),
});

describe('AlmacenSubidasFirebase', () => {
  beforeEach(() => subida.uploadBytesResumable.mockReset());

  it('pasa el contentType deducido a uploadBytesResumable', async () => {
    subida.uploadBytesResumable.mockReturnValue(tareaQue('ok'));
    const a = archivo('IMG_2135.HEIC', '');
    await new AlmacenSubidasFirebase().subir('r/x', a, () => undefined);
    expect(subida.uploadBytesResumable).toHaveBeenCalledWith('ref', a, { contentType: 'image/heic' });
  });

  it('traduce storage/unauthorized con el nombre y el tipo de subida', async () => {
    subida.uploadBytesResumable.mockReturnValue(tareaQue({ code: 'storage/unauthorized' }));
    await expect(new AlmacenSubidasFirebase().subir('r/x', archivo('v.mov', ''), () => undefined)).rejects.toThrow(/«v\.mov».*MP4, MOV o WebM de hasta 200 MB/);
  });
});
