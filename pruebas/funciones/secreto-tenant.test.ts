// scripts/secreto-tenant.mjs con un gcloud simulado en memoria: no toca Secret Manager ni Firestore reales. Lo que más importa: el valor
// (maestro y clave derivada) nunca sale en la salida ni en los argumentos de gcloud, y --verificar no escribe.
import { describe, expect, it } from 'vitest';
import { derivarClavePedidos } from '@novutienda/nucleo/servidor';
import { ejecutar, idSecretoDe, ROL_LECTOR, SECRETO_MAESTRO } from '../../scripts/secreto-tenant.mjs';

const MAESTRO = 'maestro-ficticio-secreto-de-pruebas';
const TENANT = 'tienda-a';
const PROYECTO = 'proyecto-staging-x1';
const LECTOR = 'novuchat-lector@proyecto-novuchat.iam.gserviceaccount.com';
const ENV = { NOVUTIENDA_AMBIENTE: 'staging', GOOGLE_CLOUD_PROJECT: PROYECTO, GCP_PROJECT_ID_STAGING: PROYECTO };
const ARGS = ['--tenant', TENANT, '--proyecto', PROYECTO, '--lector', LECTOR];
const ID = idSecretoDe(TENANT);

interface Estado { existe: boolean; versiones: string[]; lectores: string[] }

function montar(o: { firma?: unknown; estado?: Partial<Estado>; maestroOk?: boolean } = {}) {
  const estado: Estado = { existe: false, versiones: [], lectores: [], ...o.estado };
  const llamadas: { argumentos: string[]; entrada?: string }[] = [];
  const gcloud = (argumentos: string[], entrada?: string) => {
    llamadas.push({ argumentos, ...(entrada !== undefined ? { entrada } : {}) });
    const [a, b] = argumentos;
    const nombre = argumentos.find((x) => x.startsWith('--secret='))?.slice(9) ?? argumentos[2];
    if (a === 'secrets' && b === 'versions' && argumentos[2] === 'access') {
      if (nombre === SECRETO_MAESTRO) return o.maestroOk === false ? { ok: false, salida: '' } : { ok: true, salida: `${MAESTRO}\n` };
      const v = estado.versiones.at(-1);
      return v === undefined ? { ok: false, salida: '' } : { ok: true, salida: v };
    }
    if (a === 'secrets' && b === 'describe') return { ok: estado.existe, salida: estado.existe ? 'x' : '' };
    if (a === 'secrets' && b === 'get-iam-policy') return { ok: true, salida: JSON.stringify({ bindings: estado.lectores.length === 0 ? [] : [{ role: ROL_LECTOR, members: estado.lectores }] }) };
    if (a === 'secrets' && b === 'create') { estado.existe = true; return { ok: true, salida: '' }; }
    if (a === 'secrets' && b === 'versions' && argumentos[2] === 'add') { estado.versiones.push(entrada ?? ''); return { ok: true, salida: '' }; }
    if (a === 'secrets' && b === 'add-iam-policy-binding') {
      estado.lectores.push(argumentos.find((x) => x.startsWith('--member='))!.slice(9));
      return { ok: true, salida: '' };
    }
    return { ok: false, salida: '' };
  };
  const deps = { gcloud, leerFirmaTenant: async () => (o.firma === undefined ? 'derivada' : o.firma), derivar: derivarClavePedidos };
  const correr = (extra: string[] = []) => ejecutar([...ARGS, ...extra], ENV, deps as never);
  const escribio = () => llamadas.some((l) => ['create', 'add', 'add-iam-policy-binding'].includes(l.argumentos[1] === 'versions' ? l.argumentos[2]! : l.argumentos[1]!));
  return { estado, llamadas, correr, escribio };
}

const CLAVE = derivarClavePedidos(MAESTRO, TENANT);
const sinValores = (texto: string | undefined): void => {
  expect(texto ?? '').not.toContain(MAESTRO);
  expect(texto ?? '').not.toContain(CLAVE);
  expect(texto ?? '').not.toContain(PROYECTO);
  expect(texto ?? '').not.toContain(TENANT);
  expect(texto ?? '').not.toContain(LECTOR);
};

describe('secreto-tenant: verificar (por defecto) no escribe', () => {
  it('con el secreto ausente muestra el plan y no llama a create, add ni binding', async () => {
    const m = montar();
    const r = await m.correr();
    expect(r.codigo).toBe(0);
    expect(r.salida).toMatch(/ausente -> se creará/);
    expect(r.salida).toMatch(/sin escritura/);
    expect(m.escribio()).toBe(false);
    sinValores(r.salida);
    expect((await m.correr(['--verificar'])).codigo).toBe(0);
    expect(m.escribio()).toBe(false);
  });
});

describe('secreto-tenant: aplicar', () => {
  it('crea el secreto con la clave derivada por stdin, réplica us-east1, y concede el permiso solo a la cuenta indicada', async () => {
    const m = montar();
    const r = await m.correr(['--aplicar']);
    expect(r.codigo).toBe(0);
    expect(r.salida).toMatch(/aplicado/);
    expect(m.estado).toEqual({ existe: true, versiones: [CLAVE], lectores: [`serviceAccount:${LECTOR}`] });
    const crear = m.llamadas.find((l) => l.argumentos[1] === 'create')!;
    expect(crear.argumentos).toEqual(expect.arrayContaining(['--replication-policy=user-managed', '--locations=us-east1']));
    expect(crear.argumentos).toContain(ID);
    // El valor viaja por la entrada estándar y nunca por argv, ni en la salida.
    const agregar = m.llamadas.find((l) => l.argumentos[2] === 'add')!;
    expect(agregar.entrada).toBe(CLAVE);
    expect(agregar.argumentos).toContain('--data-file=-');
    for (const l of m.llamadas) for (const x of l.argumentos) expect(x).not.toContain(CLAVE);
    sinValores(r.salida);
    // Rol exacto.
    expect(m.llamadas.find((l) => l.argumentos[1] === 'add-iam-policy-binding')!.argumentos).toContain(`--role=${ROL_LECTOR}`);
  });
  it('es idempotente: con el valor igual y el permiso puesto no escribe nada', async () => {
    const m = montar({ estado: { existe: true, versiones: [CLAVE], lectores: [`serviceAccount:${LECTOR}`] } });
    const r = await m.correr(['--aplicar']);
    expect(r.codigo).toBe(0);
    expect(r.salida).toMatch(/ya está al día/);
    expect(r.salida).toMatch(/sin cambios/);
    expect(m.escribio()).toBe(false);
  });
  it('si el maestro rotó (valor distinto) agrega una versión nueva y no toca el permiso', async () => {
    const m = montar({ estado: { existe: true, versiones: ['clave-vieja'], lectores: [`serviceAccount:${LECTOR}`] } });
    const verificar = await m.correr();
    expect(verificar.salida).toMatch(/valor: distinto/);
    expect(m.escribio()).toBe(false);
    sinValores(verificar.salida);
    await m.correr(['--aplicar']);
    expect(m.estado.versiones).toEqual(['clave-vieja', CLAVE]);
    expect(m.estado.lectores).toHaveLength(1);
  });
  it('si hay otros lectores en el secreto se detiene y no escribe nada', async () => {
    const m = montar({ estado: { existe: true, versiones: [CLAVE], lectores: ['user:alguien@ejemplo.test'] } });
    const informe = await m.correr();
    expect(informe.salida).toMatch(/1 lector\(es\) más/);
    const r = await m.correr(['--aplicar']);
    expect(r.codigo).toBe(1);
    expect(r.error).toMatch(/otros lectores/);
    expect(m.escribio()).toBe(false);
    expect(`${informe.salida}${r.error}`).not.toContain('alguien@ejemplo.test');
  });
});

describe('secreto-tenant: rechazos', () => {
  it('un tenant heredado, ausente o con valor raro no recibe clave derivada', async () => {
    for (const firma of ['heredada', undefined, 'otra']) {
      const r = await ejecutar([...ARGS, '--aplicar'], ENV, { gcloud: () => ({ ok: false, salida: '' }), leerFirmaTenant: async () => firma, derivar: derivarClavePedidos } as never);
      expect(r.codigo, String(firma)).toBe(1);
      expect(r.error).toMatch(/firma derivada/);
    }
    const inexistente = await ejecutar([...ARGS, '--aplicar'], ENV, { gcloud: () => ({ ok: false, salida: '' }), leerFirmaTenant: async () => null, derivar: derivarClavePedidos } as never);
    expect([inexistente.codigo, inexistente.error]).toEqual([1, 'el tenant no existe']);
  });
  it('si no se puede leer el maestro es un error de operación sin valores', async () => {
    const m = montar({ maestroOk: false });
    const r = await m.correr(['--aplicar']);
    expect(r.codigo).toBe(3);
    expect(m.escribio()).toBe(false);
    sinValores(r.error);
  });
  it('uso y entorno inválidos: cuenta que no es de servicio, tenant mal formado, proyecto distinto, producción sin confirmar, emulador', async () => {
    const llamadas: string[][] = [];
    const con = (args: string[], env: Record<string, string> = ENV) => ejecutar(args, env, { gcloud: (a: string[]) => { llamadas.push(a); return { ok: false, salida: '' }; }, leerFirmaTenant: async () => 'derivada', derivar: derivarClavePedidos } as never);
    expect((await con(['--tenant', TENANT, '--proyecto', PROYECTO])).codigo).toBe(2);
    expect((await con(['--tenant', TENANT, '--proyecto', PROYECTO, '--lector', 'persona@ejemplo.test'])).codigo).toBe(2);
    expect((await con(['--tenant', 'Tienda A', '--proyecto', PROYECTO, '--lector', LECTOR])).codigo).toBe(2);
    expect((await con(ARGS, { ...ENV, GOOGLE_CLOUD_PROJECT: 'otro-proyecto-x2' })).codigo).toBe(2);
    expect((await con([...ARGS, '--aplicar', '--verificar'])).codigo).toBe(2);
    const prod = await con(ARGS, { NOVUTIENDA_AMBIENTE: 'produccion', GOOGLE_CLOUD_PROJECT: PROYECTO, GCP_PROJECT_ID_PROD: PROYECTO });
    expect([prod.codigo, prod.error]).toEqual([2, expect.stringMatching(/--confirmar-produccion/)]);
    const emulador = await con(ARGS, { NOVUTIENDA_AMBIENTE: 'emulador', GOOGLE_CLOUD_PROJECT: 'demo-pruebas', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' });
    expect(emulador.codigo).toBe(2);
    expect(llamadas).toEqual([]);
  });
});
