// D1: el conector de NovuChat (`POST /api/novuchat/v1/pedidos/confirmar`) valoriza el pedido con la política de redondeo
// EFECTIVA del tenant, la misma del catálogo: la de su configuración comercial con la sobrescritura `config/redondeo`.
// Se ejercen el manejador real y el lector real del redondeo sobre el doble de Firestore del módulo.
import { beforeEach, describe, expect, it } from 'vitest';
import { comercialLegado } from '@novutienda/nucleo';
import { calcularFirma } from '@novutienda/nucleo/servidor';
import type { Entorno as EntornoServidor } from '../../plataforma/funciones/servidor/entorno.js';
import { manejarPedido, type ConfigNovuchat } from '../../plataforma/funciones/servidor/http/novuchat.js';
import { lectorRedondeoDe } from '../../plataforma/funciones/servidor/redondeo.js';
import type { DobleDb } from './doble-db.js';
import { altaProducto, cargar, doc, nuevoEntorno, producto, T } from './entorno.js';

const AHORA = Date.parse('2026-11-04T12:00:00.000Z');
const SECRETO = 'secreto-ficticio-de-pedidos';
let db: DobleDb;

beforeEach(async () => {
  db = await nuevoEntorno();
  db.poner(`tenants/${T}/cotizaciones/BO`, { cotizacionId: 'BO-2026-11-04-7', valor: 7, fecha: '2026-11-04', fuente: 'BCB' });
  await altaProducto(db, producto('goma', { precioUSD: { bo: 1005, ar: 1100 } })); // 10,05 USD × 7 = 70,35 BOB
  await cargar(db, 'goma', 'tienda', 5);
});

async function confirmar(pedidoId: string): Promise<number> {
  const derivada = comercialLegado({ zonaHoraria: 'America/La_Paz', monedas: ['BOB', 'USD', 'ARS'] });
  if (!derivada.ok) throw new Error(derivada.error);
  const comercialDelTenant = (): Promise<typeof derivada.valor> => Promise.resolve(derivada.valor);
  // El tenant de referencia no declara `firmaPedidos` (firma heredada: el maestro).
  const firestore = { doc: () => ({ get: () => Promise.resolve({ data: () => undefined }) }) };
  const entorno = { firestore, db, ahora: () => AHORA, comercialDelTenant, redondeoDelTenant: lectorRedondeoDe(db, () => AHORA, comercialDelTenant) } as unknown as EntornoServidor;
  const cfg = { secretoPedidos: SECRETO } as ConfigNovuchat;
  const cuerpo = JSON.stringify({ pedidoId, items: [{ productoId: 'goma', cantidad: 2 }], confirmadoEn: '2026-11-04T12:00:00Z' });
  const marca = String(AHORA);
  const r = await manejarPedido(
    entorno,
    { metodo: 'POST', ruta: '/api/novuchat/v1/pedidos/confirmar', url: '/api/novuchat/v1/pedidos/confirmar', consulta: {}, cabeceras: { 'x-marca-tiempo': marca, 'x-firma': calcularFirma(SECRETO, marca, cuerpo) }, cuerpoCrudo: cuerpo, cuerpo: JSON.parse(cuerpo), origen: '203.0.113.9' },
    cfg,
    T,
    () => Promise.resolve(true),
  );
  return r.status;
}

describe('pedido de NovuChat: valor a precio de lista con el redondeo efectivo', () => {
  it('con `config/redondeo` sobrescrito usa esa regla, no la de la configuración comercial', async () => {
    db.poner(`tenants/${T}/config/redondeo`, { BOB: { tipo: 'multiplo', multiplo: 5, modo: 'arriba' }, ARS: { tipo: 'multiplo', multiplo: 100, modo: 'cercano' } });
    expect(await confirmar('pc1')).toBe(200);
    // 70,35 → múltiplo de 5 hacia arriba = 75,00 por unidad
    expect(doc(db, 'operaciones', 'nc-pc1')?.['valorLista']).toMatchObject({ estado: 'completo', moneda: 'BOB', fuenteRedondeo: 'efectiva', lineas: [{ productoId: 'goma', cantidad: 2, precioUnitCentavos: 7500 }], totalCentavos: 15000 });
  });

  it('sin sobrescritura rige la regla de la configuración comercial', async () => {
    expect(await confirmar('pc2')).toBe(200);
    // 70,35 BOB con la regla de la configuración (BOB en enteros) = 70,00 por unidad
    expect(doc(db, 'operaciones', 'nc-pc2')?.['valorLista']).toMatchObject({ fuenteRedondeo: 'efectiva', lineas: [{ precioUnitCentavos: 7000 }], totalCentavos: 14000 });
  });
});
