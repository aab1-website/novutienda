# Módulo Recibos

Dueño de: comprobantes no fiscales, numeración, plantillas del tenant, archivo de comprobantes.

## Alcance (propuesta)
Comprobante no fiscal descargable e imprimible con número de serie, garantía, moneda, cotización usada y campo para referenciar la factura fiscal externa (SUMA). Envío por WhatsApp. No entra: facturación electrónica.

## Qué hace
Consume `venta.confirmada.v1` y `venta.anulada.v1`; arma el comprobante desde el evento (no lee datos del POS) y emite `recibo.emitido.v1`. Este módulo NO numera: el número lo asigna el POS dentro de la transacción de la venta y viaja en `venta.confirmada.v1` (`numeroRecibo`); el recibo lleva ese mismo número aunque los eventos lleguen desordenados. Id idempotente `recibo-{ventaId}`; un reintento no genera un segundo comprobante. La serie se configura solo en el POS (la plantilla no la tiene). Si `venta.anulada` llega antes que `venta.confirmada`, la anulación queda registrada (`anulaciones_pendientes_recibo`, solo servidor) y al llegar la venta el recibo se emite directamente ANULADO. Plantilla por tenant: logo, datos del negocio, pie de página, políticas de garantía y cambios. Archivo de comprobantes con búsqueda por número, fecha o cliente. La búsqueda por número no distingue mayúsculas y admite el número sin serie («000123» encuentra «A-000123»); para el vendedor, «solo lo mío» se aplica antes del límite de resultados. El recibo muestra el cambio entregado en efectivo («Cambio: USD 50,00») en la pantalla, la impresión, el PDF y el texto de WhatsApp cuando es mayor que cero, y nada cuando es cero; lo toma de `pagos[].cambio` del evento y no guarda el importe recibido ni referencias. Los recibos emitidos antes de este cambio no lo llevan. PDF generado en el servidor con texto escapado; sin datos de pago sensibles. El comprobante anulado se marca ANULADO sin borrarse.

## Recibos de pedidos de WhatsApp
El recibo de una venta con `origen: 'whatsapp'` guarda `origen` y `pedidoId` (este no se imprime) y lleva el rótulo «Venta por WhatsApp» en la pantalla, el HTML y el PDF; el costo de envío del pedido no figura. La línea de pago por QR no dice quién lo registró. El respaldo agrega la columna «Origen» solo si hay alguna venta de ese tipo. Un pedido unido a una venta de caja no emite comprobante: vale el de la venta. El vendedor solo ve los comprobantes de sus ventas, así que estos los ven supervisor y administrador.
Celular: en estos recibos se admiten solo formas conocidas (con código 591 o 549; en BOB, 8 dígitos; en ARS, número nacional de 10 dígitos con código de área, o con 9 o 54 delante; un número con «+» o «00» ya trae código de país y no se completa). Si el celular del pedido no sirve se usa el que la persona escribe; si tampoco, queda `sin_telefono`. En los recibos de caja el teléfono se completa con estas formas solo en ventas en ARS; si no coincide con ninguna, o la venta es en BOB o USD, se usa como está.

## Envío por WhatsApp
Define el puerto `EnviadorRecibo` (interfaz inyectable) con una implementación de enlace `wa.me` con el texto y el enlace al PDF (sin costo). El envío automático por la API de NovuChat/Meta tiene costo y requiere acuerdo con NovuChat: NO se implementa aquí; solo la interfaz y una implementación simulada para pruebas. El estado del envío queda en `envioWhatsapp.estado`.

## Datos
`recibos/{reciboId}` (ventaId, numero, moneda, cotizacion, lineas con serie y garantía, facturaSuma?, estado), `plantillas_recibo/main`, `anulaciones_pendientes_recibo/{ventaId}` (interna, lectura adm), solo servidor. Datos personales del cliente mínimos y solo si la venta los trae.

## Pruebas
Mismo evento dos veces = un recibo; el número del recibo es el del evento (también con entrega desordenada); anulación antes de la venta, en ambos órdenes y con duplicados; escape de texto en PDF; anulación marca sin borrar; aislamiento entre tenants.
