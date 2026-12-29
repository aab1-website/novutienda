// Entorno de las pruebas de proformas: la base serializable de integración y los puertos REALES del coordinador (inventarios y caja).
// Todos los datos son ficticios.
import type { CuentaCobro, DepsProformas, PedidoProforma } from '@novutienda/proformas';
import { rutaCuentas } from '@novutienda/proformas';
import { catalogoParaProformas, negocioParaProformas } from '../../plataforma/coordinador/index.js';
import { entornoListo, T, UUID, type Entorno } from '../integracion/entorno.js';

export const CUENTAS: readonly CuentaCobro[] = [
  { id: 'cta-bob', titular: 'Titular Ficticio Uno', banco: 'Banco de Prueba', numero: '0000-1111-2222', moneda: 'BOB', activa: true },
  { id: 'cta-ars', titular: 'Titular Ficticio Dos', banco: 'Banco Inventado', numero: 'alias.de.prueba', moneda: 'ARS', activa: true },
  { id: 'cta-usd', titular: 'Titular Ficticio Cuatro', banco: 'Banco Dolarizado', numero: '5555-6666', moneda: 'USD', activa: true },
  { id: 'cta-baja', titular: 'Titular Ficticio Tres', banco: 'Banco Cerrado', numero: '9999-0000', moneda: 'BOB', activa: false },
];

export interface EntornoProformas {
  readonly e: Entorno;
  readonly deps: DepsProformas;
}

export const depsDe = (e: Entorno): DepsProformas => ({
  db: e.db, catalogo: catalogoParaProformas, negocio: negocioParaProformas, comercial: e.deps.comercial, redondeo: e.deps.redondeo, ahora: () => e.reloj.ahora,
});

export async function listo(): Promise<EntornoProformas> {
  const e = await entornoListo();
  e.db.poner(rutaCuentas(T), { cuentas: CUENTAS });
  return { e, deps: depsDe(e) };
}

export function topes(e: Entorno, sup: number, adm = 10_000): void {
  e.db.poner(`tenants/${T}/pos_config/main`, {
    config: {
      negocio: { nombre: 'Comercio Ficticio', direccion: 'Calle Inventada 123', telefono: '70000000', nit: '1234567' },
      colores: { primario: '#1f4e79', secundario: '#f2f2f2' }, mediosHabilitados: ['efectivo'], monedaPorDefecto: 'BOB',
      topesDescuentoBp: { caj: 500, sup, adm }, textoRecibo: '', serieRecibo: 'A',
    },
  });
}

/** 2 lápices (70,00 Bs) + 1 celular (700,00 Bs) = 840,00 Bs. */
export const pedido = (n: number, extra: Partial<PedidoProforma> = {}): PedidoProforma => ({
  requestId: UUID(n), moneda: 'BOB', lineas: [{ productoId: 'lapiz', cantidad: 2 }, { productoId: 'celular', cantidad: 1, unidad: 'Pieza' }],
  validezDias: 7, cuentaId: 'cta-bob',
  cliente: { nombre: 'Cliente Ficticio', telefono: '70000001', correo: 'cliente@ejemplo.test' },
  ejecutivo: { nombre: 'Ejecutiva Ficticia', celular: '70000002', correo: 'ventas@ejemplo.test' },
  ...extra,
});
