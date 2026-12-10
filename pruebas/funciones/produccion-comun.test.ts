// Producción común (bloque B2 del plan híbrido, 09/12/2026): `--entorno`, `--perfil comun` y sus comprobaciones, en memoria y sin red.
// Con los valores por omisión el comportamiento es el del primer cliente (producción dedicada) (lo cubre `paridad-produccion.test.ts`, que no cambió).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { leerArgumentos as argsArmar, planificar } from '../../scripts/armar-produccion.mjs';
import { evaluar, leerArgumentos as argsParidad } from '../../scripts/paridad-produccion.mjs';
import {
  PERMISOS_FIJOS_ROL_DESPLIEGUE, cargarListaDocumento, clasificar, entornoSitioDe, leerGithub, nombreRepositorio, reglasComun, reglasGithub, reglasProduccion,
  type Estado, type EstadoGithub,
} from '../../scripts/produccion-estado.mjs';

const ENV = { GCP_PROJECT_ID_STAGING: 'tienda-stg' };
const SITIOS = { panel: 'tienda-panel', sitio: 'tienda-prod' };
const ENTORNOS = { production: 'comun', 'produccion-sitio': 'comun-sitio' };

/** Producción común sana: lo mínimo para que `reglasProduccion` y `reglasComun` den 0 diferencias. */
function comunSana(): Estado {
  const permisos = new Set([...PERMISOS_FIJOS_ROL_DESPLIEGUE, 'run.services.getIamPolicy', 'run.services.setIamPolicy']);
  return {
    errores: [],
    facturacion: true,
    cuentaFacturacion: 'AAAAAA-BBBBBB-CCCCCC',
    apis: new Set(['billingbudgets.googleapis.com', 'monitoring.googleapis.com', 'firebaseappcheck.googleapis.com']),
    iamProyecto: new Set(),
    rolesPropios: new Map([['despliegueFuncionesIam', permisos]]),
    cuentas: new Map([['sa:despliegue', { deshabilitada: false }], ['sa:despliegue-sitio', { deshabilitada: false }]]),
    iamCuentas: new Map([
      ['sa:despliegue', new Set(['wif:subject:comun|roles/iam.workloadIdentityUser'])],
      ['sa:despliegue-sitio', new Set(['wif:subject:comun-sitio|roles/iam.workloadIdentityUser'])],
    ]),
    secretos: new Map([['GITHUB_DISPARO_SITIO', { ubicacion: 'us-east1', iam: new Set<string>() }]]),
    buckets: new Map([
      ['medios', { ubicacion: 'us-east1', ubla: true, pap: 'inherited', versionado: false, iam: new Set(['allUsers|roles/storage.legacyObjectReader']) }],
      ['predeterminado', { ubicacion: 'us-east1', ubla: false, pap: 'inherited', versionado: false, iam: new Set<string>() }],
    ]),
    run: new Map(),
    hosting: new Map([['panel', { versiones: true }], ['sitio', { versiones: true }]]),
    auth: { dominios: new Set(['panel.web.app', 'sitio.web.app']), correo: true, proveedores: new Set<string>() },
    appCheck: { apps: 1, conRecaptcha: 1, exigencia: new Map([['firestore.googleapis.com', 'ENFORCED'], ['firebasestorage.googleapis.com', 'ENFORCED']]) },
    firestore: { existe: true, ubicacion: 'us-east1', tipo: 'FIRESTORE_NATIVE', pitr: true, retencionSeg: 7 * 86400 },
    respaldos: [{ diario: true, semanal: false, retencionSeg: 14 * 86400 }],
    presupuestos: [{ monto: 50, moneda: 'USD', umbrales: [0.5, 0.9, 1] }],
    alertas: { registro: { existe: true, habilitada: true, canales: true }, latido: { existe: true, habilitada: true, canales: true } },
  } as unknown as Estado;
}
const ghComun = (): EstadoGithub => ({
  repositorio: { variables: new Map(), secretos: new Set() },
  production: { variables: new Map([['APP_CHECK_EXIGIDO', 'true']]), secretos: new Set() },
  'produccion-sitio': { variables: new Map(), secretos: new Set() },
  staging: { variables: new Map(), secretos: new Set() },
  entornos: ENTORNOS,
  publicada: false,
}) as unknown as EstadoGithub;
const comun = (p: Estado, opciones: { presupuesto?: { monto: number; moneda: string } | undefined } = {}) => reglasComun(p, ghComun(), { ...opciones, entornos: ENTORNOS });
const claves = (d: { clave: string }[]) => d.map((x) => x.clave).sort();

describe('argumentos: entorno y perfil', () => {
  it('por omisión son los del primer cliente (producción dedicada)', () => {
    const a = argsParidad(['--proyecto', 'tienda-prod'], ENV);
    expect(a).toMatchObject({ entorno: 'production', entornoSitio: 'produccion-sitio', sufijo: '_PROD', perfil: 'dedicada', presupuesto: undefined });
    expect(entornoSitioDe('production')).toBe('produccion-sitio');
  });
  it('la variable GCP_PROJECT_ID_PROD sigue dando el proyecto por omisión', () => {
    expect(argsParidad([], { ...ENV, GCP_PROJECT_ID_PROD: 'tienda-prod' }).proyecto).toBe('tienda-prod');
    expect(argsParidad(['--sufijo-repositorio', '_COMUN'], { ...ENV, GCP_PROJECT_ID_PROD: 'tienda-prod', GCP_PROJECT_ID_COMUN: 'novutienda-prod' }).proyecto).toBe('novutienda-prod');
  });
  it('--entorno deriva el Environment del sitio y valida los nombres', () => {
    const a = argsParidad(['--proyecto', 'novutienda-prod', '--entorno', 'produccion-comun', '--sufijo-repositorio', '_COMUN', '--perfil', 'comun', '--presupuesto', '50'], ENV);
    expect(a).toMatchObject({ entorno: 'produccion-comun', entornoSitio: 'produccion-comun-sitio', sufijo: '_COMUN', perfil: 'comun', presupuesto: { monto: 50, moneda: 'USD' } });
    expect(argsParidad(['--proyecto', 'novutienda-prod', '--entorno', 'x', '--entorno-sitio', 'y'], ENV).entornoSitio).toBe('y');
    expect(() => argsParidad(['--proyecto', 'novutienda-prod', '--entorno', 'con espacio'], ENV)).toThrow(/Environment/);
    expect(() => argsParidad(['--proyecto', 'novutienda-prod', '--entorno', 'a', '--entorno-sitio', 'a'], ENV)).toThrow(/sitio/);
    expect(() => argsParidad(['--proyecto', 'novutienda-prod', '--sufijo-repositorio', 'COMUN'], ENV)).toThrow(/sufijo/);
    expect(() => argsParidad(['--proyecto', 'novutienda-prod', '--perfil', 'otra'], ENV)).toThrow(/perfil/);
  });
  it('el presupuesto solo con el perfil común y como monto positivo; nunca se inventa', () => {
    expect(() => argsParidad(['--proyecto', 'novutienda-prod', '--presupuesto', '50'], ENV)).toThrow(/perfil comun/);
    for (const malo of ['0', '-5', 'abc', '10.123']) expect(() => argsParidad(['--proyecto', 'novutienda-prod', '--perfil', 'comun', '--presupuesto', malo], ENV)).toThrow(/monto positivo/);
    expect(() => argsParidad(['--proyecto', 'novutienda-prod', '--perfil', 'comun', '--presupuesto', '50', '--moneda', 'usd'], ENV)).toThrow(/ISO/);
    expect(argsParidad(['--proyecto', 'novutienda-prod', '--perfil', 'comun'], ENV).presupuesto).toBeUndefined();
  });
  it('armar-produccion acepta las mismas banderas', () => {
    const a = argsArmar(['--proyecto', 'novutienda-prod', '--entorno', 'produccion-comun', '--perfil', 'comun', '--presupuesto', '50'], ENV);
    expect(a).toMatchObject({ entorno: 'produccion-comun', perfil: 'comun', aplicar: false });
  });
});

describe('Environments de GitHub', () => {
  const rutas: string[] = [];
  const falso = (args: string[]): string => {
    const ruta = args[1] as string;
    rutas.push(ruta);
    if (/\/deployments\?/.test(ruta)) return '[]';
    if (/\/(variables|secrets)\?/.test(ruta)) return JSON.stringify({ variables: [], secrets: [] });
    return JSON.stringify({ id: 2, name: 'r', owner: { login: 'o', id: 1 } });
  };
  it('lee los Environments indicados y los guarda bajo su papel lógico', () => {
    const g = leerGithub('o/r', falso, { entorno: 'comun', entornoSitio: 'comun-sitio' });
    expect(g.entornos).toEqual({ production: 'comun', 'produccion-sitio': 'comun-sitio' });
    expect(rutas.some((x) => x.includes('/environments/comun/variables'))).toBe(true);
    expect(rutas.some((x) => x.includes('/environments/comun-sitio/secrets'))).toBe(true);
    expect(rutas.some((x) => x.includes('deployments?environment=comun&'))).toBe(true);
    expect(rutas.some((x) => x.includes('/environments/production/'))).toBe(false);
  });
  it('sin opciones lee production y produccion-sitio, como siempre', () => {
    rutas.length = 0;
    const g = leerGithub('o/r', falso);
    expect(g.entornos).toEqual({ production: 'production', 'produccion-sitio': 'produccion-sitio' });
    expect(rutas.some((x) => x.includes('/environments/production/variables'))).toBe(true);
    expect(rutas.some((x) => x.includes('/environments/produccion-sitio/variables'))).toBe(true);
    expect(rutas.some((x) => x.includes('deployments?environment=production&'))).toBe(true);
  });
  it('la regla de WIF usa el nombre real del Environment', () => {
    const p = comunSana();
    const bloquean = (e: typeof ENTORNOS) => clasificar(reglasProduccion(p, { fase: 'publicada', sitiosProd: SITIOS, entornos: e }), p).filter((d) => d.bloquea).map((d) => d.clave);
    expect(bloquean(ENTORNOS)).toEqual([]);
    // Con los nombres por omisión, esa misma cuenta no está atada a `production`: bloquea (no hay confusión entre producciones).
    expect(bloquean({ production: 'production', 'produccion-sitio': 'produccion-sitio' })).toEqual(expect.arrayContaining(['wif|sa:despliegue', 'wif|sa:despliegue-sitio']));
  });
  it('las variables de repositorio de la lista toman el sufijo de la producción', () => {
    expect(nombreRepositorio('GCP_PROJECT_ID_PROD', '_COMUN')).toBe('GCP_PROJECT_ID_COMUN');
    expect(nombreRepositorio('VITE_FIREBASE_API_KEY_PROD', '_PROD')).toBe('VITE_FIREBASE_API_KEY_PROD');
    expect(nombreRepositorio('STAGING_URL', '_COMUN')).toBe('STAGING_URL');
    const lista = cargarListaDocumento();
    const g = ghComun();
    g.repositorio.variables.set('GCP_PROJECT_ID_COMUN', 'novutienda-prod');
    const r = reglasGithub(g, lista, { proyectoProd: 'novutienda-prod', sufijo: '_COMUN' }).map((d) => d.clave);
    expect(r).toContain('repositorio|variables|VITE_MEDIOS_BASE_URL_COMUN');
    expect(r).not.toContain('repositorio|variables|VITE_MEDIOS_BASE_URL_PROD');
    expect(reglasGithub(g, lista, { proyectoProd: 'otro-proyecto', sufijo: '_COMUN' }).map((d) => d.clave)).toEqual(['GCP_PROJECT_ID_COMUN']);
  });
});

describe('perfil común: lo que se exige', () => {
  it('una producción común sana: sin diferencias', () => {
    expect(comun(comunSana(), { presupuesto: { monto: 50, moneda: 'USD' } })).toEqual([]);
  });
  it('PITR de 7 días', () => {
    const p = comunSana();
    p.firestore = { ...p.firestore!, pitr: false, retencionSeg: 3600 };
    expect(claves(comun(p))).toEqual(['pitr']);
    p.firestore = { ...p.firestore!, pitr: true, retencionSeg: 3600 };
    expect(claves(comun(p))).toEqual(['pitr']);
  });
  it('respaldo diario con retención de 14 días', () => {
    const p = comunSana();
    p.respaldos = [];
    expect(claves(comun(p))).toEqual(['respaldo|ausente']);
    p.respaldos = [{ diario: false, semanal: true, retencionSeg: 14 * 86400 }, { diario: true, semanal: false, retencionSeg: 7 * 86400 }];
    expect(claves(comun(p))).toEqual(['respaldo|distinto']);
  });
  it('presupuesto con avisos al 50, 90 y 100 % y, si se indicó, con el monto', () => {
    const p = comunSana();
    p.presupuestos = [];
    expect(claves(comun(p))).toEqual(['presupuesto|ausente']);
    p.presupuestos = [{ monto: 50, moneda: 'USD', umbrales: [0.5, 1] }];
    expect(claves(comun(p))).toEqual(['presupuesto|umbrales']);
    p.presupuestos = [{ monto: 80, moneda: 'USD', umbrales: [0.5, 0.9, 1] }];
    expect(comun(p)).toEqual([]);
    expect(claves(comun(p, { presupuesto: { monto: 50, moneda: 'USD' } }))).toEqual(['presupuesto|monto']);
  });
  it('las políticas de alertas.md: registro y latido, habilitadas y con canal', () => {
    const p = comunSana();
    p.alertas = { registro: { existe: false }, latido: { existe: true, habilitada: false, canales: true } } as unknown as NonNullable<Estado['alertas']>;
    expect(claves(comun(p))).toEqual(['alerta|latido|deshabilitada', 'alerta|registro']);
    p.alertas = { registro: { existe: true, habilitada: true, canales: false }, latido: { existe: true, habilitada: true, canales: true } } as unknown as NonNullable<Estado['alertas']>;
    expect(claves(comun(p))).toEqual(['alerta|registro|canal']);
  });
  it('App Check exigido en Firestore, Storage y Functions', () => {
    const p = comunSana();
    p.appCheck!.exigencia = new Map([['firestore.googleapis.com', 'UNENFORCED']]);
    expect(claves(comun(p))).toEqual(['app-check|exigido|firebasestorage.googleapis.com', 'app-check|exigido|firestore.googleapis.com']);
    const g = ghComun();
    g.production.variables.delete('APP_CHECK_EXIGIDO');
    expect(claves(reglasComun(comunSana(), g, { entornos: ENTORNOS }))).toEqual(['production|variables|APP_CHECK_EXIGIDO']);
  });
  it('una lectura que falló no se confunde con «falta»', () => {
    const p = comunSana();
    delete p.firestore;
    delete p.respaldos;
    delete p.presupuestos;
    delete p.alertas;
    delete p.appCheck;
    expect(comun(p)).toEqual([]);
  });
  it('las APIs que hacen falta para leer lo anterior', () => {
    const p = comunSana();
    p.apis = new Set(['monitoring.googleapis.com']);
    expect(claves(comun(p))).toEqual(['billingbudgets.googleapis.com', 'firebaseappcheck.googleapis.com']);
  });
});

describe('armar-produccion con el perfil común', () => {
  const ctx = (prod: Estado, extra: object = {}) => ({
    proyecto: 'novutienda-prod', numero: '222', repo: 'o/r', sujeto: 'repo:o@1/r@2', pool: 'github', stg: comunSana(), prod, sitiosProd: SITIOS,
    entornos: ENTORNOS, sufijo: '_COMUN', perfil: 'comun' as const, token: 't', ...extra,
  });
  const plan = (p: Estado, extra: object = {}, presupuesto?: { monto: number; moneda: string }) =>
    planificar(clasificar([...comun(p, { presupuesto }), ...reglasProduccion(p, { fase: 'publicada', sitiosProd: SITIOS, entornos: ENTORNOS })], p), ctx(p, { presupuesto, ...extra }));

  it('producción sana: plan vacío', () => {
    expect(plan(comunSana(), {}, { monto: 50, moneda: 'USD' })).toEqual([]);
  });
  it('arma PITR, respaldo diario de 14 días, presupuesto y App Check exigido, en ese orden y con sus comandos', () => {
    const p = comunSana();
    p.firestore = { ...p.firestore!, pitr: false, retencionSeg: 3600 };
    p.respaldos = [];
    p.presupuestos = [];
    p.appCheck!.exigencia = new Map();
    const pasos = plan(p, {}, { monto: 50, moneda: 'USD' });
    expect(pasos.map((x) => x.id)).toEqual(['firestore-pitr', 'firestore-respaldo-diario', 'presupuesto:mensual', 'app-check-exigido:firebasestorage.googleapis.com', 'app-check-exigido:firestore.googleapis.com']);
    const arg = (id: string) => pasos.find((x) => x.id === id)!.comando!.args.join(' ');
    expect(arg('firestore-pitr')).toContain('--enable-pitr');
    expect(arg('firestore-respaldo-diario')).toContain('--recurrence=daily --retention=14d');
    expect(arg('presupuesto:mensual')).toContain('--budget-amount=50USD');
    for (const u of ['0.5', '0.9', '1.0']) expect(arg('presupuesto:mensual')).toContain(`--threshold-rule=percent=${u}`);
    expect(arg('presupuesto:mensual')).toContain('--billing-account=AAAAAA-BBBBBB-CCCCCC');
    expect(arg('presupuesto:mensual')).toContain('--filter-projects=projects/222');
    expect(pasos.find((x) => x.id.startsWith('app-check-exigido'))!.accion).toBeTypeOf('function');
  });
  it('sin monto no inventa el presupuesto: queda manual', () => {
    const p = comunSana();
    p.presupuestos = [];
    const pasos = plan(p);
    expect(pasos.map((x) => x.id)).toEqual(['manual:regla:presupuesto|ausente']);
    expect(pasos[0]!.manual).toMatch(/no se inventa/);
  });
  it('App Check exigido sin ninguna app con reCAPTCHA queda manual (dejaría fuera al panel y al sitio)', () => {
    const p = comunSana();
    p.appCheck = { apps: 0, conRecaptcha: 0, exigencia: new Map() };
    const pasos = plan(p);
    expect(pasos.every((x) => x.manual !== undefined)).toBe(true);
    expect(pasos.map((x) => x.id)).toEqual(expect.arrayContaining(['manual:regla:app-check|exigido|firestore.googleapis.com']));
  });
  it('las políticas de alerta y los respaldos o presupuestos ya existentes pero distintos son manuales, nunca se pisan', () => {
    const p = comunSana();
    p.alertas = { registro: { existe: false }, latido: { existe: false } } as unknown as NonNullable<Estado['alertas']>;
    p.respaldos = [{ diario: false, semanal: true, retencionSeg: 14 * 86400 }];
    p.presupuestos = [{ monto: 50, moneda: 'USD', umbrales: [1] }];
    const pasos = plan(p, {}, { monto: 50, moneda: 'USD' });
    expect(pasos.every((x) => x.manual !== undefined)).toBe(true);
    expect(pasos.map((x) => x.id)).toEqual(expect.arrayContaining(['manual:regla:alerta|registro', 'manual:regla:alerta|latido', 'manual:regla:respaldo|distinto', 'manual:regla:presupuesto|umbrales']));
  });
  it('el subject de WIF usa el nombre real del Environment', () => {
    const p = comunSana();
    p.iamCuentas = new Map([['sa:despliegue', new Set()], ['sa:despliegue-sitio', new Set()]]);
    const pasos = plan(p);
    const wif = pasos.find((x) => x.id === 'wif:sa:despliegue')!;
    expect(wif.comando!.args).toContain('--member=principal://iam.googleapis.com/projects/222/locations/global/workloadIdentityPools/github/subject/repo:o@1/r@2:environment:comun');
    expect(pasos.find((x) => x.id === 'wif:sa:despliegue-sitio')!.comando!.args.join(' ')).toContain(':environment:comun-sitio');
  });
});

describe('evaluar: lo nuevo no cambia nada en la producción dedicada', () => {
  it('con el perfil dedicada no pide ni una lectura de las ampliadas', async () => {
    const llamadas: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      llamadas.push(String(url));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    try {
      await evaluar({
        proyecto: 'tienda-prod', staging: 'tienda-stg', repo: 'o/r', token: 't',
        leerGh: () => ({ ...ghComun(), repositorio: { variables: new Map([['GCP_PROJECT_ID_PROD', 'tienda-prod']]), secretos: new Set() } }) as unknown as EstadoGithub,
      }).catch(() => undefined);
    } finally {
      globalThis.fetch = original;
    }
    expect(llamadas.some((u) => /backupSchedules|billingbudgets|alertPolicies/.test(u))).toBe(false);
  });
});

describe('D7: capacidad de la función api', () => {
  const codigo = readFileSync(fileURLToPath(new URL('../../plataforma/funciones/servidor/index.ts', import.meta.url)), 'utf8');
  const config = readFileSync(fileURLToPath(new URL('../../plataforma/funciones/servidor/config.ts', import.meta.url)), 'utf8');
  it('el tope por omisión es 30 y es un parámetro (defineInt), porque firebase-tools no ve el entorno del job', () => {
    expect(config).toContain("defineInt('API_MAX_INSTANCES', { default: 30 })");
    expect(codigo).toMatch(/export const api = onRequest\(\s*\{[^}]*maxInstances: PARAMETROS\.apiMaxInstancias/);
  });
});
