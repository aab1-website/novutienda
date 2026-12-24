<!-- pantalla: configuracion -->
# Configuración

## Para qué sirve

Es donde el administrador deja listos los datos de su comercio: nombre, dirección, NIT y logo; cómo se cobra en la caja (medios de pago, topes de descuento, serie de los recibos); el diseño de los recibos; y cómo se redondean los precios. Solo la ve el administrador. Siempre está disponible.

Tiene hasta cuatro pestañas, en este orden:

- «Negocio y POS» (lleva ese nombre en pantalla; trata del negocio y de la caja).
- «Tipos de ingreso y egreso». Aparece solo si su comercio tiene contratado el punto de venta. Define las listas de tipos que se eligen en la caja y el tope de multa del supervisor.
- «Plantilla del recibo». Aparece solo si su comercio tiene contratados los recibos.
- «Cuentas de cobro». Aparece solo si su comercio tiene la pantalla «Cotizaciones».

Lo que se cambia aquí afecta a todo el comercio. Conviene hacerlo con calma y no durante la hora de más ventas.

## Paso a paso

### Pestaña «Negocio y POS»

La pestaña tiene cuatro bloques, uno debajo del otro.

#### 1. «Datos del negocio»

1. Escriba el «Nombre del negocio» (obligatorio), la «Dirección», el «Teléfono» y el «NIT» (solo números).
2. El logo conviene subirlo en «Catálogo y sitio», pestaña «Apariencia». Si no tiene logo subido, aquí hay un campo «Logo por dirección web (opcional; mejor súbalo en Catálogo y sitio)» que acepta una dirección que empiece con https://.
3. Pulse «Guardar datos del negocio». Los datos se guardan una sola vez y se usan en la caja y en los recibos nuevos. Aparece «Datos del negocio guardados. Se usan en la caja y en los recibos nuevos.»
4. Los recibos ya emitidos conservan los datos que tenían.
5. Si uno de los dos lugares falla, el panel dice cuál se guardó y cuál no, y ofrece «Reintentar en la configuración de la caja» o «Reintentar en la plantilla de recibos».

#### 2. «Punto de venta»

1. **Colores:** «Color primario» y «Color secundario» del punto de venta.
2. **«Moneda por defecto»:** la moneda con que se abre el terminal de venta. Solo ofrece las monedas en que su comercio cobra.
3. **«Serie del recibo»:** de 1 a 6 letras mayúsculas o números. Es la letra que encabeza el número de cada recibo, por ejemplo la A de A-000012. Se define solo aquí.
4. **«Medios de pago habilitados»:** marque los que acepta: «Efectivo», «QR», «Transferencia» y «Crédito». Debe haber al menos uno.
5. **«Tope de descuento sin aprobación (% del subtotal)»:** un porcentaje para «Vendedor», otro para «Supervisor» y otro para «Administrador». Hasta ese porcentaje del subtotal pueden dar descuento sin pedir permiso; por encima, necesitan la aprobación de un supervisor. Acepta decimales con coma; de 0 a 100.
6. **«Texto del recibo»:** un texto que se imprime en el recibo.
7. Pulse «Guardar configuración». Aparece «Configuración guardada.»

#### 3. «Mercados y monedas»

Solo se mira. Muestra los mercados de su comercio, la moneda de venta, la moneda base del precio, si usa tipo de cambio, las monedas de cobro en caja y la moneda del costo. Dice: «Solo lectura. Los mercados y las monedas los define el operador de la plataforma; para cambiarlos, solicítelo a él.»

#### 4. «Redondeo de precios»

Dice cómo se redondea el precio final de venta en la caja, la web y WhatsApp, moneda por moneda, en palabras simples con un ejemplo, por ejemplo «Bolivianos: sin decimales (Bs 3.431)».

1. Normalmente solo se lee: «Solo lo cambia el operador de NovuTienda; para modificarlo, solicítelo a él.»
2. Si su cuenta permite cambiarlo, la pantalla dice «Usted puede cambiarlo.» y muestra un formulario: «Cómo se redondea» («Con centavos o sin ellos» o «De tantos en tantos»), «Decimales» o «De cuánto en cuánto», y «Hacia dónde» («Al más cercano (la mitad sube)», «Siempre hacia arriba» o «Siempre hacia abajo»). Debajo ve «Quedaría así: …» con un ejemplo.
3. Pulse «Guardar el redondeo» y confirme con «Sí, cambiar el redondeo». Cambian los precios de la caja, la web y WhatsApp, y el sitio se actualiza solo. Queda anotado quién y cuándo.

### Pestaña «Tipos de ingreso y egreso»

Aquí se definen los tipos que se eligen al registrar un ingreso o un egreso en la caja (pantalla «Venta», pestaña «Ing. y Egr. Excepcionales»). Así los reportes muestran en qué se gastó y de dónde entró el dinero. Hay dos listas, «Tipos de egreso (salidas de dinero)» y «Tipos de ingreso (entradas de dinero)», y debajo el «Tope de multa para supervisores».

1. En la lista que corresponda pulse «Agregar un tipo». Escriba el «Nombre del tipo (egreso)» o «Nombre del tipo (ingreso)» (obligatorio, de 2 a 60 letras; no puede repetirse).
2. Deje marcada «Se puede elegir» si quiere que el tipo aparezca en la caja.
3. Marque «Pedir siempre el número de comprobante» si, al usar ese tipo, la caja debe exigir el número de una factura o recibo.
4. Si agregó un tipo por error y aún no lo guardó, pulse «Quitar este tipo nuevo». Cada lista admite hasta 30 tipos; al llegar a 30 el botón «Agregar un tipo» se apaga. Los tipos guardados no se borran, así que siguen contando aunque estén desactivados.
5. Un tipo ya guardado no se borra: quite la marca «Se puede elegir» y deja de aparecer en la caja; sus movimientos anteriores se conservan.
6. Hay tipos que pone el sistema y no se cambian: «Depósito en banco» (egreso), «Anulación de depósito» y «Pago de multa» (ingresos). No aparecen para editar.
7. En «Tope de multa para supervisores» escriba, por moneda («Tope en BOB», «Tope en USD», «Tope en ARS», según las monedas de su caja), lo máximo que un supervisor puede imponer en una multa. Vacío significa sin tope. El administrador no tiene tope.
8. Pulse «Guardar tipos». Aparece «Tipos guardados.»

### Pestaña «Plantilla del recibo»

1. Escriba el «Pie de página», la «Política de garantía» y la «Política de cambios». Todos son opcionales.
2. A la derecha o debajo ve una «Vista previa» con un recibo de ejemplo que cambia mientras escribe.
3. Pulse «Guardar plantilla». Aparece «Plantilla guardada.»
4. Los recibos ya emitidos no cambian; los nuevos usarán esta plantilla.
5. El nombre, la dirección, el teléfono, el NIT y el logo no se editan aquí: se editan en «Datos del negocio», pestaña «Negocio y POS».

### Pestaña «Cuentas de cobro»

Aquí se cargan las cuentas que se muestran en las cotizaciones para que el cliente sepa dónde pagar. **No están conectadas con el QR de cobro de NovuChat:** si cambia la cuenta allá, cámbiela también aquí.

1. Pulse «Agregar cuenta».
2. Escriba el «Nombre del titular», el «Banco» y el «Número de cuenta o alias», y elija la «Moneda».
3. Pulse «Guardar cuenta». Aparece «Cuenta guardada.» Puede tener hasta 20.
4. Para dejar de ofrecer una cuenta sin borrarla, pulse «Desactivar». Con «Activar» vuelve a ofrecerse.
5. Para borrarla, pulse «Quitar» y confirme con «Sí, quitar». Las cotizaciones ya emitidas no cambian.
6. Si aparece «Otra persona cambió las cuentas de cobro», cierre la ventana, revise la lista actualizada y repita el cambio.

## Qué hace cada botón

- **«Guardar datos del negocio»**: guarda nombre, dirección, teléfono, NIT y logo.
- **«Reintentar en …»**: repite el guardado que falló.
- **«Guardar configuración»**: guarda colores, moneda, serie, medios de pago, topes y texto del recibo.
- **«Guardar el redondeo» / «Sí, cambiar el redondeo»**: cambian la regla de redondeo (si su cuenta lo permite).
- **«Agregar un tipo»**: añade una fila nueva a la lista de egresos o de ingresos.
- **«Quitar este tipo nuevo»**: descarta una fila nueva que todavía no se guardó (los tipos ya guardados no tienen este botón).
- **«Guardar tipos»**: guarda las dos listas y el tope de multa. Mientras haya un problema, el botón queda apagado y avisa cuál es.
- **«Guardar plantilla»**: guarda el diseño del recibo.
- **«Agregar cuenta» / «Editar»**: abren el formulario de una cuenta de cobro. **«Guardar cuenta»**: la guarda.
- **«Desactivar» / «Activar»**: deja de ofrecer una cuenta, o la vuelve a ofrecer.
- **«Quitar»**: borra una cuenta, después de confirmar.

## Ejemplo

La dueña de una tienda de fantasía acaba de contratar el sistema y quiere dejar todo listo.

1. En «Datos del negocio» escribe «Electro Hogar de Ejemplo», «Av. Principal 123», teléfono «2123456» y pulsa «Guardar datos del negocio».
2. En «Punto de venta» deja la moneda por defecto en «BOB». Escribe la serie «A». Marca «Efectivo», «QR» y «Transferencia», y deja «Crédito» sin marcar. En el tope de descuento escribe 5 % para «Vendedor» (35 Bs en una venta de 700 Bs), 10 % para «Supervisor» (70 Bs en esa misma venta) y 100 % para «Administrador».
3. Pulsa «Guardar configuración». Aparece «Configuración guardada.»
4. Pasa a «Plantilla del recibo». En «Pie de página» escribe «Gracias por su compra» y en «Política de cambios» «Cambios dentro de 7 días con el recibo». Pulsa «Guardar plantilla».
5. Una venta de prueba mostrará la serie A, el nombre del negocio y el pie de página escritos.
6. Pasa a «Tipos de ingreso y egreso». En «Tipos de egreso (salidas de dinero)» pulsa «Agregar un tipo», escribe «Compra de insumos» en «Nombre del tipo (egreso)» y marca «Pedir siempre el número de comprobante». En «Tope en BOB» escribe 50, para que el supervisor no pueda imponer multas de más de 50 Bs. Pulsa «Guardar tipos» y aparece «Tipos guardados.» Desde ese momento la vendedora verá «Compra de insumos» en «Tipo» y la caja le pedirá el número de comprobante.

## Si algo falla

- **«Escriba el nombre del negocio»** (junto al botón) → Es obligatorio.
- **«El nombre admite hasta 100 caracteres»**, **«La dirección admite hasta 200 caracteres»**, **«El teléfono admite hasta 30 caracteres»** → Acorte el texto.
- **El NIT marca un error** → Revise que sean solo dígitos del largo correcto.
- **«La dirección del logo debe empezar con https://, sin espacios ni comillas»** → Corrija la dirección, o suba el logo en «Catálogo y sitio».
- **«Cada tipo necesita un nombre de entre 2 y 60 letras.»** (pestaña «Tipos de ingreso y egreso») → Escriba el nombre o quite la fila nueva.
- **«El nombre «…» está repetido.»** (da igual si va en mayúsculas o con tilde) → Cambie el nombre: no puede coincidir con otro tipo de la lista ni con los del sistema. «Sin tipo» y los nombres de los tipos del sistema también están reservados.
- **«Cada tope debe ser un monto mayor a cero, por ejemplo 50 o 50,50. Déjelo vacío para no poner tope.»** y **«Monto no válido.»** → Corrija el tope de multa.
- **«Revise el tope de multa para supervisores.»** (junto a «Guardar tipos») → Corrija el tope.
- **«Los topes de descuento deben estar entre 0 y 100»** → Corrija los porcentajes.
- **«Habilite al menos un medio de pago»** → Marque uno.
- **«La caja y la plantilla de recibos tenían datos distintos. Abajo se muestran los de la caja; al pulsar «Guardar datos del negocio» quedarán iguales en las dos.»** → Revise los datos y guarde.
- **«Los datos del negocio se guardaron en la configuración de la caja, pero no en la plantilla de recibos: …»** → Pulse el botón «Reintentar en la plantilla de recibos».
- **«Guarde primero los Datos del negocio»** (en «Plantilla del recibo») → Vuelva a la primera pestaña y complete el nombre.
- **«Otra persona cambió el redondeo mientras usted lo editaba. Se muestran las reglas actuales: revíselas y vuelva a intentarlo.»** → Lea las reglas vigentes y repita.
- **«Escriba un número mayor que cero, por ejemplo 1000 o 0,50.»** (redondeo de tantos en tantos) → Corrija el número.
- **«La regla guardada no es válida; se muestran las reglas por defecto.»** → Avise al operador de NovuTienda.
- **«No se pudieron cargar los mercados y monedas.»** → Recargue la página; si sigue, avise al operador.
- **«Su sesión venció. Inicie sesión de nuevo.»** → Ingrese otra vez.
