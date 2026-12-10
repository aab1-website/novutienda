// Carga de stock de un tenant por el operador: ajustes de existencias e ingresos de mercadería desde un archivo JSON (p. ej. una
// lista de empaque). Guía: docs/produccion/cargar-lista-de-empaque.md.
//
//   node scripts/stock-tenant.mjs <tenant> --proyecto <id> --entrada <json> [--informe <ruta>]                                    simulacro
//   node scripts/stock-tenant.mjs <tenant> --proyecto <id> --entrada <json> [--informe <ruta>] --aplicar [--confirmar-produccion]
//
// Entrada: {"operaciones":[{"tipo":"ajuste","motivo":"…","lineas":[{"productoId","ubicacionId","delta"}]},
//                          {"tipo":"ingreso","ubicacionId","referencia"?,"lineas":[{"productoId","cantidad"}]}]}
// Siempre hace primero el ensayo completo en memoria (todo o nada): si una operación no pasa, no se escribe ninguna. La lógica y las
// escrituras son las de Inventarios (`ajustar` e `ingresar`, por plataforma/registro.ts); ver plataforma/operador/stock.ts.
// Entorno: como ajustar-catalogo (staging o emulador; producción solo con NOVUTIENDA_AMBIENTE=produccion, GOOGLE_CLOUD_PROJECT =
// --proyecto = GCP_PROJECT_ID_PROD y, para aplicar, --confirmar-produccion). La consola muestra solo conteos; el detalle por
// operación (ids, mensajes, referencias, líneas sin costo) va al archivo de --informe (0600, fuera del repositorio).
// Códigos de salida: 0 = listo; 1 = error de uso, entorno, entrada o Firebase; 2 = alguna operación no pasó (ver el informe).
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cargarManifiestos } from './generar-reglas.mjs';
import { cuentaDelOperador, validarEntornoAjuste } from './ajustar-catalogo.mjs';
import { exigirFueraDelRepositorio } from './guardia-operador.mjs';

export const USO = 'uso: stock-tenant.mjs <tenant> --proyecto <id> --entrada <json> [--informe <ruta>] [--aplicar [--confirmar-produccion]]';

const falla = (mensaje) => {
  console.error(`stock-tenant: ${mensaje}`);
  process.exit(1);
};

/** Argumentos; lanza con `USO` ante cualquier forma inválida. */
export function leerArgumentos(args) {
  const r = { tenant: undefined, proyectoArg: undefined, entrada: undefined, informe: undefined, aplicar: false, confirmarProduccion: false };
  const valor = (i) => {
    const v = args[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(USO);
    return v;
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--proyecto') r.proyectoArg = valor(i++);
    else if (a === '--entrada') r.entrada = valor(i++);
    else if (a === '--informe') r.informe = valor(i++);
    else if (a === '--aplicar') r.aplicar = true;
    else if (a === '--confirmar-produccion') r.confirmarProduccion = true;
    else if (a.startsWith('--') || r.tenant !== undefined) throw new Error(USO);
    else r.tenant = a;
  }
  if (r.tenant === undefined) throw new Error(USO);
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(r.tenant)) throw new Error('el tenant no es un identificador válido');
  if (r.entrada === undefined) throw new Error(`indique --entrada\n${USO}`);
  if (r.confirmarProduccion && !r.aplicar) throw new Error('--confirmar-produccion solo acompaña a --aplicar');
  return r;
}

/** Mismas guardias de entorno que el ajuste de catálogo. */
export const validarEntornoStock = validarEntornoAjuste;

/** Los errores de Firebase suelen traer el id del proyecto: solo su código. Los `ErrorStock` pasan tal cual. */
export const sinIdentificadores = async (fn) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Error && e.name === 'ErrorStock') throw e;
    throw new Error(`error de Firebase (${e && typeof e === 'object' && 'code' in e ? String(e.code) : 'desconocido'})`, { cause: e });
  }
};

async function principal() {
  let a;
  let entorno;
  let crudo;
  try {
    a = leerArgumentos(process.argv.slice(2));
    entorno = validarEntornoStock({ proyectoArg: a.proyectoArg, aplicar: a.aplicar, confirmarProduccion: a.confirmarProduccion });
    if (a.informe !== undefined) {
      exigirFueraDelRepositorio(resolve(a.informe), 'el archivo de informe');
      exigirFueraDelRepositorio(`${resolve(a.informe)}.tmp`, 'el archivo temporal del informe');
    }
    try {
      crudo = JSON.parse(readFileSync(resolve(a.entrada), 'utf8'));
    } catch {
      throw new Error('no se pudo leer la entrada como JSON');
    }
  } catch (e) {
    falla(e instanceof Error ? e.message : 'entorno inválido');
  }

  await cargarManifiestos(); // registra los ganchos de TypeScript
  const { cargarStock } = await import(new URL('../plataforma/operador/stock.ts', import.meta.url).href);
  const { ajustarStock, ingresarStock } = await import(new URL('../plataforma/registro.ts', import.meta.url).href);
  const { initializeApp } = await import('firebase-admin/app');
  const { FieldValue, getFirestore } = await import('firebase-admin/firestore');
  const fs = getFirestore(initializeApp({ projectId: entorno.proyecto }));

  const db = {
    runTransaction: (fn) =>
      sinIdentificadores(() =>
        fs.runTransaction((tx) =>
          fn({
            get: async (ruta) => {
              const s = await tx.get(fs.doc(ruta));
              return { existe: s.exists, data: () => s.data() };
            },
            set: (ruta, datos) => void tx.set(fs.doc(ruta), datos),
            create: (ruta, datos) => void tx.create(fs.doc(ruta), datos),
            delete: (ruta) => void tx.delete(fs.doc(ruta)),
            nuevoId: (coleccion) => fs.collection(coleccion).doc().id,
            marcaTiempoServidor: () => FieldValue.serverTimestamp(),
          }),
        ),
      ),
  };

  let r;
  try {
    r = await cargarStock({
      tenantId: a.tenant, db, puertos: { ajustar: ajustarStock, ingresar: ingresarStock }, operador: cuentaDelOperador(), entrada: crudo, aplicar: a.aplicar,
    });
  } catch (e) {
    falla(e instanceof Error ? e.message : 'error desconocido');
  }

  console.log(`stock-tenant: entorno ${entorno.ambiente}.`);
  const o = r.operaciones;
  console.log(`stock-tenant: operaciones ${o.total}, líneas ${r.lineas}; ${a.aplicar ? 'aplicadas' : 'por aplicar'} ${o.ok}, ya aplicadas ${o.yaAplicadas}, fallidas ${o.fallidas}, no ejecutadas ${o.noEjecutadas}.`);
  if (r.lineasIngresoSinCosto > 0) console.log(`stock-tenant: aviso: ${r.lineasIngresoSinCosto} líneas de ingreso sin costo vigente (ver el informe).`);
  if (a.informe !== undefined) {
    // Temporal con 0600 desde su creación y luego rename: el informe nunca existe con permisos más amplios.
    const destino = resolve(a.informe);
    const temporal = `${destino}.tmp`;
    writeFileSync(temporal, `${JSON.stringify(r, null, 2)}\n`, { mode: 0o600 });
    chmodSync(temporal, 0o600);
    renameSync(temporal, destino);
    console.log('stock-tenant: informe escrito.');
  }
  if (!r.ok) {
    console.error(`stock-tenant: ${a.aplicar ? 'alguna operación falló; repetir el comando es seguro (las aplicadas salen como ya aplicadas)' : 'el ensayo falló: no se escribió nada'}${a.informe === undefined ? '; use --informe para ver el detalle' : ''}.`);
    process.exit(2);
  }
  console.log(a.aplicar ? 'stock-tenant: aplicado.' : 'stock-tenant: simulacro, sin escritura (use --aplicar para escribir; en producción, con --confirmar-produccion).');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await principal();
