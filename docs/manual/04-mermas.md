<!-- pantalla: mermas -->
# Mermas

## Para qué sirve

Una merma es mercadería que se pierde, se rompe, se vence o se roba. Esta pantalla sirve para avisar que pasó y para que otra persona lo apruebe antes de descontarlo de las existencias. La ven el supervisor y el administrador. Aparece solo si su comercio tiene contratado el inventario.

La regla es simple: **quien pide la merma no la resuelve.** Una persona la solicita y otra (supervisor o administrador) la aprueba o la rechaza. La existencia no cambia hasta que se aprueba.

Los faltantes que salen de un conteo ciego también aparecen aquí como mermas por resolver (vea [03-inventario.md](03-inventario.md)).

## Paso a paso

### Solicitar una merma

1. En «Solicitar una merma» elija el producto de la lista (puede escribir para buscar).
2. Elija el «Almacén» de donde falta la mercadería.
3. Escriba la «Cantidad». Si el producto tiene número de serie, en su lugar escriba las «Series (separadas por coma)», una por cada unidad perdida.
4. Escriba el «Motivo»: qué pasó. Por ejemplo, «Se cayó de la estantería y se rompió la pantalla».
5. Pulse «Solicitar merma». Aparece «Merma de … solicitada. Un supervisor o administrador debe resolverla; no mueve el stock hasta entonces.»

### Resolver una merma

1. Abajo, en «Mermas registradas», el filtro «Estado» viene en «Pendientes». Puede cambiarlo a «Aprobadas», «Rechazadas» o «Todas».
2. Cada fila muestra la fecha, el producto con su almacén, la cantidad, la «Existencia actual», quién la pidió, el motivo y cómo va («Pendiente», «Aprobada» o «Rechazada»).
3. Para decidir, pulse «Aprobar» o «Rechazar» en la fila.
   - Si pulsa «Aprobar», aparece «¿Aprobar esta merma?» con el resumen, por ejemplo «Hay 8, quedarán 7. Se descuenta del stock y no se deshace desde aquí.» Pulse «Sí, aprobar». Verá «Merma de … aprobada: el stock ya se descontó.»
   - Si pulsa «Rechazar», aparece «¿Rechazar esta merma?» con el campo «Motivo del rechazo». Escribir el motivo es obligatorio. Pulse «Sí, rechazar».
4. Las mermas que usted mismo pidió no tienen esos botones: dicen «La generó usted: la resuelve un supervisor u otro administrador».
5. Pulse «Ver movimientos» en una fila para ir al «Registro de acciones» de inventario, filtrado por ese producto.
6. Si hay más mermas de las que caben, el panel avisa «Se muestran las primeras … mermas; hay más. Filtre por estado para ver el resto.»

## Qué hace cada botón

- **«Solicitar merma»**: manda la solicitud para que otra persona la resuelva.
- **«Aprobar»**: abre la confirmación para aceptar la merma y descontarla de las existencias.
- **«Rechazar»**: abre la confirmación para negarla, con motivo.
- **«Sí, aprobar» / «Sí, rechazar»**: confirman. **«Volver»** cierra la ventana sin decidir.
- **«Ver movimientos»**: lleva al registro de acciones de ese producto.
- **«Anterior» / «Siguiente»**: pasan de página.

## Ejemplo

En una tienda de fantasía, Luis (supervisor) encuentra que un televisor del depósito se golpeó al descargar.

1. Entra a «Mermas». Elige «Televisor 32 pulgadas», «Almacén: Depósito 1», «Cantidad: 1». En «Motivo» escribe «Pantalla rota al descargar el camión».
2. Pulsa «Solicitar merma». El panel avisa que debe resolverla otra persona y la merma aparece como «Pendiente», con la nota «La generó usted: la resuelve un supervisor u otro administrador».
3. La dueña (administradora) entra a «Mermas». Ve la merma pendiente: existencia actual 5. Pulsa «Aprobar».
4. La ventana dice «Hay 5, quedarán 4. Se descuenta del stock y no se deshace desde aquí.» La dueña pulsa «Sí, aprobar».
5. El televisor se descuenta del Depósito 1: ahora hay 4.

## Si algo falla

- **«Elija un producto de la lista.»** → Elija el producto de la lista que aparece al escribir.
- **«Escriba una cantidad entera mayor que 0.»** → Escriba solo un número entero, desde 1.
- **«En Depósito 1 hay 5: no se puede dar de baja más.»** → Baje la cantidad a lo que hay.
- **«Escriba al menos una serie.»** / **«Hay series repetidas.»** → Revise las series de un producto con número de serie.
- **«Escriba el motivo de la merma.»** → Complete «Motivo».
- **«Escriba por qué rechaza la merma.»** → Complete «Motivo del rechazo».
- **«Las existencias están ocultas mientras hay un conteo abierto…»** → Hay un conteo abierto en ese almacén: la existencia no se muestra. Puede resolver igual; el sistema comprueba al registrar.
- **«No hay mermas pendientes»** → No hay nada por resolver.
- **«No tiene permiso para esta acción.»** → Solo el supervisor y el administrador resuelven mermas.
- **«Su sesión venció. Inicie sesión de nuevo.»** → Ingrese otra vez.
