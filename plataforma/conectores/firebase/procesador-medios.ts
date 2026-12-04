// `ProcesadorMedios` de la consola. Imágenes con sharp (anchos del plan en AVIF y WebP, sin EXIF/GPS/XMP/IPTC,
// con tope de píxeles contra imágenes «bomba»). Video con ffmpeg/ffprobe del runtime de Google (ffmpeg 4.4 en
// /usr/bin; las rutas llegan por `FFMPEG_PATH` y `FFPROBE_PATH`). Que el binario exista y traiga libx264 se
// confirma con una sonda por instancia; sin eso el video se rechaza con un error claro y nunca se publica algo a
// medias. El archivo del usuario es no confiable: sin shell, sin entorno heredado, solo protocolo `file`, demuxer
// forzado según ffprobe, una pista de video y una de audio, y tope de tamaño de salida.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { ArchivoNoAdmitido, BYTES_INICIALES, detectarArchivo, LIMITES_CONSOLA, ProcesamientoNoDisponible, type InfoMedio, type ProcesadorMedios, type SolicitudProcesado, type VersionProcesada } from '@novutienda/consola';
import type { LibheifJs } from 'libheif-js/wasm-bundle';
import type { Bucket } from './almacen-medios.js';

const ejecutar = promisify(execFile);

/** Tope de píxeles de una imagen de entrada (100 megapíxeles, el mismo de la consola). */
export const PIXELES_MAX = 100_000_000;
/** Tope de bytes que se descargan para inspeccionar una foto (la consola ya limita a 15 MB). */
const BYTES_MAX_FOTO = 16 * 1024 * 1024;

const opcionesSharp = { limitInputPixels: PIXELES_MAX, failOn: 'error' as const };

async function descargar(bucket: Bucket, ruta: string, maximo: number): Promise<Buffer> {
  const [meta] = await bucket.file(ruta).getMetadata();
  if (Number(meta.size) > maximo) throw new RangeError('el objeto supera el tamaño máximo de procesamiento');
  const [bytes] = await bucket.file(ruta).download();
  return bytes;
}

async function subir(bucket: Bucket, ruta: string, bytes: Buffer, contentType: string): Promise<void> {
  await bucket.file(ruta).save(bytes, { contentType, resumable: false });
}

/** Texto para el usuario cuando una foto HEIC no se puede convertir (causa y qué hacer). */
export const MENSAJE_HEIC_NO_CONVERTIDO = 'No se pudo convertir la foto HEIC del iPhone. Vuelva a intentarlo o compártala como JPG (en el iPhone: Ajustes › Cámara › Formatos › Más compatible).';

/** El sharp prebuilt de Functions no trae el decodificador HEVC: las fotos HEIC se decodifican con libheif (WebAssembly). */
function esHeic(buf: Uint8Array): boolean {
  return detectarArchivo(buf.subarray(0, BYTES_INICIALES))?.formato === 'heic';
}

/** libheif-js se carga la primera vez que llega un HEIC (el WebAssembly pesa ~2 MB y no debe costar nada al resto de las subidas). */
let libheif: Promise<LibheifJs> | undefined;
function cargarLibheif(): Promise<LibheifJs> {
  libheif ??= import('libheif-js/wasm-bundle').then((m) => m.default);
  return libheif;
}

/** Tope propio de un HEIC: decodificar cuesta ~4 bytes por píxel en RGBA más el montículo del WebAssembly (un HEIC de 27 KB puede declarar 100 MP). 50 MP cubre las cámaras de 48 MP. */
export const PIXELES_HEIC_MAX = 50_000_000;
export const MENSAJE_HEIC_DEMASIADO_GRANDE = 'La foto HEIC es demasiado grande para convertirla (más de 50 megapíxeles). Compártala como JPG o reduzca su tamaño y vuelva a subirla.';
/** Plazo de una lectura HEIC: un aborto del WebAssembly no debe colgar la Function hasta su plazo total. Una foto de 24 MP tarda ~2 s. */
const PLAZO_HEIC_MS = 60_000;

/** Las decodificaciones HEIC de una instancia van de a una: cada una abre el montículo del WebAssembly (que no se devuelve) y varias a la vez se sumarían. */
let colaHeic: Promise<unknown> = Promise.resolve();
function enFila<T>(tarea: () => Promise<T>): Promise<T> {
  const turno = colaHeic.then(tarea, tarea);
  colaHeic = turno.catch(() => undefined);
  return turno;
}

function conPlazo<T>(p: Promise<T>, ms: number): Promise<T> {
  let reloj: NodeJS.Timeout | undefined;
  const plazo = new Promise<never>((_, falla) => {
    reloj = setTimeout(() => falla(new Error('tiempo agotado al convertir el HEIC')), ms);
  });
  return Promise.race([p, plazo]).finally(() => clearTimeout(reloj));
}

/**
 * Lee la imagen PRIMARIA de un HEIC (a RGBA si `decodificar`). Las dimensiones se leen antes de decodificar y se aplican los
 * topes de píxeles (la decodificación es lo que consume memoria). libheif ya aplica las transformaciones `irot`/`imir` del
 * archivo (la orientación del iPhone), así que el resultado sale derecho y no se vuelve a rotar. Sin `decodificar` solo se
 * leen las cajas del archivo, ningún píxel. Se libera el contexto de libheif (`HeifDecoder` no lo hace por sí solo).
 */
function leerHeic(buf: Buffer, decodificar: boolean): Promise<{ readonly ancho: number; readonly alto: number; readonly datos?: Buffer }> {
  const leer = async (): Promise<{ readonly ancho: number; readonly alto: number; readonly datos?: Buffer }> => {
    const lib = await cargarLibheif();
    const dec = new lib.HeifDecoder();
    const imagenes = dec.decode(buf);
    try {
      const imagen = imagenes.find((i) => i.is_primary()) ?? imagenes[0];
      if (imagen === undefined) throw new Error('el HEIC no trae imagen');
      const ancho = imagen.get_width();
      const alto = imagen.get_height();
      if (!Number.isInteger(ancho) || !Number.isInteger(alto) || ancho < 1 || alto < 1) throw new RangeError('dimensiones del HEIC inválidas');
      if (ancho * alto > PIXELES_HEIC_MAX || ancho * alto > PIXELES_MAX) throw new ArchivoNoAdmitido(MENSAJE_HEIC_DEMASIADO_GRANDE);
      if (!decodificar) return { ancho, alto };
      const datos = new Uint8ClampedArray(ancho * alto * 4);
      await new Promise<void>((ok, falla) => {
        imagen.display({ data: datos, width: ancho, height: alto }, (r) => (r === null ? falla(new Error('libheif no pudo decodificar la imagen')) : ok()));
      });
      return { ancho, alto, datos: Buffer.from(datos.buffer, datos.byteOffset, datos.byteLength) };
    } finally {
      for (const i of imagenes) i.free();
      if (dec.decoder !== null && dec.decoder !== undefined) lib.heif_context_free(dec.decoder);
      dec.decoder = null;
    }
  };
  return enFila(() => conPlazo(leer(), PLAZO_HEIC_MS)).catch((err: unknown) => {
    throw err instanceof ArchivoNoAdmitido ? err : new ArchivoNoAdmitido(MENSAJE_HEIC_NO_CONVERTIDO);
  });
}

const TIPO_CONTENIDO = { avif: 'image/avif', webp: 'image/webp', png: 'image/png', mp4: 'video/mp4' } as const;

export function procesadorImagenes(bucket: Bucket): Pick<ProcesadorMedios, 'inspeccionar' | 'procesar'> {
  return {
    async inspeccionar(ruta) {
      const buf = await descargar(bucket, ruta, BYTES_MAX_FOTO);
      if (esHeic(buf)) {
        const { ancho, alto } = await leerHeic(buf, false);
        return { ancho, alto };
      }
      const m = await sharp(buf, opcionesSharp).metadata();
      if (m.width === undefined || m.height === undefined) throw new Error('imagen sin dimensiones');
      // Las orientaciones 5 a 8 giran la imagen 90°: las dimensiones útiles son las orientadas.
      const girada = (m.orientation ?? 1) >= 5;
      return { ancho: girada ? m.height : m.width, alto: girada ? m.width : m.height };
    },

    async procesar(s: SolicitudProcesado): Promise<readonly VersionProcesada[]> {
      const buf = await descargar(bucket, s.origen, BYTES_MAX_FOTO);
      const salida: VersionProcesada[] = [];
      // Un HEIC se decodifica una sola vez y todas las versiones salen de los mismos píxeles; sharp los recibe como `raw`
      // (sin EXIF ni orientación: libheif ya giró la imagen).
      const heic = esHeic(buf) ? await leerHeic(buf, true) : undefined;
      const entrada = (): ReturnType<typeof sharp> => (heic?.datos === undefined ? sharp(buf, opcionesSharp) : sharp(heic.datos, { ...opcionesSharp, raw: { width: heic.ancho, height: heic.alto, channels: 4 } }));
      for (const item of s.plan.items) {
        if (s.plan.tipo === 'logo') {
          if (item.clase !== 'logo' || (item.formato !== 'png' && item.formato !== 'webp')) throw new Error('el plan de un logo solo admite PNG o WebP');
          // Lado mayor ajustado a `lado` sin ampliar; siempre se recodifica (sin metadatos) y la orientación EXIF se aplica.
          const logo = entrada().rotate().resize({ width: item.lado, height: item.lado, fit: 'inside', withoutEnlargement: true });
          const bytesLogo = item.formato === 'png' ? await logo.png({ compressionLevel: 9 }).toBuffer() : await logo.webp({ quality: 85 }).toBuffer();
          const rutaLogo = `${s.destinoTemporal}/logo${String(item.lado)}.${item.formato}`;
          await subir(bucket, rutaLogo, bytesLogo, TIPO_CONTENIDO[item.formato]);
          salida.push({ clase: 'logo', lado: item.lado, formato: item.formato, rutaTemporal: rutaLogo });
          continue;
        }
        if (item.clase !== 'imagen' || (item.formato !== 'avif' && item.formato !== 'webp')) throw new Error('el plan de una foto solo admite imágenes AVIF o WebP');
        // `rotate()` aplica la orientación EXIF; sharp descarta todos los metadatos salvo que se pida conservarlos.
        const base = entrada().rotate().resize({ width: item.lado, withoutEnlargement: true });
        const bytes = item.formato === 'avif' ? await base.avif({ quality: 55, effort: 4 }).toBuffer() : await base.webp({ quality: 80 }).toBuffer();
        const rutaTemporal = `${s.destinoTemporal}/imagen${String(item.lado)}.${item.formato}`;
        await subir(bucket, rutaTemporal, bytes, TIPO_CONTENIDO[item.formato]);
        salida.push({ clase: 'imagen', lado: item.lado, formato: item.formato, rutaTemporal });
      }
      return salida;
    },
  };
}

export interface BinariosVideo {
  readonly ffmpeg: string;
  readonly ffprobe: string;
}

/** Binarios de video declarados por el entorno, o `undefined` si faltan (video no disponible). */
export function binariosDeVideo(env: Readonly<Record<string, string | undefined>>): BinariosVideo | undefined {
  const ffmpeg = env['FFMPEG_PATH'];
  const ffprobe = env['FFPROBE_PATH'];
  return ffmpeg !== undefined && ffmpeg !== '' && ffprobe !== undefined && ffprobe !== '' ? { ffmpeg, ffprobe } : undefined;
}

/** Video no disponible por una causa ajena al archivo (sin binarios, sin libx264). */
export class VideoNoDisponible extends ProcesamientoNoDisponible {
  constructor(mensaje = 'El procesamiento de video no está disponible en este entorno') {
    super(mensaje);
    this.name = 'VideoNoDisponible';
  }
}

/** El archivo no es un contenedor admitido: lo rechaza la inspección con un texto para el usuario. */
export class FormatoVideoNoAdmitido extends ArchivoNoAdmitido {
  constructor() {
    super('Formato de video no admitido: use MP4, MOV o WebM');
    this.name = 'FormatoVideoNoAdmitido';
  }
}

export type EstadoVideo =
  | { readonly disponible: true; readonly version: string }
  | { readonly disponible: false; readonly causa: string; readonly version?: string; readonly transitorio?: true };

/** Entorno mínimo de los subprocesos: sin heredar nada (ni credenciales ni variables de ffmpeg). */
const ENTORNO_BIN = { PATH: '/usr/bin:/bin' };

/** Una causa que no se repite en la siguiente llamada: el tiempo, no el binario (no se guarda en caché). */
function esTransitorio(err: unknown): boolean {
  const e = err as { killed?: unknown; signal?: unknown; code?: unknown };
  return e.killed === true || (typeof e.signal === 'string' && e.signal !== '') || e.code === 'ETIMEDOUT';
}

/** Causa legible de un fallo al ejecutar un binario: no existe, tiempo agotado u otro código. */
function causaDeEjecucion(nombre: 'ffmpeg' | 'ffprobe', err: unknown): string {
  const e = err as { code?: unknown };
  if (e.code === 'ENOENT') return `${nombre} no existe`;
  if (esTransitorio(err)) return `tiempo agotado al sondear ${nombre}`;
  return `${nombre} no ejecuta (${typeof e.code === 'string' || typeof e.code === 'number' ? String(e.code) : 'error'})`;
}

/**
 * Sonda de ffmpeg y ffprobe: existen, ejecutan y ffmpeg trae libx264. Son solo dos ejecuciones: `ffmpeg -encoders`
 * (sin `-hide_banner`, para que la primera línea de stderr traiga la versión y no haga falta un `-version` aparte) y
 * `ffprobe -version`. Se guarda por instancia solo el éxito o un fallo definitivo (falta el binario, sin libx264);
 * un timeout se reintenta en la siguiente llamada. La sonda corre dentro de la petición que la necesita, nunca en
 * segundo plano: fuera de una petición Cloud Run estrangula la CPU y la sonda moriría por tiempo.
 */
export function sondaVideo(bin: BinariosVideo): () => Promise<EstadoVideo> {
  let guardada: EstadoVideo | undefined;
  const opc = { timeout: 15_000, killSignal: 'SIGKILL' as const, env: ENTORNO_BIN };
  const sondear = async (): Promise<{ readonly estado: EstadoVideo; readonly definitivo: boolean }> => {
    let version: string | undefined;
    const con = (e: EstadoVideo & { disponible: false }): EstadoVideo => ({ ...e, ...(version === undefined ? {} : { version }) });
    try {
      const e = await ejecutar(bin.ffmpeg, ['-encoders'], { ...opc, maxBuffer: 4 * 1024 * 1024 });
      version = e.stderr.split('\n')[0]?.trim();
      if (!/\blibx264\b/.test(e.stdout)) return { estado: con({ disponible: false, causa: 'ffmpeg sin libx264' }), definitivo: true };
    } catch (err) {
      return { estado: con({ disponible: false, causa: causaDeEjecucion('ffmpeg', err) }), definitivo: !esTransitorio(err) };
    }
    try {
      const p = await ejecutar(bin.ffprobe, ['-hide_banner', '-version'], { ...opc, maxBuffer: 1024 * 1024 });
      const sondeVersion = p.stdout.split('\n')[0]?.trim();
      return { estado: { disponible: true, version: [version, sondeVersion].filter((x) => x !== undefined && x !== '').join(' | ') || 'desconocida' }, definitivo: true };
    } catch (err) {
      return { estado: con({ disponible: false, causa: causaDeEjecucion('ffprobe', err) }), definitivo: !esTransitorio(err) };
    }
  };
  // Las peticiones concurrentes comparten la sonda en curso; se suelta al terminar (el definitivo queda en `guardada`).
  let enCurso: Promise<EstadoVideo> | undefined;
  return () => {
    if (guardada !== undefined) return Promise.resolve(guardada);
    // Con timeout la petición espera hasta 15 s y responde «no disponible»: decisión aceptada, se reintenta en la siguiente.
    enCurso ??= sondear()
      .then((r): EstadoVideo => {
        if (r.definitivo) {
          guardada = r.estado;
          return r.estado;
        }
        return r.estado.disponible ? r.estado : { ...r.estado, transitorio: true };
      })
      .finally(() => {
        enCurso = undefined;
      });
    return enCurso;
  };
}

interface SalidaProbe {
  readonly streams?: readonly { readonly codec_type?: string; readonly codec_name?: string; readonly width?: number; readonly height?: number; readonly duration?: string }[];
  readonly format?: { readonly duration?: string; readonly format_name?: string };
}

const FAMILIA_MP4 = ['mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2'];
const FAMILIA_MATROSKA = ['matroska', 'webm'];

/** Demuxer a forzar según el `format_name` de ffprobe; `undefined` si no es mov/mp4 ni matroska/webm. */
export function demuxerPermitido(formatName: string | undefined): string | undefined {
  const nombres = (formatName ?? '').split(',');
  if (nombres.length > 0 && nombres.every((n) => FAMILIA_MP4.includes(n))) return 'mov,mp4,m4a,3gp,3g2,mj2';
  if (nombres.length > 0 && nombres.every((n) => FAMILIA_MATROSKA.includes(n))) return 'matroska,webm';
  return undefined;
}

/** Códecs admitidos (lista blanca en dos capas: `-codec_whitelist` de ffmpeg y verificación de las pistas con ffprobe; en ffprobe la opción haría fallar el análisis de pistas de subtítulos). */
const CODECS_VIDEO = ['h264', 'hevc', 'vp8', 'vp9', 'av1'];
const CODECS_AUDIO = ['aac', 'mp3', 'opus', 'vorbis'];
const LISTA_CODECS = [...CODECS_VIDEO, ...CODECS_AUDIO].join(',');
/** Duración máxima de salida: se cumple aunque la cabecera del archivo mienta. */
const DURACION_MAX_SEG = String(LIMITES_CONSOLA.duracionVideoSeg);
/** Plazo total de la función (540 s) menos un margen para descargar y subir. */
const PLAZO_TOTAL_MS = 500_000;
const TIEMPO_SONDEO_MS = 30_000;
/** Tope de bytes de cada archivo de salida de ffmpeg (el límite de la consola para una versión es menor). */
const SALIDA_MAX_BYTES = 200 * 1024 * 1024;
/** Opciones de entrada comunes: sin stdin y solo archivos locales. */
const ENTRADA_SEGURA = ['-nostdin', '-protocol_whitelist', 'file', '-codec_whitelist', LISTA_CODECS];

export function procesadorVideo(bucket: Bucket, bin: BinariosVideo): Pick<ProcesadorMedios, 'inspeccionar' | 'procesar'> {
  async function conArchivo<T>(ruta: string, fn: (local: string, dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), 'video-'));
    try {
      const local = join(dir, 'origen');
      await bucket.file(ruta).download({ destination: local });
      return await fn(local, dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async function sondear(local: string): Promise<{ readonly sonda: SalidaProbe; readonly demuxer: string }> {
    // Un contenedor fuera de `-format_whitelist` hace fallar a ffprobe: es un archivo no admitido, no una avería.
    const { stdout } = await ejecutar(
      bin.ffprobe,
      ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm', '-enable_drefs', '0', '-print_format', 'json', '-show_format', '-show_streams', local],
      { timeout: TIEMPO_SONDEO_MS, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, env: ENTORNO_BIN },
    ).catch((err: unknown) => {
      if (esTransitorio(err) || (err as { code?: unknown }).code === 'ENOENT') throw err;
      throw new FormatoVideoNoAdmitido();
    });
    const sonda = JSON.parse(stdout) as SalidaProbe;
    const demuxer = demuxerPermitido(sonda.format?.format_name);
    if (demuxer === undefined) throw new FormatoVideoNoAdmitido();
    const v = sonda.streams?.find((x) => x.codec_type === 'video');
    const a = sonda.streams?.find((x) => x.codec_type === 'audio');
    if (v?.codec_name !== undefined && !CODECS_VIDEO.includes(v.codec_name)) throw new FormatoVideoNoAdmitido();
    if (a?.codec_name !== undefined && !CODECS_AUDIO.includes(a.codec_name)) throw new FormatoVideoNoAdmitido();
    return { sonda, demuxer };
  }

  const correr = (args: readonly string[], timeout: number): Promise<unknown> => ejecutar(bin.ffmpeg, [...args], { timeout: Math.max(1000, Math.floor(timeout)), killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: ENTORNO_BIN });

  return {
    inspeccionar: (ruta): Promise<InfoMedio> =>
      conArchivo(ruta, async (local) => {
        const { sonda: p } = await sondear(local);
        const v = p.streams?.find((s) => s.codec_type === 'video');
        if (v?.width === undefined || v.height === undefined) throw new Error('el archivo no tiene pista de video');
        const dur = Number(p.format?.duration ?? v.duration);
        return { ancho: v.width, alto: v.height, ...(Number.isFinite(dur) ? { duracionSeg: dur } : {}) };
      }),

    procesar: (s: SolicitudProcesado): Promise<readonly VersionProcesada[]> =>
      conArchivo(s.origen, async (local, dir) => {
        const limite = Date.now() + PLAZO_TOTAL_MS;
        const { demuxer } = await sondear(local);
        const entrada = [...ENTRADA_SEGURA, '-f', demuxer, '-i', local];
        const salida: VersionProcesada[] = [];
        for (const [i, item] of s.plan.items.entries()) {
          // Plazo único: lo que queda se reparte en partes iguales entre los ítems pendientes.
          const tiempo = (limite - Date.now()) / (s.plan.items.length - i);
          if (item.clase === 'video') {
            // El lado lo mide el lado corto: en vertical se fija el ancho, en horizontal el alto.
            const lado = String(item.lado);
            const filtro = `scale=w='if(gt(iw,ih),-2,${lado})':h='if(gt(iw,ih),${lado},-2)'`;
            const destino = join(dir, `video${lado}.mp4`);
            await correr(
              ['-y', '-v', 'error', ...entrada, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-vf', filtro, '-threads', '2', '-t', DURACION_MAX_SEG, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-fs', String(SALIDA_MAX_BYTES), destino],
              tiempo,
            );
            const rutaTemporal = `${s.destinoTemporal}/video${lado}.mp4`;
            await subir(bucket, rutaTemporal, await readFile(destino), TIPO_CONTENIDO.mp4);
            salida.push({ clase: 'video', lado: item.lado, formato: 'mp4', rutaTemporal });
          } else if (item.clase === 'poster') {
            const cuadro = join(dir, 'cuadro.png');
            const base = ['-y', '-v', 'error'];
            const salidaPoster = ['-map', '0:v:0', '-an', '-sn', '-dn', '-frames:v', '1', '-t', DURACION_MAX_SEG, '-fs', String(SALIDA_MAX_BYTES), cuadro];
            await correr([...base, '-ss', '0.5', ...entrada, ...salidaPoster], tiempo / 2).catch(() => correr([...base, ...entrada, ...salidaPoster], tiempo / 2));
            const bytes = await sharp(await readFile(cuadro), opcionesSharp).rotate().resize({ width: item.lado, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
            const rutaTemporal = `${s.destinoTemporal}/poster${String(item.lado)}.webp`;
            await subir(bucket, rutaTemporal, bytes, TIPO_CONTENIDO.webp);
            salida.push({ clase: 'poster', lado: item.lado, formato: 'webp', rutaTemporal });
          } else throw new Error('el plan de un video solo admite video y póster');
        }
        return salida;
      }),
  };
}

/** Procesador de la consola con la sonda de video expuesta (para registrar el estado al crear el entorno). */
export type ProcesadorMediosConSonda = ProcesadorMedios & { readonly estadoVideo: () => Promise<EstadoVideo> };

/** Registro mínimo para dejar constancia de la sonda (el entorno pasa el `logger` de Functions). */
export interface RegistroSonda {
  readonly error: (mensaje: string, datos: Record<string, unknown>) => void;
  readonly warn: (mensaje: string, datos: Record<string, unknown>) => void;
}

/**
 * Procesador de la consola: fotos con sharp; video con ffmpeg si hay binarios con libx264, y si no, error claro.
 * Crearlo no ejecuta ningún binario: la sonda corre perezosa dentro de la petición que la pide (`disponible('video')`
 * al reservar una subida, o al inspeccionar/procesar). Un fallo definitivo se registra como error una sola vez por
 * instancia; uno transitorio (tiempo agotado) como aviso, y la siguiente llamada reintenta.
 */
export function crearProcesadorMedios(bucket: Bucket, env: Readonly<Record<string, string | undefined>> = {}, registro?: RegistroSonda): ProcesadorMediosConSonda {
  const imagenes = procesadorImagenes(bucket);
  const bin = binariosDeVideo(env);
  const video = bin === undefined ? undefined : procesadorVideo(bucket, bin);
  const sonda = bin === undefined ? undefined : sondaVideo(bin);
  let errorRegistrado = false;
  let avisoRegistrado = false; // un solo aviso por instancia hasta que la sonda tenga éxito o fallo definitivo
  const estadoVideo = async (): Promise<EstadoVideo> => {
    if (sonda === undefined) return { disponible: false, causa: 'faltan FFMPEG_PATH y FFPROBE_PATH' };
    const e = await sonda();
    if (!e.disponible && registro !== undefined) {
      if (e.transitorio === true) {
        if (!avisoRegistrado) {
          avisoRegistrado = true;
          registro.warn('video no disponible por ahora', { causa: e.causa, version: e.version });
        }
      } else if (!errorRegistrado) {
        errorRegistrado = true;
        registro.error('video no disponible', { causa: e.causa, version: e.version });
      }
    }
    if (e.disponible || e.transitorio !== true) avisoRegistrado = false;
    return e;
  };
  const elegirVideo = async (): Promise<Pick<ProcesadorMedios, 'inspeccionar' | 'procesar'>> => {
    const e = await estadoVideo();
    if (video === undefined || !e.disponible) throw new VideoNoDisponible();
    return video;
  };
  return {
    estadoVideo,
    disponible: async (tipo) => tipo !== 'video' || (await estadoVideo()).disponible,
    inspeccionar: async (ruta, tipo) => (tipo !== 'video' ? imagenes : await elegirVideo()).inspeccionar(ruta, tipo),
    procesar: async (s) => (s.tipo !== 'video' ? imagenes : await elegirVideo()).procesar(s),
  };
}
