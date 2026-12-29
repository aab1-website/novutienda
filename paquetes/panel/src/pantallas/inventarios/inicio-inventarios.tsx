// Bloque de Inventario para la pantalla Inicio (Tablero del administrador y del supervisor; plan §2.2 T8–T10 y D3). Lo monta el
// compositor `ui/app.tsx` (S1) con el período elegido arriba; si el módulo está apagado, el bloque no aparece. Las cifras las
// calcula el servidor (`inventarios.resumenPeriodo`): el panel no suma. Montos por moneda, sin convertir (D4). Cada fila o tarjeta
// lleva a su detalle. Mermas por aprobar, conteos abiertos y pedidos rechazados por falta de stock NO van aquí: los muestra la
// tarjeta «Pendientes» de Inicio (Central).
import type { JSX } from 'preact';
import { periodoAnterior, rangoDe, type Periodo } from '@novutienda/nucleo';
import type { ResumenInventarioVista } from '../../api/tipos.js';
import { Alerta, ConCarga } from '../../ui/comun.js';
import { Comparativo } from '../../ui/comparativo.js';
import { useApp } from '../../ui/contexto.js';
import { useCarga } from '../../ui/hooks.js';
import { formatearMonto } from '../../util/dinero.js';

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

function Tarjeta(p: { id: string; titulo: string; enlace: string; textoEnlace: string; children: JSX.Element | (JSX.Element | false | null)[] }): JSX.Element {
  return (
    <section class="tarjeta inicio-tarjeta" aria-labelledby={p.id}>
      <h2 id={p.id}>{p.titulo}</h2>
      {p.children}
      <p>
        <a href={p.enlace}>{p.textoEnlace}</a>
      </p>
    </section>
  );
}

/** Comparación con el período anterior de una cifra: el panel no suma, solo pone lado a lado lo que devolvió el servidor. */
interface Comp {
  readonly actual: number;
  readonly anterior: number | null;
  readonly periodo: Pick<Periodo, 'tipo'>;
}

function Fila(p: { etiqueta: string; valor: string | number; enlace?: string; prueba?: string; comp?: Comp | undefined }): JSX.Element {
  const contenido = (
    <>
      <span>{p.etiqueta}</span>
      {p.comp === undefined ? (
        <strong data-prueba={p.prueba}>{p.valor}</strong>
      ) : (
        <span class="inicio-cifra">
          <strong data-prueba={p.prueba}>{p.valor}</strong>
          <Comparativo actual={p.comp.actual} anterior={p.comp.anterior} periodo={p.comp.periodo} />
        </span>
      )}
    </>
  );
  return <li>{p.enlace === undefined ? <span class="inicio-fila">{contenido}</span> : <a class="inicio-fila" href={p.enlace}>{contenido}</a>}</li>;
}

type Anterior = ResumenInventarioVista | null | undefined;
const comp = (actual: number, anterior: number | undefined, a: Anterior, periodo: Pick<Periodo, 'tipo'>): Comp | undefined =>
  a === null || a === undefined ? undefined : { actual, anterior: anterior ?? null, periodo };

function PedidosWhatsapp({ r, a, periodo }: { r: ResumenInventarioVista; a: Anterior; periodo: Pick<Periodo, 'tipo'> }): JSX.Element {
  const w = r.pedidosWhatsapp;
  const wa = a?.pedidosWhatsapp;
  return (
    <Tarjeta id="inicio-inv-whatsapp" titulo="Pedidos de WhatsApp" enlace="#/inventario/registro" textoEnlace="Ver el registro de acciones">
      <ul class="inicio-lista">
        <Fila etiqueta="Pedidos confirmados" valor={w.confirmados} prueba="wa-confirmados" comp={comp(w.confirmados, wa?.confirmados, a, periodo)} />
        <Fila etiqueta="Pedidos anulados" valor={w.anulados} />
        <Fila etiqueta="Unidades descontadas por pedidos" valor={w.unidadesNetas} prueba="wa-unidades" comp={comp(w.unidadesNetas, wa?.unidadesNetas, a, periodo)} />
        {w.aPrecioLista.map((m) => (
          <Fila key={m.moneda} etiqueta={`A precio de lista (${m.moneda})`} valor={formatearMonto(m.netoCentavos, m.moneda)} prueba={`wa-monto-${m.moneda}`} comp={comp(m.netoCentavos, wa?.aPrecioLista.find((x) => x.moneda === m.moneda)?.netoCentavos, a, periodo)} />
        ))}
      </ul>
      <p class="texto-suave">
        «A precio de lista» es el precio del catálogo el día del pedido; puede ser distinto de lo que se cobró si hubo descuento en el chat. A lo pedido se le resta lo anulado en estas fechas, aunque el pedido sea de antes.
        {(w.conVenta ?? 0) > 0 && ` ${plural(w.conVenta ?? 0, 'pedido', 'pedidos')} con recibo: su monto está en los reportes de ventas y no entra en «A precio de lista».`}
        {w.sinValor > 0 && ` ${plural(w.sinValor, 'pedido no tiene', 'pedidos no tienen')} monto (pedidos registrados antes de que se guardara el precio de lista, o de un día sin tipo de cambio).`}
        {w.parciales > 0 && ` ${plural(w.parciales, 'pedido tiene', 'pedidos tienen')} algún producto sin precio, que no se suma.`}
      </p>
    </Tarjeta>
  );
}

function Movimientos({ r, a, periodo }: { r: ResumenInventarioVista; a: Anterior; periodo: Pick<Periodo, 'tipo'> }): JSX.Element {
  const filas = filasMovimientos(r);
  return (
    <Tarjeta id="inicio-inv-movimientos" titulo="Movimientos de inventario" enlace="#/inventario/registro" textoEnlace="Ver el registro de acciones">
      {filas.length === 0 ? (
        <p class="texto-suave">No hubo movimientos en estas fechas.</p>
      ) : (
        <ul class="inicio-lista">
          {filas.map((f) => (
            <Fila key={f.tipo} etiqueta={f.nombre} valor={`${plural(f.unidades, 'unidad', 'unidades')} en ${plural(f.movimientos, 'movimiento', 'movimientos')}`} prueba={`mov-${f.tipo}`} comp={comp(f.unidades, a?.movimientosPorTipo[f.tipo]?.unidades ?? 0, a, periodo)} />
          ))}
        </ul>
      )}
    </Tarjeta>
  );
}

function Ingresos({ r, a, periodo }: { r: ResumenInventarioVista; a: Anterior; periodo: Pick<Periodo, 'tipo'> }): JSX.Element {
  const i = r.ingresosMercaderia;
  const ia = a?.ingresosMercaderia;
  return (
    <Tarjeta id="inicio-inv-ingresos" titulo="Ingresos de mercadería" enlace="#/inventario/ingreso" textoEnlace="Registrar o ver ingresos">
      <ul class="inicio-lista">
        <Fila etiqueta="Ingresos" valor={i.ingresos} prueba="ingresos-cantidad" comp={comp(i.ingresos, ia?.ingresos, a, periodo)} />
        <Fila etiqueta="Unidades que entraron" valor={i.unidades} comp={comp(i.unidades, ia?.unidades, a, periodo)} />
        {i.valorCosto !== undefined && <Fila etiqueta="Valor a costo vigente" valor={formatearMonto(i.valorCosto.centavos, i.valorCosto.moneda)} prueba="ingresos-valor" />}
      </ul>
      <p class="texto-suave">
        Es la mercadería que entró a los almacenes{i.valorCosto !== undefined ? ', valorada con el costo que tenía cada producto ese día; no es lo que se pagó al proveedor' : ''}.
        {i.valorCosto !== undefined && i.valorCosto.unidadesSinCosto > 0 && ` ${plural(i.valorCosto.unidadesSinCosto, 'unidad no tiene', 'unidades no tienen')} costo cargado y no se suma.`}
      </p>
    </Tarjeta>
  );
}

function Alertas({ r }: { r: ResumenInventarioVista }): JSX.Element {
  const a = r.alertas;
  if (a === null) {
    return (
      <Tarjeta id="inicio-inv-alertas" titulo="Alertas de stock" enlace="#/inventario/conteo" textoEnlace="Ver el conteo abierto">
        <p class="texto-suave" data-prueba="alertas-ocultas">Mientras hay un conteo abierto, las existencias solo las ve el administrador.</p>
      </Tarjeta>
    );
  }
  return (
    <Tarjeta id="inicio-inv-alertas" titulo="Alertas de stock" enlace="#/inventario/productos?mostrar=bajo" textoEnlace="Ver productos bajo el mínimo">
      <ul class="inicio-lista">
        <Fila etiqueta="Productos bajo el mínimo" valor={a.bajoMinimo} enlace="#/inventario/productos?mostrar=bajo" prueba="alerta-bajo" />
        <Fila etiqueta="Productos agotados" valor={a.agotados} enlace="#/inventario/productos?mostrar=agotado" prueba="alerta-agotados" />
      </ul>
      {a.criticos.length > 0 && (
        <>
          <p class="texto-suave">Los que menos quedan:</p>
          <ul class="inicio-lista" aria-label="Productos con menos existencia">
            {a.criticos.map((c) => (
              <Fila key={c.productoId} etiqueta={c.nombre} valor={`quedan ${String(c.stock)} (mínimo ${String(c.minimo)})`} />
            ))}
          </ul>
        </>
      )}
    </Tarjeta>
  );
}

/** Contenido ya cargado: separado para probarlo sin red. */
export function ResumenInventario({ r, anterior, periodo }: { r: ResumenInventarioVista; anterior?: ResumenInventarioVista | null; periodo?: Pick<Periodo, 'tipo'> }): JSX.Element {
  // Sin período no hay con qué nombrar el anterior: no se compara.
  const a = periodo === undefined ? null : anterior;
  const tipo = periodo ?? { tipo: 'entre' as const };
  return (
    <div class="inicio-rejilla" data-prueba="inicio-inventarios">
      {r.truncado && (
        <Alerta tipo="info">Hubo más movimientos de los que se pueden resumir de una vez: las cifras de inventario de estas fechas están incompletas. Elija un período más corto.</Alerta>
      )}
      <Alertas r={r} />
      <PedidosWhatsapp r={r} a={a} periodo={tipo} />
      <Movimientos r={r} a={a} periodo={tipo} />
      <Ingresos r={r} a={a} periodo={tipo} />
    </div>
  );
}

/** Bloque de Inventario de Inicio. Al servidor viaja `{desde, hasta, zona}` del período ya resuelto (contrato entre sesiones). */
export function InicioInventarios({ periodo }: { periodo: Periodo }): JSX.Element | null {
  const { api } = useApp();
  const carga = useCarga(
    () => api.llamar('resumenPeriodoInventario', { periodo: { desde: periodo.desde, hasta: periodo.hasta, zona: periodo.zona } }),
    [periodo.desde, periodo.hasta, periodo.zona],
    undefined,
    { alVolver: true },
  );
  // El período anterior es accesorio: si falla o tarda, las tarjetas se ven igual, sin comparación y sin error.
  const previo = useCarga(() => api.llamar('resumenPeriodoInventario', { periodo: rangoDe(periodoAnterior(periodo)) }), [periodo.desde, periodo.hasta, periodo.zona, periodo.tipo], undefined, { alVolver: true });
  // Sin comparar contra cifras incompletas: si el servidor recortó el anterior, no se compara.
  const anterior = previo.error !== null || previo.cargando || previo.datos?.truncado === true ? null : (previo.datos ?? null);
  return <ConCarga carga={carga}>{(r) => <ResumenInventario r={r} anterior={anterior} periodo={periodo} />}</ConCarga>;
}
