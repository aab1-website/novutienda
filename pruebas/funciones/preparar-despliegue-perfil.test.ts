// .github/scripts/preparar-despliegue-firebase.sh, perfil de producción (B3): PERFIL_PRODUCCION (dedicada | comun) es
// obligatoria en production y prohibida en staging; P_API_MAX_INSTANCES (1 a 100) es obligatoria en production y vale 30 en
// staging; FIRMA_SOLO_DERIVADA y AMBIENTE_DISPARO_SITIO se derivan del perfil y nunca llegan por variable. Corre el script real
// en un árbol mínimo (sustitutos de `firebase`, `sitios-tenant.mjs` y `empaquetar.mjs`), como la prueba de cobertura.
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('.github/scripts/preparar-despliegue-firebase.sh');

const BASE = 'https://medios.ejemplo.test';
const FIREBASE_JSON = {
  hosting: [
    { target: 'sitio', public: 'dist/website', headers: [{ source: '**', headers: [{ key: 'Content-Security-Policy', value: "default-src 'self'" }] }] },
    { target: 'panel', public: 'dist/panel', headers: [{ source: '**', headers: [{ key: 'Content-Security-Policy', value: `default-src 'self'; img-src 'self' ${BASE}/` }] }] },
  ],
};
// EXTRA_ENV (opcional): contenido de un dist/funciones/.env.proyecto-x que pisaría al .env.
const EMPAQUETAR = `import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('dist/funciones', { recursive: true });
copyFileSync(process.env.FUNCIONES_PARAMETROS, 'dist/funciones/.env');
if (process.env.EXTRA_ENV) writeFileSync('dist/funciones/.env.proyecto-x', process.env.EXTRA_ENV);
`;

const temporales: string[] = [];
afterEach(() => { for (const t of temporales.splice(0)) rmSync(t, { recursive: true, force: true }); });

function correr(ambiente: 'staging' | 'production', extra: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'preparar-perfil-'));
  temporales.push(dir);
  for (const d of ['dist', 'scripts', 'plataforma/funciones/scripts', 'bin', 'runner']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'firebase.json'), JSON.stringify(FIREBASE_JSON));
  cpSync(join(dir, 'firebase.json'), join(dir, 'dist/firebase.json'));
  writeFileSync(join(dir, 'scripts/sitios-tenant.mjs'), 'process.exit(0);\n');
  writeFileSync(join(dir, 'plataforma/funciones/scripts/empaquetar.mjs'), EMPAQUETAR);
  writeFileSync(join(dir, 'bin/firebase'), '#!/usr/bin/env bash\nexit 0\n');
  chmodSync(join(dir, 'bin/firebase'), 0o755);
  const env: Record<string, string> = {
    PATH: `${join(dir, 'bin')}:${process.env['PATH'] ?? ''}`,
    RUNNER_TEMP: join(dir, 'runner'),
    AMBIENTE: ambiente,
    PROYECTO: 'proyecto-x',
    SITIO_ID: 'sitio-x',
    PANEL_ID: 'panel-x',
    PANEL_URL: 'https://panel-x.web.app',
    SOLO: 'functions',
    P_APP_CHECK_EXIGIDO: 'true',
    P_SITIO_URL: 'https://sitio-x.web.app',
    P_MEDIOS_BASE_URL: BASE,
    P_MEDIOS_BUCKET_PUBLICO: 'medios-publicos-x',
    VITE_MEDIOS_BASE_URL: BASE,
    ...extra,
  };
  const r = spawnSync('bash', [SCRIPT], { cwd: dir, env, encoding: 'utf8', timeout: 20_000 });
  let envFunciones = '';
  try { envFunciones = readFileSync(join(dir, 'dist/funciones/.env'), 'utf8'); } catch { /* sin archivo */ }
  const lineas = envFunciones.split('\n').filter(Boolean);
  const todas = (nombre: string) => lineas.filter((l) => l.startsWith(`${nombre}=`));
  return { codigo: r.status, salida: `${r.stdout}${r.stderr}`, todas };
}

const DEDICADA = { PERFIL_PRODUCCION: 'dedicada', P_API_MAX_INSTANCES: '10' };
const COMUN = { PERFIL_PRODUCCION: 'comun', P_API_MAX_INSTANCES: '30' };

describe('preparar-despliegue-firebase.sh: perfil de producción (B3)', () => {
  it('production sin PERFIL_PRODUCCION: falla cerrado', () => {
    const r = correr('production', { P_API_MAX_INSTANCES: '10' });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toContain('PERFIL_PRODUCCION es obligatoria');
  });

  it('production sin P_API_MAX_INSTANCES: falla cerrado', () => {
    for (const perfil of ['dedicada', 'comun']) {
      const r = correr('production', { PERFIL_PRODUCCION: perfil });
      expect(r.codigo, perfil).not.toBe(0);
      expect(r.salida).toContain('API_MAX_INSTANCES es obligatoria');
    }
  });

  it('production con un perfil desconocido: falla cerrado sin imprimir el valor', () => {
    const r = correr('production', { PERFIL_PRODUCCION: 'perfil-raro', P_API_MAX_INSTANCES: '10' });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).not.toContain('perfil-raro');
  });

  it('dedicada + 10: API_MAX_INSTANCES=10, FIRMA_SOLO_DERIVADA=false, AMBIENTE_DISPARO_SITIO vacío', () => {
    const r = correr('production', DEDICADA);
    expect(r.codigo, r.salida).toBe(0);
    expect(r.todas('API_MAX_INSTANCES')).toEqual(['API_MAX_INSTANCES=10']);
    expect(r.todas('FIRMA_SOLO_DERIVADA')).toEqual(['FIRMA_SOLO_DERIVADA=false']);
    expect(r.todas('AMBIENTE_DISPARO_SITIO')).toEqual(['AMBIENTE_DISPARO_SITIO=']);
    expect(r.todas('CONSTRUCTOR_SITIO_APP_ENV')).toEqual(['CONSTRUCTOR_SITIO_APP_ENV=production']);
  });

  it('comun + 30: API_MAX_INSTANCES=30, FIRMA_SOLO_DERIVADA=true, AMBIENTE_DISPARO_SITIO=produccion-comun', () => {
    const r = correr('production', COMUN);
    expect(r.codigo, r.salida).toBe(0);
    expect(r.todas('API_MAX_INSTANCES')).toEqual(['API_MAX_INSTANCES=30']);
    expect(r.todas('FIRMA_SOLO_DERIVADA')).toEqual(['FIRMA_SOLO_DERIVADA=true']);
    expect(r.todas('AMBIENTE_DISPARO_SITIO')).toEqual(['AMBIENTE_DISPARO_SITIO=produccion-comun']);
    expect(r.todas('CONSTRUCTOR_SITIO_APP_ENV')).toEqual(['CONSTRUCTOR_SITIO_APP_ENV=production']);
  });

  it('staging sin perfil: 30 por defecto, FIRMA_SOLO_DERIVADA=false, AMBIENTE_DISPARO_SITIO vacío', () => {
    const r = correr('staging');
    expect(r.codigo, r.salida).toBe(0);
    expect(r.todas('API_MAX_INSTANCES')).toEqual(['API_MAX_INSTANCES=30']);
    expect(r.todas('FIRMA_SOLO_DERIVADA')).toEqual(['FIRMA_SOLO_DERIVADA=false']);
    expect(r.todas('AMBIENTE_DISPARO_SITIO')).toEqual(['AMBIENTE_DISPARO_SITIO=']);
  });

  it('PERFIL_PRODUCCION en staging: falla cerrado (aun vacía)', () => {
    for (const perfil of ['comun', 'dedicada', '']) {
      const r = correr('staging', { PERFIL_PRODUCCION: perfil });
      expect(r.codigo, `«${perfil}»`).not.toBe(0);
      expect(r.salida).toContain('PERFIL_PRODUCCION no se admite en staging');
    }
  });

  it('FIRMA_SOLO_DERIVADA o AMBIENTE_DISPARO_SITIO por variable (con o sin P_): falla cerrado', () => {
    const casos: Array<[Record<string, string>, string]> = [
      [{ P_FIRMA_SOLO_DERIVADA: 'false' }, 'FIRMA_SOLO_DERIVADA'],
      [{ FIRMA_SOLO_DERIVADA: 'false' }, 'FIRMA_SOLO_DERIVADA'],
      [{ P_AMBIENTE_DISPARO_SITIO: 'production' }, 'AMBIENTE_DISPARO_SITIO'],
      [{ AMBIENTE_DISPARO_SITIO: 'production' }, 'AMBIENTE_DISPARO_SITIO'],
    ];
    for (const [extra, nombre] of casos) {
      for (const [ambiente, perfil] of [['production', COMUN], ['production', DEDICADA], ['staging', {}]] as const) {
        const r = correr(ambiente, { ...perfil, ...extra });
        expect(r.codigo, `${ambiente} ${JSON.stringify(extra)}`).not.toBe(0);
        expect(r.salida).toContain(`${nombre} no se admite como variable`);
      }
    }
  });

  it('API_MAX_INSTANCES fuera de 1..100 o no numérico: falla cerrado sin imprimir el valor', () => {
    for (const valor of ['0', '101', 'abc', '010', '-1', '1e2', ' 10']) {
      for (const [ambiente, perfil] of [['production', { PERFIL_PRODUCCION: 'dedicada' }], ['staging', {}]] as const) {
        const r = correr(ambiente, { ...perfil, P_API_MAX_INSTANCES: valor });
        expect(r.codigo, `${ambiente} «${valor}»`).not.toBe(0);
        expect(r.salida).toContain('API_MAX_INSTANCES debe ser un entero de 1 a 100');
      }
    }
  });

  it('API_MAX_INSTANCES en los bordes 1 y 100: rc 0', () => {
    for (const valor of ['1', '100']) {
      const r = correr('production', { PERFIL_PRODUCCION: 'comun', P_API_MAX_INSTANCES: valor });
      expect(r.codigo, `${valor}: ${r.salida}`).toBe(0);
      expect(r.todas('API_MAX_INSTANCES')).toEqual([`API_MAX_INSTANCES=${valor}`]);
    }
  });

  it('un .env.<proyecto> empaquetado que nombra los parámetros del perfil: falla cerrado', () => {
    for (const linea of ['FIRMA_SOLO_DERIVADA=false', 'AMBIENTE_DISPARO_SITIO=production', 'API_MAX_INSTANCES=100']) {
      const r = correr('production', { ...COMUN, EXTRA_ENV: `${linea}\n` });
      expect(r.codigo, linea).not.toBe(0);
      expect(r.salida).toContain('solo lo fija dist/funciones/.env, según el ambiente y el perfil');
    }
  });
});
