# Cargar una lista de empaque (stock por el operador)

Para meter mercadería o corregir existencias de un tenant sin pasar por el panel: `scripts/stock-tenant.mjs`. Usa `ingresar` y
`ajustar` de Inventarios, así que deja movimientos, auditoría y eventos como cualquier operación del panel (actor `operador:<cuenta>`, rol `adm`).

## Entrada

Un JSON fuera del repositorio. `ingreso` suma mercadería a una ubicación; `ajuste` suma o resta (motivo obligatorio, `delta` entero distinto de cero, nunca en productos con serie).

```json
{ "operaciones": [
  { "tipo": "ingreso", "ubicacionId": "deposito-1", "referencia": "lista-2026-12-09", "lineas": [{ "productoId": "cable-usb", "cantidad": 40 }] },
  { "tipo": "ajuste", "motivo": "recuento de diciembre", "lineas": [{ "productoId": "cable-usb", "ubicacionId": "tienda", "delta": -2 }] }
] }
```

Se rechazan claves desconocidas, cantidades no enteras y productos con serie sin series (esos se cargan por el panel). `referencia` es solo para el informe y la identidad de la operación.

## Pasos

1. Simulacro (siempre primero; no escribe): `node scripts/stock-tenant.mjs <tenant> --proyecto <id> --entrada <json> --informe <ruta-fuera-del-repo>`.
   Hace el ensayo completo en memoria: si una operación falla (producto inexistente, stock negativo…), no se escribe ninguna. La consola muestra solo conteos; el detalle (ids, errores, líneas de ingreso sin costo vigente) va al informe 0600.
2. Revisar el informe. Un ingreso sin costo vigente (`costos/<producto>`) entra sin costo: cargar el costo antes si importa el valor del inventario.
3. Aplicar: el mismo comando con `--aplicar` (en producción, con las variables de entorno de la guardia y `--confirmar-produccion`; lo autoriza una persona).

## Repetir es seguro

Cada operación tiene id `opstock-<hash del contenido>`: volver a correr la misma entrada sale «ya aplicada» y no duplica. Con `--aplicar` hay una transacción por operación; si una falla, las siguientes no se ejecutan y el código de salida es 2. Dos operaciones idénticas en la misma entrada reciben sufijo y se aplican las dos.
