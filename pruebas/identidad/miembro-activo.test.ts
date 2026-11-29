// `leerMiembroActivo` (núcleo): rol del miembro solo si está activo; invitado, dado de baja o corrupto → undefined.
import { describe, expect, it } from 'vitest';
import { leerMiembroActivo } from '@novutienda/nucleo';

const tx = (docs: Record<string, Record<string, unknown>>) => ({
  get: async (ruta: string) => ({ existe: Object.hasOwn(docs, ruta), data: () => docs[ruta] }),
});

describe('leerMiembroActivo', () => {
  const T = 'tienda-uno';
  const docs = {
    [`tenants/${T}/miembros/u-caj`]: { rol: 'caj', actualizado: 1, por: 'u-adm' },
    [`tenants/${T}/miembros/u-sup`]: { rol: 'sup', estado: 'activo' },
    [`tenants/${T}/miembros/u-inv`]: { estado: 'invitado', rolReservado: 'caj' },
    [`tenants/${T}/miembros/u-raro`]: { rol: 'jefe' },
    [`tenants/otro/miembros/u-caj`]: { rol: 'adm' },
  };
  it('activo (por asignación o por invitación activada) → su rol', async () => {
    expect(await leerMiembroActivo(tx(docs), T, 'u-caj')).toEqual({ rol: 'caj' });
    expect(await leerMiembroActivo(tx(docs), T, 'u-sup')).toEqual({ rol: 'sup' });
  });
  it('invitado, dado de baja (sin documento), rol inválido o ids raros → undefined', async () => {
    expect(await leerMiembroActivo(tx(docs), T, 'u-inv')).toBeUndefined();
    expect(await leerMiembroActivo(tx(docs), T, 'u-nadie')).toBeUndefined();
    expect(await leerMiembroActivo(tx(docs), T, 'u-raro')).toBeUndefined();
    expect(await leerMiembroActivo(tx(docs), T, '../u-caj')).toBeUndefined();
    expect(await leerMiembroActivo(tx(docs), '', 'u-caj')).toBeUndefined();
  });
  it('lee solo el tenant pedido', async () => {
    expect(await leerMiembroActivo(tx(docs), T, 'u-caj')).toEqual({ rol: 'caj' });
    expect(await leerMiembroActivo(tx(docs), 'otro', 'u-caj')).toEqual({ rol: 'adm' });
  });
});
