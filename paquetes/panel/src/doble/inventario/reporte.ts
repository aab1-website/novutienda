// Doble de `inventarios.reporte`: la forma de cada reporte del servidor (`paquetes/inventarios/src/reportes.ts`) armada con el estado en
// memoria. El panel no puede importar ese módulo, así que aquí va una versión compacta: lo importante es la FORMA y que respete los
// mismos ocultamientos (costos solo `adm`; saldos y stock `null` con un conteo abierto). No guarda pedidos de WhatsApp ni cotizaciones:
// el reporte de pedidos sale vacío y la valorización usa el precio base de cada mercado sin tipo de cambio.
import type { ReporteInventarioVista } from '../../api/tipos.js';
import { claveDePrecio } from '@novutienda/nucleo';
import { conteosAbiertosDoble, exigirRol, fallo, fechaLaPaz, marcaDoble, puedeVerExistencias, type Contexto } from '../estado.js';

const DIA_MS = 86_400_000;
const ms = (iso: string): number => Date.parse(iso);

export function reporteDoble(c: Contexto, d: Record<string, unknown>): ReporteInventarioVista {
  exigirRol(c, ['sup', 'adm']);
  const desde = Date.parse(String(d['desde']));
  const hasta = Date.parse(String(d['hasta']));
  if (!Number.isFinite(desde) || !Number.isFinite(hasta) || desde >= hasta) throw fallo('entrada-invalida', 'periodo: desde debe ser anterior a hasta');
  const adm = c.rol === 'adm';
  const marca = marcaDoble(c);
  const oculto = marca !== undefined;
  const extra = marca ?? {};
  const dias = typeof d['dias'] === 'number' ? d['dias'] : 30;
  const productos = [...c.e.productos.values()];
  const nombre = (id: string): string => c.e.productos.get(id)?.nombre ?? id;
  const enPeriodo = c.e.movimientos.filter((m) => ms(m.fecha) >= desde && ms(m.fecha) < hasta);
  const ventana = c.e.movimientos.filter((m) => ms(m.fecha) >= hasta - dias * DIA_MS && ms(m.fecha) < hasta);

  switch (d['tipo']) {
    case 'kardex': {
      const productoId = String(d['productoId'] ?? '');
      if (!c.e.productos.has(productoId)) throw fallo('producto-inexistente', 'El producto no existe.');
      const movs = c.e.movimientos.filter((m) => m.productoId === productoId).sort((a, b) => ms(a.fecha) - ms(b.fecha));
      const ubicaciones = [...new Set([...movs.map((m) => m.ubicacionId), ...(oculto ? conteosAbiertosDoble(c.e).map((k) => k.ubicacionId) : [])])].filter((u) => d['ubicacionId'] === undefined || u === d['ubicacionId']).sort();
      return {
        tipo: 'kardex', productoId, monedaCosto: c.e.comercial.monedaCosto ?? 'USD', truncado: false, ...extra,
        ubicaciones: ubicaciones.map((u) => {
          const actual = c.e.productos.get(productoId)?.existencias[u as 'tienda'] ?? 0;
          const posteriores = movs.filter((m) => m.ubicacionId === u && ms(m.fecha) >= hasta).reduce((n, m) => n + m.delta, 0);
          const periodo = movs.filter((m) => m.ubicacionId === u && ms(m.fecha) >= desde && ms(m.fecha) < hasta);
          const saldoFinal = actual - posteriores;
          const saldoInicial = saldoFinal - periodo.reduce((n, m) => n + m.delta, 0);
          const visible = puedeVerExistencias(c, u);
          let corrido = saldoInicial;
          return {
            ubicacionId: u, saldoInicial: visible ? saldoInicial : null, saldoFinal: visible ? saldoFinal : null, coincide: visible && periodo.length > 0 ? periodo[periodo.length - 1]?.saldoUbicacion === saldoFinal : null,
            entradas: periodo.filter((m) => m.delta > 0).reduce((n, m) => n + m.delta, 0), salidas: periodo.filter((m) => m.delta < 0).reduce((n, m) => n - m.delta, 0),
            lineas: periodo.map((m) => {
              corrido += m.delta;
              return {
                fechaMs: ms(m.fecha), tipo: m.tipo, operacionId: m.operacionId, ...(m.referencia !== undefined ? { referencia: m.referencia } : {}), delta: m.delta, saldo: visible ? corrido : null,
                ...(adm ? { costoUnitCentavos: c.e.productos.get(productoId)?.costoUSD ?? 0 } : {}),
              };
            }),
          };
        }),
      };
    }
    case 'valorizacion': {
      const mercados = c.e.comercial.mercados;
      const conStock = productos.filter((p) => p.stockTotal !== undefined);
      const total = (id: string): number => conStock.reduce((n, p) => n + (p.precioUSD[claveDePrecio(id)] ?? 0) * (p.stockTotal ?? 0), 0);
      return {
        tipo: 'valorizacion', truncado: false, ...extra,
        filas: conStock.map((p) => ({
          productoId: p.id, nombre: p.nombre, sku: p.sku, stockTotal: oculto ? null : (p.stockTotal ?? 0),
          porAlmacen: Object.fromEntries([...new Set([...Object.keys(p.existencias), ...conteosAbiertosDoble(c.e).map((k) => k.ubicacionId)])].map((u) => [u, puedeVerExistencias(c, u) && u in p.existencias ? p.existencias[u as 'tienda'] : null])),
          ...(adm ? { costoUnitCentavos: p.costoUSD, valorCostoCentavos: oculto ? null : p.costoUSD * (p.stockTotal ?? 0) } : {}),
          precios: Object.fromEntries(mercados.map((m) => {
            const precio = p.precioUSD[claveDePrecio(m.id)];
            return [m.id, { precioCentavos: precio ?? null, valorCentavos: precio === undefined || oculto ? null : precio * (p.stockTotal ?? 0) }];
          })),
        })),
        ...(adm ? { totalCosto: { moneda: c.e.comercial.monedaCosto ?? 'USD', centavos: conStock.reduce((n, p) => n + p.costoUSD * (p.stockTotal ?? 0), 0) }, sinCosto: 0 } : {}),
        totalesPorMercado: mercados.map((m) => ({ mercadoId: m.id, nombre: m.nombre, moneda: m.monedaVenta, centavos: oculto ? null : total(m.id) })),
        sinPrecio: Object.fromEntries(mercados.map((m) => [m.id, conStock.filter((p) => p.precioUSD[claveDePrecio(m.id)] === undefined).length])),
        sinCotizacion: [],
      };
    }
    case 'rotacion': {
      const principal = c.e.comercial.mercados[0];
      const neto = (id: string): number => ventana.filter((m) => m.productoId === id && (m.tipo === 'venta' || m.tipo === 'pedido' || (m.tipo === 'anulacion' && /^(venta|pedido):/.test(m.referencia ?? '')))).reduce((n, m) => n - m.delta, 0);
      const filas = productos.filter((p) => p.activo && p.stockTotal !== undefined).map((p) => {
        const unidades = neto(p.id);
        const precio = principal === undefined ? undefined : p.precioUSD[claveDePrecio(principal.id)];
        const stock = oculto ? null : (p.stockTotal ?? 0);
        return {
          productoId: p.id, nombre: p.nombre, sku: p.sku, unidades, montoCentavos: precio === undefined ? null : unidades * precio, stock, ventaDiaria: unidades / dias,
          coberturaDias: stock === null || unidades <= 0 ? null : stock / (unidades / dias),
        };
      }).sort((a, b) => (d['criterio'] === 'monto' ? (b.montoCentavos ?? -Infinity) - (a.montoCentavos ?? -Infinity) : b.unidades - a.unidades) || a.nombre.localeCompare(b.nombre, 'es'));
      return { tipo: 'rotacion', dias, criterio: d['criterio'] === 'monto' ? 'monto' : 'unidades', monedaLista: principal?.monedaVenta ?? 'USD', filas, truncado: false, ...extra };
    }
    case 'sin-movimiento': {
      if (oculto) return { tipo: 'sin-movimiento', dias, total: null, filas: null, truncado: false, ...extra };
      const con = new Set(ventana.map((m) => m.productoId));
      const sin = productos.filter((p) => p.activo && (p.stockTotal ?? 0) > 0 && !con.has(p.id)).sort((a, b) => (b.stockTotal ?? 0) - (a.stockTotal ?? 0) || a.nombre.localeCompare(b.nombre, 'es'));
      return {
        tipo: 'sin-movimiento', dias, total: sin.length, truncado: false,
        filas: sin.slice(0, 200).map((p) => {
          const ultimo = c.e.movimientos.filter((m) => m.productoId === p.id && ms(m.fecha) < hasta).reduce<number | null>((x, m) => (x === null || ms(m.fecha) > x ? ms(m.fecha) : x), null);
          return { productoId: p.id, nombre: p.nombre, sku: p.sku, stock: p.stockTotal ?? 0, ultimoMovimientoMs: ultimo, diasSinMovimiento: ultimo === null ? null : Math.max(0, Math.floor((hasta - ultimo) / DIA_MS)) };
        }),
      };
    }
    case 'quiebres':
      // El doble no guarda el saldo total de cada movimiento: sin quiebres que informar (con conteo abierto, oculto como el servidor).
      return { tipo: 'quiebres', quiebres: oculto ? null : [], truncado: false, ...extra };
    case 'operaciones': {
      const subtipo = d['subtipo'];
      if (subtipo !== 'ingreso' && subtipo !== 'traspaso' && subtipo !== 'ajuste' && subtipo !== 'merma' && subtipo !== 'conteo') throw fallo('entrada-invalida', 'Falta el tipo de operación.');
      const movs = enPeriodo.filter((m) => m.tipo === subtipo && (d['ubicacionId'] === undefined || m.ubicacionId === d['ubicacionId']));
      const costo = (id: string): number => c.e.productos.get(id)?.costoUSD ?? 0;
      const entraron = movs.filter((m) => m.delta > 0).reduce((n, m) => n + m.delta, 0);
      const salieron = movs.filter((m) => m.delta < 0).reduce((n, m) => n - m.delta, 0);
      return {
        tipo: 'operaciones', subtipo, truncado: false, ...extra,
        filas: movs.map((m) => ({ fechaMs: ms(m.fecha), operacionId: m.operacionId, productoId: m.productoId, nombre: nombre(m.productoId), ubicacionId: m.ubicacionId, delta: m.delta, ...(adm ? { valorCostoCentavos: m.delta * costo(m.productoId) } : {}) })),
        totales: {
          entraron, salieron, unidades: entraron + salieron,
          ...(adm ? { valorNeto: { moneda: c.e.comercial.monedaCosto ?? 'USD', centavos: movs.reduce((n, m) => n + m.delta * costo(m.productoId), 0), movimientosSinCosto: 0 } } : {}),
        },
        ...(subtipo === 'conteo'
          ? {
              porOperacion: [...new Set(movs.map((m) => m.operacionId))].map((id) => {
                const ms2 = movs.filter((m) => m.operacionId === id);
                return {
                  operacionId: id, fechaMs: Math.min(...ms2.map((m) => ms(m.fecha))), diferencias: ms2.length, entraron: ms2.filter((m) => m.delta > 0).reduce((n, m) => n + m.delta, 0),
                  salieron: ms2.filter((m) => m.delta < 0).reduce((n, m) => n - m.delta, 0), ...(adm ? { valorNetoCentavos: ms2.reduce((n, m) => n + m.delta * costo(m.productoId), 0) } : {}),
                };
              }),
            }
          : {}),
      };
    }
    case 'pedidos':
      return {
        tipo: 'pedidos', filas: [], truncado: false,
        porEstado: [{ estado: 'confirmado', pedidos: 0, unidades: 0 }, { estado: 'anulado', pedidos: 0, unidades: 0 }, { estado: 'rechazado', pedidos: 0, unidades: 0 }],
        aPrecioLista: [], sinValor: 0, parciales: 0,
      };
    case 'garantias': {
      const unidades = [...c.e.unidades.values()].filter((u) => u.estado !== 'disponible' || puedeVerExistencias(c, u.ubicacionId));
      // «Hoy» es el día civil de la zona del negocio (el doble vende en La Paz), no el del reloj en UTC.
      const hoyMs = Date.parse(`${fechaLaPaz(c.ahora)}T00:00:00Z`);
      const filas = unidades.filter((u) => u.estado === 'vendida' && u.garantiaHasta !== undefined).map((u) => {
        const dias2 = Math.round((Date.parse(`${u.garantiaHasta as string}T00:00:00Z`) - hoyMs) / DIA_MS);
        return {
          productoId: u.productoId, nombre: nombre(u.productoId), serie: u.serie, ...(u.ventaRef !== undefined ? { ventaRef: u.ventaRef } : {}), garantiaHasta: u.garantiaHasta as string,
          estado: dias2 < 0 ? ('vencida' as const) : dias2 <= 30 ? ('por vencer' as const) : ('vigente' as const), diasRestantes: dias2,
        };
      }).sort((a, b) => a.garantiaHasta.localeCompare(b.garantiaHasta) || a.serie.localeCompare(b.serie));
      return {
        tipo: 'garantias', filas, truncado: false, ...extra,
        conteo: { disponible: oculto ? null : unidades.filter((u) => u.estado === 'disponible').length, vendida: unidades.filter((u) => u.estado === 'vendida').length, merma: unidades.filter((u) => u.estado === 'merma').length },
      };
    }
    default:
      throw fallo('entrada-invalida', 'Reporte desconocido.');
  }
}

