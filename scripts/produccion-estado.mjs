// Estado de un proyecto de producción frente a staging: lectura (solo GET y getIamPolicy), nombres lógicos y comparación.
// Lo usan `scripts/paridad-produccion.mjs` (informe, solo lectura) y `scripts/armar-produccion.mjs` (crea lo que falta).
//
// Origen: el primer pase del primer cliente (02-03/12/2026) falló cinco veces por piezas que staging tenía y nadie había anotado
// (permisos de Cloud Run en el rol propio, `cloudbuild.builds.builder` de la cuenta de cómputo, el secreto `GITHUB_DISPARO_SITIO`,
// los `run.invoker` por función y una portada previa en Hosting). Aquí la referencia es staging, leído en vivo: lo que staging tiene
// y producción no, bloquea, salvo que figure en `EXPLICADAS` con su porqué. Las reglas propias de producción (WIF por subject, sin
// Editor, bucket por defecto privado, Hosting según la fase del pase) van en `reglasProduccion`.
//
// Ningún identificador sale de aquí: proyectos, números, cuentas, buckets y sitios se traducen a nombres lógicos
// (`sa:despliegue`, `agente:gcp-sa-pubsub`, `bucket:medios`, `sitio`), y `sanear` borra cualquier id que quede en un texto.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const REGION = 'us-east1';
export const ID_PROYECTO = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
/** Nombre real de las cuentas de servicio con nombre lógico propio en producción. */
export const CUENTA_REAL_PROD = { 'sa:despliegue': 'deploy-production', 'sa:despliegue-sitio': 'deploy-sitio-production' };
/** Permisos que el rol propio de producción suma a los de staging (staging los obtiene de `roles/run.admin`, que producción no da). */
export const PERMISOS_EXTRA_ROL_DESPLIEGUE = ['run.services.getIamPolicy', 'run.services.setIamPolicy'];
/** Permisos que el rol propio debe tener siempre, tenga staging lo que tenga (pase-a-staging.md 5.2 y el primer pase de producción). */
export const PERMISOS_FIJOS_ROL_DESPLIEGUE = [
  'cloudfunctions.functions.getIamPolicy', 'cloudfunctions.functions.setIamPolicy',
  'cloudtasks.queues.create', 'cloudtasks.queues.get', 'cloudtasks.queues.getIamPolicy', 'cloudtasks.queues.setIamPolicy', 'cloudtasks.queues.update',
  'pubsub.topics.create', 'pubsub.topics.get',
];
export const ROL_DESPLIEGUE = 'despliegueFuncionesIam';
/** Environments de GitHub por omisión (la producción dedicada del primer cliente (producción dedicada)). Una producción común usa otros nombres (`--entorno`). */
export const ENTORNOS_POR_OMISION = { production: 'production', 'produccion-sitio': 'produccion-sitio' };
/** Sufijo de las variables de repositorio de producción (`GCP_PROJECT_ID_PROD`, `VITE_*_PROD`). Otra producción usa otro (`--sufijo-repositorio`). */
export const SUFIJO_POR_OMISION = '_PROD';
/** Nombre del Environment del sitio que corresponde a un Environment de producción: `produccion-sitio` para `production`, `<entorno>-sitio` para otro. */
export const entornoSitioDe = (entorno) => (entorno === 'production' ? 'produccion-sitio' : `${entorno}-sitio`);
/** Nombre de una variable de repositorio de la lista del documento (`*_PROD`) con el sufijo de la producción que se revisa. */
export const nombreRepositorio = (nombre, sufijo = SUFIJO_POR_OMISION) => (nombre.endsWith(SUFIJO_POR_OMISION) ? `${nombre.slice(0, -SUFIJO_POR_OMISION.length)}${sufijo}` : nombre);
/** Decisión D6: recuperación a cualquier momento de los últimos 7 días y respaldo diario guardado 14 días. */
export const PITR_RETENCION_SEG = 7 * 86400;
export const RESPALDO_RETENCION_SEG = 14 * 86400;
/** Avisos de presupuesto exigidos a la producción común (fracción del monto mensual). */
export const UMBRALES_PRESUPUESTO = [0.5, 0.9, 1];
/** Servicios con App Check exigido en la producción común. Functions se exige por `APP_CHECK_EXIGIDO` (variable del Environment), no por servicio. */
export const SERVICIOS_APP_CHECK_EXIGIDOS = ['firestore.googleapis.com', 'firebasestorage.googleapis.com'];
export const APIS_PRODUCCION_COMUN = ['billingbudgets.googleapis.com', 'monitoring.googleapis.com', 'firebaseappcheck.googleapis.com'];
/** Roles que ninguna cuenta de servicio propia puede tener en producción. */
const ROLES_AMPLIOS = new Set(['roles/editor', 'roles/owner']);
const PUBLICOS = new Set(['allUsers', 'allAuthenticatedUsers']);

/** Escapa todo carácter especial de una expresión regular (incluida la barra invertida). */
const escRegex = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------------------------------------------------------- nombres lógicos

/** Contexto de traducción de un proyecto: `{ proyecto, numero, sitios: { panel, sitio } }`. */
export function miembroLogico(miembro, ctx) {
  if (miembro === 'allUsers' || miembro === 'allAuthenticatedUsers') return miembro;
  if (/^(user|group|domain|deleted):/.test(miembro)) return 'persona';
  const conv = /^project(Owner|Editor|Viewer):/.exec(miembro);
  if (conv) return `proyecto:${conv[1].toLowerCase()}`;
  const wif = /^principal:\/\/iam\.googleapis\.com\/projects\/(\d+)\/locations\/global\/workloadIdentityPools\/[^/]+\/subject\/(.*)$/.exec(miembro);
  if (wif) {
    // Solo cuenta como el subject de un Environment si es del pool de ESTE proyecto y del subject inmutable de ESTE repositorio.
    const env = /:environment:([A-Za-z0-9_.-]+)$/.exec(wif[2]);
    const propio = wif[1] === ctx.numero && ctx.sujeto && env && wif[2] === `${ctx.sujeto}:environment:${env[1]}`;
    return propio ? `wif:subject:${env[1]}` : 'wif:subject:otro';
  }
  if (/^principalSet:\/\/iam\.googleapis\.com\/projects\/\d+\/locations\/global\/workloadIdentityPools\/[^/]+\/attribute\.repository\//.test(miembro)) return 'wif:repositorio';
  if (miembro.startsWith('principalSet:') || miembro.startsWith('principal:')) return 'wif:otro';
  const m = /^serviceAccount:(.+)$/.exec(miembro);
  if (!m) return 'otro';
  return cuentaLogica(m[1], ctx);
}

export function cuentaLogica(correo, { proyecto, numero }) {
  const c = correo.toLowerCase();
  if (c === `${numero}-compute@developer.gserviceaccount.com`) return 'sa:computo';
  if (c === `${proyecto}@appspot.gserviceaccount.com`) return 'sa:appengine';
  if (c === `${numero}@cloudbuild.gserviceaccount.com`) return 'sa:cloudbuild-legado';
  if (c === `${numero}@cloudservices.gserviceaccount.com`) return 'sa:apis-google';
  const agente = new RegExp(`^service-${escRegex(numero)}@([a-z0-9-]+)\\.iam\\.gserviceaccount\\.com$`).exec(c);
  if (agente) return `agente:${agente[1]}`;
  const propia = new RegExp(`^([a-z0-9-]+)@${escRegex(proyecto)}\\.iam\\.gserviceaccount\\.com$`).exec(c);
  if (propia) {
    const n = propia[1];
    if (/^deploy-sitio-/.test(n)) return 'sa:despliegue-sitio';
    if (/^deploy-/.test(n)) return 'sa:despliegue';
    if (/^firebase-adminsdk-/.test(n)) return 'sa:firebase-adminsdk';
    return `sa:${n}`;
  }
  return 'sa:externa';
}

/** Traducción inversa (producción): de nombre lógico a miembro IAM real. Devuelve undefined si no se puede derivar. */
export function miembroReal(logico, { proyecto, numero }) {
  if (logico === 'allUsers' || logico === 'allAuthenticatedUsers') return logico;
  if (logico === 'sa:computo') return `serviceAccount:${numero}-compute@developer.gserviceaccount.com`;
  if (logico === 'sa:appengine') return `serviceAccount:${proyecto}@appspot.gserviceaccount.com`;
  if (logico === 'sa:cloudbuild-legado') return `serviceAccount:${numero}@cloudbuild.gserviceaccount.com`;
  if (logico.startsWith('agente:')) return `serviceAccount:service-${numero}@${logico.slice(7)}.iam.gserviceaccount.com`;
  if (logico.startsWith('sa:') && !['sa:externa', 'sa:apis-google', 'sa:firebase-adminsdk'].includes(logico)) {
    return `serviceAccount:${CUENTA_REAL_PROD[logico] ?? logico.slice(3)}@${proyecto}.iam.gserviceaccount.com`;
  }
  return undefined;
}

export function rolLogico(rol) {
  const m = /^projects\/[^/]+\/roles\/(.+)$/.exec(rol);
  return m ? `propio:${m[1]}` : rol;
}

export function bucketLogico(nombre, { proyecto, numero }) {
  if (nombre === `${proyecto}-medios`) return 'medios';
  if (nombre === `${proyecto}.firebasestorage.app` || nombre === `${proyecto}.appspot.com`) return 'predeterminado';
  let m = new RegExp(`^gcf-v2-sources-${escRegex(numero)}-([a-z0-9-]+)$`).exec(nombre);
  if (m) return `gcf-fuentes-${m[1]}`;
  m = new RegExp(`^gcf-v2-uploads-${escRegex(numero)}\\.([a-z0-9-]+)\\.cloudfunctions\\.appspot\\.com$`).exec(nombre);
  if (m) return `gcf-subidas-${m[1]}`;
  m = new RegExp(`^([a-z0-9-]+)\\.artifacts\\.${escRegex(proyecto)}\\.appspot\\.com$`).exec(nombre);
  if (m) return `artefactos-${m[1]}`;
  return 'otro';
}

export function sitioLogico(id, tipo, { sitios }) {
  if (sitios.panel && id === sitios.panel) return 'panel';
  if (sitios.sitio && id === sitios.sitio) return 'sitio';
  if (tipo === 'DEFAULT_SITE') return 'predeterminado';
  return 'otro';
}

export function dominioLogico(dominio, { proyecto, sitios }) {
  for (const [nombre, id] of [['panel', sitios.panel], ['sitio', sitios.sitio], ['predeterminado', proyecto]]) {
    if (!id) continue;
    if (dominio === `${id}.web.app`) return `${nombre}.web.app`;
    if (dominio === `${id}.firebaseapp.com`) return `${nombre}.firebaseapp.com`;
  }
  return dominio === 'localhost' ? 'localhost' : 'dominio-propio';
}

/** Borra de un texto todo identificador conocido (ids de proyecto, números, sitios). Defensa final antes de imprimir. */
export function sanear(texto, ...contextos) {
  let t = String(texto);
  const pares = [];
  for (const c of contextos) {
    if (!c) continue;
    for (const x of c.extra ?? []) if (x) pares.push([x, '<ID>']);
    if (c.numero) pares.push([c.numero, '<NUM>']);
    if (c.proyecto) pares.push([c.proyecto, '<PROYECTO>']);
    for (const [k, v] of Object.entries(c.sitios ?? {})) if (v) pares.push([v, `<SITIO-${k.toUpperCase()}>`]);
  }
  pares.sort((a, b) => b[0].length - a[0].length);
  for (const [id, marca] of pares) t = t.split(id).join(marca);
  return t;
}

/** Para mensajes de herramientas externas (stderr de gcloud): además borra todo correo (p. ej. el del operador). */
export const sanearError = (texto, ...contextos) => sanear(texto, ...contextos).replace(/[^\s@'"<>]+@[^\s'"<>]+/g, '<CORREO>');

// ---------------------------------------------------------------------------------------------------------------- lectura (GCP)

/** Token de acceso de la credencial local (ADC; si no hay, la de gcloud). Nunca se imprime. */
export function tokenGcp() {
  for (const args of [['auth', 'application-default', 'print-access-token'], ['auth', 'print-access-token']]) {
    try {
      const t = execFileSync('gcloud', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (t) return t;
    } catch { /* siguiente */ }
  }
  throw new Error('no hay credencial de Google: ejecute `gcloud auth application-default login`');
}

export class ErrorLectura extends Error {
  constructor(categoria, codigo) {
    super(`${categoria}: no se pudo leer (HTTP ${codigo})`);
    this.categoria = categoria;
    this.codigo = codigo;
  }
}

/** Cliente REST mínimo con cuota cargada al proyecto consultado (el proyecto de cuota por defecto no tiene facturación). */
export function clienteGcp(token, proyectoCuota) {
  const llamar = async (categoria, url, { metodo = 'GET', cuerpo, permitir404 = false } = {}) => {
    const r = await fetch(url, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': proyectoCuota, ...(cuerpo ? { 'content-type': 'application/json' } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    if (permitir404 && r.status === 404) return undefined;
    if (!r.ok) throw new ErrorLectura(categoria, r.status);
    return r.json();
  };
  const paginar = async (categoria, url, campo) => {
    const todo = [];
    let token = '';
    do {
      const sep = url.includes('?') ? '&' : '?';
      const r = await llamar(categoria, `${url}${token ? `${sep}pageToken=${encodeURIComponent(token)}` : ''}`);
      todo.push(...(r?.[campo] ?? []));
      token = r?.nextPageToken ?? '';
    } while (token);
    return todo;
  };
  return { llamar, paginar };
}

const vinculos = (politica, ctx, filtroRol = () => true) => {
  const s = new Set();
  for (const b of politica?.bindings ?? []) {
    if (!filtroRol(b.role)) continue;
    for (const m of b.members ?? []) {
      const l = miembroLogico(m, ctx);
      if (l === 'persona') continue;
      s.add(`${l}|${rolLogico(b.role)}${b.condition ? `|condicion:${b.condition.title ?? 'sin-titulo'}` : ''}`);
    }
  }
  return s;
};

/**
 * Lee el estado de un proyecto. `sitios` = `{ panel, sitio }` (ids reales, de las variables de su Environment) para nombrar Hosting.
 * Nunca escribe. Cada categoría que no se puede leer queda en `errores` y la comparación la trata como bloqueante.
 */
export async function leerEstado({ proyecto, sitios = {}, sujeto, token, ampliado = false, cliente = clienteGcp(token, proyecto) }) {
  const { llamar, paginar } = cliente;
  const e = { errores: [] };
  const intentar = async (categoria, fn) => {
    try { await fn(); } catch (err) { e.errores.push(err instanceof ErrorLectura ? `${err.categoria} (HTTP ${err.codigo})` : `${categoria} (${err.message})`); }
  };
  const p = await llamar('proyecto', `https://cloudresourcemanager.googleapis.com/v1/projects/${proyecto}`);
  const ctx = { proyecto, numero: String(p.projectNumber), sitios, sujeto };
  e.ctx = ctx;

  await Promise.all([
    intentar('facturacion', async () => {
      const b = await llamar('facturacion', `https://cloudbilling.googleapis.com/v1/projects/${proyecto}/billingInfo`);
      e.facturacion = b.billingEnabled === true;
      const cuenta = /^billingAccounts\/([A-Za-z0-9-]+)$/.exec(b.billingAccountName ?? '')?.[1];
      if (cuenta) { e.cuentaFacturacion = cuenta; ctx.extra = [...(ctx.extra ?? []), cuenta]; }
    }),
    intentar('apis', async () => {
      const s = await paginar('apis', `https://serviceusage.googleapis.com/v1/projects/${ctx.numero}/services?filter=state:ENABLED&pageSize=200`, 'services');
      e.apis = new Set(s.map((x) => x.config?.name ?? x.name.split('/').pop()));
    }),
    intentar('iam-proyecto', async () => {
      const pol = await llamar('iam-proyecto', `https://cloudresourcemanager.googleapis.com/v1/projects/${proyecto}:getIamPolicy`, { metodo: 'POST', cuerpo: { options: { requestedPolicyVersion: 3 } } });
      e.iamProyecto = vinculos(pol, ctx);
    }),
    intentar('roles-propios', async () => {
      const roles = await paginar('roles-propios', `https://iam.googleapis.com/v1/projects/${proyecto}/roles?view=FULL&pageSize=100`, 'roles');
      e.rolesPropios = new Map(roles.filter((r) => !r.deleted).map((r) => [r.name.split('/').pop(), new Set(r.includedPermissions ?? [])]));
    }),
    intentar('cuentas', async () => {
      const cuentas = await paginar('cuentas', `https://iam.googleapis.com/v1/projects/${proyecto}/serviceAccounts?pageSize=100`, 'accounts');
      e.cuentas = new Map();
      e.iamCuentas = new Map();
      await Promise.all(cuentas.map(async (c) => {
        const l = cuentaLogica(c.email, ctx);
        e.cuentas.set(l, { deshabilitada: c.disabled === true });
        const pol = await llamar('iam-cuentas', `https://iam.googleapis.com/v1/projects/${proyecto}/serviceAccounts/${c.email}:getIamPolicy`, { metodo: 'POST' });
        e.iamCuentas.set(l, vinculos(pol, ctx));
      }));
    }),
    intentar('secretos', async () => {
      const secretos = await paginar('secretos', `https://secretmanager.googleapis.com/v1/projects/${proyecto}/secrets?pageSize=100`, 'secrets');
      e.secretos = new Map();
      await Promise.all(secretos.map(async (s) => {
        const nombre = s.name.split('/').pop();
        const pol = await llamar('iam-secretos', `https://secretmanager.googleapis.com/v1/${s.name}:getIamPolicy`);
        const ubic = s.replication?.userManaged?.replicas?.map((r) => r.location).sort().join(',') ?? (s.replication?.automatic ? 'automatica' : '?');
        e.secretos.set(nombre, { ubicacion: ubic, iam: vinculos(pol, ctx) });
      }));
    }),
    intentar('buckets', async () => {
      const bs = await paginar('buckets', `https://storage.googleapis.com/storage/v1/b?project=${proyecto}&maxResults=200`, 'items');
      e.buckets = new Map();
      await Promise.all(bs.map(async (b) => {
        const l = bucketLogico(b.name, ctx);
        const pol = await llamar('iam-buckets', `https://storage.googleapis.com/storage/v1/b/${b.name}/iam`);
        e.buckets.set(l === 'otro' ? `otro-${e.buckets.size}` : l, {
          nombre: b.name,
          ubicacion: String(b.location).toLowerCase(),
          ubla: b.iamConfiguration?.uniformBucketLevelAccess?.enabled === true,
          pap: b.iamConfiguration?.publicAccessPrevention ?? 'inherited',
          versionado: b.versioning?.enabled === true,
          iam: vinculos(pol, ctx),
        });
      }));
    }),
    intentar('cloud-run', async () => {
      const svcs = await paginar('cloud-run', `https://run.googleapis.com/v2/projects/${proyecto}/locations/${REGION}/services?pageSize=100`, 'services');
      e.run = new Map();
      await Promise.all(svcs.map(async (s) => {
        const pol = await llamar('iam-cloud-run', `https://run.googleapis.com/v2/${s.name}:getIamPolicy`);
        e.run.set(s.name.split('/').pop(), vinculos(pol, ctx, (r) => r === 'roles/run.invoker'));
      }));
    }),
    intentar('scheduler', async () => {
      const jobs = await paginar('scheduler', `https://cloudscheduler.googleapis.com/v1/projects/${proyecto}/locations/${REGION}/jobs?pageSize=100`, 'jobs');
      const norm = (u) => (u ? sanear(u, { proyecto, numero: ctx.numero }) : '');
      e.scheduler = new Map(jobs.map((j) => [j.name.split('/').pop(), {
        horario: j.schedule ?? '',
        zona: j.timeZone ?? '',
        estado: j.state ?? '',
        metodo: j.httpTarget?.httpMethod ?? '',
        uri: norm(j.httpTarget?.uri),
        audiencia: norm(j.httpTarget?.oidcToken?.audience),
        cuenta: j.httpTarget?.oidcToken?.serviceAccountEmail ? cuentaLogica(j.httpTarget.oidcToken.serviceAccountEmail, ctx) : '',
        plazo: j.attemptDeadline ?? '',
        // Sin reintentos (retryCount ausente o 0) es lo mismo con o sin los valores de espera que la API deja por defecto.
        reintentos: (j.retryConfig?.retryCount ?? 0) > 0 ? JSON.stringify(j.retryConfig) : '',
      }]));
    }),
    intentar('hosting', async () => {
      const sitios = await paginar('hosting', `https://firebasehosting.googleapis.com/v1beta1/projects/${proyecto}/sites?pageSize=100`, 'sites');
      e.hosting = new Map();
      await Promise.all(sitios.map(async (s) => {
        const id = s.name.split('/').pop();
        const rel = await llamar('hosting-versiones', `https://firebasehosting.googleapis.com/v1beta1/sites/${id}/releases?pageSize=1`);
        const l = sitioLogico(id, s.type, ctx);
        e.hosting.set(l === 'otro' ? `otro-${e.hosting.size}` : l, { id, versiones: (rel.releases ?? []).length > 0 });
      }));
    }),
    intentar('auth', async () => {
      const c = await llamar('auth', `https://identitytoolkit.googleapis.com/admin/v2/projects/${proyecto}/config`);
      const idps = await llamar('auth', `https://identitytoolkit.googleapis.com/admin/v2/projects/${proyecto}/defaultSupportedIdpConfigs`);
      e.auth = {
        dominios: new Set((c.authorizedDomains ?? []).map((d) => dominioLogico(d, ctx))),
        correo: c.signIn?.email?.enabled === true,
        proveedores: new Set((idps.defaultSupportedIdpConfigs ?? []).filter((i) => i.enabled).map((i) => i.name.split('/').pop())),
      };
    }),
    intentar('app-check', async () => {
      const apps = await llamar('app-check', `https://firebase.googleapis.com/v1beta1/projects/${proyecto}/webApps?pageSize=100`);
      const activas = (apps.apps ?? []).filter((a) => a.state === 'ACTIVE');
      let conRecaptcha = 0;
      await Promise.all(activas.map(async (a) => {
        const r = await llamar('app-check', `https://firebaseappcheck.googleapis.com/v1/projects/${ctx.numero}/apps/${a.appId}/recaptchaEnterpriseConfig`, { permitir404: true });
        if (r?.siteKey) conRecaptcha += 1;
      }));
      const svc = await llamar('app-check', `https://firebaseappcheck.googleapis.com/v1/projects/${ctx.numero}/services?pageSize=100`);
      e.appCheck = {
        apps: activas.length,
        conRecaptcha,
        exigencia: new Map((svc.services ?? []).map((s) => [s.name.split('/').pop(), s.enforcementMode ?? 'UNENFORCED'])),
      };
    }),
    intentar('firestore', async () => {
      const d = await llamar('firestore', `https://firestore.googleapis.com/v1/projects/${proyecto}/databases/(default)`, { permitir404: true });
      e.firestore = d
        ? {
          existe: true, ubicacion: d.locationId, tipo: d.type,
          pitr: d.pointInTimeRecoveryEnablement === 'POINT_IN_TIME_RECOVERY_ENABLED',
          retencionSeg: Number.parseInt(d.versionRetentionPeriod ?? '0', 10) || 0,
        }
        : { existe: false };
    }),
    intentar('artefactos', async () => {
      const r = await llamar('artefactos', `https://artifactregistry.googleapis.com/v1/projects/${proyecto}/locations/${REGION}/repositories/gcf-artifacts`, { permitir404: true });
      e.artefactos = r ? { existe: true, limpieza: Object.keys(r.cleanupPolicies ?? {}).length > 0 } : { existe: false, limpieza: false };
    }),
    intentar('wif', async () => {
      const pools = await paginar('wif', `https://iam.googleapis.com/v1/projects/${proyecto}/locations/global/workloadIdentityPools?pageSize=50`, 'workloadIdentityPools');
      e.wif = new Map();
      // Los pools que crea Google (`mode: SYSTEM_TRUST_DOMAIN`, p. ej. `*.system.id.goog`) no admiten listar proveedores (HTTP 400) y
      // no son del repositorio: se ignoran.
      await Promise.all(pools.filter((x) => x.state === 'ACTIVE' && x.mode !== 'SYSTEM_TRUST_DOMAIN').map(async (pool) => {
        const pid = pool.name.split('/').pop();
        const provs = await paginar('wif', `https://iam.googleapis.com/v1/${pool.name}/providers?pageSize=50`, 'workloadIdentityPoolProviders');
        for (const pr of provs.filter((x) => x.state === 'ACTIVE')) {
          e.wif.set(`${pid}/${pr.name.split('/').pop()}`, {
            pool: pid,
            condicion: pr.attributeCondition ?? '',
            mapeo: Object.keys(pr.attributeMapping ?? {}).sort().join(','),
          });
        }
      }));
    }),
    ...(ampliado ? lecturasComunes({ proyecto, ctx, e, intentar, llamar, paginar }) : []),
  ]);
  return e;
}

/**
 * Lecturas que solo exige la producción común (respaldos, presupuesto, políticas de alerta): se hacen solo con `ampliado`, para que
 * la paridad de la producción dedicada siga leyendo exactamente lo mismo que antes (y no falle por una API que no usa).
 */
function lecturasComunes({ proyecto, ctx, e, intentar, llamar, paginar }) {
  const seg = (t) => Number.parseInt(String(t ?? '0'), 10) || 0;
  return [
    intentar('respaldos', async () => {
      const r = await llamar('respaldos', `https://firestore.googleapis.com/v1/projects/${proyecto}/databases/(default)/backupSchedules`, { permitir404: true });
      e.respaldos = (r?.backupSchedules ?? []).map((b) => ({ diario: b.dailyRecurrence !== undefined, semanal: b.weeklyRecurrence !== undefined, retencionSeg: seg(b.retention) }));
    }),
    intentar('presupuestos', async () => {
      // Espera a la lectura de facturación (la cuenta sale de ahí); si falló, esa categoría ya figura en errores.
      const info = await llamar('facturacion', `https://cloudbilling.googleapis.com/v1/projects/${proyecto}/billingInfo`);
      const cuenta = /^billingAccounts\/([A-Za-z0-9-]+)$/.exec(info.billingAccountName ?? '')?.[1];
      if (!cuenta) { e.presupuestos = []; return; }
      const todos = await paginar('presupuestos', `https://billingbudgets.googleapis.com/v1/billingAccounts/${cuenta}/budgets?pageSize=100`, 'budgets');
      e.presupuestos = todos
        .filter((b) => (b.budgetFilter?.projects ?? []).includes(`projects/${ctx.numero}`))
        .map((b) => ({
          monto: b.amount?.specifiedAmount ? Number(b.amount.specifiedAmount.units ?? 0) + (b.amount.specifiedAmount.nanos ?? 0) / 1e9 : undefined,
          moneda: b.amount?.specifiedAmount?.currencyCode,
          umbrales: (b.thresholdRules ?? []).map((t) => Number(t.thresholdPercent)).sort((x, y) => x - y),
        }));
    }),
    intentar('alertas', async () => {
      const politicas = await paginar('alertas', `https://monitoring.googleapis.com/v3/projects/${proyecto}/alertPolicies?pageSize=100`, 'alertPolicies');
      const condiciones = (p) => (p.conditions ?? []);
      const resumen = (p) => ({ existe: true, habilitada: p.enabled !== false, canales: (p.notificationChannels ?? []).length > 0 });
      const registro = politicas.find((p) => condiciones(p).some((c) => /jsonPayload\.alerta="cotizacion"/.test(c.conditionMatchedLog?.filter ?? '')));
      const latido = politicas.find((p) => condiciones(p).some((c) => c.conditionAbsent && /request_count/.test(c.conditionAbsent.filter ?? '') && /service_name="cotizacion"/.test(c.conditionAbsent.filter ?? '')));
      e.alertas = { registro: registro ? resumen(registro) : { existe: false }, latido: latido ? resumen(latido) : { existe: false } };
    }),
  ];
}

// ---------------------------------------------------------------------------------------------------------------- lectura (GitHub)

export function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 });
}

export function repoPorDefecto() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const m = /github\.com[:/]([^/]+\/[^/.]+?)(\.git)?$/.exec(url);
    if (m) return m[1];
  } catch { /* sin remoto */ }
  return undefined;
}

/**
 * Lee de GitHub solo nombres de secretos, y nombres y valores de variables (no son secretos; los valores quedan en memoria
 * para resolver ids de sitios y comparar, y nunca se imprimen). También la fase del pase: si el Environment `production`
 * tiene algún despliegue con estado `success`.
 */
export function leerGithub(repo, ejecutar = gh, { entorno = ENTORNOS_POR_OMISION.production, entornoSitio = ENTORNOS_POR_OMISION['produccion-sitio'] } = {}) {
  const json = (ruta) => JSON.parse(ejecutar(['api', ruta]));
  const todas = (ruta, campo) => {
    const out = [];
    for (let pagina = 1; ; pagina += 1) {
      const r = json(`${ruta}?per_page=100&page=${pagina}`);
      out.push(...(r[campo] ?? []));
      if ((r[campo] ?? []).length < 100) return out;
    }
  };
  const vars = (ruta) => new Map(todas(ruta, 'variables').map((v) => [v.name, v.value]));
  const secretos = (ruta) => new Set(todas(ruta, 'secrets').map((s) => s.name));
  const env = (n) => ({ variables: vars(`repos/${repo}/environments/${n}/variables`), secretos: secretos(`repos/${repo}/environments/${n}/secrets`) });
  const r = {
    repositorio: { variables: vars(`repos/${repo}/actions/variables`), secretos: secretos(`repos/${repo}/actions/secrets`) },
    // Las claves son los papeles lógicos (`production`, `produccion-sitio`); el nombre real del Environment es el de `entornos`.
    production: env(entorno),
    'produccion-sitio': env(entornoSitio),
    staging: env('staging'),
    entornos: { production: entorno, 'produccion-sitio': entornoSitio },
  };
  const despliegues = [];
  for (let pagina = 1; ; pagina += 1) {
    const lote = json(`repos/${repo}/deployments?environment=${encodeURIComponent(entorno)}&per_page=100&page=${pagina}`);
    despliegues.push(...lote);
    if (lote.length < 100) break;
  }
  const info = json(`repos/${repo}`);
  r.sujeto = `repo:${info.owner.login}@${info.owner.id}/${info.name}@${info.id}`;
  r.idsRepo = [String(info.owner.id), String(info.id)];
  r.publicada = despliegues.some((d) => json(`repos/${repo}/deployments/${d.id}/statuses?per_page=100`).some((s) => s.state === 'success'));
  return r;
}

// ---------------------------------------------------------------------------------------------------------------- lista del documento

/**
 * Lee de `docs/produccion/primer-tag.md` (fuente única) la lista de variables y secretos por destino. Formato que se respeta:
 * un párrafo «Variables del repositorio …», un encabezado `**Environment `<nombre>`**` por Environment, sublistas `Variables:` y
 * `Secretos:`, y viñetas que empiezan con los nombres entre comillas invertidas. «Opcionales:» o «(opcional» marcan opcionales;
 * «Solo si» también; «**No cargar**:» marca prohibidas (`NOMBRE=valor` prohíbe solo ese valor). Devuelve
 * `{ [destino]: { variables: {requeridas, opcionales, prohibidas}, secretos: {...} } }`.
 */
export function leerListaDocumento(texto) {
  const r = {};
  const nuevo = () => ({ requeridas: [], opcionales: [], prohibidas: [] });
  let destino;
  let tipo;
  for (const linea of texto.split('\n')) {
    let m;
    if (/^#{2,3} /.test(linea) && !/Variables y secretos/.test(linea)) { destino = undefined; tipo = undefined; continue; }
    if (/^\*\*Orden/.test(linea)) { destino = undefined; tipo = undefined; continue; }
    if (/^Variables del repositorio/.test(linea)) { destino = 'repositorio'; tipo = 'variables'; }
    else if ((m = /^\*\*Environment `([a-z0-9-]+)`\*\*/.exec(linea))) { destino = m[1]; tipo = undefined; }
    else if (/^Variables:\s*$/.test(linea) && destino) tipo = 'variables';
    else if (/^Secretos:\s*$/.test(linea) && destino) tipo = 'secretos';
    else if (/^- /.test(linea) && destino && tipo) {
      r[destino] ??= { variables: nuevo(), secretos: nuevo() };
      const lista = r[destino][tipo];
      const cuerpo = linea.slice(2);
      if (/^\*\*No cargar\*\*/.test(cuerpo)) {
        for (const x of cuerpo.matchAll(/`([A-Z][A-Z0-9_]*)(?:=([^`]+))?`/g)) lista.prohibidas.push({ nombre: x[1], valor: x[2] });
        continue;
      }
      const opcional = /^(Opcionales|Solo si)/.test(cuerpo) || /\(opcional/.test(cuerpo);
      const nombres = /^(Opcionales|Solo si|Ya existen)/.test(cuerpo)
        ? [...cuerpo.matchAll(/`([A-Z][A-Z0-9_<>]*)`/g)].map((x) => x[1])
        : (/^((?:`[A-Z][A-Z0-9_<>]*`(?:,\s*)?)+)/.exec(cuerpo)?.[1].match(/[A-Z][A-Z0-9_<>]*/g) ?? []);
      (opcional ? lista.opcionales : lista.requeridas).push(...nombres);
    }
  }
  return r;
}

export function cargarListaDocumento(ruta = new URL('../docs/produccion/primer-tag.md', import.meta.url)) {
  return leerListaDocumento(readFileSync(ruta, 'utf8'));
}

// ---------------------------------------------------------------------------------------------------------------- comparación

/**
 * Diferencias de staging a producción que NO bloquean, con su porqué. `cuando(prod)` (opcional) debe ser verdadero para que la
 * explicación valga; si no, la diferencia vuelve a bloquear. Lo que no esté aquí y falte en producción, bloquea.
 */
const BATERIA = 'Solo de staging: contraseñas de las cuentas de prueba de la batería (decisión del 04/12/2026); producción no tiene cuentas de prueba y no debe tenerlo.';
const MODO_GOOGLE = 'Solo del modo google del constructor del sitio (Cloud Build). En producción el constructor corre en GitHub: `CONSTRUCTOR_SITIO_MODO=google` está prohibido en el Environment `production` y el despliegue falla cerrado con él.';
export const EXPLICADAS = [
  { categoria: 'iam-proyecto', clave: /^sa:despliegue\|roles\/secretmanager\.secretAccessor$/, porque: 'Producción no da secretAccessor de proyecto a la cuenta de despliegue: pase-a-staging.md §6 da la lectura de cada secreto solo a la cuenta de ejecución de las Functions; al desplegar basta secretmanager.viewer (revisión de seguridad del 23/12/2026).' },
  {
    categoria: 'iam-proyecto', clave: /^sa:despliegue\|roles\/iam\.serviceAccountUser$/,
    porque: 'Producción no da serviceAccountUser de proyecto a la cuenta de despliegue: lo da solo sobre las cuentas que despliega (novutienda-funciones, fn-constructor-sitio y la de cómputo), para que no pueda actuar como cualquier cuenta del proyecto (revisión de seguridad del 23/12/2026).',
    cuando: (prod) => ['sa:novutienda-funciones', 'sa:fn-constructor-sitio', 'sa:computo'].every((c) => prod.iamCuentas?.get(c)?.has('sa:despliegue|roles/iam.serviceAccountUser')),
  },
  { categoria: 'iam-proyecto', clave: /^sa:appengine\|roles\/editor$/, porque: 'Producción no da Editor a la cuenta de App Engine (más estricto que staging); ninguna función corre con ella.' },
  {
    categoria: 'iam-proyecto', clave: /^sa:despliegue\|roles\/run\.admin$/,
    porque: `Producción no da run.admin a la cuenta de despliegue: lo reemplaza con ${PERMISOS_EXTRA_ROL_DESPLIEGUE.join(' y ')} en el rol propio ${ROL_DESPLIEGUE}.`,
    cuando: (prod) => PERMISOS_EXTRA_ROL_DESPLIEGUE.every((p) => prod.rolesPropios?.get(ROL_DESPLIEGUE)?.has(p)),
  },
  { categoria: 'iam-proyecto', clave: /^sa:despliegue\|roles\/artifactregistry\.writer$/, porque: 'Lo da el script base del estándar en staging, pero el despliegue de Functions v2 no publica imágenes con la cuenta de despliegue (las construye Cloud Build con la cuenta de cómputo); v1.0.0 se desplegó sin él.' },
  { categoria: 'iam-proyecto', clave: /^sa:fn-constructor-sitio\|propio:lanzadorConstructorSitio$/, porque: MODO_GOOGLE },
  { categoria: 'iam-proyecto', clave: /^sa:sitio-constructor\|/, porque: MODO_GOOGLE },
  { categoria: 'rol-propio', clave: /^lanzadorConstructorSitio$/, porque: MODO_GOOGLE },
  { categoria: 'cuenta', clave: /^sa:sitio-constructor$/, porque: MODO_GOOGLE },
  { categoria: 'iam-cuenta', clave: /^sa:sitio-constructor\|/, porque: MODO_GOOGLE },
  { categoria: 'iam-cuenta', clave: /^sa:fn-constructor-sitio\|sa:fn-constructor-sitio\|roles\/iam\.serviceAccountUser$/, porque: MODO_GOOGLE },
  { categoria: 'iam-cuenta', clave: /^sa:novutienda-funciones\|sa:novutienda-funciones\|roles\/iam\.serviceAccountUser$/, porque: `${MODO_GOOGLE} Es el «actAs sobre sí misma» para encolar la tarea de Cloud Tasks al publicar.` },
  { categoria: 'iam-cuenta', clave: /^sa:despliegue\|wif:repositorio\|roles\/iam\.workloadIdentityUser$/, porque: 'Staging ata la cuenta de despliegue a todo el repositorio; producción la ata solo al subject del Environment (lo verifica la regla de WIF).' },
  { categoria: 'secreto', clave: /^(SITIOS_TENANT|SITIO_NEGOCIO_[A-Z0-9_]+)$/, porque: `${MODO_GOOGLE} En producción esos datos viven en los secretos del Environment \`produccion-sitio\` de GitHub.` },
  { categoria: 'iam-secreto', clave: /^(SITIOS_TENANT|SITIO_NEGOCIO_[A-Z0-9_]+)\|/, porque: MODO_GOOGLE },
  { categoria: 'iam-secreto', clave: /\|sa:sitio-constructor\|/, porque: MODO_GOOGLE },
  { categoria: 'secreto', clave: /^[a-z0-9-]*-bateria-[a-z0-9-]+$/, porque: BATERIA },
  { categoria: 'iam-secreto', clave: /^[a-z0-9-]*-bateria-[a-z0-9-]+\|/, porque: BATERIA },
  { categoria: 'run-invoker', clave: /^avisoconstruccionsitio\|sa:fn-constructor-sitio\|/, porque: `${MODO_GOOGLE} Es el aviso de fin de build que llama Cloud Build.` },
  { categoria: 'bucket', clave: /^gcf-fuentes-us-central1$/, porque: 'Resto de un despliegue antiguo de staging en us-central1; producción usa solo us-east1.' },
  { categoria: 'funcion', clave: /^proformas$/, porque: 'Función nueva del módulo de cotizaciones (PR 355): la crea el primer tag que la incluye (v1.5.0) y firebase-tools le da su invocador al crearla. Quitar esta fila cuando todas las producciones la tengan: desde entonces, si falta, debe bloquear.' },
  { categoria: 'hosting', clave: /^predeterminado$/, porque: 'En producción el sitio del tenant puede ser el sitio predeterminado del proyecto; se compara por papel (panel, sitio).', cuando: (prod) => prod.hosting?.has('sitio') },
  { categoria: 'auth-dominio', clave: /^predeterminado\.(web\.app|firebaseapp\.com)$/, porque: 'El sitio predeterminado de producción es el del tenant: su dominio figura como sitio.*.', cuando: (prod) => !prod.hosting?.has('predeterminado') },
  { categoria: 'auth-dominio', clave: /^localhost$/, porque: 'Producción no autoriza localhost en Auth: solo staging sirve para desarrollo local.' },
  { categoria: 'auth-dominio', clave: /^dominio-propio$/, porque: 'Dominio propio de un tenant de staging; el de producción se agrega al conectar su dominio (dominios-de-tenant.md).' },
];

/** Explicaciones de lo que SOLO está en producción (nunca bloquea, salvo las reglas de `reglasProduccion`). */
const SOLO_PROD = [
  { categoria: /.*/, clave: /sa:despliegue-sitio/, porque: 'Producción separa la cuenta del sitio (Environment `produccion-sitio`, solo firebasehosting.admin); staging despliega el sitio con la de despliegue.' },
  { categoria: /^iam-cuenta$/, clave: /wif:subject:/, porque: 'Producción ata cada cuenta a su Environment por subject (más estricto que staging).' },
  { categoria: /^rol-propio-permiso$/, clave: new RegExp(`^${escRegex(ROL_DESPLIEGUE)}\\|(${PERMISOS_EXTRA_ROL_DESPLIEGUE.map(escRegex).join('|')})$`), porque: 'Reemplazan a run.admin, que producción no da (sin ellos firebase-tools no puede fijar el invocador de Cloud Run).' },
];

/** Campos de una tarea de Cloud Scheduler que deben coincidir (URI y audiencia con el proyecto reemplazado por `<PROYECTO>`). */
export const CAMPOS_SCHEDULER = ['horario', 'zona', 'estado', 'metodo', 'uri', 'audiencia', 'cuenta', 'plazo', 'reintentos'];

const conjunto = (x) => (x instanceof Set ? x : new Set(x ?? []));

/** Compara dos conjuntos de claves y agrega diferencias `falta` (solo staging) y `sobra` (solo producción). */
function compararConjuntos(out, categoria, stg, prod, prefijo = '') {
  for (const k of conjunto(stg)) if (!conjunto(prod).has(k)) out.push({ categoria, clave: `${prefijo}${k}`, tipo: 'falta' });
  for (const k of conjunto(prod)) if (!conjunto(stg).has(k)) out.push({ categoria, clave: `${prefijo}${k}`, tipo: 'sobra' });
}

/**
 * Diferencias de paridad staging → producción. Cada una: `{ categoria, clave, tipo: 'falta'|'sobra'|'distinto', detalle? }`,
 * todas con nombres lógicos. `fase` = 'antes-del-primer-tag' | 'publicada' decide qué hacer con las funciones que aún no existen.
 */
export function diferenciasParidad(stg, prod, { fase }) {
  const d = [];
  compararConjuntos(d, 'api', stg.apis, prod.apis);
  compararConjuntos(d, 'cuenta', [...(stg.cuentas?.keys() ?? [])], [...(prod.cuentas?.keys() ?? [])]);
  compararConjuntos(d, 'iam-proyecto', stg.iamProyecto, prod.iamProyecto);
  for (const [rol, permisos] of stg.rolesPropios ?? []) {
    if (!prod.rolesPropios?.has(rol)) { d.push({ categoria: 'rol-propio', clave: rol, tipo: 'falta' }); continue; }
    compararConjuntos(d, 'rol-propio-permiso', permisos, prod.rolesPropios.get(rol), `${rol}|`);
  }
  for (const rol of prod.rolesPropios?.keys() ?? []) if (!stg.rolesPropios?.has(rol)) d.push({ categoria: 'rol-propio', clave: rol, tipo: 'sobra' });
  for (const [cuenta, v] of stg.iamCuentas ?? []) {
    if (!prod.cuentas?.has(cuenta)) continue; // la cuenta ausente ya figura como `cuenta`
    compararConjuntos(d, 'iam-cuenta', v, prod.iamCuentas?.get(cuenta), `${cuenta}|`);
  }
  for (const [cuenta, v] of prod.iamCuentas ?? []) if (!stg.cuentas?.has(cuenta)) compararConjuntos(d, 'iam-cuenta', [], v, `${cuenta}|`);
  for (const [s, v] of stg.secretos ?? []) {
    const p = prod.secretos?.get(s);
    if (!p) { d.push({ categoria: 'secreto', clave: s, tipo: 'falta' }); continue; }
    if (p.ubicacion !== v.ubicacion) d.push({ categoria: 'secreto-replica', clave: s, tipo: 'distinto', detalle: `staging ${v.ubicacion}, producción ${p.ubicacion}` });
    compararConjuntos(d, 'iam-secreto', v.iam, p.iam, `${s}|`);
  }
  for (const s of prod.secretos?.keys() ?? []) if (!stg.secretos?.has(s)) d.push({ categoria: 'secreto', clave: s, tipo: 'sobra' });
  for (const [b, v] of stg.buckets ?? []) {
    if (b.startsWith('otro-') || b.startsWith('gcf-subidas') || b.startsWith('gcf-fuentes-us-east1')) continue; // los crea el despliegue
    const p = prod.buckets?.get(b);
    if (!p) { d.push({ categoria: 'bucket', clave: b, tipo: 'falta' }); continue; }
    if (p.ubicacion !== v.ubicacion) d.push({ categoria: 'bucket-atributo', clave: `${b}|ubicacion`, tipo: 'distinto', detalle: `staging ${v.ubicacion}, producción ${p.ubicacion}` });
    if (p.ubla !== v.ubla && !p.ubla) d.push({ categoria: 'bucket-atributo', clave: `${b}|acceso-uniforme`, tipo: 'distinto', detalle: 'producción sin acceso uniforme' });
    if (p.versionado !== v.versionado) d.push({ categoria: 'bucket-atributo', clave: `${b}|versionado`, tipo: 'distinto', detalle: `staging ${v.versionado}, producción ${p.versionado}`, noBloquea: b !== 'medios' });
    compararConjuntos(d, 'iam-bucket', v.iam, p.iam, `${b}|`);
  }
  for (const [svc, v] of stg.run ?? []) {
    const p = prod.run?.get(svc);
    if (!p) {
      d.push({ categoria: 'funcion', clave: svc, tipo: 'falta', ...(fase === 'antes-del-primer-tag' ? { noBloquea: true, porque: 'La crea el primer tag; firebase-tools le da su invocador al crearla.' } : {}) });
      continue;
    }
    compararConjuntos(d, 'run-invoker', v, p, `${svc}|`);
  }
  for (const svc of prod.run?.keys() ?? []) if (!stg.run?.has(svc)) d.push({ categoria: 'funcion', clave: svc, tipo: 'sobra' });
  for (const [job, v] of stg.scheduler ?? []) {
    const p = prod.scheduler?.get(job);
    if (!p) {
      d.push({ categoria: 'scheduler', clave: job, tipo: 'falta', ...(fase === 'antes-del-primer-tag' ? { noBloquea: true, porque: 'La crea el primer tag junto con su función programada.' } : {}) });
      continue;
    }
    const distintos = CAMPOS_SCHEDULER.filter((c) => p[c] !== v[c]);
    if (distintos.length) d.push({ categoria: 'scheduler', clave: job, tipo: 'distinto', detalle: `difiere en ${distintos.join(', ')}`, campos: distintos });
  }
  for (const job of prod.scheduler?.keys() ?? []) if (!stg.scheduler?.has(job)) d.push({ categoria: 'scheduler', clave: job, tipo: 'sobra' });
  compararConjuntos(d, 'hosting', [...(stg.hosting?.keys() ?? [])].filter((k) => !k.startsWith('otro-')), [...(prod.hosting?.keys() ?? [])].filter((k) => !k.startsWith('otro-')));
  if (stg.auth && prod.auth) {
    compararConjuntos(d, 'auth-dominio', stg.auth.dominios, prod.auth.dominios);
    compararConjuntos(d, 'auth-proveedor', stg.auth.proveedores, prod.auth.proveedores);
    if (stg.auth.correo && !prod.auth.correo) d.push({ categoria: 'auth-proveedor', clave: 'correo-y-contrasena', tipo: 'falta' });
  }
  if (stg.appCheck && prod.appCheck) {
    if (prod.appCheck.apps < stg.appCheck.apps) d.push({ categoria: 'app-check', clave: 'apps-web', tipo: 'falta', detalle: `staging ${stg.appCheck.apps}, producción ${prod.appCheck.apps}` });
    if (prod.appCheck.conRecaptcha < stg.appCheck.conRecaptcha) d.push({ categoria: 'app-check', clave: 'apps-con-recaptcha', tipo: 'falta', detalle: `staging ${stg.appCheck.conRecaptcha}, producción ${prod.appCheck.conRecaptcha}` });
    for (const [s, modo] of stg.appCheck.exigencia) {
      const p = prod.appCheck.exigencia.get(s) ?? 'UNENFORCED';
      if (p !== modo) d.push({ categoria: 'app-check', clave: `exigencia|${s}`, tipo: 'distinto', detalle: `staging ${modo}, producción ${p}`, noBloquea: p === 'ENFORCED' });
    }
  }
  if (stg.firestore?.existe && !prod.firestore?.existe) d.push({ categoria: 'firestore', clave: '(default)', tipo: 'falta' });
  if (stg.firestore?.existe && prod.firestore?.existe && (stg.firestore.ubicacion !== prod.firestore.ubicacion || stg.firestore.tipo !== prod.firestore.tipo)) {
    d.push({ categoria: 'firestore', clave: '(default)', tipo: 'distinto', detalle: `staging ${stg.firestore.ubicacion}/${stg.firestore.tipo}, producción ${prod.firestore.ubicacion}/${prod.firestore.tipo}` });
  }
  if (stg.artefactos?.limpieza && !prod.artefactos?.limpieza) {
    d.push({ categoria: 'artefactos', clave: 'politica-de-limpieza', tipo: 'falta', ...(prod.artefactos?.existe ? {} : { noBloquea: true, porque: 'El repositorio gcf-artifacts lo crea el primer despliegue; la política se fija apenas exista (pase-a-staging.md, 10).' }) });
  }
  for (const [k, v] of stg.wif ?? []) {
    const p = prod.wif?.get(k);
    if (!p) { d.push({ categoria: 'wif', clave: k, tipo: 'falta' }); continue; }
    if (p.condicion !== v.condicion) d.push({ categoria: 'wif', clave: `${k}|condicion`, tipo: 'distinto', detalle: 'la condición del proveedor no coincide con la de staging' });
    if (p.mapeo !== v.mapeo) d.push({ categoria: 'wif', clave: `${k}|mapeo`, tipo: 'distinto', detalle: `staging ${v.mapeo}, producción ${p.mapeo}` });
  }
  return d;
}

/** Reglas propias de producción (no son paridad): fallan cerrado aunque staging tampoco las cumpla. */
export function reglasProduccion(prod, { fase, sitiosProd, entornos = ENTORNOS_POR_OMISION }) {
  const d = [];
  const r = (clave, detalle, extra = {}) => d.push({ categoria: 'regla', clave, tipo: 'regla', detalle, ...extra });
  if (prod.facturacion === false) r('facturacion', 'el proyecto no tiene facturación activa (plan Blaze): lo vincula Andres');
  for (const [cuenta, env] of [['sa:despliegue', entornos.production], ['sa:despliegue-sitio', entornos['produccion-sitio']]]) {
    if (!prod.cuentas?.has(cuenta)) { r(`cuenta|${cuenta}`, `falta la cuenta (Environment ${env})`); continue; }
    const v = conjunto(prod.iamCuentas?.get(cuenta));
    if (!v.has(`wif:subject:${env}|roles/iam.workloadIdentityUser`)) r(`wif|${cuenta}`, `la cuenta no está atada al subject del Environment ${env}`);
    for (const x of v) {
      if (x.startsWith('wif:') && x !== `wif:subject:${env}|roles/iam.workloadIdentityUser`) {
        r(`wif|${cuenta}|${x.split('|')[0]}`, 'la cuenta acepta otra identidad federada además de su Environment: quitarla (primer-tag.md, «Orden del WIF»)');
      }
    }
  }
  for (const x of conjunto(prod.iamProyecto)) {
    const [miembro, rol] = x.split('|');
    // Editor u Owner solo para personas (no se listan) y para la cuenta de Google que administra el proyecto.
    if (ROLES_AMPLIOS.has(rol) && miembro !== 'sa:apis-google') r(`amplio|${miembro}|${rol}`, 'un rol amplio (Editor/Owner) en el proyecto para una cuenta');
    if (PUBLICOS.has(miembro)) r(`publico|proyecto|${rol}`, 'el proyecto da un rol a cualquiera');
  }
  for (const [cuenta, v] of prod.iamCuentas ?? []) for (const x of v) if (PUBLICOS.has(x.split('|')[0])) r(`publico|cuenta|${cuenta}|${x}`, 'cualquiera puede actuar sobre la cuenta');
  for (const [s, v] of prod.secretos ?? []) for (const x of v.iam) if (PUBLICOS.has(x.split('|')[0])) r(`publico|secreto|${s}|${x}`, 'cualquiera puede leer el secreto');
  for (const [svc, v] of prod.run ?? []) for (const x of v) if (PUBLICOS.has(x.split('|')[0]) && x !== 'allUsers|roles/run.invoker') r(`publico|run|${svc}|${x}`, 'acceso público a Cloud Run distinto de invocar');
  for (const [b, v] of prod.buckets ?? []) {
    if (b === 'medios' || b === 'predeterminado') continue; // reglas propias abajo
    for (const x of v.iam) if (PUBLICOS.has(x.split('|')[0])) r(`publico|bucket-${b}|${x}`, 'bucket público que no es el de medios');
  }
  const pred = prod.buckets?.get('predeterminado');
  if (!pred) r('bucket|predeterminado', 'falta el bucket por defecto de Firebase Storage (pantalla de la consola)');
  else for (const x of pred.iam) if (/^all(Authenticated)?Users\|/.test(x)) r(`publico|bucket-predeterminado|${x.split('|')[1]}`, 'el bucket por defecto es público: guarda originales y recibos (pase-a-staging.md 9.5)');
  const medios = prod.buckets?.get('medios');
  if (!medios) r('bucket|medios', 'falta el bucket público de medios');
  else {
    for (const x of medios.iam) if (/^all(Authenticated)?Users\|/.test(x) && x !== 'allUsers|roles/storage.legacyObjectReader') r(`publico|bucket-medios|${x}`, 'el bucket de medios da a cualquiera más que leer un objeto (nunca objectViewer: permite listar)');
    if (medios.versionado) r('bucket|medios|versionado', 'el bucket de medios no debe tener versionado (un borrado debe ser definitivo)');
    if (!medios.ubla) r('bucket|medios|acceso-uniforme', 'el bucket de medios debe tener acceso uniforme');
  }
  // Hosting según la fase: antes del primer tag el sitio del tenant debe estar vacío (el arranque exige cero versiones).
  if (!sitiosProd?.panel || !sitiosProd?.sitio) r('hosting|variables', 'faltan FIREBASE_SITE_PANEL o FIREBASE_SITE_SITIO en el Environment production: no se puede ubicar Hosting');
  else {
    for (const papel of ['panel', 'sitio']) if (!prod.hosting?.has(papel)) r(`hosting|${papel}`, `no existe el sitio de Hosting del ${papel}`);
    const sitio = prod.hosting?.get('sitio');
    if (fase === 'antes-del-primer-tag' && sitio?.versiones) r('hosting|sitio|portada-previa', 'el sitio del tenant ya tiene una versión publicada: el arranque exige cero versiones (portada previa)');
    if (fase === 'publicada') for (const papel of ['panel', 'sitio']) if (prod.hosting?.get(papel) && !prod.hosting.get(papel).versiones) r(`hosting|${papel}|sin-version`, `el ${papel} no tiene ninguna versión publicada`);
    for (const dom of ['panel.web.app', 'sitio.web.app']) if (prod.auth && !prod.auth.dominios.has(dom)) r(`auth|${dom}`, 'falta en los dominios autorizados de Auth');
  }
  if (prod.firestore?.existe && prod.firestore.ubicacion !== REGION) r('firestore|ubicacion', `la base no está en ${REGION}`);
  if (prod.firestore && !prod.firestore.existe) r('firestore|base', 'no existe la base (default) de Firestore');
  if (!prod.secretos?.has('GITHUB_DISPARO_SITIO')) r('secreto|GITHUB_DISPARO_SITIO', 'firebase-tools rechaza el despliegue si un defineSecret no existe');
  for (const [s, v] of prod.secretos ?? []) if (v.ubicacion !== REGION) r(`secreto-replica|${s}`, `la réplica no es ${REGION}`);
  const fijosFaltan = PERMISOS_FIJOS_ROL_DESPLIEGUE.filter((p) => !prod.rolesPropios?.get(ROL_DESPLIEGUE)?.has(p));
  if (fijosFaltan.length) r(`rol-propio|${ROL_DESPLIEGUE}|fijos`, `al rol propio le faltan ${fijosFaltan.join(', ')}`, { permisos: fijosFaltan });
  if (!PERMISOS_EXTRA_ROL_DESPLIEGUE.every((p) => prod.rolesPropios?.get(ROL_DESPLIEGUE)?.has(p)) && !conjunto(prod.iamProyecto).has('sa:despliegue|roles/run.admin')) {
    r(`rol-propio|${ROL_DESPLIEGUE}|run`, `el rol propio no tiene ${PERMISOS_EXTRA_ROL_DESPLIEGUE.join(' ni ')}: el despliegue no puede fijar el invocador de Cloud Run`);
  }
  return d;
}

/**
 * Exigencias propias de la producción común (perfil `comun`; decisiones D6 y D7 del plan de producción híbrida, 09/12/2026): Firestore
 * con recuperación a cualquier momento de los últimos 7 días (PITR) y respaldo diario guardado 14 días; presupuesto con avisos al 50, 90
 * y 100 %; las políticas de alerta de `docs/produccion/alertas.md`; App Check exigido en Firestore, Storage y Functions. Cada una se
 * emite solo si su lectura funcionó (una lectura fallida ya figura en `errores`: nunca se confunde con «falta»).
 * `presupuesto` = `{ monto, moneda }` si la persona lo indicó (el monto nunca se inventa).
 */
export function reglasComun(prod, ghEstado, { presupuesto, entornos = ENTORNOS_POR_OMISION } = {}) {
  const d = [];
  const r = (clave, detalle) => d.push({ categoria: 'regla', clave, tipo: 'regla', detalle });
  for (const api of APIS_PRODUCCION_COMUN) if (prod.apis && !prod.apis.has(api)) d.push({ categoria: 'api', clave: api, tipo: 'falta' });
  if (prod.firestore?.existe) {
    if (!prod.firestore.pitr || prod.firestore.retencionSeg < PITR_RETENCION_SEG) r('pitr', 'Firestore sin recuperación a un momento dado (PITR) de 7 días');
  }
  if (prod.respaldos) {
    const bien = prod.respaldos.filter((b) => b.diario && b.retencionSeg === RESPALDO_RETENCION_SEG);
    if (bien.length === 0) {
      r(prod.respaldos.length === 0 ? 'respaldo|ausente' : 'respaldo|distinto', prod.respaldos.length === 0 ? 'no hay respaldo programado de Firestore (diario, 14 días)' : 'hay respaldos programados, pero ninguno es diario con retención de 14 días');
    }
  }
  if (prod.presupuestos) {
    if (prod.presupuestos.length === 0) r('presupuesto|ausente', 'no hay un presupuesto del proyecto con avisos al 50, 90 y 100 %');
    else {
      const ok = prod.presupuestos.filter((b) => UMBRALES_PRESUPUESTO.every((u) => b.umbrales.some((x) => Math.abs(x - u) < 1e-9)));
      if (ok.length === 0) r('presupuesto|umbrales', 'el presupuesto del proyecto no avisa al 50, 90 y 100 %');
      else if (presupuesto && !ok.some((b) => b.monto === presupuesto.monto && b.moneda === presupuesto.moneda)) r('presupuesto|monto', 'el monto del presupuesto no es el indicado');
    }
  }
  if (prod.alertas) {
    for (const [clave, texto] of [['registro', 'la política de alerta por registro de cotización'], ['latido', 'la política de latido de cotización (ausencia de ejecuciones)']]) {
      const a = prod.alertas[clave];
      if (!a.existe) r(`alerta|${clave}`, `falta ${texto} (docs/produccion/alertas.md)`);
      else if (!a.habilitada) r(`alerta|${clave}|deshabilitada`, `${texto} está deshabilitada`);
      else if (!a.canales) r(`alerta|${clave}|canal`, `${texto} no tiene canal de notificación`);
    }
  }
  if (prod.appCheck) {
    for (const svc of SERVICIOS_APP_CHECK_EXIGIDOS) {
      if ((prod.appCheck.exigencia.get(svc) ?? 'UNENFORCED') !== 'ENFORCED') r(`app-check|exigido|${svc}`, 'App Check no está en modo exigido en este servicio');
    }
  }
  // Functions: se exige por la variable del Environment (el valor por defecto del código es false fuera del Environment `production`).
  const v = ghEstado?.production?.variables;
  if (v && v.get('APP_CHECK_EXIGIDO') !== 'true') d.push({ categoria: 'github', clave: `production|variables|APP_CHECK_EXIGIDO`, tipo: 'regla', detalle: `falta APP_CHECK_EXIGIDO=true en el Environment ${entornos.production} (App Check exigido en Functions)` });
  return d;
}

/** Revisión de GitHub frente a la lista del documento. `proyectoProd` es el id que se revisa (no se imprime). */
export function reglasGithub(ghEstado, lista, { proyectoProd, sufijo = SUFIJO_POR_OMISION }) {
  const d = [];
  const r = (clave, detalle, extra = {}) => d.push({ categoria: 'github', clave, tipo: 'regla', detalle, ...extra });
  const variableProyecto = nombreRepositorio('GCP_PROJECT_ID_PROD', sufijo);
  const prodRepo = ghEstado.repositorio.variables.get(variableProyecto);
  if (prodRepo !== proyectoProd) {
    r(variableProyecto, 'la variable del repositorio apunta a otro proyecto: el Environment production es de otro cliente (fase 1). Un tag desplegaría allá');
    return d;
  }
  for (const [destino, tipos] of Object.entries(lista)) {
    const real = ghEstado[destino];
    if (!real) { r(destino, 'destino de la lista del documento que este script no sabe leer'); continue; }
    for (const tipo of ['variables', 'secretos']) {
      const nombres = tipo === 'variables' ? new Set(real.variables.keys()) : real.secretos;
      for (const n0 of tipos[tipo].requeridas) {
        const n = destino === 'repositorio' ? nombreRepositorio(n0, sufijo) : n0;
        if (n.includes('<')) {
          const prefijo = n.slice(0, n.indexOf('<'));
          if (![...nombres].some((x) => x.startsWith(prefijo) && x.length > prefijo.length)) r(`${destino}|${tipo}|${n}`, 'falta (al menos una)');
        } else if (!nombres.has(n)) r(`${destino}|${tipo}|${n}`, 'falta');
      }
      for (const { nombre, valor } of tipos[tipo].prohibidas) {
        if (!nombres.has(nombre)) continue;
        if (valor === undefined || (tipo === 'variables' && real.variables.get(nombre) === valor)) r(`${destino}|${tipo}|${nombre}`, `prohibida en ${destino}: el despliegue falla cerrado con ella`);
      }
    }
  }
  // Valores fijos que el documento exige (comparados en memoria; nunca se imprimen).
  const vp = ghEstado.production.variables;
  if (vp.has('FIREBASE_DEPLOY_ONLY') && vp.get('FIREBASE_DEPLOY_ONLY') !== 'hosting:panel,functions,firestore,storage') r('production|FIREBASE_DEPLOY_ONLY|valor', 'debe ser hosting:panel,functions,firestore,storage');
  if (vp.has('APP_CHECK_EXIGIDO') && vp.get('APP_CHECK_EXIGIDO') !== 'true') r('production|APP_CHECK_EXIGIDO|valor', 'debe ser true en production');
  const vs = ghEstado['produccion-sitio'].variables;
  if (vs.has('FIREBASE_SITE_PANEL') && vp.has('FIREBASE_SITE_PANEL') && vs.get('FIREBASE_SITE_PANEL') !== vp.get('FIREBASE_SITE_PANEL')) r('produccion-sitio|FIREBASE_SITE_PANEL|valor', 'no coincide con la de production (es la guardia contra desplegar el sitio sobre el panel)');
  if (vs.has('MEDIOS_BASE_URL') && vp.has('MEDIOS_BASE_URL') && vs.get('MEDIOS_BASE_URL') !== vp.get('MEDIOS_BASE_URL')) r('produccion-sitio|MEDIOS_BASE_URL|valor', 'no coincide con la de production');
  const vr = ghEstado.repositorio.variables;
  const vite = nombreRepositorio('VITE_MEDIOS_BASE_URL_PROD', sufijo);
  if (vr.has(vite) && vp.has('MEDIOS_BASE_URL') && vr.get(vite).replace(/\/$/, '') !== vp.get('MEDIOS_BASE_URL').replace(/\/$/, '')) {
    r(`repositorio|${vite}|valor`, 'no coincide con MEDIOS_BASE_URL de production (la CSP del panel lo exige)');
  }
  return d;
}

/** Marca cada diferencia con `bloquea` y `porque`. Las `regla` siempre bloquean salvo `noBloquea`. */
export function clasificar(diferencias, prod) {
  return diferencias.map((x) => {
    if (x.noBloquea) return { ...x, bloquea: false, porque: x.porque ?? 'Producción es igual o más estricta que staging.' };
    if (x.tipo === 'regla') return { ...x, bloquea: true };
    if (x.tipo === 'sobra') {
      const e = SOLO_PROD.find((s) => s.categoria.test(x.categoria) && s.clave.test(x.clave));
      return { ...x, bloquea: false, porque: e?.porque ?? 'Solo en producción: no bloquea la paridad; revisar si sobra.' };
    }
    const e = EXPLICADAS.find((s) => s.categoria === x.categoria && s.clave.test(x.clave) && (!s.cuando || s.cuando(prod)));
    return e ? { ...x, bloquea: false, porque: e.porque } : { ...x, bloquea: true };
  });
}
