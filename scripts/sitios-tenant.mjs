// Sitios de Hosting por tenant: matriz de reconstrucción y guardia del despliegue.
//
//   node scripts/sitios-tenant.mjs matriz [--clave c] [--sitios "<json>"]
//   node scripts/sitios-tenant.mjs validar-solo --ambiente staging|production --solo "<lista>" [--sitios "<json>"]
//
// Contrato:
// - SITIOS_TENANT (variable de entorno, o --sitios) es un JSON `[{ clave, tenant, sitio, url }]`:
//     clave   ^[a-z0-9]{1,12}$, única; es lo único que se imprime en logs públicos.
//     tenant  id de tenant del núcleo (^[a-z0-9][a-z0-9-]{0,62}$), único: un tenant, un sitio (comparten la cola de reconstrucción).
//     sitio   id del sitio de Hosting, ^[a-z0-9-]{6,30}$, único.
//     url     https sin ruta (solo origen).
// - `matriz` imprime `{"include":[{clave,tenant,sitio,url}]}` (formato de `strategy.matrix` de GitHub); con --clave, solo esa entrada
//   (error si no existe).
// - `validar-solo` revisa la lista de FIREBASE_DEPLOY_ONLY (separada por comas):
//     staging: lista PERMITIDA, no negra. Solo valen `functions[:x]`, `firestore[:rules|:indexes]`, `storage` y `hosting:panel`;
//       cualquier otra entrada (vacía, `hosting`, `hosting:sitio`, `hosting:<sitio de tenant>`, `hosting:,functions`…) es problema.
//       La lista completa vacía también lo es (desplegaría también los sitios).
//     production (DC3): mientras SITIOS_TENANT tenga a lo sumo 1 entrada (--sitios), producción sigue desplegando `hosting` del sitio de T1
//       y `hosting`/`hosting:sitio` valen. Con más de 1 entrada en --sitios se rechazan `hosting` sin calificar y `hosting:sitio`.
//       Se cuentan las entradas de --sitios, no las de --solo. `hosting:<id de sitio de tenant>` se rechaza siempre que se pasen sitios.
// - `verificar --ambiente staging|production [--proyecto <id>] [--sitios "<json>"]` (simulacro, solo lectura) rechaza (código 1) todo
//   sitio asignado a un tenant que coincida con el sitio POR DEFECTO del proyecto de Firebase (el que se llama igual que el proyecto):
//   Hosting no lo admite para un comercio y, si no, solo se descubre al reconstruir. El proyecto sale de --proyecto o, por ambiente, de
//   GCP_PROJECT_ID_STAGING / GCP_PROJECT_ID_PROD. El mensaje nombra la entrada y la clave, nunca el id del sitio ni del proyecto.
//   Las banderas exigen valor: un valor que empieza con `--` es uso inválido (código 2).
// - `url-sitio --clave <c> --proyecto <id> [--sitios "<json>"] [--verificar | --aplicar] [--confirmar-produccion]` escribe `tenants/{t}.urlSitio`
//   (DC4) con la url de la entrada de SITIOS_TENANT: el catálogo de NovuChat arma `urlProducto` con ella. Escribe solo con --aplicar (con «sí»
//   de Andres) y solo ese campo; entorno como alta-tenant (scripts/guardia-operador.mjs). La lógica vive en plataforma/operador/url-sitio.ts.
//   Es la única orden que usa firebase-admin (se carga solo aquí).
// - Sin dependencias npm (salvo `url-sitio`). Los errores nunca imprimen valores, solo la posición y el motivo. Código de salida: 0 bien, 1 inválido, 2 uso.
import { pathToFileURL } from 'node:url';

export const RE_CLAVE = /^[a-z0-9]{1,12}$/;
export const RE_TENANT = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const RE_SITIO = /^[a-z0-9-]{6,30}$/;
export const AMBIENTES = ['staging', 'production'];

class ErrorUso extends Error {}

export class ErrorSitios extends Error {
  constructor(errores) {
    super(`SITIOS_TENANT inválido: ${errores.join('; ')}`);
    this.name = 'ErrorSitios';
    this.errores = errores;
  }
}

function urlSinRuta(u) {
  if (typeof u !== 'string' || !/^https:\/\/[^/?#\s@]+\/?$/.test(u)) return false;
  try {
    return new URL(u).pathname === '/';
  } catch {
    return false;
  }
}

/** Valida SITIOS_TENANT (texto JSON). Devuelve la lista; lanza ErrorSitios sin imprimir valores. */
export function parsearSitios(texto) {
  let datos;
  try {
    datos = JSON.parse(texto ?? '');
  } catch {
    throw new ErrorSitios(['no es JSON']);
  }
  if (!Array.isArray(datos) || datos.length === 0) throw new ErrorSitios(['debe ser una lista no vacía']);
  const errores = [];
  const claves = new Set();
  const sitios = new Set();
  const tenants = new Set();
  const salida = [];
  datos.forEach((e, i) => {
    const donde = `entrada ${i + 1}`;
    if (typeof e !== 'object' || e === null || Array.isArray(e)) {
      errores.push(`${donde}: debe ser un objeto`);
      return;
    }
    if (Object.keys(e).sort().join(',') !== 'clave,sitio,tenant,url') errores.push(`${donde}: campos distintos de clave, tenant, sitio y url`);
    if (typeof e.clave !== 'string' || !RE_CLAVE.test(e.clave)) errores.push(`${donde}: clave inválida`);
    else if (claves.has(e.clave)) errores.push(`${donde}: clave repetida`);
    else claves.add(e.clave);
    if (typeof e.tenant !== 'string' || !RE_TENANT.test(e.tenant)) errores.push(`${donde}: tenant inválido`);
    else if (tenants.has(e.tenant)) errores.push(`${donde}: tenant repetido`);
    else tenants.add(e.tenant);
    if (typeof e.sitio !== 'string' || !RE_SITIO.test(e.sitio)) errores.push(`${donde}: sitio inválido`);
    else if (sitios.has(e.sitio)) errores.push(`${donde}: sitio repetido`);
    else sitios.add(e.sitio);
    if (!urlSinRuta(e.url)) errores.push(`${donde}: url debe ser https sin ruta`);
    salida.push({ clave: e.clave, tenant: e.tenant, sitio: e.sitio, url: e.url });
  });
  if (errores.length > 0) throw new ErrorSitios(errores);
  return salida;
}

/** Matriz de GitHub Actions; con `clave` solo esa entrada (lanza si no existe). */
export function construirMatriz(sitios, clave) {
  const incluidos = clave === undefined ? sitios : sitios.filter((s) => s.clave === clave);
  if (incluidos.length === 0) throw new ErrorSitios(['la clave pedida no existe en SITIOS_TENANT']);
  return { include: incluidos.map((s) => ({ clave: s.clave, tenant: s.tenant, sitio: s.sitio, url: s.url })) };
}

/** Separa la lista de FIREBASE_DEPLOY_ONLY en entradas sin espacios ni vacías. */
export const entradasDeSolo = (lista) => (lista ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');

/** Entradas permitidas en staging (lista blanca). */
export const RE_SOLO_STAGING = /^(functions(:[A-Za-z0-9_.-]+)?|firestore(:(rules|indexes))?|storage|hosting:panel)$/;

/**
 * Guardia de FIREBASE_DEPLOY_ONLY. Devuelve los problemas (vacío = válida); nunca incluye valores.
 * staging: solo la lista permitida (RE_SOLO_STAGING). production (DC3): `hosting` sin calificar o `hosting:sitio` se rechazan solo
 * cuando `sitios` tiene más de 1 entrada; `hosting:<sitio de tenant>` siempre que se pasen sitios.
 */
export function validarSolo(ambiente, lista, sitios = []) {
  if (!AMBIENTES.includes(ambiente)) return ['ambiente no válido'];
  const entradas = entradasDeSolo(lista);
  const problemas = [];
  if (ambiente === 'staging' && entradas.length === 0) problemas.push('la lista está vacía: desplegaría también los sitios');
  if (ambiente === 'staging') {
    // La lista cruda se parte por comas sin descartar vacías: `hosting:,functions` o una coma suelta son problema.
    const crudas = (lista ?? '').split(',').map((s) => s.trim());
    if (crudas.length > 1 || crudas[0] !== '') {
      crudas.forEach((e, i) => {
        if (!RE_SOLO_STAGING.test(e)) problemas.push(`entrada ${i + 1}: no está en la lista permitida de staging`);
      });
    }
    return problemas;
  }
  const ids = new Set(sitios.map((s) => `hosting:${s.sitio}`));
  entradas.forEach((e, i) => {
    if (ids.has(e)) problemas.push(`entrada ${i + 1}: es un sitio de tenant`);
    else if (sitios.length > 1 && e === 'hosting') problemas.push(`entrada ${i + 1}: hosting sin calificar despliega los sitios`);
    else if (sitios.length > 1 && e === 'hosting:sitio') problemas.push(`entrada ${i + 1}: hosting:sitio no se despliega desde el CI`);
  });
  return problemas;
}

/**
 * Avisa de los sitios de tenant que coinciden con el sitio por defecto del proyecto (mismo id que el proyecto).
 * Devuelve los problemas (vacío = ninguno); nunca incluye el id del sitio ni del proyecto.
 */
export function sitiosPorDefecto(sitios, proyecto) {
  const p = (proyecto ?? '').trim();
  if (p === '') return [];
  return sitios
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.sitio === p)
    .map(
      ({ s, i }) =>
        `entrada ${i + 1} (clave ${s.clave}): su sitio es el sitio por defecto del proyecto y no se puede usar para un comercio. ` +
        'Cree un sitio propio (por ejemplo, el nombre del comercio) con `firebase hosting:sites:create <sitio>` y asígnelo en la ' +
        'entrada de SITIOS_TENANT (campo sitio) antes de reconstruir',
    );
}

function valor(args, nombre) {
  const i = args.indexOf(`--${nombre}`);
  const v = i > -1 ? args[i + 1] : undefined;
  if (v !== undefined && v.startsWith('--')) throw new ErrorUso(`--${nombre} requiere un valor`);
  return v;
}

/** Punto de entrada testeable: devuelve { codigo, salida?, error? } sin tocar el proceso. */
export function ejecutar(args, env = process.env) {
  const [sub] = args;
  try {
    if (sub === 'matriz') {
      const sitios = parsearSitios(valor(args, 'sitios') ?? env.SITIOS_TENANT);
      return { codigo: 0, salida: JSON.stringify(construirMatriz(sitios, valor(args, 'clave'))) };
    }
    if (sub === 'validar-solo') {
      const ambiente = valor(args, 'ambiente');
      const lista = valor(args, 'solo');
      if (ambiente === undefined || lista === undefined) return { codigo: 2, error: 'uso: validar-solo --ambiente staging|production --solo "<lista>" [--sitios "<json>"]' };
      const crudo = valor(args, 'sitios') ?? env.SITIOS_TENANT;
      const sitios = crudo === undefined || crudo.trim() === '' || crudo.trim() === '[]' ? [] : parsearSitios(crudo);
      const problemas = validarSolo(ambiente, lista, sitios);
      if (problemas.length > 0) return { codigo: 1, error: `FIREBASE_DEPLOY_ONLY inválido: ${problemas.join('; ')}` };
      return { codigo: 0, salida: 'FIREBASE_DEPLOY_ONLY válido' };
    }
    if (sub === 'verificar') {
      const ambiente = valor(args, 'ambiente');
      if (!AMBIENTES.includes(ambiente ?? '')) return { codigo: 2, error: 'uso: verificar --ambiente staging|production [--proyecto <id>] [--sitios "<json>"]' };
      const proyecto = valor(args, 'proyecto') ?? (ambiente === 'production' ? env.GCP_PROJECT_ID_PROD : env.GCP_PROJECT_ID_STAGING);
      if ((proyecto ?? '').trim() === '') return { codigo: 2, error: 'defina --proyecto o GCP_PROJECT_ID_STAGING / GCP_PROJECT_ID_PROD: sin el proyecto no se puede comprobar el sitio por defecto' };
      const sitios = parsearSitios(valor(args, 'sitios') ?? env.SITIOS_TENANT);
      const problemas = sitiosPorDefecto(sitios, proyecto);
      if (problemas.length > 0) return { codigo: 1, error: `sitio no válido para un comercio: ${problemas.join('; ')}` };
      return { codigo: 0, salida: 'SITIOS_TENANT: ningún sitio es el sitio por defecto del proyecto' };
    }
    return { codigo: 2, error: 'uso: sitios-tenant.mjs matriz [--clave c] | validar-solo --ambiente <a> --solo "<lista>" [--sitios "<json>"] | verificar --ambiente <a> [--proyecto <id>]' };
  } catch (e) {
    if (e instanceof ErrorUso) return { codigo: 2, error: e.message };
    return { codigo: 1, error: e instanceof ErrorSitios ? e.message : 'error inesperado' };
  }
}

/** `url-sitio`: escribe `tenants/{t}.urlSitio` de la entrada pedida. Devuelve { codigo, salida?, error? }; sin identificadores en los mensajes. */
export async function ejecutarUrlSitio(args, env = process.env) {
  try {
    const clave = valor(args, 'clave');
    const proyectoArg = valor(args, 'proyecto');
    if (clave === undefined) return { codigo: 2, error: 'uso: url-sitio --clave <c> --proyecto <id> [--sitios "<json>"] [--verificar | --aplicar] [--confirmar-produccion]' };
    const aplicar = args.includes('--aplicar');
    if (aplicar && args.includes('--verificar')) return { codigo: 2, error: '--aplicar y --verificar son excluyentes' };
    const entrada = parsearSitios(valor(args, 'sitios') ?? env.SITIOS_TENANT).find((s) => s.clave === clave);
    if (entrada === undefined) return { codigo: 1, error: 'la clave pedida no existe en SITIOS_TENANT' };
    const { validarEntornoAlta } = await import('./guardia-operador.mjs');
    const { proyecto } = validarEntornoAlta({ proyectoArg, confirmarProduccion: args.includes('--confirmar-produccion'), hostsEmulador: ['FIRESTORE_EMULATOR_HOST'], env });
    const { cargarManifiestos } = await import('./generar-reglas.mjs');
    await cargarManifiestos(); // registra los ganchos de TypeScript
    const { fijarUrlSitio } = await import(new URL('../plataforma/operador/url-sitio.ts', import.meta.url).href);
    const { getApps, initializeApp } = await import('firebase-admin/app');
    const { FieldValue, getFirestore } = await import('firebase-admin/firestore');
    if (getApps().length === 0) initializeApp({ projectId: proyecto });
    const firestore = getFirestore();
    const db = {
      runTransaction: async (fn) => {
        try {
          return await firestore.runTransaction((tx) =>
            fn({
              get: async (ruta) => {
                const d = await tx.get(firestore.doc(ruta));
                return { existe: d.exists, data: () => d.data() };
              },
              update: (ruta, datos) => void tx.update(firestore.doc(ruta), datos),
              create: (ruta, datos) => void tx.create(firestore.doc(ruta), datos),
              nuevoId: (coleccion) => firestore.collection(coleccion).doc().id,
              marcaTiempoServidor: () => FieldValue.serverTimestamp(),
            }),
          );
        } catch (e) {
          // Los errores de Firebase suelen traer el id del proyecto: solo se muestra su código; los de negocio (sin identificadores) pasan.
          if (e && typeof e === 'object' && 'code' in e) throw new Error(`error de Firebase (${String(e.code)})`, { cause: e });
          throw e;
        }
      },
    };
    const r = await fijarUrlSitio({ tenantId: entrada.tenant, url: entrada.url, db, operador: 'script', aplicar });
    const lineas = r.diferencias.length === 0 ? ['el tenant ya tiene esa urlSitio'] : r.diferencias.map((d) => `  ${d}`);
    lineas.push(r.aplicado ? 'url-sitio: aplicado.' : 'url-sitio: sin escritura (use --aplicar para escribir).');
    return { codigo: 0, salida: lineas.join('\n') };
  } catch (e) {
    if (e instanceof ErrorUso) return { codigo: 2, error: e.message };
    return { codigo: 1, error: e instanceof Error ? e.message : 'error inesperado' };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const r = process.argv[2] === 'url-sitio' ? await ejecutarUrlSitio(process.argv.slice(3)) : ejecutar(process.argv.slice(2));
  if (r.salida !== undefined) console.log(r.salida);
  if (r.error !== undefined) console.error(`sitios-tenant: ${r.error}`);
  process.exit(r.codigo);
}
