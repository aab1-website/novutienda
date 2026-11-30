// Puertos del coordinador para los reportes de pos (PR-8 y PR-10 de S2): categoría y marca vigentes, y costo de lo vendido
// por venta desde los movimientos de su operación (en la moneda de costo del comercio), sobre una venta real en memoria.
import { confirmarVenta, abrirTurno } from '@novutienda/pos';
import { describe, expect, it } from 'vitest';
import { crearPuertoReportesPos, MAX_IDS_REPORTE, type FirestoreReportes } from '../../plataforma/coordinador/reportes-pos.js';
import { T, UUID, altaProducto, caj, cargarStock, entornoListo, producto, type Entorno } from './entorno.js';

/** Adaptador del doble de base a la forma mínima del puerto. */
function comoFirestore(e: Entorno): FirestoreReportes {
  return {
    doc: (ruta) => ({ get: async () => { const d = e.db.dato(ruta) as Record<string, unknown> | undefined; return { exists: d !== undefined, data: () => d }; } }),
    collection: (ruta) => ({
      where: (campo, _op, valores) => ({ get: async () => ({ docs: e.db.coleccion(ruta).filter((x) => valores.includes(x.datos[campo] as string)).map((x) => ({ data: () => x.datos })) }) }),
    }),
  };
}

describe('puertos de reportes de pos', () => {
  it('categoría y marca vigentes; costo de lo vendido y unidades sin costo', async () => {
    const e = await entornoListo();
    await altaProducto(e, T, producto('cable', { nombre: 'Cable', categoria: 'accesorios', marca: 'Marca X', costoUSD: 250 }));
    await cargarStock(e, T, 'cable', 'tienda', 5);
    await abrirTurno(e.deps, T, caj, UUID(900), { BOB: 0 });
    const venta = UUID(1);
    await confirmarVenta(e.deps, T, caj, venta, { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable', cantidad: 2 }, { productoId: 'lapiz', cantidad: 1 }] }, [{ medio: 'efectivo', moneda: 'BOB', monto: 21_000 }]);
    const puerto = crearPuertoReportesPos(comoFirestore(e), async () => 'USD');

    expect(await puerto.datosReporteProductos(T, ['cable', 'lapiz', 'no-existe', '../raro'])).toEqual({
      cable: { categoria: 'accesorios', marca: 'Marca X' },
      lapiz: { categoria: 'general', marca: null },
    });
    const costo = await puerto.costoDeOperaciones(T, [venta, UUID(2)]);
    // El cable tiene costo cargado (2 × 250 centavos); el lápiz no (1 unidad sin costo).
    expect(costo[venta]).toEqual({ monedaCosto: 'USD', costo: 500, sinCosto: 1 });
    expect(costo[UUID(2)]).toEqual({ monedaCosto: 'USD', costo: 0, sinCosto: 0 });
  });

  it('rechaza más ids de los permitidos', async () => {
    const puerto = crearPuertoReportesPos({ doc: () => ({ get: async () => ({ exists: false, data: () => undefined }) }), collection: () => ({ where: () => ({ get: async () => ({ docs: [] }) }) }) }, async () => 'USD');
    await expect(puerto.datosReporteProductos(T, Array.from({ length: MAX_IDS_REPORTE + 1 }, (_, i) => `p${i}`))).rejects.toThrow(RangeError);
  });
});
