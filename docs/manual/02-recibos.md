<!-- pantalla: recibos -->
# Recibos

## Para qué sirve

Aquí se buscan los recibos que ya se emitieron, se imprimen y se envían al cliente por WhatsApp. La ven la vendedora o el vendedor (la pantalla se llama «Mis recibos»), el supervisor y el administrador (para ellos se llama «Archivo de recibos»). Aparece solo si su comercio tiene contratados los recibos.

El recibo se crea solo cuando se confirma una venta en la caja o, si su comercio tiene encendida la venta por WhatsApp, cuando se confirma un pedido en NovuChat. Aquí no se crean recibos nuevos.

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

### Recibos de ventas por WhatsApp

Esto rige cuando su comercio tiene encendida la venta por WhatsApp.

- Llevan la leyenda «Venta por WhatsApp». Los ven el supervisor y el administrador; no aparecen en «Mis recibos» de quien vende.
- Traen solo los productos, con el precio del pedido. El envío no figura.
- Si el cliente no dejó su nombre pero sí su celular, dice «Cliente de WhatsApp».
- Ese dinero no entra en la caja de nadie.
- Si el pedido se unió a una compra hecha en la caja, no hay un segundo recibo: vale el de la caja.
- Para anular uno, anule el pedido en NovuChat. El recibo queda con el sello «ANULADO».

**Enviarlo al cliente.** Pulse «Preparar WhatsApp». Si el celular del pedido no sirve, aparece «No hay un celular válido del cliente. Escríbalo arriba y pulse «Preparar WhatsApp».» En el campo «Teléfono del cliente» escriba, para una venta en bolivianos, los 8 dígitos del celular o el número completo con código de país; para una venta en pesos argentinos, el código de área y el número (10 dígitos, sin el 0 ni el 15) o el número completo con 549 adelante. En la lista, la columna «WhatsApp» dice «Falta un celular válido» mientras no se haya podido usar ninguno.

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

Si su comercio vende por WhatsApp: Luis, el supervisor, busca el recibo de un pedido confirmado esa mañana, pulsa «Ver» y lee «Venta por WhatsApp». El celular llegó incompleto, así que pulsa «Preparar WhatsApp», escribe 70012345 (un número inventado) en «Teléfono del cliente», vuelve a pulsar «Preparar WhatsApp» y envía el mensaje.

## Si algo falla

- **«No hay recibos que coincidan»** → Revise lo escrito en la búsqueda o amplíe las fechas.
- **«La venta no tiene teléfono del cliente.»** (al pulsar «Preparar WhatsApp») → La venta se hizo sin teléfono. Pida el número al cliente, escríbalo en «Teléfono del cliente» y pulse de nuevo «Preparar WhatsApp». El número sirve solo para preparar ese mensaje: no queda guardado en el recibo. Si no lo tiene, imprima el recibo.
- **«El teléfono del cliente tiene solo N dígitos…»** o **«…más de los que admite WhatsApp»** → Si usted escribió el número en «Teléfono del cliente», corríjalo y vuelva a pulsar «Preparar WhatsApp». Si el número quedó guardado con la venta, el panel no permite cambiarlo: imprima el recibo.
- **«No se pudo generar el PDF…»**, **«…no se pudo guardar o su enlace seguro no se pudo firmar…»** o **«El enlace al PDF… formato que WhatsApp no admite»** → Es un error del servidor: imprima el recibo; ya se avisó al administrador.
- **«Falló la preparación del mensaje de WhatsApp por un error inesperado.»** → Pulse «Preparar WhatsApp» de nuevo. Si sigue igual, imprima el recibo y avise al administrador.
- **«Esta venta todavía no tiene recibo emitido. Pruebe de nuevo en unos instantes.»** (al ver el recibo desde «Ventas y anulaciones») → Espere unos segundos y ábralo otra vez.
- **«No se encontró el comprobante.»** → Busque de nuevo; si no aparece, avise al administrador.
- **«Esa acción no está permitida para este comprobante.»** → Por ejemplo, no se puede preparar WhatsApp en un recibo anulado.
- **El estado de envío dice «Estado desconocido».** → Avise al administrador.
- **«Su sesión venció. Inicie sesión de nuevo.»** → Ingrese otra vez.
