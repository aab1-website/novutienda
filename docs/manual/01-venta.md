<!-- pantalla: venta -->
# Venta

## Para qué sirve

Es la pantalla donde se vende. Aquí se abre la caja del día (el «turno»), se arman las ventas, se cobra, se entrega el recibo y, al terminar el día, se cierra la caja. La ven la vendedora o el vendedor, el supervisor y el administrador. Aparece solo si su comercio tiene contratado el punto de venta.

Arriba hay seis pestañas, en este orden: «Terminal», «Ing. y Egr. Excepcionales», «Créditos», «Mi reporte», «Ventas y anulaciones» y «Cierre de turno».

Tres de ellas («Terminal», «Ing. y Egr. Excepcionales» y «Cierre de turno») necesitan que usted tenga la caja abierta. Las otras tres se pueden ver siempre.

## Paso a paso

### Antes de vender: abrir el turno

El turno es su caja del día: empieza con el efectivo que usted cuenta al llegar.

1. Entre a «Venta». Si no tiene turno abierto, verá el cuadro «Abrir turno» y el aviso «Abra turno para vender.»
2. Cuente el efectivo con que empieza la caja. Hay un campo por cada moneda en que su comercio cobra, por ejemplo «Efectivo inicial en Bolivianos (BOB)».
3. Escriba el monto en cada moneda que vaya a usar. Deje vacía la moneda que no use. Escriba 0 si usa esa moneda pero no hay efectivo.
4. Pulse «Abrir turno». El botón se activa cuando escribió al menos un monto.

Mientras no abra el turno, debajo verá «Productos (solo consulta)»: puede mirar precios y existencias, pero no vender.

### Pestaña «Terminal»

Aquí se arma la venta y se cobra.

1. **Busque el producto.** Use «Buscar por nombre, SKU o marca» (el SKU es el código del producto). También puede elegir una «Categoría». Si su comercio tiene más de una lista de precios, aparece «Lista de precios». Si se puede cobrar en más de una moneda, aparece «Moneda de la venta».
2. Debajo de los filtros, una línea gris dice a cuánto está la cotización del dólar o de otra moneda, de dónde viene y si está vigente.
3. **Agregue al carrito.** Pulse «Agregar» al lado del producto. Arriba de la lista hay accesos rápidos con los seis productos más vendidos: un toque agrega uno. Si el precio dice «A consultar», «Sin regla de redondeo» o «Sin cotización», ese producto no se puede agregar todavía.
4. En la lista cada producto muestra la existencia en la tienda: «Tienda: 5». Durante un conteo de inventario verá «Oculto» en lugar de la cifra (vea [03-inventario.md](03-inventario.md)).
5. **Revise el carrito.** Cada producto tiene:
   - «Almacén»: de dónde sale la mercadería («Tienda», «Depósito 1» o «Depósito 2»), con la existencia entre paréntesis.
   - «Cantidad»: cuántas unidades. Debe ser al menos 1.
   - «Quitar»: lo saca del carrito.
6. **Productos con serie** (por ejemplo, celulares). No tienen cantidad: pulse «Elegir series» y marque las unidades que vende. Verá «Unidades: 2». Pulse «Ocultar series» para cerrar la lista. Si el almacén está en conteo, la lista no se muestra: escriba o escanee el número de serie en «Serie de la unidad» y pulse Enter.
7. **Descuento (si corresponde).** Escriba el monto en «Descuento (monto)» y la razón en «Motivo del descuento». Debajo del campo dice cuál es el tope de su cargo, que es un porcentaje del subtotal: «Su tope sin permiso es 5 % del subtotal.» El descuento debe ser menor que el subtotal y llevar motivo.
   - Si el descuento pasa de su tope, aparece «El descuento supera su tope: necesita la aprobación de un supervisor.» Pulse «Solicitar aprobación». Dirá «Esperando la aprobación del supervisor: se consulta sola cada pocos segundos.»
   - Cuando el supervisor aprueba, aparece «Aprobación del supervisor lista» y usted puede cobrar. Si rechaza, verá «Su solicitud fue rechazada.» con el motivo, y puede pulsar «Solicitar de nuevo».
   - Si la espera es larga y deja de consultarse sola, pulse «Volver a consultar».
   - Cada aprobación sirve solo para el carrito para el que se pidió.
8. **Cliente (opcional).** «Cliente (opcional)» y «Teléfono del cliente (opcional, exige el nombre)». El teléfono debe tener de 6 a 15 dígitos. No hace falta si el cliente no quiere dejar datos. Para un crédito el nombre es obligatorio.
9. Abajo ve «Subtotal», «Descuento» y «Total». Pulse «Cobrar».
10. **La pantalla «Cobro».** Muestra «Total a cobrar». Todos los pagos de una venta son en la misma moneda.
    - En «Medio» elija cómo paga: «Efectivo», «QR (registro manual)», «Transferencia» o «Crédito». Solo aparecen los medios que su comercio habilitó.
    - En «Monto que paga con este medio» escriba cuánto paga así. El primero ya viene con el total.
    - Con efectivo, escriba en «Efectivo recibido (para calcular el cambio)» lo que le dio el cliente. Abajo verá «Cambio a entregar».
    - Con QR, escriba la «Referencia del QR»: es el código que muestra el banco, no el monto. El panel no comprueba el pago con el banco; usted debe mirar que el pago llegó. Con transferencia, la referencia es opcional.
    - Para pagar con dos medios, pulse «Agregar otro medio» (hasta cuatro pagos). «Quitar este pago» elimina uno.
    - «Restante por cobrar» debe quedar en cero.
    - **Crédito:** el cliente se lleva el producto y paga después. Exige el nombre en «Cliente». Todo crédito que da un Vendedor necesita la aprobación del supervisor, sea cual sea el monto (el supervisor y el administrador no la necesitan): pulse «Solicitar aprobación del crédito» y espere, igual que con el descuento. El crédito se cobra después en la pestaña «Créditos».
11. Pulse «Confirmar cobro». Para corregir algo antes, pulse «Volver al carrito».
12. **Venta registrada.** Aparece «La venta se registró correctamente.» y el recibo. Puede pulsar «Imprimir» o «Preparar WhatsApp» (vea [02-recibos.md](02-recibos.md)). Si dice «El recibo todavía no está listo», espere unos segundos y pulse «Reintentar».
13. Pulse «Nueva venta» para seguir.

#### Varios carritos a la vez

Sirve para atender a otro cliente sin perder lo que armó.

- Arriba del carrito hay una fila con un botón por cada carrito abierto, por ejemplo «Cliente 2 · 3 productos». El que está resaltado es el que usted ve.
- Pulse «Nuevo carrito» para abrir otro. Puede tener hasta 10 carritos abiertos. Con 10, el botón dice «Hay 10 carritos abiertos: cobre o cancele alguno para abrir otro.»
- «Renombrar» le permite ponerle un nombre al carrito (por ejemplo, «Señora del abrigo verde»); pulse «Guardar nombre». No escriba datos personales del cliente en el nombre.
- «Cancelar carrito» borra lo que lleva. Pide el motivo y se confirma con «Confirmar cancelación». «Volver sin cancelar» deja todo como estaba.
- Cada carrito se guarda solo. Junto al nombre verá «Guardando…» y luego «Guardado». Si dice «Sin guardar, reintentando», espere a que diga «Guardado» antes de cambiar de carrito.
- Los carritos no se pierden si cierra el navegador o cambia de computadora: siguen abiertos en su turno.
- Al volver a un carrito, el panel puede avisarle de cambios: un producto que ya no está activo, un precio que cambió o una serie que ya no está disponible. Léalos y pulse «Entendido».

### Pestaña «Ing. y Egr. Excepcionales»

Para el dinero que entra o sale de la caja sin ser una venta, por ejemplo cambio que se trae, un gasto menor o un depósito en el banco.

1. En «Movimiento» elija «Egreso (sale dinero)» o «Ingreso (entra dinero)».
2. En «Tipo» elija de qué se trata. La lista la define el administrador en «Configuración», pestaña «Tipos de ingreso y egreso». Si dice «Sin tipos disponibles», avise al administrador.
3. Elija la «Moneda».
4. Escriba el «Monto» y el «Motivo». «Comprobante (opcional)» es para anotar el número de una factura o recibo. Si el tipo lo pide, el campo dice «Comprobante» y es obligatorio; si falta, el botón dice «Este tipo pide el número de comprobante.»
5. Debajo ve cuánto efectivo hay disponible en esa moneda.
6. Pulse «Registrar». Aparecerá «Egreso registrado.» o «Ingreso registrado.»
7. **Depósito en banco.** Es un egreso: elija «Egreso (sale dinero)» y, en «Tipo», el de depósito en banco. El formulario cambia: escriba el «Banco», el «N.º de comprobante» (el número de la boleta) y, si quiere, una «Nota (opcional)». Pulse «Registrar». Aparecerá «Depósito registrado.» Si hubo un error, no lo corrija usted: otra persona (supervisor o administrador) lo anula en «Supervisión», pestaña «Depósitos». Vea [06-supervision.md](06-supervision.md).
8. **Multas pendientes.** Si un supervisor o el administrador le puso una multa, arriba de «Movimientos del turno» aparece «Multas pendientes», con el monto, la fecha y el motivo. Pulse «Cobrar en caja»: se paga entera, en efectivo y en la misma moneda, y el dinero entra a la caja del turno abierto. Verá «Multa pagada: … entraron a la caja de este turno.»
9. Abajo, «Movimientos del turno» lista lo que ya registró, con «Hora», «Movimiento», «Tipo», «Motivo», «Estado» y «Monto». En «Estado» dice «Vigente» o «Anulado».

### Pestaña «Créditos»

Para cobrar lo que los clientes le deben.

1. Verá la lista de créditos pendientes con el nombre del cliente y «Saldo … de …».
2. Pulse «Cobrar» en el que corresponda.
3. Elija el «Medio» («Efectivo», «QR (registro manual)» o «Transferencia»). El «Monto» viene con el saldo completo; cámbielo si el cliente paga solo una parte. Con QR escriba la «Referencia del QR».
4. Pulse «Registrar cobro». Verá «Cobro registrado en su turno abierto.»

Necesita tener un turno abierto: el cobro entra en su caja. Si no lo tiene, ábralo primero en «Terminal».

### Pestaña «Mi reporte»

Es el resumen de sus ventas.

1. **«Turno actual»**: lo que lleva vendido desde que abrió la caja. Se actualiza solo cada 60 segundos; también puede pulsar «Actualizar». Muestra, por cada moneda: «Ventas realizadas», «Vendido antes de descuentos», «Descuentos», «Total vendido», lo cobrado «En efectivo», «Con QR» y «Por transferencia», lo «A crédito», «Ventas anuladas», «Devuelto por anulaciones», «Ingresos excepcionales» y «Egresos excepcionales».
2. Pulse «Imprimir» para sacar una hoja del reporte.
3. **«Días anteriores»**: sus turnos ya cerrados. Pulse «Ver turno» para ver el resumen de ese día y la lista «Ventas del turno». «Cerrar el detalle» vuelve a la lista. «Cargar más» trae turnos más viejos.

Si no tiene turno abierto, dirá «No tiene un turno abierto. Abra uno en «Terminal» para ver aquí sus ventas del día.»

### Pestaña «Ventas y anulaciones»

El historial de ventas. Para quien vende se llama «Mis ventas»; el supervisor y el administrador ven «Ventas».

1. Si quiere acotar, escriba «Ventas desde» y «Ventas hasta». Sin fechas se ven las más recientes.
2. Use «Buscar por número de recibo» (por ejemplo A-000012 o A12).
3. Pulse «Ver recibo» para ver el comprobante.
4. Para anular una venta, pulse «Solicitar anulación». Escriba el «Motivo de la anulación» y pulse «Enviar solicitud». La venta queda como «Anulación solicitada» hasta que otra persona la apruebe (supervisor o administrador, vea [05-aprobaciones.md](05-aprobaciones.md)). Quien vendió no puede aprobar su propia anulación.
5. «Cargar más» muestra ventas más antiguas.

### Ventas por WhatsApp

Esto rige cuando su comercio tiene encendida la venta por WhatsApp. Si no la tiene, no verá nada de lo siguiente.

**Qué es.** Cuando se confirma en NovuChat un pedido que un cliente hizo por WhatsApp, el panel registra la venta y prepara su recibo, con el mismo tipo de número que los de la caja. Quien confirma elige allí cómo se pagó: QR, transferencia o efectivo.

- **No entra en la caja de nadie.** No hace falta tener el turno abierto, y ese dinero no se suma al efectivo que usted cuenta al cerrar.
- **El precio es el del pedido.** Si es muy distinto del precio de su lista (más de 20 %), una persona tiene que aceptarlo en NovuChat.
- **El envío no figura en el recibo:** el recibo trae solo los productos.
- **Quién las ve.** El supervisor y el administrador, en la pestaña «Ventas y anulaciones» y en «Archivo de recibos». Quien vende no las ve.
- **Se anulan en NovuChat**, anulando el pedido. En la lista no aparece «Solicitar anulación» y en la columna «Anulación» dice «Venta por WhatsApp: se anula en NovuChat, anulando el pedido.» Ya anulada, dice «Venta por WhatsApp.»

**Si la compra ya está en la caja.** A veces el cliente pide por WhatsApp y además paga en el mostrador. En ese caso NovuChat pregunta si es la misma compra. Si responde que sí, el pedido **se une** a ese recibo: no se confirma como otra venta, no se descuenta la mercadería dos veces y el recibo de la caja queda igual. En la lista, el «Estado» de esa venta agrega «Unida al pedido de WhatsApp».

- Si después se anula en NovuChat un pedido unido, la venta de la caja sigue como estaba.
- Si hay que devolver la compra, anule la venta en la caja como siempre, y anule también el pedido en NovuChat.

### Pestaña «Cierre de turno»

Al terminar el día se cuenta el efectivo y se cierra la caja.

1. Antes de nada, el panel revisa que no queden carritos abiertos. Si hay, dice «Hay 2 carritos abiertos: cóbrelos o cancélelos antes de cerrar la caja.» Para cada uno puede pulsar «Retomar» (para cobrarlo) o «Cancelar con motivo».
2. Por cada moneda verá cómo se llega al efectivo que debería haber: «Apertura», «Efectivo cobrado», «Devuelto por anulaciones (se resta)», «Ingresos excepcionales (se suman)» y «Egresos excepcionales (se restan)». El resultado es «Efectivo esperado». «QR (informativo)», «Transferencias (informativo)» y «Créditos otorgados (informativo)» no suman al efectivo.
3. Cuente los billetes y monedas de la caja y escriba el total en «Efectivo contado en BOB» (y en cada otra moneda).
4. Debajo aparece la «Diferencia»: «(cuadra)», «(faltante)» o «(sobrante)».
5. Si pasó algo mientras tenía la pantalla abierta, pulse «Actualizar» para traer los montos al día.
6. Pulse «Cerrar turno». El panel pregunta «¿Cerrar el turno con estos conteos? No se puede deshacer.» Pulse «Sí, cerrar turno».
7. Verá «Turno cerrado» con el arqueo (esperado, contado y diferencia). Pulse «Continuar».

## Qué hace cada botón

**Abrir turno**
- **«Abrir turno»**: abre su caja con el efectivo inicial que escribió.

**Terminal**
- **«Agregar»**: pone el producto en el carrito.
- **«Elegir series» / «Ocultar series»**: muestra u oculta la lista de series disponibles de un producto.
- **«Quitar»**: saca el producto del carrito.
- **«Solicitar aprobación» / «Solicitar de nuevo»**: pide al supervisor que apruebe un descuento que pasa su tope.
- **«Volver a consultar»**: revisa si el supervisor ya contestó.
- **«Cobrar»**: pasa a la pantalla de cobro.
- **«Ver carrito»**: aparece abajo, en el celular, y lo lleva al carrito.
- **«Nuevo carrito»**: abre otro carrito.
- **«Renombrar» / «Guardar nombre» / «Cerrar sin cambiar»**: cambia el nombre del carrito.
- **«Cancelar carrito» / «Confirmar cancelación» / «Volver sin cancelar»**: borra el carrito con motivo, o se arrepiente.
- **«Entendido»**: cierra un aviso.
- **«Volver al carrito»**: regresa de «Cobro» a corregir el carrito.
- **«Agregar otro medio» / «Quitar este pago»**: suma o saca una forma de pago.
- **«Solicitar aprobación del crédito»**: pide al supervisor que apruebe el crédito.
- **«Confirmar cobro»**: registra la venta.
- **«Imprimir»**, **«Preparar WhatsApp»**, **«Abrir WhatsApp (se envía desde su teléfono)»**: ver [02-recibos.md](02-recibos.md).
- **«Nueva venta»**: vuelve al terminal para la próxima venta.
- **«Reintentar»**: vuelve a pedir el recibo.

**Ing. y Egr. Excepcionales**
- **«Registrar»**: guarda el ingreso, el egreso o el depósito.
- **«Cobrar en caja»**: paga una multa pendiente con el efectivo de su caja.

**Créditos**
- **«Cobrar»**: abre el formulario de cobro de un crédito.
- **«Registrar cobro»**: guarda el cobro.
- **«Cancelar»**: cierra el formulario sin cobrar.

**Mi reporte**
- **«Actualizar»**: trae los datos al momento.
- **«Imprimir»**: imprime el reporte.
- **«Ver turno» / «Cerrar el detalle»**: abre o cierra el resumen de un día anterior.
- **«Cargar más»**: muestra más turnos o ventas.

**Ventas y anulaciones**
- **«Ver recibo»**: muestra el comprobante de esa venta.
- **«Solicitar anulación»**: abre la ventana para pedir la anulación.
- **«Enviar solicitud»**: manda la solicitud al supervisor.
- **«Cancelar»**: cierra la ventana sin pedir nada.
- **«Cargar más»**: muestra ventas más antiguas.

**Cierre de turno**
- **«Retomar»**: lleva un carrito abierto de vuelta al terminal para cobrarlo.
- **«Cancelar con motivo»**: cancela un carrito abierto.
- **«Actualizar»**: vuelve a leer los montos del turno.
- **«Cerrar turno» / «Sí, cerrar turno»**: cierra la caja.
- **«Continuar»**: sale del resumen del cierre.

## Ejemplo

Es martes, 9 de la mañana. Ana es vendedora en una tienda de electrodomésticos de fantasía.

1. Ana entra a «Venta». No tiene turno. Cuenta el efectivo de la caja: 150 Bs. En «Efectivo inicial en Bolivianos (BOB)» escribe 150 y pulsa «Abrir turno».
2. Llega un cliente que quiere dos parlantes de 350 Bs cada uno. Ana escribe «parlante» en «Buscar por nombre, SKU o marca», pulsa «Agregar» y luego sube «Cantidad» a 2. El subtotal es «Bs 700,00».
3. El cliente pide un descuento de 50 Bs. El tope de Ana es 5 % (35 Bs en esta venta de 700 Bs). Ana escribe 50 en «Descuento (monto)» y «cliente frecuente» en «Motivo del descuento». El panel dice «El descuento supera su tope: necesita la aprobación de un supervisor.» Ana pulsa «Solicitar aprobación».
4. Mientras espera, Ana pulsa «Nuevo carrito» y atiende a otra persona. El carrito de los parlantes queda guardado.
5. Luis, el supervisor, aprueba el descuento. Ana vuelve al primer carrito: ve «Aprobación del supervisor lista». El total es «Bs 650,00».
6. Pulsa «Cobrar». En «Medio» deja «Efectivo». El cliente entrega un billete de 700. Ana escribe 700 en «Efectivo recibido (para calcular el cambio)». El panel muestra «Cambio a entregar: Bs 50,00».
7. Ana pulsa «Confirmar cobro». Aparece «La venta se registró correctamente.» Pulsa «Imprimir», entrega el recibo y el cambio, y pulsa «Nueva venta».
8. Al mediodía hay mucho efectivo en la caja. Ana va a «Ing. y Egr. Excepcionales», elige «Egreso (sale dinero)», el tipo de depósito en banco, escribe 500 en «Monto», «Banco Ejemplo» en «Banco» y el número de su boleta en «N.º de comprobante». Pulsa «Registrar» y ve «Depósito registrado.»
9. A las 7 de la noche, Ana va a «Cierre de turno». Ya no tiene carritos abiertos. El panel dice «Efectivo esperado: Bs 300,00» (150 de apertura más 650 cobrados, menos 500 depositados). Cuenta la caja: hay 300. Escribe 300 en «Efectivo contado en BOB»; dice «Diferencia: Bs 0,00 (cuadra)». Pulsa «Cerrar turno» y «Sí, cerrar turno».

Si su comercio vende por WhatsApp, un ejemplo más. Una clienta pide por WhatsApp un parlante y pasa a pagarlo en la tienda. Ana lo cobra en «Terminal». Cuando Luis confirma el pedido en NovuChat, se le pregunta si es la misma compra y responde que sí: queda un solo recibo, el de Ana, que en la lista dice «Confirmada · Unida al pedido de WhatsApp».

## Si algo falla

- **«Esta venta es de un pedido de WhatsApp: para anularla, anule el pedido en NovuChat.»** → Haga la anulación en NovuChat; desde el panel no se puede.
- **«No hay un turno abierto. Abra el turno para vender.»** → Abra la caja con «Abrir turno».
- **«Ya hay un turno abierto en la caja.»** → Ya tiene uno; recargue la página y siga vendiendo.
- **«El comercio no tiene monedas de caja declaradas.»** o **«El comercio no tiene mercados declarados.»** → La tienda no está configurada del todo. Avise al administrador.
- **«Agregue al menos un producto al carrito.»** → Pulse «Agregar» en algún producto.
- **«Elija las series de …»** → Pulse «Elegir series» y marque una por cada unidad.
- **«Hay productos sin precio en esta moneda: quítelos o cambie la moneda.»** → Quite el producto o cambie la «Moneda de la venta».
- **«Corrija el descuento: debe ser menor al subtotal y llevar un motivo.»** → Escriba el motivo y revise que el descuento sea menor que el total.
- **«El teléfono debe tener de 6 a 15 dígitos.»** → Escriba solo números. **«Escriba el nombre del cliente: el teléfono se guarda con él.»** → Complete «Cliente (opcional)».
- **«El descuento necesita la aprobación de un supervisor: solicítela abajo.»** → Pulse «Solicitar aprobación».
- **«El supervisor rechazó su solicitud de descuento.»** → Lea el motivo. Puede bajar el descuento o pulsar «Solicitar de nuevo».
- **«La aprobación venció. Solicite otra.»** → Pulse «Solicitar de nuevo».
- **«Falta cobrar Bs …»** (junto al botón «Confirmar cobro») → Los pagos no llegan al total: complete los montos.
- **«Los pagos superan el total: ajuste los montos.»** → Baje alguno de los montos.
- **«Efectivo: lo recibido no puede ser menor al monto.»** → Revise «Efectivo recibido».
- **«QR: escriba la referencia que muestra el banco.»** → Complete «Referencia del QR».
- **«No hay medios de pago habilitados: avise al administrador.»** → El administrador debe habilitar medios en «Configuración».
- **«El crédito exige el nombre del deudor: vuelva al carrito y escríbalo en «Cliente».»** → Pulse «Volver al carrito» y escriba el nombre.
- **«El crédito necesita la aprobación de un supervisor.»** → Pulse «Solicitar aprobación del crédito».
- **«No hay existencias suficientes.»** → No alcanza la mercadería en ese almacén. Cambie la cantidad o elija otro «Almacén». Durante un conteo dirá «No alcanza el stock de …» sin dar cifras.
- **«El precio cambió mientras vendía. Revise el carrito y vuelva a cobrar.»** → El panel vuelve al carrito con los precios nuevos. Revise el total y pulse «Cobrar» otra vez.
- **«El carrito cambió en otra ventana o equipo. Revise la versión que se muestra y pulse «Cobrar» de nuevo.»** → Alguien más abrió el mismo carrito. Revise y vuelva a cobrar.
- **«Este carrito no se pudo guardar todavía. Espere a que diga «Guardado» antes de cambiar de carrito.»** → Espere unos segundos; revise su conexión a internet.
- **«Este carrito ya no está abierto: se cobró o se canceló desde otra ventana o equipo.»** → Pulse «Nuevo carrito».
- **«Esta venta ya estaba registrada: …No se cobró de nuevo; este es su recibo original.»** → El primer cobro sí se había registrado. No cobre otra vez; use ese recibo.
- **«El recibo todavía no está listo.»** → Pulse «Reintentar» después de unos segundos.
- **«Hay ventas en espera sin cobrar ni cancelar. Cóbrelas o cancélelas antes de cerrar el turno.»** → Vaya a la lista de carritos de «Cierre de turno» y cobre o cancele cada uno.
- **«Falta contar el efectivo de una moneda.»** → Escriba el efectivo contado en cada moneda.
- **«El efectivo esperado cambió (por ejemplo, por una anulación). Revíselo y vuelva a confirmar.»** → Mire los montos nuevos, cuente de nuevo si hace falta y pulse otra vez «Cerrar turno».
- **«El turno ya se cerró en otra ventana.»** → Ya está cerrado; siga con «Continuar» o abra otro.
- **«El egreso es mayor que el efectivo disponible en esa moneda.»** o **«El depósito es mayor que el efectivo disponible en esa moneda.»** → Revise el monto: no hay tanto efectivo en la caja.
- **«Escriba el banco.»** o **«Escriba el número de la boleta.»** (junto al botón «Registrar») → Complete esos datos del depósito.
- **«Elija el tipo de movimiento.»** → No hay un tipo para elegir; avise al administrador.
- **«El monto debe ser mayor a cero.»** o **«El monto «…» no es válido: escriba solo el número, por ejemplo 20 o 20,50.»** → Corrija el monto.
- **«El cobro es mayor que el saldo del crédito.»** → Baje el monto al saldo que debe el cliente.
- **«No hay créditos pendientes.»** → No hay nada que cobrar.
- **«Su sesión venció. Inicie sesión de nuevo.»** → Ingrese otra vez; el panel lo devuelve a donde estaba.
- **«La fecha Desde no puede ser posterior a Hasta.»** (en «Ventas y anulaciones») → Corrija las fechas.
- **«Nadie puede aprobar su propia solicitud.»** → Pida a otra persona que apruebe.
