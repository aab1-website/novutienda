import { ANCHOS_HELVETICA, ANCHOS_HELVETICA_BOLD } from './afm.js';
import type { LineaProforma, LogoPdf, MonedaProforma, Proforma } from './tipos.js';

/*
 * PDF de la cotización, armado a mano y sin dependencias. Función pura: la misma cotización y el mismo logo dan los mismos
 * bytes. Las coordenadas `y` de este archivo se miden desde el borde SUPERIOR de la hoja.
 */

const ANCHO_HOJA = 595;
const ALTO_HOJA = 842;
const IZQ = 40;
const DER = 555;
const TOPE = 40;
/** Límite inferior del contenido; debajo solo va el número de página. */
const FONDO = 792;

const NEGRO = '0 g';
const BLANCO = '1 g';
const GRIS_TEXTO = '0.38 g';

// ---- Texto ----

/** Caracteres de WinAnsi fuera de Latin-1 (bytes 128–159). */
const EXTRA_WINANSI: Readonly<Record<string, number>> = {
  '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142,
  '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159,
};

/** Texto como bytes WinAnsi (un carácter por byte, 0–255); lo que no existe pasa a «?». */
function winAnsi(texto: string): string {
  let salida = '';
  for (const c of texto.normalize('NFC')) {
    const cod = c.codePointAt(0) ?? 63;
    if ((cod >= 32 && cod <= 126) || (cod >= 160 && cod <= 255)) salida += c;
    else if (c === '\n' || c === '\r' || c === '\t') salida += ' ';
    else salida += String.fromCharCode(EXTRA_WINANSI[c] ?? 63);
  }
  return salida;
}

/** Cadena literal PDF en ASCII puro, a partir de bytes WinAnsi. */
const literal = (bytes: string): string =>
  `(${[...bytes]
    .map((c) => {
      const n = c.charCodeAt(0);
      if (c === '\\' || c === '(' || c === ')') return `\\${c}`;
      return n <= 126 ? c : `\\${n.toString(8).padStart(3, '0')}`;
    })
    .join('')})`;

interface Estilo {
  readonly negrita?: boolean;
  readonly cuerpo: number;
  readonly color?: string;
}

function anchoBytes(bytes: string, e: Estilo): number {
  const tabla = e.negrita === true ? ANCHOS_HELVETICA_BOLD : ANCHOS_HELVETICA;
  let suma = 0;
  for (let i = 0; i < bytes.length; i++) suma += tabla[bytes.charCodeAt(i) - 32] ?? 556;
  return (suma * e.cuerpo) / 1000;
}

/** Parte por palabras al ancho dado; una palabra más larga que la columna se corta. Devuelve bytes WinAnsi. */
function partir(texto: string, ancho: number, e: Estilo): string[] {
  const lineas: string[] = [];
  let actual = '';
  for (const palabra of winAnsi(texto).split(' ').filter((x) => x !== '')) {
    const junta = actual === '' ? palabra : `${actual} ${palabra}`;
    if (anchoBytes(junta, e) <= ancho) {
      actual = junta;
      continue;
    }
    if (actual !== '') lineas.push(actual);
    actual = '';
    for (const c of palabra) {
      if (actual !== '' && anchoBytes(actual + c, e) > ancho) {
        lineas.push(actual);
        actual = '';
      }
      actual += c;
    }
  }
  if (actual !== '') lineas.push(actual);
  return lineas;
}

// ---- Operadores de dibujo ----

const num = (n: number): string => String(Math.round(n * 100) / 100);

function escribir(bytes: string, x: number, y: number, e: Estilo): string {
  return `BT /F${e.negrita === true ? '2' : '1'} ${num(e.cuerpo)} Tf ${e.color ?? NEGRO} ${num(x)} ${num(ALTO_HOJA - y)} Td ${literal(bytes)} Tj ET`;
}

const texto = (t: string, x: number, y: number, e: Estilo): string => escribir(winAnsi(t), x, y, e);

/** Alineado a la derecha en `x`; si no entra en `ancho`, reduce el cuerpo (un importe nunca se parte ni se recorta). */
function aLaDerecha(t: string, x: number, y: number, e: Estilo, ancho: number): string {
  const bytes = winAnsi(t);
  const natural = anchoBytes(bytes, e);
  const ajustado = natural > ancho ? { ...e, cuerpo: Math.floor(((e.cuerpo * ancho) / natural) * 100) / 100 } : e;
  return escribir(bytes, x - anchoBytes(bytes, ajustado), y, ajustado);
}

const rectangulo = (x: number, y: number, ancho: number, alto: number, color: string): string =>
  `${color} ${num(x)} ${num(ALTO_HOJA - y - alto)} ${num(ancho)} ${num(alto)} re f`;

const linea = (x1: number, x2: number, y: number, color = '0.75 G', grosor = 0.6): string =>
  `${color} ${num(grosor)} w ${num(x1)} ${num(ALTO_HOJA - y)} m ${num(x2)} ${num(ALTO_HOJA - y)} l S`;

/** Trozo que no se corta entre páginas. */
interface Bloque {
  readonly alto: number;
  readonly dibujar: (y: number) => string[];
}

// ---- Formatos ----

const PREFIJO: Readonly<Record<MonedaProforma, string>> = { BOB: 'Bs', ARS: 'ARS', USD: 'USD' };
const NOMBRE_MONEDA: Readonly<Record<MonedaProforma, string>> = { BOB: 'Bolivianos (Bs)', ARS: 'Pesos argentinos (ARS)', USD: 'Dólares (USD)' };

const miles = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Centavos como «Bs 1.234,50» (el mismo formato en es-BO y es-AR). */
function importe(centavos: number, moneda: MonedaProforma): string {
  const abs = Math.abs(centavos);
  return `${centavos < 0 ? '-' : ''}${PREFIJO[moneda]} ${miles(Math.floor(abs / 100))},${String(abs % 100).padStart(2, '0')}`;
}

/** Puntos básicos como «5 %» o «7,25 %». */
const porcentaje = (bp: number): string => `${String(bp / 100).replace('.', ',')} %`;

/** aaaa-mm-dd → dd/mm/aaaa. */
const fechaCorta = (f: string | undefined): string => (f === undefined ? '-' : f.split('-').reverse().join('/'));

// ---- Secciones ----

/** Adorno geométrico gris en la esquina superior derecha. */
const adorno = (): string[] => [
  rectangulo(525, 0, 30, 14, '0.86 g'),
  rectangulo(555, 0, 40, 14, '0.55 g'),
  rectangulo(555, 14, 20, 12, '0.86 g'),
  rectangulo(575, 14, 20, 12, '0.72 g'),
];

/** Cabecera de la primera página. Devuelve la `y` donde termina. */
function cabecera(p: Proforma, logo: LogoPdf | null, ops: string[]): number {
  const ANCHO = 260;
  let y = TOPE;
  const n = p.negocio;
  const conLogo = logo !== null && logo.ancho > 0 && logo.alto > 0;
  if (conLogo) {
    const escala = Math.min(180 / logo.ancho, 70 / logo.alto);
    const w = logo.ancho * escala;
    const h = logo.alto * escala;
    ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(IZQ)} ${num(ALTO_HOJA - y - h)} cm /Logo Do Q`);
    y += h + 8;
  }
  const estiloNombre: Estilo = { negrita: true, cuerpo: conLogo ? 11 : 20 };
  for (const l of partir(n.nombre, ANCHO, estiloNombre)) {
    y += estiloNombre.cuerpo * 1.15;
    ops.push(escribir(l, IZQ, y, estiloNombre));
  }
  y += conLogo ? 2 : 4;
  const datos = [n.direccion, n.telefono !== undefined ? `Tel. ${n.telefono}` : undefined, n.nit !== undefined ? `NIT ${n.nit}` : undefined];
  const chico: Estilo = { cuerpo: 9, color: GRIS_TEXTO };
  for (const d of datos) {
    for (const l of partir(d ?? '', ANCHO, chico)) {
      y += 12;
      ops.push(escribir(l, IZQ, y, chico));
    }
  }
  ops.push(...adorno(), aLaDerecha(`Cotización #${String(p.numero)}`, DER, 68, { negrita: true, cuerpo: 22 }, 230));
  return Math.max(y, 76);
}

/** Datos del cliente y del ejecutivo en dos columnas, con las filas alineadas. */
function datos(p: Proforma, y: number, ops: string[]): number {
  type Campo = readonly [string, string | undefined];
  const izquierda: Campo[] = [['CLIENTE', p.cliente.nombre], ['TELÉFONO', p.cliente.telefono], ['CORREO', p.cliente.correo], ['FECHA DE COTIZACIÓN', fechaCorta(p.fecha)]];
  const derecha: Campo[] = [['EJECUTIVO COMERCIAL', p.ejecutivo.nombre], ['CELULAR EJECUTIVO', p.ejecutivo.celular], ['CORREO EJECUTIVO', p.ejecutivo.correo]];
  const valor: Estilo = { negrita: true, cuerpo: 10 };
  let arriba = y;
  izquierda.forEach((campo, i) => {
    let alto = 0;
    const columnas: readonly (readonly [Campo | undefined, number])[] = [[campo, IZQ], [derecha[i], 305]];
    for (const [c, x] of columnas) {
      if (c === undefined) continue;
      ops.push(texto(c[0], x, arriba + 8, { cuerpo: 7.5, color: GRIS_TEXTO }));
      const lineas = partir(c[1] === undefined || c[1] === '' ? '-' : c[1], 245, valor);
      lineas.forEach((l, j) => ops.push(escribir(l, x, arriba + 20 + j * 12, valor)));
      alto = Math.max(alto, 20 + lineas.length * 12);
    }
    arriba += alto;
  });
  return arriba;
}

interface Columna {
  readonly titulo: string;
  readonly x: number;
  readonly ancho: number;
  readonly derecha?: boolean;
  /** Reduce la letra (hasta `CUERPO_MINIMO`) antes de partir el valor: un código partido en dos no se puede copiar ni buscar. */
  readonly enUnaLinea?: boolean;
}

const COLUMNAS: readonly Columna[] = [
  { titulo: 'Ítem', x: 40, ancho: 28 },
  { titulo: 'Cantidad', x: 68, ancho: 44, derecha: true },
  { titulo: 'Unidad', x: 112, ancho: 44, enUnaLinea: true },
  { titulo: 'Cód. Prod.', x: 156, ancho: 92, enUnaLinea: true },
  { titulo: 'Descripción', x: 248, ancho: 127 },
  { titulo: 'P.U.', x: 375, ancho: 90, derecha: true },
  { titulo: 'Total', x: 465, ancho: 90, derecha: true },
];
const MARGEN_CELDA = 4;
const CELDA: Estilo = { cuerpo: 8 };
/** La letra más chica que admite una celda de `enUnaLinea`; un valor que ni así entra se parte como los demás. */
const CUERPO_MINIMO = 6;
const ALTO_LINEA = 10;
/** Tope de líneas por celda: una fila siempre cabe entera en una página. */
const MAX_LINEAS_CELDA = 60;

const cabeceraTabla: Bloque = {
  alto: 20,
  dibujar: (y) => {
    const e: Estilo = { negrita: true, cuerpo: 8, color: BLANCO };
    return [
      rectangulo(IZQ, y, DER - IZQ, 20, NEGRO),
      ...COLUMNAS.map((c) =>
        c.derecha === true ? aLaDerecha(c.titulo, c.x + c.ancho - MARGEN_CELDA, y + 13, e, c.ancho - 2 * MARGEN_CELDA) : texto(c.titulo, c.x + MARGEN_CELDA, y + 13, e),
      ),
    ];
  },
};

/** Estilo de un valor de `enUnaLinea`: el de la celda, o uno reducido si con él entra entero. */
function estiloEnUnaLinea(valor: string, ancho: number): Estilo {
  const natural = anchoBytes(winAnsi(valor), CELDA);
  if (natural <= ancho) return CELDA;
  const cuerpo = Math.floor(((CELDA.cuerpo * ancho) / natural) * 100) / 100;
  return cuerpo >= CUERPO_MINIMO ? { ...CELDA, cuerpo } : CELDA;
}

function fila(l: LineaProforma, i: number, moneda: MonedaProforma): Bloque {
  const valores = [String(i + 1), miles(l.cantidad), l.unidad, l.codigo ?? '-', l.nombre, importe(l.precioUnitario, moneda), importe(l.total, moneda)];
  const estilos = COLUMNAS.map((c, j) => (c.enUnaLinea === true ? estiloEnUnaLinea(valores[j] ?? '', c.ancho - 2 * MARGEN_CELDA) : CELDA));
  const celdas = COLUMNAS.map((c, j) => {
    const valor = valores[j] ?? '';
    if (c.derecha === true) return [valor];
    const lineas = partir(valor, c.ancho - 2 * MARGEN_CELDA, estilos[j] ?? CELDA);
    return lineas.length > MAX_LINEAS_CELDA ? [...lineas.slice(0, MAX_LINEAS_CELDA - 1), winAnsi('…')] : lineas;
  });
  const alto = Math.max(1, ...celdas.map((c) => c.length)) * ALTO_LINEA + 8;
  return {
    alto,
    dibujar: (y) => {
      const ops = i % 2 === 1 ? [rectangulo(IZQ, y, DER - IZQ, alto, '0.94 g')] : [];
      COLUMNAS.forEach((c, j) => {
        (celdas[j] ?? []).forEach((t, k) => {
          const base = y + 12 + k * ALTO_LINEA;
          ops.push(
            c.derecha === true ? aLaDerecha(t, c.x + c.ancho - MARGEN_CELDA, base, CELDA, c.ancho - 2 * MARGEN_CELDA) : escribir(t, c.x + MARGEN_CELDA, base, estilos[j] ?? CELDA),
          );
        });
      });
      ops.push(linea(IZQ, DER, y + alto, '0.85 G', 0.4));
      return ops;
    },
  };
}

/** Pares «etiqueta / valor» en una columna; el valor se parte a la derecha de la etiqueta. */
function pares(titulo: string, filas: readonly (readonly [string, string])[], ancho: number): Bloque {
  const etiqueta: Estilo = { cuerpo: 9, color: GRIS_TEXTO };
  const valor: Estilo = { negrita: true, cuerpo: 9 };
  const SANGRIA = 98;
  const partidas = filas.map(([e, v]) => [e, partir(v, ancho - SANGRIA, valor)] as const);
  return {
    alto: 20 + partidas.reduce((s, [, v]) => s + Math.max(1, v.length) * 12 + 2, 0),
    dibujar: (y) => {
      const ops = [texto(titulo, IZQ, y + 10, { negrita: true, cuerpo: 9.5 })];
      let base = y + 26;
      for (const [e, v] of partidas) {
        ops.push(texto(e, IZQ, base, etiqueta));
        v.forEach((l, j) => ops.push(escribir(l, IZQ + SANGRIA, base + j * 12, valor)));
        base += Math.max(1, v.length) * 12 + 2;
      }
      return ops;
    },
  };
}

/** Condiciones comerciales a la izquierda y totales a la derecha, como un solo bloque. */
function condicionesYTotales(p: Proforma): Bloque {
  const condiciones = pares(
    'CONDICIONES COMERCIALES',
    [['Oferta válida hasta', fechaCorta(p.validaHasta)], ['Fecha de entrega', fechaCorta(p.entrega?.fecha)], ['Lugar de entrega', p.entrega?.lugar ?? '-']],
    260,
  );
  const X = 320;
  const filas: (readonly [string, string])[] = [];
  const d = p.descuento;
  const conEnvio = p.envio !== undefined && p.envio > 0;
  const conDescuento = d !== undefined && d.monto > 0;
  if (conDescuento || conEnvio) filas.push(['Subtotal', importe(p.subtotal, p.moneda)]);
  if (conDescuento) filas.push([d.tipo === 'porcentaje' && d.bp !== undefined ? `Descuento (${porcentaje(d.bp)})` : 'Descuento', importe(-d.monto, p.moneda)]);
  if (conEnvio) filas.push(['Envío', importe(p.envio, p.moneda)]);
  const altoTotales = filas.length * 15 + 28;
  return {
    alto: Math.max(condiciones.alto, altoTotales),
    dibujar: (y) => {
      const ops = condiciones.dibujar(y);
      let base = y + 10;
      for (const [e, v] of filas) {
        ops.push(texto(e, X + 8, base, { cuerpo: 9 }), aLaDerecha(v, DER - 4, base, { cuerpo: 9 }, 120));
        base += 15;
      }
      const caja = base - 9;
      ops.push(
        rectangulo(X, caja, DER - X, 24, '0.9 g'),
        linea(X, DER, caja, '0 G', 1.2),
        texto('Total', X + 8, caja + 16, { negrita: true, cuerpo: 12 }),
        aLaDerecha(importe(p.total, p.moneda), DER - 4, caja + 16, { negrita: true, cuerpo: 12 }, 185),
      );
      return ops;
    },
  };
}

const cuentaDePago = (p: Proforma): Bloque =>
  pares(
    'CUENTA PARA EL PAGO',
    [['Titular', p.cuenta.titular], ['Banco', p.cuenta.banco], ['Número o alias', p.cuenta.numero], ['Moneda', NOMBRE_MONEDA[p.cuenta.moneda]]],
    DER - IZQ,
  );

function validez(p: Proforma): Bloque {
  const dias = `${String(p.validezDias)} ${p.validezDias === 1 ? 'día' : 'días'}`;
  const e: Estilo = { negrita: true, cuerpo: 10 };
  const lineas = partir(`Esta cotización es válida únicamente por ${dias} desde su emisión.`, DER - IZQ, e);
  return {
    alto: 10 + lineas.length * 13,
    dibujar: (y) => [linea(IZQ, DER, y), ...lineas.map((l, i) => escribir(l, IZQ, y + 17 + i * 13, e))],
  };
}

/** Reparte todo en páginas; cada página es la lista de sus operadores. */
function componer(p: Proforma, logo: LogoPdf | null): string[][] {
  let ops: string[] = [];
  const paginas = [ops];
  let y = datos(p, cabecera(p, logo, ops) + 18, ops) + 10;

  const nuevaPagina = (): void => {
    ops = [aLaDerecha(`Cotización #${String(p.numero)}`, DER, TOPE, { negrita: true, cuerpo: 10 }, 250)];
    paginas.push(ops);
    y = TOPE + 14;
  };
  const poner = (b: Bloque): void => {
    ops.push(...b.dibujar(y));
    y += b.alto;
  };

  p.lineas.forEach((l, i) => {
    const f = fila(l, i, p.moneda);
    if (i === 0) {
      if (y + cabeceraTabla.alto + f.alto > FONDO) nuevaPagina();
      poner(cabeceraTabla);
    } else if (y + f.alto > FONDO) {
      nuevaPagina();
      poner(cabeceraTabla);
    }
    poner(f);
  });

  for (const b of [condicionesYTotales(p), cuentaDePago(p), validez(p)]) {
    y += 14;
    if (y + b.alto > FONDO) nuevaPagina();
    poner(b);
  }

  if (paginas.length > 1) {
    paginas.forEach((pagina, i) => {
      pagina.push(aLaDerecha(`Página ${String(i + 1)} de ${String(paginas.length)}`, DER, 818, { cuerpo: 8, color: GRIS_TEXTO }, 200));
    });
  }
  return paginas;
}

// ---- Archivo ----

const aBytes = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

function fechaPdf(ms: number): string {
  const d = new Date(ms);
  const dos = (n: number): string => String(n).padStart(2, '0');
  return `D:${String(d.getUTCFullYear())}${dos(d.getUTCMonth() + 1)}${dos(d.getUTCDate())}${dos(d.getUTCHours())}${dos(d.getUTCMinutes())}${dos(d.getUTCSeconds())}Z`;
}

/** PDF de la cotización. */
export function generarPdfProforma(p: Proforma, logo: LogoPdf | null): Uint8Array {
  const paginas = componer(p, logo);
  const imagen = logo !== null && logo.ancho > 0 && logo.alto > 0 ? logo : null;

  // Objetos: 1 catálogo, 2 páginas, 3 y 4 fuentes, 5 información, [6 logo], luego (página, contenido) por cada página.
  const primera = imagen === null ? 6 : 7;
  const fuente = (nombre: string): string => `<< /Type /Font /Subtype /Type1 /BaseFont /${nombre} /Encoding /WinAnsiEncoding >>`;
  const objetos: (readonly Uint8Array[])[] = [
    [aBytes('<< /Type /Catalog /Pages 2 0 R >>')],
    [aBytes(`<< /Type /Pages /Kids [${paginas.map((_, i) => `${String(primera + i * 2)} 0 R`).join(' ')}] /Count ${String(paginas.length)} >>`)],
    [aBytes(fuente('Helvetica'))],
    [aBytes(fuente('Helvetica-Bold'))],
    [aBytes(`<< /Title ${literal(winAnsi(`Cotización ${String(p.numero)}`))} /CreationDate (${fechaPdf(p.emitidaEnMs)}) >>`)],
  ];
  if (imagen !== null) {
    objetos.push([
      aBytes(
        `<< /Type /XObject /Subtype /Image /Width ${String(imagen.ancho)} /Height ${String(imagen.alto)} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${String(imagen.jpeg.length)} >>\nstream\n`,
      ),
      imagen.jpeg,
      aBytes('\nendstream'),
    ]);
  }
  const recursos = `<< /Font << /F1 3 0 R /F2 4 0 R >>${imagen === null ? '' : ' /XObject << /Logo 6 0 R >>'} >>`;
  paginas.forEach((ops, i) => {
    const flujo = ops.join('\n');
    objetos.push(
      [aBytes(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(ANCHO_HOJA)} ${String(ALTO_HOJA)}] /Resources ${recursos} /Contents ${String(primera + i * 2 + 1)} 0 R >>`)],
      [aBytes(`<< /Length ${String(flujo.length)} >>\nstream\n${flujo}\nendstream`)],
    );
  });

  const trozos: Uint8Array[] = [];
  let largo = 0;
  const agregar = (b: Uint8Array): void => {
    trozos.push(b);
    largo += b.length;
  };
  // El comentario con bytes altos marca el archivo como binario.
  agregar(aBytes('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'));
  const desplazamientos = objetos.map((partes, i) => {
    const inicio = largo;
    agregar(aBytes(`${String(i + 1)} 0 obj\n`));
    partes.forEach(agregar);
    agregar(aBytes('\nendobj\n'));
    return inicio;
  });
  const inicioXref = largo;
  const total = String(objetos.length + 1);
  agregar(aBytes(`xref\n0 ${total}\n0000000000 65535 f \n${desplazamientos.map((d) => `${String(d).padStart(10, '0')} 00000 n \n`).join('')}`));
  agregar(aBytes(`trailer\n<< /Size ${total} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${String(inicioXref)}\n%%EOF\n`));

  const salida = new Uint8Array(largo);
  let pos = 0;
  for (const t of trozos) {
    salida.set(t, pos);
    pos += t.length;
  }
  return salida;
}
