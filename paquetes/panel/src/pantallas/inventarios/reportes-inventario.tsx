import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { Periodo } from '@novutienda/nucleo';
import type {
  CriterioRotacionVista, EntradaReporteInventario, FilaRotacionVista, ReporteGarantiasVista, ReporteInventarioVista, ReporteKardexVista, ReporteOperacionesVista, ReportePedidosVista,
  ReporteQuiebresVista, ReporteRotacionVista, ReporteSinMovimientoVista, ReporteValorizacionVista, SubtipoOperacionVista, UbicacionId,
} from '../../api/tipos.js';
import { Alerta, Cargando, ErrorCarga, Selector } from '../../ui/comun.js';
import { useApp } from '../../ui/contexto.js';
import { AvisoConteoAbierto } from '../../ui/existencia.js';
import { BotonesExportar } from '../../ui/exportar.js';
import { useCarga } from '../../ui/hooks.js';
import { Tabla, type ColumnaTabla } from '../../ui/tabla.js';
import { formatearMonto } from '../../util/dinero.js';
import { fechaHoraLocal } from '../../util/rango.js';
import { nombreAlmacen, nombreTipo, OPCIONES_ALMACEN } from './nombres.js';
import { CON_RECIBO, NOMBRE_ESTADO_PEDIDO, referenciaLegible, tablaReporteInventario, TEXTO_OCULTO, type TablaReporte } from './reportes-inventario-logica.js';
import { useProductos } from './usar-productos.js';
import type { ReporteDef } from '../reportes.js';

// Reportes de Inventarios para la página Reportes (Central): cada uno es un componente que recibe `{ periodo }`, pide su reporte al
// servidor (`reporteInventario`) y lo muestra en una tabla con su descarga a CSV y Excel. Las cifras las arma el servidor; aquí no se
// suma nada. Los costos solo se muestran si el servidor los entrega (el supervisor no los recibe) y lo que un conteo abierto oculta se
// rotula como «Oculto», nunca como cero. Las filas de la descarga son las de `reportes-inventario-logica.ts`.

const AVISO_TRUNCADO = 'Hay más movimientos de los que se pueden mostrar: las cifras son parciales; acorte el período.';
const AVISO_TRUNCADO_FOTO = 'Hay más datos de los que se pueden mostrar de una vez: las cifras son parciales.';
const SIN_DATOS = 'No hay nada que mostrar en este período.';
const DIAS: readonly { valor: string; texto: string }[] = [{ valor: '30', texto: '30 días' }, { valor: '60', texto: '60 días' }, { valor: '90', texto: '90 días' }];
const TODOS = '';
const ACLARACION_LISTA = 'A precio de lista: puede ser distinto de lo que se cobró. Lo cobrado está en los reportes de ventas.';
const ACLARACION_COSTO = 'A costo vigente: el costo que tiene hoy cada producto, no necesariamente el que se pagó en su día.';
const OCULTO_POR_CONTEO = 'Este reporte no se muestra mientras haya un conteo abierto: depende de las existencias, que se ocultan hasta que se cierre.';

const num = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const con = (centavos: number | null | undefined, moneda: string | null | undefined): string =>
  centavos === null || centavos === undefined || moneda === null || moneda === undefined ? '—' : formatearMonto(centavos, moneda);
const cantidad = (n: number | null): string => (n === null ? TEXTO_OCULTO : num(n));
const fecha = (ms: number | null): string => (ms === null ? '—' : fechaHoraLocal(ms));

const esCifra = (x: string | number | undefined): boolean => typeof x === 'number' || x === '' || x === TEXTO_OCULTO || x === CON_RECIBO || /^Sin \w+$/.test(x ?? '') || /\d,\d{2}( \(parcial\))?$/.test(x ?? '');

/** Todas las tablas de este módulo salen de aquí: columnas generales armadas desde las filas ya listas para la descarga. */
function TablaDeReporte({ titulo, tabla, vacio = SIN_DATOS }: { titulo: string; tabla: TablaReporte; vacio?: string }): JSX.Element {
  const filas = tabla.filas.map((celdas, i) => ({ i, celdas }));
  const columnas: ColumnaTabla<{ i: number; celdas: TablaReporte['filas'][number] }>[] = tabla.encabezados.map((t, c) => ({
    id: `c${c}`,
    titulo: t,
    valor: (f) => f.celdas[c] ?? '',
    encabezadoFila: c === 0,
    // Solo se ordenan las columnas de números puros: las fechas y los montos ya vienen como texto («20/11/2026», «Bs 70,00») y no ordenarían bien.
    numerica: filas.length > 0 && filas.every((f) => esCifra(f.celdas[c])),
    ordenable: filas.length > 1 && filas.every((f) => typeof f.celdas[c] === 'number'),
  }));
  return <Tabla titulo={titulo} filas={filas} clave={(f) => String(f.i)} columnas={columnas} porPagina={50} vacio={{ titulo: vacio }} />;
}

function Cifras({ items }: { items: readonly { titulo: string; valor: ComponentChildren }[] }): JSX.Element {
  return (
    <dl class="inv-cifras fila">
      {items.map((x) => (
        <div key={x.titulo} class="inv-cifra">
          <dt class="texto-suave">{x.titulo}</dt>
          <dd><strong>{x.valor}</strong></dd>
        </div>
      ))}
    </dl>
  );
}

interface PropsMarco<V extends ReporteInventarioVista> {
  readonly periodo: Periodo;
  /** Nombre del archivo descargado. */
  readonly archivo: string;
  readonly entrada: Omit<EntradaReporteInventario, 'periodo'>;
  /** Sin filtros elegidos todavía (p. ej. kardex sin producto) no se pide nada. */
  readonly listo?: boolean;
  /** `false` en los reportes que no dependen del período (valorización, garantías): no se vuelven a pedir al cambiarlo. */
  readonly usaPeriodo?: boolean;
  readonly nota?: string | undefined;
  readonly controles?: ComponentChildren;
  /** La tabla de la descarga (por omisión, la de la lógica); se puede ajustar (p. ej. las vistas de rotación). */
  readonly tabla?: (v: V) => TablaReporte;
  readonly children: (v: V) => ComponentChildren;
}

/** Carga, errores, avisos de «truncado» y de conteo abierto, y los botones de descarga, comunes a todos los reportes. */
function Marco<V extends ReporteInventarioVista>(p: PropsMarco<V>): JSX.Element {
  const { api } = useApp();
  const { periodo } = p;
  const listo = p.listo ?? true;
  const usaPeriodo = p.usaPeriodo ?? true;
  const clave = JSON.stringify(p.entrada);
  const carga = useCarga(
    () => (listo ? (api.llamar('reporteInventario', { ...p.entrada, periodo: { desde: periodo.desde, hasta: periodo.hasta, zona: periodo.zona } }) as Promise<V>) : Promise.resolve(null)),
    [listo, clave, ...(usaPeriodo ? [periodo.desde, periodo.hasta, periodo.zona] : [])],
  );
  // Mientras carga, `useCarga` conserva los datos de antes: no se muestran (ni se descargan) con el período o el filtro nuevo.
  const v = carga.cargando ? null : (carga.datos ?? null);
  return (
    <div class="reporte">
      {p.nota !== undefined && <p class="texto-suave">{p.nota}</p>}
      {p.controles !== undefined && <div class="fila inv-filtro">{p.controles}</div>}
      {carga.error ? <ErrorCarga error={carga.error} reintentar={carga.recargar} /> : listo && (carga.cargando || v === null) ? <Cargando /> : null}
      {v !== null && listo && !carga.error && (
        <>
          {v.truncado && <Alerta tipo="info">{usaPeriodo ? AVISO_TRUNCADO : AVISO_TRUNCADO_FOTO}</Alerta>}
          <AvisoConteoAbierto conteos={v.conteosAbiertos} nombreAlmacen={nombreAlmacen} />
          {p.children(v)}
          <BotonesExportar nombre={p.archivo} periodo={periodo} {...(p.tabla ?? ((x: V) => tablaReporteInventario(x)))(v)} />
        </>
      )}
    </div>
  );
}

// ---- Kardex ----

function ReporteKardex({ periodo }: { periodo: Periodo }): JSX.Element {
  const { lista } = useProductos();
  const [productoId, setProductoId] = useState('');
  const [ubicacionId, setUbicacionId] = useState<UbicacionId | typeof TODOS>(TODOS);
  const productos = lista.filter((x) => x.stockTotal !== undefined).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const controles = (
    <>
      <Selector etiqueta="Producto" valor={productoId} onCambio={setProductoId} opciones={[{ valor: '', texto: 'Elija un producto' }, ...productos.map((x) => ({ valor: x.id, texto: x.nombre }))]} />
      <Selector etiqueta="Almacén" valor={ubicacionId} onCambio={(x) => setUbicacionId(x as UbicacionId | typeof TODOS)} opciones={[{ valor: TODOS, texto: 'Todos los almacenes' }, ...OPCIONES_ALMACEN]} />
    </>
  );
  return (
    <Marco<ReporteKardexVista>
      periodo={periodo} archivo="kardex" listo={productoId !== ''} controles={controles}
      entrada={{ tipo: 'kardex', productoId, ...(ubicacionId !== TODOS ? { ubicacionId } : {}) }}
      nota="Cada entrada y salida de un producto, almacén por almacén, con lo que quedaba después de cada una."
    >
      {(v) => {
        const conCosto = v.ubicaciones.some((u) => u.lineas.some((l) => l.costoUnitCentavos !== undefined));
        return v.ubicaciones.length === 0 ? <p class="texto-suave">Este producto no tiene movimientos.</p> : (
          <>
            {v.ubicaciones.map((u) => (
              <section key={u.ubicacionId} class="reporte-moneda" aria-label={nombreAlmacen(u.ubicacionId)}>
                <h3>{nombreAlmacen(u.ubicacionId)}</h3>
                <Cifras items={[{ titulo: 'Había al empezar', valor: cantidad(u.saldoInicial) }, { titulo: 'Entraron', valor: num(u.entradas) }, { titulo: 'Salieron', valor: num(u.salidas) }, { titulo: 'Había al terminar', valor: cantidad(u.saldoFinal) }]} />
                {u.coincide === false && <Alerta tipo="info">El saldo guardado no coincide con el calculado en este almacén. Avise al administrador.</Alerta>}
                <Tabla
                  titulo={`Movimientos de ${nombreAlmacen(u.ubicacionId)}`} filas={u.lineas.map((l, i) => ({ ...l, i }))} clave={(l) => String(l.i)} porPagina={50} vacio={{ titulo: 'Sin movimientos en el período' }}
                  columnas={[
                    { id: 'fecha', titulo: 'Fecha', valor: (l) => l.fechaMs, celda: (l) => fecha(l.fechaMs), ordenable: true },
                    { id: 'op', titulo: 'Operación', valor: (l) => nombreTipo(l.tipo), encabezadoFila: true },
                    { id: 'ref', titulo: 'Referencia', valor: (l) => referenciaLegible(l.referencia) },
                    { id: 'mov', titulo: 'Movimiento', valor: (l) => l.delta, celda: (l) => (l.delta > 0 ? `+${num(l.delta)}` : num(l.delta)), numerica: true },
                    { id: 'saldo', titulo: 'Saldo', valor: (l) => l.saldo ?? -1, celda: (l) => cantidad(l.saldo), numerica: true },
                    ...(conCosto ? [{ id: 'costo', titulo: `Costo unitario (${v.monedaCosto})`, valor: (l: { costoUnitCentavos?: number }) => l.costoUnitCentavos ?? 0, celda: (l: { costoUnitCentavos?: number }) => con(l.costoUnitCentavos, v.monedaCosto), numerica: true }] : []),
                  ]}
                />
              </section>
            ))}
          </>
        );
      }}
    </Marco>
  );
}

// ---- Valorización ----

function ReporteValorizacion({ periodo }: { periodo: Periodo }): JSX.Element {
  return (
    <Marco<ReporteValorizacionVista> periodo={periodo} archivo="valorizacion" usaPeriodo={false} entrada={{ tipo: 'valorizacion' }} nota="Cuánto vale hoy lo que hay en el inventario. No depende del período: es una foto de este momento.">
      {(v) => (
        <>
          <Cifras items={[
            ...(v.totalCosto === undefined ? [] : [{ titulo: 'A costo vigente', valor: v.totalCosto === null ? TEXTO_OCULTO : con(v.totalCosto.centavos, v.totalCosto.moneda) }]),
            ...v.totalesPorMercado.map((m) => ({ titulo: `A precio de lista (${m.nombre}, ${m.moneda})`, valor: m.centavos === null ? TEXTO_OCULTO : con(m.centavos, m.moneda) })),
          ]} />
          <p class="texto-suave">{'Los valores son a precio de lista, no lo cobrado.'}</p>
          {v.totalCosto !== undefined && <p class="texto-suave">{ACLARACION_COSTO}</p>}
          {(v.sinCosto ?? 0) > 0 && <Alerta tipo="info">{v.sinCosto} producto(s) no tienen costo: no suman en el valor a costo.</Alerta>}
          {Object.entries(v.sinPrecio).filter(([, n]) => n > 0).map(([m, n]) => <Alerta key={m} tipo="info">{n} producto(s) no tienen precio en {v.totalesPorMercado.find((x) => x.mercadoId === m)?.nombre ?? m}: no suman en ese valor.</Alerta>)}
          {v.sinCotizacion.length > 0 && <Alerta tipo="info">Falta el tipo de cambio para valorar en: {v.sinCotizacion.map((m) => v.totalesPorMercado.find((x) => x.mercadoId === m)?.nombre ?? m).join(', ')}.</Alerta>}
          <TablaDeReporte titulo="Valor del inventario" tabla={tablaReporteInventario(v)} />
        </>
      )}
    </Marco>
  );
}

// ---- Rotación: mayor venta, baja rotación y cobertura ----

type VistaRotacion = 'mayor-venta' | 'baja-rotacion' | 'cobertura';
const valorDe = (f: FilaRotacionVista, criterio: CriterioRotacionVista): number => (criterio === 'monto' ? (f.montoCentavos ?? 0) : f.unidades);
const porNombre = (a: FilaRotacionVista, b: FilaRotacionVista): number => a.nombre.localeCompare(b.nombre, 'es');

/** Las filas que muestra cada vista: mayor venta (las que vendieron, de más a menos), baja rotación (con stock, de menos a más), cobertura (con stock, las que antes se acaban). */
export function filasDeRotacion(v: ReporteRotacionVista, vista: VistaRotacion, criterio: CriterioRotacionVista): FilaRotacionVista[] {
  const filas = [...v.filas];
  if (vista === 'mayor-venta') return filas.filter((f) => f.unidades > 0).sort((a, b) => valorDe(b, criterio) - valorDe(a, criterio) || porNombre(a, b));
  const conStock = filas.filter((f) => f.stock === null || f.stock > 0);
  if (vista === 'baja-rotacion') return conStock.sort((a, b) => valorDe(a, criterio) - valorDe(b, criterio) || porNombre(a, b));
  return conStock.filter((f) => f.coberturaDias !== null || f.stock === null).sort((a, b) => (a.coberturaDias ?? Infinity) - (b.coberturaDias ?? Infinity) || porNombre(a, b));
}

const TEXTO_VISTA: Readonly<Record<VistaRotacion, { archivo: string; nota: string; vacio: string }>> = {
  'mayor-venta': { archivo: 'mayor-venta', nota: 'Los productos que más salieron por ventas y pedidos de WhatsApp en los últimos días elegidos, descontando las anulaciones.', vacio: 'No salió ningún producto en este tiempo.' },
  'baja-rotacion': { archivo: 'baja-rotacion', nota: 'Los productos con existencia que menos salieron en los últimos días elegidos. Primero los que no se movieron.', vacio: 'No hay productos con existencia.' },
  cobertura: { archivo: 'cobertura', nota: 'Para cuántos días alcanza la existencia de cada producto si se sigue vendiendo al ritmo de los últimos días elegidos. Primero los que antes se acaban.', vacio: 'Ningún producto con existencia tuvo salidas en este tiempo.' },
};

function ReporteRotacion({ periodo, vista }: { periodo: Periodo; vista: VistaRotacion }): JSX.Element {
  const [dias, setDias] = useState('30');
  const [criterio, setCriterio] = useState<CriterioRotacionVista>('unidades');
  const t = TEXTO_VISTA[vista];
  const controles = (
    <>
      <Selector etiqueta="Últimos" valor={dias} onCambio={setDias} opciones={DIAS} ayuda="Se cuentan hasta el final del período elegido." />
      {vista !== 'cobertura' && (
        <Selector etiqueta="Ordenar por" valor={criterio} onCambio={(x) => setCriterio(x as CriterioRotacionVista)} opciones={[{ valor: 'unidades', texto: 'Unidades' }, { valor: 'monto', texto: 'Monto a precio de lista de hoy' }]} />
      )}
    </>
  );
  const tabla = (v: ReporteRotacionVista): TablaReporte => tablaReporteInventario({ ...v, filas: filasDeRotacion(v, vista, criterio) });
  return (
    <Marco<ReporteRotacionVista> periodo={periodo} archivo={t.archivo} nota={t.nota} controles={controles} entrada={{ tipo: 'rotacion', dias: Number(dias) as 30 | 60 | 90, criterio }} tabla={tabla}>
      {(v) => (
        <>
          {vista !== 'cobertura' && criterio === 'monto' && <p class="texto-suave">Los montos son a precio de lista de hoy ({v.monedaLista}), no lo cobrado.</p>}
          <TablaDeReporte titulo={TITULOS[vista]} tabla={tabla(v)} vacio={t.vacio} />
        </>
      )}
    </Marco>
  );
}
const TITULOS: Readonly<Record<VistaRotacion, string>> = { 'mayor-venta': 'Productos de mayor venta', 'baja-rotacion': 'Productos de baja rotación', cobertura: 'Cobertura de existencias' };

// ---- Sin movimiento y quiebres ----

function ReporteSinMovimiento({ periodo }: { periodo: Periodo }): JSX.Element {
  const [dias, setDias] = useState('30');
  return (
    <Marco<ReporteSinMovimientoVista>
      periodo={periodo} archivo="sin-movimiento" entrada={{ tipo: 'sin-movimiento', dias: Number(dias) as 30 | 60 | 90 }}
      nota="Productos con existencia que no tuvieron ninguna entrada ni salida en los últimos días elegidos: plata parada en el estante."
      controles={<Selector etiqueta="Sin moverse en los últimos" valor={dias} onCambio={setDias} opciones={DIAS} ayuda="Se cuentan hasta el final del período elegido." />}
    >
      {(v) => v.filas === null ? <Alerta tipo="info">{OCULTO_POR_CONTEO}</Alerta> : (
        <>
          <p>{v.total === 1 ? '1 producto sin movimiento.' : `${num(v.total ?? 0)} productos sin movimiento.`}{(v.total ?? 0) > v.filas.length && ` Se muestran los primeros ${num(v.filas.length)}.`}</p>
          <TablaDeReporte titulo="Productos sin movimiento" tabla={tablaReporteInventario(v)} vacio="Todos los productos con existencia tuvieron movimiento." />
        </>
      )}
    </Marco>
  );
}

function ReporteQuiebres({ periodo }: { periodo: Periodo }): JSX.Element {
  return (
    <Marco<ReporteQuiebresVista> periodo={periodo} archivo="quiebres" entrada={{ tipo: 'quiebres' }} nota="Las veces que un producto se agotó en el período, qué lo agotó y si ya se repuso.">
      {(v) => v.quiebres === null ? <Alerta tipo="info">{OCULTO_POR_CONTEO}</Alerta> : <TablaDeReporte titulo="Productos que se agotaron" tabla={tablaReporteInventario(v)} vacio="Ningún producto se agotó en este período." />}
    </Marco>
  );
}

// ---- Operaciones: ingresos, traspasos, ajustes, mermas y conteos ----

const TEXTO_OPERACION: Readonly<Record<SubtipoOperacionVista, { archivo: string; titulo: string; nota: string; vacio: string }>> = {
  ingreso: { archivo: 'ingresos-de-mercaderia', titulo: 'Ingresos de mercadería (a costo vigente)', nota: `Mercadería que entró a los almacenes. ${ACLARACION_COSTO}`, vacio: 'No entró mercadería en este período.' },
  traspaso: { archivo: 'traspasos', titulo: 'Traspasos entre almacenes', nota: 'Mercadería que pasó de un almacén a otro: sale de uno (cantidad negativa) y entra al otro (positiva).', vacio: 'No hubo traspasos en este período.' },
  ajuste: { archivo: 'ajustes', titulo: 'Ajustes de existencia', nota: 'Correcciones hechas a mano a la existencia de un producto.', vacio: 'No hubo ajustes en este período.' },
  merma: { archivo: 'mermas', titulo: 'Mermas', nota: 'Productos dañados o perdidos que se dieron de baja del inventario.', vacio: 'No hubo mermas en este período.' },
  conteo: { archivo: 'conteos-con-diferencias', titulo: 'Conteos con diferencias', nota: 'Lo que cambió en las existencias al cerrar cada conteo físico: cuánto faltaba o sobraba de cada producto.', vacio: 'Ningún conteo cerrado dejó diferencias en este período.' },
};

function ReporteOperaciones({ periodo, subtipo }: { periodo: Periodo; subtipo: SubtipoOperacionVista }): JSX.Element {
  const [ubicacionId, setUbicacionId] = useState<UbicacionId | typeof TODOS>(TODOS);
  const t = TEXTO_OPERACION[subtipo];
  return (
    <Marco<ReporteOperacionesVista>
      periodo={periodo} archivo={t.archivo} nota={t.nota} entrada={{ tipo: 'operaciones', subtipo, ...(ubicacionId !== TODOS ? { ubicacionId } : {}) }}
      controles={<Selector etiqueta="Almacén" valor={ubicacionId} onCambio={(x) => setUbicacionId(x as UbicacionId | typeof TODOS)} opciones={[{ valor: TODOS, texto: 'Todos los almacenes' }, ...OPCIONES_ALMACEN]} />}
    >
      {(v) => (
        <>
          <Cifras items={[
            { titulo: 'Entraron', valor: num(v.totales.entraron) },
            { titulo: 'Salieron', valor: num(v.totales.salieron) },
            ...(v.totales.valorNeto === undefined ? [] : [{ titulo: 'Valor a costo', valor: con(v.totales.valorNeto.centavos, v.totales.valorNeto.moneda) }]),
          ]} />
          {v.totales.valorNeto !== undefined && v.totales.valorNeto.movimientosSinCosto > 0 && <Alerta tipo="info">{v.totales.valorNeto.movimientosSinCosto} movimiento(s) son de productos sin costo y no suman en el valor.</Alerta>}
          {v.porOperacion !== undefined && v.porOperacion.length > 0 && (
            <Tabla
              titulo="Cada conteo cerrado" filas={v.porOperacion} clave={(o) => o.operacionId} porPagina={25}
              columnas={[
                { id: 'fecha', titulo: 'Fecha', valor: (o) => o.fechaMs, celda: (o) => fecha(o.fechaMs), ordenable: true },
                { id: 'op', titulo: 'Conteo', valor: (o) => `Conteo del ${fecha(o.fechaMs)}`, encabezadoFila: true },
                { id: 'dif', titulo: 'Productos con diferencia', valor: (o) => o.diferencias, numerica: true },
                { id: 'entraron', titulo: 'Sobraban', valor: (o) => o.entraron, numerica: true },
                { id: 'salieron', titulo: 'Faltaban', valor: (o) => o.salieron, numerica: true },
                ...(v.porOperacion.some((o) => o.valorNetoCentavos !== undefined) ? [{ id: 'valor', titulo: 'Valor a costo', valor: (o: { valorNetoCentavos?: number }) => o.valorNetoCentavos ?? 0, celda: (o: { valorNetoCentavos?: number }) => con(o.valorNetoCentavos, v.totales.valorNeto?.moneda), numerica: true }] : []),
              ]}
            />
          )}
          <TablaDeReporte titulo={t.titulo} tabla={tablaReporteInventario(v)} vacio={t.vacio} />
        </>
      )}
    </Marco>
  );
}

// ---- Pedidos de WhatsApp por estado ----

const conRecibo = (v: ReportePedidosVista): number => v.porEstado.reduce((n, e) => n + (e.conVenta ?? 0), 0);

function ReportePedidos({ periodo }: { periodo: Periodo }): JSX.Element {
  return (
    <Marco<ReportePedidosVista> periodo={periodo} archivo="pedidos-de-whatsapp" entrada={{ tipo: 'pedidos' }} nota={`Pedidos que llegaron por WhatsApp: confirmados, anulados y rechazados por falta de existencia. ${ACLARACION_LISTA}`}>
      {(v) => (
        <>
          <Cifras items={v.porEstado.map((e) => ({ titulo: NOMBRE_ESTADO_PEDIDO[e.estado], valor: `${num(e.pedidos)} (${num(e.unidades)} unid.)${(e.conVenta ?? 0) > 0 ? ` · ${num(e.conVenta ?? 0)} con recibo` : ''}` }))} />
          {v.aPrecioLista.map((m) => (
            <Cifras key={m.moneda} items={[
              { titulo: `Confirmado a precio de lista (${m.moneda})`, valor: con(m.confirmadoCentavos, m.moneda) },
              { titulo: 'Anulado', valor: con(m.anuladoCentavos, m.moneda) },
              { titulo: 'Neto', valor: con(m.netoCentavos, m.moneda) },
            ]} />
          ))}
          {conRecibo(v) > 0 && <Alerta tipo="info">{conRecibo(v) === 1 ? '1 pedido' : `${num(conRecibo(v))} pedidos`} con recibo: su monto está en los reportes de ventas y no entra en «A precio de lista».</Alerta>}
          {v.sinValor > 0 && <Alerta tipo="info">{v.sinValor === 1 ? '1 pedido no tiene monto' : `${v.sinValor} pedidos no tienen monto`}: no suma en los valores.</Alerta>}
          {v.parciales > 0 && <Alerta tipo="info">{v.parciales === 1 ? '1 pedido tiene un monto parcial' : `${v.parciales} pedidos tienen un monto parcial`}: no todos sus productos tenían precio.</Alerta>}
          <TablaDeReporte titulo="Pedidos de WhatsApp" tabla={tablaReporteInventario(v)} vacio="No llegaron pedidos de WhatsApp en este período." />
        </>
      )}
    </Marco>
  );
}

// ---- Series y garantías ----

function ReporteGarantias({ periodo }: { periodo: Periodo }): JSX.Element {
  return (
    <Marco<ReporteGarantiasVista> periodo={periodo} archivo="series-y-garantias" usaPeriodo={false} entrada={{ tipo: 'garantias' }} nota="Los productos con número de serie y sus garantías. No depende del período: muestra cómo están hoy.">
      {(v) => (
        <>
          <Cifras items={[{ titulo: 'En existencia', valor: cantidad(v.conteo.disponible) }, { titulo: 'Vendidas', valor: num(v.conteo.vendida) }, { titulo: 'Dadas de baja por merma', valor: num(v.conteo.merma) }]} />
          <TablaDeReporte titulo="Garantías de las unidades vendidas" tabla={tablaReporteInventario(v)} vacio="No hay unidades vendidas con garantía." />
        </>
      )}
    </Marco>
  );
}

// ---- La lista que monta la página Reportes ----

const INVENTARIO = 'Inventario';
const de = (id: string, titulo: string, descripcion: string, Componente: (p: { periodo: Periodo }) => JSX.Element, pantalla: 'inventario' | 'mermas' = 'inventario'): ReporteDef => ({ id, grupo: INVENTARIO, titulo, descripcion, pantalla, Componente });
const rotacion = (vista: VistaRotacion) => ({ periodo }: { periodo: Periodo }): JSX.Element => <ReporteRotacion periodo={periodo} vista={vista} />;
const operacion = (subtipo: SubtipoOperacionVista) => ({ periodo }: { periodo: Periodo }): JSX.Element => <ReporteOperaciones periodo={periodo} subtipo={subtipo} />;

/** Reportes de Inventarios, en el orden del índice (uno por tipo de reporte). */
export const REPORTES_INVENTARIO: readonly ReporteDef[] = [
  de('inv-kardex', 'Kardex de un producto', 'Cada entrada y salida de un producto, con lo que quedaba después de cada una.', ReporteKardex),
  de('inv-valorizacion', 'Valor del inventario', 'Cuánto vale hoy lo que hay en los almacenes, a costo y a precio de lista.', ReporteValorizacion),
  de('inv-mayor-venta', 'Productos de mayor venta', 'Los que más salieron en los últimos 30, 60 o 90 días.', rotacion('mayor-venta')),
  de('inv-baja-rotacion', 'Productos de baja rotación', 'Los que menos se mueven y tienen existencia.', rotacion('baja-rotacion')),
  de('inv-cobertura', 'Cobertura de existencias', 'Para cuántos días alcanza lo que hay de cada producto.', rotacion('cobertura')),
  de('inv-sin-movimiento', 'Productos sin movimiento', 'Productos con existencia que no se movieron en 30, 60 o 90 días.', ReporteSinMovimiento),
  de('inv-quiebres', 'Productos que se agotaron', 'Cuándo se agotó cada producto, qué lo agotó y si ya se repuso.', ReporteQuiebres),
  de('inv-ingresos', 'Ingresos de mercadería (a costo vigente)', 'La mercadería que entró a los almacenes en el período.', operacion('ingreso')),
  de('inv-traspasos', 'Traspasos entre almacenes', 'Lo que pasó de un almacén a otro.', operacion('traspaso')),
  de('inv-ajustes', 'Ajustes de existencia', 'Correcciones hechas a mano a las existencias.', operacion('ajuste')),
  de('inv-mermas', 'Mermas del período', 'Productos dañados o perdidos que se dieron de baja.', operacion('merma'), 'mermas'),
  de('inv-conteos', 'Conteos con diferencias', 'Lo que faltaba o sobraba al cerrar cada conteo físico.', operacion('conteo')),
  de('inv-pedidos', 'Pedidos de WhatsApp por estado', 'Pedidos confirmados, anulados y rechazados por falta de existencia, a precio de lista.', ReportePedidos),
  de('inv-garantias', 'Series y garantías', 'Unidades con número de serie y cuándo vence la garantía de las vendidas.', ReporteGarantias),
];

