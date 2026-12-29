<!-- pantalla: registro -->
# Registro del sistema

## Para qué sirve

Es el cuaderno donde el panel anota lo que se hizo, quién lo hizo y cuándo: ventas, anulaciones, cambios de precio, ingresos de mercadería, invitaciones y más. También guarda quién entró al panel y los avisos del sistema. La ven el supervisor y el administrador. No muestra datos de los clientes.

Tiene cuatro pestañas: «Acciones», «Inicios de sesión», «Alertas» y «¿Todo cuadra?». La última es solo del administrador.

## Paso a paso

### Pestaña «Acciones»

1. Arriba elija el período: «Hoy», «Ayer», «Esta semana», «Este mes» o «Entre fechas». Con «Entre fechas» escriba «Desde» y «Hasta». Por defecto se ve la semana.
2. Si quiere ver solo un tipo de hecho, elija en «Acción» una opción, por ejemplo «Venta anulada», «Ajuste de existencia» o «Sitio publicado». «Todas las acciones» lo muestra todo.
3. Si quiere ver lo que hizo una sola persona, elija su correo en «Persona».
4. La tabla «Registro de acciones» tiene «Fecha y hora», «Persona» (con su cargo), «Acción» y «Motivo». Pulse «Fecha y hora» para ordenar.
5. Para guardar lo que ve como planilla, pulse «Descargar CSV» (una planilla simple que se abre con Excel) o «Descargar Excel».

Cuando su comercio tiene encendida la venta por WhatsApp, verá además estas acciones: «Venta por WhatsApp», «Pedido de WhatsApp unido a una venta», «Pedido de WhatsApp separado de una venta» (cuando se anula en NovuChat un pedido que estaba unido) y «Venta por WhatsApp anulada». En «Persona» dice «WhatsApp», porque no las hizo nadie desde el panel. Por ejemplo, una fila «30/11/2026 11:05», «WhatsApp», «Venta por WhatsApp».

### Pestaña «Inicios de sesión»

Muestra quién entró al panel y cuándo. Funciona igual: elija el período, y si quiere una «Persona». La tabla «Inicios de sesión» tiene «Fecha y hora» y «Persona». También se descarga con «Descargar CSV» y «Descargar Excel».

### Pestaña «Alertas»

Lista los avisos del sistema, por ejemplo cuando una fuente del tipo de cambio no respondió. Cada fila tiene «Fecha y hora» y «Qué pasó». Si no hay avisos, dice «Sin alertas: aquí aparecen los avisos del tipo de cambio».

### Pestaña «¿Todo cuadra?» (solo administrador)

Es una revisión que usted pide cuando quiere estar tranquilo. Comprueba tres cosas: que cada venta y cada pedido de WhatsApp hayan descontado la mercadería que corresponde (y la hayan devuelto si se anularon), que la existencia de cada producto sea la suma de sus movimientos, y que la caja de cada turno cerrado salga de sus ventas, cobros y movimientos.

1. Pulse «Revisar ahora». Puede tardar unos segundos. Se puede usar hasta 3 veces por hora.
2. Si todo está bien, verá «Todo cuadra.» con cuántas ventas, turnos, movimientos y productos se revisaron.
3. Si hay diferencias, verá «Hay … diferencias» y la tabla «Diferencias encontradas» con «Qué se revisó» («Ventas e inventario», «Pedidos de WhatsApp e inventario», «Existencias y movimientos» o «Caja de cada turno»), «Dónde» y «Qué no cuadra». Avise a NovuTienda con esa lista.

## Qué hace cada botón

- **«Hoy» / «Ayer» / «Esta semana» / «Este mes» / «Entre fechas»**: eligen el período.
- **«Descargar CSV»**: baja lo que ve como una planilla simple.
- **«Descargar Excel»**: baja lo que ve como libro de Excel. Los dos están apagados si no hay filas.
- **«Revisar ahora»** (administrador): corre la revisión de «¿Todo cuadra?».

## Ejemplo

Ana vendió un televisor ayer y hoy la dueña quiere saber quién cambió un precio de la tienda.

1. La dueña entra a «Registro del sistema», pestaña «Acciones», y pulsa «Esta semana».
2. En «Acción» elige «Cambio de precio». La tabla muestra una fila: «30/11/2026 10:15», «luis@ejemplo.com (Supervisor)», «Cambio de precio».
3. Para guardarlo, pulsa «Descargar Excel».
4. Después pasa a «¿Todo cuadra?», pulsa «Revisar ahora» y lee «Todo cuadra. Se revisaron 120 ventas, 30 turnos, 400 movimientos y 80 productos.»

## Si algo falla

- **«No hay registros en este período con esos filtros»** → Amplíe el período o quite la acción o la persona.
- **«Hay más de 200 registros en este período: se muestran los más recientes.»** → Acorte el período o elija una acción o una persona.
- **«Con una acción y una persona a la vez, la persona se busca solo entre esos registros: acorte el período para no perder ninguno.»** → Acorte el período.
- **«Sin alertas: aquí aparecen los avisos del tipo de cambio»** → No hay avisos; es buena señal.
- **«El negocio tiene más registros de los que esta revisión puede leer de una vez, así que no se revisó: pida a NovuTienda una revisión completa.»** → Avise a NovuTienda.
- **«Hay … diferencias»** (en «¿Todo cuadra?») → Avise a NovuTienda con la lista.
- **«Ya se revisó varias veces en esta hora. Intente más tarde.»** → Se puede usar hasta 3 veces por hora. Espere un rato y vuelva a intentar.
- **«Su sesión venció. Inicie sesión de nuevo.»** → Ingrese otra vez.
