// Ajuste puntual del catálogo de un tenant por el operador: dejar inactivos productos nombrados, cambiar su SKU y/o vaciar `seo.titulo` de todas
// sus fichas web (con el título vacío, el sitio usa el nombre vigente del producto).
//
//   node scripts/ajustar-catalogo.mjs <tenant> --proyecto <id> [--inactivar <id1,id2,…>] [--sku <productoId=NUEVO_SKU,…>] [--vaciar-titulos-seo] [--informe <ruta>]                       simulacro
//   node scripts/ajustar-catalogo.mjs <tenant> --proyecto <id> [--inactivar <id1,id2,…>] [--sku <productoId=NUEVO_SKU,…>] [--vaciar-titulos-seo] [--informe <ruta>] --aplicar [--confirmar-produccion]
//
// Por omisión es simulacro: lee lo mismo y no escribe. La lógica y la elección de cómo escribir (lo que haría el módulo dueño, con
// auditoría `inventarios.producto-actualizar` y `ficha.guardar`) viven en plataforma/operador/ajuste-catalogo.ts.
// Entorno (scripts/guardia-operador.mjs `validarEntornoAlta`): staging o emulador como los demás scripts; producción solo con
// NOVUTIENDA_AMBIENTE=produccion, GOOGLE_CLOUD_PROJECT = --proyecto = GCP_PROJECT_ID_PROD y, para aplicar, --confirmar-produccion.
// Nunca imprime ids: solo conteos; el detalle por documento va al archivo de `--informe` (0600, fuera del repositorio).
// Códigos de salida: 0 = listo; 1 = error de uso, entorno o Firebase.
import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cargarManifiestos } from './generar-reglas.mjs';
import { exigirFueraDelRepositorio, validarEntornoAlta } from './guardia-operador.mjs';

export const USO = 'uso: ajustar-catalogo.mjs <tenant> --proyecto <id> [--inactivar <id1,id2,…>] [--sku <productoId=NUEVO_SKU,…>] [--vaciar-titulos-seo] [--informe <ruta>] [--aplicar [--confirmar-produccion]]';

const falla = (mensaje) => {
  console.error(`ajustar-catalogo: ${mensaje}`);
  process.exit(1);
};

/** Argumentos; lanza con `USO` ante cualquier forma inválida. */
export function leerArgumentos(args) {
  const r = { tenant: undefined, proyectoArg: undefined, inactivar: [], sku: [], vaciarTitulosSeo: false, informe: undefined, aplicar: false, confirmarProduccion: false };
  const valor = (i) => {
    const v = args[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(USO);
    return v;
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--proyecto') r.proyectoArg = valor(i++);
    else if (a === '--inactivar') r.inactivar.push(...valor(i++).split(',').map((s) => s.trim()).filter((s) => s !== ''));
    else if (a === '--sku') {
      for (const par of valor(i++).split(',').map((x) => x.trim()).filter((x) => x !== '')) {
        const k = par.indexOf('=');
        if (k < 1 || k === par.length - 1) throw new Error(`--sku pide pares productoId=NUEVO_SKU\n${USO}`);
        r.sku.push({ id: par.slice(0, k).trim(), sku: par.slice(k + 1).trim() });
      }
    } else if (a === '--informe') r.informe = valor(i++);
    else if (a === '--vaciar-titulos-seo') r.vaciarTitulosSeo = true;
    else if (a === '--aplicar') r.aplicar = true;
    else if (a === '--confirmar-produccion') r.confirmarProduccion = true;
    else if (a.startsWith('--') || r.tenant !== undefined) throw new Error(USO);
    else r.tenant = a;
  }
  if (r.tenant === undefined) throw new Error(USO);
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(r.tenant)) throw new Error('el tenant no es un identificador válido');
  if (r.inactivar.length === 0 && r.sku.length === 0 && !r.vaciarTitulosSeo) throw new Error(`indique --inactivar, --sku o --vaciar-titulos-seo\n${USO}`);
  if (r.confirmarProduccion && !r.aplicar) throw new Error('--confirmar-produccion solo acompaña a --aplicar');
  return r;
}

/**
 * Entorno: la guardia de alta. En simulacro de producción se evalúa como confirmada (no escribe y el destino sigue siendo el de
 * producción); al aplicar en producción exige --confirmar-produccion.
 */
export function validarEntornoAjuste({ proyectoArg, aplicar, confirmarProduccion, env = process.env }) {
  const produccion = env.NOVUTIENDA_AMBIENTE === 'produccion';
  if (produccion && aplicar && !confirmarProduccion) throw new Error('aplicar en producción exige --confirmar-produccion');
  return validarEntornoAlta({ proyectoArg, confirmarProduccion: produccion ? true : confirmarProduccion, hostsEmulador: ['FIRESTORE_EMULATOR_HOST'], env });
}

/** Los errores de Firebase suelen traer el id del proyecto: solo su código. Los `ErrorAjuste` pasan tal cual. */
export const sinIdentificadores = async (fn) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Error && e.name === 'ErrorAjuste') throw e;
    throw new Error(`error de Firebase (${e && typeof e === 'object' && 'code' in e ? String(e.code) : 'desconocido'})`, { cause: e });
  }
};

/** Cuenta real que corre el script: client_email de la credencial o la cuenta de gcloud. */
export function cuentaDelOperador(env = process.env) {
  try {
    const correo = env.GOOGLE_APPLICATION_CREDENTIALS ? JSON.parse(readFileSync(env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8')).client_email : undefined;
    if (typeof correo === 'string' && correo !== '') return correo;
  } catch {
    // sin credencial legible: se prueba gcloud
  }
  try {
    return execFileSync('gcloud', ['config', 'get-value', 'account'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

async function principal() {
  let a;
  let entorno;
  try {
    a = leerArgumentos(process.argv.slice(2));
    entorno = validarEntornoAjuste({ proyectoArg: a.proyectoArg, aplicar: a.aplicar, confirmarProduccion: a.confirmarProduccion });
    if (a.informe !== undefined) {
      exigirFueraDelRepositorio(resolve(a.informe), 'el archivo de informe');
      exigirFueraDelRepositorio(`${resolve(a.informe)}.tmp`, 'el archivo temporal del informe');
    }
  } catch (e) {
    falla(e instanceof Error ? e.message : 'entorno inválido');
  }

  await cargarManifiestos(); // registra los ganchos de TypeScript
  const { ajustarCatalogo } = await import(new URL('../plataforma/operador/ajuste-catalogo.ts', import.meta.url).href);
  const { initializeApp } = await import('firebase-admin/app');
  const { FieldValue, getFirestore } = await import('firebase-admin/firestore');
  const fs = getFirestore(initializeApp({ projectId: entorno.proyecto }));

  const db = {
    listarIds: (coleccion) => sinIdentificadores(async () => (await fs.collection(coleccion).listDocuments()).map((d) => d.id)),
    runTransaction: (fn) =>
      sinIdentificadores(() =>
        fs.runTransaction((tx) =>
          fn({
            get: async (ruta) => {
              const s = await tx.get(fs.doc(ruta));
              return { existe: s.exists, data: () => s.data() };
            },
            set: (ruta, datos) => void tx.set(fs.doc(ruta), datos),
            delete: (ruta) => void tx.delete(fs.doc(ruta)),
            create: (ruta, datos) => void tx.create(fs.doc(ruta), datos),
            nuevoId: (coleccion) => fs.collection(coleccion).doc().id,
            marcaTiempoServidor: () => FieldValue.serverTimestamp(),
          }),
        ),
      ),
  };

  let r;
  try {
    r = await ajustarCatalogo({ tenantId: a.tenant, db, operador: cuentaDelOperador(), inactivar: a.inactivar, cambiarSku: a.sku, vaciarTitulosSeo: a.vaciarTitulosSeo, aplicar: a.aplicar });
  } catch (e) {
    falla(e instanceof Error ? e.message : 'error desconocido');
  }

  console.log(`ajustar-catalogo: entorno ${entorno.ambiente}.`);
  if (a.inactivar.length > 0) {
    console.log(`ajustar-catalogo: productos pedidos ${r.productos.pedidos}; ${a.aplicar ? 'inactivados' : 'por inactivar'} ${r.productos.inactivados}, ya inactivos ${r.productos.yaInactivos}, no existen ${r.productos.noExisten}.`);
  }
  if (a.sku.length > 0) {
    console.log(`ajustar-catalogo: SKU pedidos ${r.skus.pedidos}; ${a.aplicar ? 'cambiados' : 'por cambiar'} ${r.skus.cambiados}, ya tenían ese SKU ${r.skus.yaTienen}.`);
  }
  if (a.vaciarTitulosSeo) {
    console.log(`ajustar-catalogo: fichas ${r.fichas.total}; títulos SEO ${a.aplicar ? 'vaciados' : 'por vaciar'} ${r.fichas.vaciadas}, ya vacíos ${r.fichas.yaVacias}, inválidas ${r.fichas.invalidas}.`);
  }
  if (a.informe !== undefined) {
    // Temporal con 0600 desde su creación y luego rename: el informe nunca existe con permisos más amplios.
    const destino = resolve(a.informe);
    const temporal = `${destino}.tmp`;
    writeFileSync(temporal, `${JSON.stringify(r, null, 2)}\n`, { mode: 0o600 });
    chmodSync(temporal, 0o600);
    renameSync(temporal, destino);
    console.log('ajustar-catalogo: informe escrito.');
  }
  console.log(a.aplicar ? 'ajustar-catalogo: aplicado.' : 'ajustar-catalogo: simulacro, sin escritura (use --aplicar para escribir; en producción, con --confirmar-produccion).');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await principal();
