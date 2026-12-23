// Arma un proyecto de producción de un cliente a partir de lo que staging tiene: crea solo lo que falta. Idempotente.
//
//   node scripts/armar-produccion.mjs --proyecto <id-produccion> [--staging <id>] [--repo <dueño/repo>] [--sitio-panel <id> --sitio <id>]
//        simulacro (por omisión): lee, imprime el plan paso por paso y su huella; no escribe nada.
//   node scripts/armar-produccion.mjs … [--entorno <nombre> [--entorno-sitio <nombre>] [--sufijo-repositorio <_SUFIJO>]]
//        otra producción (la común): el Environment de GitHub y las variables de repositorio dejan de ser los fijos del primer cliente (producción dedicada).
//   node scripts/armar-produccion.mjs … --perfil comun [--presupuesto <monto> [--moneda <ISO>]]
//        producción común: además arma PITR de 7 días y respaldo diario de 14 días en Firestore (D6), el presupuesto con avisos al 50, 90
//        y 100 % (solo si se indica el monto) y App Check exigido en Firestore y Storage (solo si ya hay una app con reCAPTCHA; si no, paso
//        manual). Las políticas de alerta (alertas.md) quedan como paso manual: necesitan el correo del canal.
//   node scripts/armar-produccion.mjs … --aplicar --confirmar-produccion [--confirmar-plan <huella>]
//        aplica. Cada paso imprime qué va a hacer y pide confirmación: en una terminal, «si» por paso; sin terminal, solo con
//        --confirmar-plan y la huella exacta del simulacro (si el plan cambió entre el simulacro y la aplicación, no aplica nada).
//
// El plan sale de las diferencias que BLOQUEAN en `paridad-produccion.mjs` (misma lectura, misma lista de explicadas), así que no
// hay una segunda lista que mantener: lo que la paridad exige es lo que este script crea. Cubre lo aprendido en el primer pase del
// primer cliente (02-03/12/2026): APIs, cuentas, rol propio `despliegueFuncionesIam` con los permisos de Cloud Run, Cloud Tasks y
// Pub/Sub, `roles/cloudbuild.builds.builder` de la cuenta de cómputo, secretos (incluido `GITHUB_DISPARO_SITIO` con el marcador
// `pendiente`), `run.invoker` de cada función ya creada, buckets y su IAM, sitios de Hosting, dominios de Auth, WIF por subject
// del Environment, política de limpieza de imágenes y las variables de GitHub de valor fijo. Lo que exige a una persona o un
// valor que no se puede derivar (facturación, bucket por defecto de Storage, apps web y reCAPTCHA, App Check, el PAT del disparo,
// SITIOS_TENANT y los textos del negocio) sale como paso MANUAL con su referencia en docs/produccion/pase-a-staging.md.
// Nunca quita permisos, salvo el `principalSet` del repositorio en las cuentas de producción (primer-tag.md, «Orden del WIF»).
// Nunca imprime valores de secretos (se generan en memoria y van por stdin) ni identificadores (todo pasa por `sanear`).
// Códigos de salida: 0 = nada pendiente o todo aplicado; 1 = quedan pasos (simulacro, rechazados o manuales); 2 = error.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { evaluar, leerArgumentos as leerArgumentosParidad } from './paridad-produccion.mjs';
import {
  CUENTA_REAL_PROD, ENTORNOS_POR_OMISION, PERMISOS_EXTRA_ROL_DESPLIEGUE, PERMISOS_FIJOS_ROL_DESPLIEGUE, REGION, ROL_DESPLIEGUE, SERVICIOS_APP_CHECK_EXIGIDOS, clienteGcp, miembroReal, nombreRepositorio, repoPorDefecto, sanear, sanearError, tokenGcp,
} from './produccion-estado.mjs';

export const USO_ARMAR = 'uso: node scripts/armar-produccion.mjs --proyecto <id-produccion> [--staging <id>] [--repo <dueño/repo>] [--sitio-panel <id> --sitio <id>] [--entorno <nombre> [--entorno-sitio <nombre>] [--sufijo-repositorio <_SUFIJO>]] [--perfil dedicada|comun [--presupuesto <monto> [--moneda <ISO>]]] [--aplicar --confirmar-produccion [--confirmar-plan <huella>]]\nSimulacro por omisión. Varias corridas: cada una crea lo que la anterior habilitó, hasta que el plan queda vacío.';
const ORDEN = ['api', 'firestore', 'firestore-resiliencia', 'cuenta', 'rol-propio', 'iam-proyecto', 'iam-cuenta', 'wif', 'bucket', 'iam-bucket', 'secreto', 'iam-secreto', 'hosting', 'auth', 'artefactos', 'run-invoker', 'scheduler', 'presupuesto', 'app-check', 'github', 'manual'];
const SECRETO_MARCADOR = { GITHUB_DISPARO_SITIO: 'pendiente' };

export function leerArgumentos(args, env = process.env) {
  const propios = [];
  const resto = [];
  let huella;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--aplicar' || args[i] === '--confirmar-produccion') propios.push(args[i]);
    else if (args[i] === '--confirmar-plan') {
      huella = args[i + 1];
      if (!huella || !/^[0-9a-f]{12}$/.test(huella)) throw new Error('--confirmar-plan necesita la huella de 12 caracteres del simulacro');
      i += 1;
    } else resto.push(args[i]);
  }
  const base = leerArgumentosParidad(resto, env);
  if (base.ayuda) return { ayuda: true };
  const r = { ...base, aplicar: propios.includes('--aplicar'), confirmarProduccion: propios.includes('--confirmar-produccion'), huella };
  if (r.json) throw new Error('--json no aplica a este script');
  if (r.aplicar && !r.confirmarProduccion) throw new Error('aplicar en producción exige --confirmar-produccion');
  if (!r.aplicar && (r.confirmarProduccion || huella)) throw new Error('--confirmar-produccion y --confirmar-plan solo valen con --aplicar');
  return r;
}

const gcloud = (...a) => ({ programa: 'gcloud', args: a });
const firebase = (...a) => ({ programa: 'firebase', args: a });
const ghCmd = (...a) => ({ programa: 'gh', args: a });

/** Roles de proyecto que este script nunca da solo, aunque staging los tenga: los decide Andres (paso manual). */
const ROLES_SOLO_MANUAL = /^roles\/(editor|owner|iam\.serviceAccountUser|iam\.serviceAccountTokenCreator|iam\.securityAdmin|secretmanager\.secretAccessor|resourcemanager\..*)$/;
/** `*.admin` de proyecto permitidos (los que documenta pase-a-staging.md 5-6 y primer-tag.md); cualquier otro, manual. */
const ADMIN_PERMITIDOS = new Set(['sa:despliegue|roles/firebasehosting.admin', 'sa:despliegue-sitio|roles/firebasehosting.admin', 'sa:despliegue|roles/cloudscheduler.admin', 'sa:despliegue|roles/firebaserules.admin', 'sa:novutienda-funciones|roles/firebaseauth.admin']);

/**
 * Motivo por el que un vínculo copiado de staging NO se aplica solo (o undefined si se puede). Evita copiar a producción algo
 * amplio o público que staging tenga por error: lo público solo se acepta en la lectura de un objeto de medios y en invocar Cloud Run.
 */
export function motivoManual(categoria, miembro, rol, recurso) {
  if (miembro === 'allUsers' || miembro === 'allAuthenticatedUsers') {
    if (categoria === 'iam-bucket' && recurso === 'medios' && miembro === 'allUsers' && rol === 'roles/storage.legacyObjectReader') return undefined;
    if (categoria === 'run-invoker' && miembro === 'allUsers' && rol === 'roles/run.invoker') return undefined;
    return 'acceso público que no es la lectura de medios ni la invocación de una función: decisión de Andres';
  }
  if (categoria === 'iam-proyecto') {
    if (ROLES_SOLO_MANUAL.test(rol)) return 'rol amplio a nivel de proyecto: decisión de Andres (la documentación lo da sobre una cuenta, no sobre el proyecto)';
    if (/\.admin$/.test(rol) && !ADMIN_PERMITIDOS.has(`${miembro}|${rol}`)) return 'rol de administración no documentado: decisión de Andres';
  }
  if ((categoria === 'iam-cuenta' || categoria === 'iam-secreto') && /^roles\/(owner|editor)$/.test(rol)) return 'rol amplio: decisión de Andres';
  return undefined;
}

/**
 * Traduce las diferencias que bloquean a pasos. `ctx` = `{ proyecto, numero, staging, repo, sujeto, prod, stg, sitiosProd }`.
 * Cada paso: `{ id, grupo, descripcion, comando?: {programa,args,entrada?}, accion?: async () => void, manual?: string }`.
 */
export function planificar(diferencias, ctx) {
  const entornos = ctx.entornos ?? ENTORNOS_POR_OMISION;
  const pasos = new Map();
  const add = (p) => { if (!pasos.has(p.id)) pasos.set(p.id, p); };
  const P = ctx.proyecto;
  const manual = (d, texto) => add({ id: `manual:${d.categoria}:${d.clave}`, grupo: 'manual', descripcion: `[${d.categoria}] ${d.clave}${d.detalle ? ` — ${d.detalle}` : ''}`, manual: texto });
  const cuentaCorreo = (l) => miembroReal(l, ctx)?.replace(/^serviceAccount:/, '');
  const rolReal = (r) => (r.startsWith('propio:') ? `projects/${P}/roles/${r.slice(7)}` : r);
  const subject = (env) => `principal://iam.googleapis.com/projects/${ctx.numero}/locations/global/workloadIdentityPools/${ctx.pool}/subject/${ctx.sujeto}:environment:${entornos[env] ?? env}`;

  for (const d of diferencias.filter((x) => x.bloquea)) {
    const partes = d.clave.split('|');
    switch (d.categoria) {
      case 'api':
        add({ id: `api:${d.clave}`, grupo: 'api', descripcion: `habilitar la API ${d.clave}`, comando: gcloud('services', 'enable', d.clave, '--project', P) });
        break;
      case 'cuenta': {
        if (!d.clave.startsWith('sa:') || d.tipo !== 'falta') { manual(d, 'cuenta que no se crea con este script'); break; }
        const nombre = CUENTA_REAL_PROD[d.clave] ?? d.clave.slice(3);
        add({ id: `cuenta:${d.clave}`, grupo: 'cuenta', descripcion: `crear la cuenta de servicio ${d.clave}`, comando: gcloud('iam', 'service-accounts', 'create', nombre, '--project', P, `--display-name=NovuTienda ${nombre}`) });
        break;
      }
      case 'rol-propio': {
        const permisos = [...new Set([...(ctx.stg.rolesPropios?.get(d.clave) ?? []), ...(d.clave === ROL_DESPLIEGUE ? [...PERMISOS_FIJOS_ROL_DESPLIEGUE, ...PERMISOS_EXTRA_ROL_DESPLIEGUE] : [])])].sort();
        add({ id: `rol-propio:${d.clave}`, grupo: 'rol-propio', descripcion: `crear el rol propio ${d.clave} con ${permisos.length} permisos (${permisos.join(', ')})`, comando: gcloud('iam', 'roles', 'create', d.clave, '--project', P, `--title=NovuTienda ${d.clave}`, `--permissions=${permisos.join(',')}`, '--stage=GA') });
        break;
      }
      case 'rol-propio-permiso':
        add({ id: `rol-propio-permiso:${d.clave}`, grupo: 'rol-propio', descripcion: `agregar el permiso ${partes[1]} al rol propio ${partes[0]}`, comando: gcloud('iam', 'roles', 'update', partes[0], '--project', P, `--add-permissions=${partes[1]}`) });
        break;
      case 'iam-proyecto': {
        const [miembro, rol, cond] = partes;
        const real = miembroReal(miembro, ctx);
        if (cond || !real) { manual(d, 'vínculo con condición o miembro sin traducción: darlo a mano en IAM del proyecto'); break; }
        const motivo = motivoManual('iam-proyecto', miembro, rol);
        if (motivo) { manual(d, motivo); break; }
        add({ id: `iam-proyecto:${d.clave}`, grupo: 'iam-proyecto', descripcion: `dar ${rol} a ${miembro} en el proyecto`, comando: gcloud('projects', 'add-iam-policy-binding', P, `--member=${real}`, `--role=${rolReal(rol)}`, '--condition=None', '--quiet') });
        break;
      }
      case 'iam-cuenta': {
        const [cuenta, miembro, rol] = partes;
        const correo = cuentaCorreo(cuenta);
        const real = miembroReal(miembro, ctx);
        if (!correo || !real) { manual(d, 'vínculo sobre una cuenta o con un miembro sin traducción'); break; }
        if (miembro.startsWith('wif:')) { manual(d, 'identidad federada: la gestiona la regla de WIF'); break; }
        const motivo = motivoManual('iam-cuenta', miembro, rol);
        if (motivo) { manual(d, motivo); break; }
        add({ id: `iam-cuenta:${d.clave}`, grupo: 'iam-cuenta', descripcion: `dar ${rol} a ${miembro} sobre la cuenta ${cuenta}`, comando: gcloud('iam', 'service-accounts', 'add-iam-policy-binding', correo, '--project', P, `--member=${real}`, `--role=${rol}`, '--condition=None') });
        break;
      }
      case 'secreto':
        if (d.tipo !== 'falta') { manual(d, 'revisar el secreto'); break; }
        add(pasoSecreto(d.clave, P));
        break;
      case 'iam-secreto': {
        const [s, miembro, rol] = partes;
        const real = miembroReal(miembro, ctx);
        if (!real) { manual(d, 'miembro sin traducción'); break; }
        const motivo = motivoManual('iam-secreto', miembro, rol);
        if (motivo) { manual(d, motivo); break; }
        add({ id: `iam-secreto:${d.clave}`, grupo: 'iam-secreto', descripcion: `dar ${rol} a ${miembro} sobre el secreto ${s}`, comando: gcloud('secrets', 'add-iam-policy-binding', s, '--project', P, `--member=${real}`, `--role=${rol}`, '--condition=None') });
        break;
      }
      case 'bucket':
        if (d.clave === 'medios') add(pasoBucketMedios(P));
        else manual(d, d.clave === 'predeterminado' ? 'bucket por defecto: consola de Firebase → Storage → Comenzar, en us-east1 (pase-a-staging.md 3.2)' : 'bucket que no crea este script');
        break;
      case 'iam-bucket': {
        const [b, miembro, rol] = partes;
        const nombre = ctx.prod.buckets?.get(b)?.nombre ?? (b === 'medios' ? `${P}-medios` : undefined);
        const real = miembroReal(miembro, ctx);
        if (!nombre || !real) { manual(d, 'bucket o miembro sin traducción'); break; }
        const motivo = motivoManual('iam-bucket', miembro, rol, b);
        if (motivo) { manual(d, motivo); break; }
        add({ id: `iam-bucket:${d.clave}`, grupo: 'iam-bucket', descripcion: `dar ${rol} a ${miembro} sobre el bucket ${b}`, comando: gcloud('storage', 'buckets', 'add-iam-policy-binding', `gs://${nombre}`, `--member=${real}`, `--role=${rol}`) });
        break;
      }
      case 'run-invoker': {
        const [svc, miembro, rol] = partes;
        const real = miembroReal(miembro, ctx);
        if (!real) { manual(d, 'miembro sin traducción'); break; }
        const motivo = motivoManual('run-invoker', miembro, rol);
        if (motivo) { manual(d, motivo); break; }
        add({ id: `run-invoker:${d.clave}`, grupo: 'run-invoker', descripcion: `dar ${rol} a ${miembro} sobre la función ${svc} (firebase-tools solo lo pone al crearla)`, comando: gcloud('run', 'services', 'add-iam-policy-binding', svc, '--project', P, `--region=${REGION}`, `--member=${real}`, `--role=${rol}`) });
        break;
      }
      case 'scheduler': {
        const v = ctx.stg.scheduler?.get(d.clave);
        if (!v || d.tipo === 'sobra') { manual(d, 'tarea que solo está en producción: revisar a mano'); break; }
        if (d.campos?.includes('estado')) { manual(d, 'la tarea está pausada o activa distinto que en staging: `gcloud scheduler jobs pause|resume`, con el «sí» de Andres'); break; }
        const args = argsScheduler(v, ctx);
        if (!args) { manual(d, 'la tarea usa una cuenta o un formato que no se traduce'); break; }
        const verbo = d.tipo === 'falta' ? 'create' : 'update';
        if (verbo === 'update' && !v.reintentos) args.push('--clear-max-retry-attempts', '--clear-max-retry-duration', '--clear-min-backoff', '--clear-max-backoff', '--clear-max-doublings');
        add({ id: `scheduler:${d.clave}`, grupo: 'scheduler', descripcion: `${verbo === 'create' ? 'crear' : 'igualar'} la tarea de Cloud Scheduler ${d.clave} como en staging (${v.horario}, ${v.zona})`, comando: gcloud('scheduler', 'jobs', verbo, 'http', d.clave, '--project', P, `--location=${REGION}`, ...args) });
        break;
      }
      case 'artefactos':
        add({ id: 'artefactos:limpieza', grupo: 'artefactos', descripcion: 'fijar la política de limpieza de imágenes de Functions (1 día)', comando: firebase('functions:artifacts:setpolicy', '--location', REGION, '--days', '1', '--project', P, '--force') });
        break;
      case 'firestore':
        if (d.tipo === 'falta') add({ id: 'firestore:base', grupo: 'firestore', descripcion: `crear la base (default) de Firestore en ${REGION} (la ubicación no se puede cambiar)`, comando: gcloud('firestore', 'databases', 'create', '--project', P, `--location=${REGION}`, '--type=firestore-native') });
        else manual(d, 'la base existe con otra ubicación o tipo: no se corrige; decisión de Andres');
        break;
      case 'regla':
        reglaAPaso(d, partes, ctx, { add, manual, subject, entornos });
        break;
      case 'github':
        githubAPaso(d, partes, ctx, { add, manual });
        break;
      case 'funcion':
        manual(d, 'la función existe en staging y no en producción: la crea el tag (no este script)');
        break;
      case 'wif':
        manual(d, 'pool o proveedor de WIF: setup-oidc-gcp.sh del estándar (pase-a-staging.md 5) y luego atar por subject');
        break;
      case 'auth-proveedor':
        manual(d, 'proveedor de Auth: consola de Firebase → Authentication (pase-a-staging.md 3.3)');
        break;
      case 'app-check':
        if (ctx.perfil === 'comun' && partes[0] === 'exigencia') { appCheckExigido(partes[1], ctx, { add, manual, d }); break; }
        manual(d, 'apps web, claves de reCAPTCHA Enterprise y App Check: pase-a-staging.md 8');
        break;
      default:
        manual(d, 'sin paso automático: revisar a mano');
    }
  }
  return [...pasos.values()].sort((a, b) => ORDEN.indexOf(a.grupo) - ORDEN.indexOf(b.grupo) || a.id.localeCompare(b.id));
}

/** Banderas de `gcloud scheduler jobs create|update http` con los valores de staging, traducidos al proyecto de producción. */
export function argsScheduler(v, ctx) {
  const real = (u) => u.split('<PROYECTO>').join(ctx.proyecto).split('<NUM>').join(ctx.numero);
  const cuenta = miembroReal(v.cuenta, ctx)?.replace(/^serviceAccount:/, '');
  // Solo la forma que firebase-tools usa para las programadas v2: la URL de Functions de ESTE proyecto. Cualquier otra (p. ej. un
  // `*.run.app`, cuyo hash es propio del proyecto de origen) haría que producción invoque otro proyecto: queda manual.
  const propia = new RegExp(`^https://${REGION}-${ctx.proyecto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.cloudfunctions\\.net/[A-Za-z0-9_-]+$`);
  if (!cuenta || !propia.test(real(v.uri)) || !propia.test(real(v.audiencia || v.uri))) return undefined;
  const a = [`--schedule=${v.horario}`, `--time-zone=${v.zona}`, `--uri=${real(v.uri)}`, `--http-method=${v.metodo || 'POST'}`, `--oidc-service-account-email=${cuenta}`, `--oidc-token-audience=${real(v.audiencia || v.uri)}`];
  if (v.plazo) a.push(`--attempt-deadline=${v.plazo}`);
  if (v.reintentos) {
    const r = JSON.parse(v.reintentos);
    if (r.retryCount !== undefined) a.push(`--max-retry-attempts=${r.retryCount}`);
    if (r.maxRetryDuration) a.push(`--max-retry-duration=${r.maxRetryDuration}`);
    if (r.minBackoffDuration) a.push(`--min-backoff=${r.minBackoffDuration}`);
    if (r.maxBackoffDuration) a.push(`--max-backoff=${r.maxBackoffDuration}`);
    if (r.maxDoublings !== undefined) a.push(`--max-doublings=${r.maxDoublings}`);
  }
  return a;
}

function pasoSecreto(nombre, P) {
  const marcador = SECRETO_MARCADOR[nombre];
  return {
    id: `secreto:${nombre}`,
    grupo: 'secreto',
    descripcion: marcador
      ? `crear el secreto ${nombre} con el marcador «${marcador}» (el código lo trata como inválido y deja el disparo deshabilitado hasta cargar el token; pase-a-staging.md 7.1)`
      : `crear el secreto ${nombre} con un valor aleatorio de 32 bytes, réplica en ${REGION} (no se muestra)`,
    comando: { ...gcloud('secrets', 'create', nombre, '--project', P, '--replication-policy=user-managed', `--locations=${REGION}`, '--data-file=-'), entrada: () => marcador ?? randomBytes(32).toString('hex') },
  };
}

function pasoBucketMedios(P) {
  return { id: 'bucket:medios', grupo: 'bucket', descripcion: `crear el bucket público de medios en ${REGION}, acceso uniforme y sin versionado (la lectura pública va en su propio paso)`, comando: gcloud('storage', 'buckets', 'create', `gs://${P}-medios`, '--project', P, `--location=${REGION}`, '--uniform-bucket-level-access') };
}

function reglaAPaso(d, partes, ctx, { add, manual, subject, entornos = ENTORNOS_POR_OMISION }) {
  const P = ctx.proyecto;
  const [tipo, a, b] = partes;
  if (tipo === 'wif' && partes.length === 2) {
    const env = a === 'sa:despliegue' ? 'production' : 'produccion-sitio';
    const real = entornos[env];
    if (!ctx.pool || !ctx.sujeto) { manual(d, 'falta el pool de WIF o el subject del repositorio'); return; }
    add({ id: `wif:${a}`, grupo: 'wif', descripcion: `atar la cuenta ${a} al subject del Environment ${real} (workloadIdentityUser)`, comando: gcloud('iam', 'service-accounts', 'add-iam-policy-binding', miembroReal(a, ctx).replace(/^serviceAccount:/, ''), '--project', P, `--member=${subject(env)}`, '--role=roles/iam.workloadIdentityUser', '--condition=None') });
  } else if (tipo === 'wif' && b === 'wif:repositorio' && ctx.pool && ctx.repo) {
    add({ id: `wif-quitar:${a}`, grupo: 'wif', descripcion: `QUITAR de la cuenta ${a} el acceso de todo el repositorio (principalSet): el subject del Environment lo reemplaza`, comando: gcloud('iam', 'service-accounts', 'remove-iam-policy-binding', miembroReal(a, ctx).replace(/^serviceAccount:/, ''), '--project', P, `--member=principalSet://iam.googleapis.com/projects/${ctx.numero}/locations/global/workloadIdentityPools/${ctx.pool}/attribute.repository/${ctx.repo}`, '--role=roles/iam.workloadIdentityUser', '--condition=None') });
  } else if (tipo === 'cuenta') {
    add({ id: `cuenta:${a}`, grupo: 'cuenta', descripcion: `crear la cuenta de servicio ${a}`, comando: gcloud('iam', 'service-accounts', 'create', CUENTA_REAL_PROD[a] ?? a.slice(3), '--project', P, `--display-name=NovuTienda ${CUENTA_REAL_PROD[a] ?? a.slice(3)}`) });
    if (a === 'sa:despliegue-sitio') add({ id: 'iam-proyecto:sa:despliegue-sitio|roles/firebasehosting.admin', grupo: 'iam-proyecto', descripcion: 'dar roles/firebasehosting.admin (solo ese) a sa:despliegue-sitio', comando: gcloud('projects', 'add-iam-policy-binding', P, `--member=${miembroReal(a, ctx)}`, '--role=roles/firebasehosting.admin', '--condition=None', '--quiet') });
  } else if (tipo === 'secreto') add(pasoSecreto(a, P));
  else if (tipo === 'bucket' && a === 'medios' && partes.length === 2) add(pasoBucketMedios(P));
  else if (tipo === 'firestore' && a === 'base') add({ id: 'firestore:base', grupo: 'firestore', descripcion: `crear la base (default) de Firestore en ${REGION}`, comando: gcloud('firestore', 'databases', 'create', '--project', P, `--location=${REGION}`, '--type=firestore-native') });
  else if (tipo === 'rol-propio') {
    const actuales = ctx.prod.rolesPropios?.get(ROL_DESPLIEGUE);
    const faltan = (b === 'fijos' ? d.permisos : PERMISOS_EXTRA_ROL_DESPLIEGUE).filter((p) => !actuales?.has(p));
    if (actuales) add({ id: `rol-propio-permiso:${ROL_DESPLIEGUE}|${b}|${faltan.join(',')}`, grupo: 'rol-propio', descripcion: `agregar ${faltan.join(', ')} al rol propio ${ROL_DESPLIEGUE}`, comando: gcloud('iam', 'roles', 'update', ROL_DESPLIEGUE, '--project', P, `--add-permissions=${faltan.join(',')}`) });
    else manual(d, 'el rol propio se crea en su propio paso (rol-propio)');
  } else if (tipo === 'hosting' && (a === 'panel' || a === 'sitio') && partes.length === 2) {
    const id = ctx.sitiosProd?.[a];
    if (!id) manual(d, 'indique --sitio-panel y --sitio');
    else add({ id: `hosting:${a}`, grupo: 'hosting', descripcion: `crear el sitio de Hosting del ${a}`, comando: firebase('hosting:sites:create', id, '--project', P) });
  } else if (tipo === 'auth' && ctx.sitiosProd) {
    const papel = a.split('.')[0];
    const id = ctx.sitiosProd[papel];
    if (!id) { manual(d, 'indique --sitio-panel y --sitio'); return; }
    add({ id: `auth:${a}:${id}`, grupo: 'auth', descripcion: `agregar ${a} a los dominios autorizados de Auth`, accion: async () => agregarDominioAuth(ctx, `${id}.web.app`) });
  } else if (tipo === 'hosting' && b === 'portada-previa') {
    manual(d, 'Hosting no borra versiones (deshabilitar el sitio también crea una). Decisión de Andres: un sitio nuevo para el tenant (pase-a-staging.md 4) y actualizar FIREBASE_SITE_SITIO y SITIOS_TENANT');
  } else if (tipo === 'pitr') {
    add({ id: 'firestore-pitr', grupo: 'firestore-resiliencia', descripcion: 'activar la recuperación a un momento dado (PITR, 7 días) en Firestore', comando: gcloud('firestore', 'databases', 'update', '--database=(default)', '--enable-pitr', '--project', P) });
  } else if (tipo === 'respaldo' && a === 'ausente') {
    add({ id: 'firestore-respaldo-diario', grupo: 'firestore-resiliencia', descripcion: 'programar el respaldo diario de Firestore, guardado 14 días', comando: gcloud('firestore', 'backups', 'schedules', 'create', '--database=(default)', '--recurrence=daily', '--retention=14d', '--project', P) });
  } else if (tipo === 'respaldo') {
    manual(d, 'ya hay respaldos programados con otra frecuencia o retención: no se tocan solos; decisión de Andres (`gcloud firestore backups schedules list|update|delete`)');
  } else if (tipo === 'presupuesto' && a === 'ausente') {
    const cuenta = ctx.prod.cuentaFacturacion;
    if (!ctx.presupuesto) manual(d, 'falta el monto mensual: Andres lo define y se pasa con --presupuesto <monto> (no se inventa)');
    else if (!cuenta) manual(d, 'no se pudo leer la cuenta de facturación del proyecto: vincule la facturación y vuelva a correr');
    else {
      add({
        id: 'presupuesto:mensual', grupo: 'presupuesto',
        descripcion: `crear el presupuesto mensual de ${ctx.presupuesto.monto} ${ctx.presupuesto.moneda} con avisos al 50, 90 y 100 % (por correo a los administradores de facturación)`,
        comando: gcloud('billing', 'budgets', 'create', `--billing-account=${cuenta}`, '--display-name=NovuTienda produccion', `--budget-amount=${ctx.presupuesto.monto}${ctx.presupuesto.moneda}`, '--threshold-rule=percent=0.5', '--threshold-rule=percent=0.9', '--threshold-rule=percent=1.0', `--filter-projects=projects/${ctx.numero}`),
      });
    }
  } else if (tipo === 'presupuesto') {
    manual(d, 'ya hay un presupuesto del proyecto que no coincide (umbrales o monto): se corrige en la consola de Facturación o con `gcloud billing budgets update`, con el «sí» de Andres');
  } else if (tipo === 'alerta') {
    manual(d, 'crear la política y el canal de correo como describe docs/produccion/alertas.md (necesita el correo del destinatario, que no se guarda en el repositorio)');
  } else if (tipo === 'app-check' && a === 'exigido') {
    appCheckExigido(b, ctx, { add, manual, d });
  } else if (tipo === 'facturacion') {
    manual(d, `Andres vincula la facturación: https://console.cloud.google.com/billing/linkedaccount?project=${P}`);
  } else if (tipo === 'bucket' && a === 'predeterminado') {
    manual(d, 'consola de Firebase → Storage → Comenzar, en us-east1 (pase-a-staging.md 3.2)');
  } else manual(d, 'regla de producción sin paso automático: corregir a mano y volver a correr la paridad');
}

/**
 * Paso que pone App Check en modo exigido en un servicio. Solo si ya hay una app web con reCAPTCHA: exigir antes dejaría fuera al
 * panel y al sitio (los pedidos sin token se rechazan).
 */
function appCheckExigido(servicio, ctx, { add, manual, d }) {
  if (!SERVICIOS_APP_CHECK_EXIGIDOS.includes(servicio)) { manual(d, 'servicio de App Check que este script no exige solo'); return; }
  if (!(ctx.prod.appCheck?.conRecaptcha > 0)) { manual(d, 'primero registre la app web con reCAPTCHA Enterprise en App Check (pase-a-staging.md 8): exigir sin ella dejaría fuera al panel y al sitio'); return; }
  add({ id: `app-check-exigido:${servicio}`, grupo: 'app-check', descripcion: `poner App Check en modo exigido en ${servicio}`, accion: async () => exigirAppCheck(ctx, servicio) });
}

async function exigirAppCheck(ctx, servicio) {
  const { llamar } = clienteGcp(ctx.token, ctx.proyecto);
  await llamar('app-check', `https://firebaseappcheck.googleapis.com/v1/projects/${ctx.numero}/services/${servicio}?updateMask=enforcementMode`, { metodo: 'PATCH', cuerpo: { enforcementMode: 'ENFORCED' } });
}

/** Valores fijos que el documento exige; el resto de las variables y secretos de GitHub son datos del cliente (pasos manuales). */
function valoresFijos(ctx) {
  const base = `https://storage.googleapis.com/${ctx.proyecto}-medios`;
  return {
    production: {
      FIREBASE_DEPLOY_ONLY: 'hosting:panel,functions,firestore,storage',
      FIREBASE_DEPLOY_FORCE: 'true',
      APP_CHECK_EXIGIDO: 'true',
      MEDIOS_BUCKET_PUBLICO: `${ctx.proyecto}-medios`,
      MEDIOS_BASE_URL: base,
      SITIO_REPO_GITHUB: ctx.repo,
      ...(ctx.sitiosProd?.panel ? { FIREBASE_SITE_PANEL: ctx.sitiosProd.panel, PANEL_URL: `https://${ctx.sitiosProd.panel}.web.app` } : {}),
      ...(ctx.sitiosProd?.sitio ? { FIREBASE_SITE_SITIO: ctx.sitiosProd.sitio } : {}),
    },
    'produccion-sitio': { MEDIOS_BASE_URL: base, ...(ctx.sitiosProd?.panel ? { FIREBASE_SITE_PANEL: ctx.sitiosProd.panel } : {}) },
    repositorio: { [nombreRepositorio('VITE_MEDIOS_BASE_URL_PROD', ctx.sufijo)]: `${base}/` },
  };
}

function githubAPaso(d, partes, ctx, { add, manual }) {
  const [destino, tipo, nombre] = partes;
  const valor = tipo === 'variables' ? valoresFijos(ctx)[destino]?.[nombre] : undefined;
  if (valor === undefined) { manual(d, 'dato del cliente: cargarlo en GitHub por tubería, sin mostrarlo (primer-tag.md, «Variables y secretos»)'); return; }
  const env = destino === 'repositorio' ? [] : ['--env', (ctx.entornos ?? ENTORNOS_POR_OMISION)[destino] ?? destino];
  add({ id: `github:${d.clave}`, grupo: 'github', descripcion: `cargar la variable ${nombre} en ${destino} con su valor fijo del documento`, comando: ghCmd('variable', 'set', nombre, '--repo', ctx.repo, ...env, '--body', valor) });
}

async function agregarDominioAuth(ctx, dominio) {
  const { llamar } = clienteGcp(ctx.token, ctx.proyecto);
  const url = `https://identitytoolkit.googleapis.com/admin/v2/projects/${ctx.proyecto}/config`;
  const c = await llamar('auth', url);
  const dominios = new Set(c.authorizedDomains ?? []);
  if (dominios.has(dominio)) return;
  await llamar('auth', `${url}?updateMask=authorizedDomains`, { metodo: 'PATCH', cuerpo: { authorizedDomains: [...dominios, dominio] } });
}

/**
 * Cómo se confirma cada paso. Con --confirmar-plan la huella debe coincidir SIEMPRE (con o sin terminal); sin ella, solo en una
 * terminal se pregunta paso por paso. Devuelve `{ interactivo }` o `{ rechazo }`.
 */
export function modoConfirmacion({ tty, huellaArg, huella }) {
  if (huellaArg !== undefined) return huellaArg === huella ? { interactivo: false } : { rechazo: 'la huella no coincide con el plan actual: el plan cambió, vuelva a correr el simulacro' };
  if (!tty) return { rechazo: 'sin terminal, el plan se confirma con --confirmar-plan y la huella del simulacro' };
  return { interactivo: true };
}

/** Huella del plan: cambia si cambia cualquier paso automático (id o comando). Los valores de secretos no entran (se generan al aplicar). */
export function huellaPlan(pasos) {
  const h = createHash('sha256');
  for (const p of pasos.filter((x) => !x.manual)) h.update(`${p.id}\n${p.comando ? [p.comando.programa, ...p.comando.args].join(' ') : `accion:${p.descripcion}`}\n`);
  return h.digest('hex').slice(0, 12);
}

const mostrarComando = (c) => (c ? `${c.programa} ${c.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}${c.entrada ? '  (valor por stdin, no se muestra)' : ''}` : '(llamada a la API de Identity Toolkit)');

async function ejecutar(p, contextos) {
  if (p.accion) return p.accion();
  const r = spawnSync(p.comando.programa, p.comando.args, { input: p.comando.entrada ? p.comando.entrada() : undefined, stdio: ['pipe', 'ignore', 'pipe'], encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`falló (código ${r.status}): ${sanearError((r.stderr ?? '').split('\n').filter(Boolean).slice(-2).join(' '), ...contextos)}`);
}

async function main() {
  let a;
  try {
    a = leerArgumentos(process.argv.slice(2));
    if (a.ayuda) { console.log(USO_ARMAR); process.exit(0); }
    a.repo ??= repoPorDefecto();
    if (!a.repo) throw new Error('indique --repo <dueño/repo>');
  } catch (e) {
    console.error(`armar-produccion: ${e.message}`);
    process.exit(2);
  }
  const token = tokenGcp();
  let r;
  try {
    r = await evaluar({ ...a, token });
  } catch (e) {
    console.error(sanear(`armar-produccion: ${e.message}`, { proyecto: a.proyecto }, { proyecto: a.staging }));
    process.exit(2);
  }
  const ctxSanear = [r.ctxProd, r.ctxStg, { sitios: r.sitiosProd, extra: r.idsRepo }];
  const s = (t) => sanear(t, ...ctxSanear);
  const pool = [...(r.prod.wif?.values() ?? [])][0]?.pool;
  const ctx = {
    proyecto: a.proyecto, numero: r.ctxProd.numero, repo: a.repo, token, stg: r.stg, prod: r.prod, sitiosProd: r.sitiosProd, pool,
    sujeto: r.ghEstado.sujeto, entornos: r.ghEstado.entornos, sufijo: a.sufijo, perfil: a.perfil, presupuesto: a.presupuesto,
  };
  const pasos = planificar(r.diferencias, ctx);
  const huella = huellaPlan(pasos);
  const auto = pasos.filter((p) => !p.manual);
  const manuales = pasos.filter((p) => p.manual);

  console.log(s(`Armado de producción — ${a.aplicar ? 'APLICAR' : 'simulacro (no escribe nada)'}`));
  if (r.errores.length) console.log(s(`Aviso: ${r.errores.length} lecturas fallidas (${r.errores.join('; ')}). Con las APIs recién habilitadas, vuelva a correr el script.`));
  console.log(s(`Pasos automáticos: ${auto.length} · manuales: ${manuales.length} · huella del plan: ${huella}`));
  for (const p of auto) console.log(s(`\n[${p.id}]\n  qué hace: ${p.descripcion}\n  comando:  ${mostrarComando(p.comando)}`));
  for (const p of manuales) console.log(s(`\n[MANUAL] ${p.descripcion}\n  ${p.manual}`));

  if (!a.aplicar) {
    console.log(s(`\nSimulacro: nada escrito. Para aplicar este plan exacto: --aplicar --confirmar-produccion --confirmar-plan ${huella}`));
    process.exit(pasos.length ? 1 : 0);
  }
  const modo = modoConfirmacion({ tty: Boolean(process.stdin.isTTY && process.stdout.isTTY), huellaArg: a.huella, huella });
  if (modo.rechazo) {
    console.error(`armar-produccion: ${modo.rechazo}. No se aplicó nada.`);
    process.exit(1);
  }
  const rl = modo.interactivo ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
  let aplicados = 0;
  let rechazados = 0;
  for (const p of auto) {
    console.log(s(`\n→ [${p.id}] ${p.descripcion}\n  ${mostrarComando(p.comando)}`));
    if (rl) {
      const resp = (await rl.question('  ¿Aplicar este paso? Escriba «si» para aplicarlo: ')).trim().toLowerCase();
      if (resp !== 'si' && resp !== 'sí') { rechazados += 1; console.log('  omitido'); continue; }
    } else console.log(`  confirmado por la huella ${huella} (coincide con el plan actual)`);
    try {
      await ejecutar(p, ctxSanear);
      aplicados += 1;
      console.log('  hecho');
    } catch (e) {
      console.error(s(`  ${e.message}`));
      console.error('armar-produccion: se detiene en el primer fallo; corrija y vuelva a correr (es idempotente).');
      rl?.close();
      process.exit(2);
    }
  }
  rl?.close();
  console.log(`\nAplicados: ${aplicados} · omitidos: ${rechazados} · manuales pendientes: ${manuales.length}.`);
  console.log('Vuelva a correr el simulacro: lo que depende de un recurso recién creado (permisos sobre cuentas o buckets nuevos, la lectura pública de medios) aparece recién en la corrida siguiente. Termina cuando el plan queda vacío y scripts/paridad-produccion.mjs da verde.');
  process.exit(rechazados || manuales.length ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
