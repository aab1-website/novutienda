// Qué número de WhatsApp usa cada pieza del sitio, verificado sobre el código fuente del paquete.
// «Contacto directo» del pie y la página Contacto van al WhatsApp de atención (`whatsappDeContacto`, con respaldo en
// `whatsappNovuchat`); el carrito, el botón flotante y la portada siguen yendo siempre al asistente (`whatsappNovuchat`).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = join(fileURLToPath(new URL('../../', import.meta.url)), 'paquetes/website/src');
const leer = (ruta: string): string => readFileSync(join(SRC, ruta), 'utf8');

describe('WhatsApp por pieza del sitio', () => {
  it('el enlace «Escribir por WhatsApp» del pie usa el WhatsApp de contacto', () => {
    const pie = leer('componentes/Pie.astro');
    expect(pie).toContain('enlaceWhatsApp(whatsappDeContacto(config)');
    expect(pie).not.toContain('config.whatsappNovuchat');
  });
  it('la página Contacto usa el WhatsApp de contacto', () => {
    expect(leer('pages/contacto.astro')).toContain('whatsappDeContacto(config)');
  });
  it('el botón flotante, el carrito y la portada siguen en el WhatsApp del asistente', () => {
    for (const [ruta, uso] of [
      ['layouts/Base.astro', '<WhatsAppFlotante client:idle whatsapp={config.whatsappNovuchat}'],
      ['componentes/Cabecera.astro', '<Carrito client:load whatsapp={config.whatsappNovuchat}'],
      ['pages/index.astro', 'enlaceWhatsApp(config.whatsappNovuchat'],
    ] as const) {
      const c = leer(ruta);
      expect(c, ruta).toContain(uso);
      expect(c, ruta).not.toContain('whatsappDeContacto');
    }
  });
});
