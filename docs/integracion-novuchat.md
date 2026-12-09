# Integración con NovuChat: contrato propuesto (04/11/2026)

Estado: propuesta de la plataforma del primer cliente para acordar con la sesión de NovuChat. Nada de esto está implementado del lado de NovuChat. Alcance: solo la propuesta comercial firmada (catálogo hacia el asistente; cobro por el asistente; pedido registrado en la consola de NovuChat; descuento de stock al confirmar el pedido).

## 1. Catálogo (NovuChat lee de la plataforma)
`GET /api/novuchat/v1/catalogo?mercado=BO|AR` con `Authorization: Bearer <token del tenant>` (el tenant sale del token; el token se guarda como credencial de n8n y en la plataforma solo su SHA-256; rotación con dos hashes vigentes).
Respuesta 200: `{ version: 1, mercado, moneda: "BOB"|"ARS", generadoEn, cotizacion: { id, par, valor, fecha, fuente, estado: "vigente"|"ultimo_verificado" }, items: [...] }`.
Cada ítem: `id` (`^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$`, estable, nunca reutilizado), `nombre`, `precio` (unidades) y `precioCentavos` (mismo entero), `moneda`, `stock` (disponible para WhatsApp = almacén `tienda`, entero ≥ 0; `null` si el producto no controla stock), `disponible` (booleano: activo y, si controla stock, existencia en `tienda` > 0; **es el campo que decide si se ofrece**), `stockPorAlmacen`, `foto` (https), `fotos[]`, `activo: true`, `area` (nombre visible de la categoría; si no tiene nombre propio, su clave), `areaClave` (clave estable de la categoría), `ordenArea` (entero 0–39 con el orden que fija el administrador, o `null`), `descripcion` (texto plano en una línea, máximo 300 caracteres; si se corta, termina en «…»), `urlProducto`. Los productos de una categoría oculta no salen en el catálogo: la publicación no los copia y, además, el catálogo los omite si su categoría viva figura como oculta en la copia publicada del negocio. Solo productos publicados con precio en ese mercado; máximo 200. «Publicado» tiene una sola definición, la misma del sitio (13/11/2026): el producto tiene copia publicada (la escribe la publicación de la consola: ficha publicada y producto activo y existente en Inventario) y sigue existiendo y activo en Inventario; la marca `publicado` del producto ya no se lee. El precio, el nombre y el área son los vivos de Inventario. Un producto desactivado o borrado sale del catálogo de inmediato; del sitio, en la siguiente publicación.

Además de `items`, la respuesta trae `tienda` (aditivo, 25/11/2026), con los datos de la tienda física para responder «¿dónde están?» y para el retiro en tienda: `nombre`, `direccion` y `horario` (texto plano en una línea, máximo 200 caracteres; si se corta, termina en «…»), `enlaceMapa` (https de Google Maps: `maps.app.goo.gl`, `www.google.com/maps`, `maps.google.com` o `goo.gl/maps`) y `coordenadas` (`{ lat, lng }`, solo si el enlace largo de Google Maps las trae; el enlace corto no las trae). Es el mismo dato que muestra el sitio y sale de la copia publicada del negocio: se edita en el panel y llega al publicar. Es igual en los dos mercados. Cualquier subcampo es `null` si no está cargado.
Errores: 401 `sin_credencial`/`credencial_invalida`, 400 `mercado_invalido`, 429 `limite`, 503 `sin_cotizacion` (el flujo pasa la conversación al vendedor), 500 `interno`. Caché: `ETag` y `Cache-Control: private, max-age=60`.

## 2. Pedidos (de servidor a servidor, Functions de NovuChat hacia la plataforma)
Confirmar: `POST /api/novuchat/v1/pedidos/confirmar` con cuerpo `{ pedidoId, items: [{ productoId, cantidad }], confirmadoEn, nota? }`. Firma: `X-Marca-Tiempo` (milisegundos Unix) y `X-Firma` = HMAC-SHA256 hexadecimal de `"{marca}.{cuerpo exacto}"` con la clave de firma de ESE tenant (ver «Clave de firma por tienda»), ventana de 5 minutos.
`nota` es OPCIONAL y sigue siendo v1: texto plano de 1 a 500 caracteres (se cuentan caracteres, no bytes), sin caracteres de control (tampoco salto de línea ni tabulación: el carrito del sitio los convierte en espacio). Ausente o `""` = sin nota; otro tipo, más de 500 caracteres o un control = 400. Cualquier otra clave sigue rechazada con 400. La firma cubre el cuerpo crudo y no cambia. La plataforma guarda la nota en la operación `nc-{pedidoId}` y en sus movimientos, y el panel la muestra como «Nota escrita por el cliente» (texto, nunca como estado del pedido). Un reintento con otra nota (o sin ella) responde `repetida` y conserva la primera. Orden de despliegue: NovuTienda primero; hasta que esté publicada, un cuerpo con `nota` recibe 400, así que NovuChat solo la envía después.
Respuestas: 200 aplicada o ya aplicada (idempotente por `pedidoId`: operación `nc-{pedidoId}`), 400, 401, 409 (stock insuficiente: devuelve `faltantes`; no escribe nada y se puede reintentar al reponer).
Regla de negocio decidida: se descuenta SIEMPRE del almacén `tienda`; en productos con serie se asigna la unidad más antigua. Anular: `POST /api/novuchat/v1/pedidos/anular` con cuerpo `{ pedidoId, anuladoEn, tenantId }` (`anuladoEn` en ISO 8601 UTC). `tenantId` debe ser el del comercio del host; si no coincide, la respuesta es 400 `tenant-distinto` y no se escribe nada (la firma no liga el tenant). Usa la misma firma, la misma clave de la tienda, la misma ventana y el mismo destino por host que confirmar. Devuelve al almacén `tienda` todo lo que descontó el pedido (las series vuelven a quedar disponibles) con la operación `nc-anula-{pedidoId}`, y queda trazado como anulación del pedido. Respuestas:

- 200: anulado o ya anulado (`repetida`, idempotente por `pedidoId`).
- 409 `pedido-no-encontrado`: no hay confirmación registrada (incluye un pedido rechazado por stock).
- 409 con un código de estado: las series ya no están en el pedido.
- 409 por producto borrado: un producto del pedido ya no existe y no se puede devolver su stock.
- 400 y 401.

**Clave de firma por tienda (PR B1, 09/12/2026).** El formato en la red no cambia (`X-Marca-Tiempo`, `X-Firma`, cuerpo exacto, ventana de 5 minutos); cambia la clave con la que se firma. El host del pedido fija el tenant y cada tenant tiene la suya, de modo que una firma válida de la tienda A da 401 (`firma-invalida`) en el host de la tienda B. El campo `tenants/{t}.firmaPedidos` dice cómo se obtiene:
- `derivada` (todo tenant nuevo): clave = HKDF-SHA256 (RFC 5869) con IKM = el secreto maestro `NOVUCHAT_PEDIDOS_SECRETO` en UTF-8, sal vacía, `info` = `novutienda/pedidos/v1/` + el id del tenant, 32 bytes de salida. La clave es esa salida en **hexadecimal minúscula (64 caracteres), y el secreto HMAC es ese texto tal cual (su UTF-8), no los 32 bytes**. `X-Firma` sigue siendo `HMAC-SHA256(clave, "{marca}.{cuerpo}")` en hexadecimal.
- `heredada` o campo ausente (el cliente de la producción dedicada): la clave es el propio secreto maestro, como hasta hoy; nada cambia byte a byte.
- Un valor desconocido responde 503 `no_configurado` (falla cerrado).

**Cómo recibe NovuChat la clave de cada tienda (D2).** NovuChat no recalcula nada ni conoce el maestro: guarda UNA clave por tienda y llama al dominio de cada tienda. La plataforma la deja en el Secret Manager del proyecto, como el secreto `novuchat-pedidos-<tenant>`, con `secretmanager.secretAccessor` solo para la cuenta de servicio de NovuChat, con `scripts/secreto-tenant.mjs` (`--verificar` por defecto; `--aplicar` con el «sí» de Andres; nunca muestra el valor). La clave nunca viaja por mensajes. Si el maestro rota, el script agrega una versión nueva y NovuChat lee la última.

**Enlace de cada producto (DC4).** `urlProducto` del catálogo se arma con `tenants/{t}.urlSitio` (la URL del sitio de esa tienda, la escribe `scripts/sitios-tenant.mjs url-sitio`). Si falta, se usa `SITIO_URL` solo cuando el proyecto tiene un único tenant (producción dedicada, como el cliente de la producción dedicada); si el proyecto tiene varios y la tienda no tiene `urlSitio`, `urlProducto` es `null` (nunca el sitio de otra tienda).

No hay anulación parcial. No hay plazo: NovuChat anula solo lo que no entregó. Confirmar un pedido ya anulado responde 409 `pedido-anulado`.
La plataforma ya implementa y prueba esto (módulo Inventarios: `confirmarPedidoFirmado` y `anularPedidoFirmado`).

Invariante de firma: la firma HMAC no incluye la ruta. Un cuerpo firmado no sirve en el otro endpoint porque las claves exactas de cada cuerpo no se cruzan (confirmar no admite `anuladoEn` ni `tenantId`, anular no admite `items` ni `confirmadoEn`). Todo endpoint firmado futuro debe mantener esa propiedad o firmar también la ruta.

## 3. Lo que falta del lado de NovuChat (según su diseño del 31/10)
1. Que el adaptador del flujo apunte a esta API de catálogo (hoy la fuente es Wegic).
2. Que el carrito común (`vcVendibles`) acepte `moneda` ARS, `stock` y `foto` (afecta a Walisuma: lleva prueba de contrato).
3. Que `armarPedidoWa` tome precios de la fuente externa y admita ARS, o un camino propio para este tenant.
4. Evento que cree el pedido de Argentina (cobro por alias en pesos).
5. Acción «Confirmar» en la consola de NovuChat que llame a `pedidos/confirmar`.
6. Servidor del alias ARS y cotejo con moneda; excepción de 61 nodos.

## 4. Preguntas para NovuChat (responder por mensaje)
- P1. ¿Aceptan una fuente de catálogo externa con este contrato y extender el carrito y el armado de pedidos para ARS?
- P2. ¿Dónde se confirma el pedido: consola de NovuChat (llamada saliente) o consola de la plataforma?
- P3. ¿Qué evento crea el pedido de Argentina?
- P4. ¿El pedido lo envía el servidor de NovuChat firmado con HMAC (propuesto) o el flujo n8n?
- P5. ¿Qué datos de entrega viajan a la plataforma (DNI/CI, dirección)? Mínimos, solo si la confirmación ocurre en la plataforma.
- P6. Si el BNA falla, ¿se usa el A 3500 o el último valor del BNA?
- P7. ¿Cuántos días hábiles puede tener el último valor verificado antes de pasar al vendedor?
- P8. ¿Se mantiene Wegic como fuente transitoria hasta que salga el sitio nuevo, y quién mantiene ese adaptador?
- P9. El botón «Comprar» del sitio abre el chat con «Hola, quiero comprar: <nombre> (cód. <id>)»: ¿el flujo extrae el código con una expresión fija? ¿Qué número de WhatsApp?
- P10. El recibo se envía hoy como enlace `wa.me`. La propuesta dice «envío automático»: ¿pueden enviarlo por el número del asistente, y con qué costo?

## 5. Lectura desde la consola de NovuChat (decisión de Andres, 04/11/2026)
El panel único de gestión del primer cliente es independiente de la consola de NovuChat (ver docs/panel-unico.md). La consola de NovuChat podrá recuperar información de inventarios y productos de la plataforma con endpoints de solo lectura, con el mismo token por tenant que el catálogo: `GET /api/novuchat/v1/catalogo` (precio final y stock) y, si se necesita más detalle, `GET /api/novuchat/v1/inventario` (existencias por almacén). No se escribe en la plataforma salvo la confirmación y la anulación de pedido firmadas del §2.

## 6. Propiedades de producto (v1.1 aditiva)
Especificación acordada con NovuChat el 05/11/2026: `docs/contratos/propiedades-de-producto-v1.1.md`. No construida aún; el alcance para el tenant de referencia es decisión aparte de Andres.

**Destino de la llamada (PR B).** El tenant del pedido firmado sale del host, no de la firma: NovuChat configura `baseUrl` con el dominio del sitio del tenant (por ejemplo `https://tienda-a.test`), nunca con la URL directa de la función (sin `x-forwarded-host` responde `404`). El host debe estar mapeado en `dominios` (`docs/produccion/dominios-de-tenant.md`).

## 7. Encendido por tenant y esta API
El encendido de módulos por tenant rige para callables, menú, programadas y también para la API HTTP (`/api/*`, incluidos los endpoints de NovuChat), desde L3. Con el módulo dueño de la ruta apagado, la API responde `401 credencial_invalida` en los endpoints de NovuChat (indistinguible de un token inválido; el motivo queda solo en el log de la plataforma) y `404 no_encontrado` en las rutas del sitio. El control corre después de autenticar el token o la firma, y falla cerrado si el tenant no tiene documento. Por la caché de módulos (60 s) y la caché HTTP de las respuestas (`max-age=60`), apagar un módulo puede tardar hasta unos 120 s en notarse del lado de NovuChat. No hay cambio de contrato: los códigos ya estaban en la lista de errores.
