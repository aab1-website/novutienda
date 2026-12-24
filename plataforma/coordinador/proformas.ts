// Cableado de Proformas (en pantalla, «Cotizaciones») con Inventarios y la caja. Los dos puertos SOLO LEEN: una cotización no puede
// mover existencias, ventas ni caja.
import type { TransaccionIdentidad } from '@novutienda/nucleo';
import { leerProducto, precioEnMercado } from '@novutienda/inventarios';
import { leerConfigPos } from '@novutienda/pos';
import type { PuertoCatalogoProformas, PuertoNegocioProformas, SoloLectura } from '@novutienda/proformas';
import { centavosADolares } from './producto-inventarios.js';

/** `leerConfigPos` pide la transacción completa: se le entrega una que lee de verdad y que lanza ante cualquier escritura. */
function transaccionDeLectura(tx: SoloLectura): TransaccionIdentidad {
  const prohibido = (): never => {
    throw new Error('Proformas solo lee la configuración de la caja');
  };
  return { get: (ruta) => tx.get(ruta), set: prohibido, create: prohibido, delete: prohibido, nuevoId: prohibido, marcaTiempoServidor: prohibido };
}

export const catalogoParaProformas: PuertoCatalogoProformas = {
  async leerProducto(tx, tenantId, productoId, comercial) {
    const p = await leerProducto(tx, tenantId, productoId, comercial);
    if (p === undefined) return null;
    const preciosBase: Record<string, number> = {};
    for (const m of comercial.mercados) {
      const centavos = precioEnMercado(p, m.id);
      if (centavos !== null) preciosBase[m.id] = centavosADolares(centavos);
    }
    return { nombre: p.nombre, ...(p.sku !== undefined ? { codigo: p.sku } : {}), activo: p.activo, ...(p.stockTotal !== undefined ? { existencias: p.stockTotal } : {}), preciosBase };
  },
};

export const negocioParaProformas: PuertoNegocioProformas = {
  async leer(tx, tenantId, comercial) {
    const c = await leerConfigPos(transaccionDeLectura(tx), tenantId, comercial);
    return { negocio: c.negocio, topesDescuentoBp: c.topesDescuentoBp };
  },
};
