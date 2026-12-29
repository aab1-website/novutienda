import { readFileSync } from 'node:fs';
import { generarPdfProforma, type LineaProforma, type LogoPdf, type Proforma } from '@novutienda/proformas';
import { describe, expect, it } from 'vitest';

/** Las tablas AFM no son parte de la entrada pública del paquete: se leen como datos para medir los textos. */
const FUENTE_AFM = readFileSync(new URL('../../paquetes/proformas/src/afm.ts', import.meta.url), 'utf8');
const tablaAfm = (nombre: string): number[] => (new RegExp(`${nombre}:[^=]*= \\[([^\\]]*)\\]`).exec(FUENTE_AFM)?.[1] ?? '').split(',').filter((x) => x.trim() !== '').map(Number);
const ANCHOS_HELVETICA = tablaAfm('ANCHOS_HELVETICA');
const ANCHOS_HELVETICA_BOLD = tablaAfm('ANCHOS_HELVETICA_BOLD');

const MAXIMO = 100_000_000_000;

const lineaDe = (i: number, extra: Partial<LineaProforma> = {}): LineaProforma => ({
  productoId: `p${String(i)}`, codigo: `COD-${String(i)}`, nombre: `Producto ficticio ${String(i)}`, unidad: 'Unidad', cantidad: 2, precioUnitario: 1050, total: 2100, ...extra,
});

const proforma = (cambios: Partial<Proforma> = {}, lineas = 1): Proforma => ({
  proformaId: '00000000-0000-4000-8000-000000000000', tenantId: 'comercio-ficticio', numero: 7, fecha: '2030-01-05', emitidaEnMs: Date.UTC(2030, 0, 5, 14, 30, 9),
  validezDias: 15, validaHasta: '2030-01-20', mercado: 'bo', moneda: 'BOB', cotizacion: null,
  lineas: Array.from({ length: lineas }, (_, i) => lineaDe(i + 1)), subtotal: 123450, total: 123450,
  cliente: { nombre: 'Cliente Inventado' }, ejecutivo: { nombre: 'Ejecutiva Inventada' },
  negocio: { nombre: 'Comercio de Ejemplo', direccion: 'Calle Falsa 123', telefono: '000 0000', nit: '000000' },
  cuenta: { id: 'c1', titular: 'Titular Ficticio', banco: 'Banco Imaginario', numero: 'alias.ficticio', moneda: 'BOB' },
  emisor: { uid: 'u1', rol: 'adm' },
  ...cambios,
});

const LOGO: LogoPdf = { jpeg: Uint8Array.from([0xff, 0xd8, 0, 1, 2, 250, 0xff, 0xd9]), ancho: 400, alto: 100 };

const latin = (b: Uint8Array): string => Buffer.from(b).toString('latin1');

/** Bytes 128–159 de WinAnsi, para reconstruir el texto. */
const WINANSI = new TextDecoder('windows-1252');

interface Escrito { texto: string; x: number; y: number; ancho: number }

/** Textos de cada página, con su posición y su ancho según las métricas AFM. */
function paginasDe(pdf: Uint8Array): Escrito[][] {
  const flujos = [...latin(pdf).matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)];
  return flujos.map((m) => {
    const flujo = m[2] ?? '';
    expect(flujo.length).toBe(Number(m[1]));
    return [...flujo.matchAll(/^BT \/F([12]) ([\d.]+) Tf [\d.]+ g ([\d.-]+) ([\d.-]+) Td \(((?:\\.|[^\\()])*)\) Tj ET$/gm)].map((t) => {
      const bytes = Buffer.from((t[5] ?? '').replace(/\\([0-7]{3}|.)/g, (_, c: string) => (c.length === 3 ? String.fromCharCode(parseInt(c, 8)) : c)), 'latin1');
      const tabla = t[1] === '2' ? ANCHOS_HELVETICA_BOLD : ANCHOS_HELVETICA;
      const ancho = (bytes.reduce((s, b) => s + (tabla[b - 32] ?? 0), 0) * Number(t[2])) / 1000;
      return { texto: WINANSI.decode(bytes), x: Number(t[3]), y: Number(t[4]), ancho };
    });
  });
}

const textos = (pdf: Uint8Array): string[] => paginasDe(pdf).flat().map((e) => e.texto);

/** Nada se sale de los márgenes ni se pisa con otro texto de la misma línea base. */
function sinDesbordes(pdf: Uint8Array): void {
  for (const pagina of paginasDe(pdf)) {
    for (const e of pagina) {
      expect(e.x, e.texto).toBeGreaterThanOrEqual(39.9);
      expect(e.x + e.ancho, e.texto).toBeLessThanOrEqual(555.1);
      expect(e.y, e.texto).toBeGreaterThan(20);
    }
    for (const a of pagina) {
      for (const b of pagina) {
        if (a === b || a.y !== b.y || a.x > b.x) continue;
        expect(a.x + a.ancho, `${a.texto} | ${b.texto}`).toBeLessThanOrEqual(b.x + 0.05);
      }
    }
  }
}

function xrefCorrecto(pdf: Uint8Array): void {
  const s = latin(pdf);
  expect(s.startsWith('%PDF-1.4\n')).toBe(true);
  expect(s.endsWith('%%EOF\n')).toBe(true);
  const inicio = Number(/startxref\n(\d+)\n/.exec(s)?.[1]);
  expect(s.slice(inicio, inicio + 5)).toBe('xref\n');
  const total = Number(/^xref\n0 (\d+)\n/.exec(s.slice(inicio))?.[1]);
  const offsets = [...s.slice(inicio).matchAll(/(\d{10}) 00000 n \n/g)].map((m) => Number(m[1]));
  expect(offsets).toHaveLength(total - 1);
  offsets.forEach((o, i) => {
    const marca = `${String(i + 1)} 0 obj\n`;
    expect(s.slice(o, o + marca.length)).toBe(marca);
  });
}

describe('PDF de la cotización: estructura', () => {
  it('las tablas de anchos cubren los códigos 32 a 255', () => {
    expect(ANCHOS_HELVETICA).toHaveLength(224);
    expect(ANCHOS_HELVETICA_BOLD).toHaveLength(224);
  });

  it('es A4, con las dos fuentes, información sin datos del cliente y xref exacto', () => {
    const pdf = generarPdfProforma(proforma(), null);
    xrefCorrecto(pdf);
    const s = latin(pdf);
    expect(s).toContain('/MediaBox [0 0 595 842]');
    expect(s).toContain('/BaseFont /Helvetica /Encoding /WinAnsiEncoding');
    expect(s).toContain('/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding');
    expect(s).toContain('<< /Title (Cotizaci\\363n 7) /CreationDate (D:20300105143009Z) >>');
    expect(s).not.toContain('/XObject');
  });

  it('es determinista', () => {
    const p = proforma({}, 30);
    expect(generarPdfProforma(p, LOGO)).toEqual(generarPdfProforma(p, LOGO));
  });

  it('incrusta el JPEG tal cual, sin deformarlo, y mantiene el xref en bytes', () => {
    const pdf = generarPdfProforma(proforma(), LOGO);
    xrefCorrecto(pdf);
    const s = latin(pdf);
    expect(s).toContain('/Width 400 /Height 100 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length 8');
    expect(s).toContain(latin(LOGO.jpeg));
    expect(s).toMatch(/q 180 0 0 45 40 [\d.]+ cm \/Logo Do Q/);
    sinDesbordes(pdf);
  });
});

describe('PDF de la cotización: contenido', () => {
  it('muestra los datos, con «-» en lo ausente y solo el Total si no hay descuento ni envío', () => {
    const t = textos(generarPdfProforma(proforma(), null));
    for (const esperado of ['Cotización #7', 'Comercio de Ejemplo', 'Tel. 000 0000', 'NIT 000000', 'Cliente Inventado', '05/01/2030', '20/01/2030', 'CUENTA PARA EL PAGO', 'Bolivianos (Bs)', 'Bs 1.234,50']) {
      expect(t).toContain(esperado);
    }
    expect(t.filter((x) => x === '-')).toHaveLength(6);
    expect(t).not.toContain('Subtotal');
    expect(t).not.toContain('Envío');
    expect(t.join(' ')).not.toContain('Descuento');
    expect(t.join(' ')).not.toContain('Página');
    expect(t).toContain('Esta cotización es válida únicamente por 15 días desde su emisión.');
  });

  it('muestra descuento en porcentaje y envío, en pesos argentinos y sin el tipo de cambio', () => {
    const p = proforma({ moneda: 'ARS', subtotal: 100000, descuento: { tipo: 'porcentaje', bp: 500, monto: 5000 }, envio: 2500, total: 97500 });
    const t = textos(generarPdfProforma(p, null));
    for (const esperado of ['Subtotal', 'ARS 1.000,00', 'Descuento (5 %)', '-ARS 50,00', 'Envío', 'ARS 25,00', 'ARS 975,00']) expect(t).toContain(esperado);
    expect(t.join(' ')).not.toMatch(/tipo de cambio/i);
  });

  it('un descuento en monto no lleva porcentaje', () => {
    const t = textos(generarPdfProforma(proforma({ descuento: { tipo: 'monto', monto: 450 } }), null));
    expect(t).toContain('Descuento');
    expect(t).toContain('-Bs 4,50');
    expect(t).not.toContain('Envío');
  });

  it('usa el singular para un día', () => {
    expect(textos(generarPdfProforma(proforma({ validezDias: 1 }), null))).toContain('Esta cotización es válida únicamente por 1 día desde su emisión.');
  });

  it('conserva acentos, ñ y los signos de WinAnsi; lo demás pasa a «?»', () => {
    const nombre = 'Señor Ñandú Güemes € “a” ‘b’ – — … •';
    const t = textos(generarPdfProforma(proforma({ cliente: { nombre } }), null));
    expect(t).toContain(nombre);
    expect(textos(generarPdfProforma(proforma({ cliente: { nombre: 'Ω 漢 😀 a\u0007b' } }), null))).toContain('? ? ? a?b');
  });

  it('escapa paréntesis y barra invertida: un texto no puede inyectar operadores', () => {
    const nombre = 'x) Tj ET 1 0 0 rg (y \\) \\';
    const pdf = generarPdfProforma(proforma({ cliente: { nombre } }), null);
    expect(textos(pdf)).toContain(nombre);
    expect(latin(pdf)).toContain('(x\\) Tj ET 1 0 0 rg \\(y \\\\\\) \\\\) Tj ET');
    expect(latin(pdf)).not.toMatch(/(?<!\\)\) Tj ET 1 0 0 rg/);
    expect(paginasDe(pdf).flat()).toHaveLength(paginasDe(generarPdfProforma(proforma(), null)).flat().length);
  });
});

describe('PDF de la cotización: páginas y desbordes', () => {
  it.each([1, 30, 50])('con %i líneas no pierde ni corta filas y repite la cabecera', (n) => {
    const pdf = generarPdfProforma(proforma({}, n), LOGO);
    xrefCorrecto(pdf);
    sinDesbordes(pdf);
    const paginas = paginasDe(pdf);
    if (n === 1) expect(paginas).toHaveLength(1);
    else expect(paginas.length).toBeGreaterThan(1);
    expect(latin(pdf)).toContain(`/Count ${String(paginas.length)} >>`);
    const todos = paginas.flat().map((e) => e.texto);
    for (let i = 1; i <= n; i++) expect(todos.filter((x) => x === `COD-${String(i)}`)).toHaveLength(1);
    paginas.forEach((pagina, i) => {
      const t = pagina.map((e) => e.texto);
      if (t.some((x) => x.startsWith('COD-'))) expect(t.filter((x) => x === 'Descripción')).toHaveLength(1);
      if (paginas.length > 1) expect(t).toContain(`Página ${String(i + 1)} de ${String(paginas.length)}`);
      for (const e of pagina) if (!e.texto.startsWith('Página ')) expect(e.y).toBeGreaterThanOrEqual(842 - 792);
    });
  });

  it('los bloques finales nunca se parten entre páginas', () => {
    for (let n = 1; n <= 50; n++) {
      const paginas = paginasDe(generarPdfProforma(proforma({}, n), null)).map((p) => p.map((e) => e.texto));
      const paginaDe = (t: string): number => paginas.findIndex((p) => p.includes(t));
      expect(paginaDe('CONDICIONES COMERCIALES'), String(n)).toBe(paginaDe('Lugar de entrega'));
      expect(paginaDe('CUENTA PARA EL PAGO'), String(n)).toBe(paginaDe('Moneda'));
      expect(paginaDe('CUENTA PARA EL PAGO'), String(n)).toBe(paginaDe('Titular'));
    }
  });

  it('aguanta los textos y los importes en su largo máximo sin salirse de su columna', () => {
    const larga = 'X'.repeat(300);
    const p = proforma({
      numero: 999_999_999,
      moneda: 'ARS',
      cliente: { nombre: 'W'.repeat(120), telefono: '+'.concat('9'.repeat(29)), correo: `${'m'.repeat(64)}@${'m'.repeat(180)}.com` },
      ejecutivo: { nombre: 'Nombre muy largo '.repeat(7), correo: `${'w'.repeat(60)}@ejemplo.test` },
      entrega: { fecha: '2030-02-01', lugar: 'M'.repeat(200) },
      negocio: { nombre: 'M'.repeat(120), direccion: 'Avenida inventada '.repeat(12) },
      cuenta: { id: 'c1', titular: 'W'.repeat(120), banco: 'W'.repeat(80), numero: '9'.repeat(40), moneda: 'ARS' },
      lineas: [lineaDe(1, { nombre: larga, codigo: larga.slice(0, 80), unidad: 'Metro cuadrado instalado', cantidad: 100_000, precioUnitario: MAXIMO, total: MAXIMO })],
      subtotal: MAXIMO, descuento: { tipo: 'porcentaje', bp: 9999, monto: MAXIMO }, envio: MAXIMO, total: MAXIMO,
    });
    const pdf = generarPdfProforma(p, LOGO);
    xrefCorrecto(pdf);
    sinDesbordes(pdf);
    const t = textos(pdf);
    expect(t.filter((x) => x === 'ARS 1.000.000.000,00').length).toBeGreaterThanOrEqual(5);
    expect(t).toContain('100.000');
    expect(t).toContain('Descuento (99,99 %)');
  });

  it.each(['MODELO-12ABCDE-XYZ11', 'WWWWWWWWWWWWW', 'AB-1'])('el código %s sale entero en una sola línea, dentro de su columna', (codigo) => {
    const pdf = generarPdfProforma(proforma({ lineas: [lineaDe(1, { codigo })] }), null);
    sinDesbordes(pdf);
    expect(textos(pdf)).toContain(codigo);
  });

  it.each(['Kilogramos', 'Suscripción', 'Centímetro'])('la unidad «%s» no se corta', (unidad) => {
    const pdf = generarPdfProforma(proforma({ lineas: [lineaDe(1, { unidad })] }), null);
    sinDesbordes(pdf);
    expect(textos(pdf)).toContain(unidad);
  });

  it('un código que no entra ni con la letra mínima se parte sin perder caracteres', () => {
    const codigo = 'ABCDEFGHIJ'.repeat(5);
    const pdf = generarPdfProforma(proforma({ lineas: [lineaDe(1, { codigo })] }), null);
    sinDesbordes(pdf);
    expect(textos(pdf)).not.toContain(codigo);
    expect(textos(pdf).join('')).toContain(codigo);
  });

  it('una descripción desmesurada se recorta y la fila sigue cabiendo en una página', () => {
    const pdf = generarPdfProforma(proforma({ lineas: [lineaDe(1, { nombre: 'palabra '.repeat(2000) })] }), null);
    sinDesbordes(pdf);
    expect(textos(pdf)).toContain('…');
    for (const e of paginasDe(pdf).flat()) expect(e.y).toBeGreaterThan(20);
  });
});

describe('dólares y precio cambiado', () => {
  it('muestra los importes en USD y la moneda de la cuenta, sin desbordes con el importe máximo', () => {
    const pdf = generarPdfProforma(proforma({ moneda: 'USD', lineas: [lineaDe(1, { precioUnitario: MAXIMO, total: MAXIMO })], subtotal: MAXIMO, total: MAXIMO }), null);
    expect(textos(pdf)).toEqual(expect.arrayContaining(['USD 1.000.000.000,00', 'Bolivianos (Bs)']));
    sinDesbordes(pdf);
    expect(textos(generarPdfProforma(proforma({ cuenta: { id: 'c', titular: 'T', banco: 'B', numero: '1', moneda: 'USD' } }), null))).toContain('Dólares (USD)');
  });
  it('el cliente ve solo el precio nuevo: el PDF es idéntico con o sin precio de lista', () => {
    const con = generarPdfProforma(proforma({ lineas: [lineaDe(1, { precioLista: 99_999 })] }), null);
    expect(latin(con)).toBe(latin(generarPdfProforma(proforma({ lineas: [lineaDe(1)] }), null)));
  });
});
