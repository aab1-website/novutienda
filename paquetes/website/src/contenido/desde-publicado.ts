/**
 * Mapeo puro `Publicado` (respuesta firmada de `GET /api/sitio/v1/publicado`) + datos del negocio + entorno → `Contenido`.
 * No importa otros módulos: lee la respuesta como `unknown` y la valida. El resultado pasa por `validarContenido`; si algo
 * falla, el error lista campos y motivos, nunca valores (el contenido es del comercio y el log es público).
 */
import { LIMITES_TEXTOS_SITIO, MAX_CATEGORIAS_SITIO, esIdProductoSitio, leerCausasFallaSitio, type CausaFallaSitio } from '@novutienda/nucleo';
import {
  IDS_PLANTILLA, LIMITES_SITIO,
  type Bloque, type Categoria, type ConfigAppCheck, type Contenido, type Foto, type IdIcono, type IdPlantilla,
  type Producto, type Seccion,
} from './tipos.js';
import { logoDesdePublicado } from './logo-subido.js';
import { LARGO_MAXIMO_ENLACE, urlEnlaceSegura, validarContenido, validarNegocio } from './validar.js';

export interface EntornoSitio {
  /** Origen público del sitio (https://…). */
  readonly origen: string;
  /** Origen público de los medios (https://host, sin ruta): para la CSP y para validar las url. */
  readonly origenMedios: string;
  /** Base completa de los medios, con ruta (https://host/bucket); de ella cuelgan las rutas de las versiones. Ausente = `origenMedios`. */
  readonly baseMedios?: string;
  readonly appCheck: ConfigAppCheck | null;
  readonly recaptchaSiteKey: string | null;
  /** Por id de producto, de `/api/disponibilidad`; ausente = no disponible. */
  readonly disponibilidad: Readonly<Record<string, boolean>>;
}

export class ErrorContenidoPublicado extends Error {
  constructor(readonly errores: readonly string[], readonly causas: readonly CausaFallaSitio[] = []) {
    super(`Contenido publicado inválido:\n - ${errores.join('\n - ')}`);
    this.name = 'ErrorContenidoPublicado';
  }
}

/** Lee `prefijo[n]` al comienzo de la ruta (sin expresiones regulares); devuelve el índice y lo que sigue al corchete. */
function indiceDe(ruta: string, prefijo: string): { readonly i: number; readonly resto: string } | null {
  if (!ruta.startsWith(`${prefijo}[`)) return null;
  const cierre = ruta.indexOf(']', prefijo.length + 1);
  if (cierre < 0) return null;
  const dig = ruta.slice(prefijo.length + 1, cierre);
  if (dig.length === 0 || dig.length > 6) return null;
  for (let k = 0; k < dig.length; k += 1) {
    const c = dig.charCodeAt(k);
    if (c < 48 || c > 57) return null;
  }
  return { i: Number(dig), resto: ruta.slice(cierre + 1) };
}

/**
 * Causas saneadas (solo códigos, id de producto y mercado) a partir de los errores de `validarContenido`, cuyas rutas
 * indexan el candidato: `productos[i].precioUsd.XX`, `categorias[i].id`, `categorias` (tope); lo demás es `contenido_invalido`.
 */
function causasDe(errores: readonly string[], productos: unknown, categorias: unknown): CausaFallaSitio[] {
  const prods = Array.isArray(productos) ? productos : [];
  const cats = Array.isArray(categorias) ? categorias : [];
  const causas: CausaFallaSitio[] = [];
  const vistas = new Set<string>();
  const agregar = (c: CausaFallaSitio): void => {
    const clave = `${c.codigo}|${c.productoId ?? ''}|${c.mercado ?? ''}`;
    if (vistas.has(clave)) return;
    vistas.add(clave);
    causas.push(c);
  };
  for (const e of errores) {
    const corte = e.indexOf(': ');
    const ruta = corte < 0 ? e : e.slice(0, corte);
    const p = indiceDe(ruta, 'productos');
    if (p !== null && p.resto.startsWith('.precioUsd.') && p.resto.length === '.precioUsd.'.length + 2) {
      const mercado = p.resto.slice(-2);
      const id = esObj(prods[p.i]) ? (prods[p.i] as Obj)['id'] : undefined;
      agregar({ codigo: 'precio_fuera_de_tope', ...(esIdProductoSitio(id) ? { productoId: id } : {}), mercado });
      continue;
    }
    const c = indiceDe(ruta, 'categorias');
    if (c !== null && c.resto === '.id') {
      const cat = esObj(cats[c.i]) ? (cats[c.i] as Obj)['id'] : undefined;
      const prod = prods.find((x) => esObj(x) && x['categoria'] === cat && cat !== undefined) as Obj | undefined;
      agregar({ codigo: 'categoria_invalida', ...(esIdProductoSitio(prod?.['id']) ? { productoId: prod?.['id'] as string } : {}) });
      continue;
    }
    if (ruta === 'categorias') { agregar({ codigo: 'demasiadas_categorias' }); continue; }
    agregar({ codigo: 'contenido_invalido' });
  }
  // La validación del núcleo descarta lo mal formado y aplica el tope; el mercado se comprueba allí.
  return leerCausasFallaSitio(causas);
}

type Obj = Readonly<Record<string, unknown>>;
const esObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const lista = (x: unknown): readonly unknown[] => (Array.isArray(x) ? x : []);
const cadena = (x: unknown): string => (typeof x === 'string' ? x : '');

interface VersionMedio { readonly clase: string; readonly lado: number; readonly formato: string; readonly ruta: string }

/** Ruta relativa de un medio: sin espacios, comas ni `..` (se interpola en URL y en `srcset`). */
const RE_RUTA_MEDIO = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,300}$/;
const RE_CLAVE_PRODUCTO = /^producto__[a-z0-9][a-z0-9-]{1,59}$/;
const RE_ID_SECCION = /^[a-z0-9][a-z0-9-]{0,79}$/;
const rutaMedioValida = (r: string): boolean => RE_RUTA_MEDIO.test(r) && !r.includes('..');

function versionesDe(medio: Obj): VersionMedio[] {
  return lista(medio['versiones']).filter(esObj).flatMap((v) =>
    typeof v['clase'] === 'string' && typeof v['lado'] === 'number' && typeof v['formato'] === 'string' && typeof v['ruta'] === 'string' && rutaMedioValida(v['ruta'])
      ? [{ clase: v['clase'], lado: v['lado'], formato: v['formato'], ruta: v['ruta'] }]
      : []);
}

/** La versión más cercana a 960 px (mismo criterio que la API de NovuChat). */
const masCercana = (vs: readonly VersionMedio[]): VersionMedio | undefined =>
  [...vs].sort((a, b) => Math.abs(a.lado - 960) - Math.abs(b.lado - 960))[0];

/** Regla única de enlace admitido: corto y seguro según la lista blanca (la misma que exige `validarContenido`). */
export const enlaceAdmitido = (url: string, permitidos: readonly string[]): boolean =>
  url.length <= LARGO_MAXIMO_ENLACE && urlEnlaceSegura(url, permitidos);

/** Cómo tratar el `enlace` de una foto (solo carruseles): lista blanca y recolector de advertencias (rutas, nunca valores). */
interface ContextoEnlace {
  readonly permitidos: readonly string[];
  readonly advertencias: string[] | undefined;
  /** Ruta del campo para la advertencia, p. ej. `documentos.carrusel__x.items[2].enlace`. */
  readonly ruta: (indice: number) => string;
}

function foto(medio: Obj, base: string, enlaceCtx?: ContextoEnlace, indice = 0): Foto | undefined {
  const webp = versionesDe(medio).filter((v) => v.clase === 'imagen' && v.formato === 'webp');
  const principal = masCercana(webp);
  if (principal === undefined) return undefined;
  const porAncho = new Map<number, VersionMedio>();
  for (const v of webp) if (!porAncho.has(v.lado)) porAncho.set(v.lado, v);
  const versiones = [...porAncho.values()].sort((a, b) => a.lado - b.lado).slice(0, 6).map((v) => ({ url: `${base}/${v.ruta}`, ancho: v.lado }));
  let enlace = enlaceCtx === undefined ? '' : cadena(medio['enlace']).trim();
  // La consola guarda cualquier https de hasta 2000 caracteres; el sitio solo acepta lo seguro y corto. Lo demás se descarta
  // (la foto queda sin enlace) y se advierte con la ruta del campo, nunca con el valor.
  if (enlaceCtx !== undefined && enlace !== '' && !enlaceAdmitido(enlace, enlaceCtx.permitidos)) {
    enlaceCtx.advertencias?.push(`${enlaceCtx.ruta(indice)}: enlace descartado (fuera de la lista blanca o demasiado largo)`);
    enlace = '';
  }
  return { url: `${base}/${principal.ruta}`, alt: cadena(medio['alt']), ...(enlace === '' ? {} : { enlace }), versiones };
}

function video(medio: Obj, base: string): Producto['video'] {
  const vs = versionesDe(medio);
  const v = masCercana(vs.filter((x) => x.clase === 'video'));
  const p = masCercana(vs.filter((x) => x.clase === 'poster'));
  return v === undefined || p === undefined ? null : { url: `${base}/${v.ruta}`, poster: `${base}/${p.ruta}`, titulo: cadena(medio['alt']) };
}

/** Fotos (no videos) de una lista de medios, hasta `tope`. Con `enlaceCtx` (carruseles) se conserva el enlace permitido. */
function fotosDe(medios: unknown, base: string, tope: number, enlaceCtx?: ContextoEnlace): Foto[] {
  const fotos: Foto[] = [];
  for (const [i, m] of lista(medios).entries()) {
    if (fotos.length >= tope) break;
    if (!esObj(m) || m['tipo'] === 'video') continue;
    const f = foto(m, base, enlaceCtx, i);
    if (f !== undefined) fotos.push(f);
  }
  return fotos;
}

/** Tabla genérica palabra clave → ícono (D4). Sin coincidencia: `cuadricula`. */
const ICONOS_POR_PALABRA: readonly (readonly [IdIcono, readonly string[]])[] = [
  ['parlante', ['parlante', 'audio', 'sonido', 'bocina']],
  ['microondas', ['microondas', 'horno']],
  ['televisor', ['televisor', 'tv', 'television', 'pantalla']],
  ['lavadora', ['lavadora', 'lavarropas', 'secadora']],
  ['aire', ['aire', 'climatizador', 'ventilador', 'acondicionado']],
  ['congelador', ['congelador', 'freezer']],
  ['heladera', ['heladera', 'refrigerador', 'nevera', 'frigobar']],
];

export function iconoDeCategoria(id: string): IdIcono {
  const partes = id.toLowerCase().split('-');
  const hallado = ICONOS_POR_PALABRA.find(([, palabras]) => partes.some((p) => palabras.some((w) => p.startsWith(w))));
  return hallado?.[0] ?? 'cuadricula';
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Nombre sin tildes ni mayúsculas, para ordenar. */
function claveNombre(n: string): string {
  return n.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function nombreDeCategoria(id: string): string {
  const t = id.replace(/-+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Viñetas de la ficha: se recortan, se descartan las vacías o demasiado largas (con aviso) y se corta en 8. Sin ninguna, la clave no existe. */
function caracteristicasDe(x: unknown, ruta: string, advertencias: string[] | undefined): { caracteristicas?: string[] } {
  const { caracteristicas: tope, caracteristica: largo } = LIMITES_TEXTOS_SITIO;
  const ok: string[] = [];
  for (const [i, t] of lista(x).entries()) {
    const v = cadena(t).trim();
    if (v === '' || v.length > largo) { advertencias?.push(`${ruta}[${i}]: viñeta descartada (vacía o demasiado larga)`); continue; }
    if (ok.length >= tope) { advertencias?.push(`${ruta}[${i}]: viñeta descartada (tope de ${tope})`); continue; }
    ok.push(v);
  }
  return ok.length === 0 ? {} : { caracteristicas: ok };
}

const TITULO_MAXIMO = 120;
const PARRAFO_MAXIMO = 3000;
const PARRAFOS_MAXIMO = 20;

/** Título opcional de un bloque: ausente o '' = sin título; con solo espacios o demasiado largo se quita con aviso (el bloque se conserva). */
function tituloDe(b: Obj, ruta: string, advertencias: string[] | undefined): { titulo?: string } {
  const t = cadena(b['titulo']);
  if (t === '') return {};
  if (t.trim() === '' || t.length > TITULO_MAXIMO) { advertencias?.push(`${ruta}.titulo: título descartado (vacío o demasiado largo)`); return {}; }
  return { titulo: t };
}

function bloque(b: Obj, base: string, rutaBloque: string, permitidos: readonly string[], advertencias: string[] | undefined): Bloque | undefined {
  switch (b['tipo']) {
    case 'texto': {
      const parrafos = lista(b['parrafos']).map(cadena);
      // El sitio exige de 1 a 20 párrafos con texto y de hasta 3000 caracteres: si no, se omite el bloque (con aviso).
      if (parrafos.length < 1 || parrafos.length > PARRAFOS_MAXIMO || parrafos.some((p) => p.trim() === '' || p.length > PARRAFO_MAXIMO)) {
        advertencias?.push(`${rutaBloque}: bloque omitido (texto vacío o fuera de los límites)`);
        return undefined;
      }
      return { tipo: 'texto', ...tituloDe(b, rutaBloque, advertencias), parrafos };
    }
    case 'imagen': {
      const f = esObj(b['medio']) ? foto(b['medio'], base) : undefined;
      if (f === undefined) { advertencias?.push(`${rutaBloque}: bloque omitido (imagen sin versión válida)`); return undefined; }
      return { tipo: 'imagen', foto: f };
    }
    case 'carrusel': {
      const fotos = fotosDe(b['items'], base, LIMITES_SITIO.fotosPorCarrusel, { permitidos, advertencias, ruta: (i) => `${rutaBloque}.items[${i}].enlace` });
      // El sitio exige al menos una foto por carrusel: sin fotos se omite el bloque (con aviso).
      if (fotos.length === 0) { advertencias?.push(`${rutaBloque}: bloque omitido (carrusel sin fotos válidas)`); return undefined; }
      return { tipo: 'carrusel', fotos };
    }
    case 'enlaces': {
      // La consola guarda cualquier https; el sitio solo acepta lo seguro, corto y con texto. Lo demás se descarta con aviso (ruta, nunca valor).
      const items: { texto: string; url: string }[] = [];
      for (const [i, it] of lista(b['items']).entries()) {
        const ruta = `${rutaBloque}.items[${i}]`;
        if (!esObj(it)) { advertencias?.push(`${ruta}: ítem descartado (no es un objeto)`); continue; }
        const texto = cadena(it['texto']);
        const url = cadena(it['url']).trim();
        if (texto.trim() === '' || texto.length > TITULO_MAXIMO) { advertencias?.push(`${ruta}.texto: ítem descartado (texto vacío o demasiado largo)`); continue; }
        if (!enlaceAdmitido(url, permitidos)) { advertencias?.push(`${ruta}.url: enlace descartado (fuera de la lista blanca o demasiado largo)`); continue; }
        items.push({ texto, url });
      }
      if (items.length === 0 && lista(b['items']).length > 0) advertencias?.push(`${rutaBloque}: bloque omitido (sin enlaces válidos)`);
      return items.length === 0 ? undefined : { tipo: 'enlaces', ...tituloDe(b, rutaBloque, advertencias), items };
    }
    default:
      return { tipo: 'desconocido' } as unknown as Bloque; // lo rechaza validarContenido (sin valores)
  }
}

/** Claves del negocio que salen siempre del respaldo del entorno: las 4 que la consola no guarda y `enlacesPermitidos` (D8: solo NovuTienda la cambia, por operación). */
const CLAVES_DEL_RESPALDO = ['mercados', 'mercadoInicial', 'logo', 'whatsappTienda', 'enlacesPermitidos'] as const;
/** Metadatos de versión del documento guardado: no son del sitio. */
const CLAVES_DE_CONTROL = ['version', 'actualizadoEn', 'por'] as const;

export interface NegocioEfectivo {
  /** Candidato a `validarNegocio`: publicado entero + las 5 claves del respaldo; sin `negocio` publicado, el respaldo tal cual. */
  readonly candidato: unknown;
  /** `true` si el candidato parte de `documentos.negocio`. */
  readonly publicado: boolean;
}

/**
 * Datos del negocio que usa el sitio. Si la respuesta trae `documentos.negocio`, ese documento gana ENTERO en los campos de la consola
 * (sin mezclar campo por campo: un `horario: null` publicado no se rellena con el del respaldo ni aparece un `mapa` que no se publicó) y del
 * respaldo (secreto del entorno) salen solo `mercados`, `mercadoInicial`, `logo`, `whatsappTienda` y `enlacesPermitidos` (D8). Sin `negocio` publicado, el respaldo
 * completo, como siempre. La foto de identidad publicada como medio (`versiones` sin `url`) se convierte con `foto`.
 * `origen` (opcional) recibe una línea sin valores: `negocio: publicado vN` o `negocio: respaldo del entorno`. No es una advertencia.
 */
export function negocioEfectivo(docs: Obj | undefined, respaldo: unknown, base: string, origen?: (linea: string) => void): NegocioEfectivo {
  const pub = docs?.['negocio'];
  if (pub === undefined) {
    origen?.('negocio: respaldo del entorno');
    return { candidato: respaldo, publicado: false };
  }
  if (!esObj(pub)) return { candidato: pub, publicado: true };
  const del = esObj(respaldo) ? respaldo : {};
  // Sin prototipo y sin claves de prototipo: un publicado con `__proto__` no puede contaminar el candidato.
  const salida: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of Object.entries(pub)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if ((CLAVES_DE_CONTROL as readonly string[]).includes(k) || (CLAVES_DEL_RESPALDO as readonly string[]).includes(k)) continue;
    salida[k] = v;
  }
  for (const k of CLAVES_DEL_RESPALDO) if (k in del) salida[k] = del[k];
  const ide = salida['identidad'];
  if (esObj(ide) && esObj(ide['foto']) && !('url' in ide['foto'])) {
    salida['identidad'] = { ...ide, foto: foto(ide['foto'], base) ?? null };
  }
  origen?.(typeof pub['version'] === 'number' ? `negocio: publicado v${String(pub['version'])}` : 'negocio: publicado');
  return { candidato: salida, publicado: true };
}

/** Los errores del negocio publicado nombran `documentos.negocio.*`; los de las 5 claves del respaldo conservan `negocio.*`. */
function rutaPublicada(e: string): string {
  if (!e.startsWith('negocio')) return e;
  const resto = e.slice('negocio'.length);
  if ((CLAVES_DEL_RESPALDO as readonly string[]).some((k) => resto.startsWith(`.${k}`))) return e;
  return `documentos.${e}`;
}

/**
 * `advertencias` (opcional): si se pasa un arreglo, se le agregan avisos no fatales del mapeo (enlaces de fotos de carrusel y de
 * bloques de enlaces descartados; bloques y secciones que quedan vacíos se omiten). Cada aviso nombra solo la ruta del campo, nunca el valor. Quien llama decide si los imprime.
 *
 * `origenNegocio` (opcional): recibe de dónde salió el negocio, sin valores (no cuenta como advertencia).
 *
 * @throws ErrorContenidoPublicado si la respuesta, el negocio o el resultado no son válidos.
 */
export function contenidoDesdePublicado(respuesta: unknown, negocio: unknown, entorno: EntornoSitio, advertencias?: string[], origenNegocio?: (linea: string) => void): Contenido {
  const errores: string[] = [];
  const sinBarras = (t: string): string => { let r = t; while (r.endsWith('/')) r = r.slice(0, -1); return r; };
  const origenMedios = sinBarras(entorno.origenMedios);
  const base = sinBarras(entorno.baseMedios ?? entorno.origenMedios);

  const docs = esObj(respuesta) && esObj(respuesta['documentos']) ? respuesta['documentos'] : undefined;
  const efectivo = negocioEfectivo(docs, negocio, base, origenNegocio);
  const n = validarNegocio(efectivo.candidato, [entorno.origen, origenMedios]);
  if (!n.ok) errores.push(...(efectivo.publicado ? n.errores.map(rutaPublicada) : n.errores));
  const neg = n.ok ? n.negocio : undefined;

  if (docs === undefined) errores.push('respuesta.documentos: debe ser un objeto');
  const redondeo = esObj(respuesta) ? respuesta['redondeo'] : undefined;
  if (!esObj(redondeo)) errores.push('respuesta.redondeo: debe ser un objeto');
  const sitio = docs?.['sitio'];
  if (docs !== undefined && !esObj(sitio)) errores.push('documentos.sitio: falta o no es un objeto');
  const estado = docs?.['estado'];
  const entradas = Object.entries(docs ?? {});

  // Productos
  const productos: Producto[] = [];
  const destacados = new Set(neg?.destacados ?? []);
  const docsProducto = entradas.filter(([k]) => k.startsWith('producto__')).sort(([, a], [, b]) => (cadena(esObj(a) ? a['id'] : '') < cadena(esObj(b) ? b['id'] : '') ? -1 : 1));
  for (const [i, [clave, d]] of docsProducto.entries()) {
    // Una clave con formato inesperado podría traer datos: en el error se nombra por posición.
    const r = RE_CLAVE_PRODUCTO.test(clave) ? `documentos.${clave}` : `documentos.producto__[${i}]`;
    if (!esObj(d)) { errores.push(`${r}: debe ser un objeto`); continue; }
    if (typeof d['marca'] !== 'string' || d['marca'].trim() === '') errores.push(`${r}.marca: falta (el sitio exige marca)`);
    const precio = esObj(d['precioUSD']) ? d['precioUSD'] : undefined;
    if (precio === undefined || typeof precio['bo'] !== 'number' || typeof precio['ar'] !== 'number') errores.push(`${r}.precioUSD: debe tener bo y ar numéricos`);
    const medios = lista(d['medios']).filter(esObj);
    const vid = medios.filter((m) => m['tipo'] === 'video').map((m) => video(m, base)).find((v) => v !== null) ?? null;
    const id = cadena(d['id']);
    const seo = esObj(d['seo']) ? d['seo'] : {};
    productos.push({
      id,
      slug: cadena(d['slug']),
      nombre: cadena(d['nombre']),
      categoria: cadena(d['categoria']),
      marca: cadena(d['marca']),
      descripcion: cadena(d['descripcion']),
      garantia: cadena(d['garantia']).trim() === '' ? null : cadena(d['garantia']),
      precioUsd: { BO: Number(precio?.['bo'] ?? 0), AR: Number(precio?.['ar'] ?? 0) },
      disponible: entorno.disponibilidad[id] === true,
      fotos: fotosDe(medios, base, LIMITES_SITIO.fotosPorProducto),
      video: vid,
      destacado: destacados.has(id),
      ...caracteristicasDe(d['caracteristicas'], `${r}.caracteristicas`, advertencias),
      seo: {
        ...(cadena(seo['titulo']) === '' ? {} : { titulo: cadena(seo['titulo']) }),
        ...(cadena(seo['descripcion']) === '' ? {} : { descripcion: cadena(seo['descripcion']) }),
      },
    });
  }

  // Categorías (D4) y marcas
  const sobrescritas = neg?.categorias ?? {};
  const idsCategoria = [...new Set(productos.map((p) => p.categoria))].sort();
  if (idsCategoria.length > MAX_CATEGORIAS_SITIO) errores.push(`categorias: hay más de ${MAX_CATEGORIAS_SITIO} categorías distintas (tope del sitio)`);
  const conOrden = idsCategoria.slice(0, MAX_CATEGORIAS_SITIO).map((id) => {
    const o = Object.hasOwn(sobrescritas, id) ? sobrescritas[id] : undefined;
    return { orden: o?.orden, categoria: { id, nombre: o?.nombre ?? nombreDeCategoria(id), icono: o?.icono ?? iconoDeCategoria(id) } as Categoria };
  });
  // Por `orden` ascendente; sin orden, al final y alfabéticas por nombre visible (comparación determinista, sin depender del locale: la huella no debe cambiar).
  conOrden.sort((a, b) => (a.orden ?? Infinity) - (b.orden ?? Infinity) || cmp(claveNombre(a.categoria.nombre), claveNombre(b.categoria.nombre)) || cmp(a.categoria.id, b.categoria.id));
  const categorias: Categoria[] = conOrden.map((x) => x.categoria);
  const marcas = [...new Set(productos.map((p) => p.marca).filter((m) => m !== ''))].sort().slice(0, 40);

  // Secciones, en el orden del estado
  const permitidosEnlace = neg?.enlacesPermitidos ?? [];
  const orden = esObj(estado) ? lista(estado['secciones']).filter((x): x is string => typeof x === 'string') : [];
  const secciones: Seccion[] = [];
  for (const [i, id] of orden.entries()) {
    if (!RE_ID_SECCION.test(id)) { errores.push(`documentos.estado.secciones[${i}]: identificador inválido`); continue; }
    const d = docs?.[`seccion__${id}`];
    if (!esObj(d)) { errores.push(`documentos.seccion__${id}: falta o no es un objeto`); continue; }
    const bloquesCrudos = lista(d['bloques']);
    const bloques = bloquesCrudos.flatMap((b, k) => {
      const rutaB = `documentos.seccion__${id}.bloques[${k}]`;
      if (!esObj(b)) { advertencias?.push(`${rutaB}: bloque omitido (no es un objeto)`); return []; }
      return bloque(b, base, rutaB, permitidosEnlace, advertencias) ?? [];
    });
    // El sitio exige al menos un bloque por sección: la que viene sin bloques (ausentes, no lista, vacía) o se quedó sin ellos se omite con aviso.
    // Un bloque de tipo desconocido no se traga: lo rechaza validarContenido (rotura de contrato).
    if (bloques.length === 0) { advertencias?.push(`documentos.seccion__${id}: sección omitida (${bloquesCrudos.length === 0 ? 'sin bloques' : 'sin bloques válidos'})`); continue; }
    secciones.push({ id, slug: id, titulo: cadena(d['titulo']), orden: secciones.length, bloques });
  }

  // Carruseles (D5): el cargado por el comercio o, si no hay, las primeras fotos de los destacados (o de los productos).
  // Sin ninguna foto el carrusel queda vacío y es válido: la portada no lo pinta.
  const conFoto = productos.filter((p) => p.fotos.length > 0);
  const origenCarrusel = conFoto.filter((p) => destacados.has(p.id));
  const respaldo: Foto[] = (origenCarrusel.length > 0 ? origenCarrusel : conFoto)
    .slice(0, LIMITES_SITIO.fotosPorCarrusel).map((p) => ({ ...p.fotos[0]!, alt: p.fotos[0]!.alt === '' ? p.nombre : p.fotos[0]!.alt }));
  const carruseles = {} as Record<IdPlantilla, readonly Foto[]>;
  for (const p of IDS_PLANTILLA) {
    const d = docs?.[`carrusel__${p}`];
    const propias = esObj(d) ? fotosDe(d['items'], base, LIMITES_SITIO.fotosPorCarrusel, { permitidos: permitidosEnlace, advertencias, ruta: (i) => `documentos.carrusel__${p}.items[${i}].enlace` }) : [];
    carruseles[p] = propias.length > 0 ? propias : respaldo;
  }

  const s = esObj(sitio) ? sitio : {};
  const med = esObj(s['medicion']) ? s['medicion'] : {};
  const entero = (x: unknown): number | null => (typeof x === 'number' && Number.isInteger(x) && x >= 0 ? x : null);
  const nulo = (x: unknown): string | null => (typeof x === 'string' && x !== '' ? x : null);

  // Logo subido por archivo: manda sobre la dirección escrita a mano; inválido = se descarta con aviso y todo sigue como sin él.
  const logoSubido = logoDesdePublicado(s['logo'], base, origenMedios, neg?.nombre ?? '', advertencias);

  const candidato = {
    config: {
      nombre: neg?.nombre, lema: neg?.lema, logo: logoSubido?.cabecera ?? neg?.logo ?? null,
      // Las claves solo existen si hay valor: sin logo subido el config queda idéntico al de antes.
      ...(logoSubido?.icono == null ? {} : { iconoSitio: logoSubido.icono }),
      ...(logoSubido === undefined ? {} : { imagenCompartir: logoSubido.compartir }),
      origen: entorno.origen,
      plantilla: s['plantillaActiva'],
      whatsappNovuchat: nulo(s['whatsappNovuchat']),
      // Opcionales de `sitio/config`: las claves solo existen si cambian algo, así un sitio sin ellas compila idéntico al de antes.
      ...(nulo(s['whatsappContacto']) === null ? {} : { whatsappContacto: nulo(s['whatsappContacto']) }),
      ...(s['mostrarConvertidor'] === false ? { mostrarConvertidor: false } : {}),
      whatsappTienda: neg?.whatsappTienda ?? null,
      telefono: neg?.telefono ?? null, correo: neg?.correo ?? null,
      direccion: neg?.direccion, horario: neg?.horario ?? null,
      ...(neg?.mapa === undefined ? {} : { mapa: neg.mapa }),
      mercados: neg?.mercados, mercadoInicial: neg?.mercadoInicial,
      redondeo,
      medicion: { google: nulo(med['ga4']), searchConsole: nulo(med['searchConsole']), meta: nulo(med['metaPixel']), tiktok: nulo(med['tiktokPixel']) },
      recaptchaSiteKey: entorno.recaptchaSiteKey,
      appCheck: entorno.appCheck,
      origenMedios,
      enlacesPermitidos: neg?.enlacesPermitidos,
      textoPrivacidad: neg?.textoPrivacidad,
      esEjemplo: false,
    },
    portada: neg?.portada, beneficios: neg?.beneficios, categorias, marcas, identidad: neg?.identidad,
    productos, secciones, carruseles,
    ...(neg?.institucional === undefined ? {} : { institucional: neg.institucional }),
    publicacion: {
      version: entero(esObj(estado) ? estado['version'] : undefined) ?? entero(s['version']),
      publicadoEn: esObj(estado) && typeof estado['publicadoEn'] === 'string' && estado['publicadoEn'] !== '' ? estado['publicadoEn'] : null,
    },
  };

  const r = validarContenido(candidato);
  if (!r.ok) errores.push(...r.errores);
  // Se juntan los errores de entrada y de validarContenido, sin repetir mensajes idénticos.
  if (errores.length > 0 || !r.ok) {
    const unicos = [...new Set(errores)];
    throw new ErrorContenidoPublicado(unicos, causasDe(unicos, candidato.productos, candidato.categorias));
  }
  return r.contenido;
}

