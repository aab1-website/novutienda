# Meta cerrada del bloque B3: despliegue de la producción común

Meta del PR de B3 (reglas de revisión: lo que no está aquí no bloquea este PR; solo bloquean regresiones frente a lo que está en vivo). Contexto: `docs/produccion/primer-tag.md`, «Despliegue de la común (B3)».

1. En un tag `v*` (o `workflow_dispatch` con `DESPLEGAR`), la común se despliega primero, con su Environment `produccion-comun` y su propia aprobación. La dedicada solo corre si `desplegar-produccion-comun` terminó en éxito, o si se saltó con `configurada == 'false'`.
2. Con `GCP_PROJECT_ID_COMUN` vacía: aviso `::warning::` y resumen «Producción común no configurada: se salta». La dedicada despliega igual que hoy y el run queda en verde.
3. La dedicada no cambia salvo dos agregados, `P_API_MAX_INSTANCES: '10'` y `PERFIL_PRODUCCION: dedicada`, más el `needs`/`if` del orden. Mismo Environment `production`, mismas variables y secretos, mismos pasos y en el mismo orden, mismo `post-despliegue` con Environment `production`.
4. `api.maxInstances` sale de `defineInt('API_MAX_INSTANCES', {default: 30})`. En producción la entrada es obligatoria: dedicada 10, común 30. Staging queda en 30.
5. `FIRMA_SOLO_DERIVADA=true` solo en la común, derivado de `PERFIL_PRODUCCION=comun` y nunca de una variable. Un tenant sin `firmaPedidos: 'derivada'` responde 503 `no_configurado` al confirmar y anular.
6. `reconstruir-sitio.yml` acepta `ambiente=produccion-comun` (Environment `produccion-comun-sitio`, sufijo `_COMUN`, compila el tag en vivo de `produccion-comun`) y suma un cron propio. Sin la común configurada termina en verde sin leer secretos. El modo `production` no cambia.
7. La plataforma de la común dispara la reconstrucción con `ambiente: produccion-comun`. Staging y la dedicada mandan el mismo cuerpo de siempre.
8. Pasan en verde: `actionlint`, `validar-manifiesto.py` (sin cambios en `.devsecops.yml`), `pnpm test`, `pnpm test:funciones`, `pruebas/fronteras`, `paridad-produccion.test.ts` y `produccion-comun.test.ts`. `pnpm zonas` muestra 0 cruces.
9. `primer-tag.md` corregido (la dedicada pasa a 10 explícito) y documentado el orden común → dedicada con el primer tag de la común.

## Fuera del repositorio (después de fusionar, uno por autorización de Andres)

Proyecto común y facturación; `armar-produccion.mjs --entorno produccion-comun --sufijo-repositorio _COMUN --perfil comun`; Environments `produccion-comun` (solo tags `v*`, con revisores y «Prevent self-review», con su propio `GCP_WIF_PROVIDER`) y `produccion-comun-sitio` (solo `main`); variables `_COMUN` con `GCP_PROJECT_ID_COMUN` en último lugar; dominio `constienda.novuchat.site`; secreto `GITHUB_DISPARO_SITIO` en la común.

## Riesgos declarados

- El primer tag con la común configurada la deja en rojo (humo del sitio); procedimiento en `primer-tag.md`.
- `estado-produccion-comun` falla, a propósito, si el Environment no tiene revisores, y eso detiene también a la dedicada.
- La paridad puede marcar el dominio propio como diferencia con staging; se explica en `EXPLICADAS` en un PR revisado por `seguridad`.
