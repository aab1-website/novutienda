import type { EstadoGarantiaVista, EstadoPedidoVista, ReporteInventarioVista, SubtipoOperacionVista } from '../../api/tipos.js';
import { formatearMonto } from '../../util/dinero.js';
import { fechaHoraLocal } from '../../util/rango.js';
import { nombreAlmacen, nombreTipo } from './nombres.js';

/**
 * Tablas de los reportes de Inventarios para el CSV y el Excel: por reporte, `encabezados` y `filas` con las celdas en palabras de
 * la usuaria. Montos con `formatearMonto` (cada uno en su moneda, sin convertir), cantidades como número y fechas con `fechaHoraLocal`.
 * Lo que el servidor no entrega (costos para `sup`, saldos de un almacén en conteo) no aparece o sale como «Oculto».
 */
export type CeldaReporte = string | number;
export interface TablaReporte {
  readonly encabezados: readonly string[];
  readonly filas: readonly (readonly CeldaReporte[])[];
}

export const TEXTO_OCULTO = 'Oculto';
const SIN_COSTO = 'Sin costo';
/** Celda de monto de un pedido con recibo: su importe está en las ventas. */
export const CON_RECIBO = 'Con recibo';
const oculto = (v: number | null): CeldaReporte => (v === null ? TEXTO_OCULTO : v);
const monto = (centavos: number | null | undefined, moneda: string): CeldaReporte => (centavos === null || centavos === undefined ? '' : formatearMonto(centavos, moneda));
const fecha = (ms: number | null): string => (ms === null ? '' : fechaHoraLocal(ms));

export const NOMBRE_SUBTIPO: Readonly<Record<SubtipoOperacionVista, string>> = {
  ingreso: 'Ingresos de mercadería', traspaso: 'Traspasos', ajuste: 'Ajustes', merma: 'Mermas', conteo: 'Diferencias de conteo',
};
export const NOMBRE_ESTADO_PEDIDO: Readonly<Record<EstadoPedidoVista, string>> = { confirmado: 'Confirmado', anulado: 'Anulado', rechazado: 'Rechazado por falta de existencia' };
export const NOMBRE_ESTADO_GARANTIA: Readonly<Record<EstadoGarantiaVista, string>> = { vigente: 'Vigente', 'por vencer': 'Por vencer', vencida: 'Vencida' };

/** «tipo:id» de una referencia a «Venta v-12»; sin referencia, vacío. */
export function referenciaLegible(r: string | undefined): string {
  if (r === undefined || r === '') return '';
  const [tipo = '', ...id] = r.split(':');
  return `${nombreTipo(tipo)} ${id.join(':')}`.trim();
}

export function tablaReporteInventario(v: ReporteInventarioVista): TablaReporte {
  switch (v.tipo) {
    case 'kardex': {
      const conCosto = v.ubicaciones.some((u) => u.lineas.some((l) => l.costoUnitCentavos !== undefined));
      const AVISO = 'El saldo guardado no coincide con el calculado';
      return {
        encabezados: ['Almacén', 'Fecha', 'Operación', 'Referencia', 'Movimiento', 'Saldo del almacén', ...(conCosto ? [`Costo unitario (${v.monedaCosto})`] : []), 'Saldo inicial del almacén', 'Saldo final del almacén', 'Aviso'],
        // Cada almacén sale siempre: con sus movimientos o, si no tuvo, con una fila de saldos (un almacén en conteo sale con saldos «Oculto»).
        filas: v.ubicaciones.flatMap((u) => {
          const cierre = [oculto(u.saldoInicial), oculto(u.saldoFinal), u.coincide === false ? AVISO : ''];
          if (u.lineas.length === 0) return [[nombreAlmacen(u.ubicacionId), '', 'Sin movimientos en el período', '', '', '', ...(conCosto ? [''] : []), ...cierre]];
          return u.lineas.map((l) => [
            nombreAlmacen(u.ubicacionId), fecha(l.fechaMs), nombreTipo(l.tipo), referenciaLegible(l.referencia), l.delta, oculto(l.saldo),
            ...(conCosto ? [monto(l.costoUnitCentavos, v.monedaCosto)] : []), ...cierre,
          ]);
        }),
      };
    }
    case 'valorizacion': {
      const almacenes = [...new Set(v.filas.flatMap((f) => Object.keys(f.porAlmacen)))].sort();
      const conCosto = v.filas.some((f) => f.valorCostoCentavos !== undefined);
      const mercados = v.totalesPorMercado;
      return {
        encabezados: [
          'Producto', 'Código', 'Existencia total', ...almacenes.map(nombreAlmacen),
          ...(conCosto ? ['Costo unitario', 'Valor a costo'] : []),
          ...mercados.flatMap((m) => [`Precio de lista (${m.nombre}, ${m.moneda})`, `Valor a precio de lista (${m.nombre}, ${m.moneda})`]),
        ],
        filas: v.filas.map((f) => [
          f.nombre, f.sku ?? '', oculto(f.stockTotal), ...almacenes.map((a) => (a in f.porAlmacen ? oculto(f.porAlmacen[a] ?? null) : '')),
          // Sin costo, el valor a costo tampoco existe: se dice «Sin costo», no «Oculto» (que es solo la existencia en conteo).
          ...(conCosto ? (f.costoUnitCentavos === undefined || f.costoUnitCentavos === null
            ? [SIN_COSTO, SIN_COSTO]
            : [monto(f.costoUnitCentavos, v.totalCosto?.moneda ?? ''), f.valorCostoCentavos === null || f.valorCostoCentavos === undefined ? TEXTO_OCULTO : monto(f.valorCostoCentavos, v.totalCosto?.moneda ?? '')]) : []),
          ...mercados.flatMap((m) => {
            const p = f.precios[m.mercadoId];
            return [p?.precioCentavos == null ? 'Sin precio' : monto(p.precioCentavos, m.moneda), p?.valorCentavos == null ? (f.stockTotal === null ? TEXTO_OCULTO : '') : monto(p.valorCentavos, m.moneda)];
          }),
        ]),
      };
    }
    case 'rotacion':
      return {
        encabezados: ['Producto', 'Código', 'Unidades vendidas', `Monto a precio de lista de hoy (${v.monedaLista})`, 'Existencia', 'Venta diaria promedio', 'Días que alcanza la existencia'],
        filas: v.filas.map((f) => [
          f.nombre, f.sku ?? '', f.unidades, monto(f.montoCentavos, v.monedaLista), oculto(f.stock), Math.round(f.ventaDiaria * 100) / 100,
          f.coberturaDias === null ? '' : Math.round(f.coberturaDias * 10) / 10,
        ]),
      };
    case 'sin-movimiento':
      return {
        encabezados: ['Producto', 'Código', 'Existencia', 'Último movimiento', 'Días sin movimiento'],
        filas: (v.filas ?? []).map((f) => [f.nombre, f.sku ?? '', f.stock, f.ultimoMovimientoMs === null ? 'Nunca tuvo' : fecha(f.ultimoMovimientoMs), f.diasSinMovimiento ?? '']),
      };
    case 'quiebres':
      return {
        encabezados: ['Producto', 'Se agotó el', 'Lo agotó', 'Referencia', 'Se repuso el', '¿Sigue agotado?'],
        filas: (v.quiebres ?? []).map((q) => [q.nombre, fecha(q.agotadoEnMs), nombreTipo(q.causaTipo), referenciaLegible(q.causaReferencia), q.repuestoEnMs === null ? 'No se repuso en el período' : fecha(q.repuestoEnMs), q.sigueAgotado ? 'Sí' : 'No']),
      };
    case 'operaciones': {
      const conCosto = v.filas.some((f) => f.valorCostoCentavos !== undefined);
      const moneda = v.totales.valorNeto?.moneda ?? '';
      return {
        encabezados: ['Fecha', 'Producto', 'Almacén', 'Cantidad', ...(conCosto ? ['Valor a costo'] : []), 'Código de la operación'],
        filas: v.filas.map((f) => [fecha(f.fechaMs), f.nombre, nombreAlmacen(f.ubicacionId), f.delta, ...(conCosto ? [f.valorCostoCentavos === null ? 'Sin costo' : monto(f.valorCostoCentavos, moneda)] : []), f.operacionId]),
      };
    }
    case 'pedidos':
      return {
        encabezados: ['Pedido', 'Fecha', 'Estado', 'Unidades', 'Monto a precio de lista'],
        filas: v.filas.map((f) => [f.pedidoId, fecha(f.fechaMs), NOMBRE_ESTADO_PEDIDO[f.estado], f.unidades, f.montoCentavos === null || f.moneda === null ? ((f.conVenta ?? 0) > 0 ? CON_RECIBO : '') : `${formatearMonto(f.montoCentavos, f.moneda)}${f.parcial ? ' (parcial)' : ''}`]),
      };
    case 'garantias':
      return {
        encabezados: ['Producto', 'Serie', 'Venta o pedido', 'Garantía hasta', 'Estado', 'Días que faltan'],
        filas: v.filas.map((f) => [f.nombre, f.serie, referenciaLegible(f.ventaRef), f.garantiaHasta, NOMBRE_ESTADO_GARANTIA[f.estado], f.diasRestantes]),
      };
  }
}
