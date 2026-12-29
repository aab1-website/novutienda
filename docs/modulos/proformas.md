# Módulo Proformas (en pantalla, «Cotizaciones»)

Dueño de: cotizaciones emitidas a clientes, su correlativo y las cuentas de cobro del comercio.

**Nombre.** En el código se llama `proformas` porque «cotización» ya nombra el tipo de cambio (colección `cotizaciones`, función `cotizacion`). La persona usuaria siempre lee «Cotizaciones».

## Qué hace
Un supervisor o administrador elige moneda (BOB o ARS, las que el comercio venda, o USD de un mercado), productos y cantidades, un descuento sobre la suma de productos (porcentaje o monto), envío opcional, validez en días y una cuenta de cobro. El servidor calcula con el precio, el tipo de cambio y el redondeo vigentes (en USD, el precio base tal cual), numera (1, 2, 3…) y guarda una copia congelada. El PDF se arma en cada descarga desde esa copia.

**No afecta al inventario, a las ventas ni a la caja.** No reserva ni descuenta existencias y no emite eventos. Emitir escribe solo tres documentos: `proformas/{id}`, `proformas_config/contador` y la auditoría. Lo comprueba `pruebas/integracion/proformas-sin-efectos.test.ts` comparando la base completa.

## Decisiones de Andres (23/12/2026)
- Cuenta de cobro: el administrador la carga en Configuración (titular, banco, número o alias, moneda). No se lee de NovuChat: si cambia el QR allá, hay que cambiarla aquí.
- Descuento: sobre el total de productos, en porcentaje o monto, con el tope por rol de la caja. Si lo pasa, no se emite; no hay aprobación.
- Roles: supervisor y administrador. El vendedor no cotiza ni ve el histórico.
- Encendido: para todos los comercios con inventarios y caja, sin escribir en su documento (`encendidoConDependencias` del manifiesto). No se apaga por separado.

## Decisión de Andres (24/12/2026)
- No se cotiza lo que no hay: cada cantidad se compara con la suma de todos los almacenes, al calcular y al emitir. Solo se lee; la cotización sigue sin apartar unidades, así que pueden venderse antes de que el cliente acepte. El rechazo nombra el producto y no dice cuántas hay.

## Decisiones de Andres (29/12/2026)
- **Dólares por país.** Se ofrece USD en cada mercado con precio base en dólares («Dólares (Bolivia)», «Dólares (Argentina)»). Usa ese precio base al centavo: sin tipo de cambio ni redondeo comercial. En USD el mercado viaja siempre explícito.
- **Cuenta en una cotización en USD:** en dólares o en la moneda del país. El total no se convierte.
- **Precio a discreción, solo administrador:** precio unitario por producto, más alto o más bajo, sin tope. El supervisor cotiza en dólares pero no cambia precios (`no-autorizado`, en el módulo, no solo en pantalla). La línea guarda `precioLista` (`null` si el producto no tenía precio) y la auditoría, `preciosCambiados`. El PDF muestra solo el precio nuevo. No toca el producto ni habilita cotizar sin existencias.

## Datos
| Colección | Contenido | Acceso |
|---|---|---|
| `proformas/{uuid}` | cotización congelada, con huella del pedido para la idempotencia | solo servidor |
| `proformas_config/cuentas` | cuentas de cobro (hasta 20) | solo servidor; las edita `adm` |
| `proformas_config/contador` | último correlativo | solo servidor |

La auditoría (`proformas.emitir`, `proformas.cuentas.guardar`) no lleva datos del cliente ni bancarios; de las cuentas anota qué identificadores y qué campos cambiaron.

**Lo visto es lo emitido.** El panel manda el total que mostró (`totalVisto`); si el servidor calcula otro porque cambió un precio o el tipo de cambio, no emite (`importes-cambiaron`). Las cuentas se guardan con la versión leída (`cuentas-cambiaron` si otra persona guardó antes).

## Límites
- Marcha atrás a una versión anterior a los dólares: esa versión rechaza **todas** las cuentas de cobro si hay alguna en USD (`dato-corrupto`) y no sabe escribir «USD» en el PDF. Antes de volver atrás hay que quitar las cuentas en USD; las cotizaciones en USD ya emitidas quedan guardadas.
- Durante un conteo ciego, un supervisor puede deducir cuántas unidades espera el sistema probando cantidades en una cotización: el cálculo acepta o rechaza sin dejar registro.
- Hasta 50 productos por cotización; cantidades enteras; sin series ni garantía.
- Una cotización emitida no se edita ni se anula: se emite otra. No se convierte en venta.
- El logo del PDF es el vigente al descargar (subido en Catálogo y sitio); lo demás está congelado. Si el logo no se puede leer, el PDF sale con el nombre del comercio.
- La búsqueda por cliente o fechas revisa hasta 500 cotizaciones y lo avisa.
- Si `proformas_config/cuentas` quedara dañado, nada lo muestra ni lo sobrescribe (`dato-corrupto`): lo repara el operador.
- Sin límite de frecuencia propio en histórico y PDF (exigen sesión de supervisor o administrador). Los datos de clientes no tienen plazo de conservación definido.
- Los reportes y la copia de seguridad no incluyen cotizaciones.
