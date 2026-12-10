# Reconstrucción del sitio: contrato entre las funciones y el CI

Estado: la plataforma **encola y expone**, y la reconstrucción real (compilar Astro con el contenido publicado y desplegar a Hosting) corre en GitHub Actions con `.github/workflows/reconstruir-sitio.yml`, en staging y, desde la fase 1 de producción por cliente (02/12/2026), en production (sección «Producción»). Hay **un sitio de Hosting por tenant** en el proyecto de cada ambiente.

## Cómo se encola

- `consola.publicarSitio` copia el contenido a `tenants/{t}/publicado/*` y, según `decidirReconstruccion`, agenda (`programar`) la reconstrucción con el `DisparadorSitio`
  real, que escribe documentos en `tenants/{t}/reconstrucciones/{id}`. Publicar nunca reconstruye por sí mismo: si la hora agendada ya venció, la toma el temporizador.
- **Precio vivo.** El consumidor de la consola del evento `producto.cambiado` (lo publica Inventarios en la misma transacción del cambio) también agenda: si el producto tiene copia publicada y su precio cambió, actualiza solo el precio de la copia; si quedó inactivo o se borró, retira la copia. En ambos casos sube la versión publicada en 1 (sin cambiar `publicadoEn`), guarda `precioVivoEn` y agenda con la misma ventana. Nombre, marca y categoría siguen esperando «Publicar» (cuentan como cambio sin publicar). Un producto retirado que se reactiva no vuelve solo al sitio: hay que publicar. Si el retiro deja el sitio sin productos o sin fotos, el sitio se reconstruye igual (catálogo vacío o portada sin carrusel) y `sitio/estado.avisoSitio` lo registra para el tablero.
- Documentos que escribe el disparador:
  - `prog-{para}`: `{ estado: 'programada', para }` (una reconstrucción agrupada 10 minutos después del primer cambio; id idempotente por tenant y hora).
  - `rec-{motivo}-v{version}-{aaaammddhhmm}`: `{ estado: 'pendiente', version, motivo: 'publicacion' | 'diaria', solicitadaEnMs }`.
- `temporizadorSitio` (cada 5 minutos) llama `ejecutarReconstruccion(temporizador)`: cuando llega la hora agendada, pasa a `reconstruir` y escribe el trabajo `pendiente`. Es el único camino que reconstruye tras un cambio de precio, y tras una publicación cuando no rige el aviso inmediato (modo `google`, o el tope diario de avisos alcanzado); en modo `github`, la publicación sale por el aviso inmediato (sección «Disparo desde la plataforma») y el temporizador queda como red de seguridad. Si el disparo falla, la hora vencida se conserva y el siguiente tic lo reintenta. Si en esa corrida algún tenant pasó a `reconstruir`, avisa una vez a GitHub para que el CI no espere al sondeo (sección «Disparo desde la plataforma»).
- A las 07:00 de La Paz, tras actualizar la cotización, se encola la reconstrucción `diaria` (si hay algo publicado).

Estados de un trabajo: `pendiente → en_curso → completada | fallida`. No retroceden.

Un pendiente también puede cerrarse `completada` sin corredor propio cuando un build posterior ya incluye su versión (ver el punto 10 de «Flujo real del CI»). Se cierra pasando por `en_curso`, porque el servidor no permite `pendiente → completada` directo. Motivo: el build siempre compila lo publicado vigente, no el trabajo que tomó; en el incidente del 19/11/2026 la corrida tomó un trabajo diario más antiguo, compiló y certificó la última publicación y cerró solo ese trabajo, y el de la publicación siguió pendiente durante horas.

## Endpoints firmados (los llama o los lee GitHub Actions)

Base: la URL del sitio (`/api/sitio/v1/…`, reescrita por Hosting a la función `api`). Todo va firmado:

- Cabeceras: `X-Marca-Tiempo` = milisegundos Unix (13 dígitos) y `X-Firma` = HMAC-SHA256 hexadecimal de
  `"{X-Marca-Tiempo}.{MÉTODO}\n{ruta con consulta}\n{cuerpo exacto}"` con el secreto `SITIO_RECONSTRUCCION_SECRETO`
  (el mismo valor se guarda como secreto del Environment `staging` en GitHub; nunca en el código). Ventana de 5 minutos.
- **Parámetros ordenados.** Firebase Hosting entrega la consulta a la función ordenada alfabéticamente por clave. Toda ruta firmada debe enviar sus parámetros ya ordenados por clave, o la firma calculada por el cliente no coincide con la que verifica la función (#68).
- Ejemplo de texto firmado para un GET: `1793810706128.GET\n/api/sitio/v1/reconstrucciones?tenantId=t1\n` (cuerpo vacío).

| Petición | Respuesta |
|---|---|
| `GET /api/sitio/v1/reconstrucciones?tenantId=T[&estado=pendiente]` | `200 { trabajos: [{ id, estado, version, motivo, solicitadaEnMs }] }` (hasta 20, el más antiguo primero) |
| `POST /api/sitio/v1/reconstrucciones/{id}/estado` con `{ "tenantId": "T", "estado": "en_curso" \| "completada" \| "fallida"[, "etapa", "causas"] }` (ver «Resultado de la última reconstrucción») | `200 { id, estado }`; repetir el mismo estado → `200 { repetido: true }`; transición no permitida → `409`; trabajo inexistente → `404` |
| `GET /api/sitio/v1/publicado?tenantId=T` | `200 { documentos: { "producto__<id>": {…}, "sitio": {…}, "estado": {…}, … }, redondeo: { BOB: Regla, ARS: Regla } }`: la copia publicada que lee la compilación y la política de redondeo de `tenants/T/config/redondeo` (sin documento rige la regla del tenant de referencia: BOB enteros y ARS múltiplo de 1.000, la mitad hacia arriba; un documento inválido responde `500`: no se adivina) |

Errores: `401 firma_invalida`, `400 tenant_invalido | estado_invalido | entrada_invalida`, `503 no_configurado` (falta el secreto).

**Redondeo del sitio.** El sitio toma el redondeo (`config.redondeo`, leído de `tenants/{t}/config/redondeo`) al construirse: un cambio de redondeo no llega al sitio hasta una reconstrucción. Si el documento se cambia sin pasar por un mecanismo que agende la reconstrucción, hay que publicar el sitio para que tome la regla nueva.

## Resultado de la última reconstrucción

**Cuerpo del POST de estado.** Además de `estado`, acepta dos campos opcionales:

- `etapa`: `generar | build | pruebas | despliegue | humo | certificacion | cancelado`.
- `causas`: como máximo 20 entradas `{ codigo, productoId?, mercado? }`.

Ambos se validan en el servidor (núcleo): lo inválido se descarta y la transición se hace igual, nunca se rechaza por ellos. Solo se guardan en `fallida`; con `completada` se ignoran.

**Documento para la consola.** Al terminar un trabajo (`completada` o `fallida`) el servidor, en la misma transacción, escribe `tenants/{t}/sitio/ultimaReconstruccion` con `{ estado, version, enMs, etapa?, causas? }`, y solo si la versión del trabajo no es menor que la ya guardada (un trabajo viejo no pisa a uno más nuevo). La consola lo muestra en «Catálogo y sitio». El trabajo en `reconstrucciones/{id}` también conserva `etapa` y `causas`.

**Cómo llegan desde el CI.**

- `contenido-sitio.mjs generar --causas <ruta>`: si el contenido publicado no es válido, escribe allí las causas saneadas (códigos, ids de producto y mercados; modo 0600). **Nunca se imprimen**: los logs de Actions son públicos.
- El cierre `fallida` del workflow calcula la etapa (`cancelado` si el job se canceló; si no, la primera etapa que no terminó en `success`, según el resultado de cada paso) y llama a `contenido-sitio.mjs estado <id> fallida --etapa <e> [--causas <ruta>]`. Las causas solo viajan en el cuerpo firmado, y solo si `generar` escribió el archivo (máximo 8 KB, lista JSON; si no cumple, la transición se envía sin causas con un aviso sin contenido). `--etapa` y `--causas` valen solo con `fallida`.

**Límite declarado.** Las causas se guardan con la versión del **trabajo** y no con la del contenido compilado. Si falla un trabajo viejo, la consola muestra «Publicando…» hasta que falle el trabajo de la versión vigente.

## Flujo real del CI (`reconstruir-sitio.yml`)

El CI principal (`ci-node-firebase.yml`) ya no despliega el sitio público en ningún ambiente (su guardia lo impide); este workflow es el único que despliega los sitios de tenant. La entrada `ambiente` (`staging` | `production`, `staging` por omisión) elige el Environment; lo que sigue describe staging, y production está en la sección «Producción».

**Disparadores.** `schedule` cada 15 minutos (DC2): reconstruye solo los sitios con un trabajo `pendiente`. `workflow_dispatch` (entrada `clave`, vacía = todos): reconstruye aunque no haya trabajo en la cola; con el valor reservado `cola:pendientes` se comporta exactamente como el `schedule` (lo usa la plataforma; sección «Disparo desde la plataforma»); con el prefijo `certificar:` solo certifica, sin desplegar (sección «Certificación»). Cualquier otro valor con `:` falla cerrado en `sondear`. `workflow_run`: el CI terminó en éxito un push a `main` y el código nuevo del sitio llega a staging con el contenido real. El checkout usa siempre el HEAD de `main`, nunca el `head_sha` del evento `workflow_run`. `schedule` y `workflow_dispatch` exigen `main`. GitHub atrasa los `schedule` en horas de carga y los apaga tras 60 días sin actividad en el repositorio: si el sondeo deja de correr, se revisa eso primero.

**Job `sondear`** (sin `pnpm install`): lee `SITIOS_TENANT`, arma la matriz con `scripts/sitios-tenant.mjs matriz` y, en modo pendientes (`schedule` o `cola:pendientes`), consulta la cola firmada de cada sitio (`scripts/contenido-sitio.mjs pendiente`) y deja solo los que tienen trabajo. Un sitio que no responde no detiene a los demás: se reconstruyen igual y el run queda en rojo. Con `SITIOS_TENANT` sin configurar, el modo pendientes termina sin hacer nada (un dispatch manual, en cambio, falla). Publica la salida `modo` (`pendientes` o `todos`) que usa `reconstruir`.

**Matriz con solo la `clave`.** El tenant, el id del sitio y la URL son identificadores del cliente y los logs de Actions son públicos. `sondear` los enmascara, y el runner **descarta toda salida de job que contenga un valor enmascarado**; por eso la salida `matriz` lleva únicamente `{"include":[{"clave":…}]}`. Cada job de `reconstruir` resuelve tenant, sitio y URL desde el secreto `SITIOS_TENANT` por su clave, los enmascara antes de escribirlos en `GITHUB_ENV` y falla cerrado si la clave no existe o está repetida. Ningún identificador va en un `env:` de YAML. Consecuencias que `sondear` verifica y rechaza sin imprimir el valor: el tenant, el sitio y la URL deben tener **al menos 4 caracteres** (uno más corto enmascararía texto común y vaciaría las salidas), y la clave no puede contener ninguno de ellos.

**Job `reconstruir`** (uno por sitio; `max-parallel: 4`, `fail-fast: false`, grupo de concurrencia por sitio y sin cancelar):

1. Resolver y enmascarar el sitio de la clave.
2. Tomar el trabajo: `POST …/estado` `en_curso`. Un `409` significa que otro corredor lo tomó y este termina sin desplegar. Sin trabajo en la cola, en modo pendientes (`schedule` o `cola:pendientes`) el job termina en verde sin desplegar; un dispatch manual o un `workflow_run` reconstruye igual. Si falta el `modo` de `sondear`, falla cerrado.
3. `pnpm install`, `contenido-sitio.mjs generar` (descarga `publicado`, disponibilidad pública, mapeo con `contenidoDesdePublicado`, `config.redondeo` copiado y `esEjemplo: false`) y `scripts/build.mjs --mode staging --solo sitio --sitio <sitio>`.
4. Prueba del sitio compilado con contenido real (`pruebas/website/dist-real.test.ts`, con `EXIGIR_DIST=1`: si falta `dist/website` falla, no se omite).
5. `preparar-sitio-tenant.sh`: exige que `dist/firebase.json` declare solo `hosting`, con una entrada, sin `target` y con el `site` esperado; rechaza el sitio del panel (`FIREBASE_SITE_PANEL`, variable del Environment, obligatoria).
6. Autenticación por WIF, copia del sitio vivo al canal `previa`, `firebase deploy --only hosting` (se revisa el registro además del código de salida) y humo de `/`, `/productos` (comprueba `cleanUrls`) y `/api/cotizacion?mercado=BO`. La entrada del sitio en `firebase.json` lleva `cleanUrls` (#72).
7. Certificación del sitio desplegado contra el contenido del build (`scripts/certificar-sitio.mjs --contenido`, sin secretos de la cola ni del negocio; ver «Certificación»). Si falla, el trabajo no se cierra `completada`.
8. Cierre: `completada`, o `fallida` si algo falló (incluida la certificación) o el run se canceló (un trabajo no queda `en_curso` para siempre). El cierre `fallida` informa la etapa y las causas (sección «Resultado de la última reconstrucción»). `estado` reintenta ante `502`, `503`, `504` y errores de red (4 intentos, con esperas de 2, 5 y 10 s); si aun así falla el cierre `completada`, no se marca `fallida` (el sitio ya está desplegado y probado) y el run queda en rojo.
9. Rezagados: tras un despliegue, humo y certificación correctos, haya o no trabajo propio, `contenido-sitio.mjs rezagados` marca `completada` los trabajos que quedaron `en_curso` en corridas anteriores (el grupo de concurrencia por sitio garantiza que no hay otro corredor y el sitio ya contiene lo publicado). Solo imprime el conteo; un `409` o `404` no es error, cualquier otro fallo pone el run en rojo.
10. Pendientes cubiertos: justo antes del cierre de rezagados del punto 9 (así, si un cierre queda a medias en `en_curso`, ese mismo run lo limpia), con las mismas condiciones (despliegue, humo y certificación correctos), `contenido-sitio.mjs cubiertos` cierra como `completada` (pasando por `en_curso`) todo trabajo pendiente que cumpla las dos condiciones: (a) su `version` es menor o igual que `publicacion.version` del contenido compilado, y (b) su `solicitadaEnMs` es menor o igual que la hora de inicio del paso `generar`, registrada por el workflow. El criterio de versión es el que cubre la diferencia de reloj entre el runner y el servidor: la versión solo sube y sale de un contador del servidor, así que no depende de la hora; la hora solo descarta lo solicitado después de que `generar` leyó lo publicado, y una diferencia de reloj a lo sumo deja un pendiente para la corrida siguiente, nunca cierra uno cuya publicación el build no incluya. La disponibilidad y el redondeo no llevan versión: quedan tal como se leyeron en `generar`, de modo que un trabajo diario pedido segundos después de esa lectura, con el reloj del runner adelantado, podría cerrarse con datos de unos segundos antes. Un trabajo sin versión u hora numéricas no se cierra. Solo imprime el conteo; un `409` o `404` no es error, cualquier otro fallo pone el run en rojo.

**Secretos del Environment `staging`** (valores por stdin, nunca en el repositorio): `SITIOS_TENANT`, `SITIO_NEGOCIO_<CLAVE>` (una por sitio, con la clave en mayúsculas) y `SITIO_RECONSTRUCCION_SECRETO`. Además `GCP_WIF_PROVIDER` y `GCP_SA_DEPLOY_STAGING`.

- `SITIOS_TENANT`: JSON `[{ "clave", "tenant", "sitio", "url" }]`. `clave` `^[a-z0-9]{1,12}$` y única (es lo único que se imprime); `tenant` id del núcleo; `sitio` `^[a-z0-9-]{6,30}$` y único; `url` https sin ruta. Ejemplo: `[{"clave":"t1","tenant":"<tenant>","sitio":"<sitio>","url":"https://<sitio>.web.app"}]`.
- `SITIO_NEGOCIO_<CLAVE>`: JSON con los textos del negocio de ese sitio. Sin él, el paso `generar` falla.
  - **Qué manda (Negocio desde lo publicado).** Si el tenant tiene `publicado/negocio`, ese documento gana entero en los campos de la consola (nombre, lema, teléfono, correo, dirección, horario, mapa, portada, beneficios, identidad, privacidad, categorías, destacados e institucional); del secreto salen solo `mercados`, `mercadoInicial`, `logo`, `whatsappTienda` y `enlacesPermitidos` (D8: la lista de anfitriones permitidos la cambia solo NovuTienda, por operación). Sin `publicado/negocio`, el secreto completo, como antes. El secreto sigue siendo obligatorio.
  - **Publicado inválido:** `generar` falla con `contenido_invalido` y rutas `documentos.negocio.*` (sin valores); el sitio anterior sigue en línea. Se corrige en «Textos del sitio» y se vuelve a publicar.
  - **Origen:** `generar` imprime una línea propia, `negocio: publicado vN` o `negocio: respaldo del entorno`, sin valores. No cuenta como advertencia.
  - **Ciclo:** guardar en el panel no reconstruye; el sitio cambia tras Publicar y la reconstrucción siguiente.
- Medios: `MEDIOS_BASE_URL` puede llevar ruta (bucket, p. ej. `https://<host>/<bucket>`). El sitio separa `origenMedios` (solo el origen; sirve para la CSP y la validación) de `baseMedios` (la URL completa de las fotos) (#69, #70). El host de medios se declara en `hostsPermitidos` del build (#71).
- Icono del sitio: es el logo del negocio; sin logo no hay icono (#71). El logo de `t1` aún no está cargado.
- `SITIO_RECONSTRUCCION_SECRETO`: el mismo valor que lee la función `api`; compartido entre tenants hasta el PR D (derivación por tenant).

**Rollback por sitio.** Antes de cada despliegue, el job clona `<sitio>:live` al canal `previa` (30 días). Deshacer es clonar `<sitio>:previa` a `<sitio>:live` con `firebase hosting:clone`, solo de ese sitio. En el primer despliegue de un sitio no hay copia y se avisa con una advertencia.

**Límite de Hosting.** Firebase admite 36 sitios por proyecto, contando el del panel y el sitio por defecto: unos 33 tenants. Se verifica contra la documentación oficial antes de acercarse al tope.

**Crear el sitio de un tenant** (`firebase hosting:sites:create`), mapear sus hosts (`dominios-de-tenant.md`) y agregar su fila a `SITIOS_TENANT` y su `SITIO_NEGOCIO_<CLAVE>` son pasos del alta, aparte de este workflow. Si el sitio no existe, el despliegue falla con ese motivo.

**El sitio de un tenant no puede ser el sitio por defecto del proyecto** (el que se llama igual que el proyecto de Firebase): Hosting no lo admite para un comercio y, sin aviso previo, solo se descubre al reconstruir, cuando falla (confirmado en producción el 03/12/2026; se resolvió creando un sitio propio). Antes de reconstruir, y como parte del simulacro del alta, corra `node scripts/sitios-tenant.mjs verificar --ambiente staging|production` con `SITIOS_TENANT` (o `--sitios`) y el proyecto en `GCP_PROJECT_ID_STAGING` / `GCP_PROJECT_ID_PROD` (o `--proyecto`). Si una entrada usa el sitio por defecto, termina con código 1 y un mensaje que nombra la entrada y su clave (nunca el id del sitio ni del proyecto). Corrección: cree un sitio propio (por ejemplo, el nombre del comercio) con `firebase hosting:sites:create <sitio>`, cámbielo en el campo `sitio` de esa entrada de `SITIOS_TENANT` y repita la verificación.

**Estado en staging (10/11/2026).** Los secretos y la variable del Environment `staging` ya están cargados y la primera reconstrucción real se hizo (PR #66, #68 a #72).

**Pendientes.** (a) Decisión de Andres: el despliegue usa `GCP_SA_DEPLOY_STAGING`, que tiene permisos de todo el pase. Se propone una cuenta de servicio propia de la reconstrucción con solo `roles/firebasehosting.admin`, para que un fallo del flujo no alcance Functions ni reglas. (b) Cargar el logo de `t1`. (c) Borrar la variable de repositorio `TENANT_ID` tras el pase de producción.

## Disparo desde la plataforma (S7-3, DS-3)

**Qué hace.** La función programada `temporizadorSitio` (cada 5 minutos), cuando en esa corrida algún tenant pasó un trabajo a `pendiente` (documento `rec-…`), llama **una vez** a la API de GitHub: `POST /repos/{owner}/{repo}/actions/workflows/reconstruir-sitio.yml/dispatches` con `{"ref":"main","inputs":{"clave":"cola:pendientes"}}` en staging (el contrato original, sin `ambiente`) y con `{"ref":"main","inputs":{"clave":"cola:pendientes","ambiente":"production"}}` en producción. La función sabe su ambiente por el parámetro `CONSTRUCTOR_SITIO_APP_ENV`, que `preparar-despliegue-firebase.sh` fija con el `AMBIENTE` del despliegue (no se puede cargar otro: falla cerrado). Un valor que no sea `staging` ni `production` deshabilita el disparo. El run resultante sigue el mismo camino que el `schedule`: `sondear` consulta la cola de **todos** los sitios y `reconstruir` despliega solo los que tienen trabajo; si ya no queda ninguno (lo tomó otra corrida), termina en verde sin desplegar. La reconstrucción `diaria` de las 07:00 no dispara: la recoge el sondeo.

**Quién lo lanza.** La plataforma, con el token de grano fino `GITHUB_DISPARO_SITIO` (Secret Manager, solo «Actions: lectura y escritura» sobre este repositorio, vinculado solo a `temporizadorSitio` y a `avisoSitioInmediato`; el callable `consola` no lo tiene) y el parámetro `GITHUB_REPO_SITIO` (`owner/nombre`; en el CI llega desde la variable `SITIO_REPO_GITHUB` del Environment `staging` o del Environment `production`; la guardia de `preparar-despliegue-firebase.sh` la admite en los dos). Si cualquiera falta o tiene forma inválida (p. ej. el marcador `pendiente`), el disparo queda deshabilitado y todo sigue como antes, con el sondeo. Alta, rotación y reversión: `pase-a-staging.md`, 7.1. Una persona también puede lanzar `cola:pendientes` a mano desde la pestaña Actions (solo desde `main`).

**Aviso inmediato al publicar (modo `github`, desde el 02/12/2026).** Al pulsar «Publicar el sitio», `consola.publicarSitio` agenda como siempre y, en el mismo llamado, deja el trabajo `rec-publicacion-…` `pendiente`, cierra la agenda (`programadaPara: null`, para que el temporizador no cree otro trabajo) y escribe la marca `tenants/{t}/sitio/aviso-github` (`pendienteAvisoEn`). La escritura de la marca dispara `avisoSitioInmediato` (`onDocumentWritten`, sin reintentos automáticos, la única función además del temporizador con el secreto), que manda el `workflow_dispatch` de arriba con **un solo intento y tope de 5 s** y borra la marca si salió bien. Si falla, o la función muere a medias, la marca queda y el siguiente tic de `temporizadorSitio` manda **un** aviso `cola:pendientes` para todas las marcas de más de 90 s. Tope: tantos avisos inmediatos por tenant y día de La Paz como construcciones diarias admite la consola; superado, se registra una alerta y la publicación sigue el camino de siempre. Rige **solo** para «Publicar el sitio» (`Entorno.disparadorPublicacion`, decisión de Andres del 03/12/2026): el precio vivo, el redondeo, el logo y los medios usan `disparadorSitio`, que agrupa como siempre y espera al temporizador. La función solo avisa cuando la marca es nueva o distinta de la anterior (el contador no repite el aviso). Un fallo del aviso nunca rompe la publicación. Código: `plataforma/funciones/servidor/aviso-inmediato-sitio.ts`.

**Retraso esperado con el aviso inmediato:** segundos hasta el aviso + la cola de GitHub + el run (sondeo, build, despliegue, humo y certificación); objetivo, 3 minutos o menos desde «Publicar el sitio».

**Retraso esperado sin el aviso inmediato** desde el primer cambio publicado hasta el sitio desplegado: 10 minutos de agrupación (la hora agendada) + hasta 5 minutos hasta el siguiente tic de `temporizadorSitio` + la cola de GitHub (normalmente segundos) + el run (sondeo, `pnpm install`, build, despliegue, humo y certificación). Sin disparo, al tic se suman hasta 15 minutos de `schedule`, más el atraso que GitHub aplica a los `schedule` en horas de carga.

**Si el disparo falla** (token vencido o revocado, 401/403/404, límite de la API, red): el temporizador no falla; registra un aviso sin el token ni el repositorio y el trabajo queda `pendiente` en la cola, donde lo recoge el próximo `schedule` (hasta 15 minutos). Nunca se pierde un trabajo por un disparo fallido; solo se pierde la rapidez.

**Disparos solapados.** Puede haber un run cada 5 minutos, además del `schedule`. Los `sondear` solapados solo leen la cola (timeout 5 minutos, un sondeo por sitio en serie). En `reconstruir` el grupo de concurrencia por sitio (sin cancelar) impide dos despliegues del mismo sitio; GitHub deja un solo job en espera por grupo y, si llega otro, cancela el que esperaba **antes de empezar** (no tomó trabajo, no hay nada que cerrar): ese run aparece como cancelado y el job más nuevo toma lo pendiente al liberarse el grupo. Si al llegar ya no hay trabajo, termina sin desplegar; si dos lo intentan a la vez, el `409` de `en_curso` deja pasar a uno solo.

## Certificación

**Qué compara.** `scripts/certificar-sitio.mjs` contrasta lo que sirve el sitio con un contenido de referencia: `/version-contenido.json` (versión, fecha de publicación, conteos de productos y secciones y `huellaSinDisponibilidad`), el índice de productos, cada ficha (nombre, código, precios y JSON-LD), la portada, las secciones, la disponibilidad y la cotización. Una huella distinta solo por disponibilidad es un aviso, no un error.

**Solo productos a la venta.** El índice del sitio (`indice-productos.json`), el catálogo y la portada listan únicamente los productos a la venta, es decir, con stock en Tienda; los agotados se ocultan (decisión de Andres del 23/11/2026). La certificación compara el índice con ese mismo criterio. Un producto que vuelve a tener stock reaparece en la siguiente reconstrucción.

**Referencia según el modo.** Tras un despliegue, el paso «Certificar el sitio desplegado contra el contenido del build» pasa con `--contenido` el mismo archivo con el que se compiló el sitio: una publicación hecha entre el build y la certificación no da una falsa alarma. Ese paso no recibe `SITIO_RECONSTRUCCION_SECRETO` ni `SITIO_NEGOCIO_<CLAVE>` y no exige `VITE_*` ni `MEDIOS_BASE_URL`. A pedido, el paso «Certificar a pedido (sin desplegar)» regenera el contenido publicado con el mismo código y entorno que `contenido-sitio.mjs generar` y por eso es el único que recibe esos secretos y comprueba los faltantes. En este modo, si hay una publicación aún sin reconstruir, la certificación falla en `huella`: es el resultado correcto, porque el sitio no está al día con lo publicado.

**Alcance real.** Lo que no se compara campo a campo:

- Las secciones solo se comprueban por respuesta `200`, no por su contenido.
- La portada se comprueba por plantilla y configuración, no por cada bloque.
- El índice de productos no compara marca ni categoría.
- Las páginas de categoría no se visitan.

Todo lo demás del contenido lo cubre `huellaSinDisponibilidad`, que declara el propio sitio compilado en `/version-contenido.json`: una diferencia de contenido fuera de lo comparado campo a campo aparece como huella distinta.

**Códigos de salida.** Todo código distinto de 0 pone el run en rojo; sin `continue-on-error`.

- `0`: coincide (puede haber avisos). Tras un despliegue, el trabajo se cierra `completada`.
- `1`: diferencias firmes. El paso se repite **una vez** tras 20 s, porque la purga del CDN de Hosting tras un release puede tardar unos segundos en llegar a todos los bordes y el script no reintenta ante una versión vieja; una diferencia real persiste y sigue fallando («el sitio NO coincide con lo publicado»).
- `2`: uso inválido del script. No se reintenta.
- `3`: error de operación: no se pudo comparar (sitio caído, falta un secreto, fallo al regenerar). No se reintenta y el mensaje dice «no se pudo certificar (error de operación)», no que el sitio no coincide.

Tras un despliegue, cualquier fallo de la certificación cierra el trabajo `fallida`. A pedido no hay trabajo y no se toca la cola.

**Cómo se lee.** El log solo muestra conteos y nombres de comprobación: nunca identificadores, nombres ni URL (un producto se nombra por su posición, «producto #k»). La tabla por comprobación está en el resumen del job, bajo «Certificación del sitio `<clave>` (intento n/2)». Si el paso terminó antes de comparar, el resumen lo dice con el código de salida.

**A pedido, sin desplegar.** Se lanza con `workflow_dispatch` desde `main`, con la entrada `clave` igual a `certificar:<clave>` (un sitio) o `certificar:` (todos). El job resuelve el sitio, hace checkout, prepara Node, instala dependencias y certifica. No toma trabajos de la cola, no compila, no despliega, no cierra trabajos y no toca los rezagados. El job `reconstruir` declara `environment: staging` para leer sus secretos, así que este modo también deja un registro de despliegue en GitHub aunque no despliegue nada; es cosmético y no se cambia (`deployment: false`, que usa `sondear`, no se aplica aquí porque no está verificado que admita una expresión condicional solo para este modo sin afectar al despliegue real). Se reutiliza la entrada `clave` con un prefijo reservado (el `:` no es válido en una clave) en vez de declarar otra entrada. Motivo: Checkov CKV_GHA_7 marca toda entrada de `workflow_dispatch`, y este workflow ya la tiene por `clave`.

Pendiente de decisión del propietario: la omisión de Checkov `CKV_GHA_7` se aplica a todo el componente, aunque la excepción de `.devsecops.yml` se justificó solo para `release.yml`.

## El build de producción no admite el contenido de ejemplo

`cargarContenido` (`paquetes/website/src/contenido/cargar.ts`) lanza un error si `APP_ENV=production` y `config.esEjemplo` es `true`: sin `SITIO_CONTENIDO`,
o con un archivo marcado como ejemplo, `pnpm build -- --mode production` falla, y así sigue: es mejor que publicar el sitio de ejemplo.

Desde la fase 1 de producción por cliente, `construir` (matriz `production`, solo en tags y `workflow_dispatch`) **no compila el sitio**: compila solo
el panel y compone `dist/firebase.json` con las cabeceras base del sitio (las del `firebase.json` versionado) y la CSP sellada del panel. El artifact
`dist-production` no lleva `dist/website`. La variable de repositorio `SITIO_CONTENIDO` ya no se usa. El sitio de producción lo compila la
reconstrucción con el contenido publicado real, como en staging.

## Producción (fase 1: el Environment `production` es de un solo cliente)

**Qué despliega cada flujo.** `ci-node-firebase.yml` (tag `vX.Y.Z` + aprobación del Environment): `hosting:panel`, `functions`, `firestore` y `storage`, con copia `previa` y rollback solo del panel. El humo y el rollback corren dentro de `desplegar-produccion`, el único job con `environment: production`, porque solo él presenta el subject al que está atada la cuenta. `post-despliegue` solo registra el resultado y no autentica. `reconstruir-sitio.yml` con `ambiente=production` (Environment `produccion-sitio`, automático): el sitio del tenant, con su copia `previa` por sitio. `desplegar-produccion` exige que `FIREBASE_DEPLOY_ONLY` cumpla la misma lista permitida de staging (`scripts/sitios-tenant.mjs validar-solo --ambiente staging`): `hosting` o `hosting:sitio` fallan cerrado, porque el artifact no trae `dist/website` y firebase-tools solo lo registra en modo debug (desplegaría un sitio vacío).

**Cómo corre la reconstrucción en production: automática, como staging (decisión de Andres del 02/12/2026).** Con `ambiente=production` el workflow usa el Environment **`produccion-sitio`**, no `production`: rama `main`, sin revisores, solo los secretos del sitio y la cuenta de servicio `GCP_SA_SITIO_PROD`, que tiene solo `roles/firebasehosting.admin`. El Environment `production` (revisores, solo tags `v*`) queda para el pase de panel, Functions y reglas. Hay tres disparadores:

- El `schedule` `7-59/15 * * * *`, que es el de staging desfasado 7 minutos. `elegir-ambiente` compara exactamente `github.event.schedule`.
- El disparo de la plataforma de producción: `{"ref":"main","inputs":{"clave":"cola:pendientes","ambiente":"production"}}` (sección «Disparo desde la plataforma»).
- `workflow_dispatch` desde `main` con `ambiente=production`.

`workflow_run` es siempre staging.

**Qué código compila.** El de `main` nunca. `elegir-ambiente`, que no lee secretos, busca el despliegue más reciente del Environment `production` con estado `success` (el job `desplegar-produccion` o `post-despliegue`; los de `produccion-sitio` no cuentan). Exige que su ref sea un tag `vX.Y.Z` estable, lo resuelve a su commit (SHA) y todos los jobs hacen checkout de ese SHA. `VITE_APP_VERSION` vale `<tag>-<sha>`. Así el sitio de producción nunca lleva código que no pasó por el pase. Antes del primer despliegue correcto, el modo pendientes (`schedule` y `cola:pendientes`) termina en verde sin leer secretos, y cualquier otro modo falla. Única excepción, el **arranque** del primer tag: `desplegar-produccion` termina en rojo porque el humo del sitio falla con el sitio aún inexistente. Entonces el arranque, y solo él, usa el tag del último despliegue terminado (`failure` o `error`). Solo publica reescrituras y una portada neutra, tras sus dos barreras (`primer-tag.md`, «Orden del primer despliegue»).

**Límite declarado.** El workflow que corre es el de `main` y los scripts (`scripts/reconstruir-sitio.sh`, `preparar-sitio-tenant.sh` y los `.mjs`) son los del tag. Un cambio del contrato entre ambos (fases, códigos de salida o variables) debe llegar a producción con un tag nuevo antes de que `main` lo use.

**Arranque de un sitio nuevo (`clave` = `arranque:<clave>`).** La reconstrucción consulta la cola y lo publicado por la URL del sitio (`/api/sitio/v1/…`, reescrito a la función `api`). Un sitio que nunca se desplegó responde 404 y la primera reconstrucción no puede ni tomar el trabajo. El arranque despliega en el sitio de esa clave solo la entrada `sitio` de `firebase.json` (reescrituras a `api` y cabeceras base, CSP estricta) con una portada neutra «Sitio en preparación», sin datos del cliente. Pasa por la misma guardia `preparar-sitio-tenant.sh`: solo `hosting`, una entrada, el `site` esperado y nunca el panel. No toca la cola ni compila. Exige una clave explícita, nunca «todos», y funciona en los dos ambientes. Nunca pisa un sitio con contenido, con dos barreras que fallan cerradas:

1. Antes de autenticarse, `https://<sitio>.web.app/` y la URL del tenant deben responder **exactamente 404**. Cualquier otro código (incluido `000` de red, por ejemplo un dominio propio aún sin apuntar) aborta. Por eso el arranque se hace con la URL `.web.app` en `SITIOS_TENANT` o con el dominio propio ya conectado.
2. Tras WIF, `sites.releases.list` de la API de Firebase Hosting (`firebasehosting.googleapis.com/v1beta1/sites/<sitio>/releases`, con el token de la cuenta de servicio, enmascarado) debe responder `200` y **ninguna versión**. Si hay alguna, o si la API responde otra cosa, aborta antes de desplegar.

Conviene correrlo con las Functions ya desplegadas: si no, firebase-tools solo avisa y deja la reescritura sin resolver contra la función.

**Identidad federada por Environment.** El repositorio usa el **subject inmutable** de GitHub. `GET /repos/aab1-website/novutienda/actions/oidc/customization/sub` responde `use_immutable_subject: true` con el prefijo `repo:aab1-website@331311319/novutienda@1434940083`. El `sub` de un job con Environment es `<prefijo>:environment:<nombre>`:

- `production` (`desplegar-produccion`): `repo:aab1-website@331311319/novutienda@1434940083:environment:production`.
- `produccion-sitio` (`sondear` y `reconstruir` con `ambiente=production`): `repo:aab1-website@331311319/novutienda@1434940083:environment:produccion-sitio`.
- `staging`: `repo:aab1-website@331311319/novutienda@1434940083:environment:staging`.

Un `principal://…/subject/repo:aab1-website/novutienda:environment:<env>`, sin los ids, **no coincide nunca**. El proveedor que crea `setup-oidc-gcp.sh` mapea `google.subject=assertion.sub` y no mapea `attribute.environment`, así que **alcanza con el subject**: `principal://iam.googleapis.com/projects/<número>/locations/global/workloadIdentityPools/<pool>/subject/<sub de arriba>`, sin cambiar el proveedor. Mapear `attribute.environment=assertion.environment` y atar por `principalSet://…/attribute.environment/<env>` solo aislaría por nombre de Environment si la `attribute-condition` del proveedor ya restringe el repositorio. Si no la restringe, otro repositorio con un Environment del mismo nombre pasaría. Por eso se recomienda el subject. El mapeo real del pool de producción no se leyó desde esta sesión: hay que verificarlo antes de atar las cuentas.

**Variables y secretos** de `production` y de `produccion-sitio`: las dos listas de `primer-tag.md`.

## Constructor en Cloud Build (procedimiento P5, staging)

Decisión y riesgo aceptado: `docs/arquitectura/decisiones.md` (DR-CB y RIESGO-HOSTING-PROYECTO). Este apartado dice cómo se enciende, con qué cuentas, cómo se vuelve atrás y qué vigila la alerta. Todo paso en la nube lo ejecuta Claude con la cuenta del propietario, con la autorización de Andres por botón; se hace solo en staging.

### El interruptor `CONSTRUCTOR_SITIO_MODO`

- `github` (por defecto): el temporizador dispara el workflow de GitHub, como hasta ahora. Las funciones del constructor se despliegan, pero no construyen.
- `google`: publicar encola una tarea en Cloud Tasks y Cloud Build construye, prueba, guarda la copia previa, despliega y certifica.
- Es una variable del Environment `staging` que el despliegue de Functions escribe en el dotenv; cambiarla exige re-desplegar (volver a correr `desplegar-staging` o el siguiente merge).
- Al pasar a `google`, en el mismo turno se desactiva `reconstruir-sitio.yml` (su sondeo cada 15 minutos competiría con Cloud Build por el mismo sitio). Al volver a `github`, se reactiva.
- Los otros parámetros del constructor (`CONSTRUCTOR_SITIO_CUENTA`, `CUENTA_FN_CONSTRUCTOR_SITIO`, `CONSTRUCTOR_SITIO_APP_ENV`, `CONSTRUCTOR_SITIO_MAQUINA`, `SITIO_PANEL_ID` y los `VITE_*`) también deben llegar al dotenv: sin valor, firebase-tools falla en modo no interactivo aunque el parámetro tenga `default`.

### Cuentas (principio de mínimo permiso)

| Cuenta | Para qué | Permisos |
|---|---|---|
| `sitio-constructor` | Ejecuta el build y despliega el sitio | `firebasehosting.admin` (proyecto: Hosting no admite permisos por sitio, es el riesgo aceptado), `logging.logWriter`, `serviceusage.serviceUsageConsumer`, lector del repositorio de imágenes, acceso solo a los secretos del sitio |
| `fn-constructor-sitio` | Corre las dos funciones del constructor: encola y recibe el aviso | rol propio con solo `cloudbuild.builds.create` y `get`; `actAs` solo sobre `sitio-constructor`; Firestore y registros; `secretAccessor` de `SITIOS_TENANT`; opcional, `actAs` de cada cuenta que encola sobre sí misma, que solo se da si P6 lo pide |
| Cuenta de Compute (por defecto de Cloud Build; Cloud Build no permite fijar otra) | Construye las Functions | reducida (D-P5-1): se le agrega `roles/cloudbuild.builds.builder` y se le quita `roles/editor`, conservando `run.invoker` y `eventarc.eventReceiver`; tras cambiarla se re-despliega en el acto para comprobar las 12 Functions. Reversión: volver a agregar `roles/editor` |

La guardia de `preparar-constructor-sitio.sh` solo ve los roles dados en el proyecto: no ve los heredados de carpeta u organización ni los dados por grupos. En staging no hay organización; en producción hay que revisarlo a mano. Si la cuenta por defecto es la misma con la que corren las Functions, el script se niega a neutralizar (quitarle Editor las rompería en ejecución).

El invocador de la cola `construirSitio` va en el código (constante `INVOCADORES_TAREA_SITIO`: `novutienda-funciones@` y `fn-constructor-sitio@`, D-P5-2); firebase-tools lo reaplica en cada despliegue, así que el permiso de la cola no se pierde al desplegar.

La imagen del constructor se publica en un repositorio propio de Artifact Registry por el CI, tras Trivy, y se lanza solo por digest. Todo cambio de estos permisos lo revisa el agente `seguridad`.

### La guardia `SITIOS_PROHIBIDOS`

`scripts/reconstruir-sitio.sh` aborta si el sitio destino figura en `SITIOS_PROHIBIDOS` (el sitio del panel). Es la defensa principal contra el riesgo de Hosting: no se debilita ni se omite para que un build pase.

### Cómo volver atrás

1. Poner `CONSTRUCTOR_SITIO_MODO=github` en el Environment `staging` y re-desplegar.
2. Reactivar `reconstruir-sitio.yml`.
3. Lo publicado mientras tanto sale en la primera reconstrucción del camino de GitHub: los trabajos `pendiente` se conservan.
El workflow de GitHub y sus secretos se retiran solo tras 14 días de staging en verde (D3 de DR-CB).

### La alerta

- Un canal de correo del propietario (el correo no se guarda en el repositorio) y **una sola política con una sola condición** por registro (USD 0,10 al mes, D-P5-4), con un aviso por hora como máximo y cierre automático a 7 días.
- El filtro tiene dos ramas: (1) errores de Cloud Run con `jsonPayload.alerta="sitio"` (trabajo de más de 10 minutos o falla); (2) los registros del propio build (`resource.type="build"`, con la etiqueta del sitio) que muestren el texto de la guardia o un destino de Hosting distinto del sitio. Firebase Hosting no deja registros de auditoría en staging, por eso la segunda rama no mira Hosting.
- Es un aviso, no un freno: el freno es la guardia.
- Prueba real: forzar en P6 un trabajo de más de 10 minutos y comprobar que llega el correo. `gcloud logging write` usa el recurso `global` y no sirve para probar la rama de Cloud Run.
- Un latido (ausencia de datos sobre `temporizadorSitio`) sumaría otros USD 0,10 al mes; se propone y no se crea sin autorización. Costos y sus fuentes: `docs/produccion/alertas.md`.

### Prerrequisito de P9 (producción por cliente)

Antes del primer tag de producción con las funciones del constructor exportadas, hay que crear en producción la cuenta `fn-constructor-sitio`: si no existe, el despliegue falla al dar el invocador de la cola (`INVOCADORES_TAREA_SITIO`). También se crean allí `sitio-constructor` y sus permisos. La producción de cada cliente se revisa aparte del riesgo aceptado de staging.

### Verificación en N5 y riesgo residual

`fn-constructor-sitio` podría lanzar un build sin indicar cuenta; ese build correría como la cuenta por defecto (la de Compute reducida). Al aplicar N5 se envía un build sin `serviceAccount` con la identidad de `fn-constructor-sitio` y se espera PERMISSION_DENIED. Si no lo rechaza, el riesgo se acepta y se anota en `docs/arquitectura/decisiones.md`.

## Producción común (`ambiente=produccion-comun`, B3)

La producción común (multitenant, proyecto propio; `primer-tag.md`, «Producción común») tiene su propio camino de reconstrucción, igual al de `production` salvo lo que sigue. El modo `production` no cambia.

- **Entrada.** `ambiente` admite `staging`, `production` y `produccion-comun`.
- **Environment.** `produccion-comun-sitio`: solo `main`, sin revisores, con los secretos del sitio de la común (`primer-tag.md`, tabla de variables y secretos). El OIDC `sub` es el inmutable del repositorio más `:environment:produccion-comun-sitio`, y la cuenta del sitio de la común se ata a ese subject como en `production`.
- **Variables.** Las del repositorio con sufijo `_COMUN`. Sin `GCP_PROJECT_ID_COMUN`, el modo pendientes termina en verde con un aviso y sin leer secretos; un `workflow_dispatch` explícito falla.
- **Cron propio.** `11-59/15 * * * *`, desfasado de los de staging y de la dedicada. `elegir-ambiente` compara exactamente `github.event.schedule`.
- **Qué código compila.** El tag del despliegue `success` más reciente del Environment `produccion-comun` (lo registra `post-despliegue-comun`), resuelto a su commit, como en `production`. `workflow_run` se rechaza: es siempre staging.
- **Disparo de la plataforma.** La plataforma de la común envía `{"ref":"main","inputs":{"clave":"cola:pendientes","ambiente":"produccion-comun"}}`. Staging y la dedicada envían el cuerpo de siempre.
- **Concurrencia.** El grupo de `reconstruir` incluye el ambiente, de modo que la dedicada y la común no se bloquean entre sí.
