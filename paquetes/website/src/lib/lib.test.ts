import { describe, expect, it } from 'vitest';
import { almacenMemoria, borrarSeguro, guardarSeguro, leerSeguro, type AlmacenClaveValor } from './almacen.js';
import { agregar, cambiarCantidad, cantidadDe, CLAVE_CARRITO, leerCarrito, MAX_CANTIDAD, MAX_LINEAS, quitar, serializarCarrito, totalUnidades } from './carrito.js';
import { convertir, textoReferencia } from './convertidor.js';
import { formatearMonto, parsearMonto } from './dinero.js';
import { EVENTOS, emitir, escuchar } from './eventos.js';
import { detectarMercado, guardarMercado, leerMercado, mercadoAlCargar, mercadoDeDireccion, mercadoDePais, mercadoDeZonaHoraria, monedaDe } from './mercado.js';
import { alternarTema, guardarTema, leerTema, temaEfectivo } from './tema.js';
import { enlaceWhatsApp, mensajeConsulta } from './whatsapp.js';
import { configCliente } from './config-cliente.js';

const roto: AlmacenClaveValor = {
  getItem: () => { throw new Error('bloqueado'); },
  setItem: () => { throw new Error('bloqueado'); },
  removeItem: () => { throw new Error('bloqueado'); },
};

describe('dinero', () => {
  it('formatea centavos enteros por moneda', () => {
    expect(formatearMonto(12345, 'BOB')).toBe('Bs 123,45');
    expect(formatearMonto(1_234_500, 'BOB')).toBe('Bs 12.345');
    expect(formatearMonto(50_100_000, 'ARS')).toBe('$ 501.000');
    expect(formatearMonto(99, 'USD')).toBe('US$ 0,99');
    expect(formatearMonto(-500, 'USD')).toBe('-US$ 5');
    expect(() => formatearMonto(1.5, 'USD')).toThrow(RangeError);
  });
  it('interpreta lo que escribe una persona', () => {
    expect(parsearMonto('1.234,5')).toBe(1234.5);
    expect(parsearMonto('1234.5')).toBe(1234.5);
    expect(parsearMonto('1 234,50')).toBe(1234.5);
    expect(parsearMonto('12,5')).toBe(12.5);
    expect(parsearMonto('')).toBeNull();
    expect(parsearMonto('abc')).toBeNull();
    expect(parsearMonto('-5')).toBeNull();
    expect(parsearMonto('1e999')).toBeNull();
  });
});

describe('whatsapp', () => {
  it('arma el enlace de «Comprar»: una línea con el producto, sin guion', () => {
    const m = mensajeConsulta([{ id: 'tv-x', nombre: 'Televisor X', cantidad: 1 }]);
    expect(m).toBe('Hola, quiero comprar estos productos:\n1 x Televisor X (cód. tv-x)');
    expect(enlaceWhatsApp('59100000001', m)).toBe(`https://wa.me/59100000001?text=${encodeURIComponent(m)}`);
  });
  it('sin número válido no hay enlace (nunca uno roto)', () => {
    expect(enlaceWhatsApp(null, 'x')).toBeNull();
    expect(enlaceWhatsApp('', 'x')).toBeNull();
    expect(enlaceWhatsApp('12', 'x')).toBeNull();
    expect(enlaceWhatsApp('+59100000001', 'x')).toBeNull();
    expect(enlaceWhatsApp('5910000000a', 'x')).toBeNull();
  });
  it('acota el largo del mensaje y arma la consulta del carrito', () => {
    expect(enlaceWhatsApp('59100000001', 'a'.repeat(5000))!.length).toBeLessThan(1700);
    expect(mensajeConsulta([{ id: 'a-1', nombre: 'A', cantidad: 2 }])).toBe('Hola, quiero comprar estos productos:\n2 x A (cód. a-1)');
    expect(mensajeConsulta([{ id: 'a-1', nombre: 'A', cantidad: 2 }, { id: 'b-2', nombre: 'B', cantidad: 1 }])).toBe('Hola, quiero comprar estos productos:\n2 x A (cód. a-1)\n1 x B (cód. b-2)');
  });
});

describe('carrito: cantidad de un producto', () => {
  it('devuelve la cantidad resultante de agregar y cero si no está', () => {
    const a = { id: 'tv-1', nombre: 'TV' };
    expect(cantidadDe([], 'tv-1')).toBe(0);
    const c = agregar(agregar([], a), a);
    expect(cantidadDe(c, 'tv-1')).toBe(2);
    expect(cantidadDe(c, 'otro-1')).toBe(0);
  });
});

describe('carrito', () => {
  const a = { id: 'tv-1', nombre: 'TV' };
  it('agrega, suma, quita y cambia cantidades', () => {
    let c = agregar([], a);
    c = agregar(c, a, 2);
    expect(c).toEqual([{ id: 'tv-1', nombre: 'TV', cantidad: 3 }]);
    expect(totalUnidades(c)).toBe(3);
    c = cambiarCantidad(c, 'tv-1', -1);
    expect(c[0]?.cantidad).toBe(2);
    expect(cambiarCantidad(c, 'tv-1', -5)).toEqual([]);
    expect(cambiarCantidad(c, 'otro-1', 1)).toEqual(c);
    expect(quitar(c, 'tv-1')).toEqual([]);
  });
  it('limita cantidad y número de líneas', () => {
    expect(agregar(agregar([], a, 500), a, 500)[0]?.cantidad).toBe(MAX_CANTIDAD);
    let c = agregar([], a);
    for (let i = 0; i < MAX_LINEAS + 5; i += 1) c = agregar(c, { id: `p-${i + 10}`, nombre: 'P' });
    expect(c).toHaveLength(MAX_LINEAS);
  });
  it('no confía en lo guardado', () => {
    expect(leerCarrito(null)).toEqual([]);
    expect(leerCarrito('{no json')).toEqual([]);
    expect(leerCarrito('{"a":1}')).toEqual([]);
    const sucio = JSON.stringify([
      { id: 'ok-1', nombre: 'Bueno', cantidad: 3 },
      { id: 'ok-1', nombre: 'Repetido', cantidad: 1 },
      { id: '<script>', nombre: 'x', cantidad: 1 },
      { id: 'ok-2', nombre: '', cantidad: 1 },
      { id: 'ok-3', nombre: 'x', cantidad: 'mucho' },
      null,
      { id: 'ok-4', nombre: 'Enorme', cantidad: 9999 },
    ]);
    expect(leerCarrito(sucio)).toEqual([{ id: 'ok-1', nombre: 'Bueno', cantidad: 3 }, { id: 'ok-4', nombre: 'Enorme', cantidad: MAX_CANTIDAD }]);
    expect(leerCarrito(serializarCarrito(agregar([], a)))).toEqual([{ id: 'tv-1', nombre: 'TV', cantidad: 1 }]);
  });
});

describe('almacén, mercado y tema', () => {
  it('toleran un almacenamiento bloqueado', () => {
    expect(leerSeguro(roto, 'x')).toBeNull();
    expect(() => guardarSeguro(roto, 'x', '1')).not.toThrow();
    expect(() => borrarSeguro(roto, 'x')).not.toThrow();
    expect(leerSeguro(null, 'x')).toBeNull();
    expect(leerMercado(roto, ['BO'])).toBeNull();
  });
  it('recuerdan el mercado solo si está permitido', () => {
    const a = almacenMemoria();
    expect(leerMercado(a, ['BO', 'AR'])).toBeNull();
    guardarMercado(a, 'AR');
    expect(leerMercado(a, ['BO', 'AR'])).toBe('AR');
    expect(leerMercado(a, ['BO'])).toBeNull();
    a.setItem('cb.mercado', 'XX');
    expect(leerMercado(a, ['BO', 'AR'])).toBeNull();
    expect(monedaDe('BO')).toBe('BOB');
    expect(monedaDe('AR')).toBe('ARS');
  });
  it('la dirección ?pais= abre el sitio en ese país; un valor desconocido se ignora', () => {
    const ambos = ['BO', 'AR'] as const;
    expect(mercadoDeDireccion('?pais=ar', ambos)).toBe('AR');
    expect(mercadoDeDireccion('?pais=AR', ambos)).toBe('AR');
    expect(mercadoDeDireccion('?pais=bo&utm_source=wa', ambos)).toBe('BO');
    expect(mercadoDeDireccion('?utm_source=wa&pais=%20ar%20', ambos)).toBe('AR');
    expect(mercadoDeDireccion('', ambos)).toBeNull();
    expect(mercadoDeDireccion('?pais=', ambos)).toBeNull();
    expect(mercadoDeDireccion('?pais=cl', ambos)).toBeNull();
    expect(mercadoDeDireccion('?pais=<script>', ambos)).toBeNull();
    expect(mercadoDeDireccion('?pais=%E0%A4%A', ambos)).toBeNull();
    expect(mercadoDeDireccion('?pais=ar', ['BO'])).toBeNull();
  });
  it('al cargar: la dirección gana y queda recordada; sin ella, lo recordado; si no, el inicial', () => {
    const ambos = ['BO', 'AR'] as const;
    const a = almacenMemoria();
    expect(mercadoAlCargar(a, '', ambos, 'BO')).toBe('BO');
    expect(mercadoAlCargar(a, '?pais=ar', ambos, 'BO')).toBe('AR');
    expect(leerMercado(a, ambos)).toBe('AR');
    expect(mercadoAlCargar(a, '', ambos, 'BO')).toBe('AR');
    guardarMercado(a, 'BO');
    expect(mercadoAlCargar(a, '?pais=xx', ambos, 'AR')).toBe('BO');
    expect(mercadoAlCargar(roto, '?pais=ar', ambos, 'BO')).toBe('AR');
  });
  it('el tema sigue al dispositivo hasta que la persona elige', () => {
    const a = almacenMemoria();
    expect(temaEfectivo(leerTema(a), true)).toBe('oscuro');
    expect(temaEfectivo(leerTema(a), false)).toBe('claro');
    guardarTema(a, 'claro');
    expect(temaEfectivo(leerTema(a), true)).toBe('claro');
    expect(alternarTema('claro')).toBe('oscuro');
    expect(alternarTema('oscuro')).toBe('claro');
    a.setItem('cb.tema', 'sepia');
    expect(leerTema(a)).toBeNull();
  });
});

describe('convertidor', () => {
  const cot = {
    BO: { cotizacionId: 'a', par: 'BOB/USD', valor: 10, fecha: '2026-11-04', fuente: 'BCB', estado: 'vigente' as const },
    AR: { cotizacionId: 'b', par: 'ARS/USD', valor: 1000, fecha: '2026-11-04', fuente: 'BNA', estado: 'vigente' as const },
  };
  it('usa el dólar como pivote', () => {
    expect(convertir('USD', 2, cot)).toEqual({ USD: 2, BOB: 20, ARS: 2000 });
    expect(convertir('BOB', 50, cot)).toEqual({ USD: 5, BOB: 50, ARS: 5000 });
    expect(convertir('ARS', 3000, cot)).toEqual({ USD: 3, BOB: 30, ARS: 3000 });
  });
  it('sin cotización no inventa nada', () => {
    expect(convertir('USD', 2, { BO: cot.BO })).toEqual({ USD: 2, BOB: 20, ARS: null });
    expect(convertir('ARS', 3000, { BO: cot.BO })).toEqual({ USD: null, BOB: null, ARS: 3000 });
    expect(convertir('BOB', 5, {})).toEqual({ USD: null, BOB: 5, ARS: null });
    expect(textoReferencia(null)).toBe('');
    expect(textoReferencia(12.3456)).toMatch(/12[,.]35/);
  });
});

describe('eventos entre islas y configuración', () => {
  it('emite y escucha, y deja de escuchar', () => {
    const t = new EventTarget();
    const vistos: unknown[] = [];
    const parar = escuchar<number>(EVENTOS.carrito, (d) => vistos.push(d), t);
    emitir(EVENTOS.carrito, 1, t);
    parar();
    emitir(EVENTOS.carrito, 2, t);
    expect(vistos).toEqual([1]);
  });
  it('lee el bloque de configuración o falla con claridad', () => {
    expect(() => configCliente({ getElementById: () => null })).toThrow(/configuración/);
    const el = { textContent: '{"nombre":"X"}' } as HTMLElement;
    expect(configCliente({ getElementById: () => el }).nombre).toBe('X');
    // Queda en memoria: una segunda lectura no vuelve a tocar el documento.
    expect(configCliente({ getElementById: () => null }).nombre).toBe('X');
  });
});

describe('un solo carrito, «Mi pedido»', () => {
  it('hay una única clave de carrito y el mensaje no lleva montos ni «Total»', () => {
    expect(CLAVE_CARRITO).toBe('cb.carrito');
    const m = mensajeConsulta([{ id: 'a-1', nombre: 'A', cantidad: 2 }, { id: 'b-2', nombre: 'B', cantidad: 1 }]);
    expect(m).not.toMatch(/total|Bs|\$|US\$|\d+[.,]\d{2}/i);
  });
});

describe('mercado por IP (sin ventana de país)', () => {
  const ambos = ['BO', 'AR'] as const;
  it('lee el país de /pais.json solo si el sitio vende ahí', () => {
    expect(mercadoDePais({ pais: 'AR' }, ambos)).toBe('AR');
    expect(mercadoDePais({ pais: 'bo' }, ambos)).toBe('BO');
    expect(mercadoDePais({ pais: null }, ambos)).toBeNull();
    expect(mercadoDePais({ pais: 'CL' }, ambos)).toBeNull();
    expect(mercadoDePais({ pais: 'AR' }, ['BO'])).toBeNull();
    expect(mercadoDePais('AR', ambos)).toBeNull();
    expect(mercadoDePais(null, ambos)).toBeNull();
  });
  it('la zona horaria del equipo es el respaldo', () => {
    expect(mercadoDeZonaHoraria('America/Argentina/Buenos_Aires', ambos)).toBe('AR');
    expect(mercadoDeZonaHoraria('America/Argentina/Salta', ambos)).toBe('AR');
    expect(mercadoDeZonaHoraria('America/Buenos_Aires', ambos)).toBe('AR');
    expect(mercadoDeZonaHoraria('America/La_Paz', ambos)).toBe('BO');
    expect(mercadoDeZonaHoraria('America/Santiago', ambos)).toBeNull();
    expect(mercadoDeZonaHoraria(undefined, ambos)).toBeNull();
  });
  it('IP de Argentina → AR; de otro país → inicial; sin respuesta → zona horaria', async () => {
    const zona = (z: string | undefined) => () => z;
    expect(await detectarMercado({ leerPais: async () => ({ pais: 'AR' }), zonaHoraria: zona('America/La_Paz') }, ambos, 'BO')).toBe('AR');
    expect(await detectarMercado({ leerPais: async () => ({ pais: null }), zonaHoraria: zona('America/Argentina/Salta') }, ambos, 'BO')).toBe('BO');
    expect(await detectarMercado({ leerPais: async () => ({ pais: 'BO' }), zonaHoraria: zona(undefined) }, ambos, 'BO')).toBe('BO');
    const falla = async (): Promise<unknown> => { throw new Error('tiempo agotado'); };
    expect(await detectarMercado({ leerPais: falla, zonaHoraria: zona('America/Argentina/Cordoba') }, ambos, 'BO')).toBe('AR');
    expect(await detectarMercado({ leerPais: falla, zonaHoraria: zona('Europe/Madrid') }, ambos, 'BO')).toBe('BO');
  });
});
