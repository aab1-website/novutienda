# Dominios de un tenant (ficha del operador)

La colección raíz `dominios/{host}` guarda el mapeo host -> tenant: `{ tenantId, creado, actualizado }`. Es dato del operador
(manifiesto `plataforma`): las reglas de Firestore la niegan a todo cliente (`allow read, write: if false`) y solo la escribe el
servidor. La lógica vive en `plataforma/operador/dominio.ts` y el script es `scripts/dominio-tenant.mjs`. El enrutador del coordinador lee
la tabla: el tenant de las rutas públicas sale del host (`x-forwarded-host`), y un host sin mapeo responde `404`. El host elige el tenant pero NO autentica: la función es pública y, en pedidos, la firma sigue siendo obligatoria. Un cambio de mapeo tarda hasta 60 s en verse por instancia. Hay un límite global por instancia (300/min) y por origen (60/min) para hosts fuera de caché.

## Paso A′ y compuerta de la firma de pedidos

- **Antes de desplegar**, mapear cada host que sirve el sitio del tenant: `<sitio>.web.app`, `<sitio>.firebaseapp.com` y el dominio propio (ejemplo: `tienda-a.test` para `tenant-a`). Sin el mapeo, `/api/cotizacion`, `/api/disponibilidad`, `/api/vista`, `/api/contacto` y `/api/novuchat/v1/pedidos/confirmar` dan `404`.
- **Alta y sitio:** cada alta suma una fila a `SITIOS_TENANT` (Environment `staging`; `reconstruccion-sitio.md`) con su sitio de Hosting y su `SITIO_NEGOCIO_<CLAVE>`, y el host del sitio (`<sitio>.web.app`, `<sitio>.firebaseapp.com`) debe estar mapeado antes de la primera reconstrucción: el humo de la reconstrucción llama a `/api/cotizacion`, que sin mapeo da `404`.
- **Compuerta de la firma de pedidos (reemplaza a D-B1; la impone el código):** cada tenant firma los pedidos de NovuChat con su clave (`tenants/{t}.firmaPedidos`): `derivada` (HKDF del secreto maestro con su id; todo tenant nuevo) o `heredada` / ausente (el propio maestro: los tenants anteriores, como el cliente de la producción dedicada). Un tenant derivado no comparte clave con nadie, así que una firma de la tienda A da 401 en el host de B y cualquier cantidad de tenants derivados puede tener host. El riesgo está solo en los heredados, que comparten el maestro: **mientras un tenant `heredada` con `inventarios` tenga host, ningún otro tenant del proyecto puede tener host**, y un destino `heredada` con `inventarios` no admite host si otro tenant ya tiene uno. `dominio-tenant.mjs` lo rechaza (también con `--verificar`; sin escape; la repite dentro de la transacción) y `alta-tenant.mjs` lo comprueba con el documento que va a escribir (también con `--verificar`). Lógica y mensajes: `plataforma/operador/firma-pedidos.ts`. Consecuencia práctica: en un proyecto con un tenant heredado con host (la producción dedicada de el cliente de la producción dedicada, o su par de staging) no se puede dar host a otros tenants; las tiendas nuevas van a la producción común, donde todo tenant nace derivado.
- **Alta:** un tenant nuevo se escribe con `firmaPedidos: 'derivada'`; uno existente conserva su valor (el alta nunca migra la clave de un tenant en uso) y conserva `urlSitio`. En la producción común (`alta-tenant.mjs --produccion-comun`, solo con `NOVUTIENDA_AMBIENTE=produccion`) se rechaza cualquier tenant que no sea derivado.
- **Clave de cada tienda para NovuChat:** `scripts/secreto-tenant.mjs` la deriva y la deja en Secret Manager del proyecto con permiso solo para la cuenta de NovuChat, sin mostrar nunca el valor (`--verificar` por defecto). Orden del alta: tienda, plan, clave, sitio, dominio, clave para NovuChat. Contrato en `docs/integracion-novuchat.md` §2.
- **URL del sitio (DC4):** `node scripts/sitios-tenant.mjs url-sitio --clave <c> --proyecto <id> [--aplicar]` escribe `tenants/{t}.urlSitio` con la URL de la entrada de `SITIOS_TENANT`; el catálogo de NovuChat arma `urlProducto` con ella (si falta, `SITIO_URL` solo cuando el proyecto tiene un único tenant; si no, `null`).
- **NovuChat** debe configurar `baseUrl` con el dominio del sitio del tenant, no con la URL de la función.
- **Riesgo R1:** la cabecera de host que llega tras Firebase Hosting no está confirmada en la documentación oficial; la verificación en staging está en `docs/produccion/pase-a-staging.md` (§11).

## Reglas

- El host va en minúsculas, sin esquema, puerto, ruta ni consulta; formato DNS (al menos dos etiquetas; no se aceptan IP).
- Un host pertenece a un solo tenant. Si ya es de otro, se rechaza salvo `--reasignar`.
- El tenant debe existir y estar `activo` o `suspendido`; uno en `baja` no admite dominios (la baja es terminal).
- Cada cambio queda auditado en el tenant afectado (`dominio.asignar`, `dominio.reasignar`, `dominio.eliminar`), sin el host (la entrada apunta a la colección `dominios`).

## Uso

Entorno como `alta-tenant`: `GOOGLE_CLOUD_PROJECT` igual a `--proyecto`, `NOVUTIENDA_AMBIENTE=staging|emulador` (producción solo
con `GCP_PROJECT_ID_PROD` y `--confirmar-produccion`, dentro de su pase). Sin bandera, o con `--verificar`, solo lee.

```
node scripts/dominio-tenant.mjs --host <host> --tenant <tenant> --proyecto <proyecto> --verificar
node scripts/dominio-tenant.mjs --host <host> --tenant <tenant> --proyecto <proyecto> --aplicar
node scripts/dominio-tenant.mjs --host <host> --tenant <otro> --proyecto <proyecto> --aplicar --reasignar
```

Antes de `--aplicar` se pide el «sí» de Andres (escribe en un servicio externo).

## Cómo se deshace

- Asignación: `--host <host> [--tenant <tenant>] --eliminar --aplicar` borra el mapeo (si se indica `--tenant`, debe ser el dueño).
- Reasignación: repetir con `--reasignar` hacia el tenant anterior.
- La auditoría no se borra: queda el rastro de cada movimiento.

## Registro de tokens de NovuChat

`plataforma/funciones/scripts/token-novuchat.mjs` aplica la misma guardia de entorno y, en `registrar`, rechaza un tenant que no
exista o no esté `activo`; la lectura del estado y la escritura van en una sola transacción. El tope de dos tokens activos se cuenta antes, fuera de ella: dos registros simultáneos podrían superarlo (riesgo aceptado: solo opera el operador). Desactivar y listar no exigen estado, para poder cerrar un token de un tenant suspendido.
