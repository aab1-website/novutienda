// PR-9: valorización «al momento» a costo vigente (solo adm) y a precio de lista por mercado, por moneda y sin convertir (D4).
import { describe, expect, it } from 'vitest';
import { valorizarInventario, type EntradaValorizacion, type MercadoValorizacion, type ProductoValorizable } from './api.js';

const bo: MercadoValorizacion = { id: 'bo', nombre: 'Bolivia', moneda: 'BOB', sinCotizacion: false, precioLista: (b) => b * 7 };
const ar: MercadoValorizacion = { id: 'ar', nombre: 'Argentina', moneda: 'ARS', sinCotizacion: true, precioLista: () => 1 };
const prod = (p: Partial<ProductoValorizable> & Pick<ProductoValorizable, 'productoId' | 'stockTotal'>): ProductoValorizable => ({ nombre: p.productoId, precioBase: { bo: 1000, ar: 1000 }, existencias: { tienda: p.stockTotal }, ...p });
const base: EntradaValorizacion = { productos: [], mercados: [bo, ar], conCostos: true, monedaCosto: 'USD', ubicacionesOcultas: [], ocultarTotales: false };

describe('valorizarInventario', () => {
  const productos = [
    prod({ productoId: 'a', stockTotal: 3, costoCentavos: 400, existencias: { tienda: 2, 'deposito-1': 1 } }),
    prod({ productoId: 'b', stockTotal: 2, precioBase: {} }), // sin costo y sin precio
  ];

  it('suma el valor a costo y a precio de lista por mercado; un mercado sin cotización no se valora y se avisa', () => {
    const r = valorizarInventario({ ...base, productos });
    expect(r.totalCosto).toEqual({ moneda: 'USD', centavos: 1200 });
    expect(r.sinCosto).toBe(1);
    expect(r.totalesPorMercado).toEqual([
      { mercadoId: 'bo', nombre: 'Bolivia', moneda: 'BOB', centavos: 21000 },
      { mercadoId: 'ar', nombre: 'Argentina', moneda: 'ARS', centavos: null },
    ]);
    expect(r.sinPrecio).toEqual({ bo: 1 });
    expect(r.sinCotizacion).toEqual(['ar']);
    expect(r.filas.find((f) => f.productoId === 'a')?.precios['bo']).toEqual({ precioCentavos: 7000, valorCentavos: 21000 });
    expect(r.filas.find((f) => f.productoId === 'b')?.precios['bo']).toEqual({ precioCentavos: null, valorCentavos: null });
  });

  it('el supervisor no recibe costos: ni el campo ni los totales', () => {
    const r = valorizarInventario({ ...base, conCostos: false, productos });
    expect(r).not.toHaveProperty('totalCosto');
    expect(r).not.toHaveProperty('sinCosto');
    expect(r.filas[0]).not.toHaveProperty('costoUnitCentavos');
    expect(r.filas[0]).not.toHaveProperty('valorCostoCentavos');
  });

  it('un almacén en conteo sale null en TODAS las filas, tenga o no documento de existencia', () => {
    const r = valorizarInventario({ ...base, conCostos: false, productos, ocultarTotales: true, ubicacionesOcultas: ['deposito-2'] });
    for (const f of r.filas) expect(f.porAlmacen['deposito-2']).toBeNull();
    expect(r.filas.map((f) => Object.keys(f.porAlmacen).includes('deposito-2'))).toEqual([true, true]);
  });

  it('con un conteo abierto (no adm): stock y valores en null, y el almacén en conteo en null', () => {
    const r = valorizarInventario({ ...base, conCostos: false, productos, ocultarTotales: true, ubicacionesOcultas: ['deposito-1'] });
    const a = r.filas.find((f) => f.productoId === 'a');
    expect(a?.stockTotal).toBeNull();
    expect(a?.porAlmacen).toEqual({ tienda: 2, 'deposito-1': null });
    expect(a?.precios['bo']?.valorCentavos).toBeNull();
    expect(r.totalesPorMercado.every((t) => t.centavos === null)).toBe(true);
  });
});
