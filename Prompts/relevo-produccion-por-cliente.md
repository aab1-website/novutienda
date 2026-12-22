# Producción por cliente y sitio público: relevo

> **Tenant de referencia:** el que indica Andres al lanzar la sesión (variable `TENANT_ID` del repositorio).
> Su configuración declarativa vive en `tenants/<tenant>/` y sus datos en
> Firestore, bajo `tenants/{t}/…`. Es una instancia, no parte del diseño.
> Repositorio público: aquí no se escriben identificadores de proyectos, cuentas,
> teléfonos ni dominios. Se nombran por la variable o el lugar donde viven.

Eres la sesión que recibe el frente **producción por cliente y sitio público** de
NovuTienda. El objetivo es que el tenant de referencia funcione entero en su
producción dedicada: consola, sitio y catálogo para NovuChat.

Escribió este relevo la sesión saliente, el 20/12/2026 (actualizado el 22/12/2026), a pedido de Andres a
través de FinOps. Lo ya decidido no se rediscute.

Lee primero, en este orden:
1. `CLAUDE.md` entero y `ESTADO.md`.
2. `docs/produccion/dominios-de-tenant.md` y `docs/produccion/pase-a-staging.md`.
3. `docs/manual/07-catalogo-y-sitio.md`: qué necesita un producto para verse en la web.
4. `.github/workflows/reconstruir-sitio.yml`: así se publica el sitio.
5. `~/.claude/reclamos-abiertos.md`, sección NovuTienda.

## 0. Novedades del 21 y 22/12/2026 (léelas antes que el resto)

- **Orden de Andres del 22/12: «NO TENGAS NUEVOS FRENTES».** Solo se cierra lo que ya está abierto. Antes de aceptar un pedido de otra sesión que no sea de este frente, pide botón a Andres; sin botón, responde «rechazado: sin nuevos frentes».
- PR 343 (vite 8.3.7, crítica) y PR 342 (este relevo): fusionados el 20/12.
- PR 345: quitó de `.devsecops.yml` las 4 excepciones vencidas de picomatch. GitHub retiró ese aviso el 18/11 y ningún escáner lo reporta. Fusionado el 22/12.
- Registro único de vencimientos (lo consolida SeguridadGeneral): las filas de NovuTienda están en `~/CLAUDE_DESCARGAS/NOVUTIENDA_filas-registro-de-vencimientos_2026-12-22.yml`, fuera del repositorio.
  - Cifras oficiales leídas el 22/12: Scheduler da 3 tareas gratis por cuenta de facturación, no por proyecto. NovuTienda tiene 6, así que ya cuesta unos USD 0,30–0,60 al mes. Functions da 2 millones de solicitudes al mes por cuenta. reCAPTCHA da 10.000 evaluaciones al mes por organización; la consola usó 554 en 30 días.
  - Los presupuestos de facturación por proyecto vigilan el gasto.
- Certificados TLS del sitio y de la consola: Andres aprobó el 22/12 que los vigile el revisor común de SeguridadGeneral. El pedido quedó en cola en esa sesión, sin confirmar. Comprueba con `list_events` que se hizo y que las filas pasaron a «lectura».
- Se dio opinión a la sesión «Análisis del informe de 203 reclamos» sobre los ajustes A/B. El mensaje quedó en cola.

## 1. Estado real (20/12/2026)

Al nombrar un ambiente, di siempre cuál es: **staging**, **producción dedicada del
cliente** o **producción común**. Y di si hablas de la **consola** o del **sitio**.

### Verificado, con evidencia

- **El sitio del cliente está en producción dedicada, en su dominio propio y en `www`, con certificado.**
  - El dominio está en el Environment `production`, en la variable `PROD_URL`, y en Firestore, en `tenants/{t}.urlSitio`.
  - El sitio de Hosting se llama como el dominio.
  - El secreto `SITIOS_TENANT` está cargado en los Environments `production` y `produccion-sitio`.
  - **No quitar** de `dominios` las entradas `*.web.app` y `*.firebaseapp.com` del proyecto dedicado.
- **Publicar el sitio tarda unos 2 minutos.**
  - Medido el 18/12: clic en «Publicar el sitio» a las 22:18:02, sitio en vivo a las 22:20:01 (hora de La Paz).
  - Corrió el `workflow_dispatch` de `reconstruir-sitio.yml`.
  - El sitio deja la página en caché 300 segundos.
- **«Cargas que no se actualizan en el sitio» (FinOps, 18 y 19/12): no era una falla de publicación.**
  - La publicación funcionaba; desde el 16/12 no hubo logs de ERROR.
  - Causa: los 3 JBL Boombox 4 se crearon con la ficha en «Borrador». Solo se publica una ficha marcada «Visible en el sitio».
  - Andres decidió que lo corrigiera el encargado del cliente.
  - **Verificado el 20/12:** los 3 se ven en el catálogo de producción, cada uno con foto, precio y «Disponible». Sus páginas `/producto/jbl-boombox-4-{azul,camuflado,negro}` responden 200.
- **El refrigerador TCL 425 L aparece agotado, y es lo correcto.**
  - Su única unidad está en un depósito.
  - El sitio solo cuenta el stock de la ubicación «tienda» (decisión del 04/11/2026).
- **El catálogo para NovuChat funciona en producción.**
  - Prueba del 14/12 por WhatsApp Web: el asistente respondió la lista de televisores con los precios de la base, al tipo de cambio 12.
  - El servidor registró 200 en `/api/novuchat/v1/catalogo?mercado=BO`.
  - No se creó ningún pedido.
- **El horario del negocio ya está en producción:** «Lunes a sábado, de 6:00 a 18:00».
  - Está en `sitio/negocio`, en `publicado/negocio` y en el sitio en vivo desde el 03/12.
  - Si el asistente muestra otra cosa, el texto viene del lado de NovuChat.
- **Staging tiene stock de prueba (19/12):** las 48 piezas activas del tenant tienen 5 o más unidades en «tienda».
  - Se cargaron 27 piezas.
  - Las 5 que llevan serie usan series con prefijo `PRUEBA-`.
  - Se deshace con un ajuste negativo.
  - 20 de esas piezas no tienen costo, así que la utilidad de staging sale incompleta.
- **reCAPTCHA:** el sitio no lo carga a propósito (`paquetes/website/astro.config.ts`, `recaptcha: false`); el contacto va por WhatsApp.
  - El correo de Google «Almost there» sobre la clave del sitio se ignora.
  - La clave de la consola sí se usa.

### No verificado

- El texto de la ficha de los Boombox **AZUL** y **NEGRO** empieza con «JBL BOOMBOX 4 CAMUFLADO». Parece un texto copiado; lo corrige el encargado del cliente desde la consola (ver pendientes).
- Lo que se gastó en Cloud Scheduler y Functions no se pudo leer: la API de facturación devolvió 429. Lo estimado está en la sección 6.

### Fusionado frente a publicado

- `main` tiene todo hasta el PR 339 inclusive: el enlace de Inicio al sitio no elige el sitio por defecto. Ese PR se publicó en la v1.4.2.
- Desde entonces no se fusionó nada nuevo de este frente.

## 2. Pendientes, con dueño y fecha

| Pendiente | Dueño | Fecha |
|---|---|---|
| Corregir la descripción de los Boombox AZUL y NEGRO, que hoy dice «CAMUFLADO», y volver a publicar | Encargado del cliente, aviso por Andres | Sin fecha |
| Si se quiere vender el refrigerador TCL 425 L por la web, pasar su unidad a «tienda» | Encargado del cliente | Sin fecha |
| Dependabot: PR 334, 340 y 341 abiertos; se revisan, y se fusionan con el botón de Andres | Sesión entrante | Antes del próximo tag |
| Refactor: `sistema.ts` duplica `proyectoDeLaInstancia` | Sesión entrante | 31/01/2027 |
| Producción común multitenant: no existe la variable `GCP_PROJECT_ID_COMUN` ni su proyecto | Andres decide cuándo | Sin fecha |
| Guía B4, D3 y la actualización del Tablero de proyectos (necesita el «sí» de Andres) | Sesión entrante | Sin fecha |
| Renovar el token de reconstrucción del sitio y retirar la versión vieja de su secreto, con botón | Sesión entrante | Antes del 15/02/2027 |
| Ramas locales viejas sin fusionar: decidir si se borran (con botón) | Sesión entrante | Sin fecha |
| Confirmar que SeguridadGeneral agregó la lectura TLS y actualizó las filas de certificados | Sesión entrante | 29/12/2026 |

Detalle de las ramas locales viejas:
- `chore/verificar-comercial`: 1 commit propio, 223 atrás de `main`.
- `ci/migrar-secretos-constructor`: workflow temporal, ya retirado en otra rama.
- `chore/estandar-devsecops`: sin rama remota.

## 3. Decisiones que ya tomó Andres (sus palabras)

- Producción híbrida (09/12): los clientes nuevos van a la producción común; el tenant de referencia, a la suya; una producción dedicada solo a pedido.
- «Tengo la confirmación de [el encargado del cliente], pasa el sitio oficial al dominio [propio del cliente], más el www». Está hecho.
- «Valida con WhatsApp Web cuando se libere» y «Ya está libre». Está hecho: la prueba del 14/12.
- «Lo hace [el encargado del cliente]»: él corrige la visibilidad de los Boombox. Está hecho y verificado el 20/12.
- «Sí, las 27 (Recomendado)»: stock de prueba en staging. Está hecho.
- Un ítem mal cargado: «bórralo de la BD». Está hecho.
- Desde el 10/12 exige: «TIENES QUE VERIFICAR TODAS LAS FUNCIONALIDADES».
- Los datos bancarios los carga una persona y nunca viajan entre sesiones.

## 4. PR abiertos y trabajo sin versionar

- Este relevo se actualizó el 22/12 en la rama `docs/relevo-22-12`, en su propio PR.
- PR abiertos en el repositorio: solo los de Dependabot, el 334, el 340 y el 341.
- `git status` está limpio en el worktree de la sesión saliente.
- Los scripts temporales que se usaron para consultas y cargas se borraron después de usarlos.
- En el scratchpad quedan solo los JSON de entrada de la carga de staging, que no hacen falta.

## 5. Mensajes de otras sesiones sin responder

- No hay mensajes recibidos sin responder al 22/12.
- Quedaron en cola, sin confirmación de lectura:
  - a SeguridadGeneral: las filas de vencimientos (21 y 22/12) y la aprobación de la lectura TLS;
  - a FinOps: la respuesta sobre la renovación de sesión (20/12);
  - a «Análisis del informe de 203 reclamos»: la opinión sobre los ajustes (22/12).
- La respuesta sobre el horario a la sesión de NovuChat que mejora el chat del cliente quedó en cola el 19/12. No hay confirmación de que la haya leído.

## 6. Tareas programadas que pueden costar

**Cloud Scheduler, región us-east1.** Hay tres tareas en la producción dedicada y las mismas tres en staging:

| Tarea | Frecuencia | Para qué sirve |
|---|---|---|
| `temporizadorSitio` | Cada 5 minutos | Publicaciones del sitio que quedaron pendientes |
| `cotizacion` | 0 7,13,19 * * * (1 reintento) | Alerta del tipo de cambio |
| `limpiezaSubidas` | Cada 60 minutos | Borra las subidas abandonadas |

- Estimación: unas 8.640 invocaciones al mes por proyecto. Scheduler cuesta como máximo entre US$0,10 y US$0,30 al mes; las invocaciones caen dentro del cupo gratuito de Functions.
- **Dónde se apagan:** las crea `onSchedule` en `plataforma/funciones/servidor/index.ts` al desplegar Functions. Pausarlas en la consola de Cloud Scheduler dura solo hasta el próximo despliegue; para apagarlas del todo hay que quitar el `onSchedule` y desplegar.

**GitHub Actions.** No cuestan: el repositorio es público.

| Workflow | Frecuencia |
|---|---|
| `reconstruir-sitio.yml`, staging | `*/15` |
| `reconstruir-sitio.yml`, producción | `7-59/15` |
| `reconstruir-sitio.yml`, común | `11-59/15` (termina en verde mientras no exista la producción común) |
| `codeql.yml` | Semanal |
| `scorecard.yml` | Semanal |

Se apagan desactivando el workflow en la pestaña Actions o quitando su `schedule`.

## 7. Reclamos abiertos de Andres que tocan este frente

El índice está en `~/.claude/reclamos-abiertos.md`, sección NovuTienda, con 26 líneas. Los de este frente:

- **L1433:** verificar todas las funcionalidades.
- **L1396:** decir siempre en qué producción se trabaja.
- **L1403:** la activación lo tomó por sorpresa.
- **L1245, L856 y L722:** publicar tardaba o no actualizaba el sitio.
  - Hay evidencia para cerrarlos: publicar tarda unos 2 minutos (medido el 18/12) y los Boombox se publicaron el 20/12.
  - Los cierra Andres. Si él lo pide, se anotan con esa evidencia en la bitácora.

Los reclamos de NovuChat sobre el chat del cliente, del 18 al 20/12 son del frente NovuChat, no de este.

## Cómo trabajar

- Worktree y rama propios. Un PR por bloque contra `main`. Nunca `git add -A`.
- Se aprueba con la segunda cuenta (`GH_CONFIG_DIR` del proyecto) y se fusiona solo con el botón de Andres.
- Nunca `gh auth switch` ni `gcloud config set`. Con ADC, usar `GOOGLE_CLOUD_QUOTA_PROJECT`.
- Nada en producción sin el «sí» de Andres. Los tags y la aprobación de Environments los hace una persona.
- «Terminado» requiere una prueba real de punta a punta en la producción dedicada o por WhatsApp.
- Para el stock en staging, usar `scripts/stock-tenant.mjs` con `NOVUTIENDA_AMBIENTE=staging`.
  - Ese script no admite series. Para las piezas con serie, usar `ingresar` de Inventarios, con una serie por unidad.
