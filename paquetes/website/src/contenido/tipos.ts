/**
 * Modelo tipado del contenido del sitio público. Es la ÚNICA forma en que el
 * sitio recibe datos: la reconstrucción entrega una copia validada de `publicado/`
 * (fichas, secciones, configuración) y el sitio no lee Firestore desde el navegador.
 *
 * Los precios se guardan en USD por mercado; el precio final lo calcula `precioFinal`
 * del núcleo con la cotización oficial. Un precio base 0 significa «consultar».
 */
import type { Mercado, MensajeChatTexto, Redondeo, TextosInstitucionales } from '@novutienda/nucleo';

/** Lista cerrada de plantillas de color (ver `plantillas/plantillas.ts`). */
export const IDS_PLANTILLA = ['cielo', 'bosque', 'ambar', 'grafito', 'ciruela'] as const;
export type IdPlantilla = (typeof IDS_PLANTILLA)[number];

/** Íconos de categoría y de beneficios disponibles (lista cerrada, sin SVG libre). */
export const IDS_ICONO = [
  'parlante', 'microondas', 'televisor', 'lavadora', 'aire', 'congelador', 'heladera', 'cuadricula',
  'escudo', 'camion', 'mensaje', 'tendencia', 'usuario', 'check', 'pin', 'telefono', 'actualizar',
] as const;
export type IdIcono = (typeof IDS_ICONO)[number];

/** Límites de la propuesta comercial (fuente: docs/modulos/website.md). */
export const LIMITES_SITIO = {
  productos: 200,
  fotosPorProducto: 5,
  videosPorProducto: 1,
  secciones: 5,
  bloquesPorSeccion: 12,
  fotosPorCarrusel: 8,
  carruselesPorPlantilla: 8,
} as const;

export interface Foto {
  /** Ruta o URL de la versión por defecto (pantalla grande). */
  readonly url: string;
  readonly alt: string;
  /** Enlace de la foto (solo carruseles): ruta propia, tel:, mailto: o https de la lista blanca de enlaces. */
  readonly enlace?: string;
  /** Versiones por ancho (WebP/AVIF), si existen. */
  readonly versiones?: readonly { readonly url: string; readonly ancho: number }[];
}

export interface Video {
  readonly url: string;
  readonly poster: string;
  readonly titulo: string;
}

export interface Categoria {
  readonly id: string;
  readonly nombre: string;
  readonly icono: IdIcono;
}

export interface Producto {
  /** Mismo identificador que el producto de Inventarios: `^[a-z0-9][a-z0-9-]{1,59}$`. */
  readonly id: string;
  readonly slug: string;
  readonly nombre: string;
  readonly categoria: string;
  readonly marca: string;
  readonly descripcion: string;
  readonly garantia: string | null;
  /** USD por mercado; 0 = «consultar». */
  readonly precioUsd: Readonly<Record<Mercado, number>>;
  /** Disponibilidad al momento de la reconstrucción; la ficha la refresca con `/api/disponibilidad`. */
  readonly disponible: boolean;
  readonly fotos: readonly Foto[];
  readonly video: Video | null;
  readonly destacado: boolean;
  /** «Características destacadas»: viñetas de la ficha (hasta 8, de 1 a 160 caracteres). Ausente o vacía = la ficha no muestra la sección. */
  readonly caracteristicas?: readonly string[];
  readonly seo: { readonly titulo?: string; readonly descripcion?: string };
}

/** Una afirmación comercial que puede estar sin confirmar. No se publica hasta confirmarla. */
export interface Afirmacion {
  readonly texto: string;
  readonly confirmada: boolean;
}

export interface Beneficio {
  readonly icono: IdIcono;
  readonly titulo: Afirmacion;
  readonly descripcion: string;
}

export interface Valor {
  readonly icono: IdIcono;
  readonly titulo: string;
  readonly texto: string;
}

export interface Identidad {
  readonly etiqueta: string;
  readonly titulo: string;
  readonly texto: string;
  readonly foto: Foto | null;
  /** Cifra destacada sobre la foto (por ejemplo, número de clientes). Sin confirmar no se muestra. */
  readonly cifra: { readonly valor: Afirmacion; readonly detalle: string } | null;
  readonly valores: readonly Valor[];
  readonly sello: Afirmacion;
}

/** Mensaje de la maqueta de chat de WhatsApp (tipo del núcleo). */
export type MensajeChat = MensajeChatTexto;

/**
 * Textos institucionales opcionales (misión, visión y maqueta de chat; tipo y límites del núcleo). Cada campo se muestra solo
 * si existe; ausente = el sitio no pinta esa pieza y el contenido queda idéntico al de antes.
 */
export type Institucional = TextosInstitucionales;

export interface Portada {
  readonly insignia: string;
  /** Líneas del título: la primera clara, la segunda atenuada y la tercera con el acento. */
  readonly titulo: readonly [string, string, string];
  readonly texto: string;
  readonly textoBotonCatalogo: string;
  readonly textoBotonConsulta: string;
}

export type Bloque =
  | { readonly tipo: 'texto'; readonly titulo?: string; readonly parrafos: readonly string[] }
  | { readonly tipo: 'imagen'; readonly foto: Foto }
  | { readonly tipo: 'carrusel'; readonly fotos: readonly Foto[] }
  | { readonly tipo: 'enlaces'; readonly titulo?: string; readonly items: readonly { readonly texto: string; readonly url: string }[] };

export interface Seccion {
  readonly id: string;
  readonly slug: string;
  readonly titulo: string;
  readonly orden: number;
  readonly bloques: readonly Bloque[];
}

export interface ConfigMedicion {
  /** Etiqueta de Google (empieza por `G-` y sigue con letras y números). */
  readonly google: string | null;
  /** Código de verificación de Search Console (etiqueta meta, no hace peticiones). */
  readonly searchConsole: string | null;
  readonly meta: string | null;
  readonly tiktok: string | null;
}

export interface ConfigAppCheck {
  readonly claveSitio: string;
  readonly apiKey: string;
  readonly appId: string;
  readonly projectId: string;
}

export interface ConfigSitio {
  readonly nombre: string;
  readonly lema: string;
  /** Logotipo (imagen cuadrada), o null para mostrar solo el nombre. */
  readonly logo: Foto | null;
  /** Icono del sitio (PNG del logo subido), o null: se usa `logo`. */
  readonly iconoSitio?: string | null;
  /** Imagen al compartir (logo subido) cuando la página no tiene foto propia, o null. */
  readonly imagenCompartir?: string | null;
  /** Origen público del sitio (https://…), para URL canónicas y JSON-LD. */
  readonly origen: string;
  readonly plantilla: IdPlantilla;
  /** Número del asistente de NovuChat (solo dígitos, con código de país), o null si no está configurado. */
  readonly whatsappNovuchat: string | null;
  /**
   * WhatsApp de atención humana para la página Contacto (formulario «Enviar por WhatsApp» y botón «Escribir por WhatsApp») y
   * para «Escribir por WhatsApp» de «Contacto directo» en el pie. Ausente = esas piezas usan `whatsappNovuchat`. El carrito,
   * el botón flotante y la portada siguen yendo siempre a `whatsappNovuchat`.
   */
  readonly whatsappContacto?: string;
  /** Muestra el convertidor de precios en el pie («Información útil»). Ausente = se muestra. */
  readonly mostrarConvertidor?: boolean;
  /** Sin uso en el sitio: todas las piezas usan `whatsappNovuchat`. Se retira tras el humo (decisión P5). */
  readonly whatsappTienda: string | null;
  readonly telefono: string | null;
  readonly correo: string | null;
  readonly direccion: string;
  readonly horario: string | null;
  /** Enlace de Google Maps a la tienda (https, solo anfitriones de Google Maps); ausente = no se muestra «Cómo llegar». */
  readonly mapa?: string;
  readonly mercados: readonly Mercado[];
  readonly mercadoInicial: Mercado;
  /** Regla de redondeo del precio final por moneda: es política del negocio, vive en la configuración. */
  readonly redondeo: Redondeo;
  readonly medicion: ConfigMedicion;
  readonly recaptchaSiteKey: string | null;
  /**
   * App Check de un solo uso del formulario de contacto: clave de sitio de reCAPTCHA Enterprise registrada para App Check y
   * datos públicos de la app web de Firebase (el intercambio de token los exige). Son identificadores públicos del cliente:
   * viven en el contenido publicado, nunca en el repositorio. Sin este bloque el formulario avisa que no está disponible.
   */
  readonly appCheck: ConfigAppCheck | null;
  /** Origen de los medios públicos (Storage/CDN propio), si no es el mismo origen del sitio. */
  readonly origenMedios: string | null;
  /** Anfitriones https permitidos en los enlaces de las secciones editables. */
  readonly enlacesPermitidos: readonly string[];
  readonly textoPrivacidad: readonly string[];
  /** Marca de ejemplo: el sitio muestra un aviso y no se indexa. */
  readonly esEjemplo: boolean;
}

export interface Contenido {
  readonly config: ConfigSitio;
  readonly portada: Portada;
  readonly beneficios: readonly Beneficio[];
  readonly categorias: readonly Categoria[];
  readonly marcas: readonly string[];
  readonly identidad: Identidad;
  readonly productos: readonly Producto[];
  readonly secciones: readonly Seccion[];
  /** Misión, visión y maqueta de chat; ausente = ninguna se muestra. */
  readonly institucional?: Institucional;
  /** Fotos del carrusel de la portada, por plantilla. */
  readonly carruseles: Readonly<Record<IdPlantilla, readonly Foto[]>>;
  /** Versión y fecha de la publicación de la que se compiló (de `publicado/estado`); ausente en el contenido de ejemplo. */
  readonly publicacion?: { readonly version: number | null; readonly publicadoEn: string | null };
}

/**
 * Textos y datos propios del negocio que NO están en `publicado/`: la reconstrucción los lee de un JSON externo al repositorio
 * (variable del ambiente). Con ellos y la copia publicada se arma el `Contenido` (`contenidoDesdePublicado`).
 */
export interface NegocioSitio {
  readonly nombre: string;
  readonly lema: string;
  readonly logo: Foto | null;
  readonly whatsappTienda: string | null;
  readonly telefono: string | null;
  readonly correo: string | null;
  readonly direccion: string;
  readonly horario: string | null;
  /** Enlace de Google Maps a la tienda (https, solo anfitriones de Google Maps); ausente = no se muestra «Cómo llegar». */
  readonly mapa?: string;
  readonly mercados: readonly Mercado[];
  readonly mercadoInicial: Mercado;
  readonly enlacesPermitidos: readonly string[];
  readonly portada: Portada;
  readonly beneficios: readonly Beneficio[];
  readonly identidad: Identidad;
  readonly institucional?: Institucional;
  readonly textoPrivacidad: readonly string[];
  /** Sobrescribe nombre e ícono derivados de una categoría (id = el de la categoría del producto). */
  readonly categorias?: Readonly<Record<string, { readonly nombre: string; readonly icono: IdIcono; readonly orden?: number; readonly oculta?: true }>>;
  /** Ids de productos destacados; vacía o ausente = ninguno. */
  readonly destacados?: readonly string[];
}
