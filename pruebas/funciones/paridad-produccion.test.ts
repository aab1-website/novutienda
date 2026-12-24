// Paridad producción ↔ staging (`scripts/produccion-estado.mjs`, `paridad-produccion.mjs`, `armar-produccion.mjs`): estados en memoria,
// sin red. Cada una de las cinco piezas que faltaron en el primer pase del primer cliente (02-03/12/2026) debe bloquear.
import { describe, expect, it } from 'vitest';
import { argsScheduler, huellaPlan, leerArgumentos as argsArmar, modoConfirmacion, motivoManual, planificar } from '../../scripts/armar-produccion.mjs';
import { informe, leerArgumentos as argsParidad } from '../../scripts/paridad-produccion.mjs';
import {
  PERMISOS_FIJOS_ROL_DESPLIEGUE, bucketLogico, cargarListaDocumento, clasificar, cuentaLogica, diferenciasParidad, dominioLogico, leerListaDocumento, miembroLogico,
  miembroReal, reglasGithub, reglasProduccion, sanear,
  type Estado, type EstadoGithub, type Fase,
} from '../../scripts/produccion-estado.mjs';

const CTX = { proyecto: 'tienda-prod', numero: '111', sitios: { panel: 'tienda-panel', sitio: 'tienda-prod' }, sujeto: 'repo:o@1/r@2' };
const permisosStg = [...PERMISOS_FIJOS_ROL_DESPLIEGUE];

function staging(): Estado {
  return {
    errores: [],
    facturacion: true,
    apis: new Set(['run.googleapis.com', 'cloudtasks.googleapis.com']),
    iamProyecto: new Set([
      'sa:computo|roles/cloudbuild.builds.builder', 'sa:computo|roles/run.invoker', 'sa:despliegue|propio:despliegueFuncionesIam', 'sa:despliegue|roles/run.admin',
      'sa:appengine|roles/editor', 'agente:gcp-sa-firebasestorage|roles/firebaserules.firestoreServiceAgent', 'sa:sitio-constructor|roles/firebasehosting.admin',
    ]),
    rolesPropios: new Map([['despliegueFuncionesIam', new Set(permisosStg)], ['lanzadorConstructorSitio', new Set(['cloudbuild.builds.create'])]]),
    cuentas: new Map([['sa:despliegue', { deshabilitada: false }], ['sa:novutienda-funciones', { deshabilitada: false }], ['sa:sitio-constructor', { deshabilitada: false }]]),
    iamCuentas: new Map([
      ['sa:despliegue', new Set(['wif:repositorio|roles/iam.workloadIdentityUser'])],
      ['sa:novutienda-funciones', new Set(['sa:despliegue|roles/iam.serviceAccountUser'])],
      ['sa:sitio-constructor', new Set()],
    ]),
    secretos: new Map([
      ['GITHUB_DISPARO_SITIO', { ubicacion: 'us-east1', iam: new Set(['sa:novutienda-funciones|roles/secretmanager.secretAccessor']) }],
      ['SITIOS_TENANT', { ubicacion: 'us-east1', iam: new Set() }],
    ]),
    buckets: new Map([
      ['medios', { ubicacion: 'us-east1', ubla: true, pap: 'inherited', versionado: false, iam: new Set(['allUsers|roles/storage.legacyObjectReader', 'sa:novutienda-funciones|roles/storage.objectUser']) }],
      ['predeterminado', { ubicacion: 'us-east1', ubla: false, pap: 'inherited', versionado: false, iam: new Set(['sa:novutienda-funciones|roles/storage.objectAdmin']) }],
    ]),
    run: new Map([['api', new Set(['allUsers|roles/run.invoker'])], ['cotizacion', new Set(['sa:novutienda-funciones|roles/run.invoker'])]]),
    hosting: new Map([['panel', { versiones: true }], ['sitio', { versiones: true }], ['predeterminado', { versiones: false }]]),
    auth: { dominios: new Set(['localhost', 'panel.web.app', 'sitio.web.app', 'predeterminado.web.app']), correo: true, proveedores: new Set() },
    appCheck: { apps: 2, conRecaptcha: 2, exigencia: new Map() },
    firestore: { existe: true, ubicacion: 'us-east1', tipo: 'FIRESTORE_NATIVE' },
    artefactos: { existe: true, limpieza: true },
    scheduler: new Map([['firebase-schedule-cotizacion-us-east1', {
      horario: '0 7,13,19 * * *', zona: 'America/La_Paz', estado: 'ENABLED', metodo: 'POST', uri: 'https://us-east1-<PROYECTO>.cloudfunctions.net/cotizacion',
      audiencia: 'https://us-east1-<PROYECTO>.cloudfunctions.net/cotizacion', cuenta: 'sa:novutienda-funciones', plazo: '300s', reintentos: '{"retryCount":1,"minBackoffDuration":"5s"}',
    }]]),
    wif: new Map([['github/github', { pool: 'github', condicion: "assertion.repository_owner == 'x'", mapeo: 'attribute.repository,google.subject' }]]),
  };
}

/** Producción sana (como quedó el primer cliente tras el pase, con lo que la paridad corrigió). */
function produccion(): Estado {
  const p = staging();
  p.iamProyecto = new Set([...p.iamProyecto!].filter((x) => !/run\.admin|appengine|sitio-constructor/.test(x)).concat(['sa:despliegue-sitio|roles/firebasehosting.admin']));
  p.rolesPropios = new Map([['despliegueFuncionesIam', new Set([...permisosStg, 'run.services.getIamPolicy', 'run.services.setIamPolicy'])]]);
  p.cuentas = new Map([['sa:despliegue', { deshabilitada: false }], ['sa:novutienda-funciones', { deshabilitada: false }], ['sa:despliegue-sitio', { deshabilitada: false }]]);
  p.iamCuentas = new Map([
    ['sa:despliegue', new Set(['wif:subject:production|roles/iam.workloadIdentityUser'])],
    ['sa:novutienda-funciones', new Set(['sa:despliegue|roles/iam.serviceAccountUser'])],
    ['sa:despliegue-sitio', new Set(['wif:subject:produccion-sitio|roles/iam.workloadIdentityUser'])],
  ]);
  p.secretos = new Map([['GITHUB_DISPARO_SITIO', { ubicacion: 'us-east1', iam: new Set(['sa:novutienda-funciones|roles/secretmanager.secretAccessor']) }]]);
  p.hosting = new Map([['panel', { versiones: true }], ['sitio', { versiones: true }]]);
  p.auth = { dominios: new Set(['localhost', 'panel.web.app', 'sitio.web.app']), correo: true, proveedores: new Set() };
  return p;
}

const SITIOS = { panel: 'tienda-panel', sitio: 'tienda-prod' };
const evaluarEstados = (stg: Estado, prod: Estado, fase: Fase = 'publicada') =>
  clasificar([...diferenciasParidad(stg, prod, { fase }), ...reglasProduccion(prod, { fase, sitiosProd: SITIOS })], prod);
const bloquean = (stg: Estado, prod: Estado, fase: Fase = 'publicada') => evaluarEstados(stg, prod, fase).filter((d) => d.bloquea).map((d) => `${d.categoria}:${d.clave}`);

describe('nombres lógicos', () => {
  it('traduce cuentas, agentes y WIF sin identificadores', () => {
    expect(cuentaLogica('111-compute@developer.gserviceaccount.com', CTX)).toBe('sa:computo');
    expect(cuentaLogica('deploy-production@tienda-prod.iam.gserviceaccount.com', CTX)).toBe('sa:despliegue');
    expect(cuentaLogica('deploy-staging@tienda-prod.iam.gserviceaccount.com', CTX)).toBe('sa:despliegue');
    expect(cuentaLogica('deploy-sitio-production@tienda-prod.iam.gserviceaccount.com', CTX)).toBe('sa:despliegue-sitio');
    expect(cuentaLogica('service-111@gcp-sa-pubsub.iam.gserviceaccount.com', CTX)).toBe('agente:gcp-sa-pubsub');
    expect(cuentaLogica('service-111@gs-project-accounts.iam.gserviceaccount.com', CTX)).toBe('agente:gs-project-accounts');
    expect(cuentaLogica('alguien@otro-proyecto.iam.gserviceaccount.com', CTX)).toBe('sa:externa');
    expect(miembroLogico('user:persona@example.com', CTX)).toBe('persona');
    expect(miembroLogico('projectOwner:tienda-prod', CTX)).toBe('proyecto:owner');
    expect(miembroLogico('principal://iam.googleapis.com/projects/111/locations/global/workloadIdentityPools/github/subject/repo:o@1/r@2:environment:production', CTX)).toBe('wif:subject:production');
    expect(miembroLogico('principal://iam.googleapis.com/projects/111/locations/global/workloadIdentityPools/github/subject/repo:otro@9/r@2:environment:production', CTX)).toBe('wif:subject:otro');
    expect(miembroLogico('principal://iam.googleapis.com/projects/999/locations/global/workloadIdentityPools/github/subject/repo:o@1/r@2:environment:production', CTX)).toBe('wif:subject:otro');
    expect(miembroLogico('principalSet://iam.googleapis.com/projects/111/locations/global/workloadIdentityPools/github/attribute.repository/o/r', CTX)).toBe('wif:repositorio');
  });
  it('la traducción inversa da el miembro real de producción', () => {
    expect(miembroReal('sa:despliegue', CTX)).toBe('serviceAccount:deploy-production@tienda-prod.iam.gserviceaccount.com');
    expect(miembroReal('agente:gcp-sa-firebasestorage', CTX)).toBe('serviceAccount:service-111@gcp-sa-firebasestorage.iam.gserviceaccount.com');
    expect(miembroReal('sa:computo', CTX)).toBe('serviceAccount:111-compute@developer.gserviceaccount.com');
    expect(miembroReal('sa:externa', CTX)).toBeUndefined();
  });
  it('buckets y dominios por papel; el sitio predeterminado que es del tenant se llama sitio', () => {
    expect(bucketLogico('tienda-prod-medios', CTX)).toBe('medios');
    expect(bucketLogico('tienda-prod.firebasestorage.app', CTX)).toBe('predeterminado');
    expect(bucketLogico('gcf-v2-sources-111-us-east1', CTX)).toBe('gcf-fuentes-us-east1');
    expect(dominioLogico('tienda-prod.web.app', CTX)).toBe('sitio.web.app');
    expect(dominioLogico('tienda-panel.firebaseapp.com', CTX)).toBe('panel.firebaseapp.com');
    expect(dominioLogico('tienda.com', CTX)).toBe('dominio-propio');
  });
  it('sanear borra proyecto, número y sitios', () => {
    const t = sanear('gs://tienda-prod-medios service-111@x tienda-panel.web.app', CTX);
    expect(t).not.toMatch(/tienda|111/);
  });
});

describe('las cinco piezas del primer pase bloquean', () => {
  it('producción sana: 0 diferencias que bloquean', () => {
    expect(bloquean(staging(), produccion())).toEqual([]);
  });
  it('1. el rol propio sin run.services.*IamPolicy (staging los tiene por run.admin)', () => {
    const p = produccion();
    p.rolesPropios = new Map([['despliegueFuncionesIam', new Set(permisosStg)]]);
    const b = bloquean(staging(), p);
    expect(b).toContain('iam-proyecto:sa:despliegue|roles/run.admin');
    expect(b).toContain('regla:rol-propio|despliegueFuncionesIam|run');
  });
  it('1b. un permiso de Cloud Tasks o Pub/Sub que staging tiene y el rol de producción no', () => {
    const p = produccion();
    p.rolesPropios!.get('despliegueFuncionesIam')!.delete('pubsub.topics.create');
    expect(bloquean(staging(), p)).toEqual(['rol-propio-permiso:despliegueFuncionesIam|pubsub.topics.create', 'regla:rol-propio|despliegueFuncionesIam|fijos']);
  });
  it('1c. los permisos fijos bloquean aunque staging tampoco los tenga', () => {
    const s = staging();
    const p = produccion();
    s.rolesPropios!.get('despliegueFuncionesIam')!.delete('cloudtasks.queues.update');
    p.rolesPropios!.get('despliegueFuncionesIam')!.delete('cloudtasks.queues.update');
    expect(bloquean(s, p)).toEqual(['regla:rol-propio|despliegueFuncionesIam|fijos']);
  });
  it('2. la cuenta de cómputo sin cloudbuild.builds.builder', () => {
    const p = produccion();
    p.iamProyecto!.delete('sa:computo|roles/cloudbuild.builds.builder');
    expect(bloquean(staging(), p)).toEqual(['iam-proyecto:sa:computo|roles/cloudbuild.builds.builder']);
  });
  it('3. el secreto GITHUB_DISPARO_SITIO', () => {
    const p = produccion();
    p.secretos = new Map();
    expect(bloquean(staging(), p)).toEqual(expect.arrayContaining(['secreto:GITHUB_DISPARO_SITIO', 'regla:secreto|GITHUB_DISPARO_SITIO']));
  });
  it('3b. el secreto de la batería de pruebas existe solo en staging y no bloquea', () => {
    const s = staging();
    s.secretos!.set('stg-proyecto-bateria-credenciales-prueba', { ubicacion: 'us-east1', iam: new Set(['sa:novutienda-funciones|roles/secretmanager.secretAccessor']) });
    const r = evaluarEstados(s, produccion()).filter((d) => /bateria/.test(d.clave));
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((d) => !d.bloquea && /batería/.test(d.porque ?? ''))).toBe(true);
    expect(bloquean(s, produccion())).toEqual([]);
  });
  it('4. el run.invoker de una función ya creada (firebase-tools solo lo pone al crearla)', () => {
    const p = produccion();
    p.run!.set('api', new Set());
    expect(bloquean(staging(), p)).toEqual(['run-invoker:api|allUsers|roles/run.invoker']);
  });
  it('4b. una función que aún no existe: antes del primer tag no bloquea; publicada, sí', () => {
    const p = produccion();
    p.run!.delete('cotizacion');
    p.hosting!.set('sitio', { versiones: false });
    expect(bloquean(staging(), p, 'antes-del-primer-tag')).toEqual([]);
    expect(bloquean(staging(), p, 'publicada')).toEqual(['funcion:cotizacion', 'regla:hosting|sitio|sin-version']);
  });
  it('4c. publicada, la función nueva declarada no bloquea, pero cualquier otra que falte sí; una vez creada, su invocador se exige', () => {
    const s = staging();
    s.run!.set('proformas', new Set(['allUsers|roles/run.invoker']));
    const p = produccion();
    expect(bloquean(s, p, 'publicada')).toEqual([]);
    p.run!.delete('cotizacion');
    expect(bloquean(s, p, 'publicada')).toEqual(['funcion:cotizacion']);
    p.run!.set('cotizacion', new Set(['sa:novutienda-funciones|roles/run.invoker'])).set('proformas', new Set());
    expect(bloquean(s, p, 'publicada')).toEqual(['run-invoker:proformas|allUsers|roles/run.invoker']);
  });
  it('5. una portada previa en el sitio del tenant antes del primer tag', () => {
    expect(bloquean(staging(), produccion(), 'antes-del-primer-tag')).toEqual(['regla:hosting|sitio|portada-previa']);
    const p = produccion();
    p.hosting!.set('sitio', { versiones: false });
    p.hosting!.set('panel', { versiones: false });
    expect(bloquean(staging(), p, 'antes-del-primer-tag')).toEqual([]);
  });
});

describe('Cloud Scheduler', () => {
  it('una tarea que falta bloquea (publicada) y una distinta nombra los campos', () => {
    const p = produccion();
    p.scheduler = new Map();
    expect(bloquean(staging(), p)).toEqual(['scheduler:firebase-schedule-cotizacion-us-east1']);
    const q = produccion();
    q.scheduler = new Map([['firebase-schedule-cotizacion-us-east1', { ...staging().scheduler!.get('firebase-schedule-cotizacion-us-east1')!, zona: 'UTC', cuenta: 'sa:computo' }]]);
    const d = evaluarEstados(staging(), q).filter((x) => x.bloquea);
    expect(d.map((x) => x.detalle)).toEqual(['difiere en zona, cuenta']);
  });
  it('armar la recrea con los valores de staging en el proyecto de producción', () => {
    const v = staging().scheduler!.get('firebase-schedule-cotizacion-us-east1')!;
    const a = argsScheduler(v, CTX)!;
    expect(a).toEqual(expect.arrayContaining([
      '--schedule=0 7,13,19 * * *', '--time-zone=America/La_Paz', '--uri=https://us-east1-tienda-prod.cloudfunctions.net/cotizacion',
      '--oidc-service-account-email=novutienda-funciones@tienda-prod.iam.gserviceaccount.com', '--attempt-deadline=300s', '--max-retry-attempts=1', '--min-backoff=5s',
    ]));
    expect(argsScheduler({ ...v, uri: 'https://cotizacion-abc123-ue.a.run.app', audiencia: 'https://cotizacion-abc123-ue.a.run.app' }, CTX)).toBeUndefined();
    expect(argsScheduler({ ...v, audiencia: 'https://us-east1-otro.cloudfunctions.net/cotizacion' }, CTX)).toBeUndefined();
  });
});

describe('reglas propias de producción', () => {
  it('lo público solo en medios (lectura) e invocación de funciones; Editor en cualquier cuenta bloquea', () => {
    const p = produccion();
    p.secretos!.get('GITHUB_DISPARO_SITIO')!.iam.add('allUsers|roles/secretmanager.secretAccessor');
    p.iamCuentas!.get('sa:novutienda-funciones')!.add('allAuthenticatedUsers|roles/iam.serviceAccountTokenCreator');
    p.iamProyecto!.add('sa:appengine|roles/editor');
    const b = bloquean(staging(), p);
    expect(b).toEqual(expect.arrayContaining([
      'regla:publico|secreto|GITHUB_DISPARO_SITIO|allUsers|roles/secretmanager.secretAccessor',
      'regla:publico|cuenta|sa:novutienda-funciones|allAuthenticatedUsers|roles/iam.serviceAccountTokenCreator',
      'regla:amplio|sa:appengine|roles/editor',
    ]));
  });
  it('WIF: la cuenta de despliegue atada a todo el repositorio bloquea', () => {
    const p = produccion();
    p.iamCuentas!.get('sa:despliegue')!.add('wif:repositorio|roles/iam.workloadIdentityUser');
    expect(bloquean(staging(), p)).toEqual(['regla:wif|sa:despliegue|wif:repositorio']);
  });
  it('Editor en una cuenta propia y bucket por defecto público bloquean', () => {
    const p = produccion();
    p.iamProyecto!.add('sa:novutienda-funciones|roles/editor');
    p.buckets!.get('predeterminado')!.iam.add('allUsers|roles/storage.objectViewer');
    const b = bloquean(staging(), p);
    expect(b).toContain('regla:amplio|sa:novutienda-funciones|roles/editor');
    expect(b).toContain('regla:publico|bucket-predeterminado|roles/storage.objectViewer');
  });
  it('medios con objectViewer público bloquea (permite listar)', () => {
    const p = produccion();
    p.buckets!.get('medios')!.iam.add('allUsers|roles/storage.objectViewer');
    expect(bloquean(staging(), p)).toContain('regla:publico|bucket-medios|allUsers|roles/storage.objectViewer');
  });
  it('el agente de reglas en otra cuenta que staging bloquea (caso real del primer cliente)', () => {
    const p = produccion();
    p.iamProyecto!.delete('agente:gcp-sa-firebasestorage|roles/firebaserules.firestoreServiceAgent');
    p.iamProyecto!.add('agente:gs-project-accounts|roles/firebaserules.firestoreServiceAgent');
    const r = evaluarEstados(staging(), p);
    expect(r.filter((d) => d.bloquea).map((d) => d.clave)).toEqual(['agente:gcp-sa-firebasestorage|roles/firebaserules.firestoreServiceAgent']);
    expect(r.find((d) => d.tipo === 'sobra' && d.clave.startsWith('agente:gs-project-accounts'))?.bloquea).toBe(false);
  });
  it('una lectura fallida se reporta como incompleta, nunca como verde', () => {
    const texto = informe({ diferencias: [], errores: ['producción: buckets (HTTP 403)'], fase: 'publicada' });
    expect(texto).toContain('INCOMPLETO');
    expect(texto).not.toContain('VERDE');
  });
});

describe('GitHub frente a primer-tag.md', () => {
  const lista = cargarListaDocumento();
  it('lee la lista del documento real', () => {
    expect(lista.repositorio.variables.requeridas).toEqual(expect.arrayContaining(['GCP_PROJECT_ID_PROD', 'VITE_MEDIOS_BASE_URL_PROD', 'APROBADORES_PROD', 'STAGING_URL']));
    expect(lista.repositorio.variables.opcionales).toContain('WORKFLOW_PRODUCCION');
    expect(lista.production.variables.requeridas).toEqual(expect.arrayContaining(['PROD_URL', 'PANEL_URL', 'FIREBASE_SITE_PANEL', 'FIREBASE_DEPLOY_ONLY', 'MEDIOS_BUCKET_PUBLICO', 'SITIO_REPO_GITHUB']));
    expect(lista.production.variables.opcionales).toEqual(expect.arrayContaining(['APP_CHECK_EXIGIDO', 'FUNCIONES_SERVICE_ACCOUNT']));
    expect(lista.production.variables.prohibidas).toContainEqual({ nombre: 'CONSTRUCTOR_SITIO_MODO', valor: 'google' });
    expect(lista.production.secretos.requeridas).toEqual(['GCP_SA_DEPLOY_PROD', 'GCP_WIF_PROVIDER', 'SITIOS_TENANT']);
    expect(lista['produccion-sitio'].secretos.requeridas).toEqual(expect.arrayContaining(['GCP_SA_SITIO_PROD', 'SITIO_NEGOCIO_<CLAVE>', 'SITIO_RECONSTRUCCION_SECRETO']));
    expect(lista['produccion-sitio'].variables.requeridas).toEqual(['FIREBASE_SITE_PANEL', 'MEDIOS_BASE_URL']);
  });
  it('el formato de viñetas reconoce opcionales, prohibidas y nombres múltiples', () => {
    const l = leerListaDocumento(['**Environment `production`** (x).', '', 'Variables:', '', '- `A`, `B`: uno.', '- `C` = `x:y` (opcional).', '- **No cargar**: `D=google`, `E`.', '', 'Secretos:', '', '- `S`: s.', '', '### Fin', '- `Z`'].join('\n'));
    expect(l.production.variables).toEqual({ requeridas: ['A', 'B'], opcionales: ['C'], prohibidas: [{ nombre: 'D', valor: 'google' }, { nombre: 'E', valor: undefined }] });
    expect(l.production.secretos.requeridas).toEqual(['S']);
  });

  const completo = (): EstadoGithub => {
    const vars = (n: string[], extra: Record<string, string> = {}) => new Map([...n.map((x): [string, string] => [x, 'v']), ...Object.entries(extra)]);
    return {
      repositorio: { variables: vars(lista.repositorio.variables.requeridas, { GCP_PROJECT_ID_PROD: 'tienda-prod' }), secretos: new Set() },
      production: { variables: vars(lista.production.variables.requeridas, { FIREBASE_DEPLOY_ONLY: 'hosting:panel,functions,firestore,storage', FIREBASE_SITE_PANEL: 'p', MEDIOS_BASE_URL: 'https://m' }), secretos: new Set(lista.production.secretos.requeridas) },
      'produccion-sitio': { variables: vars(lista['produccion-sitio'].variables.requeridas, { FIREBASE_SITE_PANEL: 'p', MEDIOS_BASE_URL: 'https://m' }), secretos: new Set(['GCP_SA_SITIO_PROD', 'GCP_WIF_PROVIDER', 'SITIOS_TENANT', 'SITIO_NEGOCIO_CB', 'SITIO_RECONSTRUCCION_SECRETO']) },
      staging: { variables: new Map(), secretos: new Set() },
      publicada: true,
    };
  };
  it('completo: sin diferencias', () => {
    const g = completo();
    g.repositorio.variables.set('VITE_MEDIOS_BASE_URL_PROD', 'https://m/');
    expect(reglasGithub(g, lista, { proyectoProd: 'tienda-prod' })).toEqual([]);
  });
  it('falta un secreto, sobra una prohibida o el Environment es de otro cliente: bloquea', () => {
    const g = completo();
    g['produccion-sitio'].secretos.delete('SITIO_NEGOCIO_CB');
    g.production.variables.set('CONSTRUCTOR_SITIO_MODO', 'google');
    g.production.variables.set('FIREBASE_DEPLOY_ONLY', 'hosting,functions');
    const claves = reglasGithub(g, lista, { proyectoProd: 'tienda-prod' }).map((d) => d.clave);
    expect(claves).toEqual(expect.arrayContaining(['produccion-sitio|secretos|SITIO_NEGOCIO_<CLAVE>', 'production|variables|CONSTRUCTOR_SITIO_MODO', 'production|FIREBASE_DEPLOY_ONLY|valor']));
    expect(reglasGithub(completo(), lista, { proyectoProd: 'otro-cliente' }).map((d) => d.clave)).toEqual(['GCP_PROJECT_ID_PROD']);
  });
});

describe('armar-produccion', () => {
  const ctx = (prod: Estado) => ({ proyecto: 'tienda-prod', numero: '111', repo: 'o/r', sujeto: 'repo:o@1/r@2', pool: 'github', stg: staging(), prod, sitiosProd: SITIOS });
  it('producción sana: plan vacío', () => {
    expect(planificar(evaluarEstados(staging(), produccion()), ctx(produccion()))).toEqual([]);
  });
  it('genera un paso por pieza, en orden, con los comandos reales', () => {
    const p = produccion();
    p.rolesPropios = new Map();
    p.iamProyecto!.delete('sa:computo|roles/cloudbuild.builds.builder');
    p.secretos = new Map();
    p.run!.set('api', new Set());
    p.iamCuentas!.set('sa:despliegue', new Set(['wif:repositorio|roles/iam.workloadIdentityUser']));
    const pasos = planificar(evaluarEstados(staging(), p), ctx(p));
    const ids = pasos.map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining([
      'rol-propio:despliegueFuncionesIam', 'iam-proyecto:sa:computo|roles/cloudbuild.builds.builder', 'secreto:GITHUB_DISPARO_SITIO',
      'run-invoker:api|allUsers|roles/run.invoker', 'wif:sa:despliegue', 'wif-quitar:sa:despliegue',
    ]));
    expect(ids.indexOf('rol-propio:despliegueFuncionesIam')).toBeLessThan(ids.indexOf('secreto:GITHUB_DISPARO_SITIO'));
    const rol = pasos.find((x) => x.id === 'rol-propio:despliegueFuncionesIam')!;
    expect(rol.comando!.args.join(' ')).toContain('run.services.setIamPolicy');
    const secreto = pasos.find((x) => x.id === 'secreto:GITHUB_DISPARO_SITIO')!;
    expect(secreto.comando!.entrada!()).toBe('pendiente');
    expect(secreto.comando!.args).toContain('--data-file=-');
    const wif = pasos.find((x) => x.id === 'wif:sa:despliegue')!;
    expect(wif.comando!.args).toContain('--member=principal://iam.googleapis.com/projects/111/locations/global/workloadIdentityPools/github/subject/repo:o@1/r@2:environment:production');
  });
  it('lo que exige a una persona sale como manual y no entra en la huella', () => {
    const p = produccion();
    p.facturacion = false;
    const pasos = planificar(evaluarEstados(staging(), p), ctx(p));
    expect(pasos.map((x) => x.id)).toEqual(['manual:regla:facturacion']);
    expect(huellaPlan(pasos)).toBe(huellaPlan([]));
  });
  it('la huella cambia si cambia el plan', () => {
    const p = produccion();
    p.iamProyecto!.delete('sa:computo|roles/run.invoker');
    const a = planificar(evaluarEstados(staging(), p), ctx(p));
    p.iamProyecto!.delete('sa:computo|roles/cloudbuild.builds.builder');
    const b = planificar(evaluarEstados(staging(), p), ctx(p));
    expect(huellaPlan(a)).toMatch(/^[0-9a-f]{12}$/);
    expect(huellaPlan(a)).not.toBe(huellaPlan(b));
  });
  it('la huella se exige siempre que se pasa, con o sin terminal', () => {
    expect(modoConfirmacion({ tty: true, huellaArg: 'aaaaaaaaaaaa', huella: 'bbbbbbbbbbbb' }).rechazo).toBeDefined();
    expect(modoConfirmacion({ tty: false, huellaArg: 'aaaaaaaaaaaa', huella: 'bbbbbbbbbbbb' }).rechazo).toBeDefined();
    expect(modoConfirmacion({ tty: true, huellaArg: 'bbbbbbbbbbbb', huella: 'bbbbbbbbbbbb' })).toEqual({ interactivo: false });
    expect(modoConfirmacion({ tty: false, huella: 'bbbbbbbbbbbb' }).rechazo).toBeDefined();
    expect(modoConfirmacion({ tty: true, huella: 'bbbbbbbbbbbb' })).toEqual({ interactivo: true });
  });
  it('nunca copia de staging algo amplio o público: queda manual', () => {
    expect(motivoManual('iam-proyecto', 'sa:computo', 'roles/editor')).toBeDefined();
    expect(motivoManual('iam-proyecto', 'sa:despliegue', 'roles/iam.serviceAccountUser')).toBeDefined();
    expect(motivoManual('iam-proyecto', 'sa:despliegue', 'roles/run.admin')).toBeDefined();
    expect(motivoManual('iam-proyecto', 'sa:despliegue', 'roles/secretmanager.secretAccessor')).toBeDefined();
    expect(motivoManual('iam-proyecto', 'sa:despliegue', 'roles/firebasehosting.admin')).toBeUndefined();
    expect(motivoManual('iam-bucket', 'allUsers', 'roles/storage.objectViewer', 'medios')).toBeDefined();
    expect(motivoManual('iam-bucket', 'allUsers', 'roles/storage.legacyObjectReader', 'medios')).toBeUndefined();
    expect(motivoManual('iam-bucket', 'allUsers', 'roles/storage.legacyObjectReader', 'predeterminado')).toBeDefined();
    expect(motivoManual('run-invoker', 'allUsers', 'roles/run.invoker')).toBeUndefined();
    expect(motivoManual('iam-secreto', 'allUsers', 'roles/secretmanager.secretAccessor')).toBeDefined();
    const s = staging();
    s.iamProyecto!.add('sa:computo|roles/editor');
    const p = produccion();
    const pasos = planificar(evaluarEstados(s, p), { proyecto: 'tienda-prod', numero: '111', repo: 'o/r', sujeto: 'repo:o@1/r@2', pool: 'github', stg: s, prod: p, sitiosProd: SITIOS });
    expect(pasos.map((x) => x.id)).toEqual(['manual:iam-proyecto:sa:computo|roles/editor']);
  });
  it('argumentos: simulacro por omisión; aplicar exige --confirmar-produccion', () => {
    const env = { GCP_PROJECT_ID_STAGING: 'tienda-stg' };
    expect(argsArmar(['--proyecto', 'tienda-prod'], env).aplicar).toBe(false);
    expect(() => argsArmar(['--proyecto', 'tienda-prod', '--aplicar'], env)).toThrow(/confirmar-produccion/);
    expect(() => argsArmar(['--proyecto', 'tienda-prod', '--confirmar-plan', 'abc'], env)).toThrow();
    expect(argsArmar(['--proyecto', 'tienda-prod', '--aplicar', '--confirmar-produccion', '--confirmar-plan', '0123456789ab'], env).huella).toBe('0123456789ab');
    expect(() => argsParidad(['--proyecto', 'tienda-stg'], env)).toThrow(/mismo proyecto/);
    expect(() => argsParidad(['--proyecto', 'tienda-prod', '--sitio', 'x'], env)).toThrow(/juntos/);
  });
});

describe('serviceAccountUser por cuenta (revisión del 23/12/2026)', () => {
  const conActAs = (prod: Estado, cuentas: string[]) => {
    for (const c of cuentas) {
      const v = prod.iamCuentas!.get(c) ?? new Set<string>();
      v.add('sa:despliegue|roles/iam.serviceAccountUser');
      prod.iamCuentas!.set(c, v);
    }
    return prod;
  };
  it('lo acepta fuera del proyecto solo si está sobre las tres cuentas que despliega', () => {
    const s = staging();
    s.iamProyecto!.add('sa:despliegue|roles/iam.serviceAccountUser');
    const clave = 'iam-proyecto:sa:despliegue|roles/iam.serviceAccountUser';
    expect(bloquean(s, produccion())).toContain(clave);
    expect(bloquean(s, conActAs(produccion(), ['sa:novutienda-funciones', 'sa:fn-constructor-sitio']))).toContain(clave);
    expect(bloquean(s, conActAs(produccion(), ['sa:novutienda-funciones', 'sa:fn-constructor-sitio', 'sa:computo']))).not.toContain(clave);
  });
});
