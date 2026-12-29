<!-- pantalla: proformas -->
# Cotizaciones

## Para qué sirve

Aquí el supervisor y el administrador arman las cotizaciones que se entregan a los clientes, las descargan en PDF y vuelven a abrir las que ya emitieron. Quien vende no ve esta pantalla. Aparece si su comercio tiene contratados el inventario y el punto de venta.

Reglas importantes:

- **Una cotización no aparta productos ni descuenta existencias.** Tampoco es una venta ni mueve dinero de la caja.
- No puede cotizar un producto agotado ni más unidades de las que hay, sumando la tienda y los depósitos.
- Una cotización emitida ya no cambia, aunque después suban los precios, cambie el tipo de cambio o edite la cuenta. Si se equivocó, emita otra.
- Cada cotización lleva su propio número: 1, 2, 3 y así. No tiene relación con el número de los recibos.

Tiene dos pestañas: «Nueva cotización» e «Histórico».

## Paso a paso

### Pestaña «Nueva cotización»

1. Elija la «Moneda de la cotización»: «Bolivianos», «Pesos argentinos», «Dólares (Bolivia)» o «Dólares (Argentina)». Solo ve las que usa su comercio. En dólares se usa el precio en dólares que el producto tiene cargado para ese país, sin tipo de cambio. Si cambia la moneda después, escriba de nuevo el envío, el descuento en monto y los precios que haya cambiado.
2. En «Buscar producto para agregar» escriba parte del nombre y elija el producto. Repita con cada uno, hasta 50.
3. Revise la cantidad y la unidad de cada producto. La unidad dice «Unidad»; puede escribir otra, por ejemplo «Caja».
   - **Solo el administrador** ve además el cuadro «Otro precio». Si lo deja vacío, vale el precio de siempre. Si escribe un monto, más alto o más bajo, ese es el precio de cada unidad en esta cotización. El precio del producto en «Inventario» no cambia.
   - El cliente ve en el PDF solo el precio nuevo. En el panel, la cotización dice «Precio cambiado por el administrador» y muestra el de lista.
4. En «Descuento» elija «Sin descuento», «Porcentaje» o «Monto». Debajo ve el máximo para su cargo, que define el administrador en «Configuración». El descuento se aplica a los productos, no al envío.
5. Si cobra el envío, escriba el monto. Si no, deje el cuadro vacío.
6. Mire los «Importes»: el panel calcula solo el subtotal, el descuento, el envío y el total.
7. Elija la «Cuenta de cobro». Ve el nombre del titular, el banco y el final del número. Solo aparecen las cuentas en la moneda elegida. En dólares también aparecen las cuentas en la moneda del país; el total sigue en dólares y el panel no lo convierte, así que acuerde con el cliente el tipo de cambio.
8. Escriba la «Validez en días». Viene en 7; puede poner de 1 a 365.
9. Escriba el nombre del cliente. El teléfono y el correo son opcionales.
10. Escriba el nombre del ejecutivo comercial, que es quien atiende al cliente. El panel recuerda el nombre en ese navegador.
11. Si quiere, complete la fecha y el lugar de entrega.
12. Pulse «Emitir cotización». Verá «La cotización se emitió correctamente.» con su número y los botones para ver o descargar el PDF.

### Pestaña «Histórico»

1. Verá las cotizaciones emitidas, de la más nueva a la más antigua. Las que pasaron su fecha dicen «Vencida».
2. Para buscar, escriba el número, el nombre del cliente o las fechas, y pulse «Buscar».
3. Pulse «Ver» para abrir una con todos sus datos y sus botones de PDF.
4. Si hay más, pulse «Cargar más».

## Qué hace cada botón

- **«Quitar»**: saca el producto de la cotización.
- **«Volver a calcular»**: pide otra vez los importes si hubo un problema.
- **«Emitir cotización»**: guarda la cotización con su número.
- **«Ver PDF»**: abre el documento en otra pestaña.
- **«Descargar PDF»**: guarda el documento en su equipo para enviarlo al cliente.
- **«Nueva cotización»**: empieza otra desde cero.
- **«Buscar»**: muestra las cotizaciones que coinciden.
- **«Ver»**: abre una cotización del histórico.
- **«Cargar más»**: trae cotizaciones más antiguas.

## Ejemplo

Un cliente pide precio por 2 parlantes de 700 Bs, con entrega a domicilio.

1. Luis, el supervisor, entra a «Cotizaciones», busca el parlante y pone 2 en la cantidad.
2. Elige «Porcentaje» en el descuento y escribe 5. En el envío escribe 30.
3. Ve el subtotal de Bs 1.400,00, el descuento de Bs 70,00, el envío de Bs 30,00 y el total de Bs 1.360,00.
4. Elige la cuenta en bolivianos, deja la validez en 7 días y escribe el nombre del cliente.
5. Pulsa «Emitir cotización» y luego «Descargar PDF», y se lo envía al cliente.
6. A los tres días el cliente acepta. Luis abre la cotización desde «Histórico» y registra la venta en «Venta». Recién ahí se descuentan los parlantes.

## Si algo falla

- «No hay una cuenta de cobro en bolivianos.» (o en otra moneda) → El administrador debe cargarla en «Configuración», pestaña «Cuentas de cobro».
- «El descuento supera el máximo permitido para su rol.» → Baje el descuento o pida a un administrador que emita la cotización.
- «No hay existencias suficientes de…» → Baje la cantidad, o registre antes el ingreso en «Inventario».
- Un mensaje dice que un producto no tiene precio o está desactivado → Quítelo, o pida que lo corrijan en «Inventario». Si solo le falta el precio, el administrador puede escribirlo en «Otro precio».
- «Los importes cambiaron desde que los vio.» → Cambió un precio o el tipo de cambio mientras armaba la cotización. No se emitió: mire el nuevo total y pulse otra vez «Emitir cotización».
- El botón «Emitir cotización» está apagado → Lea la frase que aparece junto al botón: dice qué falta.
- «La búsqueda revisó el máximo de cotizaciones y puede haber más.» → Elija fechas más cercanas entre sí y busque de nuevo.
- El PDF sale sin su logo → Suba el logo de su comercio en «Catálogo y sitio». Si no hay logo, sale el nombre del comercio.
