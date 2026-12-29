<!-- pantalla: reportes -->
# Reportes

## Para qué sirve

Es el índice de todos los reportes de su negocio, ordenados por tema. Cada reporte responde una pregunta: ¿cuánto vendí?, ¿qué se está agotando?, ¿qué producto no se mueve? La ven el supervisor y el administrador. Algunos reportes aparecen solo si su comercio tiene contratado el punto de venta, el inventario o los recibos. El supervisor no ve costos: en los reportes de inventario, las columnas y cifras de costo salen solo para el administrador.

## Paso a paso

### Elegir un reporte

1. Entre a «Reportes». Verá cuatro grupos: «Ventas y caja», «Inventario», «Recibos» y «Sistema». Cada reporte tiene su nombre y una frase que dice qué muestra.
2. Pulse el reporte que quiera. Algunos se abren aquí mismo; otros lo llevan a su pantalla («Ventas y anulaciones», «Créditos», «Recibos emitidos», «Registro del sistema», «Inicios de sesión», «Existencias por almacén», «Registro de acciones del inventario» y «Exportar ventas y auditoría del punto de venta»). Esos se explican en el capítulo de su pantalla.
3. Para volver al índice pulse «Todos los reportes».

### Cómo se usa un reporte que se abre aquí

1. Arriba elija el período: «Hoy», «Ayer», «Esta semana», «Este mes» o «Entre fechas» (con «Desde» y «Hasta»). Debajo verá el período en palabras. El panel recuerda el que usted eligió.
2. Algunos reportes tienen filtros propios: «Almacén» («Todos los almacenes», «Tienda», «Depósito 1», «Depósito 2»), «Producto», «Últimos» (30, 60 o 90 días) u «Ordenar por».
3. Pulse el título de una columna para ordenar, cuando se pueda.
4. Abajo, «Descargar CSV» (una planilla simple que se abre con Excel) y «Descargar Excel» bajan la misma tabla que ve. Están apagados si no hay filas.

### Ventas por WhatsApp en los reportes

Esto rige cuando su comercio tiene encendida la venta por WhatsApp.

- En las ventas por vendedor, por caja y por turno, las de WhatsApp van juntas en una fila llamada «WhatsApp».
- En «Cobrado por medio de pago» tienen filas propias, por ejemplo «QR (WhatsApp)», y el total dice «Cobrado en caja y por WhatsApp». Si en el período también hubo ventas a crédito, dice «Total en caja y por WhatsApp (incluye crédito)».
- En las ventas por moneda, producto, categoría y marca van sumadas con las de caja, y si en el período hubo alguna, el reporte dice «Incluye las ventas de caja y las de WhatsApp.»
- Ese dinero no entra en la caja de nadie.
- Un pedido unido a una compra de la caja cuenta una sola vez, como venta de caja.

Por ejemplo, si Luis mira las ventas por vendedor de ayer, ve una fila con Ana y otra con «WhatsApp»: lo de la segunda no lo cobró ningún vendedor.

### Los reportes de inventario, uno por uno

**«Kardex de un producto».** Responde: ¿qué pasó con este producto? Elija el «Producto» (y, si quiere, un «Almacén»). Por cada almacén verá «Había al empezar», «Entraron», «Salieron» y «Había al terminar», y la lista de movimientos con «Fecha», «Operación», «Referencia», «Movimiento» y «Saldo». El administrador ve además el «Costo unitario». Un almacén en conteo muestra «Oculto» en lugar de cifras. Si dice «El saldo guardado no coincide con el calculado en este almacén. Avise al administrador.», avise.

**«Valor del inventario».** Responde: ¿cuánto vale hoy lo que tengo? No depende del período: es una foto de este momento. Muestra «A costo vigente» (solo el administrador) y «A precio de lista» por cada mercado, y una tabla con la existencia de cada producto por almacén, su costo y su precio. Si un producto no tiene costo dice «Sin costo» y no suma en el valor a costo; avisos como «43 producto(s) no tienen costo» lo cuentan. El valor es a precio de lista, no lo cobrado.

**«Productos de mayor venta».** Responde: ¿qué es lo que más sale? Elija «Últimos» 30, 60 o 90 días y «Ordenar por» «Unidades» o «Monto a precio de lista de hoy». La tabla trae «Unidades vendidas», «Existencia», «Venta diaria promedio» y «Días que alcanza la existencia». Cuenta ventas y pedidos de WhatsApp, y descuenta las anulaciones.

**«Productos de baja rotación».** Responde: ¿qué casi no se vende? Muestra los productos con existencia que menos salieron, primero los que no se movieron. Mismos filtros y columnas que el anterior.

**«Cobertura de existencias».** Responde: ¿para cuántos días me alcanza? Calcula, al ritmo de venta de los últimos 30, 60 o 90 días, en cuántos días se acaba cada producto. Primero salen los que antes se acaban.

**«Productos sin movimiento».** Responde: ¿qué producto tengo parado en el estante? Lista los que tienen existencia pero no tuvieron ninguna entrada ni salida en los últimos 30, 60 o 90 días. Trae «Último movimiento» y «Días sin movimiento». Si no hay, dice «Todos los productos con existencia tuvieron movimiento.»

**«Productos que se agotaron».** Responde: ¿cuándo me quedé sin mercadería? Por cada vez que un producto llegó a cero muestra «Se agotó el», «Lo agotó» (por ejemplo una venta), «Se repuso el» y «¿Sigue agotado?».

**«Ingresos de mercadería (a costo vigente)».** Responde: ¿qué entró a los almacenes? Trae «Entraron», «Salieron» y, para el administrador, «Valor a costo». Se valora con el costo que tiene hoy cada producto, no necesariamente el que se pagó.

**«Traspasos entre almacenes».** Responde: ¿qué pasó de un almacén a otro? Sale de uno con cantidad negativa y entra al otro con cantidad positiva.

**«Ajustes de existencia».** Responde: ¿qué correcciones se hicieron a mano? Muestra cada ajuste con su fecha, producto, almacén y cantidad.

**«Mermas del período».** Responde: ¿qué se dañó o se perdió? Productos dados de baja del inventario.

**«Conteos con diferencias».** Responde: ¿cuánto faltaba o sobraba al contar? Por cada conteo cerrado muestra «Productos con diferencia», «Sobraban» y «Faltaban».

**«Pedidos de WhatsApp por estado».** Responde: ¿cuántos pedidos llegaron por WhatsApp y qué pasó con ellos? Muestra cuántos están «Confirmado», «Anulado» y «Rechazado por falta de existencia», con sus unidades. Se ve también el monto a precio de lista, tanto el supervisor como el administrador. Ese monto puede ser distinto de lo cobrado; lo cobrado está en los reportes de ventas. Cuando su comercio tiene encendida la venta por WhatsApp, los pedidos con recibo se cuentan en pedidos y unidades, pero no suman en ese monto: junto a las cifras verá, por ejemplo, «· 1 con recibo», en la fila del pedido el monto dice «Con recibo», y un aviso explica «2 pedidos con recibo: su monto está en los reportes de ventas y no entra en «A precio de lista».» Un pedido unido a una compra de la caja también tiene recibo (el de la caja), pero la mercadería salió con esa venta: no aparece en este reporte ni en esas cuentas.

**«Series y garantías».** Responde: ¿qué garantías están por vencer? No depende del período. Muestra cuántas unidades con número de serie hay «En existencia», «Vendidas» y «Dadas de baja por merma», y la tabla de garantías de las vendidas con «Garantía hasta», «Estado» («Vigente», «Por vencer» o «Vencida») y «Días que faltan».

## Qué hace cada botón

- **Cada reporte del índice**: lo abre, o lo lleva a su pantalla.
- **«Todos los reportes»**: vuelve al índice.
- **«Hoy» / «Ayer» / «Esta semana» / «Este mes» / «Entre fechas»**: eligen el período.
- **«Descargar CSV»**: baja la tabla como planilla simple.
- **«Descargar Excel»**: baja la tabla como libro de Excel.

## Ejemplo

Luis, supervisor de una tienda de fantasía, quiere saber qué pedir al proveedor.

1. Entra a «Reportes» y pulsa «Cobertura de existencias».
2. Deja «Últimos» en 30 días. Arriba de la tabla ve «Parlante portátil», con «Existencia 1», «Venta diaria promedio 0,1» y «Días que alcanza la existencia 10».
3. Pulsa «Descargar Excel» y se lo manda al encargado de compras.
4. Vuelve a «Todos los reportes» y abre «Productos sin movimiento» con 90 días: ve tres televisores que no se movieron. Decide hacer una oferta.

## Si algo falla

- **«No hay nada que mostrar en este período.»** → Pruebe con otro período o filtro.
- **«Elija un producto»** (en «Kardex de un producto») → El reporte no se arma hasta que elija uno.
- **«Este producto no tiene movimientos.»** → No hay nada que mostrar de ese producto.
- **«Hay más movimientos de los que se pueden mostrar: las cifras son parciales; acorte el período.»** → Elija un período más corto.
- **«Hay más datos de los que se pueden mostrar de una vez: las cifras son parciales.»** → Use la descarga o avise a NovuTienda.
- **«Este reporte no se muestra mientras haya un conteo abierto: depende de las existencias, que se ocultan hasta que se cierre.»** → Espere a que se cierre el conteo.
- **«Falta el tipo de cambio para valorar en: …»** → El administrador debe cargarlo en «Tipo de cambio».
- **«Ningún producto se agotó en este período.»**, **«No hubo mermas en este período.»** y similares → No pasó nada de eso; no es un error.
- **«Su sesión venció. Inicie sesión de nuevo.»** → Ingrese otra vez.
