// Clave de firma de pedidos de NovuChat de UN tenant, en el gestor de secretos del proyecto (decisión D2 del plan de la producción híbrida).
//
//   node scripts/secreto-tenant.mjs --tenant <t> --proyecto <id> --lector <cuenta-de-servicio-de-NovuChat> [--verificar]   solo lectura (por defecto)
//   node scripts/secreto-tenant.mjs --tenant <t> --proyecto <id> --lector <cuenta> --aplicar [--confirmar-produccion]
//
// Qué hace: deriva la clave del tenant (HKDF-SHA256 del maestro NOVUCHAT_PEDIDOS_SECRETO con `novutienda/pedidos/v1/<tenant>`, igual que el
// servidor: paquetes/nucleo/src/seguridad/derivar.ts) y la guarda como un secreto propio `novuchat-pedidos-<tenant>` en Secret Manager del
// proyecto (réplica us-east1), con el permiso `secretmanager.secretAccessor` SOLO para la cuenta de servicio de NovuChat (--lector). NovuChat
// la lee de ahí: la clave nunca viaja por mensajes ni por el chat.
//
// Garantías:
// - NUNCA muestra ni escribe el valor: el maestro y la clave derivada viven solo en memoria; a gcloud la clave le llega por la entrada estándar
//   (jamás por argv), y su stderr se descarta. Las salidas dicen «igual» o «distinto», nunca el valor. Tampoco imprimen proyecto, tenant ni cuenta.
// - Solo opera si el tenant existe con `firmaPedidos: 'derivada'` (a un tenant heredado no le sirve una clave derivada).
// - Es idempotente: sin diferencias no escribe. Si el maestro rota, el valor queda «distinto» y --aplicar agrega una versión nueva.
// - Si el secreto ya tiene otros lectores además de la cuenta indicada, --aplicar se detiene (no concede ni retira permisos en silencio).
// - Entorno como alta-tenant (scripts/guardia-operador.mjs): GOOGLE_CLOUD_PROJECT igual a --proyecto; staging, o producción solo con
//   NOVUTIENDA_AMBIENTE=produccion, GCP_PROJECT_ID_PROD y --confirmar-produccion. No hay emulador de Secret Manager: se rechaza.
// - Escribe en un servicio externo: --aplicar solo corre con el «sí» de Andres.
// Códigos de salida: 0 bien, 1 rechazado por una regla, 2 uso inválido, 3 error de operación.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { validarEntornoAlta } from './guardia-operador.mjs';

export const RE_TENANT = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const RE_PROYECTO = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
export const RE_CUENTA = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
export const SECRETO_MAESTRO = 'NOVUCHAT_PEDIDOS_SECRETO';
export const ROL_LECTOR = 'roles/secretmanager.secretAccessor';
export const REGION = 'us-east1';

/** Id del secreto de un tenant en Secret Manager. */
export const idSecretoDe = (tenant) => `novuchat-pedidos-${tenant}`;

class ErrorUso extends Error {}
class Rechazo extends Error {}

function valor(args, nombre) {
  const i = args.indexOf(`--${nombre}`);
  const v = i > -1 ? args[i + 1] : undefined;
  if (i > -1 && (v === undefined || v.startsWith('--'))) throw new ErrorUso(`--${nombre} requiere un valor`);
  return v;
}

/**
 * Ejecuta gcloud. `entrada` va por la entrada estándar; la salida se captura en memoria y el stderr se descarta (podría traer identificadores).
 * Devuelve `{ ok, salida }`; nunca lanza ni imprime.
 */
export function gcloud(argumentos, entrada) {
  try {
    const salida = execFileSync('gcloud', argumentos, { encoding: 'utf8', input: entrada, stdio: [entrada === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'] });
    return { ok: true, salida };
  } catch {
    return { ok: false, salida: '' };
  }
}

/** Valor de `tenants/{t}.firmaPedidos` (`undefined` si el campo falta) o `null` si el tenant no existe. Solo lectura. */
async function leerFirmaTenant(proyecto, tenant) {
  const { getApps, initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  if (getApps().length === 0) initializeApp({ projectId: proyecto });
  try {
    const s = await getFirestore().doc(`tenants/${tenant}`).get();
    return s.exists ? s.data()?.firmaPedidos : null;
  } catch {
    throw new Error('no se pudo leer el tenant de Firestore');
  }
}

/** Clave derivada del tenant (la misma función que el servidor). */
async function derivarDelNucleo(maestro, tenant) {
  const { cargarManifiestos } = await import('./generar-reglas.mjs');
  await cargarManifiestos(); // registra los ganchos de TypeScript
  const { derivarClavePedidos } = await import(new URL('../paquetes/nucleo/src/seguridad/derivar.ts', import.meta.url).href);
  return derivarClavePedidos(maestro, tenant);
}

/**
 * Punto de entrada testeable. deps: { gcloud(argumentos, entrada), leerFirmaTenant(proyecto, tenant), derivar(maestro, tenant) }.
 * Devuelve { codigo, salida?, error? } sin tocar el proceso.
 */
export async function ejecutar(args, env = process.env, deps = {}) {
  const gc = deps.gcloud ?? gcloud;
  const leerFirma = deps.leerFirmaTenant ?? leerFirmaTenant;
  const derivar = deps.derivar ?? derivarDelNucleo;
  try {
    const uso = 'uso: --tenant <t> --proyecto <id> --lector <cuenta-de-servicio> [--verificar | --aplicar] [--confirmar-produccion]';
    const tenant = valor(args, 'tenant');
    const proyectoArg = valor(args, 'proyecto');
    const lector = valor(args, 'lector');
    if (tenant === undefined || proyectoArg === undefined || lector === undefined) return { codigo: 2, error: uso };
    const banderas = args.filter((a) => a === '--aplicar' || a === '--verificar');
    if (banderas.length > 1) return { codigo: 2, error: uso };
    const aplicar = banderas[0] === '--aplicar';
    if (!RE_TENANT.test(tenant)) return { codigo: 2, error: '--tenant inválido' };
    if (!RE_PROYECTO.test(proyectoArg)) return { codigo: 2, error: '--proyecto inválido' };
    if (!RE_CUENTA.test(lector)) return { codigo: 2, error: '--lector debe ser una cuenta de servicio (…@….iam.gserviceaccount.com)' };
    let proyecto;
    try {
      const entorno = validarEntornoAlta({ proyectoArg, confirmarProduccion: args.includes('--confirmar-produccion'), hostsEmulador: ['FIRESTORE_EMULATOR_HOST'], env });
      if (entorno.enEmulador) return { codigo: 2, error: 'Secret Manager no tiene emulador: use staging o producción' };
      proyecto = entorno.proyecto;
    } catch (e) {
      return { codigo: 2, error: e instanceof Error ? e.message : 'entorno inválido' };
    }

    // 1) El tenant debe existir y firmar con clave derivada.
    const firma = await leerFirma(proyecto, tenant);
    if (firma === null) throw new Rechazo('el tenant no existe');
    if (firma !== 'derivada') throw new Rechazo('el tenant no usa firma derivada (firmaPedidos): una clave derivada no le serviría');

    // 2) Maestro y clave derivada: solo en memoria.
    const m = gc(['secrets', 'versions', 'access', 'latest', `--secret=${SECRETO_MAESTRO}`, `--project=${proyecto}`]);
    const maestro = m.salida.replace(/\r?\n$/, '');
    if (!m.ok || maestro === '') throw new Error('no se pudo leer el secreto maestro de Secret Manager');
    const clave = await derivar(maestro, tenant);
    if (typeof clave !== 'string' || !/^[0-9a-f]{64}$/.test(clave)) throw new Error('la derivación no produjo una clave válida');

    // 3) Estado actual del secreto del tenant.
    const id = idSecretoDe(tenant);
    const base = [`--project=${proyecto}`];
    const existe = gc(['secrets', 'describe', id, ...base, '--format=value(name)']).ok;
    let valorIgual = false;
    let lectores = [];
    if (existe) {
      const v = gc(['secrets', 'versions', 'access', 'latest', `--secret=${id}`, ...base]);
      valorIgual = v.ok && v.salida.replace(/\r?\n$/, '') === clave;
      const p = gc(['secrets', 'get-iam-policy', id, ...base, '--format=json']);
      if (!p.ok) throw new Error('no se pudo leer el permiso del secreto');
      try {
        const bindings = JSON.parse(p.salida).bindings ?? [];
        lectores = bindings.filter((b) => b.role === ROL_LECTOR).flatMap((b) => b.members ?? []);
      } catch {
        throw new Error('el permiso del secreto no se pudo interpretar');
      }
    }
    const miembro = `serviceAccount:${lector}`;
    const tienePermiso = lectores.includes(miembro);
    const otros = lectores.filter((x) => x !== miembro).length;

    const hayCambios = !existe || !valorIgual || !tienePermiso;
    const lineas = [];
    if (!existe) lineas.push('secreto: ausente -> se creará (réplica us-east1)');
    if (!existe || !valorIgual) lineas.push(`valor: ${existe ? 'distinto' : 'sin versión'} -> se agrega una versión con la clave derivada`);
    if (!tienePermiso) lineas.push('permiso: falta secretAccessor para la cuenta de NovuChat indicada -> se concede');
    if (otros > 0) lineas.push(`permiso: ${otros} lector(es) más con secretAccessor en el secreto: revíselos (no se tocan)`);
    if (!hayCambios && otros === 0) lineas.push('el secreto ya está al día (valor igual, permiso solo para la cuenta indicada)');

    if (aplicar) {
      if (otros > 0) throw new Rechazo('el secreto tiene otros lectores además de la cuenta indicada: revíselos antes de aplicar');
      if (!existe) {
        const c = gc(['secrets', 'create', id, ...base, '--replication-policy=user-managed', `--locations=${REGION}`, '--labels=proposito=pedidos-novuchat']);
        if (!c.ok) throw new Error('no se pudo crear el secreto');
      }
      if (!existe || !valorIgual) {
        const a = gc(['secrets', 'versions', 'add', id, ...base, '--data-file=-'], clave);
        if (!a.ok) throw new Error('no se pudo agregar la versión del secreto');
      }
      if (!tienePermiso) {
        const b = gc(['secrets', 'add-iam-policy-binding', id, ...base, `--member=${miembro}`, `--role=${ROL_LECTOR}`, '--quiet']);
        if (!b.ok) throw new Error('no se pudo conceder el permiso al lector');
      }
    }
    lineas.push(aplicar ? (hayCambios ? 'secreto-tenant: aplicado.' : 'secreto-tenant: sin cambios.') : 'secreto-tenant: sin escritura (use --aplicar para escribir).');
    return { codigo: 0, salida: lineas.map((l) => (l.startsWith('secreto-tenant:') ? l : `  ${l}`)).join('\n') };
  } catch (e) {
    if (e instanceof ErrorUso) return { codigo: 2, error: e.message };
    if (e instanceof Rechazo) return { codigo: 1, error: e.message };
    // Mensajes propios, sin identificadores ni valores; cualquier otro error se reduce a una frase.
    return { codigo: 3, error: e instanceof Error && e.message.startsWith('no se pudo') ? e.message : 'error de operación' };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const r = await ejecutar(process.argv.slice(2));
  if (r.salida !== undefined) console.log(r.salida);
  if (r.error !== undefined) console.error(`secreto-tenant: ${r.error}`);
  process.exit(r.codigo);
}
