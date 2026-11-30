// Doble de `inventarios.resumenPeriodo`: la forma del servidor (`paquetes/inventarios/src/reportes.ts`, `resumirPeriodoInventario`)
// armada con el estado en memoria. El panel no puede importar ese módulo (no es dependencia suya), así que aquí va una versión
// compacta. El doble no guarda pedidos de WhatsApp ni su valor de lista: esa parte sale en cero.
import type { ResumenInventarioVista } from '../../api/tipos.js';
import { conteosAbiertosDoble, exigirRol, fallo, vistaProducto, type Contexto } from '../estado.js';

export function resumenPeriodoDoble(c: Contexto, d: Record<string, unknown>): ResumenInventarioVista {
  exigirRol(c, ['sup', 'adm']);
  const desde = Date.parse(String(d['desde']));
  const hasta = Date.parse(String(d['hasta']));
  if (!Number.isFinite(desde) || !Number.isFinite(hasta) || desde >= hasta) throw fallo('entrada-invalida', 'periodo: desde debe ser anterior a hasta');
  const porTipo: Record<string, { movimientos: number; unidades: number }> = {};
  let unidadesConfirmadas = 0;
  let unidadesAnuladas = 0;
  let unidadesIngreso = 0;
  let valor = 0;
  const ingresos = new Set<string>();
  for (const m of c.e.movimientos) {
    const ms = Date.parse(m.fecha);
    if (!(ms >= desde && ms < hasta)) continue;
    const t = (porTipo[m.tipo] ??= { movimientos: 0, unidades: 0 });
    t.movimientos += 1;
    t.unidades += Math.abs(m.delta);
    if (m.tipo === 'pedido') unidadesConfirmadas += -m.delta;
    if (m.tipo === 'anulacion' && (m.referencia ?? '').startsWith('pedido')) unidadesAnuladas += m.delta;
    if (m.tipo === 'ingreso') {
      ingresos.add(m.operacionId);
      unidadesIngreso += m.delta;
      valor += m.delta * (c.e.productos.get(m.productoId)?.costoUSD ?? 0);
    }
  }
  const oculto = c.rol !== 'adm' && conteosAbiertosDoble(c.e).length > 0;
  const productos = [...c.e.productos.values()].map((p) => vistaProducto(p, false));
  const bajos = productos.filter((p) => p.bajoMinimo === true);
  return {
    movimientosPorTipo: porTipo,
    pedidosWhatsapp: {
      confirmados: 0, anulados: 0, rechazados: 0, unidadesConfirmadas, unidadesAnuladas, unidadesNetas: unidadesConfirmadas - unidadesAnuladas, aPrecioLista: [], sinValor: 0, parciales: 0,
    },
    ingresosMercaderia: {
      ingresos: ingresos.size,
      unidades: unidadesIngreso,
      ...(c.rol === 'adm' ? { valorCosto: { moneda: c.e.comercial.monedaCosto ?? 'USD', centavos: valor, unidadesSinCosto: 0 } } : {}),
    },
    alertas: oculto
      ? null
      : {
          bajoMinimo: bajos.length,
          agotados: productos.filter((p) => p.activo && p.stockTotal === 0).length,
          mermasPorResolver: c.e.mermas.filter((m) => m.estado === 'solicitada').length,
          conteosAbiertos: conteosAbiertosDoble(c.e).length,
          criticos: bajos
            .map((p) => ({ productoId: p.id, nombre: p.nombre, stock: p.stockTotal ?? 0, minimo: p.minimo ?? 0 }))
            .sort((a, b) => a.stock - b.stock || a.nombre.localeCompare(b.nombre, 'es'))
            .slice(0, 5),
        },
    truncado: false,
  };
}
