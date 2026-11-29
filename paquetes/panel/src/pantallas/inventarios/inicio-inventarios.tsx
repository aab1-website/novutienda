// Bloque de Inventario para la pantalla Inicio (Tablero del administrador y del supervisor; plan §2.2 T8–T10 y D3). Lo monta el
// compositor `ui/app.tsx` con el período elegido arriba; si el módulo está apagado, el bloque no aparece. Las cifras las calcula el
// servidor (`inventarios.resumenPeriodo`): el panel no suma. Montos por moneda, sin convertir (D4). Cada tarjeta lleva a su detalle.
import type { JSX } from 'preact';
import type { RangoPeriodoVista, ResumenInventarioVista } from '../../api/tipos.js';
import { Alerta, ConCarga } from '../../ui/comun.js';
import { useApp } from '../../ui/contexto.js';
import { useCarga } from '../../ui/hooks.js';
import { formatearMonto } from '../../util/dinero.js';
import './inventario.css';

/** Nombre de cada tipo de movimiento en palabras de usuaria, en el orden en que se muestran. */
export const NOMBRE_TIPO: readonly (readonly [string, string])[] = [
  ['venta', 'Ventas en caja'],
  ['pedido', 'Pedidos de WhatsApp'],
  ['ingreso', 'Ingresos de mercadería'],
  ['traspaso', 'Traspasos entre almacenes'],
  ['ajuste', 'Ajustes'],
  ['merma', 'Mermas'],
  ['conteo', 'Conteos'],
  ['anulacion', 'Devoluciones por anulación'],
];

const plural = (n: number, uno: string, varios: string): string => `${n.toLocaleString('es-BO')} ${n === 1 ? uno : varios}`;

/** Filas de «Movimientos de inventario»: los tipos conocidos en orden y luego cualquier otro, sin los que no tuvieron movimiento. */
export function filasMovimientos(r: ResumenInventarioVista): { tipo: string; nombre: string; movimientos: number; unidades: number }[] {
  const conocidos = new Set(NOMBRE_TIPO.map(([t]) => t));
  const orden = [...NOMBRE_TIPO, ...Object.keys(r.movimientosPorTipo).filter((t) => !conocidos.has(t)).sort().map((t) => [t, t] as const)];
  return orden.flatMap(([tipo, nombre]) => {
    const x = r.movimientosPorTipo[tipo];
    return x === undefined || x.movimientos === 0 ? [] : [{ tipo, nombre, movimientos: x.movimientos, unidades: x.unidades }];
  });
}

function Tarjeta(p: { titulo: string; enlace: string; textoEnlace: string; children: JSX.Element | (JSX.Element | false | null)[] }): JSX.Element {
  return (
    <section class="tarjeta inicio-tarjeta" aria-label={p.titulo}>
      <header class="tarjeta-cabecera">
        <h3>{p.titulo}</h3>
      </header>
      {p.children}
      <p>
        <a href={p.enlace}>{p.textoEnlace}</a>
      </p>
    </section>
  );
}

function PedidosWhatsapp({ r }: { r: ResumenInventarioVista }): JSX.Element {
  const w = r.pedidosWhatsapp;
  return (
    <Tarjeta titulo="Pedidos de WhatsApp" enlace="#/inventario/registro" textoEnlace="Ver el registro de pedidos">
      <dl class="inicio-datos">
        <div><dt>Confirmados</dt><dd data-prueba="wa-confirmados">{w.confirmados}</dd></div>
        <div><dt>Anulados</dt><dd>{w.anulados}</dd></div>
        <div><dt>Rechazados por falta de stock</dt><dd>{w.rechazados}</dd></div>
        <div><dt>Unidades entregadas</dt><dd data-prueba="wa-unidades">{w.unidadesNetas}</dd></div>
      </dl>
      {w.aPrecioLista.length > 0 && (
        <ul class="inicio-montos" aria-label="Pedidos de WhatsApp a precio de lista">
          {w.aPrecioLista.map((m) => (
            <li key={m.moneda} data-prueba={`wa-monto-${m.moneda}`}>
              <strong>{formatearMonto(m.netoCentavos, m.moneda)}</strong> a precio de lista
              {m.anuladoCentavos > 0 && <span class="texto-suave"> (pedidos {formatearMonto(m.confirmadoCentavos, m.moneda)}, anulados {formatearMonto(m.anuladoCentavos, m.moneda)})</span>}
            </li>
          ))}
        </ul>
      )}
      <p class="texto-suave">
        «A precio de lista» es el precio del catálogo el día del pedido; puede ser distinto de lo que se cobró si hubo descuento en el chat.
        {w.sinValor > 0 && ` ${plural(w.sinValor, 'pedido no tiene', 'pedidos no tienen')} monto (por ejemplo, pedidos de antes del 29/11/2026 o sin tipo de cambio ese día).`}
        {w.parciales > 0 && ` ${plural(w.parciales, 'pedido tiene', 'pedidos tienen')} algún producto sin precio, que no se suma.`}
      </p>
    </Tarjeta>
  );
}

function Movimientos({ r }: { r: ResumenInventarioVista }): JSX.Element {
  const filas = filasMovimientos(r);
  return (
    <Tarjeta titulo="Movimientos de inventario" enlace="#/inventario/registro" textoEnlace="Ver el registro de acciones">
      {filas.length === 0 ? (
        <p class="texto-suave">No hubo movimientos en este período.</p>
      ) : (
        <ul class="inicio-lista">
          {filas.map((f) => (
            <li key={f.tipo} data-prueba={`mov-${f.tipo}`}>
              {f.nombre}: {plural(f.movimientos, 'movimiento', 'movimientos')}, {plural(f.unidades, 'unidad', 'unidades')}
            </li>
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

function Ingresos({ r }: { r: ResumenInventarioVista }): JSX.Element {
  const i = r.ingresosMercaderia;
  return (
    <Tarjeta titulo="Ingresos de mercadería" enlace="#/inventario/ingreso" textoEnlace="Registrar o ver ingresos">
      <p>
        {plural(i.ingresos, 'ingreso', 'ingresos')} con {plural(i.unidades, 'unidad', 'unidades')}.
      </p>
      {i.valorCosto !== undefined && (
        <p data-prueba="ingresos-valor">
          <strong>{formatearMonto(i.valorCosto.centavos, i.valorCosto.moneda)}</strong> a costo vigente
          {i.valorCosto.unidadesSinCosto > 0 && <span class="texto-suave"> ({plural(i.valorCosto.unidadesSinCosto, 'unidad sin costo cargado no se suma', 'unidades sin costo cargado no se suman')})</span>}
        </p>
      )}
      <p class="texto-suave">Es la mercadería que entró a los almacenes, valorada con el costo que tenía cada producto ese día; no es lo que se pagó al proveedor.</p>
    </Tarjeta>
  );
}

function Alertas({ r }: { r: ResumenInventarioVista }): JSX.Element {
  const a = r.alertas;
  if (a === null) {
    return (
      <Tarjeta titulo="Alertas de inventario" enlace="#/inventario/conteo" textoEnlace="Ver el conteo abierto">
        <p class="texto-suave" data-prueba="alertas-ocultas">Mientras hay un conteo abierto, las existencias no se muestran a quien no es administrador.</p>
      </Tarjeta>
    );
  }
  return (
    <Tarjeta titulo="Alertas de inventario" enlace="#/inventario/productos?mostrar=bajo" textoEnlace="Ver productos bajo el mínimo">
      <ul class="inicio-lista">
        <li data-prueba="alerta-bajo"><a href="#/inventario/productos?mostrar=bajo">{plural(a.bajoMinimo, 'producto bajo el mínimo', 'productos bajo el mínimo')}</a></li>
        <li data-prueba="alerta-agotados"><a href="#/inventario/productos">{plural(a.agotados, 'producto agotado', 'productos agotados')}</a></li>
        <li data-prueba="alerta-mermas"><a href="#/mermas">{plural(a.mermasPorResolver, 'merma por aprobar', 'mermas por aprobar')}</a></li>
        <li data-prueba="alerta-conteos"><a href="#/inventario/conteo">{plural(a.conteosAbiertos, 'conteo abierto', 'conteos abiertos')}</a></li>
      </ul>
      {a.criticos.length > 0 && (
        <>
          <p class="texto-suave">Los que menos quedan:</p>
          <ul class="inicio-lista" aria-label="Productos con menos existencia">
            {a.criticos.map((c) => (
              <li key={c.productoId}>
                {c.nombre}: quedan {c.stock} (mínimo {c.minimo})
              </li>
            ))}
          </ul>
        </>
      )}
    </Tarjeta>
  );
}

/** Contenido ya cargado: separado para probarlo sin red. */
export function ResumenInventario({ r }: { r: ResumenInventarioVista }): JSX.Element {
  return (
    <div class="inicio-bloque" data-prueba="inicio-inventarios">
      {r.truncado && <Alerta tipo="info">Hay más movimientos de los que se pueden resumir de una vez: las cifras de este período están incompletas. Elija un período más corto.</Alerta>}
      <Alertas r={r} />
      <PedidosWhatsapp r={r} />
      <Movimientos r={r} />
      <Ingresos r={r} />
    </div>
  );
}

/** Bloque de Inventario de Inicio. `periodo` es el período ya resuelto (`{desde, hasta, zona}`) que elige la pantalla Inicio. */
export function InicioInventarios({ periodo }: { periodo: RangoPeriodoVista }): JSX.Element {
  const { api } = useApp();
  const carga = useCarga(
    () => api.llamar('resumenPeriodoInventario', { periodo: { desde: periodo.desde, hasta: periodo.hasta, zona: periodo.zona } }),
    [periodo.desde, periodo.hasta, periodo.zona],
    undefined,
    { alVolver: true },
  );
  return <ConCarga carga={carga}>{(r) => <ResumenInventario r={r} />}</ConCarga>;
}
