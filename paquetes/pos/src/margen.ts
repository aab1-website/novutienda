// Margen y utilidad de un período (solo administrador). Función pura sobre los mismos documentos que `resumirPeriodo` (fuente única
// del neto) más el costo de lo vendido que entrega el puerto del coordinador. Todo se expresa en UNA moneda, la de costo del comercio;
// nunca se suman monedas distintas sin convertir.
//
//   neto de una venta     = total si está en `ventasCreadas`, menos total si está en `ventasAnuladas` (por `anuladaEnMs`), igual que el resumen.
//   costo neto de la venta = costo si está en `ventasCreadas`, menos costo si está en `ventasAnuladas`.
//   margen                = neto convertido − costo neto;   % de margen = margen / neto convertido, a 1 decimal (0 si el neto es 0).
//
// Conversión a la moneda de costo con la cotización GUARDADA en cada venta (`venta.cotizacion`, par `<moneda de venta>/<moneda de costo>`,
// `valor` = unidades de la moneda de venta por una de la de costo): importe = redondeo al centavo entero más cercano de `total / valor`
// (`Math.round`; el núcleo no tiene otro redondeo de centavos para una división). Una venta en otra moneda y sin cotización utilizable
// NO entra al margen: se cuenta en `ventasSinConversion` y se avisa.
import { aCsv, type CeldaCsv } from './csv.js';
import { ordenarMonedas } from './lectura.js';
import type { EntradaResumenPeriodo } from './resumen-periodo.js';
import { ORDEN_MONEDAS_POR_OMISION, type VentaPos } from './tipos.js';

/** Costo de lo vendido de una venta, tal como lo entrega el puerto `costoDeOperaciones` del coordinador. */
export interface CostoVenta {
  readonly monedaCosto: string;
  /** Centavos de la moneda de costo (puede traer fracción por unidades × costo unitario: se redondea al sumar). */
  readonly costo: number;
  /** Unidades vendidas cuyo movimiento no tiene costo cargado. */
  readonly sinCosto: number;
}

export interface FilaMargen {
  /** Moneda en que se vendió. */
  readonly moneda: string;
  /** Ventas creadas en el período que entran al margen. */
  readonly ventas: number;
  /** Neto en la moneda de venta (vendido − anulado). */
  readonly neto: number;
  /** El mismo neto en la moneda de costo. */
  readonly netoConvertido: number;
  /** Costo neto en la moneda de costo. */
  readonly costo: number;
  readonly margen: number;
  /** Margen sobre el neto convertido, a 1 decimal; 0 si el neto es 0. */
  readonly porcentaje: number;
}

export interface TotalMargen {
  readonly ventas: number;
  readonly netoConvertido: number;
  readonly costo: number;
  readonly margen: number;
  readonly porcentaje: number;
}

export interface ReporteMargen {
  /** Moneda en que están el neto convertido, el costo y el margen. */
  readonly monedaCosto: string;
  readonly filas: readonly FilaMargen[];
  /** Σ de las filas. */
  readonly totales: TotalMargen;
  /** Unidades sin costo cargado en las ventas que cuentan (el margen es incompleto si > 0). */
  readonly sinCosto: number;
  /** Ventas que no entran al margen por no poder convertirse a la moneda de costo. */
  readonly ventasSinConversion: number;
  readonly avisos: readonly string[];
}

const redondear1 = (x: number): number => Math.round(x * 10) / 10;
const porcentajeDe = (margen: number, neto: number): number => (neto === 0 ? 0 : redondear1((margen / neto) * 100));
const unidadesDe = (v: VentaPos): number => v.lineas.reduce((s, l) => s + l.cantidad, 0);

/** `valor` utilizable de la cotización guardada de la venta para pasar de su moneda a `monedaCosto`, o `null`. */
function valorDeConversion(v: VentaPos, monedaCosto: string): number | null {
  const c = v.cotizacion;
  if (c === null || c.par !== `${v.moneda}/${monedaCosto}`) return null;
  return typeof c.valor === 'number' && Number.isFinite(c.valor) && c.valor > 0 ? c.valor : null;
}

export const avisoSinCosto = (n: number): string => `Margen incompleto: ${n} ${n === 1 ? 'unidad sin costo cargado' : 'unidades sin costo cargado'}.`;
export const avisoSinConversion = (n: number, monedaCosto: string): string =>
  `${n} ${n === 1 ? 'venta no entra al margen porque no tiene' : 'ventas no entran al margen porque no tienen'} una cotización guardada para pasar su moneda a ${monedaCosto}.`;

export function reporteMargen(
  entrada: Pick<EntradaResumenPeriodo, 'ventasCreadas' | 'ventasAnuladas' | 'declaradas'>,
  costos: Readonly<Record<string, CostoVenta>>,
  monedaCosto: string,
): ReporteMargen {
  // Una venta puede estar en las dos listas (vendida y anulada en el período): su neto y su costo se anulan.
  const ventas = new Map<string, { venta: VentaPos; creada: boolean; anulada: boolean }>();
  for (const v of entrada.ventasCreadas) ventas.set(v.ventaId, { venta: v, creada: true, anulada: false });
  for (const v of entrada.ventasAnuladas) {
    const previa = ventas.get(v.ventaId);
    if (previa === undefined) ventas.set(v.ventaId, { venta: v, creada: false, anulada: true });
    else ventas.set(v.ventaId, { ...previa, anulada: true });
  }

  const porMoneda = new Map<string, { ventas: number; neto: number; netoConvertido: number; costo: number }>();
  let sinCosto = 0;
  let ventasSinConversion = 0;
  for (const [ventaId, { venta: v, creada, anulada }] of ventas) {
    const signo = (creada ? 1 : 0) - (anulada ? 1 : 0);
    let convertido: number;
    if (v.moneda === monedaCosto) convertido = v.total;
    else {
      const valor = valorDeConversion(v, monedaCosto);
      if (valor === null) {
        if (signo !== 0) ventasSinConversion += 1;
        continue;
      }
      convertido = Math.round(v.total / valor);
    }
    const c = costos[ventaId];
    const costo = c === undefined ? 0 : Math.round(c.costo);
    const x = porMoneda.get(v.moneda) ?? { ventas: 0, neto: 0, netoConvertido: 0, costo: 0 };
    x.ventas += creada ? 1 : 0;
    x.neto += signo * v.total;
    x.netoConvertido += signo * convertido;
    x.costo += signo * costo;
    porMoneda.set(v.moneda, x);
    if (signo !== 0) sinCosto += c === undefined ? unidadesDe(v) : c.sinCosto;
  }

  const monedas = ordenarMonedas(porMoneda.keys(), entrada.declaradas ?? ORDEN_MONEDAS_POR_OMISION);
  const filas = monedas.map((moneda): FilaMargen => {
    const x = porMoneda.get(moneda) as { ventas: number; neto: number; netoConvertido: number; costo: number };
    const margen = x.netoConvertido - x.costo;
    return { moneda, ventas: x.ventas, neto: x.neto, netoConvertido: x.netoConvertido, costo: x.costo, margen, porcentaje: porcentajeDe(margen, x.netoConvertido) };
  });
  const suma = filas.reduce((t, f) => ({ ventas: t.ventas + f.ventas, netoConvertido: t.netoConvertido + f.netoConvertido, costo: t.costo + f.costo }), { ventas: 0, netoConvertido: 0, costo: 0 });
  const margenTotal = suma.netoConvertido - suma.costo;
  const totales: TotalMargen = { ...suma, margen: margenTotal, porcentaje: porcentajeDe(margenTotal, suma.netoConvertido) };
  const avisos = [...(sinCosto > 0 ? [avisoSinCosto(sinCosto)] : []), ...(ventasSinConversion > 0 ? [avisoSinConversion(ventasSinConversion, monedaCosto)] : [])];
  return { monedaCosto, filas, totales, sinCosto, ventasSinConversion, avisos };
}

const monto = (centavos: number): CeldaCsv => ({ centavos });

export function csvReporteMargen(r: ReporteMargen): string {
  const m = r.monedaCosto;
  return aCsv(
    ['Moneda de venta', 'Ventas', 'Neto en la moneda de venta', `Neto en ${m}`, `Costo en ${m}`, `Margen en ${m}`, '% de margen'],
    [
      ...r.filas.map((f): CeldaCsv[] => [f.moneda, f.ventas, monto(f.neto), monto(f.netoConvertido), monto(f.costo), monto(f.margen), f.porcentaje]),
      ['Total', r.totales.ventas, null, monto(r.totales.netoConvertido), monto(r.totales.costo), monto(r.totales.margen), r.totales.porcentaje],
      ...r.avisos.map((a): CeldaCsv[] => [a]),
    ],
  );
}
