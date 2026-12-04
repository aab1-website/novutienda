import { beforeEach, describe, expect, it } from 'vitest';
import { PLANTILLAS, publicarSitio, validarConfigSitio } from '@novutienda/consola';
import { CONFIG_SITIO_BASE, PLANTILLA_SITIO_POR_DEFECTO } from '../../plataforma/operador/alta.js';
import { actor, CatalogoDoble, DisparadorDoble, nuevaDb, RelojFijo, T } from './dobles.js';

const TECNICO = /debe ser un objeto|whatsappNovuchat|plantillaActiva|medicion|8 a 15|Configure el sitio/;

describe('publicar un sitio sin apariencia completa: el mensaje guía al usuario', () => {
  let db: ReturnType<typeof nuevaDb>;
  const dp = () => ({ db, catalogo: new CatalogoDoble(db), reloj: new RelojFijo(), disparador: new DisparadorDoble() });
  const falla = async (): Promise<{ message: string; detalles: readonly string[]; causa?: string }> =>
    publicarSitio(dp(), { tenantId: T, actor: actor('adm') }).then(
      () => { throw new Error('no falló'); },
      (e: { message: string; detalles: readonly string[]; causa?: string }) => e,
    );

  beforeEach(() => { db = nuevaDb(); });

  it('sin configuración: dice que falta la apariencia y el camino exacto, sin texto técnico', async () => {
    const e = await falla();
    expect(e.message).toBe(
      'El sitio todavía no tiene su apariencia guardada. Entre a «Catálogo y sitio», abra «Apariencia», elija la «Plantilla activa», escriba el WhatsApp de la tienda (con código de país y solo dígitos, por ejemplo 59171234567), pulse «Guardar apariencia» y después vuelva al «Tablero» y pulse «Publicar el sitio».',
    );
    expect(e.message).not.toMatch(TECNICO);
    expect(e.detalles).toEqual([]);
    expect(e.causa).toMatch(/objeto/);
  });

  it('con configuración sin WhatsApp: nombra el WhatsApp con ejemplo y no pega los errores técnicos', async () => {
    db.poner(`tenants/${T}/sitio/config`, { plantillaActiva: 'cielo', whatsappNovuchat: '', medicion: {} });
    const e = await falla();
    expect(e.message).toBe(
      'No se puede publicar: falta el WhatsApp de la tienda o no es válido (escríbalo con código de país y solo dígitos, por ejemplo 59171234567). Entre a «Catálogo y sitio», abra «Apariencia», corríjalo, pulse «Guardar apariencia» y después vuelva al «Tablero» y pulse «Publicar el sitio».',
    );
    expect(e.message).not.toMatch(TECNICO);
    expect(e.detalles).toEqual([]);
  });

  it('con plantilla inválida y WhatsApp malo: nombra las dos cosas', async () => {
    db.poner(`tenants/${T}/sitio/config`, { plantillaActiva: 'x', whatsappNovuchat: '12', medicion: {} });
    const e = await falla();
    expect(e.message).toMatch(/WhatsApp de la tienda.*además, falta elegir la «Plantilla activa»/);
    expect(e.message).not.toMatch(TECNICO);
  });
});

describe('configuración base del alta', () => {
  it('usa la primera plantilla de la consola y solo le falta el WhatsApp para validar', () => {
    expect(PLANTILLA_SITIO_POR_DEFECTO).toBe(PLANTILLAS[0]);
    const r = validarConfigSitio(CONFIG_SITIO_BASE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errores).toEqual([expect.stringMatching(/^whatsappNovuchat:/)]);
    expect(validarConfigSitio({ ...CONFIG_SITIO_BASE, whatsappNovuchat: '59171234567' }).ok).toBe(true);
  });
});
