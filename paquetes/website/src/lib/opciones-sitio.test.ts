import { describe, expect, it } from 'vitest';
import { muestraConvertidor, whatsappDeContacto } from './opciones-sitio.js';

describe('opciones del sitio', () => {
  it('Contacto usa el WhatsApp de atención si está configurado', () => {
    expect(whatsappDeContacto({ whatsappNovuchat: '59100000001', whatsappContacto: '59100000003' })).toBe('59100000003');
  });
  it('sin WhatsApp de contacto, Contacto usa el del asistente (compatibilidad)', () => {
    expect(whatsappDeContacto({ whatsappNovuchat: '59100000001' })).toBe('59100000001');
    expect(whatsappDeContacto({ whatsappNovuchat: null })).toBeNull();
  });
  it('el convertidor se muestra salvo que se apague', () => {
    expect(muestraConvertidor({})).toBe(true);
    expect(muestraConvertidor({ mostrarConvertidor: true })).toBe(true);
    expect(muestraConvertidor({ mostrarConvertidor: false })).toBe(false);
  });
});
