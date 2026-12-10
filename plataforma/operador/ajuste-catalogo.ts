// Ajuste puntual del catálogo de un tenant por el operador (`scripts/ajustar-catalogo.mjs`): dejar inactivos productos nombrados y
// vaciar `seo.titulo` de todas las fichas web (con el título vacío, el sitio usa el nombre vigente del producto).
//
// Dueño por dato: la escritura es la que haría el módulo dueño, como en `catalogo.ts`, porque la zona Plataforma no importa módulos:
//  - Producto inactivo = lo que hace Inventarios al editar `activo` (`prepararEdicion` + `aplicarPlan`): producto con `activo: false`
//    y `version` + 1, `existenciasPublicas` con `disponible: false` y la misma versión, evento `producto.cambiado` (`editado`) en la
//    bandeja (el consumidor de Consola cuenta el cambio sin publicar o retira la copia publicada) y auditoría
//    `inventarios.producto-actualizar`.
//  - Ficha = lo que hace Consola al guardarla (`guardarFicha`): ficha con `seo.titulo` vacío, `version` + 1, `actualizadaEn` y `por`;
//    `sitio/estado` con un cambio sin publicar más (como `anotarCambio`) y auditoría `ficha.guardar`.
//  - Cambio de SKU (`--sku`): el panel no lo edita. Cambia `productos/{id}.sku` y mueve la reserva de unicidad (`skus/{sku}` →
//    `{ productoId }`, como en el alta de Inventarios) en UNA transacción: crea la del SKU nuevo, borra la del anterior (si era de este
//    producto), sube `version` del producto y de su `existenciasPublicas` (si existe) y audita `inventarios.producto-actualizar`.
//    Antes de escribir nada, una pasada de solo lectura valida todos los pedidos: ante un producto inexistente o un SKU reservado por
//    otro producto lanza `ErrorAjuste` sin escribir. El SKU no es dato público: no hay evento ni nada derivado que actualizar.
// Una transacción por documento, con todas las lecturas antes de las escrituras. Idempotente: un producto ya inactivo o una ficha
// con el título ya vacío no se tocan. En simulacro hace las mismas lecturas y no escribe. Nunca devuelve identificadores en los
// conteos: los ids van solo al detalle, que el script escribe en un informe fuera del repositorio.
import { TIPO_PRODUCTO_CAMBIADO_V1, esTenantIdValido, publicarEvento, registrarAuditoria } from '@novutienda/nucleo';
import type { TransaccionAuditoria } from '@novutienda/nucleo';
import { operadorDe } from './personal.js';

/** Error propio del ajuste: su mensaje no lleva identificadores y puede mostrarse tal cual. */
export class ErrorAjuste extends Error {
  override readonly name = 'ErrorAjuste';
}

export type Datos = Readonly<Record<string, unknown>>;

export interface TransaccionAjuste extends TransaccionAuditoria {
  get(ruta: string): Promise<{ readonly existe: boolean; data(): Datos | undefined }>;
  set(ruta: string, datos: Datos): void;
  delete(ruta: string): void;
}
export interface BaseDatosAjuste {
  runTransaction<T>(fn: (tx: TransaccionAjuste) => Promise<T>): Promise<T>;
  /** Ids de los documentos de una colección (solo lectura, fuera de transacción). */
  listarIds(coleccion: string): Promise<readonly string[]>;
}

export interface OpcionesAjuste {
  readonly tenantId: string;
  readonly db: BaseDatosAjuste;
  /** Cuenta que corre el script (client_email o la de gcloud); la auditoría la registra como `operador:<cuenta>`. */
  readonly operador: string;
  /** Productos que deben quedar inactivos. */
  readonly inactivar: readonly string[];
  /** Cambios de SKU: producto y SKU nuevo. */
  readonly cambiarSku?: readonly { readonly id: string; readonly sku: string }[];
  /** `true`: vaciar `seo.titulo` en todas las fichas web del tenant. */
  readonly vaciarTitulosSeo: boolean;
  readonly aplicar: boolean;
  /** Instante del ajuste (ISO); inyectable para las pruebas. */
  readonly ahora?: () => Date;
}

export type ResultadoProducto = 'inactivado' | 'ya-inactivo' | 'no-existe';
export type ResultadoSku = 'cambiado' | 'ya-tiene';
export type ResultadoFicha = 'vaciada' | 'ya-vacia' | 'invalida';

export interface InformeAjuste {
  readonly aplicado: boolean;
  readonly productos: { readonly pedidos: number; readonly inactivados: number; readonly yaInactivos: number; readonly noExisten: number };
  readonly skus: { readonly pedidos: number; readonly cambiados: number; readonly yaTienen: number };
  readonly fichas: { readonly total: number; readonly vaciadas: number; readonly yaVacias: number; readonly invalidas: number };
  /** Detalle con ids: solo para el informe de archivo, nunca para la salida. */
  readonly detalle: {
    readonly productos: readonly { readonly id: string; readonly resultado: ResultadoProducto }[];
    readonly skus: readonly { readonly id: string; readonly resultado: ResultadoSku }[];
    readonly fichas: readonly { readonly id: string; readonly resultado: ResultadoFicha }[];
  };
}

// Misma regla que `esProductoId` de Inventarios (`ids.ts`).
const ID_PRODUCTO = /^[a-z0-9][a-z0-9-]{1,59}$/;
export const esIdProducto = (x: unknown): x is string => typeof x === 'string' && ID_PRODUCTO.test(x);

// Misma regla que `esSku` de Inventarios (`ids.ts`): sin «/» ni espacios. No se relaja aquí.
const SKU = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
export const esSkuValido = (x: unknown): x is string => typeof x === 'string' && SKU.test(x);

const esObjeto = (x: unknown): x is Datos => typeof x === 'object' && x !== null && !Array.isArray(x);
const rutaT = (t: string, resto: string): string => `tenants/${t}/${resto}`;
const MOTIVO = 'operador de plataforma: ajuste de catálogo';

/** Falla si el producto no existe o si el SKU nuevo ya está reservado por otro producto; devuelve el SKU actual del producto. */
function validarCambioSku(c: { readonly id: string; readonly sku: string }, prod: Datos | undefined, reserva: Datos | undefined): unknown {
  if (prod === undefined) throw new ErrorAjuste('un producto del cambio de SKU no existe');
  if (reserva !== undefined && reserva['productoId'] !== c.id) throw new ErrorAjuste('un SKU nuevo ya está reservado por otro producto');
  return prod['sku'];
}

export async function ajustarCatalogo(o: OpcionesAjuste): Promise<InformeAjuste> {
  const t = o.tenantId;
  if (!esTenantIdValido(t)) throw new ErrorAjuste('el tenant no es un identificador válido');
  const inactivar = [...new Set(o.inactivar)];
  if (!inactivar.every(esIdProducto)) throw new ErrorAjuste('un id de producto no es válido');
  const cambiarSku = o.cambiarSku ?? [];
  if (!cambiarSku.every((c) => esIdProducto(c.id))) throw new ErrorAjuste('un id de producto no es válido');
  if (!cambiarSku.every((c) => esSkuValido(c.sku))) throw new ErrorAjuste('un SKU nuevo no cumple el formato del alta (letras, números y . _ -, hasta 40 caracteres, sin espacios ni «/»)');
  if (new Set(cambiarSku.map((c) => c.id)).size !== cambiarSku.length) throw new ErrorAjuste('un producto aparece más de una vez en el cambio de SKU');
  if (new Set(cambiarSku.map((c) => c.sku)).size !== cambiarSku.length) throw new ErrorAjuste('un SKU nuevo aparece más de una vez en el cambio de SKU');
  if (inactivar.length === 0 && cambiarSku.length === 0 && !o.vaciarTitulosSeo) throw new ErrorAjuste('no hay nada que ajustar');
  const operador = operadorDe(o.operador);
  const ahora = o.ahora ?? (() => new Date());
  if (!(await o.db.runTransaction((tx) => tx.get(`tenants/${t}`))).existe) throw new ErrorAjuste('el tenant no existe');

  // Pasada previa de solo lectura: nada se escribe si un pedido de SKU no se puede cumplir.
  const pedidosSku = [...cambiarSku].sort((a, b) => a.id.localeCompare(b.id));
  for (const c of pedidosSku) {
    await o.db.runTransaction(async (tx) => {
      validarCambioSku(c, (await tx.get(rutaT(t, `productos/${c.id}`))).data(), (await tx.get(rutaT(t, `skus/${c.sku}`))).data());
    });
  }

  const productos: { id: string; resultado: ResultadoProducto }[] = [];
  for (const id of [...inactivar].sort()) {
    const resultado = await o.db.runTransaction(async (tx): Promise<ResultadoProducto> => {
      const ruta = rutaT(t, `productos/${id}`);
      const prod = (await tx.get(ruta)).data();
      if (prod === undefined) return 'no-existe';
      if (prod['activo'] !== true) return 'ya-inactivo';
      if (!o.aplicar) return 'inactivado';
      const version = (typeof prod['version'] === 'number' ? prod['version'] : 0) + 1;
      const instante = ahora();
      // Id único por corrida: un producto reactivado y vuelto a inactivar publica otro evento.
      const operacionId = `operador-inactivar-${String(instante.getTime())}-${id}`;
      tx.set(ruta, { ...prod, activo: false, version });
      // `esDisponible` de Inventarios exige `activo`: un producto inactivo nunca está disponible.
      tx.set(rutaT(t, `existenciasPublicas/${id}`), { productoId: id, disponible: false, version });
      publicarEvento(
        { create: (r, d) => tx.create(r, d), existe: async (r) => (await tx.get(r)).existe, marcaTiempoServidor: () => tx.marcaTiempoServidor() },
        {
          id: `pc-${operacionId}`, tipo: TIPO_PRODUCTO_CAMBIADO_V1, version: 1, tenantId: t, origen: 'inventarios',
          ocurridoEn: instante.toISOString(), claveIdempotencia: `pc-${operacionId}`, datos: { productoId: id, cambio: 'editado' },
        },
      );
      registrarAuditoria(tx, {
        tenantId: t, uid: operador, rol: 'adm', motivo: MOTIVO, ruta,
        // Código que el panel ya nombra (`acciones-auditoria.ts`): «Producto modificado».
        accion: 'inventarios.producto-actualizar',
        resumenAntes: { activo: true }, resumenDespues: { campos: 'activo', activo: false },
      });
      return 'inactivado';
    });
    productos.push({ id, resultado });
  }

  const skus: { id: string; resultado: ResultadoSku }[] = [];
  for (const c of pedidosSku) {
    const resultado = await o.db.runTransaction(async (tx): Promise<ResultadoSku> => {
      const ruta = rutaT(t, `productos/${c.id}`);
      const rutaPublica = rutaT(t, `existenciasPublicas/${c.id}`);
      const prod = (await tx.get(ruta)).data();
      const reservaNueva = (await tx.get(rutaT(t, `skus/${c.sku}`))).data();
      const publica = (await tx.get(rutaPublica)).data();
      const anterior = validarCambioSku(c, prod, reservaNueva);
      if (prod === undefined || anterior === c.sku) return 'ya-tiene';
      const reservaVieja = typeof anterior === 'string' ? (await tx.get(rutaT(t, `skus/${anterior}`))).data() : undefined;
      if (!o.aplicar) return 'cambiado';
      const version = (typeof prod['version'] === 'number' ? prod['version'] : 0) + 1;
      tx.set(ruta, { ...prod, sku: c.sku, version });
      if (publica !== undefined) tx.set(rutaPublica, { ...publica, version });
      tx.set(rutaT(t, `skus/${c.sku}`), { productoId: c.id });
      // Solo se libera la reserva anterior si era de este producto.
      if (typeof anterior === 'string' && reservaVieja?.['productoId'] === c.id) tx.delete(rutaT(t, `skus/${anterior}`));
      registrarAuditoria(tx, {
        tenantId: t, uid: operador, rol: 'adm', motivo: MOTIVO, ruta,
        accion: 'inventarios.producto-actualizar',
        resumenAntes: { sku: typeof anterior === 'string' ? anterior : '' }, resumenDespues: { campos: 'sku', sku: c.sku },
      });
      return 'cambiado';
    });
    skus.push({ id: c.id, resultado });
  }

  const fichas: { id: string; resultado: ResultadoFicha }[] = [];
  if (o.vaciarTitulosSeo) {
    for (const id of [...(await o.db.listarIds(rutaT(t, 'fichasWeb')))].sort()) {
      const resultado = await o.db.runTransaction(async (tx): Promise<ResultadoFicha> => {
        const ruta = rutaT(t, `fichasWeb/${id}`);
        const previa = (await tx.get(ruta)).data();
        const seo = previa?.['seo'];
        // Sin `seo.titulo` de texto la ficha no pasa `validarFichaWeb`: no se toca y se cuenta como inválida.
        if (previa === undefined || !esObjeto(seo) || typeof seo['titulo'] !== 'string') return 'invalida';
        if (seo['titulo'] === '') return 'ya-vacia';
        const estado = (await tx.get(rutaT(t, 'sitio/estado'))).data() ?? {};
        if (!o.aplicar) return 'vaciada';
        const instante = ahora().toISOString();
        const version = typeof previa['version'] === 'number' ? previa['version'] + 1 : 1;
        tx.set(ruta, { ...previa, seo: { ...seo, titulo: '' }, version, actualizadaEn: instante, por: operador });
        // Como `anotarCambio` de Consola: un cambio sin publicar más; conserva el corte y el aviso.
        const cambios = estado['cambios'];
        tx.set(rutaT(t, 'sitio/estado'), {
          ...estado, cambios: (typeof cambios === 'number' && Number.isSafeInteger(cambios) && cambios >= 0 ? cambios : 0) + 1, ultimoCambioEn: instante,
        });
        registrarAuditoria(tx, {
          tenantId: t, uid: operador, rol: 'adm', motivo: MOTIVO, ruta,
          // Código que el panel ya nombra (`acciones-auditoria.ts`): «Ficha web guardada».
          accion: 'ficha.guardar',
          resumenDespues: { campos: 'seo.titulo', medios: Array.isArray(previa['medios']) ? previa['medios'].length : 0 },
          ...(typeof previa['estado'] === 'string' ? { resumenAntes: { estado: previa['estado'] } } : {}),
        });
        return 'vaciada';
      });
      fichas.push({ id, resultado });
    }
  }

  const cuenta = <R extends string>(l: readonly { resultado: R }[], r: R): number => l.filter((x) => x.resultado === r).length;
  return {
    aplicado: o.aplicar,
    productos: { pedidos: inactivar.length, inactivados: cuenta(productos, 'inactivado'), yaInactivos: cuenta(productos, 'ya-inactivo'), noExisten: cuenta(productos, 'no-existe') },
    skus: { pedidos: cambiarSku.length, cambiados: cuenta(skus, 'cambiado'), yaTienen: cuenta(skus, 'ya-tiene') },
    fichas: { total: fichas.length, vaciadas: cuenta(fichas, 'vaciada'), yaVacias: cuenta(fichas, 'ya-vacia'), invalidas: cuenta(fichas, 'invalida') },
    detalle: { productos, skus, fichas },
  };
}
