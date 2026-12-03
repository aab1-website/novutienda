// Paridad de un proyecto de producción con staging, en SOLO LECTURA. Se corre en verde antes de cualquier tag (primer-tag.md).
//
//   node scripts/paridad-produccion.mjs --proyecto <id-produccion> [--staging <id-staging>] [--repo <dueño/repo>]
//                                       [--sitio-panel <id> --sitio <id>] [--json]
//
// Compara, con staging leído en vivo como referencia: APIs; cuentas de servicio y sus roles (por nombre lógico); roles propios y sus
// permisos; `run.invoker` de cada servicio de Cloud Run; secretos (solo nombres, réplica y quién los lee); buckets y su política
// pública; sitios de Hosting y si tienen versiones; Auth (proveedores y dominios autorizados); App Check; Firestore; política de
// limpieza de imágenes; WIF. Revisa además las reglas propias de producción (WIF por subject, sin Editor, bucket por defecto
// privado, Hosting según la fase del pase) y las variables y secretos de GitHub (`production`, `produccion-sitio` y repositorio)
// frente a la lista de docs/produccion/primer-tag.md, que es la fuente única de esa lista.
//
// Nunca escribe: solo GET y getIamPolicy en Google Cloud, y `gh api` de lectura (de los secretos, solo nombres). La salida no lleva
// identificadores: cuentas, buckets y sitios salen con nombre lógico y todo texto pasa por `sanear`.
// Ids: --proyecto o GCP_PROJECT_ID_PROD; --staging o GCP_PROJECT_ID_STAGING (nunca en el repositorio). Credencial: ADC de quien opera.
// Los ids de los sitios salen de FIREBASE_SITE_PANEL y FIREBASE_SITE_SITIO de cada Environment; --sitio-panel y --sitio los fijan para
// un cliente cuyo Environment aún no existe.
// Códigos de salida: 0 = sin diferencias que bloqueen; 1 = hay diferencias que bloquean; 2 = error de uso o de lectura (un análisis
// incompleto nunca equivale a uno limpio).
import { pathToFileURL } from 'node:url';
import {
  ID_PROYECTO, cargarListaDocumento, clasificar, diferenciasParidad, leerEstado, leerGithub, reglasGithub, reglasProduccion,
  repoPorDefecto, sanear, tokenGcp,
} from './produccion-estado.mjs';

export const USO = 'uso: node scripts/paridad-produccion.mjs --proyecto <id-produccion> [--staging <id>] [--repo <dueño/repo>] [--sitio-panel <id> --sitio <id>] [--json]\nSolo lectura. Salida 0 = verde; 1 = hay diferencias que bloquean; 2 = error o lectura incompleta.';

export function leerArgumentos(args, env = process.env) {
  const r = { proyecto: env.GCP_PROJECT_ID_PROD?.trim() || undefined, staging: env.GCP_PROJECT_ID_STAGING?.trim() || undefined, repo: undefined, sitioPanel: undefined, sitio: undefined, json: false };
  const valor = (i, nombre) => {
    const v = args[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${nombre} necesita un valor`);
    return v;
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--proyecto') r.proyecto = valor(i++, a);
    else if (a === '--staging') r.staging = valor(i++, a);
    else if (a === '--repo') r.repo = valor(i++, a);
    else if (a === '--sitio-panel') r.sitioPanel = valor(i++, a);
    else if (a === '--sitio') r.sitio = valor(i++, a);
    else if (a === '--json') r.json = true;
    else if (a === '--help' || a === '-h') return { ayuda: true };
    else throw new Error(`argumento desconocido: ${a}`);
  }
  if (!r.proyecto) throw new Error('indique --proyecto <id> o defina GCP_PROJECT_ID_PROD');
  if (!r.staging) throw new Error('indique --staging <id> o defina GCP_PROJECT_ID_STAGING');
  if (!ID_PROYECTO.test(r.proyecto) || !ID_PROYECTO.test(r.staging)) throw new Error('el id de proyecto no tiene un formato válido');
  if (r.proyecto === r.staging) throw new Error('producción y staging son el mismo proyecto');
  if ((r.sitioPanel === undefined) !== (r.sitio === undefined)) throw new Error('--sitio-panel y --sitio van juntos');
  if (r.sitioPanel !== undefined && (!ID_PROYECTO.test(r.sitioPanel) || !ID_PROYECTO.test(r.sitio))) throw new Error('el id de un sitio no tiene un formato válido');
  if (r.repo !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(r.repo)) throw new Error('--repo debe ser dueño/repo');
  return r;
}

/** Lee todo y devuelve `{ diferencias, errores, fase, ctxStg, ctxProd }`. Reutilizado por armar-produccion.mjs. */
export async function evaluar({ proyecto, staging, repo, sitioPanel, sitio, leerGh = leerGithub, token = tokenGcp() }) {
  const ghEstado = leerGh(repo);
  const fase = ghEstado.publicada ? 'publicada' : 'antes-del-primer-tag';
  const esteCliente = ghEstado.repositorio.variables.get('GCP_PROJECT_ID_PROD') === proyecto;
  const sitiosProd = sitioPanel
    ? { panel: sitioPanel, sitio }
    : esteCliente ? { panel: ghEstado.production.variables.get('FIREBASE_SITE_PANEL'), sitio: ghEstado.production.variables.get('FIREBASE_SITE_SITIO') } : {};
  const sitiosStg = { panel: ghEstado.staging.variables.get('FIREBASE_SITE_PANEL'), sitio: ghEstado.staging.variables.get('FIREBASE_SITE_SITIO') };
  // Un cliente nuevo aún no tiene despliegues propios: la fase solo vale para el cliente del Environment.
  const faseCliente = esteCliente ? fase : 'antes-del-primer-tag';
  const [stg, prod] = await Promise.all([
    leerEstado({ proyecto: staging, sitios: sitiosStg, sujeto: ghEstado.sujeto, token }),
    leerEstado({ proyecto, sitios: sitiosProd, sujeto: ghEstado.sujeto, token }),
  ]);
  const lista = cargarListaDocumento();
  const crudas = [
    ...diferenciasParidad(stg, prod, { fase: faseCliente }),
    ...reglasProduccion(prod, { fase: faseCliente, sitiosProd }),
    ...reglasGithub(ghEstado, lista, { proyectoProd: proyecto }),
  ];
  const errores = [...stg.errores.map((x) => `staging: ${x}`), ...prod.errores.map((x) => `producción: ${x}`)];
  return { diferencias: clasificar(crudas, prod), errores, idsRepo: ghEstado.idsRepo, fase: faseCliente, ctxStg: stg.ctx, ctxProd: prod.ctx, stg, prod, ghEstado, sitiosProd };
}

export function informe({ diferencias, errores, fase }) {
  const bloquean = diferencias.filter((d) => d.bloquea);
  const noBloquean = diferencias.filter((d) => !d.bloquea);
  const l = [];
  l.push(`Paridad producción ↔ staging (fase: ${fase === 'publicada' ? 'producción ya publicada' : 'antes del primer tag'})`);
  l.push('');
  l.push(`BLOQUEAN: ${bloquean.length}${errores.length ? ` (+${errores.length} lecturas fallidas)` : ''}`);
  for (const d of bloquean) l.push(`  ✗ [${d.categoria}] ${d.clave}${d.tipo === 'falta' ? ' — está en staging y falta en producción' : ''}${d.detalle ? ` — ${d.detalle}` : ''}`);
  for (const e of errores) l.push(`  ✗ [lectura] ${e}`);
  l.push('');
  l.push(`NO BLOQUEAN: ${noBloquean.length}`);
  const porMotivo = new Map();
  for (const d of noBloquean) {
    const k = d.porque;
    if (!porMotivo.has(k)) porMotivo.set(k, []);
    porMotivo.get(k).push(`[${d.categoria}] ${d.clave}${d.tipo === 'sobra' ? ' (solo en producción)' : ''}${d.detalle ? ` — ${d.detalle}` : ''}`);
  }
  for (const [motivo, items] of porMotivo) {
    l.push(`  · ${motivo}`);
    for (const i of items) l.push(`      ${i}`);
  }
  l.push('');
  l.push(errores.length ? 'Resultado: INCOMPLETO (no se pudo leer todo; no equivale a verde)' : bloquean.length ? 'Resultado: ROJO (hay diferencias que bloquean el tag)' : 'Resultado: VERDE (0 diferencias que bloqueen)');
  return l.join('\n');
}

async function main() {
  let a;
  try {
    a = leerArgumentos(process.argv.slice(2));
    if (a.ayuda) { console.log(USO); process.exit(0); }
    a.repo ??= repoPorDefecto();
    if (!a.repo) throw new Error('indique --repo <dueño/repo>');
  } catch (e) {
    console.error(`paridad-produccion: ${e.message}`);
    process.exit(2);
  }
  let r;
  try {
    r = await evaluar(a);
  } catch (e) {
    console.error(sanear(`paridad-produccion: ${e.message}`, { proyecto: a.proyecto }, { proyecto: a.staging }));
    process.exit(2);
  }
  const ctx = [r.ctxProd, r.ctxStg, { sitios: r.sitiosProd, extra: r.idsRepo }];
  if (a.json) {
    console.log(sanear(JSON.stringify({ fase: r.fase, errores: r.errores, diferencias: r.diferencias }, null, 2), ...ctx));
  } else {
    console.log(sanear(informe(r), ...ctx));
  }
  process.exit(r.errores.length ? 2 : r.diferencias.some((d) => d.bloquea) ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
