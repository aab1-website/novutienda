// Arma un proyecto de producción de un cliente a partir de lo que staging tiene: crea solo lo que falta. Idempotente.
//
//   node scripts/armar-produccion.mjs --proyecto <id-produccion> [--staging <id>] [--repo <dueño/repo>] [--sitio-panel <id> --sitio <id>]
//        simulacro (por omisión): lee, imprime el plan paso por paso y su huella; no escribe nada.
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
  CUENTA_REAL_PROD, PERMISOS_EXTRA_ROL_DESPLIEGUE, REGION, ROL_DESPLIEGUE, clienteGcp, gh, miembroReal, repoPorDefecto, sanear, tokenGcp,
} from './produccion-estado.mjs';

const ORDEN = ['api', 'firestore', 'cuenta', 'rol-propio', 'iam-proyecto', 'iam-cuenta', 'wif', 'bucket', 'iam-bucket', 'secreto', 'iam-secreto', 'hosting', 'auth', 'artefactos', 'run-invoker', 'github', 'manual'];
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
  const r = { ...leerArgumentosParidad(resto, env), aplicar: propios.includes('--aplicar'), confirmarProduccion: propios.includes('--confirmar-produccion'), huella };
  if (r.json) throw new Error('--json no aplica a este script');
  if (r.aplicar && !r.confirmarProduccion) throw new Error('aplicar en producción exige --confirmar-produccion');
  if (!r.aplicar && (r.confirmarProduccion || huella)) throw new Error('--confirmar-produccion y --confirmar-plan solo valen con --aplicar');
  return r;
}

const gcloud = (...a) => ({ programa: 'gcloud', args: a });
const firebase = (...a) => ({ programa: 'firebase', args: a });
const ghCmd = (...a) => ({ programa: 'gh', args: a });

/**
 * Traduce las diferencias que bloquean a pasos. `ctx` = `{ proyecto, numero, staging, repo, sujeto, prod, stg, sitiosProd }`.
 * Cada paso: `{ id, grupo, descripcion, comando?: {programa,args,entrada?}, accion?: async () => void, manual?: string }`.
 */
export function planificar(diferencias, ctx) {
  const pasos = new Map();
  const add = (p) => { if (!pasos.has(p.id)) pasos.set(p.id, p); };
  const P = ctx.proyecto;
  const manual = (d, texto) => add({ id: `manual:${d.categoria}:${d.clave}`, grupo: 'manual', descripcion: `[${d.categoria}] ${d.clave}${d.detalle ? ` — ${d.detalle}` : ''}`, manual: texto });
  const cuentaCorreo = (l) => miembroReal(l, ctx)?.replace(/^serviceAccount:/, '');
  const rolReal = (r) => (r.startsWith('propio:') ? `projects/${P}/roles/${r.slice(7)}` : r);
  const subject = (env) => `principal://iam.googleapis.com/projects/${ctx.numero}/locations/global/workloadIdentityPools/${ctx.pool}/subject/${ctx.sujeto}:environment:${env}`;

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
        const permisos = [...(ctx.stg.rolesPropios?.get(d.clave) ?? []), ...(d.clave === ROL_DESPLIEGUE ? PERMISOS_EXTRA_ROL_DESPLIEGUE : [])].sort();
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
        add({ id: `iam-proyecto:${d.clave}`, grupo: 'iam-proyecto', descripcion: `dar ${rol} a ${miembro} en el proyecto`, comando: gcloud('projects', 'add-iam-policy-binding', P, `--member=${real}`, `--role=${rolReal(rol)}`, '--condition=None', '--quiet') });
        break;
      }
      case 'iam-cuenta': {
        const [cuenta, miembro, rol] = partes;
        const correo = cuentaCorreo(cuenta);
        const real = miembroReal(miembro, ctx);
        if (!correo || !real) { manual(d, 'vínculo sobre una cuenta o con un miembro sin traducción'); break; }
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
        if (b === 'predeterminado' && /^all(Authenticated)?Users$/.test(miembro)) { manual(d, 'nunca se abre el bucket por defecto'); break; }
        add({ id: `iam-bucket:${d.clave}`, grupo: 'iam-bucket', descripcion: `dar ${rol} a ${miembro} sobre el bucket ${b}`, comando: gcloud('storage', 'buckets', 'add-iam-policy-binding', `gs://${nombre}`, `--member=${real}`, `--role=${rol}`) });
        break;
      }
      case 'run-invoker': {
        const [svc, miembro, rol] = partes;
        const real = miembroReal(miembro, ctx);
        if (!real) { manual(d, 'miembro sin traducción'); break; }
        add({ id: `run-invoker:${d.clave}`, grupo: 'run-invoker', descripcion: `dar ${rol} a ${miembro} sobre la función ${svc} (firebase-tools solo lo pone al crearla)`, comando: gcloud('run', 'services', 'add-iam-policy-binding', svc, '--project', P, `--region=${REGION}`, `--member=${real}`, `--role=${rol}`) });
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
        reglaAPaso(d, partes, ctx, { add, manual, subject });
        break;
      case 'github':
        githubAPaso(d, partes, ctx, { add, manual });
        break;
      case 'funcion':
        manual(d, 'la función existe en staging y no en producción: la crea el tag (no este script)');
        break;
      case 'wif':
        manual(d, 'pool o proveedor de WIF: /home/andres-alberdi/SeguridadGeneral/03-scripts/setup-oidc-gcp.sh (pase-a-staging.md 5) y luego atar por subject');
        break;
      case 'auth-proveedor':
        manual(d, 'proveedor de Auth: consola de Firebase → Authentication (pase-a-staging.md 3.3)');
        break;
      case 'app-check':
        manual(d, 'apps web, claves de reCAPTCHA Enterprise y App Check: pase-a-staging.md 8');
        break;
      default:
        manual(d, 'sin paso automático: revisar a mano');
    }
  }
  return [...pasos.values()].sort((a, b) => ORDEN.indexOf(a.grupo) - ORDEN.indexOf(b.grupo) || a.id.localeCompare(b.id));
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

function reglaAPaso(d, partes, ctx, { add, manual, subject }) {
  const P = ctx.proyecto;
  const [tipo, a, b] = partes;
  if (tipo === 'wif' && partes.length === 2) {
    const env = a === 'sa:despliegue' ? 'production' : 'produccion-sitio';
    if (!ctx.pool || !ctx.sujeto) { manual(d, 'falta el pool de WIF o el subject del repositorio'); return; }
    add({ id: `wif:${a}`, grupo: 'wif', descripcion: `atar la cuenta ${a} al subject del Environment ${env} (workloadIdentityUser)`, comando: gcloud('iam', 'service-accounts', 'add-iam-policy-binding', miembroReal(a, ctx).replace(/^serviceAccount:/, ''), '--project', P, `--member=${subject(env)}`, '--role=roles/iam.workloadIdentityUser', '--condition=None') });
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
    const faltan = PERMISOS_EXTRA_ROL_DESPLIEGUE.filter((p) => !actuales?.has(p));
    if (actuales) add({ id: `rol-propio-permiso:${ROL_DESPLIEGUE}|run`, grupo: 'rol-propio', descripcion: `agregar ${faltan.join(', ')} al rol propio ${ROL_DESPLIEGUE}`, comando: gcloud('iam', 'roles', 'update', ROL_DESPLIEGUE, '--project', P, `--add-permissions=${faltan.join(',')}`) });
    else manual(d, 'el rol propio se crea en su propio paso (rol-propio)');
  } else if (tipo === 'hosting' && (a === 'panel' || a === 'sitio') && partes.length === 2) {
    const id = ctx.sitiosProd?.[a];
    if (!id) manual(d, 'indique --sitio-panel y --sitio');
    else add({ id: `hosting:${a}`, grupo: 'hosting', descripcion: `crear el sitio de Hosting del ${a}`, comando: firebase('hosting:sites:create', id, '--project', P) });
  } else if (tipo === 'auth' && ctx.sitiosProd) {
    const papel = a.split('.')[0];
    const id = ctx.sitiosProd[papel];
    if (!id) { manual(d, 'indique --sitio-panel y --sitio'); return; }
    add({ id: `auth:${a}`, grupo: 'auth', descripcion: `agregar ${a} a los dominios autorizados de Auth`, accion: async () => agregarDominioAuth(ctx, `${id}.web.app`) });
  } else if (tipo === 'hosting' && b === 'portada-previa') {
    manual(d, 'Hosting no borra versiones. Decisión de Andres: usar un sitio nuevo para el tenant, o deshabilitar el sitio (`firebase hosting:disable`) y confirmar que el arranque lo acepta');
  } else if (tipo === 'facturacion') {
    manual(d, `Andres vincula la facturación: https://console.cloud.google.com/billing/linkedaccount?project=${P}`);
  } else if (tipo === 'bucket' && a === 'predeterminado') {
    manual(d, 'consola de Firebase → Storage → Comenzar, en us-east1 (pase-a-staging.md 3.2)');
  } else manual(d, 'regla de producción sin paso automático: corregir a mano y volver a correr la paridad');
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
    repositorio: { VITE_MEDIOS_BASE_URL_PROD: `${base}/` },
  };
}

function githubAPaso(d, partes, ctx, { add, manual }) {
  const [destino, tipo, nombre] = partes;
  const valor = tipo === 'variables' ? valoresFijos(ctx)[destino]?.[nombre] : undefined;
  if (valor === undefined) { manual(d, 'dato del cliente: cargarlo en GitHub por tubería, sin mostrarlo (primer-tag.md, «Variables y secretos»)'); return; }
  const env = destino === 'repositorio' ? [] : ['--env', destino];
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

/** Huella del plan: cambia si cambia cualquier paso automático (id o comando). Los valores de secretos no entran (se generan al aplicar). */
export function huellaPlan(pasos) {
  const h = createHash('sha256');
  for (const p of pasos.filter((x) => !x.manual)) h.update(`${p.id}\n${p.comando ? [p.comando.programa, ...p.comando.args].join(' ') : 'accion'}\n`);
  return h.digest('hex').slice(0, 12);
}

const mostrarComando = (c) => (c ? `${c.programa} ${c.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}${c.entrada ? '  (valor por stdin, no se muestra)' : ''}` : '(llamada a la API de Identity Toolkit)');

async function ejecutar(p) {
  if (p.accion) return p.accion();
  const r = spawnSync(p.comando.programa, p.comando.args, { input: p.comando.entrada ? p.comando.entrada() : undefined, stdio: ['pipe', 'ignore', 'pipe'], encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`falló (código ${r.status}): ${(r.stderr ?? '').split('\n').filter(Boolean).slice(-2).join(' ')}`);
}

async function main() {
  let a;
  try {
    a = leerArgumentos(process.argv.slice(2));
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
  const s = (t) => sanear(t, r.ctxProd, r.ctxStg, { sitios: r.sitiosProd });
  const repoInfo = JSON.parse(gh(['api', `repos/${a.repo}`]));
  const pool = [...(r.prod.wif?.values() ?? [])][0]?.pool;
  const ctx = {
    proyecto: a.proyecto, numero: r.ctxProd.numero, repo: a.repo, token, stg: r.stg, prod: r.prod, sitiosProd: r.sitiosProd, pool,
    sujeto: `repo:${repoInfo.owner.login}@${repoInfo.owner.id}/${repoInfo.name}@${repoInfo.id}`,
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
  const tty = process.stdin.isTTY && process.stdout.isTTY;
  if (!tty && a.huella !== huella) {
    console.error(`armar-produccion: sin terminal, cada paso se confirma con --confirmar-plan y la huella del simulacro; ${a.huella ? 'la huella no coincide: el plan cambió, vuelva a correr el simulacro' : 'falta --confirmar-plan'}. No se aplicó nada.`);
    process.exit(1);
  }
  const rl = tty && !a.huella ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
  let aplicados = 0;
  let rechazados = 0;
  for (const p of auto) {
    console.log(s(`\n→ [${p.id}] ${p.descripcion}\n  ${mostrarComando(p.comando)}`));
    if (rl) {
      const resp = (await rl.question('  ¿Aplicar este paso? Escriba «si» para aplicarlo: ')).trim().toLowerCase();
      if (resp !== 'si' && resp !== 'sí') { rechazados += 1; console.log('  omitido'); continue; }
    } else console.log(`  confirmado por la huella ${huella}`);
    try {
      await ejecutar(p);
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
  console.log(`\nAplicados: ${aplicados} · omitidos: ${rechazados} · manuales pendientes: ${manuales.length}. Verifique con scripts/paridad-produccion.mjs.`);
  process.exit(rechazados || manuales.length ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
