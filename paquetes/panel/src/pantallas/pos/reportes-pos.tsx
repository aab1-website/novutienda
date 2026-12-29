import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { Periodo } from '@novutienda/nucleo';
import type {
  AgrupacionReporteVista, FilaAnulacionVista, FilaCajaVista, FilaCierreVista, FilaCreditoVista, FilaDescuentoVista, FilaMedioVista, FilaProductoVista, FilaVentasVista, MedioPago, ReporteVentasClaveVista,
  FilaMargenVista, FilaMultaVista, ReporteVentasMedioVista, ReporteVentasProductoVista, TramoCreditoVista, UsuarioVista,
} from '../../api/tipos.js';
import type { Contrato } from '../../api/contrato.js';
import { Alerta, Boton, Cargando, ErrorCarga, fechaHora } from '../../ui/comun.js';
import { useApp } from '../../ui/contexto.js';
import { useAccion, useCarga } from '../../ui/hooks.js';
import { Tabla, type ColumnaTabla } from '../../ui/tabla.js';
import { ORIGEN_WHATSAPP, TEXTO_WHATSAPP } from '../../util/acciones-auditoria.js';
import { descargarTexto } from '../../util/csv.js';
import { formatearMonto } from '../../util/dinero.js';

// Reportes de ventas y caja de un período para la página Reportes (Central): cada uno es un componente que recibe `{ periodo }`,
// pide su reporte al servidor y lo muestra por moneda (nunca se suman monedas distintas) con su fila de totales y su botón de CSV.
// Las cifras y el CSV los arma el servidor: el navegador no suma ni arma archivos. El margen solo lo ve el administrador. El vendedor
// (rol caj) no ve nada ni llama al servidor.

/**
 * Forma de un reporte del índice: la misma que `ReporteDef` de `pantallas/reportes.tsx` (PR de Central, aún sin fusionar). Cuando
 * esté en main, este tipo se reemplaza por su import.
 */
export interface ReporteDef {
  readonly id: string;
  readonly grupo: string;
  readonly titulo: string;
  readonly descripcion: string;
  /** Pantalla que el rol debe poder ver (y cuyo módulo debe estar encendido) para que el reporte aparezca. */
  readonly pantalla: string;
  readonly destino?: string;
  readonly Componente?: (p: { periodo: Periodo }) => JSX.Element | null;
}

const NOMBRE_MONEDA: Readonly<Record<string, string>> = { BOB: 'Bolivianos', USD: 'Dólares', ARS: 'Pesos argentinos' };
const nombreMoneda = (m: string): string => NOMBRE_MONEDA[m] ?? m;
const NOMBRE_MEDIO: Readonly<Record<MedioPago, string>> = { efectivo: 'Efectivo', qr: 'QR', transferencia: 'Transferencia', credito: 'Crédito' };
const NOMBRE_TRAMO: Readonly<Record<TramoCreditoVista, string>> = { '0-30': '0 a 30 días', '31-60': '31 a 60 días', '61-90': '61 a 90 días', '>90': 'Más de 90 días' };
const TRAMOS: readonly TramoCreditoVista[] = ['0-30', '31-60', '61-90', '>90'];
const SIN_MOVIMIENTOS = 'No hubo movimientos en este período.';
const AVISO_TRUNCADO = 'Hay más movimientos de los que se pueden mostrar: las cifras son parciales; acorte el período.';
const DESTINO_CREDITOS = '#/venta/creditos';

const veces = (n: number, uno: string, varias: string): string => `${n} ${n === 1 ? uno : varias}`;
const claveDeCaja = (id: string): string => (id === ORIGEN_WHATSAPP ? TEXTO_WHATSAPP : `Caja ${id}`);
const claveDeTurno = (id: string): string => (id === ORIGEN_WHATSAPP ? TEXTO_WHATSAPP : `Turno ${id.slice(0, 8)}`);

type Llamar = ReturnType<typeof useApp>['api']['llamar'];
type EntradaCsv = Contrato['exportarReporteCsv']['entrada'];

/** El nombre visible de una persona es su correo; si no se conoce, no se inventa (igual que el resto de pantallas del POS). */
function useNombres(activo: boolean): (uid: string) => string {
  const { api } = useApp();
  const usuarios = useCarga(() => (activo ? api.llamar('listarUsuarios', {}).catch((): readonly UsuarioVista[] => []) : Promise.resolve<readonly UsuarioVista[]>([])), [activo]);
  return (uid) => (uid === ORIGEN_WHATSAPP ? TEXTO_WHATSAPP : usuarios.datos?.find((u) => u.uid === uid)?.correo || 'usuario no identificado');
}

interface PropsMarco<T> {
  readonly periodo: Periodo;
  /** Nombre del reporte en el archivo: `novutienda_<archivo>_<desde>_<hasta>.csv`. */
  readonly archivo: string;
  readonly cargar: (llamar: Llamar) => Promise<T>;
  readonly csv: EntradaCsv;
  readonly truncado: (datos: T) => boolean;
  readonly avisoTruncado?: string;
  /** Texto sobre la tabla (qué muestra el reporte). */
  readonly nota?: ((datos: T) => string | undefined) | undefined;
  /** Sin fecha de período (créditos): el archivo lleva la fecha de hoy. */
  readonly sinPeriodo?: boolean;
  readonly children: (datos: T, nombreDe: (uid: string) => string) => ComponentChildren;
}

/** Carga, errores, aviso de «truncado», botón «Descargar CSV» y los nombres de las personas, comunes a todos los reportes. */
function Marco<T>(p: PropsMarco<T>): JSX.Element | null {
  const { api, usuario } = useApp();
  const veTodo = usuario.rol !== 'caj';
  const { periodo } = p;
  const carga = useCarga(() => (veTodo ? p.cargar(api.llamar.bind(api)) : Promise.resolve(null)), [veTodo, periodo.desde, periodo.hasta, periodo.zona, p.archivo]);
  const nombreDe = useNombres(veTodo);
  const accion = useAccion();
  const [csvTruncado, setCsvTruncado] = useState(false);
  if (!veTodo) return null;
  if (carga.error) return <ErrorCarga error={carga.error} reintentar={carga.recargar} />;
  if (carga.cargando || carga.datos === undefined || carga.datos === null) return <Cargando />;
  const datos = carga.datos;
  const hoy = new Date().toISOString().slice(0, 10);
  const nombreArchivo = `novutienda_${p.archivo}_${p.sinPeriodo === true ? hoy : `${periodo.fechaDesde}_${periodo.fechaHasta}`}.csv`;
  const descargar = (): void => {
    setCsvTruncado(false);
    void accion.ejecutar(async () => {
      const r = await api.llamar('exportarReporteCsv', p.csv);
      descargarTexto(nombreArchivo, r.csv);
      if (r.truncado) setCsvTruncado(true);
    });
  };
  const nota = p.nota?.(datos);
  return (
    <div class="reporte">
      {p.truncado(datos) && <Alerta tipo="info">{p.avisoTruncado ?? AVISO_TRUNCADO}</Alerta>}
      {nota !== undefined && <p class="texto-suave">{nota}</p>}
      {p.children(datos, nombreDe)}
      {accion.error && <Alerta>{accion.error}</Alerta>}
      {csvTruncado && <Alerta tipo="info">El archivo está incompleto: hay más datos de los que caben en una descarga. Elija un período más corto.</Alerta>}
      <p>
        <Boton variante="secundario" onClick={descargar} ocupado={accion.ocupado}>Descargar CSV</Boton>
      </p>
    </div>
  );
}

interface Total { readonly titulo: string; readonly valor: ComponentChildren }

/** Un bloque por moneda: su tabla de filas y, debajo, su fila de totales. Nunca se suman monedas distintas. */
function PorMoneda<F extends { readonly moneda: string }>(p: {
  readonly titulo: string;
  readonly monedas: readonly string[];
  readonly filas: readonly F[];
  readonly clave: (f: F) => string;
  readonly columnas: readonly ColumnaTabla<F>[];
  readonly totales: (moneda: string) => readonly Total[];
  readonly vacio?: string;
}): JSX.Element {
  if (p.monedas.length === 0) return <p class="texto-suave">{p.vacio ?? SIN_MOVIMIENTOS}</p>;
  return (
    <>
      {p.monedas.map((m) => (
        <section key={m} class="reporte-moneda" aria-label={nombreMoneda(m)}>
          <h3>{nombreMoneda(m)}</h3>
          <Tabla titulo={`${p.titulo} en ${nombreMoneda(m)}`} filas={p.filas.filter((f) => f.moneda === m)} clave={p.clave} columnas={p.columnas} porPagina={50} />
          <table class="tabla tabla-desplazar reporte-totales">
            <caption class="solo-lectores">{`Totales en ${nombreMoneda(m)}`}</caption>
            <thead>
              <tr>
                <th scope="col">Total en {nombreMoneda(m)}</th>
                {p.totales(m).map((t) => <th key={t.titulo} scope="col" class="num">{t.titulo}</th>)}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Total</th>
                {p.totales(m).map((t) => <td key={t.titulo} class="num">{t.valor}</td>)}
              </tr>
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

const monedasDe = (totales: Readonly<Record<string, unknown>>): string[] => Object.keys(totales);
const con = (n: number, m: string): string => formatearMonto(n, m);
const periodoDe = (p: Periodo): { desde: string; hasta: string; zona: string } => ({ desde: p.desde, hasta: p.hasta, zona: p.zona });
const fechaDe = (ms: number): string => fechaHora(ms);

// ---- Ventas por vendedor, caja, turno, moneda, medio, producto, categoría y marca ----

const TITULO_CLAVE: Readonly<Record<AgrupacionReporteVista, string>> = {
  vendedor: 'Vendedor', caja: 'Caja', turno: 'Turno', moneda: 'Moneda', medio: 'Medio de pago', producto: 'Producto', categoria: 'Categoría', marca: 'Marca',
};

const ARCHIVO_VENTAS: Readonly<Record<AgrupacionReporteVista, string>> = {
  vendedor: 'ventas-por-vendedor', caja: 'ventas-por-caja', turno: 'ventas-por-turno', moneda: 'ventas-por-moneda', medio: 'ventas-por-medio-de-pago',
  producto: 'ventas-por-producto', categoria: 'ventas-por-categoria', marca: 'ventas-por-marca',
};

function TablaVentasClave({ r, agrupacion, nombreDe }: { r: ReporteVentasClaveVista; agrupacion: AgrupacionReporteVista; nombreDe: (uid: string) => string }): JSX.Element {
  const texto = (f: FilaVentasVista): string => (agrupacion === 'vendedor' ? nombreDe(f.clave) : agrupacion === 'caja' ? claveDeCaja(f.clave) : agrupacion === 'turno' ? claveDeTurno(f.clave) : nombreMoneda(f.clave));
  const cols: ColumnaTabla<FilaVentasVista>[] = [
    { id: 'clave', titulo: TITULO_CLAVE[agrupacion], valor: texto, encabezadoFila: true, ordenable: true },
    { id: 'ventas', titulo: 'Ventas', valor: (f) => f.ventas, numerica: true, ordenable: true },
    { id: 'bruto', titulo: 'Venta bruta', valor: (f) => f.bruto, celda: (f) => con(f.bruto, f.moneda), numerica: true, ordenable: true },
    { id: 'descuentos', titulo: 'Descuentos', valor: (f) => f.descuentos, celda: (f) => con(f.descuentos, f.moneda), numerica: true, ordenable: true },
    { id: 'total', titulo: 'Total vendido', valor: (f) => f.total, celda: (f) => con(f.total, f.moneda), numerica: true, ordenable: true },
    { id: 'anulado', titulo: 'Anulado', valor: (f) => f.anulado, celda: (f) => con(f.anulado, f.moneda), numerica: true, ordenable: true },
    { id: 'neto', titulo: 'Neto', valor: (f) => f.neto, celda: (f) => <strong>{con(f.neto, f.moneda)}</strong>, numerica: true, ordenable: true },
  ];
  return (
    <PorMoneda
      titulo={`Ventas por ${TITULO_CLAVE[agrupacion].toLowerCase()}`}
      monedas={monedasDe(r.totales)}
      filas={r.filas}
      clave={(f) => `${f.moneda}/${f.clave}`}
      columnas={cols}
      totales={(m) => {
        const t = r.totales[m];
        return t === undefined ? [] : [
          { titulo: 'Ventas', valor: t.ventas }, { titulo: 'Venta bruta', valor: con(t.bruto, m) }, { titulo: 'Descuentos', valor: con(t.descuentos, m) },
          { titulo: 'Total vendido', valor: con(t.total, m) }, { titulo: 'Anulado', valor: con(t.anulado, m) }, { titulo: 'Neto', valor: <strong>{con(t.neto, m)}</strong> },
        ];
      }}
    />
  );
}

/** Con ventas por WhatsApp, el total dice de dónde sale; si además suma crédito (que no se cobró todavía), no se llama «cobrado». */
function tituloTotalMedios(filas: readonly FilaMedioVista[], moneda: string): string {
  const propias = filas.filter((f) => f.moneda === moneda);
  if (!propias.some((f) => f.origen !== undefined)) return 'Cobrado';
  return propias.some((f) => f.clave === 'credito' && f.cobrado !== 0) ? 'Total en caja y por WhatsApp (incluye crédito)' : 'Cobrado en caja y por WhatsApp';
}

function TablaVentasMedio({ r }: { r: ReporteVentasMedioVista }): JSX.Element {
  const cols: ColumnaTabla<FilaMedioVista>[] = [
    { id: 'medio', titulo: 'Medio de pago', valor: (f) => (f.origen === undefined ? NOMBRE_MEDIO[f.clave] : `${NOMBRE_MEDIO[f.clave]} (${TEXTO_WHATSAPP})`), encabezadoFila: true, ordenable: true },
    { id: 'cobrado', titulo: 'Cobrado', valor: (f) => f.cobrado, celda: (f) => con(f.cobrado, f.moneda), numerica: true, ordenable: true },
  ];
  return (
    <PorMoneda titulo="Cobrado por medio de pago" monedas={monedasDe(r.totales)} filas={r.filas} clave={(f) => `${f.moneda}/${f.clave}/${f.origen ?? 'caja'}`} columnas={cols}
      totales={(m) => [{ titulo: tituloTotalMedios(r.filas, m), valor: <strong>{con(r.totales[m]?.cobrado ?? 0, m)}</strong> }]} />
  );
}

function TablaVentasProducto({ r, agrupacion }: { r: ReporteVentasProductoVista; agrupacion: AgrupacionReporteVista }): JSX.Element {
  const cols: ColumnaTabla<FilaProductoVista>[] = [
    { id: 'nombre', titulo: TITULO_CLAVE[agrupacion], valor: (f) => f.nombre, encabezadoFila: true, ordenable: true },
    { id: 'unidades', titulo: 'Unidades', valor: (f) => f.unidades, numerica: true, ordenable: true },
    { id: 'importe', titulo: 'Importe', valor: (f) => f.importe, celda: (f) => con(f.importe, f.moneda), numerica: true, ordenable: true },
  ];
  return (
    <PorMoneda titulo={`Ventas por ${TITULO_CLAVE[agrupacion].toLowerCase()}`} monedas={monedasDe(r.totales)} filas={r.filas} clave={(f) => `${f.moneda}/${f.clave}`} columnas={cols}
      totales={(m) => [{ titulo: 'Unidades', valor: r.totales[m]?.unidades ?? 0 }, { titulo: 'Importe', valor: <strong>{con(r.totales[m]?.importe ?? 0, m)}</strong> }]} />
  );
}

const SUMAN_WHATSAPP: readonly AgrupacionReporteVista[] = ['moneda', 'producto', 'categoria', 'marca'];
const INCLUYE_WHATSAPP = 'Incluye las ventas de caja y las de WhatsApp.';

/** Ventas del período agrupadas por vendedor, caja, turno, moneda, medio de pago, producto, categoría o marca. */
export function ReporteVentas({ periodo, agrupacion }: { periodo: Periodo; agrupacion: AgrupacionReporteVista }): JSX.Element | null {
  return (
    <Marco
      periodo={periodo}
      archivo={ARCHIVO_VENTAS[agrupacion]}
      cargar={(llamar) => llamar('reporteVentas', { ...periodoDe(periodo), agrupacion })}
      csv={{ reporte: 'ventas', agrupacion, ...periodoDe(periodo) }}
      truncado={(d) => d.truncado}
      nota={(d) => {
        const avisos = [
          ...('nota' in d && typeof d.nota === 'string' ? [`Agrupado ${d.nota}: si cambió la categoría o la marca de un producto, sus ventas pasadas se cuentan con la actual.`] : []),
          // Por vendedor, caja, turno o medio, WhatsApp tiene su propia fila; en estas agrupaciones va sumado.
          ...(SUMAN_WHATSAPP.includes(agrupacion) && Object.values(d.resumen?.porMoneda ?? {}).some((m) => m.whatsapp !== undefined) ? [INCLUYE_WHATSAPP] : []),
        ];
        return avisos.length === 0 ? undefined : avisos.join(' ');
      }}
    >
      {(d, nombreDe) =>
        agrupacion === 'medio' ? <TablaVentasMedio r={d as ReporteVentasMedioVista} />
        : agrupacion === 'producto' || agrupacion === 'categoria' || agrupacion === 'marca' ? <TablaVentasProducto r={d as ReporteVentasProductoVista} agrupacion={agrupacion} />
        : <TablaVentasClave r={d as ReporteVentasClaveVista} agrupacion={agrupacion} nombreDe={nombreDe} />}
    </Marco>
  );
}

// ---- Anulaciones ----

function devuelto(f: FilaAnulacionVista): string {
  const partes = (['efectivo', 'qr', 'transferencia'] as const).filter((m) => f.reembolsos[m] > 0).map((m) => `${NOMBRE_MEDIO[m]} ${con(f.reembolsos[m], f.moneda)}`);
  if (f.creditoCancelado > 0) partes.push(`Crédito cancelado ${con(f.creditoCancelado, f.moneda)}`);
  return partes.length === 0 ? 'Nada' : partes.join(' · ');
}

export function ReporteAnulaciones({ periodo }: { periodo: Periodo }): JSX.Element | null {
  return (
    <Marco periodo={periodo} archivo="anulaciones" cargar={(llamar) => llamar('reporteAnulaciones', periodoDe(periodo))} csv={{ reporte: 'anulaciones', ...periodoDe(periodo) }} truncado={(d) => d.truncado}>
      {(d, nombreDe) => {
        const cols: ColumnaTabla<FilaAnulacionVista>[] = [
          { id: 'fecha', titulo: 'Fecha y hora', valor: (f) => f.creadoEnMs, celda: (f) => fechaDe(f.creadoEnMs), ordenable: true },
          { id: 'recibo', titulo: 'Recibo', valor: (f) => f.recibo || 'Sin recibo', encabezadoFila: true },
          { id: 'total', titulo: 'Total anulado', valor: (f) => f.total, celda: (f) => con(f.total, f.moneda), numerica: true, ordenable: true },
          { id: 'motivo', titulo: 'Motivo', valor: (f) => f.motivo },
          { id: 'pidio', titulo: 'Lo pidió', valor: (f) => nombreDe(f.solicitadoPor) },
          { id: 'aprobo', titulo: 'Lo aprobó', valor: (f) => nombreDe(f.aprobadoPor) },
          { id: 'devuelto', titulo: 'Se devolvió', valor: devuelto },
        ];
        return (
          <PorMoneda titulo="Anulaciones" monedas={monedasDe(d.totales)} filas={d.filas} clave={(f) => f.ventaId} columnas={cols} vacio="No hubo anulaciones en este período."
            totales={(m) => [{ titulo: 'Anulaciones', valor: d.totales[m]?.cantidad ?? 0 }, { titulo: 'Total anulado', valor: <strong>{con(d.totales[m]?.total ?? 0, m)}</strong> }]} />
        );
      }}
    </Marco>
  );
}

// ---- Descuentos ----

export function ReporteDescuentos({ periodo }: { periodo: Periodo }): JSX.Element | null {
  return (
    <Marco periodo={periodo} archivo="descuentos" cargar={(llamar) => llamar('reporteDescuentos', periodoDe(periodo))} csv={{ reporte: 'descuentos', ...periodoDe(periodo) }} truncado={(d) => d.truncado}>
      {(d, nombreDe) => {
        const aprobo = (f: FilaDescuentoVista): string => (f.aprobadoPor === null ? 'Dentro del tope del vendedor' : nombreDe(f.aprobadoPor));
        const cols: ColumnaTabla<FilaDescuentoVista>[] = [
          { id: 'fecha', titulo: 'Fecha y hora', valor: (f) => f.creadoEnMs, celda: (f) => fechaDe(f.creadoEnMs), ordenable: true },
          { id: 'recibo', titulo: 'Recibo', valor: (f) => f.recibo, encabezadoFila: true },
          { id: 'vendedor', titulo: 'Vendedor', valor: (f) => nombreDe(f.cajeroUid) },
          { id: 'subtotal', titulo: 'Subtotal', valor: (f) => f.subtotal, celda: (f) => con(f.subtotal, f.moneda), numerica: true, ordenable: true },
          { id: 'descuento', titulo: 'Descuento', valor: (f) => f.descuento, celda: (f) => con(f.descuento, f.moneda), numerica: true, ordenable: true },
          { id: 'motivo', titulo: 'Motivo', valor: (f) => f.motivo },
          { id: 'aprobo', titulo: 'Lo aprobó', valor: aprobo },
          { id: 'estado', titulo: 'La venta', valor: (f) => (f.estado === 'anulada' ? 'Anulada' : 'Vigente') },
        ];
        return (
          <PorMoneda titulo="Descuentos" monedas={monedasDe(d.totales)} filas={d.filas} clave={(f) => f.ventaId} columnas={cols} vacio="No hubo ventas con descuento en este período."
            totales={(m) => [{ titulo: 'Ventas con descuento', valor: d.totales[m]?.cantidad ?? 0 }, { titulo: 'Descuento total', valor: <strong>{con(d.totales[m]?.descuento ?? 0, m)}</strong> }]} />
        );
      }}
    </Marco>
  );
}

// ---- Cierres de turno ----

/** Faltante en rojo; sobrante y «cuadra» sin alarma. */
function Diferencia({ d, m }: { d: number; m: string }): JSX.Element {
  if (d < 0) return <span class="texto-error">Faltan {con(-d, m)}</span>;
  if (d > 0) return <span>Sobran {con(d, m)}</span>;
  return <span>Cuadra</span>;
}

export function ReporteCierres({ periodo }: { periodo: Periodo }): JSX.Element | null {
  return (
    <Marco periodo={periodo} archivo="cierres-de-turno" cargar={(llamar) => llamar('reporteCierres', periodoDe(periodo))} csv={{ reporte: 'cierres', ...periodoDe(periodo) }} truncado={(d) => d.truncado}>
      {(d, nombreDe) => {
        const cols: ColumnaTabla<FilaCierreVista>[] = [
          { id: 'cierre', titulo: 'Cerrado', valor: (f) => f.cerradoEnMs, celda: (f) => (<>{fechaDe(f.cerradoEnMs)}{f.estado === 'cerrado_forzado' && <span class="texto-suave"> (cierre forzado)</span>}</>), ordenable: true },
          { id: 'apertura-fecha', titulo: 'Abierto', valor: (f) => f.abiertoEnMs, celda: (f) => fechaDe(f.abiertoEnMs) },
          { id: 'caja', titulo: 'Caja', valor: (f) => claveDeCaja(f.cajaId), encabezadoFila: true },
          { id: 'vendedor', titulo: 'Vendedor', valor: (f) => nombreDe(f.cajeroUid) },
          { id: 'apertura', titulo: 'Con qué abrió', valor: (f) => f.apertura, celda: (f) => con(f.apertura, f.moneda), numerica: true },
          { id: 'esperado', titulo: 'Esperado', valor: (f) => f.esperado, celda: (f) => con(f.esperado, f.moneda), numerica: true },
          { id: 'contado', titulo: 'Contado', valor: (f) => f.contado, celda: (f) => con(f.contado, f.moneda), numerica: true },
          { id: 'diferencia', titulo: 'Diferencia', valor: (f) => f.diferencia, celda: (f) => <Diferencia d={f.diferencia} m={f.moneda} />, numerica: true, ordenable: true },
        ];
        return (
          <PorMoneda titulo="Cierres de turno" monedas={monedasDe(d.totales)} filas={d.filas} clave={(f) => `${f.turnoId}/${f.moneda}`} columnas={cols} vacio="No se cerró ningún turno en este período."
            totales={(m) => {
              const t = d.totales[m];
              return [
                { titulo: 'Turnos', valor: t?.turnos ?? 0 },
                { titulo: 'Faltante', valor: <Diferencia d={t?.faltante ?? 0} m={m} /> },
                { titulo: 'Sobrante', valor: (t?.sobrante ?? 0) > 0 ? `Sobran ${con(t?.sobrante ?? 0, m)}` : 'Sin sobrantes' },
                { titulo: 'Diferencia neta', valor: <strong><Diferencia d={t?.diferencia ?? 0} m={m} /></strong> },
              ];
            }} />
        );
      }}
    </Marco>
  );
}

// ---- Caja del período ----

const NOMBRE_TIPO_CAJA: Readonly<Record<FilaCajaVista['tipo'], string>> = { ingreso: 'Ingreso', egreso: 'Egreso', 'cobro-credito': 'Cobro de crédito' };

export function ReporteCaja({ periodo }: { periodo: Periodo }): JSX.Element | null {
  return (
    <Marco periodo={periodo} archivo="caja-del-periodo" cargar={(llamar) => llamar('reporteCaja', periodoDe(periodo))} csv={{ reporte: 'caja', ...periodoDe(periodo) }} truncado={(d) => d.truncado}>
      {(d, nombreDe) => {
        const cols: ColumnaTabla<FilaCajaVista>[] = [
          { id: 'fecha', titulo: 'Fecha y hora', valor: (f) => f.fecha, celda: (f) => fechaDe(f.fecha), ordenable: true },
          { id: 'tipo', titulo: 'Qué fue', valor: (f) => NOMBRE_TIPO_CAJA[f.tipo], encabezadoFila: true, ordenable: true },
          { id: 'categoria', titulo: 'Tipo', valor: (f) => f.categoria ?? '', ordenable: true },
          { id: 'monto', titulo: 'Monto', valor: (f) => f.monto, celda: (f) => con(f.monto, f.moneda), numerica: true, ordenable: true },
          { id: 'medio', titulo: 'Medio', valor: (f) => (f.medio === null ? '' : NOMBRE_MEDIO[f.medio]) },
          { id: 'banco', titulo: 'Banco', valor: (f) => f.banco ?? '' },
          { id: 'motivo', titulo: 'Motivo', valor: (f) => f.motivo },
          { id: 'estado', titulo: 'Estado', valor: (f) => (f.estado === 'anulado' ? 'Anulado' : 'Vigente'), ordenable: true },
          { id: 'por', titulo: 'Lo registró', valor: (f) => nombreDe(f.registradoPor) },
        ];
        return (
          <PorMoneda titulo="Caja del período" monedas={monedasDe(d.totales)} filas={d.filas} clave={(f) => `${f.fecha}/${f.tipo}/${f.turnoId}/${f.monto}/${f.moneda}`} columnas={cols}
            totales={(m) => {
              const t = d.totales[m];
              const x = (c: { cantidad: number; monto: number } | undefined): string => `${con(c?.monto ?? 0, m)} (${c?.cantidad ?? 0})`;
              return [
                { titulo: 'Ingresos', valor: x(t?.ingresos) }, { titulo: 'Egresos', valor: x(t?.egresos) }, { titulo: 'Cobros de crédito', valor: x(t?.cobrosCredito) },
                { titulo: 'Depósitos en banco', valor: x(t?.depositos) }, { titulo: 'Depósitos luego anulados', valor: x(t?.depositos.luegoAnulados) },
              ];
            }} />
        );
      }}
    </Marco>
  );
}

// ---- Multas del período (por fecha de imposición, con el estado de hoy) ----

const NOMBRE_ESTADO_MULTA: Readonly<Record<FilaMultaVista['estado'], string>> = { pendiente: 'Pendiente de pago', pagada: 'Pagada', anulada: 'Anulada' };

export function ReporteMultas({ periodo }: { periodo: Periodo }): JSX.Element | null {
  return (
    <Marco
      periodo={periodo}
      archivo="multas-del-periodo"
      cargar={(llamar) => llamar('reporteMultas', periodoDe(periodo))}
      csv={{ reporte: 'multas', ...periodoDe(periodo) }}
      truncado={(d) => d.truncado}
      nota={() => 'Son las multas impuestas en el período, con su estado de hoy. Los pagos de multas también salen en «Caja del período».'}
    >
      {(d, nombreDe) => {
        const cols: ColumnaTabla<FilaMultaVista>[] = [
          { id: 'fecha', titulo: 'Impuesta', valor: (f) => f.fecha, celda: (f) => fechaDe(f.fecha), ordenable: true },
          { id: 'vendedor', titulo: 'Multada', valor: (f) => nombreDe(f.vendedorUid), encabezadoFila: true, ordenable: true },
          { id: 'monto', titulo: 'Monto', valor: (f) => f.monto, celda: (f) => con(f.monto, f.moneda), numerica: true, ordenable: true },
          { id: 'motivo', titulo: 'Motivo', valor: (f) => f.motivo },
          { id: 'por', titulo: 'La impuso', valor: (f) => nombreDe(f.impuestaPor) },
          {
            id: 'estado', titulo: 'Estado', valor: (f) => NOMBRE_ESTADO_MULTA[f.estado],
            celda: (f) => (f.pagadaEnMs !== null ? `Pagada el ${fechaDe(f.pagadaEnMs)}` : f.anuladaEnMs !== null ? `Anulada el ${fechaDe(f.anuladaEnMs)}` : NOMBRE_ESTADO_MULTA[f.estado]),
            ordenable: true,
          },
        ];
        const x = (c: { cantidad: number; monto: number }, m: string): string => `${con(c.monto, m)} (${c.cantidad})`;
        const monedas = [...new Set(d.totales.map((t) => t.moneda))];
        return (
          <>
            <PorMoneda titulo="Multas del período" monedas={monedas} filas={d.filas} clave={(f) => f.multaId} columnas={cols} vacio="No se impuso ninguna multa en este período."
              totales={(m) => {
                const de = d.totales.filter((t) => t.moneda === m);
                const suma = (campo: 'impuestas' | 'pagadas' | 'pendientes' | 'anuladas'): { cantidad: number; monto: number } =>
                  ({ cantidad: de.reduce((s, t) => s + t[campo].cantidad, 0), monto: de.reduce((s, t) => s + t[campo].monto, 0) });
                return [
                  { titulo: 'Impuestas', valor: x(suma('impuestas'), m) }, { titulo: 'Pagadas', valor: x(suma('pagadas'), m) },
                  { titulo: 'Pendientes', valor: x(suma('pendientes'), m) }, { titulo: 'Anuladas', valor: x(suma('anuladas'), m) },
                ];
              }} />
            {d.totales.length > 0 && (
              <Tabla
                titulo="Multas por persona"
                filas={d.totales}
                clave={(t) => `${t.vendedorUid}/${t.moneda}`}
                columnas={[
                  { id: 'persona', titulo: 'Persona', valor: (t) => nombreDe(t.vendedorUid), encabezadoFila: true, ordenable: true },
                  { id: 'moneda', titulo: 'Moneda', valor: (t) => nombreMoneda(t.moneda) },
                  { id: 'impuestas', titulo: 'Impuestas', valor: (t) => t.impuestas.monto, celda: (t) => x(t.impuestas, t.moneda), numerica: true },
                  { id: 'pagadas', titulo: 'Pagadas', valor: (t) => t.pagadas.monto, celda: (t) => x(t.pagadas, t.moneda), numerica: true },
                  { id: 'pendientes', titulo: 'Pendientes', valor: (t) => t.pendientes.monto, celda: (t) => x(t.pendientes, t.moneda), numerica: true },
                  { id: 'anuladas', titulo: 'Anuladas', valor: (t) => t.anuladas.monto, celda: (t) => x(t.anuladas, t.moneda), numerica: true },
                ]}
              />
            )}
          </>
        );
      }}
    </Marco>
  );
}

// ---- Créditos pendientes por antigüedad ----

export function ReporteCreditos({ periodo }: { periodo: Periodo }): JSX.Element | null {
  return (
    <Marco
      periodo={periodo}
      archivo="creditos-pendientes"
      sinPeriodo
      cargar={(llamar) => llamar('reporteCreditos', {})}
      csv={{ reporte: 'creditos' }}
      truncado={(d) => d.truncado}
      avisoTruncado="Hay más de 5000 créditos pendientes: esta lista muestra los más recientes y faltan los más antiguos; los totales por antigüedad son parciales."
      nota={() => 'Son los créditos que siguen sin cobrarse hoy, sin importar el período elegido. Para ver quién debe, abra Créditos.'}
    >
      {(d, nombreDe) => {
        const cols: ColumnaTabla<FilaCreditoVista>[] = [
          { id: 'fecha', titulo: 'Otorgado', valor: (f) => f.creadoEnMs, celda: (f) => fechaDe(f.creadoEnMs), ordenable: true },
          { id: 'dias', titulo: 'Antigüedad', valor: (f) => f.diasDeAntiguedad, celda: (f) => veces(f.diasDeAntiguedad, 'día', 'días'), numerica: true, ordenable: true },
          { id: 'tramo', titulo: 'Tramo', valor: (f) => NOMBRE_TRAMO[f.tramo], encabezadoFila: true },
          { id: 'vendedor', titulo: 'Vendedor', valor: (f) => (f.cajeroUid === null ? 'usuario no identificado' : nombreDe(f.cajeroUid)) },
          { id: 'monto', titulo: 'Crédito', valor: (f) => f.monto, celda: (f) => con(f.monto, f.moneda), numerica: true },
          { id: 'cobrado', titulo: 'Ya pagó', valor: (f) => f.cobrado, celda: (f) => con(f.cobrado, f.moneda), numerica: true },
          { id: 'saldo', titulo: 'Debe', valor: (f) => f.saldo, celda: (f) => con(f.saldo, f.moneda), numerica: true, ordenable: true },
        ];
        return (
          <>
            <p><a href={DESTINO_CREDITOS}>Ver en Créditos</a></p>
            <PorMoneda titulo="Créditos pendientes" monedas={monedasDe(d.totales)} filas={d.filas} clave={(f) => f.ventaId} columnas={cols} vacio="No hay créditos pendientes de cobro."
              totales={(m) => {
                const t = d.totales[m];
                return [
                  { titulo: 'Créditos pendientes', valor: t?.cantidad ?? 0 },
                  ...TRAMOS.map((x) => ({ titulo: NOMBRE_TRAMO[x], valor: `${con(t?.tramos[x].saldo ?? 0, m)} (${t?.tramos[x].cantidad ?? 0})` })),
                  { titulo: 'Debe en total', valor: <strong>{con(t?.saldo ?? 0, m)}</strong> },
                ];
              }} />
          </>
        );
      }}
    </Marco>
  );
}

// ---- Margen y utilidad (solo el administrador) ----

const pct = (x: number): string => `${String(x).replace('.', ',')} %`;

function TablaMargen({ d }: { d: { readonly monedaCosto: string; readonly filas: readonly FilaMargenVista[]; readonly totales: { readonly ventas: number; readonly netoConvertido: number; readonly costo: number; readonly margen: number; readonly porcentaje: number }; readonly avisos: readonly string[] } }): JSX.Element {
  const mc = d.monedaCosto;
  const cols: ColumnaTabla<FilaMargenVista>[] = [
    { id: 'moneda', titulo: 'Se vendió en', valor: (f) => nombreMoneda(f.moneda), encabezadoFila: true, ordenable: true },
    { id: 'ventas', titulo: 'Ventas', valor: (f) => f.ventas, numerica: true, ordenable: true },
    { id: 'neto', titulo: 'Neto en esa moneda', valor: (f) => f.neto, celda: (f) => con(f.neto, f.moneda), numerica: true, ordenable: true },
    { id: 'convertido', titulo: `Neto en ${nombreMoneda(mc).toLowerCase()}`, valor: (f) => f.netoConvertido, celda: (f) => con(f.netoConvertido, mc), numerica: true, ordenable: true },
    { id: 'costo', titulo: 'Costo', valor: (f) => f.costo, celda: (f) => con(f.costo, mc), numerica: true, ordenable: true },
    { id: 'margen', titulo: 'Margen', valor: (f) => f.margen, celda: (f) => <strong>{con(f.margen, mc)}</strong>, numerica: true, ordenable: true },
    { id: 'porcentaje', titulo: 'Margen %', valor: (f) => f.porcentaje, celda: (f) => pct(f.porcentaje), numerica: true, ordenable: true },
  ];
  const t = d.totales;
  return (
    <>
      {d.avisos.map((a) => <Alerta key={a} tipo="info">{a}</Alerta>)}
      <section class="reporte-moneda" aria-label={`Margen en ${nombreMoneda(mc)}`}>
        <h3>Todo en {nombreMoneda(mc).toLowerCase()}</h3>
        {d.filas.length === 0 ? <p class="texto-suave">{SIN_MOVIMIENTOS}</p> : <Tabla titulo="Margen por moneda de venta" filas={d.filas} clave={(f) => f.moneda} columnas={cols} porPagina={50} />}
        <table class="tabla tabla-desplazar reporte-totales">
          <caption class="solo-lectores">{`Totales en ${nombreMoneda(mc)}`}</caption>
          <thead>
            <tr>
              <th scope="col">Total en {nombreMoneda(mc)}</th>
              {['Ventas', 'Neto', 'Costo', 'Margen', 'Margen %'].map((x) => <th key={x} scope="col" class="num">{x}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Total</th>
              <td class="num">{t.ventas}</td>
              <td class="num">{con(t.netoConvertido, mc)}</td>
              <td class="num">{con(t.costo, mc)}</td>
              <td class="num"><strong>{con(t.margen, mc)}</strong></td>
              <td class="num">{pct(t.porcentaje)}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </>
  );
}

function MargenAdm({ periodo }: { periodo: Periodo }): JSX.Element | null {
  return (
    <Marco
      periodo={periodo}
      archivo="margen-y-utilidad"
      cargar={(llamar) => llamar('reporteMargen', periodoDe(periodo))}
      csv={{ reporte: 'margen', ...periodoDe(periodo) }}
      truncado={(d) => d.truncado}
      nota={(d) => `El margen es lo vendido menos lo que costó la mercadería, todo en ${nombreMoneda(d.monedaCosto).toLowerCase()}. Las ventas en otra moneda se pasan con la cotización que tenían al venderse; las anulaciones restan venta y costo.`}
    >
      {(d) => <TablaMargen d={d} />}
    </Marco>
  );
}

/** Margen y utilidad del período: solo el administrador (el costo de la mercadería no se muestra a otros roles). */
export function ReporteMargen({ periodo }: { periodo: Periodo }): JSX.Element | null {
  const { usuario } = useApp();
  return usuario.rol === 'adm' ? <MargenAdm periodo={periodo} /> : null;
}

// ---- La lista que monta la página Reportes ----

const VENTAS_Y_CAJA = 'Ventas y caja';
const SEGUN_VIGENTES = 'según la categoría y marca vigentes';
const porAgrupacion = (agrupacion: AgrupacionReporteVista) => ({ periodo }: { periodo: Periodo }): JSX.Element => <ReporteVentas periodo={periodo} agrupacion={agrupacion} />;
const de = (id: string, titulo: string, descripcion: string, Componente: (p: { periodo: Periodo }) => JSX.Element | null, pantalla: 'venta' | 'supervision' | 'configuracion' = 'supervision'): ReporteDef => ({ id, grupo: VENTAS_Y_CAJA, titulo, descripcion, pantalla, Componente });

/** Reportes de ventas y caja del punto de venta, en el orden del índice. */
export const REPORTES_POS: readonly ReporteDef[] = [
  de('ventas-por-vendedor', 'Ventas por vendedor', 'Cuánto vendió cada persona, con descuentos y anulaciones.', porAgrupacion('vendedor')),
  de('ventas-por-caja', 'Ventas por caja', 'Cuánto se vendió en cada caja.', porAgrupacion('caja')),
  de('ventas-por-turno', 'Ventas por turno', 'Cuánto se vendió en cada turno de caja.', porAgrupacion('turno')),
  de('ventas-por-medio', 'Ventas por medio de pago', 'Lo cobrado en efectivo, con QR, por transferencia y a crédito.', porAgrupacion('medio')),
  de('ventas-por-moneda', 'Ventas por moneda', 'Lo vendido en cada moneda, sin convertir.', porAgrupacion('moneda')),
  de('ventas-por-producto', 'Ventas por producto', 'Unidades e importe de cada producto vendido.', porAgrupacion('producto')),
  de('ventas-por-categoria', 'Ventas por categoría', `Unidades e importe por categoría, ${SEGUN_VIGENTES}.`, porAgrupacion('categoria')),
  de('ventas-por-marca', 'Ventas por marca', `Unidades e importe por marca, ${SEGUN_VIGENTES}.`, porAgrupacion('marca')),
  de('anulaciones', 'Anulaciones', 'Ventas anuladas, con quién lo pidió, quién lo aprobó y lo que se devolvió.', ReporteAnulaciones),
  de('descuentos', 'Descuentos', 'Ventas con descuento y quién lo aprobó.', ReporteDescuentos),
  de('cierres-de-turno', 'Cierres de turno', 'Lo esperado y lo contado al cerrar cada turno, con faltantes y sobrantes.', ReporteCierres),
  de('caja-del-periodo', 'Caja del período', 'Ingresos, egresos y cobros de crédito.', ReporteCaja),
  de('multas-del-periodo', 'Multas', 'Multas impuestas en el período, por persona, con las pagadas, pendientes y anuladas.', ReporteMultas),
  // Solo el administrador: `pantalla: 'configuracion'` es una pantalla que solo él ve, así que el índice no lo muestra a otros roles.
  de('margen-y-utilidad', 'Margen y utilidad', 'Cuánto se ganó: lo vendido menos lo que costó la mercadería, en la moneda de costo del negocio.', ReporteMargen, 'configuracion'),
  de('creditos-pendientes', 'Créditos pendientes por antigüedad', 'Lo que falta cobrar, agrupado en 0 a 30, 31 a 60, 61 a 90 y más de 90 días.', ReporteCreditos),
];
