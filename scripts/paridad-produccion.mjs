// Paridad de un proyecto de producción con staging, en SOLO LECTURA. Se corre en verde antes de cualquier tag (primer-tag.md).
//
//   node scripts/paridad-produccion.mjs --proyecto <id-produccion> [--staging <id-staging>] [--repo <dueño/repo>]
//                                       [--sitio-panel <id> --sitio <id>] [--json]
//                                       [--entorno <nombre> [--entorno-sitio <nombre>] [--sufijo-repositorio <_SUFIJO>]]
//                                       [--perfil dedicada|comun [--presupuesto <monto> [--moneda <ISO>]]]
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
// Perfiles: `dedicada` (por omisión) es la producción de un solo cliente (el primer cliente (producción dedicada)) y no cambia. `comun` es la producción multitenant
// (plan híbrido del 09/12/2026) y suma: Firestore con PITR de 7 días y respaldo diario de 14 días (D6), presupuesto con avisos al 50, 90
// y 100 % (el monto entra por --presupuesto, nunca se inventa), las políticas de docs/produccion/alertas.md y App Check exigido en
// Firestore, Storage y Functions. Entornos: por omisión `production` y `produccion-sitio`; --entorno nombra el Environment de GitHub
// de otra producción (y el de su sitio, `<entorno>-sitio` si no se indica) y --sufijo-repositorio el de sus variables de repositorio
// (`GCP_PROJECT_ID_PROD` → `GCP_PROJECT_ID<sufijo>`).
// Ids: --proyecto o GCP_PROJECT_ID_PROD (o `GCP_PROJECT_ID<sufijo>`); --staging o GCP_PROJECT_ID_STAGING (nunca en el repositorio). Credencial: ADC de quien opera.
// Los ids de los sitios salen de FIREBASE_SITE_PANEL y FIREBASE_SITE_SITIO de cada Environment; --sitio-panel y --sitio los fijan para
// un cliente cuyo Environment aún no existe.
// Códigos de salida: 0 = sin diferencias que bloqueen; 1 = hay diferencias que bloquean; 2 = error de uso o de lectura (un análisis
// incompleto nunca equivale a uno limpio).
import { pathToFileURL } from 'node:url';
import {
  ENTORNOS_POR_OMISION, ID_PROYECTO, SUFIJO_POR_OMISION, cargarListaDocumento, clasificar, diferenciasParidad, entornoSitioDe, leerEstado, leerGithub,
  reglasComun, reglasGithub, reglasProduccion, repoPorDefecto, sanear, tokenGcp,
} from './produccion-estado.mjs';

export const USO = 'uso: node scripts/paridad-produccion.mjs --proyecto <id-produccion> [--staging <id>] [--repo <dueño/repo>] [--sitio-panel <id> --sitio <id>] [--json] [--entorno <nombre> [--entorno-sitio <nombre>] [--sufijo-repositorio <_SUFIJO>]] [--perfil dedicada|comun [--presupuesto <monto> [--moneda <ISO>]]]\nSolo lectura. Salida 0 = verde; 1 = hay diferencias que bloquean; 2 = error o lectura incompleta.';

export function leerArgumentos(args, env = process.env) {
  const r = {
    proyecto: undefined, staging: env.GCP_PROJECT_ID_STAGING?.trim() || undefined, repo: undefined, sitioPanel: undefined, sitio: undefined, json: false,
    entorno: ENTORNOS_POR_OMISION.production, entornoSitio: undefined, sufijo: SUFIJO_POR_OMISION, perfil: 'dedicada', presupuesto: undefined, moneda: 'USD',
  };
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
    else if (a === '--entorno') r.entorno = valor(i++, a);
    else if (a === '--entorno-sitio') r.entornoSitio = valor(i++, a);
    else if (a === '--sufijo-repositorio') r.sufijo = valor(i++, a);
    else if (a === '--perfil') r.perfil = valor(i++, a);
    else if (a === '--presupuesto') r.presupuesto = valor(i++, a);
    else if (a === '--moneda') r.moneda = valor(i++, a);
    else if (a === '--help' || a === '-h') return { ayuda: true };
    else throw new Error(`argumento desconocido: ${a}`);
  }
  const NOMBRE_ENTORNO = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,38}$/;
  if (!NOMBRE_ENTORNO.test(r.entorno)) throw new Error('--entorno no es un nombre de Environment válido');
  r.entornoSitio ??= entornoSitioDe(r.entorno);
  if (!NOMBRE_ENTORNO.test(r.entornoSitio)) throw new Error('--entorno-sitio no es un nombre de Environment válido');
  if (r.entorno === r.entornoSitio) throw new Error('el Environment del sitio no puede ser el de producción');
  if (!/^_[A-Z0-9_]{1,30}$/.test(r.sufijo)) throw new Error('--sufijo-repositorio debe empezar con _ y usar mayúsculas, números o _');
  if (r.perfil !== 'dedicada' && r.perfil !== 'comun') throw new Error('--perfil debe ser dedicada o comun');
  if (r.presupuesto !== undefined) {
    if (r.perfil !== 'comun') throw new Error('--presupuesto solo vale con --perfil comun');
    if (!/^\d+(\.\d{1,2})?$/.test(r.presupuesto) || Number(r.presupuesto) <= 0) throw new Error('--presupuesto debe ser un monto positivo (por ejemplo 50 o 50.5)');
    r.presupuesto = { monto: Number(r.presupuesto), moneda: r.moneda };
    if (!/^[A-Z]{3}$/.test(r.moneda)) throw new Error('--moneda debe ser un código ISO de tres letras en mayúsculas');
  }
  r.proyecto ??= env[`GCP_PROJECT_ID${r.sufijo}`]?.trim() || undefined;
  delete r.moneda;
  if (!r.proyecto) throw new Error(`indique --proyecto <id> o defina GCP_PROJECT_ID${r.sufijo}`);
  if (!r.staging) throw new Error('indique --staging <id> o defina GCP_PROJECT_ID_STAGING');
  if (!ID_PROYECTO.test(r.proyecto) || !ID_PROYECTO.test(r.staging)) throw new Error('el id de proyecto no tiene un formato válido');
  if (r.proyecto === r.staging) throw new Error('producción y staging son el mismo proyecto');
  if ((r.sitioPanel === undefined) !== (r.sitio === undefined)) throw new Error('--sitio-panel y --sitio van juntos');
  if (r.sitioPanel !== undefined && (!ID_PROYECTO.test(r.sitioPanel) || !ID_PROYECTO.test(r.sitio))) throw new Error('el id de un sitio no tiene un formato válido');
  if (r.repo !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(r.repo)) throw new Error('--repo debe ser dueño/repo');
  return r;
}

/** Lee todo y devuelve `{ diferencias, errores, fase, ctxStg, ctxProd }`. Reutilizado por armar-produccion.mjs. */
export async function evaluar({
  proyecto, staging, repo, sitioPanel, sitio, entorno = ENTORNOS_POR_OMISION.production, entornoSitio = entornoSitioDe(entorno), sufijo = SUFIJO_POR_OMISION,
  perfil = 'dedicada', presupuesto, leerGh = leerGithub, token = tokenGcp(),
}) {
  const comun = perfil === 'comun';
  const ghEstado = leerGh(repo, undefined, { entorno, entornoSitio });
  const fase = ghEstado.publicada ? 'publicada' : 'antes-del-primer-tag';
  const esteCliente = ghEstado.repositorio.variables.get(`GCP_PROJECT_ID${sufijo}`) === proyecto;
  const sitiosProd = sitioPanel
    ? { panel: sitioPanel, sitio }
    : esteCliente ? { panel: ghEstado.production.variables.get('FIREBASE_SITE_PANEL'), sitio: ghEstado.production.variables.get('FIREBASE_SITE_SITIO') } : {};
  const sitiosStg = { panel: ghEstado.staging.variables.get('FIREBASE_SITE_PANEL'), sitio: ghEstado.staging.variables.get('FIREBASE_SITE_SITIO') };
  // Un cliente nuevo aún no tiene despliegues propios: la fase solo vale para el cliente del Environment.
  const faseCliente = esteCliente ? fase : 'antes-del-primer-tag';
  const [stg, prod] = await Promise.all([
    leerEstado({ proyecto: staging, sitios: sitiosStg, sujeto: ghEstado.sujeto, token }),
    leerEstado({ proyecto, sitios: sitiosProd, sujeto: ghEstado.sujeto, token, ampliado: comun }),
  ]);
  const lista = cargarListaDocumento();
  const crudas = [
    ...diferenciasParidad(stg, prod, { fase: faseCliente }),
    ...reglasProduccion(prod, { fase: faseCliente, sitiosProd, entornos: ghEstado.entornos }),
    ...(comun ? reglasComun(prod, ghEstado, { presupuesto, entornos: ghEstado.entornos }) : []),
    ...reglasGithub(ghEstado, lista, { proyectoProd: proyecto, sufijo }),
  ];
  const errores = [...stg.errores.map((x) => `staging: ${x}`), ...prod.errores.map((x) => `producción: ${x}`)];
  return { diferencias: clasificar(crudas, prod), errores, idsRepo: ghEstado.idsRepo, fase: faseCliente, ctxStg: stg.ctx, ctxProd: prod.ctx, stg, prod, ghEstado, sitiosProd, perfil };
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
