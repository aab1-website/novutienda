// Copia el catálogo publicable de un tenant del proyecto de staging al de producción (alta de un comercio nuevo).
//
//   node scripts/copiar-catalogo.mjs <tenant> --proyecto <id-produccion> [--informe <ruta>] [--con-existencias]                        simulacro (no escribe)
//   node scripts/copiar-catalogo.mjs <tenant> --proyecto <id-produccion> [--informe <ruta>] [--con-existencias] --aplicar --confirmar-produccion
//
// Copia: productos activos (sin los de prueba: inactivos y los que llevan «prueba» en el id) con precios por mercado y SKU, su
// ficha web, los medios de esas fichas (documento y objetos del bucket: original y versiones públicas) y, en el informe, las
// categorías con su orden. No copia ventas, turnos, mermas, auditoría, usuarios, costos, datos del negocio ni `publicado/` (se
// regenera con Publicar en la consola). Existencias en 0 salvo `--con-existencias` (solo productos sin serie). Idempotente: lo que ya existe
// en destino no se toca. La lógica y la elección de cómo escribir (misma forma de documentos que el módulo dueño, por Admin SDK
// desde el operador) viven en plataforma/operador/catalogo.ts.
//
// Entorno (nombres del estándar; nunca ids en el repositorio): NOVUTIENDA_AMBIENTE=produccion; GOOGLE_CLOUD_PROJECT = --proyecto =
// GCP_PROJECT_ID_PROD (guardia de `validarEntornoAlta`); GCP_PROJECT_ID_STAGING = proyecto de origen; BUCKET_STAGING y BUCKET_PROD
// (bucket por defecto de cada proyecto, donde viven los originales); MEDIOS_BUCKET_PUBLICO_STAGING y MEDIOS_BUCKET_PUBLICO_PROD (buckets
// públicos de medios). La credencial (ADC) necesita leer el origen y escribir el destino. Nunca imprime ids ni rutas: solo conteos;
// el detalle por producto va al archivo de `--informe` (permisos 0600, fuera del repositorio).
// Códigos de salida: 0 = listo; 1 = error de uso, entorno o Firebase.
import { chmodSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cargarManifiestos } from './generar-reglas.mjs';
import { exigirFueraDelRepositorio, validarEntornoAlta } from './guardia-operador.mjs';

const falla = (mensaje) => {
  console.error(`copiar-catalogo: ${mensaje}`);
  process.exit(1);
};

const ID_PROYECTO = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

/**
 * Entorno de la copia: destino = producción (guardia de alta, exige --confirmar-produccion solo al aplicar), origen = staging por
 * variable y distinto de producción, y los cuatro buckets definidos y distintos entre sí. Lanza con mensajes sin identificadores.
 */
export function validarEntornoCopia({ proyectoArg, aplicar, confirmarProduccion, env = process.env }) {
  if (env.NOVUTIENDA_AMBIENTE !== 'produccion') throw new Error('NOVUTIENDA_AMBIENTE debe ser produccion: esta copia siempre escribe en producción');
  if (aplicar && !confirmarProduccion) throw new Error('aplicar en producción exige --confirmar-produccion');
  // En simulacro la guardia se evalúa como confirmada: no escribe, y el destino sigue siendo el de producción.
  const { proyecto } = validarEntornoAlta({ proyectoArg, confirmarProduccion: true, hostsEmulador: ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST'], env });
  const origen = (env.GCP_PROJECT_ID_STAGING ?? '').trim();
  if (origen === '') throw new Error('defina GCP_PROJECT_ID_STAGING: es el proyecto de origen');
  if (!ID_PROYECTO.test(origen)) throw new Error('el id del proyecto de origen no tiene un formato válido');
  if (origen === proyecto) throw new Error('el origen y el destino son el mismo proyecto');
  const buckets = {};
  for (const [clave, variable] of [['origen', 'BUCKET_STAGING'], ['publicoOrigen', 'MEDIOS_BUCKET_PUBLICO_STAGING'], ['destino', 'BUCKET_PROD'], ['publicoDestino', 'MEDIOS_BUCKET_PUBLICO_PROD']]) {
    const v = (env[variable] ?? '').trim();
    if (v === '') throw new Error(`defina ${variable}`);
    buckets[clave] = v;
  }
  if (buckets.origen === buckets.destino || buckets.publicoOrigen === buckets.publicoDestino) throw new Error('un bucket de origen coincide con el de destino');
  return { proyecto, origen, buckets };
}

/** Argumentos: `<tenant> --proyecto <id> [--informe <ruta>] [--con-existencias] [--aplicar] [--confirmar-produccion]`. */
export function leerArgumentos(args) {
  const USO = 'uso: copiar-catalogo.mjs <tenant> --proyecto <id> [--informe <ruta>] [--con-existencias] [--aplicar --confirmar-produccion]';
  const r = { tenant: undefined, proyectoArg: undefined, informe: undefined, conExistencias: false, aplicar: false, confirmarProduccion: false };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--proyecto') {
      i += 1;
      r.proyectoArg = args[i];
    } else if (a === '--informe') {
      i += 1;
      r.informe = args[i];
    } else if (a === '--con-existencias') r.conExistencias = true;
    else if (a === '--aplicar') r.aplicar = true;
    else if (a === '--confirmar-produccion') r.confirmarProduccion = true;
    else if (a.startsWith('--') || r.tenant !== undefined) throw new Error(USO);
    else r.tenant = a;
  }
  if (r.tenant === undefined || (r.informe !== undefined && r.informe.startsWith('--'))) throw new Error(USO);
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(r.tenant)) throw new Error('el tenant no es un identificador válido');
  return r;
}

/**
 * Los errores de Firebase suelen traer el id del proyecto: solo se muestra su código, o un mensaje genérico si no lo tienen.
 * Los `ErrorCopia` (mensajes propios, sin identificadores) pasan tal cual; el original va solo en `cause`.
 */
export const sinIdentificadores = async (fn) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Error && e.name === 'ErrorCopia') throw e;
    throw new Error(`error de Firebase (${e && typeof e === 'object' && 'code' in e ? String(e.code) : 'desconocido'})`, { cause: e });
  }
};

/**
 * Copia un objeto en el servicio y deja el destino sin `firebaseStorageDownloadTokens`: esos tokens dan acceso por URL
 * al original y no deben viajar a producción. Recibe los dos archivos (Storage o dobles).
 */
export async function copiarSinTokens(origen, destino) {
  await origen.copy(destino);
  const [meta] = await destino.getMetadata();
  if (meta?.metadata !== undefined && meta.metadata !== null && 'firebaseStorageDownloadTokens' in meta.metadata) {
    await destino.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } });
  }
}

async function principal() {
  let a;
  let entorno;
  try {
    a = leerArgumentos(process.argv.slice(2));
    entorno = validarEntornoCopia({ proyectoArg: a.proyectoArg, aplicar: a.aplicar, confirmarProduccion: a.confirmarProduccion });
    if (a.informe !== undefined) {
      exigirFueraDelRepositorio(resolve(a.informe), 'el archivo de informe');
      exigirFueraDelRepositorio(`${resolve(a.informe)}.tmp`, 'el archivo temporal del informe');
    }
  } catch (e) {
    falla(e instanceof Error ? e.message : 'entorno inválido');
  }

  await cargarManifiestos(); // registra los ganchos de TypeScript
  const { copiarCatalogo } = await import(new URL('../plataforma/operador/catalogo.ts', import.meta.url).href);
  const { initializeApp } = await import('firebase-admin/app');
  const { FieldValue, getFirestore } = await import('firebase-admin/firestore');
  const { getStorage } = await import('firebase-admin/storage');
  const appOrigen = initializeApp({ projectId: entorno.origen }, 'origen');
  const appDestino = initializeApp({ projectId: entorno.proyecto }, 'destino');
  const fsOrigen = getFirestore(appOrigen);
  const fsDestino = getFirestore(appDestino);

  const origen = {
    leer: (ruta) =>
      sinIdentificadores(async () => {
        const s = await fsOrigen.doc(ruta).get();
        return s.exists ? s.data() : undefined;
      }),
    listar: (coleccion) => sinIdentificadores(async () => (await fsOrigen.collection(coleccion).get()).docs.map((d) => ({ id: d.id, data: d.data() }))),
  };
  const db = {
    runTransaction: (fn) =>
      sinIdentificadores(() =>
        fsDestino.runTransaction((tx) =>
          fn({
            get: async (ruta) => {
              const s = await tx.get(fsDestino.doc(ruta));
              return { existe: s.exists, data: () => s.data() };
            },
            set: (ruta, datos) => void tx.set(fsDestino.doc(ruta), datos),
            create: (ruta, datos) => void tx.create(fsDestino.doc(ruta), datos),
            nuevoId: (coleccion) => fsDestino.collection(coleccion).doc().id,
            marcaTiempoServidor: () => FieldValue.serverTimestamp(),
          }),
        ),
      ),
  };

  const storageOrigen = getStorage(appOrigen);
  const storageDestino = getStorage(appDestino);
  const archivoOrigen = (tipo, ruta) => storageOrigen.bucket(tipo === 'original' ? entorno.buckets.origen : entorno.buckets.publicoOrigen).file(ruta);
  const archivoDestino = (tipo, ruta) => storageDestino.bucket(tipo === 'original' ? entorno.buckets.destino : entorno.buckets.publicoDestino).file(ruta);
  // «Ya está» = existe con el mismo tamaño y el mismo hash MD5 (los objetos cargados por partes no traen MD5: bastan tamaño y CRC32C).
  const iguales = async (tipo, ruta) => {
    const [existe] = await archivoDestino(tipo, ruta).exists();
    if (!existe) return false;
    const [d] = await archivoDestino(tipo, ruta).getMetadata();
    const [o] = await archivoOrigen(tipo, ruta).getMetadata();
    return String(d.size) === String(o.size) && (d.md5Hash ?? d.crc32c) === (o.md5Hash ?? o.crc32c);
  };
  const almacen = {
    existeEnOrigen: (tipo, ruta) => sinIdentificadores(async () => (await archivoOrigen(tipo, ruta).exists())[0]),
    yaEnDestino: (tipo, ruta) => sinIdentificadores(() => iguales(tipo, ruta)),
    copiar: (tipo, ruta) =>
      sinIdentificadores(async () => {
        if (await iguales(tipo, ruta)) return 'ya-estaba';
        // Copia en el servicio, sin descargar: conserva el tipo de contenido y la caché del objeto de origen.
        await copiarSinTokens(archivoOrigen(tipo, ruta), archivoDestino(tipo, ruta));
        return 'copiado';
      }),
  };

  let cuentaOperador;
  try {
    const { readFileSync } = await import('node:fs');
    const ruta = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (ruta) cuentaOperador = JSON.parse(readFileSync(ruta, 'utf8')).client_email;
  } catch {
    cuentaOperador = undefined;
  }

  let r;
  try {
    r = await copiarCatalogo({
      tenantId: a.tenant, origen, db, almacen, operador: typeof cuentaOperador === 'string' ? cuentaOperador : '', conExistencias: a.conExistencias, aplicar: a.aplicar,
    });
  } catch (e) {
    falla(e instanceof Error ? e.message : 'error desconocido');
  }

  const o = Object.values(r.productos.omitidos).reduce((s, n) => s + n, 0);
  console.log(`copiar-catalogo: productos en origen ${r.productos.enOrigen}, omitidos ${o} (${Object.entries(r.productos.omitidos).map(([k, n]) => `${k} ${n}`).join(', ')}).`);
  console.log(`copiar-catalogo: productos ${a.aplicar ? 'creados' : 'por crear'} ${r.productos.creados}, ya estaban ${r.productos.yaEstaban}.`);
  console.log(`copiar-catalogo: fichas creadas ${r.fichas.creadas}, ya estaban ${r.fichas.yaEstaban}, sin ficha ${r.fichas.sinFicha}, slug ocupado ${r.fichas.slugOcupado}.`);
  console.log(`copiar-catalogo: medios creados ${r.medios.creados}, ya estaban ${r.medios.yaEstaban}, inválidos ${r.medios.invalidos}; objetos ${a.aplicar ? 'copiados' : 'por copiar'} ${r.medios.objetosCopiados}, ya estaban ${r.medios.objetosYaEstaban}, faltan en origen ${r.medios.objetosFaltantesEnOrigen}.`);
  console.log(`copiar-catalogo: existencias ${a.conExistencias ? `copiadas en ${r.existencias.productosConStock} productos; con serie sin stock ${r.existencias.conSerieSinStock}` : 'en 0 (use --con-existencias para copiarlas)'}; categorías ${r.categorias.length}.`);
  if (a.informe !== undefined) {
    // Temporal con 0600 desde su creación y luego rename: el informe nunca existe con permisos más amplios.
    const destino = resolve(a.informe);
    const temporal = `${destino}.tmp`;
    writeFileSync(temporal, `${JSON.stringify(r, null, 2)}\n`, { mode: 0o600 });
    chmodSync(temporal, 0o600);
    renameSync(temporal, destino);
    console.log('copiar-catalogo: informe escrito.');
  } else console.log('copiar-catalogo: sin informe de archivo (use --informe <ruta> para el detalle y las categorías).');
  console.log(a.aplicar ? 'copiar-catalogo: aplicado.' : 'copiar-catalogo: simulacro, sin escritura (use --aplicar --confirmar-produccion para escribir).');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await principal();
