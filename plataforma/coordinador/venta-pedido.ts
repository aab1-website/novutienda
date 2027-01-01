// Cableado del recibo por pedido de WhatsApp: `PuertoVentaPedido` (lo define Inventarios) sobre las funciones del POS
// (docs/arquitectura/plan-recibo-pedido-whatsapp.md, §G). Aquí se calcula el `ventaId` del pedido, se mira si el POS está
// encendido, se leen las ventas recientes y se expresan los errores del POS como errores de Inventarios; sin reglas de negocio.
import { createHash } from 'node:crypto';
import { EntradaInvalida, ProductoInactivo, type PuertoVentaPedido } from '@novutienda/inventarios';
import type { IdModulo } from '@novutienda/nucleo';
import {
  aplicarAnulacionPedido, aplicarUnionPedido, aplicarVentaPedido, buscarVentasParecidas, configuracionSoportaVentaPedido, ErrorPos, leerReciboPedido,
  prepararAnulacionPedido, prepararUnionPedido, prepararVentaPedido, type AvisoParecidas, type DepsPos, type LectorVentasRecientes, type PuertoCatalogo,
} from '@novutienda/pos';

/**
 * `ventaId` de la venta con recibo propio: determinista por comercio y pedido, con forma de UUID (versión 8, la de los
 * identificadores derivados por la aplicación) porque los callables del panel solo aceptan UUID.
 */
export function idVentaDePedido(tenantId: string, pedidoId: string): string {
  const h = createHash('sha256').update(`novutienda.venta-pedido\n${tenantId}\n${pedidoId}`).digest('hex');
  const variante = ((Number.parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variante}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** La forma de un `Timestamp` de Firestore que se usa aquí. */
export interface MarcaFirestore {
  readonly seconds: number;
  readonly nanoseconds: number;
}

/**
 * Cuándo quedó guardada la venta: el `createTime` del documento, no `creadoEn` (hora en que el servidor atendió la petición,
 * anterior a la confirmación), que solo sirve de respaldo. Redondea hacia arriba: en la duda dentro del mismo milisegundo se
 * vuelve a preguntar, no se pierde.
 */
function guardadoEnMs(marca: unknown): number | undefined {
  const m = marca as Partial<MarcaFirestore> | null | undefined;
  return typeof m?.seconds === 'number' && typeof m.nanoseconds === 'number' ? m.seconds * 1000 + Math.ceil(m.nanoseconds / 1e6) : undefined;
}

/** Lo mínimo de Firestore que usa el lector de ventas recientes (Admin SDK o un doble). */
export interface FirestoreVentas {
  collection(ruta: string): {
    where(campo: string, op: '>=', valor: number): {
      orderBy(campo: string, sentido: 'desc'): {
        limit(maximo: number): { get(): Promise<{
          readonly docs: readonly { data(): Record<string, unknown>; readonly createTime?: MarcaFirestore }[];
          readonly readTime: MarcaFirestore;
        }> };
      };
    };
  };
}

/** Rango y orden sobre el mismo campo: basta el índice automático de un solo campo (no hace falta índice compuesto). */
export function crearLectorVentasRecientes(db: FirestoreVentas): LectorVentasRecientes {
  return async (tenantId, desdeMs, maximo) => {
    const snap = await db.collection(`tenants/${tenantId}/ventas`).where('creadoEnMs', '>=', desdeMs).orderBy('creadoEnMs', 'desc').limit(maximo).get();
    return {
      // Hacia abajo, por la misma razón que arriba.
      leidoEnMs: snap.readTime.seconds * 1000 + Math.floor(snap.readTime.nanoseconds / 1e6),
      ventas: snap.docs.map((d) => {
        const datos = d.data();
        const guardado = guardadoEnMs(d.createTime) ?? guardadoEnMs(datos['creadoEn']);
        return { datos, ...(guardado !== undefined ? { guardadoEnMs: guardado } : {}) };
      }),
    };
  };
}

export interface DepsVentaPedido {
  readonly modulosDelTenant: (tenantId: string) => Promise<readonly IdModulo[] | undefined>;
  /** Las mismas dependencias de la caja: su redondeo es el que usa el catálogo que ve NovuChat. */
  readonly depsPos: (tenantId: string) => Promise<DepsPos>;
  readonly ventasRecientes: LectorVentasRecientes;
  readonly ahora: () => number;
  /** Registro de ventas dañadas o de búsquedas recortadas; el aviso no lleva datos del cliente. */
  readonly avisar?: (mensaje: string, detalle: AvisoParecidas) => void;
}

/** Un producto que no existe responde igual con recibo que sin él (lo diría Inventarios, pero el POS lo lee primero). */
const exigiendoProducto = (catalogo: PuertoCatalogo): PuertoCatalogo => ({
  async leerProducto(tx, tenantId, productoId, comercial) {
    const p = await catalogo.leerProducto(tx, tenantId, productoId, comercial);
    if (p === null) throw new ProductoInactivo(productoId, 'inexistente');
    return p;
  },
});

export function crearVentaPedido(d: DepsVentaPedido): PuertoVentaPedido {
  const referencia = (tenantId: string, consulta: { readonly pedidoId: string; readonly ventaUnidaId?: string }) => ({
    ...consulta, ventaId: idVentaDePedido(tenantId, consulta.pedidoId),
  });
  return {
    async disponible(tenantId) {
      // El POS arrastra Recibos en su manifiesto: basta comprobar el POS.
      if ((await d.modulosDelTenant(tenantId))?.includes('pos') !== true) return { ok: false, motivo: 'modulo-apagado' };
      return configuracionSoportaVentaPedido(await d.depsPos(tenantId)) ? { ok: true } : { ok: false, motivo: 'configuracion-no-soportada' };
    },
    buscarParecidas: (tenantId, consulta) => buscarVentasParecidas(
      { ahora: d.ahora, avisar: (aviso) => d.avisar?.('pedido de WhatsApp: búsqueda de ventas parecidas incompleta', aviso) }, d.ventasRecientes, tenantId, consulta,
    ),
    async prepararVenta(tx, tenantId, venta) {
      const deps = await d.depsPos(tenantId);
      try {
        return await prepararVentaPedido(
          { ...deps, catalogo: exigiendoProducto(deps.catalogo) }, tx, tenantId, { ...venta, ventaId: idVentaDePedido(tenantId, venta.pedidoId) },
        );
      } catch (error) {
        // Sin traducir, un pedido que el POS rechaza saldría como error del servidor (500) y NovuChat lo reintentaría.
        if (error instanceof ErrorPos && error.codigo === 'entrada-invalida') throw new EntradaInvalida(error.message);
        throw error;
      }
    },
    aplicarVenta: (tx, plan, lineas) => {
      aplicarVentaPedido(tx, plan, lineas);
    },
    async prepararUnion(tx, tenantId, union) {
      return prepararUnionPedido(await d.depsPos(tenantId), tx, tenantId, union);
    },
    aplicarUnion: (tx, plan) => {
      aplicarUnionPedido(tx, plan);
    },
    leerRecibo: (tx, tenantId, consulta) => leerReciboPedido(tx, tenantId, referencia(tenantId, consulta)),
    async prepararAnulacion(tx, tenantId, consulta) {
      return prepararAnulacionPedido(await d.depsPos(tenantId), tx, tenantId, referencia(tenantId, consulta));
    },
    aplicarAnulacion: (tx, plan) => {
      aplicarAnulacionPedido(tx, plan);
    },
  };
}
