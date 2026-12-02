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

No se relaja la exigencia vaciando la variable ni quitando el job: configurar
staging es parte del pase a producción (ver `/pase-a-produccion`).

## Funciones del constructor del sitio

Antes del primer tag con las funciones del constructor exportadas, debe existir en
producción la cuenta `fn-constructor-sitio`: si no, el despliegue falla al dar el
invocador de la cola. Detalle en `docs/produccion/reconstruccion-sitio.md` (P9).

## Producción por cliente, fase 1: el Environment `production` es de un cliente

El Environment `production` es el de un solo cliente; las variables sin sufijo y
las `_PROD` apuntan a su proyecto. Un Environment por cliente queda para antes del
segundo cliente. El CI despliega panel, Functions, reglas y Storage; el sitio
público lo despliega `reconstruir-sitio.yml` con `ambiente=production`
(`reconstruccion-sitio.md`, sección «Producción»).

### Variables y secretos para el primer despliegue

`construir` no declara Environment: lo que lee debe ser **variable del
repositorio**. Lo demás va en el Environment `production`. Nunca valores en el
repositorio ni en los logs.

Variables del repositorio:

- `GCP_PROJECT_ID_PROD`: id del proyecto de producción del cliente.
- `VITE_FIREBASE_API_KEY_PROD`, `VITE_FIREBASE_APP_ID_PROD`, `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY_PROD`, `VITE_FIREBASE_STORAGE_BUCKET_PROD`: configuración web pública del panel de producción.
- `VITE_MEDIOS_BASE_URL_PROD`: el mismo valor que `MEDIOS_BASE_URL` de production (la CSP del panel lo exige).
- Ya existen: `APROBADORES_PROD`, `MODO` (A), `HEALTH_PATH`, `GCP_PROJECT_ID_STAGING`, `STAGING_URL`.
- Solo si la versión se crea con `release.yml` sin `RELEASE_TOKEN`: `WORKFLOW_PRODUCCION` = `ci-node-firebase.yml`. Un tag empujado por una persona no la necesita.

Variables del Environment `production`:

- `PROD_URL`: URL del sitio del tenant, la misma que `url` en `SITIOS_TENANT`. La usan el humo, `post-despliegue` y el parámetro `SITIO_URL` de Functions.
- `PANEL_URL`, `FIREBASE_SITE_PANEL`: URL e id del sitio de Hosting del panel.
- `FIREBASE_SITE_SITIO`: id del sitio del tenant, el mismo que `sitio` en `SITIOS_TENANT`. El CI solo aplica el target y no lo despliega.
- `FIREBASE_DEPLOY_ONLY` = `hosting:panel,functions,firestore,storage`. **Obligatoria**: la del repositorio vale `hosting,functions,firestore,storage` y la guardia de `desplegar-produccion` la rechaza.
- `FIREBASE_DEPLOY_FORCE` = `true`, como en staging: la función `eventos` declara reintentos y firebase-tools exige `--force` en modo no interactivo.
- `MEDIOS_BASE_URL`, `MEDIOS_BUCKET_PUBLICO`: punto 5.
- `RECAPTCHA_CLAVE_SITIO`: clave de sitio de App Check del sitio público.
- `APP_CHECK_EXIGIDO` = `true` (opcional: es el valor por defecto en production y cualquier otro falla).
- Opcionales: `FUNCIONES_SERVICE_ACCOUNT`, `PROXY_SALTOS` (por defecto 2), `TAG_FIRMADO_REQUERIDO`.
- **No cargar** en production: `SITIO_REPO_GITHUB`, `CONSTRUCTOR_SITIO_MODO=google`, `CONSTRUCTOR_SITIO_IMAGEN` ni `PLAN_PRUEBAS_HABILITADO`: el despliegue falla cerrado con cualquiera de ellas.

Secretos del Environment `production`:

- `GCP_SA_DEPLOY_PROD`: correo de la cuenta de despliegue de producción.
- `GCP_WIF_PROVIDER`: el proveedor WIF que confía en `environment:production` de este repositorio. El del repositorio es el de staging; si producción usa otro pool, este secreto lo pisa.
- `SITIOS_TENANT`: una fila `[{"clave","tenant","sitio","url"}]` del cliente.
- `SITIO_NEGOCIO_<CLAVE>`: textos del negocio de esa clave, en mayúsculas.
- `SITIO_RECONSTRUCCION_SECRETO`: el mismo valor que el secreto homónimo de Secret Manager del proyecto de producción.

### Orden del primer despliegue

1. Prerrequisitos en la nube, fuera de este flujo: sitios de Hosting del panel y del tenant creados, WIF y `GCP_SA_DEPLOY_PROD`, secretos de Secret Manager, `fn-constructor-sitio`, alta del tenant (punto 4), medios (punto 5) y los hosts del sitio mapeados (`dominios-de-tenant.md`).
2. Tag `vX.Y.Z`: `construir` (production compila solo el panel), aprobación del Environment, `desplegar-produccion`. En el **primer** tag, `post-despliegue` falla en el humo del sitio, porque el sitio del tenant aún no existe; el rollback del panel no tiene copia `previa` y no cambia nada. Es lo esperado solo en el primer tag.
3. `reconstruir-sitio.yml` sobre el tag, con `ambiente=production` y `clave=arranque:<clave>`, más la aprobación. Publica las reescrituras a la función `api` y una portada neutra.
4. Volver a correr el job `post-despliegue` del run del tag («Re-run failed jobs»). Con el arranque, el humo pasa y queda registrado el despliegue correcto.
5. Publicar el contenido desde el panel de producción y lanzar `reconstruir-sitio.yml` sobre el tag con `ambiente=production` y la `clave`. Compila con el contenido real, despliega, hace humo y certifica.

Si `post-despliegue` falla en un tag posterior, el rollback restaura solo el panel. El sitio se revierte por sitio, clonando `<sitio>:previa` sobre `<sitio>:live` (`reconstruccion-sitio.md`, «Rollback por sitio»).
