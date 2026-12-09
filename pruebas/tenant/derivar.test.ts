// Derivación de la clave de firma de pedidos por tenant: HKDF-SHA256 con los vectores de prueba del RFC 5869 y las propiedades del contrato.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { esFirmaPedidos, firmaEsHeredada, validarTenant } from '@novutienda/nucleo';
import { calcularFirma, clavePedidosDeTenant, derivarClavePedidos, hkdfSha256, INFO_PEDIDOS_V1, verificarFirma } from '@novutienda/nucleo/servidor';

const hex = (x: string): Buffer => Buffer.from(x, 'hex');
const rango = (desde: number, hasta: number): Buffer => Buffer.from(Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i));

describe('hkdfSha256: vectores del RFC 5869 (Apéndice A, SHA-256)', () => {
  it('caso 1: básico', () => {
    const okm = hkdfSha256(Buffer.alloc(22, 0x0b), hex('000102030405060708090a0b0c'), hex('f0f1f2f3f4f5f6f7f8f9'), 42);
    expect(okm.toString('hex')).toBe('3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865');
  });
  it('caso 2: entradas y salida largas', () => {
    const okm = hkdfSha256(rango(0x00, 0x4f), rango(0x60, 0xaf), rango(0xb0, 0xff), 82);
    expect(okm.toString('hex')).toBe(
      'b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71cc30c58179ec3e87c14c01d5c1f3434f1d87',
    );
  });
  it('caso 3: sal e info vacías (la sal vacía equivale a ceros del tamaño del hash)', () => {
    const okm = hkdfSha256(Buffer.alloc(22, 0x0b), '', '', 42);
    expect(okm.toString('hex')).toBe('8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8');
  });
  it('la salida de 32 bytes es el prefijo de una más larga y rechaza longitudes fuera de rango', () => {
    const largo = hkdfSha256('ikm', '', 'info', 64);
    expect(hkdfSha256('ikm', '', 'info', 32).equals(largo.subarray(0, 32))).toBe(true);
    expect(() => hkdfSha256('ikm', '', 'info', 0)).toThrow();
    expect(() => hkdfSha256('ikm', '', 'info', 255 * 32 + 1)).toThrow();
  });
});

describe('derivarClavePedidos', () => {
  const MAESTRO = 'maestro-ficticio-de-pruebas';
  it('es HKDF-SHA256(maestro, sal vacía, info = novutienda/pedidos/v1/ + tenant, 32 bytes) en hexadecimal minúscula', () => {
    expect(INFO_PEDIDOS_V1).toBe('novutienda/pedidos/v1/');
    // Verificación independiente con las dos etapas del RFC escritas aquí: PRK = HMAC(ceros, maestro); T1 = HMAC(PRK, info || 0x01).
    const prk = createHmac('sha256', Buffer.alloc(32)).update(MAESTRO).digest();
    const esperada = createHmac('sha256', prk).update(Buffer.concat([Buffer.from('novutienda/pedidos/v1/tienda-a'), Buffer.from([1])])).digest('hex');
    expect(derivarClavePedidos(MAESTRO, 'tienda-a')).toBe(esperada);
    expect(esperada).toMatch(/^[0-9a-f]{64}$/);
  });
  it('es determinista, distinta por tenant y distinta del maestro; cambia si cambia el maestro', () => {
    const a = derivarClavePedidos(MAESTRO, 'tienda-a');
    expect(derivarClavePedidos(MAESTRO, 'tienda-a')).toBe(a);
    expect(derivarClavePedidos(MAESTRO, 'tienda-b')).not.toBe(a);
    expect(a).not.toBe(MAESTRO);
    expect(derivarClavePedidos('otro-maestro', 'tienda-a')).not.toBe(a);
  });
  it('rechaza un maestro o un tenant vacío', () => {
    expect(() => derivarClavePedidos('', 'tienda-a')).toThrow();
    expect(() => derivarClavePedidos(MAESTRO, '')).toThrow();
  });
});

describe('clavePedidosDeTenant', () => {
  it('derivada -> clave derivada; ausente o heredada -> el maestro; valor desconocido o sin maestro -> undefined (falla cerrado)', () => {
    expect(clavePedidosDeTenant('M', 'tienda-a', 'derivada')).toBe(derivarClavePedidos('M', 'tienda-a'));
    expect(clavePedidosDeTenant('M', 'tienda-a', undefined)).toBe('M');
    expect(clavePedidosDeTenant('M', 'tienda-a', 'heredada')).toBe('M');
    for (const raro of ['Derivada', '', null, 1, {}]) expect(clavePedidosDeTenant('M', 'tienda-a', raro)).toBeUndefined();
    expect(clavePedidosDeTenant('', 'tienda-a', 'derivada')).toBeUndefined();
  });
  it('una firma válida de la tienda A no vale para la tienda B (ni la del maestro para una derivada)', () => {
    const marca = '1700000000000';
    const cuerpo = '{"pedidoId":"p1"}';
    const ahoraMs = Number(marca);
    const claveA = clavePedidosDeTenant('M', 'tienda-a', 'derivada') as string;
    const claveB = clavePedidosDeTenant('M', 'tienda-b', 'derivada') as string;
    const firmaA = calcularFirma(claveA, marca, cuerpo);
    expect(verificarFirma({ secreto: claveA, marcaTiempo: marca, cuerpo, firma: firmaA, ahoraMs })).toEqual({ ok: true });
    expect(verificarFirma({ secreto: claveB, marcaTiempo: marca, cuerpo, firma: firmaA, ahoraMs })).toEqual({ ok: false, motivo: 'firma-invalida' });
    expect(verificarFirma({ secreto: claveA, marcaTiempo: marca, cuerpo, firma: calcularFirma('M', marca, cuerpo), ahoraMs })).toEqual({ ok: false, motivo: 'firma-invalida' });
  });
});

describe('documento del tenant: firmaPedidos y urlSitio', () => {
  const ok = () => ({ estado: 'activo', plan: 'base', modulos: {}, zonaHoraria: 'America/La_Paz', monedas: ['BOB', 'USD', 'ARS'] });
  it('el tipo y la lectura de «heredada»', () => {
    expect(esFirmaPedidos('derivada')).toBe(true);
    expect(esFirmaPedidos('heredada')).toBe(true);
    expect(esFirmaPedidos('x')).toBe(false);
    expect(firmaEsHeredada(undefined)).toBe(true);
    expect(firmaEsHeredada({})).toBe(true);
    expect(firmaEsHeredada({ firmaPedidos: 'heredada' })).toBe(true);
    expect(firmaEsHeredada({ firmaPedidos: 'raro' })).toBe(true);
    expect(firmaEsHeredada({ firmaPedidos: 'derivada' })).toBe(false);
  });
  it('validarTenant acepta los valores válidos y rechaza los inválidos', () => {
    expect(validarTenant(ok()).ok).toBe(true);
    expect(validarTenant({ ...ok(), firmaPedidos: 'derivada', urlSitio: 'https://tienda.ejemplo.test' }).ok).toBe(true);
    expect(validarTenant({ ...ok(), firmaPedidos: 'heredada' }).ok).toBe(true);
    expect(validarTenant({ ...ok(), firmaPedidos: 'otra' }).ok).toBe(false);
    for (const url of ['http://tienda.ejemplo.test', 'https://tienda.ejemplo.test/ruta', 'https://u@tienda.ejemplo.test', 'tienda.ejemplo.test', 5]) {
      expect(validarTenant({ ...ok(), urlSitio: url }).ok, String(url)).toBe(false);
    }
  });
});
