// Punto de entrada de las Cloud Functions v2 (región us-east1, Node 22). Todo lo que se exporta aquí se
// despliega; la lógica vive en módulos probados por separado.
//
//  Callables (uno por módulo; contrato en docs/produccion/funciones.md):  pos · inventarios · consola · recibos · proformas · medios
//  HTTP:                                                                   api  (rutas /api/** de Hosting)
//  Eventos:                                                                eventos (bus) · subidaFinalizada (Storage)
//  Programadas:                                                            cotizacion · limpiezaSubidas · temporizadorSitio
import { getApps, initializeApp } from 'firebase-admin/app';
import { logger, setGlobalOptions } from 'firebase-functions';
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onCall, onRequest, type Request } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onObjectFinalized } from 'firebase-functions/v2/storage';
import { limiteMemoria, type LimiteTasa } from '@novutienda/nucleo';
import { tablaDeCallable, horarioDe } from '../../coordinador/encendido.js';
import { crearLimiteTasa, esEntornoDePruebas } from '../../conectores/firebase/index.js';
import { entregarEvento } from './bus.js';
import { enteroDe, exigirConfiguracionDeServicio, OPCIONES_GLOBALES, PARAMETROS, SECRETOS } from './config.js';
import { construccionDeLaInstancia, disparoInmediatoDeLaInstancia, disparoSitioDeLaInstancia, entorno, verificadoresSitio } from './entorno.js';
import { ipDelCliente } from './origen.js';
import { enrutar, type ConfigRouter } from './http/router.js';
import type { PeticionHttp } from './http/tipos.js';
import { accionesConsola } from './llamadas/consola.js';
import { accionesInventarios } from './llamadas/inventarios.js';
import { crearManejador, type TablaImplementaciones } from './llamadas/marco.js';
import { accionesMedios } from './llamadas/medios.js';
import { accionesPos } from './llamadas/pos.js';
import { accionesProformas } from './llamadas/proformas.js';
import { accionesRecibos } from './llamadas/recibos.js';
import { accionesRedondeo } from './llamadas/redondeo.js';
import { accionesSistema } from './llamadas/sistema.js';
import { accionesTipoCambio } from './llamadas/tipo-cambio.js';
import { accionesUsuarios, manejadorActivarInvitaciones } from './llamadas/usuarios.js';
import { avisarMarcaEscrita, reintentarAvisosPendientes } from './aviso-inmediato-sitio.js';
import { ejecutarLimpiezaSubidas, ejecutarTemporizadorSitio } from './programadas/consola.js';
import { ejecutarCotizaciones } from './programadas/cotizacion.js';
import { procesarObjetoSubido } from './trigger-medios.js';

// Los disparadores (Firestore, Storage) necesitan la app por defecto desde el arranque.
if (getApps().length === 0) initializeApp();

// `serviceAccount` sale de un parámetro: vacío = cuenta por defecto (solo emulador y, si se acepta, staging); en producción,
// una cuenta dedicada con roles mínimos (docs/produccion/pase-a-staging.md, paso 6).
setGlobalOptions(OPCIONES_GLOBALES);

const appCheckExigido = (): boolean => PARAMETROS.appCheckExigido.value();
// Roles y `propietario` de cada acción salen del registro (manifiestos); aquí solo se aportan esquema y ejecución. Si no coinciden, el arranque falla.
const callable = (modulo: string, implementaciones: TablaImplementaciones) =>
  crearManejador({ modulo, acciones: tablaDeCallable(modulo, implementaciones), entorno, appCheckExigido });

// ---- Callables ------------------------------------------------------------------------------------------------
// `invoker: 'public'` explícito: el navegador llama sin credencial de Google Cloud; la identidad, App Check, el rol y el encendido por
// tenant se verifican dentro del manejador. Sin esto, Cloud Run responde 401 en un despliegue nuevo (visto en `medios`, 09/11/2026).
export const pos = onCall({ invoker: 'public', memory: '512MiB' }, callable('pos', accionesPos));
export const inventarios = onCall({ invoker: 'public', memory: '512MiB', timeoutSeconds: 120 }, callable('inventarios', accionesInventarios));
// Las acciones de usuarios y de sistema (Central, `llamadas/usuarios.ts` y `llamadas/sistema.ts`) viajan en el callable `consola` para no cambiar el contrato del panel.
export const consola = onCall({ invoker: 'public', memory: '512MiB' }, callable('consola', { ...accionesConsola, ...accionesUsuarios, ...accionesTipoCambio, ...accionesRedondeo, ...accionesSistema }));
// Activación de invitaciones al iniciar sesión: callable propio (sin tenant ni rol); el manejador exige App Check, token vigente y correo verificado.
export const activarInvitaciones = onCall({ invoker: 'public', memory: '512MiB' }, manejadorActivarInvitaciones({ entorno, appCheckExigido }));
export const recibos = onCall({ invoker: 'public', memory: '512MiB' }, callable('recibos', accionesRecibos));
// Cotizaciones a clientes. Se llama `proformas` porque `cotizacion` ya es la programada del tipo de cambio.
export const proformas = onCall({ invoker: 'public', memory: '512MiB' }, callable('proformas', accionesProformas));
export const medios = onCall({ invoker: 'public', memory: '2GiB', timeoutSeconds: 540, maxInstances: 3 }, callable('medios', accionesMedios));

// ---- API HTTP -------------------------------------------------------------------------------------------------
function unico(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function aPeticion(req: Request): PeticionHttp {
  const cabeceras: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) cabeceras[k.toLowerCase()] = unico(v);
  const consulta: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.query)) consulta[k] = typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : undefined;
  const esJson = (cabeceras['content-type'] ?? '').toLowerCase().startsWith('application/json');
  const cuerpoCrudo = req.rawBody instanceof Buffer ? req.rawBody.toString('utf8') : '';
  return {
    metodo: req.method.toUpperCase(),
    ruta: req.path,
    url: req.url,
    consulta,
    cabeceras,
    cuerpoCrudo,
    cuerpo: esJson ? (req.body as unknown) : undefined,
    // Último salto confiable de X-Forwarded-For (ver origen.ts); nunca `fastly-client-ip` ni el primer elemento.
    origen: ipDelCliente(cabeceras['x-forwarded-for'], enteroDe(PARAMETROS.proxySaltos.value(), 2)),
  };
}

// Límites en memoria POR INSTANCIA y por origen, antes de autenticar o de verificar App Check (el límite de Firestore por token se paga con una lectura
// del token y una escritura transaccional). Se crean una vez, con los valores de los parámetros de la primera petición.
let memoria: { readonly novuchat: LimiteTasa; readonly disponibilidad: LimiteTasa; readonly contacto: LimiteTasa; readonly vista: LimiteTasa; readonly vistaGlobal: LimiteTasa; readonly vistaProducto: LimiteTasa; readonly hosts: LimiteTasa; readonly hostsGlobal: LimiteTasa } | undefined;
function limitesEnMemoria(): NonNullable<typeof memoria> {
  memoria ??= {
    novuchat: limiteMemoria(enteroDe(PARAMETROS.novuchatMaximoPorMinuto.value(), 120), 60_000),
    disponibilidad: limiteMemoria(enteroDe(PARAMETROS.disponibilidadMaximoPorMinuto.value(), 60), 60_000),
    contacto: limiteMemoria(enteroDe(PARAMETROS.contactoMaximoPorMinuto.value(), 30), 60_000),
    vista: limiteMemoria(enteroDe(PARAMETROS.vistaMaximoPorMinuto.value(), 30), 60_000),
    vistaGlobal: limiteMemoria(enteroDe(PARAMETROS.vistaGlobalMaximoPorMinuto.value(), 600), 60_000),
    vistaProducto: limiteMemoria(enteroDe(PARAMETROS.vistaMaximoPorHoraYProducto.value(), 2), 3_600_000),
    hosts: limiteMemoria(60, 60_000),
    hostsGlobal: limiteMemoria(300, 60_000),
  };
  return memoria;
}

function configRouter(e: ReturnType<typeof entorno>): ConfigRouter {
  // Falla si falta la sal del límite o la base de medios fuera de las pruebas (nunca un valor por defecto).
  const { sal, mediosBaseUrl } = exigirConfiguracionDeServicio(
    { sal: SECRETOS.salLimite.value(), mediosBaseUrl: PARAMETROS.mediosBaseUrl.value() },
    esEntornoDePruebas(process.env),
  );
  const verificadores = verificadoresSitio();
  return {
    secretoReconstruccion: SECRETOS.reconstruccion.value(),
    limiteContacto: crearLimiteTasa(e.firestore, {
      maximo: enteroDe(PARAMETROS.contactoMaximo.value(), 5), ventanaMs: enteroDe(PARAMETROS.contactoVentanaSeg.value(), 600) * 1000, sal,
    }),
    limiteMemoria: limitesEnMemoria(),
    recaptcha: verificadores.recaptcha,
    appCheck: verificadores.appCheck,
    novuchat: {
      sitioUrl: PARAMETROS.sitioUrl.value().replace(/\/+$/, ''),
      mediosBaseUrl,
      limite: crearLimiteTasa(e.firestore, { maximo: enteroDe(PARAMETROS.novuchatMaximoPorMinuto.value(), 120), ventanaMs: 60_000, sal }),
      secretoPedidos: SECRETOS.pedidos.value(),
      soloDerivada: PARAMETROS.firmaSoloDerivada.value(),
    },
  };
}

// `invoker: 'public'` explícito: Hosting reescribe `/api/**` y `/healthz` a esta función sin credencial, y la
// autenticación (App Check, token NovuChat, firma HMAC) la hace la propia función por ruta. En el primer despliegue a
// staging (05/11/2026) la función quedó sin `allUsers` como invocador y el sitio respondía 403/404 en esas rutas.
/**
 * Cabeceras de seguridad que la función pone en TODA respuesta, también en las de error. Hosting solo agrega las de
 * `firebase.json` a las respuestas 2xx de una reescritura: en staging (05/11/2026) `/api/cotizacion` → 503 y `/api/` → 404
 * salían sin HSTS y el DAST (ZAP 10035) lo marcó FAIL. Mismos valores que la regla `**` del sitio.
 */
export const CABECERAS_SEGURIDAD_API: Readonly<Record<string, string>> = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};

export const api = onRequest(
  { memory: '512MiB', maxInstances: PARAMETROS.apiMaxInstancias, cors: false, invoker: 'public', secrets: [SECRETOS.pedidos, SECRETOS.reconstruccion, SECRETOS.salLimite] },
  async (req, res) => {
    res.set(CABECERAS_SEGURIDAD_API);
    try {
      const e = entorno();
      const r = await enrutar(e, aPeticion(req), configRouter(e));
      res.status(r.status).set(r.headers);
      if (r.cuerpo === undefined) res.end();
      else res.send(typeof r.cuerpo === 'string' ? r.cuerpo : JSON.stringify(r.cuerpo));
    } catch (error) {
      logger.error('error interno en la API', { error: error instanceof Error ? { nombre: error.name, mensaje: error.message } : String(error) });
      res.status(500).set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).send('{"error":"interno"}');
    }
  },
);

// ---- Eventos --------------------------------------------------------------------------------------------------
export const eventos = onDocumentCreated({ document: 'tenants/{tenantId}/eventos/{eventoId}', retry: true, maxInstances: 5 }, async (ev) => {
  const datos = ev.data?.data();
  if (datos === undefined) return;
  await entregarEvento(entorno(), ev.params.tenantId, ev.params.eventoId, datos);
});

export const subidaFinalizada = onObjectFinalized({ memory: '2GiB', timeoutSeconds: 540, maxInstances: 3, retry: false }, async (ev) => {
  const r = await procesarObjetoSubido(entorno(), ev.data.bucket, ev.data.name);
  if (r !== 'ignorada') logger.info('subida procesada', { resultado: r });
});

// ---- Programadas (Cloud Scheduler; horario y zona horaria declarados en los manifiestos) ------------------------------------------------------------
export const cotizacion = onSchedule({ ...horarioDe('cotizacion'), timeoutSeconds: 300, retryCount: 1 }, async () => {
  const r = await ejecutarCotizaciones(entorno());
  logger.info('cotización actualizada', { resultados: r });
});

export const limpiezaSubidas = onSchedule({ ...horarioDe('limpiezaSubidas'), memory: '512MiB', timeoutSeconds: 300 }, async () => {
  logger.info('limpieza de subidas', { resultado: await ejecutarLimpiezaSubidas(entorno()) });
});

// El token de GitHub (DS-3) se vincula SOLO a esta función; sin él (o sin `GITHUB_REPO_SITIO`) el disparo queda deshabilitado.
// En modo `google` la red de seguridad no lanza builds (corre con la cuenta general): deja encolada la tarea de `construirSitio`, que lanza
// con la cuenta propia del constructor (`construccionDeLaInstancia(e, true)`); en `github` todo igual que antes.
export const temporizadorSitio = onSchedule({ ...horarioDe('temporizadorSitio'), secrets: [SECRETOS.disparoSitio] }, async () => {
  const e = entorno();
  const construccion = construccionDeLaInstancia(e, true);
  if (construccion !== undefined) {
    await ejecutarTemporizadorSitio(e, construccion);
    return;
  }
  const disparoSitio = disparoSitioDeLaInstancia();
  await ejecutarTemporizadorSitio(disparoSitio === undefined ? e : { ...e, disparoSitio });
  // Red del aviso inmediato: si el aviso al publicar no salió, se manda ahora (una sola vez para todos los sitios).
  await reintentarAvisosPendientes(e, disparoSitio);
});

// Aviso inmediato a GitHub al publicar (modo `github`): el callable `consola` NO tiene el secreto; solo deja el trabajo y la marca `pendienteAvisoEn`.
// Esta función, con el secreto y la misma cuenta que las demás, manda el aviso (un intento, 5 s) y borra la marca si salió bien. El temporizador queda de red.
export const avisoSitioInmediato = onDocumentWritten(
  { document: 'tenants/{tenantId}/sitio/aviso-github', secrets: [SECRETOS.disparoSitio], retry: false, maxInstances: 5 },
  async (ev) => {
    const despues = ev.data?.after.data();
    // Solo una marca nueva o distinta avisa: el contador, el borrado o una escritura que deja la misma marca no repiten el aviso.
    if (despues?.['pendienteAvisoEn'] === undefined || despues['pendienteAvisoEn'] === ev.data?.before.data()?.['pendienteAvisoEn']) return;
    const resultado = await avisarMarcaEscrita(entorno().firestore, ev.params.tenantId, despues, disparoInmediatoDeLaInstancia());
    logger.info('aviso inmediato del sitio', { resultado });
  },
);

// ---- Construcción del sitio en Cloud Build (DR-CB) ----------------------------------------------------------------------------------------
// `construirSitio` (Cloud Tasks) y `avisoConstruccionSitio` (tema `cloud-builds`): definidas en `funciones-sitio.ts`. En modo `github` salen sin efecto.
export { avisoConstruccionSitio, construirSitio } from './funciones-sitio.js';
