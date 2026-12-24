// Garantía central del módulo: una cotización NO mueve existencias, no reserva, no crea ventas ni movimientos de caja y no emite eventos.
// Se compara la base COMPLETA antes y después, no una lista de colecciones conocidas.
import { emitirProforma, calcular, leerOpciones, leerProforma, type PedidoProforma } from '@novutienda/proformas';
import { abrirTurno } from '@novutienda/pos';
import { describe, expect, it } from 'vitest';
import { listo, pedido, type EntornoProformas } from '../proformas/ayudas.js';
import { sup, T, UUID } from './entorno.js';
import { catalogoParaProformas, negocioParaProformas } from '../../plataforma/coordinador/index.js';

const foto = (x: EntornoProformas): Map<string, string> => new Map([...x.e.db.docs].map(([r, d]) => [r, JSON.stringify([d.version, d.datos])]));
const cambios = (antes: Map<string, string>, despues: Map<string, string>): string[] =>
  [...new Set([...antes.keys(), ...despues.keys()])].filter((r) => antes.get(r) !== despues.get(r)).map((r) => r.replace(`tenants/${T}/`, '').replace(/^auditoria\/.*/, 'auditoria/*')).sort();

async function emitir(x: EntornoProformas, p: PedidoProforma): Promise<string[]> {
  const antes = foto(x);
  await emitirProforma(x.deps, T, sup, p);
  return cambios(antes, foto(x));
}

describe('una cotización no afecta al inventario, a las ventas ni a la caja', () => {
  it('emitir solo escribe la cotización, su correlativo y la auditoría', async () => {
    const x = await listo();
    expect(await emitir(x, pedido(1))).toEqual(['auditoria/*', `proformas/${UUID(1)}`, 'proformas_config/contador']);
  });
  it('igual con un turno de caja abierto y con todas las unidades que hay', async () => {
    const x = await listo();
    await abrirTurno(x.e.deps, T, sup, UUID(900), { BOB: 10_000 });
    const p = pedido(2, { lineas: [{ productoId: 'lapiz', cantidad: 15 }, { productoId: 'celular', cantidad: 3 }], envio: 1000, descuento: { tipo: 'monto', monto: 100 } });
    expect(await emitir(x, p)).toEqual(['auditoria/*', `proformas/${UUID(2)}`, 'proformas_config/contador']);
  });
  it('reintentar, calcular, leer y los rechazos no escriben nada', async () => {
    const x = await listo();
    await emitirProforma(x.deps, T, sup, pedido(1));
    const antes = foto(x);
    await emitirProforma(x.deps, T, sup, pedido(1));
    await leerOpciones(x.deps, T, sup);
    await calcular(x.deps, T, sup, { moneda: 'BOB', lineas: [{ productoId: 'lapiz', cantidad: 3 }] });
    await leerProforma(x.deps, T, sup, UUID(1));
    await expect(emitirProforma(x.deps, T, sup, pedido(3, { cuentaId: 'nada' }))).rejects.toThrow();
    await expect(emitirProforma(x.deps, T, sup, pedido(4, { lineas: [{ productoId: 'celular', cantidad: 4 }] }))).rejects.toMatchObject({ codigo: 'sin-existencias' });
    await expect(emitirProforma(x.deps, T, sup, pedido(1, { validezDias: 9 }))).rejects.toThrow();
    expect(cambios(antes, foto(x))).toEqual([]);
  });
  it('los puertos reciben la transacción sin poder escribir con ella', async () => {
    const x = await listo();
    const usados = new Set<string>();
    await x.e.db.runTransaction(async (tx) => {
      const espia = new Proxy(tx, { get: (o, k) => { usados.add(String(k)); return Reflect.get(o, k) as unknown; } });
      await catalogoParaProformas.leerProducto(espia, T, 'lapiz', x.deps.comercial);
      await negocioParaProformas.leer(espia, T, x.deps.comercial);
    });
    expect([...usados]).toEqual(['get']);
  });
});
