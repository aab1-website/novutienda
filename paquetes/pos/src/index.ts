export { manifiestoPos } from './manifiesto.js';
export { ErrorPos } from './errores.js';
export type { CodigoErrorPos } from './errores.js';
export type {
  LineaSalida, PlanReversion, PlanSalida, ProductoCatalogo, PuertoCatalogo, PuertoInventarios, QuienMueve, ReferenciaMovimiento,
} from './puertos.js';
export type { DepsPos } from './contexto.js';
export { formatearNumeroRecibo } from './contexto.js';
export * from './tipos.js';
export { CONFIG_POS_POR_DEFECTO, configPosPorDefecto, guardarConfigPos, leerConfigPos, TOPE_DESCUENTO_CAJ_BP, validarConfigPos } from './config.js';
export type { ConfigPos } from './config.js';
export { leerCarrito, leerCarritosAbiertos, leerTurno, leerVenta } from './lectura.js';
export { abrirTurno, cerrarTurno, cerrarTurnoForzado, leerTurnoAbierto } from './turno.js';
export {
  acumularTotales, calcularArqueo, efectivoDisponible, efectivoEsperado, proyectarTurno, reconstruirTotales,
} from './arqueo.js';
export type { OperacionesTurno, ProyeccionMoneda } from './arqueo.js';
export { centavosDeLinea } from './precio.js';
export type { EntradaPrecioLinea } from './precio.js';
export {
  aplicarAnulacionPedido, aplicarUnionPedido, aplicarVentaPedido, buscarVentasParecidas, CLIENTE_SIN_NOMBRE, configuracionSoportaVentaPedido, DIAS_PARECIDA, leerReciboPedido,
  MAX_PARECIDAS, MAX_VENTAS_PARECIDAS_LEIDAS, mismoTelefono, prepararAnulacionPedido, prepararUnionPedido, prepararVentaPedido, TOLERANCIA_PRECIO_BP,
} from './venta-whatsapp.js';
export type {
  AvisoParecidas, EntradaParecidas, FormaPagoPedido, ItemPedido, LectorVentasRecientes, LecturaVentasRecientes, LineaStockPedido, MotivoNoUnible, ReciboDePedido, ReferenciaReciboPedido, ResultadoParecidas,
  ResultadoPrepararUnion, ResultadoPrepararVenta, VentaParecida, VentaPedido, VentaReciente,
} from './venta-whatsapp.js';
export { confirmarVenta } from './venta.js';
export type { VinculoCarrito } from './venta.js';
export type { Carrito, LineaCarrito, ResultadoVenta } from './venta.js';
export { cancelarCarrito, crearCarrito, guardarCarrito, misCarritos, resumirCarrito } from './carritos.js';
export type { CambiosCarrito, ResumenCarrito } from './carritos.js';
export { resolverAprobacion, solicitarAprobacion } from './aprobaciones.js';
export type { AprobacionPos, SolicitudAprobacion } from './aprobaciones.js';
export { aprobarAnulacion, rechazarAnulacion, solicitarAnulacion } from './anulacion.js';
export type { ReembolsoAnulacion, ResultadoAnulacion } from './anulacion.js';
export { registrarMovimientoCaja } from './caja.js';
export type { AnulacionDeposito, MovimientoCaja, MovimientoCajaEntrada } from './caja.js';
export { anularDeposito, registrarDeposito } from './depositos.js';
export type { DepositoEntrada, ResultadoAnulacionDeposito } from './depositos.js';
export {
  CATALOGO_INICIAL, claveNombre, conTiposDelSistema, guardarTiposCaja, ID_ANULACION_DEPOSITO, ID_DEPOSITO_BANCO, ID_PAGO_MULTA, ID_SIN_TIPO, leerTiposCaja, MAX_TIPOS_POR_LISTA,
  NOMBRE_SIN_TIPO, TIPO_ANULACION_DEPOSITO, TIPO_DEPOSITO_BANCO, TIPO_PAGO_MULTA, TIPOS_RESERVADOS, TIPOS_SISTEMA,
} from './tipos-caja.js';
export type { CatalogoTiposCaja, CatalogoVista, ListaTipos, MontoPorTipo, ResumenDepositos, TipoCaja, TipoCajaVista, TopeMulta } from './tipos-caja.js';
export { anularMulta, ESTADOS_MULTA, imponerMulta, leerMulta, pagarMulta } from './multas.js';
export type { AnulacionMulta, EstadoMulta, Multa, MultaEntrada, PagoMulta, ResultadoPagoMulta } from './multas.js';
export { cobrarCredito } from './creditos.js';
export type { CobroCredito, CobroCreditoEntrada } from './creditos.js';
export { aCsv, celdaCsv, csvMovimientosCaja, csvVentas, formatoMonto, MAX_FILAS_CSV, recortarExportacion } from './csv.js';
export type { CeldaCsv, CeldaMonto } from './csv.js';
export { agregarVentas, FILAS_POR_PAGINA, filaTurno, leerAnulacion, MAX_DOCS_RESUMEN, paginar, resumirTurno, resumirTurnoAgregado } from './reporte.js';
export type { AgregadoVentasMoneda, AnulacionReporte, FilaTurno, MontosPorMedio, ResumenMoneda, ResumenTurno } from './reporte.js';
export { leerAnulacionPeriodo, leerCobroCredito, leerMovimientoCaja, MAX_DOCS_PERIODO, resumirPeriodo } from './resumen-periodo.js';
export type { AnulacionPeriodo, CantidadMonto, CantidadMontoPorTipo, EntradaResumenPeriodo, ResumenPeriodo, ResumenPeriodoMoneda, VentasYNeto } from './resumen-periodo.js';
export {
  AGRUPACIONES_REPORTE, csvReporteAgrupado, csvReporteAnulaciones, csvReporteCaja, csvReporteCierres, csvReporteCreditos, csvReporteDescuentos, csvReporteMedios, csvReporteMultas, csvReporteProductos, csvReporteVentas,
  importesDeVenta, leerAnulacionDetalle, leerCreditoReporte, leerTurnoCerrado, NOTA_CATEGORIA_VIGENTE, repartirEnCentavos, reporteAgrupado, reporteAnulaciones, reporteCaja, reporteCierres, reporteCreditos,
  reporteDescuentos, reporteMedios, reporteMultas, reporteProductos, reporteVentas, SIN_CATEGORIA, SIN_MARCA, TRAMOS_CREDITO, tramoDe,
} from './reportes.js';
export type {
  AgrupacionProductos, AgrupacionReporte, CantidadMontoMulta, FilaMulta, ReporteMultas, TotalMultasVendedor, AgrupacionVentas, AnulacionDetalle, CatalogoReporte, CreditoReporte, FilaAnulacion, FilaCaja, FilaCierre, FilaCredito, FilaDescuento, FilaMedio, FilaProducto, FilaVentas,
  ReporteAgrupado, ReporteAnulaciones, ReporteCaja, ReporteCierres, ReporteCreditos, ReporteDescuentos, ReporteMedios, ReporteProductos, ReporteVentas, TipoMovimientoReporte, TotalCaja, TotalCierre, TotalVentas, TramoCredito, TurnoCerrado,
} from './reportes.js';
export { avisoSinConversion, avisoSinCosto, csvReporteMargen, reporteMargen } from './margen.js';
export type { CostoVenta, FilaMargen, ReporteMargen, TotalMargen } from './margen.js';
export { armarRespaldoPos, fechaHoraDeMs, HOJAS_RESPALDO_POS, MAX_DOCS_RESPALDO, MAX_FILAS_DERIVADAS_RESPALDO, zonaDeFechas } from './respaldo.js';
export type { CeldaRespaldo, DocRespaldo, EntradaRespaldoPos, HojaRespaldo, ResultadoRespaldo } from './respaldo.js';
