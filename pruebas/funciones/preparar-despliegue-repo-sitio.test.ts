// .github/scripts/preparar-despliegue-firebase.sh y GITHUB_REPO_SITIO (disparo de la reconstrucción del sitio). Producción por
// cliente: se admite en staging y en production; la función sabe a qué ambiente disparar por CONSTRUCTOR_SITIO_APP_ENV,
// que el script fija con AMBIENTE. Corre el script real en un árbol mínimo con sustitutos (no toca la nube ni compila).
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
const EMPAQUETAR = `import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('dist/funciones', { recursive: true });
copyFileSync(process.env.FUNCIONES_PARAMETROS, 'dist/funciones/.env');
`;

const temporales: string[] = [];
afterEach(() => { for (const t of temporales.splice(0)) rmSync(t, { recursive: true, force: true }); });

function correr(ambiente: 'staging' | 'production', extra: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'preparar-repo-sitio-'));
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
    // B3: en production el perfil y el tope de la API son entradas obligatorias.
    ...(ambiente === 'production' ? { PERFIL_PRODUCCION: 'dedicada', P_API_MAX_INSTANCES: '10' } : {}),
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
  try { envFunciones = readFileSync(join(dir, 'dist/funciones/.env'), 'utf8'); } catch { /* sin empaquetar */ }
  return { codigo: r.status, salida: `${r.stdout}${r.stderr}`, envFunciones };
}

const lineas = (env: string, nombre: string) => env.split('\n').filter((l) => l.startsWith(`${nombre}=`));

describe('preparar-despliegue-firebase.sh: GITHUB_REPO_SITIO', () => {
  it.each(['staging', 'production'] as const)('%s: un repositorio válido llega a Functions junto con su ambiente', (ambiente) => {
    const r = correr(ambiente, { P_GITHUB_REPO_SITIO: 'organizacion/repositorio' });
    expect(r.codigo, r.salida).toBe(0);
    expect(lineas(r.envFunciones, 'GITHUB_REPO_SITIO')).toEqual(['GITHUB_REPO_SITIO=organizacion/repositorio']);
    expect(lineas(r.envFunciones, 'CONSTRUCTOR_SITIO_APP_ENV')).toEqual([`CONSTRUCTOR_SITIO_APP_ENV=${ambiente}`]);
  });

  it('production sin repositorio: disparo deshabilitado (línea vacía), rc 0', () => {
    const r = correr('production');
    expect(r.codigo, r.salida).toBe(0);
    expect(lineas(r.envFunciones, 'GITHUB_REPO_SITIO')).toEqual(['GITHUB_REPO_SITIO=']);
  });

  it.each(['staging', 'production'] as const)('%s: forma inválida falla cerrado sin imprimir el valor', (ambiente) => {
    const r = correr(ambiente, { P_GITHUB_REPO_SITIO: 'https://valor-raro.ejemplo/x' });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toContain('GITHUB_REPO_SITIO debe tener la forma owner/nombre');
    expect(r.salida).not.toContain('valor-raro');
  });

  it('un CONSTRUCTOR_SITIO_APP_ENV distinto del ambiente falla cerrado (el disparo no puede ir al otro ambiente)', () => {
    const r = correr('production', { P_GITHUB_REPO_SITIO: 'organizacion/repositorio', P_CONSTRUCTOR_SITIO_APP_ENV: 'staging' });
    expect(r.codigo).not.toBe(0);
    expect(r.salida).toContain('CONSTRUCTOR_SITIO_APP_ENV no coincide con AMBIENTE');
  });
});
