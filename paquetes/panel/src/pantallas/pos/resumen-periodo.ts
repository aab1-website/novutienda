import type { CobroCredito, MovimientoCaja, ResumenPeriodoMonedaVista, ResumenPeriodoVista, TotalesTurno, VentaPos, VentasYNetoVista } from '../../api/tipos.js';
import { ordenarMonedas, sumarTotales, TOTALES_VACIOS } from './arqueo.js';

// Resumen de un período que calcula el doble del panel: la misma cuenta que `resumirPeriodo` del módulo (la prueba de
// `pruebas/pos` las compara), sin leer nada. El panel no importa el módulo, por eso se repite la cuenta aquí.

export interface AnulacionPeriodoDoble {
  readonly moneda: string;
  readonly turnoIdReembolso: string;
  readonly reembolsos: readonly { readonly medio: 'efectivo' | 'qr' | 'transferencia'; readonly monto: number }[];
  readonly creditoCancelado: number;
  readonly creadoEnMs: number;
  readonly origen?: 'whatsapp';
}

export interface EntradaResumenPeriodoDoble {
  readonly ventasCreadas: readonly VentaPos[];
  readonly ventasAnuladas: readonly VentaPos[];
  readonly anulaciones: readonly AnulacionPeriodoDoble[];
  readonly cobros: readonly CobroCredito[];
  readonly movimientos: readonly MovimientoCaja[];
  readonly truncado: boolean;
  readonly declaradas: readonly string[];
}

type Medio = 'efectivo' | 'qr' | 'transferencia' | 'credito';
const delta = (medio: Medio, monto: number): Partial<Record<Medio, number>> => ({ [medio]: monto });

interface Acum {
  cantidad: number; bruto: number; total: number; conDescuento: number; anuladoN: number; anuladoMonto: number; luegoN: number; luegoMonto: number;
  cobrosN: number; cobrosMonto: number; ingN: number; ingMonto: number; egrN: number; egrMonto: number;
  ingTipos: Record<string, { nombre: string; cantidad: number; monto: number }>; egrTipos: Record<string, { nombre: string; cantidad: number; monto: number }>;
  depN: number; depMonto: number; depAnuladosN: number; depAnuladosMonto: number;
}
const vacio = (): Acum => ({
  cantidad: 0, bruto: 0, total: 0, conDescuento: 0, anuladoN: 0, anuladoMonto: 0, luegoN: 0, luegoMonto: 0, cobrosN: 0, cobrosMonto: 0, ingN: 0, ingMonto: 0, egrN: 0, egrMonto: 0,
  ingTipos: {}, egrTipos: {}, depN: 0, depMonto: 0, depAnuladosN: 0, depAnuladosMonto: 0,
});

/** Mismo criterio que `sumarPorTipo` del módulo: los movimientos anteriores al catálogo van a «Sin tipo». */
export function sumarPorTipoDoble(acc: Record<string, { nombre: string; cantidad: number; monto: number }>, m: { categoriaId?: string | undefined; categoriaNombre?: string | undefined; monto: number }): void {
  const id = m.categoriaId ?? 'sin-tipo';
  const x = (acc[id] ??= { nombre: '', cantidad: 0, monto: 0 });
  x.nombre = m.categoriaId === undefined ? 'Sin tipo' : (m.categoriaNombre ?? m.categoriaId);
  x.cantidad += 1;
  x.monto += m.monto;
}

type Agrupado = Record<string, Record<string, { ventas: number; total: number; anulado: number }>>;
function sumarGrupo(g: Agrupado, clave: string, moneda: string, d: { ventas?: number; total?: number; anulado?: number }): void {
  const x = ((g[clave] ??= {})[moneda] ??= { ventas: 0, total: 0, anulado: 0 });
  x.ventas += d.ventas ?? 0;
  x.total += d.total ?? 0;
  x.anulado += d.anulado ?? 0;
}
const aVentasYNeto = (g: Agrupado): Record<string, Record<string, VentasYNetoVista>> =>
  Object.fromEntries(Object.entries(g).map(([k, pm]) => [k, Object.fromEntries(Object.entries(pm).map(([m, x]) => [m, { ventas: x.ventas, neto: x.total - x.anulado }]))]));

export function resumirPeriodoDoble(e: EntradaResumenPeriodoDoble): ResumenPeriodoVista['resumen'] {
  const acc: Record<string, Acum> = {};
  const de = (m: string): Acum => (acc[m] ??= vacio());
  const cajas: Agrupado = {};
  const cajeros: Agrupado = {};
  let t: TotalesTurno = {};
  // WhatsApp cuenta como venta, pero no es dinero de ninguna caja: se suma aparte.
  let w: TotalesTurno = {};
  const sumar = (moneda: string, d: Partial<Record<Medio | 'ingresos' | 'egresos', number>>, origen?: string): void => {
    if (origen === 'whatsapp') w = sumarTotales(w, moneda, d);
    else t = sumarTotales(t, moneda, d);
  };

  for (const v of e.ventasCreadas) {
    const a = de(v.moneda);
    a.cantidad += 1;
    a.bruto += v.subtotal;
    a.total += v.total;
    if ((v.descuento?.monto ?? 0) > 0) a.conDescuento += 1;
    if (v.estado === 'anulada') {
      a.luegoN += 1;
      a.luegoMonto += v.total;
    }
    sumarGrupo(cajas, v.cajaId, v.moneda, { ventas: 1, total: v.total });
    sumarGrupo(cajeros, v.cajeroUid, v.moneda, { ventas: 1, total: v.total });
    for (const p of v.pagos) sumar(v.moneda, delta(p.medio, p.monto - (p.cambio ?? 0)), v.origen);
  }
  for (const v of e.ventasAnuladas) {
    const a = de(v.moneda);
    a.anuladoN += 1;
    a.anuladoMonto += v.total;
    sumarGrupo(cajas, v.cajaId, v.moneda, { anulado: v.total });
    sumarGrupo(cajeros, v.cajeroUid, v.moneda, { anulado: v.total });
  }
  for (const c of e.cobros) {
    const a = de(c.moneda);
    a.cobrosN += 1;
    a.cobrosMonto += c.monto;
    sumar(c.moneda, delta(c.medio, c.monto));
  }
  for (const m of [...e.movimientos].sort((x, y) => x.creadoEnMs - y.creadoEnMs)) {
    const a = de(m.moneda);
    if (m.tipo === 'ingreso') {
      a.ingN += 1;
      a.ingMonto += m.monto;
      sumarPorTipoDoble(a.ingTipos, m);
      sumar(m.moneda, { ingresos: m.monto });
    } else {
      a.egrN += 1;
      a.egrMonto += m.monto;
      sumarPorTipoDoble(a.egrTipos, m);
      if (m.categoriaId === 'deposito-banco') {
        a.depN += 1;
        a.depMonto += m.monto;
        if (m.anulacion !== undefined) {
          a.depAnuladosN += 1;
          a.depAnuladosMonto += m.monto;
        }
      }
      sumar(m.moneda, { egresos: m.monto });
    }
  }
  for (const a of e.anulaciones) {
    de(a.moneda);
    for (const r of a.reembolsos) if (r.monto > 0) sumar(a.moneda, delta(r.medio, -r.monto), a.origen);
    if (a.creditoCancelado > 0) sumar(a.moneda, { credito: -a.creditoCancelado }, a.origen);
  }

  const monedas = ordenarMonedas(Object.keys(acc), e.declaradas);
  const porMoneda: Record<string, ResumenPeriodoMonedaVista> = {};
  for (const m of monedas) {
    const a = de(m);
    const x = t[m] ?? TOTALES_VACIOS;
    const wa = w[m];
    porMoneda[m] = {
      vendido: { cantidad: a.cantidad, bruto: a.bruto, descuentos: { cantidad: a.conDescuento, monto: a.bruto - a.total }, total: a.total },
      anulado: { cantidad: a.anuladoN, monto: a.anuladoMonto },
      neto: a.total - a.anuladoMonto,
      luegoAnuladas: { cantidad: a.luegoN, monto: a.luegoMonto },
      cobradoPorMedio: { efectivo: x.efectivo, qr: x.qr, transferencia: x.transferencia, credito: x.credito },
      ...(wa !== undefined ? { whatsapp: { efectivo: wa.efectivo, qr: wa.qr, transferencia: wa.transferencia } } : {}),
      cobrosCredito: { cantidad: a.cobrosN, monto: a.cobrosMonto },
      ingresos: { cantidad: a.ingN, monto: a.ingMonto, porTipo: a.ingTipos },
      egresos: { cantidad: a.egrN, monto: a.egrMonto, porTipo: a.egrTipos },
      depositos: { cantidad: a.depN, monto: a.depMonto, luegoAnulados: { cantidad: a.depAnuladosN, monto: a.depAnuladosMonto }, neto: a.depMonto - a.depAnuladosMonto },
    };
  }
  return { monedas, porMoneda, porCaja: aVentasYNeto(cajas), porCajero: aVentasYNeto(cajeros), truncado: e.truncado };
}
