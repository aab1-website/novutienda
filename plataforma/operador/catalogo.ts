// Copia del catálogo publicable de un tenant de un proyecto a otro (staging -> producción). Lo ejecuta solo el operador
// (`scripts/copiar-catalogo.mjs`). Lógica pura: lectura de origen, base de destino y almacenamiento llegan por inyección; aquí no hay red.
//
// Qué copia: productos activos (sin los de prueba) con sus precios por mercado, su SKU, su ficha web, los medios que la ficha
// usa (documento y objetos del bucket) y, en el informe, las categorías con su orden. Qué NO copia: ventas, turnos, mermas,
// conteos, auditoría, usuarios, costos, unidades con serie, `sitio/negocio`, `publicado/` (se regenera con Publicar) ni nada de
// lo que no esté en la lista de arriba. Las existencias empiezan en 0 salvo `conExistencias`.
//
// Dueño por dato: la escritura es la que haría el módulo dueño (mismos documentos y mismas claves que Inventarios al crear un
// producto y que la consola al guardar una ficha y subir un medio: producto, `skus`, `existenciasPublicas`, contador de plan,
// `fichasWeb`, `sitio/slugs`, `medios`, `uso/medios`), en UNA transacción por producto y solo desde este script del operador (Admin SDK),
// porque la zona Plataforma no importa módulos ni hay una cuenta de comercio con la que llamar a sus acciones. Las reglas de
// Firestore no se tocan. Si cambia la forma de esos documentos en el módulo, la prueba de contrato de este archivo debe seguirla.
// Idempotente: lo que ya existe en destino no se sobrescribe (producción manda tras la primera copia). Nunca devuelve ni imprime
// identificadores: solo conteos, y los ids van al informe de archivo que el script escribe fuera del repositorio.
import { PLANES, claveDePrecio, comercialDe, esCategoriaValida, esPlanId, esTenantIdValido, registrarAuditoria, validarTenant } from '@novutienda/nucleo';
import type { TransaccionAuditoria } from '@novutienda/nucleo';
import { operadorDe } from './personal.js';

/** Error propio de la copia: su mensaje no lleva identificadores y puede mostrarse tal cual. */
export class ErrorCopia extends Error {
  override readonly name = 'ErrorCopia';
}

export type Datos = Readonly<Record<string, unknown>>;

/** Lectura del proyecto de origen (solo lectura). */
export interface LectorOrigen {
  leer(ruta: string): Promise<Datos | undefined>;
  listar(coleccion: string): Promise<readonly { readonly id: string; readonly data: Datos }[]>;
}

export interface TransaccionCatalogo extends TransaccionAuditoria {
  get(ruta: string): Promise<{ readonly existe: boolean; data(): Datos | undefined }>;
  set(ruta: string, datos: Datos): void;
}
export interface BaseDatosCatalogo {
  runTransaction<T>(fn: (tx: TransaccionCatalogo) => Promise<T>): Promise<T>;
}

/** Objetos del bucket: `original` vive en el bucket por defecto, `publico` en el bucket público de medios. */
export type TipoObjeto = 'original' | 'publico';
export interface AlmacenCopia {
  /** `true` si el objeto existe en el origen. */
  existeEnOrigen(tipo: TipoObjeto, ruta: string): Promise<boolean>;
  /** Copia el objeto (sin descargarlo) salvo que ya esté en destino con el mismo tamaño; devuelve lo que hizo. */
  copiar(tipo: TipoObjeto, ruta: string): Promise<'copiado' | 'ya-estaba'>;
  /** Lectura en destino para el simulacro: `true` si ya está igual. */
  yaEnDestino(tipo: TipoObjeto, ruta: string): Promise<boolean>;
}

// ---- Filtro -----------------------------------------------------------------------------------------------------------------

export type MotivoOmision = 'inactivo' | 'prueba' | 'sin-sku' | 'precio-incompatible' | 'categoria-invalida' | 'sku-ocupado';

/** Un producto de prueba lleva «prueba» en su id (sin distinguir mayúsculas). */
export const esIdDePrueba = (id: string): boolean => id.toLowerCase().includes('prueba');

const esObjeto = (x: unknown): x is Datos => typeof x === 'object' && x !== null && !Array.isArray(x);
const entero = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

/**
 * Decide si un producto de origen se copia. `clavesPrecio` son las claves de precio de los mercados del tenant de destino: el precio
 * debe traer exactamente esas (si no, el módulo dueño rechazaría el producto). Orden de los motivos: inactivo, prueba, SKU, categoría, precio.
 */
export function motivoDeOmision(id: string, p: Datos, clavesPrecio: readonly string[]): MotivoOmision | undefined {
  if (p['activo'] !== true) return 'inactivo';
  if (esIdDePrueba(id)) return 'prueba';
  // Misma regla que `esSku` de Inventarios (ids.ts): si no la cumple, el módulo dueño rechazaría el producto.
  if (typeof p['sku'] !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(p['sku'])) return 'sin-sku';
  if (typeof p['categoria'] !== 'string' || !esCategoriaValida(p['categoria'])) return 'categoria-invalida';
  const precio = p['precioUSD'];
  if (!esObjeto(precio)) return 'precio-incompatible';
  const claves = Object.keys(precio);
  if (claves.length !== clavesPrecio.length || !clavesPrecio.every((k) => entero(precio[k]))) return 'precio-incompatible';
  return undefined;
}

// ---- Mapeo ------------------------------------------------------------------------------------------------------------------

const UBICACIONES = ['tienda', 'deposito-1', 'deposito-2'] as const;

/** Misma regla que `bajoMinimo` de Inventarios. */
const bajoMinimo = (minimo: unknown, stock: unknown): boolean => entero(minimo) && entero(stock) && stock <= minimo;
/** Misma regla que `esDisponible` de Inventarios: activo y existencia en `tienda` > 0; sin `stockTotal`, activo basta. */
const disponible = (activo: boolean, stockTotal: number | undefined, enTienda: number): boolean => activo && (stockTotal === undefined || enTienda > 0);

export interface ExistenciaOrigen { readonly ubicacionId: string; readonly cantidad: number }

export interface ProductoMapeado {
  readonly doc: Datos;
  readonly publica: Datos;
  /** Existencias a escribir (solo con `conExistencias` y sin serie). */
  readonly existencias: readonly { readonly ubicacionId: string; readonly cantidad: number }[];
}

/**
 * Documento de destino de un producto. Lista cerrada de campos (nada de lo que otro flujo haya agregado al documento de origen).
 * `stockTotal` queda en 0 si el producto controla stock (así lo crea Inventarios); con `existencias` (solo `conExistencias`) se suman
 * las de las ubicaciones válidas. Un producto con serie nunca recibe existencias: sus unidades no se copian.
 */
export function mapearProducto(id: string, p: Datos, o: { readonly existencias?: readonly ExistenciaOrigen[] } = {}): ProductoMapeado {
  const controla = p['stockTotal'] !== undefined;
  const conSerie = p['conSerie'] === true;
  const validas = conSerie || !controla ? [] : (o.existencias ?? []).filter((e) => (UBICACIONES as readonly string[]).includes(e.ubicacionId) && entero(e.cantidad) && e.cantidad > 0);
  const stockTotal = controla ? validas.reduce((s, e) => s + e.cantidad, 0) : undefined;
  const activo = p['activo'] === true;
  const enTienda = validas.find((e) => e.ubicacionId === 'tienda')?.cantidad ?? 0;
  const doc: Record<string, unknown> = {
    nombre: p['nombre'],
    categoria: p['categoria'],
    sku: p['sku'],
    ...(typeof p['marca'] === 'string' && p['marca'] !== '' ? { marca: p['marca'] } : {}),
    activo,
    publicado: p['publicado'] === true,
    conSerie,
    precioUSD: { ...(p['precioUSD'] as Datos) },
    bajoMinimo: bajoMinimo(p['minimo'], stockTotal),
    version: 1,
    ...(entero(p['garantiaMeses']) ? { garantiaMeses: p['garantiaMeses'] } : {}),
    ...(entero(p['minimo']) ? { minimo: p['minimo'] } : {}),
    ...(stockTotal !== undefined ? { stockTotal } : {}),
  };
  return { doc, publica: { productoId: id, disponible: disponible(activo, stockTotal, enTienda), version: 1 }, existencias: validas };
}

const RUTA_ORIGINAL = (t: string): string => `tenants/${t}/privado/originales/`;
const RUTA_PUBLICA = (t: string): string => `tenants/${t}/publico/medios/`;
const rutaSegura = (r: unknown, prefijo: string): r is string => typeof r === 'string' && r.startsWith(prefijo) && !r.includes('..') && !r.includes('//') && !r.includes('%');

export interface MedioValido {
  readonly id: string;
  readonly doc: Datos;
  readonly original: string;
  readonly publicas: readonly string[];
  readonly productoId: string;
  readonly tipo: 'foto' | 'video';
  readonly bytes: number;
}

/**
 * Valida un medio de origen y arma el de destino. Solo fotos y videos de un producto; las rutas deben estar bajo las carpetas del
 * propio tenant (original privado y versiones públicas), sin `..`. Devuelve `undefined` si no es copiable. `por` reemplaza al autor.
 */
export function mapearMedio(tenant: string, id: string, m: Datos, productoId: string): MedioValido | undefined {
  if (m['productoId'] !== productoId || (m['tipo'] !== 'foto' && m['tipo'] !== 'video')) return undefined;
  if (!rutaSegura(m['rutaOriginal'], RUTA_ORIGINAL(tenant)) || !entero(m['bytesOriginal'])) return undefined;
  const versiones = m['versiones'];
  if (!Array.isArray(versiones) || versiones.length === 0) return undefined;
  const publicas: string[] = [];
  for (const v of versiones) {
    if (!esObjeto(v) || !rutaSegura(v['ruta'], RUTA_PUBLICA(tenant))) return undefined;
    publicas.push(v['ruta']);
  }
  return {
    id, productoId, tipo: m['tipo'], bytes: m['bytesOriginal'], original: m['rutaOriginal'], publicas,
    doc: { ...m, por: 'operador:copia-catalogo' },
  };
}

export interface CategoriaInforme { readonly id: string; readonly nombre?: string; readonly icono?: string; readonly oculta?: true; readonly orden?: number }

/**
 * Categorías de los productos copiados con su nombre, ícono y orden tomados de `sitio/negocio` de origen, ordenadas por `orden`
 * (las sin orden al final, por id). No se escriben en destino: `sitio/negocio` es dato del negocio y lo siembra `sembrar-negocio-sitio`.
 * Las categorías sin definición en el negocio salen solo con su id (el informe las marca).
 */
export function categoriasDeInforme(usadas: ReadonlySet<string>, negocio: Datos | undefined): readonly CategoriaInforme[] {
  const definidas = esObjeto(negocio?.['categorias']) ? negocio['categorias'] : {};
  const lista: CategoriaInforme[] = [...usadas].map((id) => {
    const c = definidas[id];
    if (!esObjeto(c)) return { id };
    return {
      id,
      ...(typeof c['nombre'] === 'string' ? { nombre: c['nombre'] } : {}),
      ...(typeof c['icono'] === 'string' ? { icono: c['icono'] } : {}),
      ...(c['oculta'] === true ? { oculta: true as const } : {}),
      ...(typeof c['orden'] === 'number' ? { orden: c['orden'] } : {}),
    };
  });
  return lista.sort((a, b) => (a.orden ?? Infinity) - (b.orden ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ---- Copia ------------------------------------------------------------------------------------------------------------------

export interface InformeCatalogo {
  readonly aplicado: boolean;
  readonly conExistencias: boolean;
  readonly productos: { readonly enOrigen: number; readonly aCopiar: number; readonly creados: number; readonly yaEstaban: number; readonly omitidos: Readonly<Record<MotivoOmision, number>> };
  readonly fichas: { readonly aCopiar: number; readonly creadas: number; readonly yaEstaban: number; readonly sinFicha: number; readonly slugOcupado: number };
  readonly medios: { readonly aCopiar: number; readonly creados: number; readonly yaEstaban: number; readonly invalidos: number; readonly objetosCopiados: number; readonly objetosYaEstaban: number; readonly objetosFaltantesEnOrigen: number };
  readonly existencias: { readonly productosConStock: number; readonly conSerieSinStock: number };
  readonly categorias: readonly CategoriaInforme[];
  /** Detalle por producto (ids): va solo al informe de archivo, nunca a la salida. */
  readonly detalle: readonly { readonly id: string; readonly resultado: 'creado' | 'ya-estaba' | 'omitido'; readonly motivo?: MotivoOmision }[];
}

export interface OpcionesCopia {
  readonly tenantId: string;
  readonly origen: LectorOrigen;
  readonly db: BaseDatosCatalogo;
  readonly almacen: AlmacenCopia;
  readonly operador: string;
  readonly conExistencias: boolean;
  readonly aplicar: boolean;
}

const rutaT = (t: string, resto: string): string => `tenants/${t}/${resto}`;
const OMISIONES: readonly MotivoOmision[] = ['inactivo', 'prueba', 'sin-sku', 'precio-incompatible', 'categoria-invalida', 'sku-ocupado'];

interface Plan {
  readonly id: string;
  readonly producto: ProductoMapeado;
  readonly ficha: Datos | undefined;
  readonly medios: readonly MedioValido[];
  readonly mediosInvalidos: number;
}

export async function copiarCatalogo(o: OpcionesCopia): Promise<InformeCatalogo> {
  const t = o.tenantId;
  if (!esTenantIdValido(t)) throw new ErrorCopia('el tenant no es un identificador válido');
  const operador = operadorDe(o.operador);

  // Tenant de destino: debe existir (alta hecha) y fija mercados y tope de productos.
  const tenantDestino = await o.db.runTransaction((tx) => tx.get(`tenants/${t}`));
  if (!tenantDestino.existe) throw new ErrorCopia('el tenant de destino no existe: corra el alta antes');
  const valido = validarTenant(tenantDestino.data());
  if (!valido.ok) throw new ErrorCopia('el tenant de destino no es válido');
  const comercial = comercialDe(valido.valor);
  if (!comercial.ok) throw new ErrorCopia('el tenant de destino no tiene configuración comercial válida');
  const clavesPrecio = comercial.valor.mercados.map((m) => claveDePrecio(m.id));
  const plan = valido.valor.plan;
  if (!esPlanId(plan)) throw new ErrorCopia('el tenant de destino no tiene un plan válido');
  const tope = PLANES[plan].productos;
  if ((await o.origen.leer(`tenants/${t}`)) === undefined) throw new ErrorCopia('el tenant de origen no existe');

  const enOrigen = await o.origen.listar(rutaT(t, 'productos'));
  const omitidos = Object.fromEntries(OMISIONES.map((m) => [m, 0])) as Record<MotivoOmision, number>;
  const detalle: { id: string; resultado: 'creado' | 'ya-estaba' | 'omitido'; motivo?: MotivoOmision }[] = [];
  const candidatos: { id: string; data: Datos }[] = [];
  for (const p of [...enOrigen].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const motivo = motivoDeOmision(p.id, p.data, clavesPrecio);
    if (motivo !== undefined) {
      omitidos[motivo] += 1;
      detalle.push({ id: p.id, resultado: 'omitido', motivo });
    } else candidatos.push(p);
  }
  // SKU único dentro del lote (el índice `skus` los exige únicos).
  const vistos = new Map<string, string>();
  const aCopiar = candidatos.filter((p) => {
    const sku = p.data['sku'] as string;
    if (!vistos.has(sku)) {
      vistos.set(sku, p.id);
      return true;
    }
    omitidos['sku-ocupado'] += 1;
    detalle.push({ id: p.id, resultado: 'omitido', motivo: 'sku-ocupado' });
    return false;
  });

  const existenciasOrigen = o.conExistencias ? await o.origen.listar(rutaT(t, 'existencias')) : [];
  const medioOrigen = new Map<string, Datos>();
  const fichasOrigen = new Map<string, Datos>();
  for (const f of await o.origen.listar(rutaT(t, 'fichasWeb'))) fichasOrigen.set(f.id, f.data);
  for (const m of await o.origen.listar(rutaT(t, 'medios'))) medioOrigen.set(m.id, m.data);

  const planes: Plan[] = [];
  for (const p of aCopiar) {
    const ficha = fichasOrigen.get(p.id);
    const medios: MedioValido[] = [];
    let invalidos = 0;
    for (const ref of Array.isArray(ficha?.['medios']) ? (ficha['medios'] as unknown[]) : []) {
      const medioId = esObjeto(ref) ? ref['medioId'] : undefined;
      const m = typeof medioId === 'string' ? medioOrigen.get(medioId) : undefined;
      const v = typeof medioId === 'string' && m !== undefined ? mapearMedio(t, medioId, m, p.id) : undefined;
      if (v === undefined) invalidos += 1;
      else if (!medios.some((x) => x.id === v.id)) medios.push(v);
    }
    const existencias = existenciasOrigen
      .filter((e) => e.data['productoId'] === p.id)
      .map((e) => ({ ubicacionId: String(e.data['ubicacionId']), cantidad: typeof e.data['cantidad'] === 'number' ? e.data['cantidad'] : 0 }));
    planes.push({ id: p.id, producto: mapearProducto(p.id, p.data, { existencias }), ficha, medios, mediosInvalidos: invalidos });
  }

  const c = {
    creados: 0, yaEstaban: 0, fichasCreadas: 0, fichasYa: 0, sinFicha: 0, slugOcupado: 0, mediosCreados: 0, mediosYa: 0, mediosAcopiar: 0, mediosInvalidos: 0,
    objCopiados: 0, objYa: 0, objFaltan: 0, conStock: 0, serieSinStock: 0,
  };
  const categoriasUsadas = new Set<string>();

  for (const pl of planes) {
    categoriasUsadas.add(pl.producto.doc['categoria'] as string);
    c.mediosInvalidos += pl.mediosInvalidos;
    c.mediosAcopiar += pl.medios.length;
    if (pl.ficha === undefined) c.sinFicha += 1;
    if (pl.producto.doc['conSerie'] === true) c.serieSinStock += 1;
    else if (pl.producto.existencias.length > 0) c.conStock += 1;

    // Objetos primero (copia idempotente; no cuesta nada rehacerla). En simulacro solo se mira.
    const sinObjetos = new Set<string>();
    for (const m of pl.medios) {
      for (const [tipo, ruta] of [['original', m.original], ...m.publicas.map((r) => ['publico', r] as const)] as const) {
        if (!(await o.almacen.existeEnOrigen(tipo, ruta))) {
          c.objFaltan += 1;
          sinObjetos.add(m.id);
        } else if (o.aplicar) c[(await o.almacen.copiar(tipo, ruta)) === 'copiado' ? 'objCopiados' : 'objYa'] += 1;
        else c[(await o.almacen.yaEnDestino(tipo, ruta)) ? 'objYa' : 'objCopiados'] += 1;
      }
    }
    // Un medio sin sus objetos no se registra (el sitio apuntaría a la nada); la ficha se copia igual y Publicar lo omite con aviso.
    const mediosOk = pl.medios.filter((m) => !sinObjetos.has(m.id));

    const r = await o.db.runTransaction(async (tx) => {
      const ruta = rutaT(t, `productos/${pl.id}`);
      const existe = (await tx.get(ruta)).existe;
      const sku = pl.producto.doc['sku'] as string;
      const skuDoc = (await tx.get(rutaT(t, `skus/${sku}`))).data();
      const skuAjeno = skuDoc !== undefined && skuDoc['productoId'] !== pl.id;
      const contador = (await tx.get(rutaT(t, 'contadores/uso'))).data() ?? {};
      const usado = contador['productos'] ?? 0;
      if (typeof usado !== 'number' || !Number.isSafeInteger(usado) || usado < 0) throw new ErrorCopia('el contador de productos del destino está dañado');
      const fichaDestino = pl.ficha === undefined ? undefined : await tx.get(rutaT(t, `fichasWeb/${pl.id}`));
      const slugs = pl.ficha === undefined ? undefined : (await tx.get(rutaT(t, 'sitio/slugs'))).data();
      const uso = (await tx.get(rutaT(t, 'uso/medios'))).data();
      const mediosDestino = new Map<string, boolean>();
      for (const m of mediosOk) mediosDestino.set(m.id, (await tx.get(rutaT(t, `medios/${m.id}`))).existe);

      const salida = { producto: 'ya-estaba' as 'creado' | 'ya-estaba' | 'sku-ocupado', ficha: 'no' as 'creada' | 'ya-estaba' | 'slug-ocupado' | 'no', medios: [] as string[] };
      if (existe) salida.producto = 'ya-estaba';
      else if (skuAjeno) return { ...salida, producto: 'sku-ocupado' as const };
      else {
        if (usado + 1 > tope) throw new ErrorCopia('el plan del destino no admite más productos');
        salida.producto = 'creado';
      }
      if (!o.aplicar) return planDeSimulacro(salida, pl, fichaDestino?.existe, slugs, mediosDestino);
      if (salida.producto === 'creado') {
        tx.set(ruta, pl.producto.doc);
        tx.set(rutaT(t, `skus/${sku}`), { productoId: pl.id });
        tx.set(rutaT(t, `existenciasPublicas/${pl.id}`), pl.producto.publica);
        tx.set(rutaT(t, 'contadores/uso'), { ...contador, productos: usado + 1 });
        for (const e of pl.producto.existencias) {
          tx.set(rutaT(t, `existencias/${pl.id}__${e.ubicacionId}`), { productoId: pl.id, ubicacionId: e.ubicacionId, cantidad: e.cantidad });
        }
      }
      const ficha = pl.ficha;
      if (ficha !== undefined) {
        if (fichaDestino?.existe === true) salida.ficha = 'ya-estaba';
        else {
          const mapa = esObjeto(slugs?.['mapa']) ? { ...(slugs['mapa'] as Record<string, unknown>) } : {};
          const slug = ficha['slug'];
          if (typeof slug !== 'string' || (mapa[slug] !== undefined && mapa[slug] !== pl.id)) salida.ficha = 'slug-ocupado';
          else {
            tx.set(rutaT(t, `fichasWeb/${pl.id}`), { ...ficha, productoId: pl.id });
            tx.set(rutaT(t, 'sitio/slugs'), { mapa: { ...mapa, [slug]: pl.id } });
            salida.ficha = 'creada';
          }
        }
      }
      let bytes = typeof uso?.['bytes'] === 'number' ? uso['bytes'] : 0;
      const porProducto: Record<string, unknown> = esObjeto(uso?.['productos']) ? { ...(uso['productos'] as Record<string, unknown>) } : {};
      const cont = esObjeto(porProducto[pl.id]) ? (porProducto[pl.id] as Record<string, number>) : { fotos: 0, videos: 0 };
      let fotos = cont['fotos'] ?? 0;
      let videos = cont['videos'] ?? 0;
      for (const m of mediosOk) {
        if (mediosDestino.get(m.id) === true) continue;
        tx.set(rutaT(t, `medios/${m.id}`), m.doc);
        bytes += m.bytes;
        if (m.tipo === 'foto') fotos += 1;
        else videos += 1;
        salida.medios.push(m.id);
      }
      if (salida.medios.length > 0) tx.set(rutaT(t, 'uso/medios'), { bytes, productos: { ...porProducto, [pl.id]: { fotos, videos } } });
      if (salida.producto === 'creado' || salida.ficha === 'creada' || salida.medios.length > 0) {
        registrarAuditoria(tx, {
          tenantId: t, uid: operador, rol: 'adm', motivo: 'operador de plataforma: copia de catálogo', ruta,
          // Códigos que el panel ya nombra (`acciones-auditoria.ts`, zona Central): la copia es una creación de producto, de ficha o de medio.
          accion: salida.producto === 'creado' ? 'inventarios.producto-crear' : salida.ficha === 'creada' ? 'ficha.guardar' : 'medio.subir',
          resumenDespues: { producto: salida.producto === 'creado' ? 1 : 0, ficha: salida.ficha === 'creada' ? 1 : 0, medios: salida.medios.length, conExistencias: o.conExistencias },
        });
      }
      return salida;
    });

    if (r.producto === 'sku-ocupado') {
      omitidos['sku-ocupado'] += 1;
      detalle.push({ id: pl.id, resultado: 'omitido', motivo: 'sku-ocupado' });
      continue;
    }
    if (r.producto === 'creado') c.creados += 1;
    else c.yaEstaban += 1;
    detalle.push({ id: pl.id, resultado: r.producto });
    if (r.ficha === 'creada') c.fichasCreadas += 1;
    else if (r.ficha === 'ya-estaba') c.fichasYa += 1;
    else if (r.ficha === 'slug-ocupado') c.slugOcupado += 1;
    c.mediosCreados += r.medios.length;
    c.mediosYa += pl.medios.length - sinObjetos.size - r.medios.length;
  }

  const negocioOrigen = await o.origen.leer(rutaT(t, 'sitio/negocio'));
  const copiados = detalle.filter((d) => d.resultado !== 'omitido').length;
  return {
    aplicado: o.aplicar,
    conExistencias: o.conExistencias,
    productos: { enOrigen: enOrigen.length, aCopiar: copiados, creados: c.creados, yaEstaban: c.yaEstaban, omitidos },
    fichas: { aCopiar: planes.length - c.sinFicha, creadas: c.fichasCreadas, yaEstaban: c.fichasYa, sinFicha: c.sinFicha, slugOcupado: c.slugOcupado },
    medios: {
      aCopiar: c.mediosAcopiar, creados: c.mediosCreados, yaEstaban: c.mediosYa, invalidos: c.mediosInvalidos,
      objetosCopiados: c.objCopiados, objetosYaEstaban: c.objYa, objetosFaltantesEnOrigen: c.objFaltan,
    },
    existencias: { productosConStock: c.conStock, conSerieSinStock: c.serieSinStock },
    categorias: categoriasDeInforme(categoriasUsadas, negocioOrigen),
    detalle,
  };
}

/** Resultado de un simulacro: lo que `--aplicar` haría, con las mismas lecturas y sin escribir. */
function planDeSimulacro(
  base: { producto: 'creado' | 'ya-estaba' | 'sku-ocupado'; ficha: 'creada' | 'ya-estaba' | 'slug-ocupado' | 'no'; medios: string[] },
  pl: Plan,
  fichaExiste: boolean | undefined,
  slugs: Datos | undefined,
  mediosDestino: ReadonlyMap<string, boolean>,
): { producto: 'creado' | 'ya-estaba' | 'sku-ocupado'; ficha: 'creada' | 'ya-estaba' | 'slug-ocupado' | 'no'; medios: string[] } {
  let ficha: 'creada' | 'ya-estaba' | 'slug-ocupado' | 'no' = 'no';
  if (pl.ficha !== undefined) {
    const mapa = esObjeto(slugs?.['mapa']) ? (slugs['mapa'] as Record<string, unknown>) : {};
    const slug = pl.ficha['slug'];
    if (fichaExiste === true) ficha = 'ya-estaba';
    else ficha = typeof slug !== 'string' || (mapa[slug] !== undefined && mapa[slug] !== pl.id) ? 'slug-ocupado' : 'creada';
  }
  return { ...base, ficha, medios: [...mediosDestino].filter(([, existe]) => !existe).map(([id]) => id) };
}
