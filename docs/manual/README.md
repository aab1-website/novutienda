# Manual del panel de gestión

Este manual explica, pantalla por pantalla, cómo usar el panel de gestión de su tienda. Está escrito para quien vende, para quien supervisa y para la dueña del comercio. No hace falta saber de computación.

Cada pantalla tiene su propio archivo. Todos siguen el mismo orden:

1. **Para qué sirve**: qué es la pantalla y quién la ve.
2. **Paso a paso**: las tareas de todos los días.
3. **Qué hace cada botón**: la lista de botones, con el nombre que ve en la pantalla.
4. **Ejemplo**: un caso contado de principio a fin, con cifras de fantasía.
5. **Si algo falla**: los mensajes que puede ver y qué hacer en cada caso.

Los nombres de botones, pestañas y mensajes están escritos entre comillas «así», tal como aparecen en la pantalla.

## Las pantallas

| Archivo | Pantalla |
|---|---|
| [01-venta.md](01-venta.md) | Venta: cobrar, turno, carritos, créditos, reporte y cierre |
| [02-recibos.md](02-recibos.md) | Recibos (para quien vende: «Mis recibos») |
| [03-inventario.md](03-inventario.md) | Inventario: productos, almacenes, ingresos, traspasos, ajustes y conteo |
| [04-mermas.md](04-mermas.md) | Mermas: mercadería perdida o dañada |
| [05-aprobaciones.md](05-aprobaciones.md) | Aprobaciones: descuentos, créditos y anulaciones |
| [06-supervision.md](06-supervision.md) | Supervisión: cajas abiertas, carritos y registro de acciones |
| [07-catalogo-y-sitio.md](07-catalogo-y-sitio.md) | Catálogo y sitio: la página web de la tienda |
| [08-usuarios.md](08-usuarios.md) | Usuarios: quién entra al panel |
| [09-tipo-de-cambio.md](09-tipo-de-cambio.md) | Tipo de cambio |
| [10-configuracion.md](10-configuracion.md) | Configuración: datos del negocio, caja, recibos y redondeo |

Lo que todavía no está publicado está anotado en [pantallas-nuevas.md](pantallas-nuevas.md).

## Cómo entrar al panel

1. Abra la dirección del panel en el navegador. Verá una tarjeta con el título «Panel de gestión» y la frase «Inicie sesión con su correo verificado y su contraseña.»
2. Escriba su correo en «Correo» y su contraseña en «Contraseña».
3. Si quiere ver lo que escribió en la contraseña, pulse «Mostrar contraseña». El mismo botón pasa a decir «Ocultar contraseña».
4. Pulse «Entrar». El botón no se activa hasta que haya escrito las dos cosas.
5. Entrará a la primera pantalla que le corresponde. Quien vende empieza en «Venta».

### Si olvidó su contraseña

1. Escriba su correo en el campo «Correo».
2. Pulse «Olvidé mi contraseña».
3. Le llegará un correo con un enlace para elegir una contraseña nueva. Revise también la carpeta de correo no deseado.
4. Si pulsa el botón sin haber escrito el correo, verá: «Escriba su correo en el campo de arriba y pulse de nuevo «Olvidé mi contraseña».»
5. Para evitar pedidos repetidos, después de usarlo el botón queda en espera un minuto y dice «Podrá pedir otro enlace en … s».

### Si no puede entrar

- «El correo o la contraseña no son correctos.» → Revise que escribió bien el correo y la contraseña. Si no la recuerda, use «Olvidé mi contraseña».
- «Verifique su correo para entrar: le enviamos un enlace de verificación.» → Abra el correo que le llegó y pulse el enlace. Si no lo encuentra, pulse «Reenviar enlace». Aparecerá «Enlace reenviado.»
- «Su cuenta no tiene acceso a ningún negocio. Pida al administrador que le asigne un rol o le envíe una invitación.» → Hable con quien administra su comercio. Cuando le den acceso, pulse «Volver a comprobar».
- «No se pudo iniciar sesión. Intente de nuevo.» → Pulse «Reintentar». Si sigue igual, revise su conexión a internet.
- «Su sesión venció. Ingrese de nuevo para seguir donde estaba.» → Vuelva a escribir su correo y contraseña. El panel lo lleva de nuevo a la pantalla donde estaba.

## La barra de arriba

En todas las pantallas, arriba, verá una barra con:

- **El menú**: los nombres de las pantallas que usted puede ver. Pulse uno para ir a esa pantalla. En el celular o en una pantalla angosta, el menú se esconde detrás del botón «Menú»: púlselo para abrirlo y vuelva a pulsarlo (o pulse fuera) para cerrarlo.
- **El botón «Tema»**: cambia los colores del panel. Dice «Tema: automático» (usa los colores que tiene su aparato), «Tema: claro» o «Tema: oscuro». Cada vez que lo pulsa pasa al siguiente.
- **Su correo y su cargo**, por ejemplo «ana@ejemplo.com · Vendedor». Le sirve para comprobar con qué cuenta entró.
- **El botón «Salir»**: cierra su ingreso. Si tenía algo escrito sin guardar, el panel pregunta «¿Salir sin guardar?». Pulse «Seguir editando» para volver, o «Salir sin guardar» para salir y perder lo escrito.

Si el panel dice «No tiene acceso a esta página», pulse una opción de su menú. Si dice «Esta página no existe», también: elija una opción del menú.

## Qué ve cada persona

Hay tres cargos en pantalla: «Vendedor», «Supervisor» y «Administrador». Cada uno ve solo lo que le corresponde.

| Pantalla | Vendedor | Supervisor | Administrador |
|---|---|---|---|
| Venta | Sí | Sí | Sí |
| Recibos (al Vendedor le aparece como «Mis recibos») | Sí | Sí | Sí |
| Inventario | No | Sí | Sí |
| Mermas | No | Sí | Sí |
| Aprobaciones | No | Sí | Sí |
| Supervisión | No | Sí | Sí |
| Catálogo y sitio | No | Sí (solo «Tablero» y «Fichas, fotos y video») | Sí (todas las pestañas) |
| Usuarios | No | No | Sí |
| Tipo de cambio | No | No | Sí |
| Configuración | No | No | Sí |

Dentro de cada pantalla hay cosas que solo hace el Administrador (por ejemplo, ajustar existencias, cancelar un conteo o publicar el sitio). En cada archivo se dice cuáles.

### Algunas pantallas aparecen solo si su comercio las tiene contratadas

No todos los comercios tienen todo. «Venta», «Aprobaciones» y «Supervisión» van juntas (el punto de venta). «Recibos», «Inventario» con «Mermas», y «Catálogo y sitio» también se contratan por separado. «Usuarios», «Tipo de cambio» y «Configuración» las tiene todo comercio.

Si una pantalla de este manual no aparece en su menú, puede ser por su cargo (vea la tabla) o porque su comercio no la tiene contratada. Consulte con el administrador.

## Algunas ideas que se repiten en todo el panel

- **Los botones apagados explican por qué.** Cuando un botón no se puede usar todavía, al lado aparece una frase que dice qué falta, por ejemplo «Escriba el motivo de la cancelación.» Léala: es la guía de lo que debe completar.
- **Las confirmaciones.** Las acciones que no se pueden deshacer piden confirmación en una ventana. Lea el resumen antes de pulsar el botón de confirmar. Para volver atrás pulse «Volver» o «Cancelar».
- **Los montos** se escriben con coma para los centavos: «150,50». También acepta punto. No escriba el símbolo de la moneda.
- **Las fechas y horas** son las de La Paz.
- **Las listas largas** tienen un cuadro para buscar y páginas con «Anterior» y «Siguiente». Si hay más datos de los que caben, un botón «Cargar más» trae los siguientes.
- **Los avisos** de «Reintentar» aparecen cuando algo no cargó. Púlselo una vez; si sigue fallando, revise su conexión.
