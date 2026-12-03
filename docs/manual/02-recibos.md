<!-- pantalla: recibos -->
# Recibos

## Para qué sirve

Aquí se buscan los recibos que ya se emitieron, se imprimen y se envían al cliente por WhatsApp. La ven la vendedora o el vendedor (la pantalla se llama «Mis recibos»), el supervisor y el administrador (para ellos se llama «Archivo de recibos»). Aparece solo si su comercio tiene contratados los recibos.

El recibo se crea solo cuando se confirma una venta. Aquí no se crean recibos nuevos.

El diseño del recibo (pie de página, políticas de garantía y de cambios) lo cambia el administrador en «Configuración», pestaña «Plantilla del recibo» (vea [10-configuracion.md](10-configuracion.md)).

## Paso a paso

### Buscar un recibo

1. Entre a «Mis recibos» o «Archivo de recibos». Al abrir ya se muestran los más recientes en «Comprobantes».
2. Para acotar, use el cuadro «Buscar»: «Número de recibo» (por ejemplo A-000012), «Cliente», «Desde» y «Hasta».
3. Pulse «Buscar».
4. La lista muestra «Número», «Fecha», «Cliente», «Total», «Estado» (por ejemplo «Emitido» o «Anulado») y «WhatsApp» (si el recibo ya se envió).
5. Encima de la tabla hay otro cuadro, «Buscar en esta lista», para filtrar lo que ya se ve. Puede ordenar por «Número» o «Fecha» pulsando el título de la columna.
6. La lista trae como máximo los 50 recibos más recientes. Si hay más, el panel avisa: «Se muestran los 50 recibos más recientes; puede haber más. Acote la búsqueda por número, cliente o fechas para ver el resto.»

### Ver, imprimir y enviar un recibo

1. En la fila del recibo pulse «Ver». Se abre una ventana con el recibo completo.
2. Arriba dice el estado del envío: «WhatsApp: Sin enviar», «Enlace preparado», «Sin teléfono del cliente» u otros.
3. Pulse «Imprimir» para mandarlo a la impresora.
4. Para enviarlo al cliente por WhatsApp, pulse «Preparar WhatsApp». El panel prepara el recibo y aparece el botón «Abrir WhatsApp (se envía desde su teléfono)». Púlselo: se abre WhatsApp con el mensaje listo y usted lo envía. El panel no envía nada por su cuenta.
5. Solo el supervisor y el administrador ven el cuadro «N.º de factura SUMA». Sirve para anotar el número de la factura oficial emitida por otro medio. Escriba el número y pulse «Guardar referencia». El panel no emite facturas: solo guarda la anotación.

El recibo muestra el nombre del negocio, el número, la fecha, los productos con su precio, el descuento si hubo, el total, los pagos y el cambio. Dice «Comprobante no fiscal.» Si la venta se anuló, tiene el sello «ANULADO» y el motivo.

## Qué hace cada botón

- **«Buscar»**: trae los recibos que coinciden con los datos que escribió.
- **«Ver»**: abre el recibo.
- **«Imprimir»**: imprime el recibo.
- **«Preparar WhatsApp»**: prepara el enlace para mandar el recibo al cliente. No se puede usar en un recibo anulado.
- **«Abrir WhatsApp (se envía desde su teléfono)»**: abre WhatsApp con el mensaje; usted lo envía.
- **«Guardar referencia»**: guarda el número de factura que escribió (supervisor y administrador).
- **«Anterior» / «Siguiente»**: pasan de página en la lista.

## Ejemplo

Un cliente volvió al día siguiente porque perdió su recibo de dos parlantes de 350 Bs.

1. Ana entra a «Mis recibos». Escribe «Pérez» en «Cliente» (el nombre que dejó el cliente) y pulsa «Buscar».
2. En la lista aparece el recibo A-000012, «Bs 650,00», «Emitido», WhatsApp «Sin enviar».
3. Pulsa «Ver». Comprueba que los productos y el total son los de la venta.
4. El cliente dejó su teléfono. Ana pulsa «Preparar WhatsApp»; aparece «Enlace de WhatsApp preparado.» Pulsa «Abrir WhatsApp (se envía desde su teléfono)», revisa el mensaje y lo envía.
5. Si el cliente prefiere papel, Ana pulsa «Imprimir».

## Si algo falla

- **«No hay recibos que coincidan»** → Revise lo escrito en la búsqueda o amplíe las fechas.
- **«La venta no tiene teléfono del cliente.»** (al pulsar «Preparar WhatsApp») → La venta se hizo sin teléfono. Pida el número al cliente; el panel no permite agregarlo después, así que imprima el recibo.
- **«El teléfono del cliente tiene solo N dígitos…»** o **«…más de los que admite WhatsApp»** → Corrija el teléfono en la venta y vuelva a pulsar «Preparar WhatsApp», o imprima el recibo.
- **«No se pudo generar el PDF…»**, **«…no se pudo guardar o su enlace seguro no se pudo firmar…»** o **«El enlace al PDF… formato que WhatsApp no admite»** → Es un error del servidor: imprima el recibo; ya se avisó al administrador.
- **«Falló la preparación del mensaje de WhatsApp por un error inesperado.»** → Pulse «Preparar WhatsApp» de nuevo. Si sigue igual, imprima el recibo y avise al administrador.
- **«Esta venta todavía no tiene recibo emitido. Pruebe de nuevo en unos instantes.»** (al ver el recibo desde «Ventas y anulaciones») → Espere unos segundos y ábralo otra vez.
- **«No se encontró el comprobante.»** → Busque de nuevo; si no aparece, avise al administrador.
- **«Esa acción no está permitida para este comprobante.»** → Por ejemplo, no se puede preparar WhatsApp en un recibo anulado.
- **El estado de envío dice «Estado desconocido».** → Avise al administrador.
- **«Su sesión venció. Inicie sesión de nuevo.»** → Ingrese otra vez.
