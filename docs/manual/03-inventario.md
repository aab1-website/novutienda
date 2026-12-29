<!-- pantalla: inventario -->
# Inventario

## Para qué sirve

Aquí se controla la mercadería: cuántas unidades de cada producto hay y en qué almacén, qué entró, qué se movió de lugar y qué se corrigió. También se crean y editan los productos y sus precios (esto último solo el administrador). La ven el supervisor y el administrador; quien vende no la ve (en «Venta» solo ve la existencia de la «Tienda»). Aparece solo si su comercio tiene contratado el inventario.

La mercadería está repartida en tres almacenes: «Tienda», «Depósito 1» y «Depósito 2». Cada producto tiene su existencia en cada uno.

Reglas que conviene saber:

- Los productos se crean solo aquí. En «Catálogo y sitio» no se puede tener un producto que no esté en el inventario: esa pantalla solo decide cuáles se muestran en la página web ([07-catalogo-y-sitio.md](07-catalogo-y-sitio.md)).
- El supervisor registra ingresos y traspasos, abre y cierra conteos, busca series y exporta datos. Solo el administrador crea o edita productos y precios, hace ajustes, importa productos y cancela conteos.
- Mientras un almacén tiene un **conteo ciego** abierto, ni el vendedor ni el supervisor ven las existencias de ese almacén (verán «Oculto»). El administrador sí las ve. Así quien cuenta no copia lo que dice el sistema.

### Reglas del código SKU

El SKU es el código con que su negocio identifica cada producto (por ejemplo, el código del proveedor). El sistema lo usa para buscar, importar y reconocer el producto, por eso tiene reglas fijas:

- **Se admiten:** letras sin tilde (A a Z, mayúsculas o minúsculas), números, punto (.), guion (-) y guion bajo (_). Hasta 40 caracteres, y debe empezar con una letra o un número.
- **No se admiten:** espacios, barra «/», barra invertida, tildes, «ñ», «#», «+», comas, paréntesis ni otros signos.
- **Si el código del proveedor trae un signo que no se admite, cámbielo por un guion.** Ejemplos: «TAC-12CHSD/ZG11» se escribe «TAC-12CHSD-ZG11»; «PARTYBOX 720» se escribe «PARTYBOX-720». Use siempre la misma forma, en el panel y en sus planillas, para encontrarlo después.
- **No se repite:** dos productos no pueden tener el mismo SKU. Si lo intenta, el panel dice «Ese SKU ya lo usa otro producto.» Si solo cambia una mayúscula respecto de otro producto, el panel le avisa para que revise, pero lo deja guardar.
- **No se cambia después de crear el producto:** en «Datos del producto» verá «El SKU no se edita.» Si un SKU quedó mal escrito, pida el cambio a soporte de NovuTienda: se corrige sin perder existencias, ventas, precios ni fotos.
- Si escribe un signo no admitido, el panel muestra «Use letras, números, punto, guion o guion bajo, hasta 40 caracteres.» y no deja crear el producto. En la importación, esa fila sale como error y no se carga.

Qué hace falta para que un producto se vea en la página web y se pueda vender: vea [07-catalogo-y-sitio.md](07-catalogo-y-sitio.md), apartado «Qué necesita un producto para verse en la web y venderse».

Arriba, el botón «Cómo funciona el inventario» abre una ayuda breve con estos mismos temas.

Pestañas: «Productos y existencias», «Existencias por almacén», «Ingreso», «Traspasos», «Ajuste» (solo el administrador), «Conteo ciego», «Buscar serie», «Registro de acciones» e «Importar y exportar».

## Paso a paso

### Pestaña «Productos y existencias»

1. Verá la lista de productos con su existencia en «Tienda», «Depósito 1» y «Depósito 2», el «Total» y el «Estado»: «Disponible», «Bajo el mínimo», «Agotado» o «Inactivo».
2. Para buscar, escriba en «Buscar por nombre, SKU, categoría o marca». El SKU es el código con que su negocio identifica el producto.
3. En «Mostrar» elija «Todos», «Bajo el mínimo», «Agotados» o «Inactivos». Si hay productos bajo el mínimo, arriba aparece un aviso con el botón «Ver». Desde «Inicio», las cifras de «Alertas de stock» abren esta lista ya filtrada. Mientras hay un conteo abierto, el supervisor no ve las opciones «Bajo el mínimo» y «Agotados».
4. Pulse «Datos del producto» para ver o editar un producto. Se abre un panel a la derecha.
   - El supervisor ve «Solo el administrador edita productos y precios. Usted puede consultar los datos.» y el botón «Cerrar».
   - El administrador puede cambiar «Nombre», «Categoría», «Marca», «Garantía (meses)», «Mínimo de existencias» y la casilla «Activo». El SKU no se cambia. También los precios («Precio base (BOB)» u otro por cada lista de precios) y, solo para el administrador, «Costo» con su margen.
   - La categoría se escribe en minúsculas, sin tildes ni espacios (con guiones), por ejemplo «linea-blanca». Si hace falta, el panel sugiere una con el botón «Usar «…»».
   - «Se controla por número de serie» se marca para productos donde cada unidad tiene su número (celulares, televisores). No se puede cambiar si el producto ya tuvo movimientos.
   - Si desactiva un producto, deja de venderse en caja y sale del sitio en la siguiente publicación. La mercadería no se pierde.
   - Pulse «Guardar cambios». Si quita datos o desactiva, el panel pide confirmar con «Sí, guardar».
5. Para crear un producto (solo administrador) pulse «Nuevo producto», complete los datos y pulse «Crear producto». Un producto nuevo empieza sin existencias: se las da con «Ingreso» o con la importación inicial.
6. Si ve «Sin precio» bajo un producto, ese producto no se vende ni se publica en esa lista de precios hasta que el administrador le ponga uno.
7. El enlace «Fotos y página en el sitio» lleva a «Catálogo y sitio» para ese producto.

### Pestaña «Existencias por almacén»

1. En «Almacén» elija cuál quiere ver.
2. Verá la lista con «Producto», «SKU», «Categoría» y «Existencia». Arriba dice cuántas unidades y productos hay.
3. Marque «Mostrar también los que están en 0» si quiere ver los agotados.
4. Si ese almacén está en conteo, en lugar de la lista verá un aviso: las existencias están ocultas hasta que se cierre.

### Pestaña «Ingreso»

Registra mercadería que entra a un almacén (una compra, una devolución del proveedor).

1. En «Almacén de destino» elija a dónde entra. Todo el ingreso va a ese almacén; para otro almacén, haga otro ingreso.
2. En «Producto 1» elija el producto de la lista (puede escribir para buscar) y escriba la «Cantidad» (un número entero).
3. Para un producto con serie no hay cantidad: escriba una serie por unidad en «Series», separadas por espacio, coma o Enter (o escanee). La cantidad se calcula sola.
4. Pulse «Agregar otro producto» para sumar más líneas. Puede poner hasta 50 en un solo ingreso. «Quitar este producto» elimina una línea.
5. Pulse «Registrar ingreso». El panel muestra el resumen: «¿Registrar este ingreso?». Revíselo y pulse «Sí, registrar el ingreso». Aparece «Ingreso registrado.»

### Pestaña «Traspasos»

Mueve mercadería de un almacén a otro. Resta del origen y suma al destino en una sola operación.

1. Elija «Origen» y «Destino» (deben ser distintos).
2. Elija los productos y las cantidades (o series), igual que en un ingreso. Debajo de la cantidad dice cuántas unidades hay en el origen.
3. Pulse «Traspasar». Revise el resumen «¿Registrar este traspaso?» y pulse «Sí, traspasar». Aparece «Traspaso registrado: el stock ya está en el almacén de destino.»
4. Abajo, «Últimos traspasos» muestra los que se hicieron.
5. Mientras un almacén está en conteo, nadie puede traspasar desde o hacia él, salvo el administrador.

### Pestaña «Ajuste» (solo administrador)

Corrige una existencia que no coincide con la realidad. Siempre lleva motivo y queda en el historial.

1. Elija el producto y el «Almacén».
2. En «Diferencia (positivo suma, negativo resta)» escriba por ejemplo 5 (suma cinco) o -2 (resta dos). Debajo verá cuántas unidades quedarán.
3. Escriba el «Motivo».
4. Pulse «Aplicar ajuste», revise «¿Aplicar este ajuste?» y pulse «Sí, aplicar el ajuste».
5. Los productos con serie no se ajustan: use un ingreso o una merma.

### Pestaña «Conteo ciego»

Sirve para comprobar que lo que hay en un almacén coincide con lo que dice el sistema, sin que quien cuenta vea lo que dice el sistema.

**Abrir un conteo**

1. En «Almacén a contar» elija el almacén y pulse «Abrir conteo». Aparece «Conteo abierto en … Mientras dure, cajeros y supervisores no ven sus existencias.» Desde ese momento, las existencias de ese almacén se ocultan para el vendedor y el supervisor. El administrador las sigue viendo.
2. Solo puede haber un conteo abierto a la vez.

**Contar**

1. Para cada producto, escriba lo que cuenta en la estantería en «Cantidad de …». Pase al siguiente casillero o toque fuera del campo y se guarda solo. Verá «Guardando…» y luego «Guardado», que confirma que quedó guardado. Si dice «Sin guardar», todavía no se guardó: pase al siguiente casillero o toque fuera.
2. Para productos con serie escriba o escanee las series en «Series de …».
3. Use «Buscar producto a contar» para encontrar uno. Arriba, «Avance» dice cuántos productos se contaron.

**Cerrar el conteo**

1. Pulse «Cerrar y firmar el conteo». Se abre «¿Cerrar y firmar el conteo?» con el resumen: cuántos productos contó, cuántos faltan y qué pasará.
2. Si faltaron productos por contar, elija qué hacer con ellos:
   - «Dejarlos como están»: el sistema conserva la existencia que tenía.
   - «Tomarlos como 0 (generan merma)»: se supone que no hay nada, y el faltante se anota como merma.
3. Pulse «Sí, cerrar y firmar». El cierre queda firmado con su usuario y no se deshace.
4. Al cerrar, los faltantes contados quedan como mermas por resolver (vea [04-mermas.md](04-mermas.md)) y los sobrantes entran al inventario. Las existencias vuelven a verse.
5. Abajo, «Conteos anteriores» guarda cada conteo. El resultado (sistema, contado y diferencia) se muestra cuando no haya otro conteo abierto.

**Cancelar un conteo (solo administrador)**

1. Pulse «Cancelar conteo».
2. Escriba el «Motivo de la cancelación» (es obligatorio) y pulse «Sí, cancelar conteo».
3. Lo contado no mueve nada: no cambia existencias ni crea mermas. El almacén queda libre para abrir otro conteo.

Mientras hay un conteo abierto, en todas las pantallas verá un aviso rojo o azul: «Hay un conteo abierto en … desde …». Si lleva más de 24 horas, el aviso dice «Lleva abierto desde hace más de 24 horas.» Ciérrelo o pídale al administrador que lo cancele.

### Pestaña «Buscar serie»

1. Escriba el número de serie en «Número de serie» y pulse «Buscar».
2. Verá el producto, su estado («Disponible», «Vendida» o «Merma»), el almacén, la venta a la que corresponde y la «Garantía hasta».
3. El supervisor y el administrador pueden marcar «Buscar por el comienzo» y escribir al menos 4 caracteres.
4. Durante un conteo, las series disponibles de ese almacén no se muestran.

### Pestaña «Registro de acciones»

Es el historial de todo lo que movió mercadería: ingresos, traspasos, ajustes, ventas, anulaciones, mermas, conteos y pedidos.

1. Use «Desde», «Hasta», «Tipo» y «Producto» y pulse «Filtrar».
2. La tabla muestra «Fecha», «Tipo», «Producto», «SKU», «Almacén», «Cantidad» (con + o -), «Series», «Usuario» y «Nota escrita por el cliente» (cuando el cliente dejó una nota en su pedido de WhatsApp).
3. Pulse «Exportar CSV» para bajar lo que ve como una planilla que se abre con Excel. Si hay más movimientos que los que caben, el panel avisa «Se muestran los primeros … movimientos; hay más. Afine los filtros (fechas, tipo o producto) para ver el resto.» y el archivo también lo dice.

**Pedidos de WhatsApp.** La mercadería de un pedido confirmado sale de la «Tienda» y en «Usuario» dice «NovuChat (WhatsApp)». Si el pedido se anula en NovuChat, vuelve a la «Tienda». Esto vale también cuando el pedido tiene recibo. Cuando su comercio tiene encendida la venta por WhatsApp y el pedido se une a una compra ya cobrada en la caja, no aparece un movimiento del pedido: la mercadería ya salió con la venta de la caja. Por ejemplo, si Ana vendió un parlante en la caja y ese mismo parlante se había pedido por WhatsApp, se ve una sola salida.

### Pestaña «Importar y exportar»

Sirve para cargar muchos productos a la vez desde una planilla de Excel, y para bajarlos.

**Bajar datos (supervisor y administrador)**

- «Descargar plantilla (Excel)»: baja una planilla vacía con las columnas que debe llenar. Léala: trae una hoja con instrucciones y una fila de ejemplo que debe borrar.
- «Exportar productos (Excel)»: baja los productos que hay ahora, en el mismo formato. Sirve para editarlos en la planilla y volver a cargarlos.
- «Descargar todo (Excel)» (solo administrador): baja además existencias por almacén, series, movimientos y márgenes.
- «Plantilla en CSV» y «Exportar en CSV»: lo mismo, en un formato más simple de planilla. Úselos solo si le piden ese formato.

**Cargar productos (solo administrador)**

1. Marque «Es la carga inicial: el archivo trae existencias» solo la primera vez, para cargar también las existencias de productos nuevos y de productos ya creados que aún no tienen movimientos ni existencias (si ya tienen movimientos, esa fila se rechaza y la mercadería se carga con Inventario › Ingreso). En una actualización normal déjela sin marcar: el archivo no modifica las existencias.
2. En «Archivo de productos (CSV o Excel)» elija su archivo. Acepta .xlsx (no el Excel antiguo .xls) o .csv. Se muestra el peso máximo y el máximo de filas.
3. Cada producto se reconoce por su SKU: si ya existe se actualiza, si no se crea. Una fila sin SKU es un error.
4. El panel hace primero una **simulación**: «Simulación: así quedaría el inventario». Dice cuántos productos se crearán, cuántos se actualizarán, cuántos quedan sin cambios y cuántos tienen error. Nada se guarda todavía. Cada fila indica su «Acción» y, si tiene error, el motivo.
5. Si todo está bien, pulse el botón «Importar 12 filas» (con el número de filas que se aplicarán). Se abre «¿Importar este archivo?». Revise y pulse «Sí, importar».
6. Si hay filas con error, tiene dos caminos: corregir el archivo y volver a elegirlo, o pulsar «Importar las filas válidas y omitir las … con error». Las omitidas no entran al inventario.
7. Se importa por tandas. No cierre la ventana. Si se corta, pulse «Continuar la importación»: sigue sin repetir lo ya aplicado. Si dice «El archivo cambió desde el intento anterior…», pulse «Empezar de nuevo».
8. «Quitar archivo» descarta el archivo elegido.

## Qué hace cada botón

- **«Cómo funciona el inventario»**: abre la ayuda del inventario.
- **«Ver» / «Ver todos»** (aviso de bajo el mínimo): filtra solo los que están bajo el mínimo, o vuelve a ver todos.
- **«Nuevo producto»**: abre el panel para crear un producto (administrador).
- **«Datos del producto»**: abre el panel de un producto.
- **«Crear producto» / «Guardar cambios»**: guardan el producto.
- **«Cancelar» / «Cerrar»**: cierra el panel (si hay cambios sin guardar, pregunta «¿Salir sin guardar?»).
- **«Registrar ingreso»**, **«Traspasar»**, **«Aplicar ajuste»**: piden el resumen para confirmar.
- **«Agregar otro producto» / «Quitar este producto»**: suman o quitan líneas en ingresos y traspasos.
- **«Sí, registrar el ingreso» / «Sí, traspasar» / «Sí, aplicar el ajuste»**: confirman. **«Volver»** regresa a corregir.
- **«Abrir conteo»**: abre un conteo del almacén elegido.
- **«Cerrar y firmar el conteo» / «Sí, cerrar y firmar»**: cierran el conteo.
- **«Cancelar conteo» / «Sí, cancelar conteo» / «Volver al conteo»**: cancelan el conteo (administrador), o vuelven.
- **«Reintentar guardar …»**: aparece junto a un conteo que no se pudo guardar.
- **«Buscar»**: busca una serie.
- **«Filtrar»**: filtra el registro de acciones.
- **«Exportar CSV»**: baja el registro como planilla.
- **«Descargar plantilla (Excel)», «Exportar productos (Excel)», «Descargar todo (Excel)», «Plantilla en CSV», «Exportar en CSV»**: descargan archivos.
- **«Importar 12 filas» / «Sí, importar» / «Importar las filas válidas y omitir las … con error»**: aplican la importación.
- **«Continuar la importación»**: sigue una importación cortada.
- **«Empezar de nuevo» / «Quitar archivo»**: descartan el archivo.
- **«Anterior» / «Siguiente»**: pasan de página en las tablas.

## Ejemplo

El administrador de una tienda de fantasía recibe 12 parlantes nuevos y luego hace un conteo.

1. **Ingreso.** Entra a «Ingreso», elige «Almacén de destino: Depósito 1», elige el producto «Parlante bluetooth» y escribe «Cantidad: 12». Pulsa «Registrar ingreso». El resumen dice «Entra a Depósito 1: 12 × Parlante bluetooth». Pulsa «Sí, registrar el ingreso».
2. **Traspaso.** Quedan 2 parlantes en la tienda y el viernes vende bien. En «Traspasos» elige «Origen: Depósito 1», «Destino: Tienda», producto «Parlante bluetooth», cantidad 6. Pulsa «Traspasar» y «Sí, traspasar». Ahora la tienda tiene 8 y el depósito 6.
3. **Conteo.** El sábado a la noche entra a «Conteo ciego», elige «Tienda» y pulsa «Abrir conteo». Desde ese momento Ana (vendedora) ve «Oculto» donde antes veía la existencia de la tienda. Pide a Luis (supervisor) que cuente. Luis cuenta 7 parlantes y escribe 7 en «Cantidad de Parlante bluetooth». Ve «Guardado».
4. Luis no contó los cables. Pulsa «Cerrar y firmar el conteo». El resumen dice que falta un producto por contar. Elige «Dejarlos como están» y pulsa «Sí, cerrar y firmar».
5. El sistema decía 8 y Luis contó 7: queda un faltante de 1, que se anota como merma por resolver. Las existencias vuelven a verse.
6. Si la noche del conteo se hubiera abierto por error, el administrador podría pulsar «Cancelar conteo», escribir «Se abrió por error» y confirmar con «Sí, cancelar conteo»: no se movería nada.

## Si algo falla

- **«Elija un producto de la lista.»** → Escriba para buscar y elija el producto de la lista que aparece; no basta con escribir el nombre.
- **«Escriba un número entero, sin decimales ni signos, por ejemplo 3.»** → Escriba solo un número entero en «Cantidad».
- **«Escriba la cantidad.»** → Complete la cantidad.
- **«La cantidad va de 1 a …»** → Escriba una cantidad dentro del máximo permitido.
- **«Escriba al menos una serie, una por unidad.»** / **«Hay series repetidas. Cada unidad lleva una serie distinta.»** → Revise las series: una distinta por cada unidad.
- **«La serie …: ya existe como …»** → Esa serie ya existe escrita con otras mayúsculas. Use la forma ya registrada.
- **«El origen y el destino deben ser distintos.»** → Cambie «Origen» o «Destino».
- **«En Tienda hay 3 de «…»; no se pueden pasar 5.»** → Baje la cantidad a lo que hay.
- **«No se puede traspasar desde ni hacia … mientras tiene un conteo abierto. Puede hacerlo un administrador o esperar al cierre.»** → Espere a que cierre el conteo o pídale al administrador que haga el traspaso.
- **«No hay existencias suficientes.»** → No alcanza lo que hay; revise cantidades.
- **«Escriba el motivo del ajuste.»** → El motivo es obligatorio en «Ajuste».
- **«Escriba un número entero distinto de 0, por ejemplo 5 o -2. Sin decimales.»** → Corrija la «Diferencia».
- **«… no puede quedar en negativo.»** → El ajuste dejaría menos de cero; corrija el número.
- **«No hay productos contados: no hay nada que cerrar. Cuente al menos uno, elija tomar los no contados como 0, o pida al administrador que cancele el conteo.»** → Cuente algo antes de cerrar.
- **«Se están guardando cantidades: espere un momento.»** / **«Hay 3 cantidades sin guardar: …»** → Pase al siguiente casillero o toque fuera de cada campo para que se guarde, y espere a ver «Guardado».
- **«Escriba un número entero de 0 o más.»** (en el conteo) → Corrija la cantidad.
- **«No se encontró, o está oculta: el almacén … tiene un conteo abierto…»** (en «Buscar serie») → Espere a que se cierre el conteo.
- **«Escriba al menos 4 caracteres.»** → Con «Buscar por el comienzo» hacen falta 4 como mínimo.
- **«No hay movimientos con esos filtros»** → Cambie las fechas o el tipo.
- **«El archivo pesa … y el máximo es …»** / **«Los archivos .xls (Excel antiguo) no se admiten. Guárdelo como .xlsx o como .csv.»** → Guarde la planilla en el formato pedido.
- **«Solo se admiten archivos CSV (.csv) o Excel (.xlsx).»** → Elija otro archivo.
- **«Este SKU ya aparece en otra fila del archivo; deje una sola fila por producto.»** → Borre la fila repetida.
- **«Si el archivo trae columnas de existencias…, marque «Es la carga inicial».»** → Marque esa casilla o quite esas columnas.
- **«Los datos cambiaron desde la simulación. Revise la simulación nueva antes de importar.»** → Lea la nueva simulación y confirme otra vez.
- **«Se agotó el tiempo de espera. Pulse «Continuar la importación» para seguir con lo que falta.»** → Púlselo.
- **«Se alcanzó el límite del plan.»** → Su plan no permite más productos. Avise al administrador.
- **«Esa operación ya se hizo con otros datos. Vuelva a empezar.»** → Recargue la pantalla y repita la operación.
- **«No tiene permiso para esta acción.»** → Esa acción es del administrador.
- **«Su sesión venció. Inicie sesión de nuevo.»** → Ingrese otra vez.
