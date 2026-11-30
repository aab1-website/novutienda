<!-- pantalla: supervision -->
# Supervisión

## Para qué sirve

Es el tablero de control del supervisor y del administrador. Permite ver, en vivo, qué cajas están abiertas y cuánto llevan, qué carritos hay sin cobrar, revisar los depósitos en banco, poner multas, bajar las ventas a una planilla y revisar el registro de quién hizo qué. La ven el supervisor y el administrador. Aparece solo si su comercio tiene contratado el punto de venta.

Tiene cuatro pestañas, en este orden: «En vivo», «Depósitos», «Multas» y «Auditoría y CSV». (La palabra «CSV» del título es el nombre de un tipo de planilla simple que se abre con Excel.)

## Paso a paso

### Pestaña «En vivo»

1. Arriba, «Cajas abiertas (se actualiza cada 10 segundos)» lista cada turno abierto. Pulse «Actualizar» si quiere traer los datos al momento.
2. Cada caja muestra desde cuándo está abierta y una tabla, por moneda, con «Efectivo esperado», «QR», «Transferencia», «Crédito», «Ingresos» y «Egresos». Es lo que lleva hasta ahora.
3. Si no hay ninguna, verá «No hay turnos abiertos».
4. Más abajo, «Carritos abiertos» lista las ventas armadas y sin cobrar: nombre del carrito, «Productos», «Unidades» y «Antigüedad» (por ejemplo «2 h 10 min»). Debajo del título «Cajero» dice «Cajero de la caja abierta»: es de la caja que se ve arriba. Si no hay, dice «No hay carritos abiertos.»
5. **Cancelar un carrito:** pulse «Cancelar con motivo». Escriba por qué en «Motivo de la cancelación de …» y pulse «Confirmar cancelación». Úselo, por ejemplo, para un carrito olvidado que impide cerrar la caja. Se perderá lo que tenía.
6. **Cierre forzado de una caja (solo administrador).** Cuando una vendedora se fue sin cerrar su turno: pulse «Cierre forzado…». Escriba el «Motivo del cierre forzado» y el «Efectivo contado en BOB» (u otra moneda). Pulse «Cerrar turno a la fuerza» y confirme en la pregunta «¿Cerrar este turno en nombre de su cajero?». «Cancelar» deja todo como estaba.

### Pestaña «Depósitos»

Aquí se ven los depósitos en banco: dinero que salió de la caja para llevarlo al banco, con su boleta. Los registra quien tiene la caja abierta, en «Venta», pestaña «Ing. y Egr. Excepcionales».

1. Arriba, en «Depósitos desde» y «Depósitos hasta», elija las fechas. Por defecto es el último mes.
2. La tabla «Depósitos en banco del período» muestra «Fecha y hora», «Monto», «Banco», «N.º de comprobante», «Nota», «Lo registró» y «Estado» («Vigente» o «Anulado», con el motivo).
3. **Anular un depósito.** Si hubo un error, pulse «Anular» en esa fila. Solo puede anularlo una persona distinta de quien lo registró: a quien lo registró no le aparece el botón. Escriba el «Motivo de la anulación» y pulse «Confirmar anulación». «Volver sin anular» deja todo como estaba.
4. Qué pasa con el dinero: si el turno de ese depósito sigue abierto, el dinero vuelve a la caja. Si ya se cerró, el depósito solo queda marcado como anulado y no cambia ninguna caja.

### Pestaña «Multas»

Sirve para multar a una persona del equipo. La multa rige al imponerse, no necesita aprobación y no se puede poner a uno mismo. La persona la paga entera, en efectivo y en la misma moneda, desde su caja. El supervisor puede multar a vendedores; el administrador, a vendedores y a supervisores.

**Imponer una multa**

1. En «Persona a multar» elija a la persona.
2. Elija la «Moneda» (BOB, USD, ARS o la que use su comercio).
3. Escriba el «Monto (obligatorio)» y el «Motivo (obligatorio)». El motivo admite hasta 400 letras.
4. Si hay un tope, debajo dice «Tope por multa en …». Un supervisor no puede pasar de ese tope; el administrador no tiene tope. El administrador fija el tope en «Configuración», pestaña «Tipos de ingreso y egreso».
5. Pulse «Imponer multa». Mientras falte algo, al lado dice qué: «Elija a la persona a multar.», «Escriba el monto.» o «Escriba el motivo de la multa.»
6. Aparece, por ejemplo, «Multa de Bs 20,00 impuesta a … Rige desde ya: la pagará en su caja.»

**Ver y anular multas**

1. Debajo, en «Estado», elija «Todas», «Pendientes de pago», «Pagadas» o «Anuladas».
2. La tabla «Multas» muestra «Impuesta», «Multada», «Monto», «Motivo», «La impuso» y «Estado» («Pendiente de pago», «Pagada el …» o «Anulada: …»).
3. Para anular una multa que aún no se pagó, pulse «Anular», escriba el «Motivo de la anulación» y pulse «Confirmar anulación». La multa deja de cobrarse y no cambia ninguna caja. La anula quien la impuso o un administrador, nunca la persona multada.

**Cómo la paga la persona multada.** En su pantalla «Venta», pestaña «Ing. y Egr. Excepcionales», aparece «Multas pendientes» con el botón «Cobrar en caja». Vea [01-venta.md](01-venta.md).

### Pestaña «Auditoría y CSV»

**Exportar ventas**

1. En «Exportar ventas» elija «Ventas desde» y «Ventas hasta». Por defecto es el último mes. El máximo es 366 días.
2. Pulse «Exportar ventas (CSV)». Se baja una planilla que se abre con Excel.
3. Si el período tiene demasiadas ventas, el panel avisa «El archivo está incompleto…». Baje por tramos más cortos.

**«Auditoría del POS»**

La auditoría es el registro de lo que se hizo en caja: aperturas y cierres de turno, ventas, cancelaciones, aprobaciones, anulaciones, ingresos y egresos, cambios de configuración.

1. En «Auditoría del POS» elija «Desde», «Hasta» y, si quiere, una «Acción», por ejemplo «Venta confirmada» o «Cierre forzado de turno».
2. Pulse «Filtrar».
3. La tabla muestra «Fecha», «Usuario» (con su cargo), «Acción» y «Motivo». Muestra como máximo los 100 registros más recientes; si hay más, el panel avisa. Acote las fechas para ver lo anterior.
4. Si elige una acción, el panel revisa solo los registros más recientes y avisa que puede faltar alguno antiguo.
5. Pulse «Exportar auditoría (CSV)» para bajar lo que ve como planilla.

## Qué hace cada botón

- **«Actualizar»**: trae los datos al momento (cajas y carritos).
- **«Cancelar con motivo»**: cancela un carrito abierto, con motivo.
- **«Confirmar cancelación» / «Volver sin cancelar»**: confirman o se arrepienten de cancelar un carrito.
- **«Cierre forzado…»** (administrador): abre el formulario para cerrar la caja de otra persona.
- **«Cerrar turno a la fuerza»**: cierra esa caja con el efectivo que usted contó.
- **«Cancelar»**: cierra el formulario del cierre forzado sin hacer nada.
- **«Anular»** (en «Depósitos» y «Multas»): abre el cuadro para anular con motivo.
- **«Confirmar anulación» / «Volver sin anular»**: confirman la anulación o se arrepienten.
- **«Imponer multa»**: registra la multa.
- **«Exportar ventas (CSV)»**: baja las ventas del período como planilla.
- **«Filtrar»**: aplica los filtros de la auditoría.
- **«Exportar auditoría (CSV)»**: baja la auditoría que ve en pantalla. Está apagado si no hay registros.

## Ejemplo

La dueña de una tienda de fantasía quiere saber qué pasó el sábado.

1. Entra a «Supervisión», pestaña «En vivo». Ve una caja abierta desde las 9:00 con «Efectivo esperado: Bs 1.850,00» y un carrito de 3 productos que lleva «4 h 20 min» sin cobrarse.
2. Pregunta en el local de quién es: el cliente se fue. La dueña pulsa «Cancelar con motivo», escribe «Cliente se fue» y pulsa «Confirmar cancelación».
3. Pasa a «Auditoría y CSV». En «Acción» elige «Anulación aprobada», escribe en «Desde» y «Hasta» la fecha del sábado y pulsa «Filtrar». Ve quién aprobó cada anulación y con qué motivo.
4. Una clienta se quejó de que Ana le cobró de más. La dueña pasa a «Multas», elige a Ana en «Persona a multar», escribe 20 en «Monto (obligatorio)» y «Cobró de más» en «Motivo (obligatorio)», y pulsa «Imponer multa». Ana la verá en su caja y la pagará con «Cobrar en caja».
5. La dueña también abre «Depósitos». Ve un depósito del viernes por Bs 1.000,00 en «Banco Ejemplo». Todo está en orden.
6. Para su contador, deja «Ventas desde» el 1.º y «Ventas hasta» el 30 del mes y pulsa «Exportar ventas (CSV)». Abre el archivo en Excel.

## Si algo falla

- **«No hay turnos abiertos»** → Nadie tiene la caja abierta ahora.
- **«No hay carritos abiertos.»** → Nada pendiente de cobro.
- **«Escriba el motivo de la cancelación.»** → Complete el motivo para que el botón se active.
- **«Ese carrito ya no está abierto.»** → Alguien lo cobró o canceló; pulse «Actualizar».
- **«Indique las fechas Desde y Hasta.»**, **«La fecha Desde no puede ser posterior a Hasta.»** o **«El rango puede abarcar hasta 366 días. Acórtelo.»** → Corrija las fechas de «Exportar ventas».
- **«El archivo está incompleto: el rango tiene más ventas que el máximo de una exportación (5000). Exporte por tramos más cortos.»** → Haga varias exportaciones con menos días.
- **«No hubo depósitos en este período»** → No se registró ningún depósito en esas fechas.
- **«No hay multas con ese estado»** → No hay multas con ese filtro de «Estado».
- **«Un supervisor puede multar hasta … Pida a un administrador que imponga una multa mayor.»** → El monto pasa su tope.
- **«El monto debe ser mayor a cero.»** o **«El monto «…» no es válido: escriba solo el número, por ejemplo 20 o 20,50.»** → Corrija el monto.
- **«Hay más movimientos de los que se pueden mostrar: la lista es parcial. Acorte el período.»** (en «Depósitos») → Elija fechas más cortas.
- **«No hay registros con esos filtros»** → Amplíe fechas o quite la acción.
- **«Se muestran los 100 registros más recientes y puede haber más. Acote las fechas o elija una acción.»** → Use los filtros para ver los demás.
- **«No tiene permiso para esta acción.»** → El cierre forzado es solo del administrador.
- **«Su sesión venció. Inicie sesión de nuevo.»** → Ingrese otra vez.
