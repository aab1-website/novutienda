// Composición: arma, en un solo lugar, los puertos reales de la plataforma sobre firebase-admin. Las funciones
// reciben un `Entorno`; las pruebas pueden construir otro con `crearEntorno` (reloj fijo, puertos simulados).
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAppCheck } from 'firebase-admin/app-check';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { logger } from 'firebase-functions';
import { getStorage } from 'firebase-admin/storage';
import type { CatalogoPuerto, ColaSitio, DisparadorSitio, ProcesadorMedios } from '@novutienda/consola';
import { ambienteValido, crearDisparoGithub, repoValido, tokenValido, type DisparoGithub } from '../../conectores/github/index.js';
import { proyectoDeLaInstancia } from '../../coordinador/inicio.js';
import { crearLectorDominios, type LectorDominios } from '../../coordinador/dominios.js';
import { crearLectoresModulos, type LectorEstadoModulos, type LectorModulos } from '../../coordinador/modulos-activos.js';
import { crearLectorComercial, type LectorComercial } from '../../coordinador/comercial.js';
import { crearLectorHojas } from '../../coordinador/lector-hojas.js';
import { crearCatalogoConsola, crearLogoDelNegocio, crearNombreDelNegocio, crearRutaLogoDelNegocio, catalogoParaProformas, negocioParaProformas, crearPuertoReportesPos, almacenCotizacionesDesde, catalogoParaPos, inventariosParaPos, crearLectorVentasRecientes, crearVentaPedido, type FirestoreReportes, type FirestoreVentas, type LogoDelNegocio, type NombreDelNegocio, type PuertoReportesPos } from '../../coordinador/index.js';
import {
  appCheckReal, appCheckSimulado, crearAlmacenMedios, crearColaSitio, crearConstructorSitio, crearConsultaBuild, crearLectorSitios, esEntornoDePruebas, crearAuthMin, crearBaseDatos, crearConsultaSubidas, crearEjecutorRecibos, crearAlmacenVistas, crearGuardarContacto, crearIndiceInvitaciones, crearLimiteTasa,
  crearLecturaProformas, crearLecturaRecibos, crearLectorDisponibilidad, crearLectorLogoPdf, crearProcesadorMedios, recaptchaEnterprise, recaptchaSimulado,
  type BaseDatosFirestore, type Bucket,
} from '../../conectores/firebase/index.js';
import { diaLaPaz, LIMITES_CONSOLA, type AlmacenMedios, type ConsultaSubidas } from '@novutienda/consola';
import { monedaCostoDe, type AlmacenCotizaciones, type AuthMin, type IndiceInvitaciones, type LimiteTasa } from '@novutienda/nucleo';
import type { LectorHojas, PuertoVentaPedido } from '@novutienda/inventarios';
import type { DepsPos } from '@novutienda/pos';
import type { DepsProformas, LecturaProformas, LogoPdf } from '@novutienda/proformas';
import type { EjecutorRecibos, LecturaRecibos } from '@novutienda/recibos';
import type { AlmacenVistas, GuardarContacto, LectorDisponibilidad, VerificadorAppCheck, VerificadorRecaptcha } from '@novutienda/website';
import { exigirBucketPublico, exigirConfiguracionConstructor, modoConstructorSitio, PARAMETROS, REGION, SECRETOS } from './config.js';
import { almacenConstruccionFirestore, type DepsTareaConstruccion } from './construccion-sitio.js';
import { conAvisoInmediato } from './aviso-inmediato-sitio.js';
import { crearDisparadorSitio } from './disparador-sitio.js';
import { emisorEnlaceEmulador, emisorEnlaceFirmado, type EmisorEnlacePdf } from './enlace-pdf.js';
import { MAXIMO_BUSQUEDAS_SERIE_POR_HORA, MAXIMO_BUSQUEDAS_SERIE_POR_MINUTO } from './llamadas/inventarios.js';
import { MAXIMO_CAMBIOS_TIPO_CAMBIO_POR_HORA, VENTANA_TIPO_CAMBIO_MS } from './llamadas/tipo-cambio.js';
import { MAXIMO_CONCILIACIONES_POR_HORA, MAXIMO_INICIOS_SESION_POR_HORA, MAXIMO_RESPALDOS_POR_HORA } from './llamadas/sistema.js';
import { MAXIMO_ACTIVACIONES_POR_HORA, MAXIMO_INVITACIONES_POR_HORA, VENTANA_INVITACIONES_MS } from './llamadas/usuarios.js';
import { lectorRedondeoDe, type LectorRedondeo } from './redondeo.js';

export interface Entorno {
  readonly firestore: Firestore;
  readonly auth: Auth;
  readonly authMin: AuthMin;
  readonly bucket: Bucket;
  readonly db: BaseDatosFirestore;
  readonly almacenCotizaciones: AlmacenCotizaciones;
  readonly catalogo: CatalogoPuerto;
  readonly ejecutorRecibos: EjecutorRecibos;
  readonly lecturaRecibos: LecturaRecibos;
  readonly almacenMedios: AlmacenMedios;
  readonly procesador: ProcesadorMedios;
  readonly consultaSubidas: ConsultaSubidas;
  /** Disparador del sitio para todo lo que agenda (precio vivo, medios, temporizador, diaria): agrupa, sin aviso inmediato. */
  readonly disparadorSitio: DisparadorSitio;
  /** Disparador solo de «Publicar el sitio»: con el aviso inmediato (modo `github`), sale en el acto; sin él, es el mismo `disparadorSitio`. */
  readonly disparadorPublicacion: DisparadorSitio;
  /**
   * Aviso a GitHub para reconstruir el sitio sin esperar el sondeo (S7-3). Opcional: sin él (emulador, pruebas, parámetro o
   * secreto sin cargar) no se avisa y el trabajo `pendiente` lo recoge el sondeo. Solo lo arma `disparoSitioDeConfiguracion`.
   */
  readonly disparoSitio?: DisparoGithub;
  readonly emisorEnlacePdf: EmisorEnlacePdf;
  /** Lector de .xlsx de la importación de Inventarios (adaptador del coordinador, con topes contra archivos no confiables). */
  readonly lectorHojas: LectorHojas;
  /** Consultas de invitaciones (`miembros` en estado `invitado`), para `llamadas/usuarios.ts` y la activación. */
  readonly indiceInvitaciones: IndiceInvitaciones;
  /** Tope de activaciones por uid y hora (clave `activar:{uid}`). */
  readonly limiteActivaciones: LimiteTasa;
  /** Tope de invitaciones y reenvíos por comercio y hora (5). */
  readonly limiteInvitaciones: LimiteTasa;
  /** Tope de búsquedas de serie por el comienzo: 30 por minuto por usuario (clave `serie:{tenant}:{uid}`). */
  readonly limiteBusquedaSerieUsuario: LimiteTasa;
  /** Tope de búsquedas de serie por el comienzo: 300 por hora por tenant (clave `serie:{tenant}`). */
  readonly limiteBusquedaSerieTenant: LimiteTasa;
  /** Tope de cargas y retornos del tipo de cambio manual: 10 por comercio y hora, global entre instancias (en Firestore, sal `tipo-cambio-v1`; clave `tipo-cambio:{tenant}`). */
  readonly limiteTipoCambio: LimiteTasa;
  /** Tope de registros de inicio de sesión (D9): 6 por persona y hora, global (sal `inicio-sesion-v1`; clave `inicio-sesion:{tenant}:{uid}`). */
  readonly limiteInicioSesion: LimiteTasa;
  /** Tope de la copia de seguridad de auditoría (D8): 5 por persona y hora (sal `respaldo-auditoria-v1`). */
  readonly limiteRespaldo: LimiteTasa;
  /** Tope del diagnóstico de conciliación (lee el kardex completo): 10 por comercio y hora (sal `conciliar-v1`; clave `conciliar:{tenant}`). */
  readonly limiteConciliar: LimiteTasa;
  readonly ahora: () => number;
  /** Módulos efectivos del tenant (cache de 60 s por instancia); `undefined` si el tenant no existe o es inválido. */
  readonly modulosDelTenant: LectorModulos;
  /** Igual que `modulosDelTenant` pero con el motivo cuando no hay módulos (lo usa el marco para el propietario). */
  readonly estadoModulosDelTenant: LectorEstadoModulos;
  /** Tenant del host de la petición (`dominios/{host}`, caché de 60 s; `undefined` si no hay mapeo). */
  readonly tenantDelHost: LectorDominios;
  /**
   * Mercados y monedas del tenant (`tenants/{t}`, caché de 60 s; `invalidar()` para pruebas). Falla cerrado: tenant inexistente o
   * documento inválido lanzan `ComercialInvalida`; nunca entrega una configuración por defecto. Firma: `(tenantId: string) => Promise<ConfiguracionComercial>`.
   */
  readonly comercialDelTenant: LectorComercial;
  /** Puerto de Recibos: URL pública del logo subido del negocio (módulo consola), o `null`. Sin `mediosBaseUrl` siempre devuelve `null`. */
  readonly logoDelNegocio: LogoDelNegocio;
  /** Nombre que el comercio escribió en la configuración de la caja, o `null` (nunca lanza). Lo usa la marca del ingreso al panel. */
  readonly nombreDelNegocio: NombreDelNegocio;
  /** Política de redondeo efectiva por moneda de venta del tenant (su configuración; `config/redondeo` la sobrescribe si existe). Un cambio del operador tarda hasta 60 s en propagarse. */
  readonly redondeoDelTenant: LectorRedondeo;
  /** `DepsPos` del tenant, con la política de redondeo de su configuración. */
  depsPos(tenantId: string): Promise<DepsPos>;
  /** Recibo de un pedido de WhatsApp confirmado: el puerto de Inventarios, implementado con el POS. */
  readonly ventaPedido: PuertoVentaPedido;
  /** Dependencias de Cotizaciones (`proformas`): catálogo y datos del negocio de solo lectura. */
  depsProformas(tenantId: string): Promise<DepsProformas>;
  readonly lecturaProformas: LecturaProformas;
  /** Logo del negocio para el PDF de cotizaciones; `null` si no hay o no se pudo preparar (nunca lanza). */
  readonly logoParaPdf: (tenantId: string) => Promise<LogoPdf | null>;
  /** Puerto de los reportes de pos que leen inventarios: categoría y marca vigentes, y costo de lo vendido por venta. */
  readonly reportesPos: PuertoReportesPos;
  readonly leerDisponibilidad: (tenantId: string) => LectorDisponibilidad;
  readonly guardarContacto: (tenantId: string) => GuardarContacto;
  readonly almacenVistas: (tenantId: string) => AlmacenVistas;
}

export interface OpcionesEntorno {
  readonly firestore: Firestore;
  readonly auth: Auth;
  readonly bucket: Bucket;
  /** Bucket público de los medios (solo `publico/medios/`); sin él, el bucket por defecto (emulador y pruebas). */
  readonly bucketPublico?: Bucket;
  readonly ahora?: () => number;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly emisorEnlacePdf?: EmisorEnlacePdf;
  readonly procesador?: ProcesadorMedios;
  /** Origen público de los medios (`MEDIOS_BASE_URL`); vacío o ausente: el logo subido no se entrega a Recibos. */
  readonly mediosBaseUrl?: string;
  /** Disparo de GitHub (doble en pruebas); ausente = sin aviso. */
  readonly disparoSitio?: DisparoGithub;
  /** Aviso inmediato al publicar (modo `github`): el callable deja el trabajo y la marca; el aviso lo envía `avisoSitioInmediato`. Ausente = como siempre. */
  readonly avisoInmediato?: boolean;
  /** Cola de tareas del sitio (modo `google`); ausente = el disparador solo escribe `prog-*`, como siempre. */
  readonly colaSitio?: ColaSitio;
  /** Habilita el plan `pruebas` (`PLAN_PRUEBAS_HABILITADO=si`); ausente o `false`: un tenant con ese plan es inválido. */
  readonly planPruebasHabilitado?: boolean;
}

export function crearEntorno(o: OpcionesEntorno): Entorno {
  const ahora = o.ahora ?? Date.now;
  const env = o.env ?? process.env;
  const db = crearBaseDatos(o.firestore);
  const comercialDelTenant = crearLectorComercial(o.firestore, ahora);
  const redondeoDelTenant = lectorRedondeoDe(db, ahora, comercialDelTenant);
  const emulador = env['FUNCTIONS_EMULATOR'] === 'true';
  const lectoresModulos = crearLectoresModulos(o.firestore, ahora, undefined, o.planPruebasHabilitado === true);
  const rutaLogo = crearRutaLogoDelNegocio({ db, modulosDelTenant: lectoresModulos.modulos, avisar: (m, d) => logger.warn(m, d) });
  const leerLogoPdf = crearLectorLogoPdf(o.bucketPublico ?? o.bucket);
  const disparadorBase = crearDisparadorSitio(o.firestore, ahora, o.colaSitio);
  const depsPos = async (tenantId: string): Promise<DepsPos> => ({
    db, inventarios: inventariosParaPos, catalogo: catalogoParaPos, comercial: await comercialDelTenant(tenantId), redondeo: await redondeoDelTenant(tenantId), ahora,
  });
  return {
    firestore: o.firestore,
    auth: o.auth,
    authMin: crearAuthMin(o.auth),
    bucket: o.bucket,
    db,
    almacenCotizaciones: almacenCotizacionesDesde(db),
    catalogo: crearCatalogoConsola({ db, lector: db }),
    ejecutorRecibos: crearEjecutorRecibos(o.firestore),
    lecturaRecibos: crearLecturaRecibos(o.firestore),
    almacenMedios: crearAlmacenMedios(o.bucket, o.bucketPublico ?? o.bucket),
    procesador: o.procesador ?? crearProcesadorMedios(o.bucket, env),
    consultaSubidas: crearConsultaSubidas(o.firestore),
    disparadorSitio: disparadorBase,
    // Solo «Publicar el sitio» avisa en el acto (decisión de Andres del 03/12/2026): los cambios de precio, redondeo, logo y medios siguen
    // agrupados por el temporizador, así una carga masiva no gasta el tope diario de avisos que necesitan las publicaciones.
    disparadorPublicacion: o.avisoInmediato !== true
      ? disparadorBase
      : conAvisoInmediato(disparadorBase, {
        firestore: o.firestore, ahora, topeDiario: LIMITES_CONSOLA.construccionesPorDia, diaDe: diaLaPaz,
      }),
    ...(o.disparoSitio === undefined ? {} : { disparoSitio: o.disparoSitio }),
    emisorEnlacePdf: o.emisorEnlacePdf ?? (emulador ? emisorEnlaceEmulador(o.bucket) : emisorEnlaceFirmado(o.bucket, ahora)),
    lectorHojas: crearLectorHojas(),
    // La clave es `invitar:{tenantId}` (sin IP ni datos personales): la sal solo separa el espacio de claves, no es secreta.
    indiceInvitaciones: crearIndiceInvitaciones(o.firestore),
    limiteInvitaciones: crearLimiteTasa(o.firestore, { maximo: MAXIMO_INVITACIONES_POR_HORA, ventanaMs: VENTANA_INVITACIONES_MS, sal: 'invitaciones-v1' }),
    limiteActivaciones: crearLimiteTasa(o.firestore, { maximo: MAXIMO_ACTIVACIONES_POR_HORA, ventanaMs: VENTANA_INVITACIONES_MS, sal: 'invitaciones-v1' }),
    limiteBusquedaSerieUsuario: crearLimiteTasa(o.firestore, { maximo: MAXIMO_BUSQUEDAS_SERIE_POR_MINUTO, ventanaMs: 60_000, sal: 'busqueda-serie-usuario-v1' }),
    limiteBusquedaSerieTenant: crearLimiteTasa(o.firestore, { maximo: MAXIMO_BUSQUEDAS_SERIE_POR_HORA, ventanaMs: 3_600_000, sal: 'busqueda-serie-tenant-v1' }),
    limiteTipoCambio: crearLimiteTasa(o.firestore, { maximo: MAXIMO_CAMBIOS_TIPO_CAMBIO_POR_HORA, ventanaMs: VENTANA_TIPO_CAMBIO_MS, sal: 'tipo-cambio-v1' }),
    limiteInicioSesion: crearLimiteTasa(o.firestore, { maximo: MAXIMO_INICIOS_SESION_POR_HORA, ventanaMs: 3_600_000, sal: 'inicio-sesion-v1' }),
    limiteRespaldo: crearLimiteTasa(o.firestore, { maximo: MAXIMO_RESPALDOS_POR_HORA, ventanaMs: 3_600_000, sal: 'respaldo-auditoria-v1' }),
    limiteConciliar: crearLimiteTasa(o.firestore, { maximo: MAXIMO_CONCILIACIONES_POR_HORA, ventanaMs: 3_600_000, sal: 'conciliar-v1' }),
    ahora,
    modulosDelTenant: lectoresModulos.modulos,
    estadoModulosDelTenant: lectoresModulos.estado,
    tenantDelHost: crearLectorDominios(o.firestore, ahora),
    comercialDelTenant,
    logoDelNegocio: crearLogoDelNegocio({ db, modulosDelTenant: lectoresModulos.modulos, baseMedios: o.mediosBaseUrl ?? '', avisar: (m, d) => logger.warn(m, d) }),
    nombreDelNegocio: crearNombreDelNegocio({ db, modulosDelTenant: lectoresModulos.modulos, comercialDelTenant, avisar: (m, d) => logger.warn(m, d) }),
    redondeoDelTenant,
    reportesPos: crearPuertoReportesPos(o.firestore as unknown as FirestoreReportes, async (t) => monedaCostoDe(await comercialDelTenant(t))),
    depsPos,
    ventaPedido: crearVentaPedido({
      avisar: (m, d) => logger.warn(m, d),
      modulosDelTenant: lectoresModulos.modulos, depsPos, ventasRecientes: crearLectorVentasRecientes(o.firestore as unknown as FirestoreVentas), ahora,
    }),
    depsProformas: async (tenantId) => ({
      db, catalogo: catalogoParaProformas, negocio: negocioParaProformas, comercial: await comercialDelTenant(tenantId), redondeo: await redondeoDelTenant(tenantId), ahora,
    }),
    lecturaProformas: crearLecturaProformas(o.firestore),
    logoParaPdf: async (tenantId) => {
      const ruta = await rutaLogo(tenantId);
      if (ruta === null) return null;
      try {
        return await leerLogoPdf(ruta);
      } catch (err) {
        logger.warn('cotización: no se pudo preparar el logo; el PDF sale sin él', { tenantId, error: err instanceof Error ? err.name : 'desconocido' });
        return null;
      }
    },
    leerDisponibilidad: (tenantId) => crearLectorDisponibilidad(o.firestore, tenantId),
    guardarContacto: (tenantId) => crearGuardarContacto(o.firestore, tenantId),
    almacenVistas: (tenantId) => crearAlmacenVistas(o.firestore, tenantId),
  };
}

/**
 * Disparo de GitHub según la configuración, o `undefined` si queda deshabilitado (parámetro o secreto vacíos o con forma
 * inválida, emulador o pruebas: ahí nunca se llama a la red real). `avisar` recibe un texto fijo, nunca el valor del token.
 * `ambiente` es el de estas funciones (AMBIENTE_DISPARO_SITIO o, vacío, CONSTRUCTOR_SITIO_APP_ENV, que fija preparar-despliegue-firebase.sh según el
 * despliegue): en production el dispatch lleva `ambiente: production`; un valor desconocido deshabilita el disparo.
 */
export function disparoSitioDeConfiguracion(
  repo: string,
  token: string,
  env: Readonly<Record<string, string | undefined>>,
  avisar: (mensaje: string) => void,
  ambiente = 'staging',
  rapido = false,
): DisparoGithub | undefined {
  if (esEntornoDePruebas(env)) return undefined;
  const r = repo.trim();
  const t = token.trim();
  if (r === '' || t === '') {
    avisar('disparo de reconstrucción deshabilitado: falta GITHUB_REPO_SITIO o GITHUB_DISPARO_SITIO');
    return undefined;
  }
  if (!repoValido(r) || !tokenValido(t)) {
    avisar('disparo de reconstrucción deshabilitado: GITHUB_REPO_SITIO o GITHUB_DISPARO_SITIO tienen una forma inválida');
    return undefined;
  }
  const a = ambiente.trim();
  if (!ambienteValido(a)) {
    avisar('disparo de reconstrucción deshabilitado: CONSTRUCTOR_SITIO_APP_ENV no es staging, production ni produccion-comun');
    return undefined;
  }
  return crearDisparoGithub({ repo: r, token: t, ambiente: a, ...(rapido ? { intentos: 1, tiempoMaximoMs: TIEMPO_AVISO_INMEDIATO_MS } : {}) });
}

/** Tiempo máximo del único intento del aviso inmediato: quien publica nunca espera más de esto por GitHub. */
export const TIEMPO_AVISO_INMEDIATO_MS = 5000;

let disparoRapidoUnico: { readonly valor: DisparoGithub | undefined } | undefined;

/** Disparo del aviso inmediato (un intento, 5 s, sin reintentos); el temporizador conserva los suyos. */
export function disparoInmediatoDeLaInstancia(): DisparoGithub | undefined {
  if (process.env['GITHUB_DISPARO_SITIO'] === undefined) return undefined; // función sin el secreto vinculado: ni se lee ni hace ruido
  disparoRapidoUnico ??= {
    valor: disparoSitioDeConfiguracion(
      PARAMETROS.githubRepoSitio.value(), SECRETOS.disparoSitio.value(), process.env, () => undefined,
      PARAMETROS.ambienteDisparoSitio.value() || PARAMETROS.constructorSitioAppEnv.value(), true,
    ),
  };
  return disparoRapidoUnico.valor;
}

let disparoUnico: { readonly valor: DisparoGithub | undefined } | undefined;

/** Disparo de esta instancia (una sola construcción y un solo log informativo por instancia). Solo `temporizadorSitio` y `avisoSitioInmediato` tienen el secreto. */
export function disparoSitioDeLaInstancia(): DisparoGithub | undefined {
  if (process.env['GITHUB_DISPARO_SITIO'] === undefined) return undefined; // función sin el secreto vinculado: ni se lee ni hace ruido
  disparoUnico ??= {
    valor: disparoSitioDeConfiguracion(
      PARAMETROS.githubRepoSitio.value(), SECRETOS.disparoSitio.value(), process.env, (m) => logger.info(m),
      PARAMETROS.ambienteDisparoSitio.value() || PARAMETROS.constructorSitioAppEnv.value(),
    ),
  };
  return disparoUnico.valor;
}

/** Nombre de la función que atiende las tareas de construcción (su cola de Cloud Tasks lleva el mismo nombre). */
export const FUNCION_TAREA_SITIO = 'construirSitio';

/** Modo de esta instancia: `google` solo con el valor exacto del parámetro. */
export const constructorSitioEsGoogle = (): boolean => modoConstructorSitio(PARAMETROS.constructorSitioModo.value()) === 'google';


const tokenDeLaInstancia = async (): Promise<string> => {
  const credencial = getApps()[0]?.options.credential;
  if (credencial === undefined) throw new Error('sin credenciales');
  return (await credencial.getAccessToken()).access_token;
};

let lectorSitios: ReturnType<typeof crearLectorSitios> | undefined;

/**
 * Sitios por tenant (`SITIOS_TENANT`), leídos de Secret Manager en tiempo de ejecución con caché por instancia. Solo en modo `google`:
 * no es un `defineSecret`, así el despliegue en modo `github` no exige que el secreto exista.
 */
export function sitiosDeLaInstancia(): ReturnType<ReturnType<typeof crearLectorSitios>> {
  lectorSitios ??= crearLectorSitios({ proyecto: proyectoDeLaInstancia(), nombre: 'SITIOS_TENANT', tokenAcceso: tokenDeLaInstancia });
  return lectorSitios();
}

/**
 * Nombre de la tarea que encola la red de seguridad. Lleva un tramo de 5 minutos: Cloud Tasks no deja reusar un nombre durante ~60 minutos y
 * `crearColaSitio` ignora «ya existe», así que sin el tramo un reintento de la red dentro de esa hora quedaría mudo. Dentro del mismo tramo
 * sigue siendo idempotente.
 */
export const nombreTareaRed = (tenantId: string, trabajoId: string, ahora: number): string =>
  `sitio-${tenantId}-red-${trabajoId}-${String(Math.floor(ahora / 300_000))}`.replace(/[^A-Za-z0-9_-]/g, '_');

/** Consulta `builds.get` con el token de esta instancia (la de `avisoConstruccionSitio`, con cuenta propia). */
export const consultaBuildDeLaInstancia = (): ReturnType<typeof crearConsultaBuild> =>
  crearConsultaBuild({ proyecto: proyectoDeLaInstancia(), tokenAcceso: tokenDeLaInstancia });

const colaSitioReal = (): ColaSitio => crearColaSitio(getFunctions().taskQueue(`locations/${REGION}/functions/${FUNCION_TAREA_SITIO}`));

/**
 * Dependencias de la construcción en Cloud Build, o `undefined` en modo `github` (todo queda como antes y no se lee ningún secreto).
 * En modo `google` falla cerrado si falta algún parámetro. Tampoco se llama a la nube aquí: el token se pide al lanzar.
 */
export function construccionDeLaInstancia(e: Entorno, delegar = false): DepsTareaConstruccion | undefined {
  if (!constructorSitioEsGoogle()) return undefined;
  const c = exigirConfiguracionConstructor({
    proyecto: proyectoDeLaInstancia(),
    imagen: PARAMETROS.constructorSitioImagen.value(), cuenta: PARAMETROS.constructorSitioCuenta.value(), cuentaFn: PARAMETROS.cuentaFnConstructor.value(),
    maquina: PARAMETROS.constructorSitioMaquina.value(), appEnv: PARAMETROS.constructorSitioAppEnv.value(), apiKey: PARAMETROS.viteFirebaseApiKey.value(),
    appId: PARAMETROS.viteFirebaseAppId.value(), recaptcha: PARAMETROS.viteRecaptchaSitio.value(),
    panel: PARAMETROS.sitioPanelId.value(), mediosBaseUrl: PARAMETROS.mediosBaseUrl.value(),
  });
  const real = crearConstructorSitio({
    proyecto: c.proyecto, imagen: c.imagen, cuentaServicio: c.cuentaServicio, entorno: c.entorno, sitios: sitiosDeLaInstancia,
    ...(c.maquina === undefined ? {} : { maquina: c.maquina }),
    tokenAcceso: tokenDeLaInstancia,
  });
  return {
    almacen: almacenConstruccionFirestore(e.firestore),
    reloj: { ahora: e.ahora },
    imagenActual: c.imagen,
    db: e.db,
    disparador: e.disparadorSitio,
    // Modo «delegar» (temporizador, cuenta general): no se lanza ningún build; se encola la tarea de `construirSitio`, que lanza con la cuenta
    // propia del constructor. Sin `constructorSitio`, `lanzarSiguiente` no toma el bloqueo.
    ...(delegar
      ? { encolarLanzamiento: (t: string, trabajoId: string) => colaSitioReal().encolar({ nombre: nombreTareaRed(t, trabajoId, e.ahora()), tenantId: t, para: e.ahora() }) }
      : { constructorSitio: real }),
  };
}

/** El aviso inmediato rige solo en modo `github`, con repositorio configurado y fuera de pruebas (ahí nunca se toca la red). */
export const avisoInmediatoActivo = (): boolean =>
  !constructorSitioEsGoogle() && !esEntornoDePruebas(process.env) && PARAMETROS.githubRepoSitio.value().trim() !== '';

let unico: Entorno | undefined;

/** El plan `pruebas` solo se habilita con el valor exacto `si` (sin mayúsculas, espacios ni sinónimos). */
export function planPruebasHabilitado(valor: string): boolean {
  return valor === 'si';
}


/** Entorno de producción (o del emulador): una sola instancia por proceso. */
export function entorno(): Entorno {
  if (unico === undefined) {
    if (getApps().length === 0) initializeApp();
    const env = {
      ...process.env,
      FFMPEG_PATH: PARAMETROS.ffmpegPath.value() || undefined,
      FFPROBE_PATH: PARAMETROS.ffprobePath.value() || undefined,
    };
    const almacenamiento = getStorage();
    const bucket = almacenamiento.bucket();
    // Falla cerrado: fuera de pruebas sin bucket público válido y distinto no hay entorno (nunca se publica en el por defecto).
    const nombrePublico = exigirBucketPublico(PARAMETROS.mediosBucketPublico.value(), bucket.name, esEntornoDePruebas(process.env));
    const bucketPublico = nombrePublico === '' ? bucket : almacenamiento.bucket(nombrePublico);
    const procesador = crearProcesadorMedios(bucket, env, esEntornoDePruebas(process.env) ? undefined : logger);
    unico = crearEntorno({ firestore: getFirestore(), auth: getAuth(), bucket, bucketPublico, env, procesador, mediosBaseUrl: PARAMETROS.mediosBaseUrl.value(), planPruebasHabilitado: planPruebasHabilitado(PARAMETROS.planPruebasHabilitado.value()),
      ...(constructorSitioEsGoogle() ? { colaSitio: colaSitioReal() } : { avisoInmediato: avisoInmediatoActivo() }) });
  }
  return unico;
}

/** Verificadores del sitio según la configuración (`real` o `simulado`; el simulado solo existe en pruebas). */
export function verificadoresSitio(env: Readonly<Record<string, string | undefined>> = process.env): {
  readonly appCheck: VerificadorAppCheck;
  readonly recaptcha: VerificadorRecaptcha;
} {
  const appCheck = PARAMETROS.appCheckModo.value() === 'simulado' ? appCheckSimulado(env) : appCheckReal(getAppCheck(), { consumir: true }); // el único uso es /api/contacto: un token por envío
  let recaptcha: VerificadorRecaptcha;
  if (PARAMETROS.recaptchaModo.value() === 'simulado') recaptcha = recaptchaSimulado(env);
  else {
    const app = getApps()[0];
    const credencial = app?.options.credential;
    const proyecto = env['GCLOUD_PROJECT'] ?? env['GOOGLE_CLOUD_PROJECT'] ?? '';
    recaptcha = recaptchaEnterprise({
      proyecto,
      claveSitio: PARAMETROS.recaptchaClaveSitio.value(),
      tokenAcceso: async () => {
        if (credencial === undefined) throw new Error('sin credenciales');
        return (await credencial.getAccessToken()).access_token;
      },
    });
  }
  return { appCheck, recaptcha };
}
