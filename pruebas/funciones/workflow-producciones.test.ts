// Producción común (B3) en los workflows: la dedicada (job desplegar-produccion, Environment production) no cambia salvo el
// orden (needs/if) y dos entradas fijas del perfil; la común es una copia con su Environment, su concurrencia y sus variables.
// Lectura de texto, partiendo en bloques por `^  <job>:$` (el repositorio no declara una librería YAML).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const CI = readFileSync(resolve('.github/workflows/ci-node-firebase.yml'), 'utf8');
const SITIO = readFileSync(resolve('.github/workflows/reconstruir-sitio.yml'), 'utf8');

/** Texto del job `nombre` (desde `  nombre:` hasta el siguiente job o el fin del archivo), sin comentarios de línea completa. */
function job(texto: string, nombre: string): string {
  const lineas = texto.split('\n');
  const inicio = lineas.indexOf(`  ${nombre}:`);
  if (inicio < 0) throw new Error(`no existe el job ${nombre}`);
  let fin = lineas.length;
  for (let i = inicio + 1; i < lineas.length; i++) {
    if (/^ {2}[a-z][a-z0-9-]*:$/.test(lineas[i] as string)) { fin = i; break; }
  }
  return lineas.slice(inicio, fin).filter((l) => !/^\s*#/.test(l)).join('\n');
}

/** Secuencia de nombres de pasos (`      - name: …`). */
const pasos = (bloque: string) => [...bloque.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1]);

const DEDICADA = job(CI, 'desplegar-produccion');
const COMUN = job(CI, 'desplegar-produccion-comun');
const ESTADO = job(CI, 'estado-produccion-comun');

describe('ci-node-firebase.yml: la dedicada no cambia', () => {
  it('Environment production, cuenta, proyecto y base de medios de la dedicada', () => {
    expect(DEDICADA).toMatch(/environment:\n\s+name: production\n/);
    expect(DEDICADA).toContain('group: deploy-production\n');
    expect(DEDICADA).toContain('secrets.GCP_SA_DEPLOY_PROD');
    expect(DEDICADA).toContain('vars.GCP_PROJECT_ID_PROD');
    expect(DEDICADA).toContain('vars.VITE_MEDIOS_BASE_URL_PROD');
    expect(DEDICADA).toContain('name: dist-production\n');
  });

  it('fija el perfil dedicada y el tope de 10 instancias (D7)', () => {
    expect(DEDICADA).toContain('PERFIL_PRODUCCION: dedicada');
    expect(DEDICADA).toContain("P_API_MAX_INSTANCES: '10'");
  });

  it('ninguna referencia a la común', () => {
    expect(DEDICADA).not.toMatch(/_COMUN\b/);
    expect(DEDICADA).not.toContain('PERFIL_PRODUCCION: comun');
  });

  it('corre después de la común: solo si terminó en success o se saltó por no estar configurada', () => {
    expect(DEDICADA).toMatch(/needs: \[[^\]]*\bestado-produccion-comun\b[^\]]*\bdesplegar-produccion-comun\b[^\]]*\]/);
    const si = DEDICADA.replace(/\s+/g, ' ');
    expect(si).toContain("needs.estado-produccion-comun.outputs.configurada == 'false'");
    expect(si).toContain("needs.desplegar-produccion-comun.result == 'success'");
    expect(si).toContain("needs.desplegar-produccion-comun.result == 'skipped'");
    expect(si).toContain("needs.estado-produccion-comun.result == 'success'");
    expect(si).toContain('!cancelled()');
    for (const n of ['calidad', 'seguridad-estatica', 'construir', 'exigir-dast-staging']) {
      expect(si, n).toContain(`needs.${n}.result == 'success'`);
    }
  });

  it('sin continue-on-error nuevo: solo la copia previa del panel lo usa', () => {
    expect(DEDICADA.match(/continue-on-error:/g) ?? []).toHaveLength(1);
    expect(COMUN.match(/continue-on-error:/g) ?? []).toHaveLength(1);
  });
});

describe('ci-node-firebase.yml: la común es una copia de la dedicada', () => {
  it('misma secuencia de pasos que la dedicada', () => {
    expect(pasos(DEDICADA).length).toBeGreaterThan(5);
    expect(pasos(COMUN)).toEqual(pasos(DEDICADA));
  });

  it('Environment produccion-comun, concurrencia propia, perfil comun y 30 instancias', () => {
    expect(COMUN).toMatch(/environment:\n\s+name: produccion-comun\n/);
    expect(COMUN).toContain('group: deploy-produccion-comun\n');
    expect(COMUN).toContain('cancel-in-progress: false');
    expect(COMUN).toContain('PERFIL_PRODUCCION: comun');
    expect(COMUN).toContain("P_API_MAX_INSTANCES: '30'");
    expect(COMUN).toContain('name: dist-produccion-comun\n');
    expect(COMUN).toContain('vars.GCP_PROJECT_ID_COMUN');
    expect(COMUN).toContain('vars.VITE_MEDIOS_BASE_URL_COMUN');
  });

  it('ninguna variable de la dedicada (vars.*_PROD), salvo la lista de aprobadores del pase B0', () => {
    // APROBADORES_PROD no identifica un proyecto: es la lista de personas que pueden lanzar producción por workflow_dispatch.
    const propias = [...COMUN.matchAll(/vars\.([A-Z0-9_]+_PROD)\b/g)].map((m) => m[1]);
    expect(propias.filter((v) => v !== 'APROBADORES_PROD')).toEqual([]);
  });

  it('solo corre si estado-produccion-comun la confirmó configurada', () => {
    expect(COMUN).toMatch(/needs: \[[^\]]*\bestado-produccion-comun\b[^\]]*\]/);
    expect(COMUN.replace(/\s+/g, ' ')).toContain("needs.estado-produccion-comun.outputs.configurada == 'true'");
  });

  it('id-token solo en los jobs que autentican', () => {
    expect(COMUN).toContain('id-token: write');
    expect(ESTADO).not.toContain('id-token');
  });
});

describe('ci-node-firebase.yml: estado-produccion-comun', () => {
  it('sin Environment ni secretos; avisa y se salta sin proyecto común', () => {
    expect(ESTADO).not.toMatch(/^\s+environment:/m);
    expect(ESTADO).not.toContain('secrets.');
    expect(ESTADO).toContain('vars.GCP_PROJECT_ID_COMUN');
    expect(ESTADO).toContain('::warning::Producción común no configurada (GCP_PROJECT_ID_COMUN vacía)');
    expect(ESTADO).toContain('configurada=false');
  });

  it('con proyecto común exige revisores obligatorios en el Environment produccion-comun', () => {
    expect(ESTADO).toContain('environments/produccion-comun');
    expect(ESTADO).toContain('required_reviewers');
    expect(ESTADO).toContain('configurada=true');
  });
});

describe('ci-node-firebase.yml: post-despliegue de cada producción', () => {
  it("post-despliegue registra 'production' y post-despliegue-comun 'produccion-comun'", () => {
    const post = job(CI, 'post-despliegue');
    const postComun = job(CI, 'post-despliegue-comun');
    expect(post).toContain("environment: 'production'");
    expect(post).toMatch(/needs: desplegar-produccion\n/);
    expect(postComun).toContain("environment: 'produccion-comun'");
    expect(postComun).toMatch(/needs: desplegar-produccion-comun\n/);
    expect(postComun).not.toContain("environment: 'production'");
  });

  it('construir compila produccion-comun solo con GCP_PROJECT_ID_COMUN', () => {
    expect(job(CI, 'construir')).toContain(
      `vars.GCP_PROJECT_ID_COMUN != '' && '["staging","production","produccion-comun"]' || '["staging","production"]'`,
    );
  });
});

describe('reconstruir-sitio.yml: ambiente produccion-comun', () => {
  it('la entrada ambiente admite staging, production y produccion-comun', () => {
    expect(SITIO).toContain('options: [staging, production, produccion-comun]');
  });

  it('los tres crons (staging, production, produccion-comun)', () => {
    for (const cron of ["'*/15 * * * *'", "'7-59/15 * * * *'", "'11-59/15 * * * *'"]) {
      expect(SITIO).toContain(`- cron: ${cron}`);
    }
    const elegir = job(SITIO, 'elegir-ambiente');
    expect(elegir).toContain("CRON_PRODUCCION='7-59/15 * * * *'");
    expect(elegir).toContain("CRON_COMUN='11-59/15 * * * *'");
  });

  it('la común compila el tag en vivo de produccion-comun con su Environment y sufijo', () => {
    const elegir = job(SITIO, 'elegir-ambiente');
    expect(elegir).toContain('deployments?environment=${ambiente_vivo}');
    expect(elegir).toContain('ambiente_vivo=produccion-comun');
    expect(elegir).toContain('ambiente_vivo=production');
    expect(elegir).toContain('entorno=produccion-comun-sitio; sufijo=COMUN');
    expect(elegir).toContain('entorno=produccion-sitio; sufijo=PROD');
    expect(elegir).toContain('vars.GCP_PROJECT_ID_COMUN');
  });

  it('concurrencia por grupo; la dedicada conserva reconstruir-production-<clave>', () => {
    expect(job(SITIO, 'reconstruir')).toContain('group: reconstruir-${{ needs.elegir-ambiente.outputs.grupo }}-${{ matrix.clave }}');
    expect(job(SITIO, 'elegir-ambiente')).toContain('grupo=production');
  });
});
