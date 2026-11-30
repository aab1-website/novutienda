// Entrada pública de la interfaz del módulo pos dentro del panel (`@novutienda/panel/pos`, package.json `exports`).
// Lo que una prueba de fuera del paquete necesita de esta carpeta se exporta aquí, no desde `src/index.ts`
// (Central no reexporta piezas de módulo; plano §6.5, T2).
// Precio de cobro de la caja (la batería de equivalencia lo compara con el cálculo del servidor).
export { precioDeCobro } from './arqueo.js';
export type { PrecioMercadoVista } from '../../util/precio.js';
export type { CotizacionesVigentes, MercadoDeclarado, ProductoPanel } from '../../api/tipos.js';
// Resumen del turno del doble (la prueba de pruebas/pos lo compara con `resumirTurno` del módulo).
export { resumirTurnoDoble } from './resumen-turno.js';
// Resumen de un período del doble (la prueba de pruebas/pos lo compara con `resumirPeriodo` del módulo).
export { resumirPeriodoDoble } from './resumen-periodo.js';
export type { AnulacionPeriodoDoble, EntradaResumenPeriodoDoble } from './resumen-periodo.js';
// Reportes de un período del doble (la prueba de pruebas/pos los compara con las funciones de `reportes.ts` del módulo).
export {
  csvReporteAgrupadoDoble, csvReporteAnulacionesDoble, csvReporteCajaDoble, csvReporteCierresDoble, csvReporteCreditosDoble, csvReporteDescuentosDoble, reporteAgrupadoDoble, reporteAnulacionesDoble, reporteCajaDoble,
  reporteCierresDoble, reporteCreditosDoble, reporteDescuentosDoble, repartirEnCentavosDoble, reporteMultasDoble, csvReporteMultasDoble, reporteMargenDoble, csvReporteMargenDoble,
} from './reportes-periodo.js';
export type { AnulacionDetalleDoble, CatalogoReporteDoble, CostoVentaDoble, CreditoReporteDoble } from './reportes-periodo.js';
// Editor de los tipos de ingreso y egreso de la caja (solo administrador): Central lo monta en Configuración.
export { TiposCaja } from './tipos-caja.js';
