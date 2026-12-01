// Pantalla «Reportes» (Central, administrador y supervisor): el índice de todos los reportes y consultas del negocio,
// agrupados, con un filtro de período común. Cada reporte de módulo es un componente de su carpeta (`pantallas/<m>/`) que
// recibe `{ periodo }` y lo monta el compositor (`ui/app.tsx`); los que ya existen en otra pantalla se enlazan. Un reporte
// cuya pantalla el rol no ve (o de un módulo apagado) no aparece. Las cifras las calcula el servidor: el panel no suma.
import type { JSX } from 'preact';
import type { Periodo } from '@novutienda/nucleo';
import { Alerta, Cargando } from '../ui/comun.js';
import { useApp } from '../ui/contexto.js';
import { SelectorPeriodo, textoPeriodo, usePeriodo, useTipoPeriodoGuardado } from '../ui/periodo.js';

/** Un reporte del índice: o se abre aquí con el período común (`Componente`) o lleva a su pantalla (`destino`). */
export interface ReporteDef {
  readonly id: string;
  readonly grupo: string;
  readonly titulo: string;
  readonly descripcion: string;
  /** Pantalla que el rol debe poder ver (y cuyo módulo debe estar encendido) para que el reporte aparezca. */
  readonly pantalla: string;
  readonly destino?: string;
  readonly Componente?: (p: { periodo: Periodo }) => JSX.Element | null;
  /** Otra pantalla que también debe poder verse (por ejemplo, la del módulo cuando `pantalla` es una de Central). */
  readonly tambien?: string;
}

/** Orden de los grupos en el índice; un grupo nuevo va al final. */
export const ORDEN_GRUPOS = ['Ventas y caja', 'Inventario', 'Recibos', 'Sistema'] as const;

/** Reportes que ya existen en otras pantallas (se enlazan con su filtro propio). */
export const REPORTES_EXISTENTES: readonly ReporteDef[] = [
  { id: 'ventas-anulaciones', grupo: 'Ventas y caja', titulo: 'Ventas y anulaciones', descripcion: 'Cada venta y cada anulación, fila a fila, con descarga.', pantalla: 'venta', destino: '#/venta/historial' },
  { id: 'creditos', grupo: 'Ventas y caja', titulo: 'Créditos', descripcion: 'Lo que deben los clientes y lo que ya pagaron.', pantalla: 'venta', destino: '#/venta/creditos' },
  { id: 'ventas-csv', grupo: 'Ventas y caja', titulo: 'Exportar ventas y auditoría del punto de venta', descripcion: 'Todas las ventas de un rango de fechas en CSV.', pantalla: 'supervision', destino: '#/supervision/auditoria' },
  { id: 'existencias', grupo: 'Inventario', titulo: 'Existencias por almacén', descripcion: 'Cuánto hay de cada producto en cada almacén.', pantalla: 'inventario', destino: '#/inventario/existencias' },
  { id: 'movimientos', grupo: 'Inventario', titulo: 'Registro de acciones del inventario', descripcion: 'Ingresos, traspasos, ajustes, ventas y pedidos, con el saldo que quedó.', pantalla: 'inventario', destino: '#/inventario/registro' },
  { id: 'recibos', grupo: 'Recibos', titulo: 'Recibos emitidos', descripcion: 'Recibos y su envío por WhatsApp.', pantalla: 'recibos', destino: '#/recibos' },
  { id: 'registro', grupo: 'Sistema', titulo: 'Registro del sistema', descripcion: 'Qué se hizo, quién y cuándo.', pantalla: 'registro', destino: '#/registro/acciones' },
  { id: 'sesiones', grupo: 'Sistema', titulo: 'Inicios de sesión', descripcion: 'Quién entró al panel y cuándo.', pantalla: 'registro', destino: '#/registro/sesiones' },
];

/** Reportes visibles agrupados en el orden fijo; dentro de cada grupo, los que se abren aquí primero. */
/** El rol ve la pantalla del reporte y, si la hay, también la otra que exige. */
export const reporteVisible = (r: ReporteDef, puedeVer: (s: string) => boolean): boolean => puedeVer(r.pantalla) && (r.tambien === undefined || puedeVer(r.tambien));

export function agruparReportes(reportes: readonly ReporteDef[], puedeVer: (s: string) => boolean): { grupo: string; reportes: ReporteDef[] }[] {
  const visibles = reportes.filter((r) => reporteVisible(r, puedeVer) && (r.Componente !== undefined || r.destino !== undefined));
  const grupos = [...new Set([...ORDEN_GRUPOS, ...visibles.map((r) => r.grupo)])];
  return grupos
    .map((grupo) => ({ grupo, reportes: visibles.filter((r) => r.grupo === grupo).sort((a, b) => Number(a.Componente === undefined) - Number(b.Componente === undefined)) }))
    .filter((g) => g.reportes.length > 0);
}

function Indice({ reportes }: { reportes: readonly ReporteDef[] }): JSX.Element {
  const { puedeVer } = useApp();
  const grupos = agruparReportes(reportes, puedeVer);
  return (
    <>
      <p class="texto-suave">Elija un reporte. Los que se abren aquí usan el mismo período y se descargan en CSV o Excel.</p>
      {grupos.map((g) => (
        <section key={g.grupo} class="tarjeta" aria-labelledby={`grupo-${g.grupo}`}>
          <h2 id={`grupo-${g.grupo}`}>{g.grupo}</h2>
          <ul class="inicio-lista">
            {g.reportes.map((r) => (
              <li key={r.id}>
                <a class="inicio-fila" href={r.Componente !== undefined ? `#/reportes/${r.id}` : (r.destino ?? '#/reportes')}>
                  <span>
                    <strong>{r.titulo}</strong>
                    <span class="texto-suave"> · {r.descripcion}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Reporte({ r }: { r: ReporteDef & { Componente: NonNullable<ReporteDef['Componente']> } }): JSX.Element {
  const [tipo, setTipo] = useTipoPeriodoGuardado('reportes', 'hoy');
  const control = usePeriodo(tipo);
  const res = control.resultado;
  return (
    <>
      <p>
        <a href="#/reportes">Todos los reportes</a>
      </p>
      <h2>{r.titulo}</h2>
      <p class="texto-suave">{r.descripcion}</p>
      <SelectorPeriodo control={control} alElegir={setTipo} />
      {res.estado === 'cargando' && <Cargando />}
      {res.estado === 'error' && <Alerta>{res.mensaje}</Alerta>}
      {res.estado === 'listo' && (
        <>
          <p class="texto-suave">{textoPeriodo(res.periodo)}</p>
          <r.Componente periodo={res.periodo} />
        </>
      )}
    </>
  );
}

export function PantallaReportes({ sub, reportes = [] }: { sub: string; reportes?: readonly ReporteDef[] }): JSX.Element {
  const { puedeVer } = useApp();
  const todos = [...reportes, ...REPORTES_EXISTENTES];
  const elegido = todos.find((r) => r.id === sub && r.Componente !== undefined && reporteVisible(r, puedeVer));
  return (
    <div>
      <h1>Reportes</h1>
      {elegido !== undefined && elegido.Componente !== undefined ? <Reporte key={elegido.id} r={{ ...elegido, Componente: elegido.Componente }} /> : <Indice reportes={todos} />}
    </div>
  );
}
