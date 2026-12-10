# Primer tag de producción: DAST sobre staging

El primer tag `vX.Y.Z` exige que el análisis dinámico (DAST, OWASP ZAP) haya
corrido contra un staging real. Requisitos antes de crearlo:

1. La variable de repositorio `GCP_PROJECT_ID_STAGING` (y `STAGING_URL`) debe
   estar definida. Con ella vacía, `dast-y-humo` se omite.
2. El job `exigir-dast-staging` de `.github/workflows/ci-node-firebase.yml`
   falla en cualquier push de tag `v*` si `GCP_PROJECT_ID_STAGING` está vacía:
   emite un `::error::` y escribe «DAST NO CORRIÓ» en el resumen del job.
   `desplegar-produccion` depende de ese job, así que no se despliega sin DAST.
3. Un merge a `main` previo debe haber desplegado a staging y pasado
   `dast-y-humo` en verde; el tag se crea sobre ese commit.

4. **Alta de cada tenant en producción**, antes del tag (ficha: `docs/produccion/alta-de-tenant.md`): `--verificar`, mostrar el diff,
   `--aplicar` con el «sí» de Andres y volver a `--verificar` hasta que diga que el documento coincide. Sin el documento `tenants/{t}`
   todas las acciones de módulo quedan rechazadas y las programadas no tienen a quién correr.

5. **Medios públicos en producción** (`docs/produccion/pase-a-staging.md` 9.5), antes del tag: crear `<proyecto>-medios` en `us-east1`, con acceso
   uniforme y sin versionado; lectura de `allUsers` solo con `roles/storage.legacyObjectReader` (nunca `objectViewer`: permite listar); `roles/storage.objectUser`
   de la cuenta de las funciones sobre ese bucket; cargar `MEDIOS_BASE_URL` y `MEDIOS_BUCKET_PUBLICO` en el Environment `production`. Sin ellas el despliegue falla a propósito.

6. **Quién puede crear la versión**: `.github/workflows/release.yml` falla en su primer paso, antes de crear tag o Release, si `github.actor` o
   `github.triggering_actor` no están en `vars.APROBADORES_PROD` (comparación exacta, lista separada por comas) o si esa variable está vacía.

7. **Paridad con staging en verde, antes de CUALQUIER tag** (el primero y todos los siguientes). Se corre en solo lectura:

   ```bash
   node scripts/paridad-produccion.mjs --proyecto "$GCP_PROJECT_ID_PROD" --staging "$GCP_PROJECT_ID_STAGING"
   ```

   Debe terminar con código 0 («Resultado: VERDE (0 diferencias que bloqueen)»). Compara el proyecto de producción con staging pieza
   por pieza (APIs, cuentas y roles, roles propios, `run.invoker` por función, tareas de Cloud Scheduler con horario, zona, URI,
   cuenta OIDC, plazo y reintentos, secretos, buckets, Hosting y sus versiones, Auth, App Check, Firestore, limpieza de imágenes, WIF) y las variables y secretos de GitHub con las listas de este documento, que son su
   fuente: si se agrega una variable o un secreto a «Variables y secretos para el primer despliegue», el script la exige sin otro
   cambio (respetar el formato de viñetas: nombres entre comillas invertidas al comienzo; «Opcionales:», «(opcional» y «Solo si»
   marcan opcionales; «**No cargar**:» marca prohibidas). Código 1: hay diferencias que bloquean, y las lista. Código 2: no pudo
   leer todo (un análisis incompleto nunca equivale a verde). Lo que no bloquea sale explicado (por ejemplo, lo que es solo del modo
   google del constructor). Una diferencia nueva que sea legítima se explica en `EXPLICADAS` de `scripts/produccion-estado.mjs`, con
   su porqué, en un PR revisado por `seguridad`; nunca se salta el paso.

   Para un cliente nuevo, `scripts/armar-produccion.mjs` crea lo que la paridad exige: simulacro por omisión (imprime cada paso, su
   comando y la huella del plan); `--aplicar --confirmar-produccion` pide confirmación por paso, o aplica exactamente el plan del
   simulacro con `--confirmar-plan <huella>` (si el plan cambió, no aplica nada). Cada aplicación requiere el «sí» de Andres. Se
   corre varias veces: lo que depende de un recurso recién creado (permisos sobre una cuenta o un bucket nuevos, la lectura pública
   de medios) aparece en la corrida siguiente; termina cuando el plan queda vacío. Nunca copia de staging un rol amplio (Editor,
   Owner, `serviceAccountUser` o `TokenCreator` de proyecto, `*.admin` no documentado) ni un acceso público distinto de la lectura
   de medios o la invocación de una función: esos salen como pasos manuales. Lo que exige a una persona (facturación,
   bucket por defecto de Storage, apps web y reCAPTCHA, el token del disparo, `SITIOS_TENANT` y los textos del negocio) sale como
   paso manual. Origen: el primer pase del primer cliente falló cinco veces (02-03/12/2026), una por cada pieza que staging tenía y
   nadie había anotado.

No se relaja la exigencia vaciando la variable ni quitando el job: configurar
staging es parte del pase a producción (ver `/pase-a-produccion`).

## Funciones del constructor del sitio

Antes del primer tag con las funciones del constructor exportadas, debe existir en
producción la cuenta `fn-constructor-sitio`: si no, el despliegue falla al dar el
invocador de la cola. Detalle en `docs/produccion/reconstruccion-sitio.md` (P9).

## Producción por cliente, fase 1: el Environment `production` es de un cliente

El Environment `production` es el de un solo cliente; las variables sin sufijo y
las `_PROD` apuntan a su proyecto. Un Environment por cliente queda para antes del
segundo cliente. Hay dos Environments de producción:

- `production` (revisores, solo tags `v*`): el CI despliega panel, Functions,
  reglas y Storage.
- `produccion-sitio` (rama `main`, sin revisores): `reconstruir-sitio.yml` con
  `ambiente=production` despliega el sitio público, automático como en staging,
  compilando el tag que está en vivo (`reconstruccion-sitio.md`, «Producción»).

### Variables y secretos para el primer despliegue

`construir` no declara Environment: lo que lee debe ser **variable del
repositorio**. Nunca valores en el repositorio ni en los logs.

Variables del repositorio (las leen `construir` y la reconstrucción):

- `GCP_PROJECT_ID_PROD`: id del proyecto de producción del cliente.
- `VITE_FIREBASE_API_KEY_PROD`, `VITE_FIREBASE_APP_ID_PROD`, `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY_PROD`, `VITE_FIREBASE_STORAGE_BUCKET_PROD`: configuración web pública de producción.
- `VITE_MEDIOS_BASE_URL_PROD`: el mismo valor que `MEDIOS_BASE_URL` de production (la CSP del panel lo exige).
- Ya existen: `APROBADORES_PROD`, `MODO` (A), `HEALTH_PATH`, `GCP_PROJECT_ID_STAGING`, `STAGING_URL`.
- Solo si la versión se crea con `release.yml` sin `RELEASE_TOKEN`: `WORKFLOW_PRODUCCION` = `ci-node-firebase.yml`. Un tag empujado por una persona no la necesita.

**Environment `production`** (`desplegar-produccion`; OIDC `sub` = `repo:aab1-website@331311319/novutienda@1434940083:environment:production`).

Variables:

- `PROD_URL`: URL del sitio del tenant, la misma que `url` en `SITIOS_TENANT`. La usan el humo, `post-despliegue` y el parámetro `SITIO_URL` de Functions.
- `PANEL_URL`, `FIREBASE_SITE_PANEL`: URL e id del sitio de Hosting del panel.
- `FIREBASE_SITE_SITIO`: id del sitio del tenant, el mismo que `sitio` en `SITIOS_TENANT`. El CI solo aplica el target y no lo despliega.
- `FIREBASE_DEPLOY_ONLY` = `hosting:panel,functions,firestore,storage`. **Obligatoria**: la del repositorio vale `hosting,functions,firestore,storage` y la guardia de `desplegar-produccion` la rechaza.
- `FIREBASE_DEPLOY_FORCE` = `true`, como en staging: la función `eventos` declara reintentos y firebase-tools exige `--force` en modo no interactivo.
- `MEDIOS_BASE_URL`, `MEDIOS_BUCKET_PUBLICO`: punto 5.
- `RECAPTCHA_CLAVE_SITIO`: clave de sitio de App Check del sitio público.
- `SITIO_REPO_GITHUB` = `aab1-website/novutienda`: habilita el disparo de la plataforma de producción (llega como `GITHUB_REPO_SITIO`, y el dispatch lleva `ambiente: production`). Requiere el secreto `GITHUB_DISPARO_SITIO` en Secret Manager del proyecto de producción. Ese token es un **PAT de grano fino** limitado a este repositorio y con **un solo permiso, «Actions: escritura»** (`actions:write`; GitHub agrega por su cuenta «Metadata: lectura»). Sin `contents` ni ningún otro permiso, y con vencimiento (`pase-a-staging.md` 7.1). Si se filtra, solo permite lanzar workflows. Sin ella, la reconstrucción de producción queda solo con el sondeo (hasta 15 minutos más).
- `APP_CHECK_EXIGIDO` = `true` (opcional: es el valor por defecto en production y cualquier otro falla).
- Opcionales: `FUNCIONES_SERVICE_ACCOUNT`, `PROXY_SALTOS` (por defecto 2), `TAG_FIRMADO_REQUERIDO`.
- **No cargar**: `CONSTRUCTOR_SITIO_MODO=google`, `CONSTRUCTOR_SITIO_IMAGEN`, `CONSTRUCTOR_SITIO_APP_ENV` ni `PLAN_PRUEBAS_HABILITADO`. El despliegue falla cerrado con cualquiera de ellas.

Secretos:

- `GCP_SA_DEPLOY_PROD`: correo de la cuenta de despliegue de producción.
- `GCP_WIF_PROVIDER`: el proveedor WIF del proyecto de producción. El del repositorio es el de staging y este secreto lo pisa.
- `SITIOS_TENANT`: la misma fila que en `produccion-sitio`. Aquí la usa la guardia que impide que el panel sea el sitio de un tenant.

**Environment `produccion-sitio`** (`sondear` y `reconstruir` con `ambiente=production`; OIDC `sub` = `repo:aab1-website@331311319/novutienda@1434940083:environment:produccion-sitio`). Política de ramas: solo `main`, sin revisores. Solo lo del sitio.

Variables:

- `FIREBASE_SITE_PANEL`: el mismo id del panel; es la guardia que impide desplegar sobre él.
- `MEDIOS_BASE_URL`: la misma que en `production`.

Secretos:

- `GCP_SA_SITIO_PROD`: correo de la cuenta nueva del sitio, con solo `roles/firebasehosting.admin`.
- `GCP_WIF_PROVIDER`: el mismo proveedor de producción.
- `SITIOS_TENANT`: una fila `[{"clave","tenant","sitio","url"}]` del cliente.
- `SITIO_NEGOCIO_<CLAVE>`: textos del negocio de esa clave, en mayúsculas.
- `SITIO_RECONSTRUCCION_SECRETO`: el mismo valor que el secreto homónimo de Secret Manager del proyecto de producción.

Atar cada cuenta a su Environment con `roles/iam.workloadIdentityUser` para `principal://iam.googleapis.com/projects/<número>/locations/global/workloadIdentityPools/<pool>/subject/<sub>`, con el `sub` **inmutable** de arriba. Con el formato `repo:aab1-website/novutienda:…`, sin los ids, no coincide. Detalle en `reconstruccion-sitio.md`, «Identidad federada por Environment».

**Orden del WIF (antes del tag).**

1. Agregar a cada cuenta el binding por su subject:
   - `GCP_SA_DEPLOY_PROD` con `…:environment:production`;
   - `GCP_SA_SITIO_PROD` con `…:environment:produccion-sitio`.
2. **Quitar** el binding por `principalSet://…/attribute.repository/aab1-website/novutienda` de esas cuentas, si existe. El binding por subject **reemplaza** al `principalSet`; no se suma. Con el `principalSet` vigente, cualquier job del repositorio (un PR, `previsualizar`, staging) podría seguir suplantando la cuenta de producción.
3. Verificar con `gcloud iam service-accounts get-iam-policy` que cada cuenta tiene solo su `principal://…/subject/…` como `workloadIdentityUser`.

Todo esto se hace **antes de crear el tag**. El único job de producción que autentica en la nube es `desplegar-produccion`, y declara `environment: production`. El humo y el rollback del panel corren dentro de ese job, y `post-despliegue` ya no autentica: solo registra el resultado. En `reconstruir-sitio.yml`, el único job que autentica es `reconstruir`, con `environment: produccion-sitio` en production.

### Orden del primer despliegue

1. Prerrequisitos en la nube, fuera de este flujo: los sitios de Hosting del panel y del tenant creados; WIF con `GCP_SA_DEPLOY_PROD` y `GCP_SA_SITIO_PROD` atadas a su Environment; los secretos de Secret Manager; `fn-constructor-sitio`; el alta del tenant (punto 4); los medios (punto 5); los hosts del sitio mapeados (`dominios-de-tenant.md`).
2. Tag `vX.Y.Z`: `construir` (production compila solo el panel), aprobación del Environment `production` y `desplegar-produccion` (despliegue, humo y, si el humo falla, rollback del panel). En el **primer** tag el humo del sitio falla, porque el sitio del tenant aún no existe: `desplegar-produccion` termina en rojo y `post-despliegue` registra el fallo. El rollback del panel no tiene copia `previa` y no cambia nada. Es lo esperado solo en el primer tag.
3. `reconstruir-sitio.yml` desde `main`, con `ambiente=production` y `clave=arranque:<clave>`, sin aprobación. Como production aún no tiene un despliegue `success`, el arranque, y solo él, usa el tag del último despliegue terminado. Exige 404 en `<sitio>.web.app` y en la URL del tenant, y cero versiones en Hosting. Publica las reescrituras a la función `api` y una portada neutra.
4. Volver a correr los jobs fallidos del run del tag («Re-run failed jobs»). Se repite `desplegar-produccion` con una aprobación nueva del Environment: vuelve a desplegar el mismo tag, el humo pasa y `post-despliegue` registra el despliegue correcto.
5. Publicar el contenido desde el panel de producción. Desde ahí es automático: el disparo de la plataforma (o el sondeo cada 15 minutos) reconstruye el sitio con el código del tag en vivo, lo despliega, hace humo y certifica.

Si `post-despliegue` falla en un tag posterior, el rollback restaura solo el panel. El sitio se revierte por sitio, clonando `<sitio>:previa` sobre `<sitio>:live` (`reconstruccion-sitio.md`, «Rollback por sitio»). Tras un tag nuevo, el sitio pasa a compilarse con ese tag en la siguiente reconstrucción (publicación o la diaria de las 07:00).

## Producción común (multitenant): scripts y variables por Environment

Plan: `NOVUTIENDA_plan-produccion-hibrida_2026-12-09` (decisiones D1 a D7 de Andres). Los clientes nuevos van a **una producción común** en un proyecto
propio (nombre propuesto: `novutienda-prod`, siempre `us-east1`; **este documento no lo crea**: lo crea una persona y vincula la facturación). El primer cliente
conserva su producción dedicada y **nada de lo anterior en este documento cambia para ella**, salvo que su job fija `API_MAX_INSTANCES=10` de forma explícita (B3, sección «Despliegue de la común (B3)»): los scripts, con sus valores por omisión, hacen exactamente lo mismo.

### Scripts: `--entorno`, `--perfil` y lo que suman

`paridad-produccion.mjs` (solo lectura) y `armar-produccion.mjs` (simulacro por omisión) aceptan, además de lo ya descrito:

- `--entorno <nombre>`: Environment de GitHub de esta producción (por omisión `production`). El del sitio es `--entorno-sitio <nombre>` (por omisión `produccion-sitio` para `production`, `<entorno>-sitio` para otro). Con otro nombre, el WIF se ata al subject de **ese** Environment.
- `--sufijo-repositorio <_SUFIJO>` (por omisión `_PROD`): sufijo de las variables **del repositorio** de esta producción, para no pisar las de la producción dedicada del primer cliente (`GCP_PROJECT_ID_PROD` pasa a `GCP_PROJECT_ID<sufijo>`, `VITE_*_PROD` a `VITE_*<sufijo>`). Las variables y secretos de cada Environment conservan sus nombres: son del Environment.
- `--perfil dedicada|comun` (por omisión `dedicada`, sin cambios). `comun` suma las comprobaciones siguientes y solo entonces lee las APIs de respaldos, presupuestos y Monitoring:
  - Firestore con recuperación a un momento dado (PITR) de **7 días** y un respaldo programado **diario con retención de 14 días** (D6).
  - Un presupuesto del proyecto con avisos al **50, 90 y 100 %**. El monto lo da Andres con `--presupuesto <monto> [--moneda <ISO>]` (por omisión USD); el script nunca lo inventa y, sin monto, el paso queda manual.
  - Las políticas de `docs/produccion/alertas.md` (registro y latido de la cotización, habilitadas y con canal).
  - App Check en modo **exigido** en Firestore y Storage, y `APP_CHECK_EXIGIDO=true` en el Environment (Functions).
  - Las APIs `billingbudgets`, `monitoring` y `firebaseappcheck`.

Con `--aplicar --confirmar-produccion --confirmar-plan <huella>`, `armar-produccion.mjs` aplica PITR, el respaldo diario, el presupuesto (solo con monto) y App Check exigido (solo si ya hay una app web con reCAPTCHA registrada; exigirlo antes dejaría fuera al panel y al sitio). Las políticas de alerta y todo lo que ya exista con otra configuración (respaldos, presupuesto) salen como pasos manuales: nunca se pisan. Ejemplo (simulacro, no escribe):

```bash
node scripts/armar-produccion.mjs --proyecto novutienda-prod --staging "$GCP_PROJECT_ID_STAGING" \
  --entorno produccion-comun --sufijo-repositorio _COMUN --perfil comun --presupuesto <monto> \
  --sitio-panel <id-del-panel> --sitio <id-del-sitio-por-omision>
```

### Capacidad (D7)

La función `api` (HTTP público de todas las tiendas) toma su tope de instancias del parámetro `API_MAX_INSTANCES`, declarado con `defineInt` (por omisión 30). El parámetro llega al dotenv que escribe `preparar-despliegue-firebase.sh`; una variable de entorno suelta del job no llega al descubrimiento de funciones de firebase-tools, por eso no se usa. El workflow lo fija en cada producción y es obligatorio allí: dedicada 10, común 30; staging queda en 30 por omisión. El resto de las funciones conserva el tope global (10). El límite de tasa de los callables del panel es por tienda (`…:${tenantId}…`); el de los endpoints públicos (contacto, vista, disponibilidad, NovuChat) es por origen y, en algunos casos, global de la instancia, **no por tienda**: queda anotado para decidir si se rediseña.

### Variables y secretos de la producción común

Los nombres son los mismos que los de «Variables y secretos para el primer despliegue»; cambia dónde se cargan:

| Dónde | Qué |
|---|---|
| Environment de la común (`--entorno`, p. ej. `produccion-comun`) | Lo mismo que el Environment `production`: `PROD_URL`, `PANEL_URL`, `FIREBASE_SITE_PANEL`, `FIREBASE_SITE_SITIO`, `FIREBASE_DEPLOY_ONLY`, `FIREBASE_DEPLOY_FORCE`, `MEDIOS_BASE_URL`, `MEDIOS_BUCKET_PUBLICO`, `RECAPTCHA_CLAVE_SITIO`, `SITIO_REPO_GITHUB`, **`APP_CHECK_EXIGIDO=true` (obligatoria en la común)**; secretos `GCP_SA_DEPLOY_PROD`, `GCP_WIF_PROVIDER` y `SITIOS_TENANT` |
| Environment del sitio de la común (`<entorno>-sitio`) | Lo mismo que `produccion-sitio`: `FIREBASE_SITE_PANEL`, `MEDIOS_BASE_URL`; secretos `GCP_SA_SITIO_PROD`, `GCP_WIF_PROVIDER`, `SITIOS_TENANT`, `SITIO_NEGOCIO_<CLAVE>` y `SITIO_RECONSTRUCCION_SECRETO` |
| Repositorio, con el sufijo elegido (p. ej. `_COMUN`) | `GCP_PROJECT_ID<sufijo>`, `VITE_FIREBASE_API_KEY<sufijo>`, `VITE_FIREBASE_APP_ID<sufijo>`, `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY<sufijo>`, `VITE_FIREBASE_STORAGE_BUCKET<sufijo>`, `VITE_MEDIOS_BASE_URL<sufijo>` |

Que los workflows lean esos nombres y ese Environment lo hace el bloque B3 (hecho; ver la sección siguiente). La aprobación del Environment nuevo la exige el propio workflow.

## Despliegue de la común (B3)

La meta cerrada de este bloque está en `docs/produccion/meta-b3.md`.

**Orden y salto.** En un tag `v*` (o `workflow_dispatch` con `DESPLEGAR`), la común se despliega primero, con su Environment `produccion-comun` y su propia aprobación. La dedicada corre después y solo si la común terminó en éxito, o si se saltó porque no está configurada. Si la común se saltó por cualquier otro motivo, la dedicada no corre: el orden falla cerrado.

**Interruptor.** La variable de repositorio `GCP_PROJECT_ID_COMUN` decide. Vacía, el job `estado-produccion-comun` emite un aviso, escribe «Producción común no configurada: se salta» en el resumen y la dedicada despliega como hasta ahora, con el run en verde. Debe cargarse en último lugar, cuando todo lo demás de la común ya existe.

**Guardia de revisores.** Con `GCP_PROJECT_ID_COMUN` cargada, `estado-produccion-comun` consulta el Environment `produccion-comun` y falla si no existe, si no tiene revisores obligatorios con «Prevent self-review» o si no restringe los refs que despliegan (regla de tags `v[0-9]*.[0-9]*.[0-9]*`), igual que `production`. El Environment debe tener además su propio secreto `GCP_WIF_PROVIDER`: si falta, el job usaría el del repositorio y la autenticación fallaría (falla cerrado, pero confunde el diagnóstico). GitHub crea un Environment sin protección al primer uso; esta guardia impide que la común se despliegue sin aprobación. Consecuencia buscada: mientras falte esa protección, tampoco corre la dedicada.

**Perfil y firma.** Cada producción declara `PERFIL_PRODUCCION` (`dedicada` o `comun`) en su job; en staging no existe. Del perfil se derivan, nunca de una variable suelta, `FIRMA_SOLO_DERIVADA` y el ambiente del disparo del sitio. Solo la común exige `FIRMA_SOLO_DERIVADA=true`: un tenant sin `firmaPedidos: 'derivada'` recibe `503 no_configurado` al confirmar o anular pedidos de NovuChat. La dedicada y staging no cambian.

**Sitio de la común.** `reconstruir-sitio.yml` acepta `ambiente=produccion-comun` (Environment `produccion-comun-sitio`, variables con sufijo `_COMUN`), compila el tag en vivo del Environment `produccion-comun` y tiene su propio cron. Sin la común configurada termina en verde sin leer secretos. La plataforma de la común dispara con ese ambiente. Detalle en `reconstruccion-sitio.md`.

**Primer tag con la común configurada.** La común queda en rojo en ese tag: el humo del sitio falla porque el sitio aún no existe (igual que en «Orden del primer despliegue», paso 2), y la dedicada no corre ese tag. Procedimiento:

1. `workflow_dispatch` con el tag que ya está en vivo en la dedicada.
2. Arranque del sitio con `reconstruir-sitio.yml`, `ambiente=produccion-comun`.
3. «Re-run failed jobs»: la común pasa y la dedicada vuelve a desplegar la misma versión.

**Dominio propio.** El panel de la común se publica en `constienda.novuchat.site`. Ese dominio se agrega a los dominios autorizados de Auth, a los dominios de la clave reCAPTCHA Enterprise del panel y, si existen, a las restricciones por referrer de la clave de API. `PANEL_URL` pasa a ese dominio solo con el certificado activo; mientras tanto queda la URL `web.app` del panel. Si la paridad lo marca como diferencia con staging, se explica en `EXPLICADAS` en un PR revisado por `seguridad`.
