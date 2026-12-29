export { manifiestoInventarios } from './manifiesto.js';

// Puerto que consumen el POS y los pedidos (dentro de SU transacción).
export { aplicarReversion, aplicarSalida, hashSalida, idOperacionReversion, idOperacionSalida, prepararReversion, prepararSalida } from './puerto.js';
export type { LineaResuelta, LineaSalida, OpcionesSalida, PlanReversion, PlanSalida, ReferenciaSalida } from './puerto.js';

// Errores tipados.
export {
  EntradaInvalida, ErrorInventario, EstadoInvalido, NoEncontrado, OperacionConflicto, ProductoInactivo, SerieNoDisponible, SinPermiso, StockInsuficiente, TraspasoBloqueadoPorConteo,
} from './errores.js';
export type { CodigoError, Faltante } from './errores.js';

// Operaciones.
export { esDisponible, skuDesdeId, UBICACION_DISPONIBILIDAD } from './disponibilidad.js';
export {
  leerDocumentoProducto, leerExistencias, leerProducto, mercadosSinPrecio, precioEnMercado, ProductoCorrupto, rutaColeccionProductos,
} from './lectura.js';
export type { ExistenciaLeida, PreciosCentavos, ProductoLeido } from './lectura.js';
export { actualizarProducto, crearProducto, crearUbicacion, validarEntradaProducto } from './productos.js';
export type { CambiosProducto, EntradaCrearProducto, EntradaProducto, PrecioUSD } from './productos.js';
export { ajustar, ingresar, traspasar } from './stock.js';
export type { LineaAjuste, LineaIngreso, LineaTraspaso } from './stock.js';
export { resolverMerma, solicitarMerma } from './merma.js';
export { abrirConteo, cancelarConteo, cerrarConteo, ORIGEN_COMO_CERO, registrarLineaConteo } from './conteo.js';
export {
  aEnteroEscalado, analizarCsv, centavosAUsd, deshacerNeutralizacion, columnasDeExportacion, exportarProductosCsv, exportarProductosCsvLegado, importarCsvPorLotes, importarProductosCsv, leerCsvFilas, leerCsvProductos, MAX_FILAS_IMPORTACION, neutralizarCelda, simularImportacionCsv,
} from './importacion.js';
export { ACCION_DESCARGA_TOTAL, armarExportacionTotal, registrarDescargaTotal, ETIQUETA_ESTADO_SERIE, ETIQUETA_TIPO, fechaHoraEn, HOJAS_EXPORTACION_TOTAL, MAX_MOVIMIENTOS_EXPORTACION, MAX_SERIES_EXPORTACION } from './exportacion-total.js';
export type { AlmacenTotal, CeldaTotal, CotizacionTotal, EntradaExportacionTotal, ExistenciaTotal, HojaTotal, MovimientoTotal, ResultadoExportacionTotal, UnidadTotal } from './exportacion-total.js';
export { leerArchivoImportacion, MAX_BYTES_ARCHIVO, MAX_COLUMNAS_ARCHIVO, MAX_FILAS_ARCHIVO, validarMatriz } from './archivo.js';
export type { LectorHojas } from './archivo.js';
export type { LeerCatalogo, ProductoCatalogo, LecturaSinBloqueo, BaseTransaccional, ErrorFila, FuenteTabla, FilaImportada, FilaSimulada, ProductoExportable, ResultadoImportacion, Simulacion } from './importacion.js';
export { PERMISOS } from './operacion.js';
export type { ResultadoOperacion } from './operacion.js';

// Eventos y endpoint firmado.
export {
  ACTOR_SISTEMA, anularPedido, anularPedidoFirmado, confirmarPedido, confirmarPedidoFirmado, consumirPedidoConfirmado, consumirVentaAnulada, ejecutorDesde, leerCuerpoAnulacion, leerCuerpoPedido, PedidoAnulado, VERSIONES_CONSUMO_INVENTARIOS,
} from './pedido.js';
export type { DependenciasFirmadas, ItemPedido, RespuestaHttp, ResultadoAnulacion, ResultadoPedido, SolicitudConfirmarPedido, TransaccionInventario, VentaCuerpo } from './pedido.js';
export { MAX_NOMBRE_CLIENTE, MAX_PRECIO_PEDIDO_CENTAVOS, MAX_TOTAL_PEDIDO_CENTAVOS } from './pedido.js';

// Recibo del pedido: puerto que implementa POS y une el coordinador.
export type {
  FormaPagoPedido, LineaPrecioFueraDeRango, MotivoPuertoNoDisponible, MotivoSinRecibo, MotivoVentaNoUnible, PuertoVentaPedido, ReciboDePedido, VentaParecida, VentaPedido,
} from './venta-pedido.js';

// Utilidades de dominio.
export { esIdSegmento, esProductoId, identificadorParaAlta, esSerie, esSerieNueva, exigirSeriesNuevas, MENSAJE_SERIE_NUEVA, normalizarSerieBusqueda, esUbicacionId, UBICACIONES } from './ids.js';
export type { UbicacionId } from './ids.js';
export type { Autor } from './motor.js';
/** Solo para pruebas: fija el reloj con el que se estampan los planes. */
export { fijarReloj, fechaLocal } from './motor.js';

// Mercados del tenant: la clave con que se guarda el precio de cada uno y la zona de las fechas sin mercado.
export { claveDePrecio, zonaPrincipalDe } from './comercial.js';

// Visibilidad de las existencias durante un conteo abierto (único punto de decisión; ver `visibilidad.ts`).
export {
  conteoQueBloqueaTraspaso, conteosAbiertosDe, filtrarUnidadesLista, hayOcultamiento, marcaOcultamiento, proyectarMovimiento, proyectarProducto, puedeVerExistencias, recortarFaltantes, MENSAJE_STOCK_OCULTO,
} from './visibilidad.js';
export type { ConteoAbierto, Conteos, FaltantesVisibles, MarcaOcultamiento, ProductoProyectado, ProductoVisible } from './visibilidad.js';

// Reportes (Tablero, página de Reportes y CSV): funciones puras, una definición por cifra.
export {
  candidatosSinMovimiento, cuentaMovimiento, DIAS_POR_VENCER, esAnulacionPedido, esConfirmacionPedido, garantiasDeSeries, kardexProducto, leerValorLista, MAX_SIN_MOVIMIENTO, operacionesDeInventario, pedidoDeOperacion,
  pedidosPorEstado, quiebresDeStock, referenciaTexto, resumirPeriodoInventario, rotacionProductos, sinMovimiento, unidadesDeMovimiento, SUBTIPOS_OPERACION, valorizarInventario,
} from './reportes.js';
export type {
  AlertasInventario, CriterioRotacion, EntradaKardex, EntradaResumenInventario, EntradaRotacion, EntradaValorizacion, EstadoGarantia, EstadoPedido, FilaGarantia, FilaOperacion, FilaPedido, FilaRotacion, FilaSinMovimiento,
  FilaValorizacion, GarantiasInventario, Kardex, KardexUbicacion, LineaKardex, MercadoValorizacion, MontoPorMoneda, MovimientoReporte, OperacionesInventario, OperacionPedidoDetalle, OperacionPedidoReporte,
  PedidosPorEstado, ProductoConStock, ProductoRotable, ProductoValorizable, QuiebreStock, RechazoPedido, ResumenInventario, Rotacion, SinMovimiento, SubtipoOperacion, UnidadGarantia, Valorizacion,
} from './reportes.js';
// Valor a precio de lista de los pedidos de WhatsApp (D1).
export { valorarPedido } from './valor-lista.js';
export type { LineaValorLista, MotivoSinValor, OpcionesValorLista, ValorLista } from './valor-lista.js';
