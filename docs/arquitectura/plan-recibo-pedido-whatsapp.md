# Plan: recibo por cada pedido de WhatsApp confirmado

## Decisiones de Andres (28/12/2026, con botón)

1. El recibo cuenta como venta de WhatsApp: figura en ventas y reportes, no se suma a la caja de ningún vendedor y no exige turno abierto.
2. Quien confirma en NovuChat elige la forma de pago (QR, transferencia o efectivo).
3. Si hay una venta de caja reciente con los mismos productos, NovuChat pregunta si es la misma compra; si lo es, el pedido se une a ese recibo.
4. El recibo lleva el precio del pedido; si difiere más de 20 % del de lista, una persona debe aceptarlo. La sección F queda resuelta así.

**Resumen:** es viable sin rutas, colecciones, índices ni reglas nuevas, y sin cruces en `deuda.json`. Queda una sola decisión de Andres: la regla de precio (F).

**Alcance.** Entra: venta y recibo «WhatsApp», unión con un recibo de caja y anulación. No entra: recibos retroactivos, reserva, envío automático del recibo ni anulación parcial.

Leí el código, pero no ejecuté pruebas. `pnpm zonas` da hoy 0 cruces y 0 archivos sin zona. Las fichas del registro (`novutienda.md`, `novuchat.md`) solo las busqué por palabras; ahí no vi otro módulo que haga esto.

## A. Contrato con NovuChat (v1, aditivo)

**Sin cambios:** rutas, firma, ventana de 5 minutos y host.

### Confirmar: `POST /api/novuchat/v1/pedidos/confirmar`

```
{ pedidoId, items:[{productoId,cantidad}], confirmadoEn, nota?,
  venta?: {
    formaPago: "qr"|"transferencia"|"efectivo",
    moneda: "BOB"|"ARS",
    precios: [{productoId, precioCentavos}],   // mismos productos que items, uno por producto, entero > 0
    totalCentavos,                              // = Σ cantidad × precio; si no, 400
    cliente?: {nombre?, celular?},
    preciosAceptados?: true,
    parecidas?: {unirA: ventaId} | {ninguna: true, vistasHasta: ISO 8601 UTC}
  } }
```

- Claves exactas en todos los niveles.
- `items` no cambia de forma. Con `venta`, no admite productos repetidos.
- **Sin `venta` (NovuChat viejo):** mismo comportamiento y misma respuesta que hoy, sin recibo.
- La moneda debe ser la de venta de un mercado declarado; si no, 400 `moneda-no-admitida`.
- Celular sin nombre: el cliente figura como «Cliente de WhatsApp».
- `cliente.nombre`: 1 a 80 caracteres. `cliente.celular`: solo dígitos, 8 a 15, con o sin código de país; se guarda como llega.
- `mismoTelefono` compara solo dígitos, tras quitar 591 (si quedan 8), 549 o 54 (si quedan 10). Solo sirve para ordenar y mostrar; nunca une por sí solo.
- El total es solo de productos: el envío no está incluido y el recibo no lo muestra. Tampoco se compara con el monto cobrado por QR.

**La consulta de la venta parecida va dentro de confirmar, no en otro endpoint.** Así no se puede omitir y no hay una ruta firmada nueva.

1. Si `nc-<pedidoId>` ya existe, responde `repetida` sin buscar parecidas.
2. Si no existe, busca parecidas antes de la transacción, porque las transacciones no admiten consultas.
3. Si hay candidatas, responde 409 con `vistasHasta` (hora del servidor tomada antes de buscar) y no escribe nada. Esto va ANTES de revisar precio y stock.
4. NovuChat pregunta y repite la llamada con `unirA` o con `ninguna` y el mismo `vistasHasta`.
5. Con `ninguna`, solo se vuelve a preguntar por ventas posteriores a `vistasHasta`. Un valor futuro se rechaza con 400.
6. Con `unirA` no se revisan precio ni stock, y `formaPago`, `precios` y `cliente` se ignoran: valen los del recibo de caja. La venta elegida sí debe cumplir el criterio de parecida.

**Criterio de parecida:**
- Venta de caja confirmada en los últimos 7 días, sin pedido unido.
- Contiene todos los productos del pedido en cantidad igual o mayor, sumando almacenes. La moneda no importa.
- Se leen las 500 ventas más recientes como máximo.
- Orden: mismo teléfono, coincidencia exacta, más reciente. Se devuelven hasta 3.

### Respuestas

| Estado | Cuerpo |
|---|---|
| 200 | `{ok, operacionId, repetida, recibo:{numero, ventaId, unido, formaPago, moneda, totalCentavos}\|null, motivoSinRecibo?}`; las dos últimas claves solo si llegó `venta` |
| 409 `venta-parecida` | `{ok:false, error, vistasHasta, totalParecidas, parecidas:[{ventaId, numero, fecha, moneda, totalCentavos, exacta, mismoTelefono, items:[{productoId, nombre, cantidad}], totalItems}]}` |
| 409 `precio-fuera-de-rango` | `{ok:false, error, lineas:[{productoId, enviadoCentavos, listaCentavos\|null}]}` |
| 409 `venta-no-unible` | `motivo`: `inexistente`, `anulada`, `ya-unida`, `no-coincide` |
| 503 `sin_cotizacion` | No escribe nada; se reintenta |
| Resto | 400, 401, `stock-insuficiente` y `pedido-anulado`, igual que hoy |

- En `parecidas`, 10 ítems por candidata y nombres de 80 caracteres: NovuChat lee solo 16 KB de un 409 (`confirmarExterno.ts:82`). Nunca viajan nombre ni teléfono del cliente.
- `totalParecidas` cuenta todas las candidatas, aunque solo viajen 3: la pantalla debe decir si hay más.
- `recibo` trae siempre lo REGISTRADO, también con `repetida: true` y en pedidos unidos. En un recibo de caja unido, `formaPago` puede ser además `credito` o `mixto`.
- `motivoSinRecibo`: `modulo-apagado` (POS apagado), `configuracion-no-soportada` (comercio que exige eventos v2, `contexto.ts:51`) o `confirmado-sin-venta` (ya estaba confirmado por un NovuChat viejo). En los dos primeros descuenta stock como hoy.
- POS arrastra Recibos (`pos/manifiesto.ts:71`), así que basta comprobar POS.

### Anular
El cuerpo no cambia. El 200 agrega `recibo:{numero, unido}` si lo hay. NovuChat hoy descarta el cuerpo del 200 (`confirmarExterno.ts:305`), así que no lo afecta.

### Invariante e idempotencia
- Confirmar siempre exige `items` y `confirmadoEn`, y rechaza `anuladoEn` y `tenantId`. Un cuerpo firmado sigue sin servir en la otra ruta.
- La clave es `pedidoId`; un reintento devuelve el primer resultado aunque cambien pago o precios.
- **Defecto actual por corregir:** se guarda la huella solo de las líneas que controlan stock (`puerto.ts:241`), pero se compara con todas (`pedido.ts:76`). Por lectura, reintentar un pedido con un producto sin control de stock daría 409.

### Orden de despliegue
1. NovuTienda en staging y luego en las dos producciones. Probar con un cuerpo viejo.
2. NovuChat con una bandera por comercio, apagada, `config/pedidos.ventaANovuTienda === true`, como `notaANovuTienda` (`confirmarExterno.ts:140`).
3. Encender comercio por comercio.

Para volver atrás, se apaga primero la bandera.

## B. Ubicación

| Pieza | Zona |
|---|---|
| Venta de WhatsApp, número, criterio de parecida, unión, anulación | `modulo:pos` |
| Cuerpo firmado, stock y definición de `PuertoVentaPedido` | `modulo:inventarios` |
| Adaptador del puerto | `coordinador` |
| Paso del puerto al manejador | `conector:novuchat` |
| Campos opcionales de los eventos | `nucleo` |
| Rótulo en el comprobante | `modulo:recibos` |

- **Sin cruces:** Inventarios define el puerto y nunca importa POS; el conector lo recibe del `Entorno`.
- **Número:** lo asigna POS, con la misma serie y contador de la caja (`venta.ts:235`). Una serie propia agregaría configuración sin beneficio.
- **Atomicidad:** una transacción. Primero todas las lecturas (operación, stock, precios, cotización, contador); después stock, contador, venta, evento y auditoría.
- **`ventaId`:** UUID determinista derivado de `pedidoId`, calculado en el adaptador. Los callables exigen UUID.
- **Sin turno:** `turnoId`, `cajaId` y `cajeroUid` valen `whatsapp`, más `origen:'whatsapp'` y `pedidoId`. Los lectores exigen texto en esos campos (`lectura.ts`, `leerVenta`) y ningún turno real usa ese id, así que no entra en arqueos.
- **Unión:** crea `nc-<pedidoId>` sin líneas ni movimientos, con referencia a la venta; la venta de caja recibe `pedidoUnido`. Una venta admite un solo pedido.

## C. Precio

El servidor calcula el precio de lista en el mercado de la moneda del pedido. No sirve `valorLista`, que usa siempre el primer mercado (`valor-lista.ts:94`).

- **Diferencia de hasta 20 % por línea:** el recibo lleva el precio del pedido. La venta guarda también el de lista y la auditoría anota la diferencia.
- **Más de 20 %, o sin precio de lista:** 409 `precio-fuera-de-rango`. NovuChat muestra ambos precios y la persona acepta (`preciosAceptados`), lo que queda auditado.

## D. Anulación

- **Pedido con recibo propio:** en una transacción devuelve stock (`nc-anula-`), marca la venta anulada, crea `anulaciones/{ventaId}` y emite `venta.anulada`. Recibos ya lo marca ANULADO. No exige turno ni toca caja.
- **Pedido unido:** crea `nc-anula-` sin líneas y quita `pedidoUnido`. No devuelve stock ni anula la venta.
- **Si se anula la venta de caja unida:** sigue el camino normal y devuelve su stock una vez.
- **Desde el panel:** solicitar o aprobar la anulación de una venta de WhatsApp se rechaza con `anulacion-en-novuchat`.
- **Obligatorio:** `consumirVentaAnulada` busca `venta-<id>` (`pedido.ts:209`) y fallaría. Con `pedidoId` debe usar la referencia del pedido, que ya figura revertida.

## E. Pasos

Un PR en NovuTienda, con commits por zona y en este orden.

1. **`nucleo`**: `venta-confirmada.v1/v2.ts` y `venta-anulada.v1/v2.ts` aceptan `origen?` y `pedidoId?`. Hoy se rechaza toda clave desconocida (`esquema.ts:54`). *Pruebas:* eventos viejos válidos; `origen` desconocido, rechazado.
2. **`modulo:pos`**: `venta-whatsapp.ts` nuevo; `tipos.ts`, `anulacion.ts`, `errores.ts`, `index.ts`.
   - `resumen-periodo.ts`: `cobradoPorMedio` queda solo para caja y se agrega un bloque `whatsapp` por moneda. Hoy sumaría todo (`:228`).
   - `reportes.ts`: el reporte por medio separa WhatsApp; sin esas ventas, el CSV sale idéntico.
   - `respaldo.ts` y `llamadas/pos.ts`: rótulo y costo por operación.
   - *Pruebas:* `pruebas/pos/venta-whatsapp.test.ts` (número correlativo, sin turno, totales del turno intactos, BOB y ARS, series, criterio de parecida, unión doble) y resumen.
3. **`modulo:inventarios`**: `pedido.ts` (cuerpo, puerto, unión, huella; aceptar también la huella vieja), `puerto.ts`, `aplicar.ts`, `index.ts`. En `reportes.ts` y `llamadas/inventarios.ts`, un pedido con venta cuenta en cantidades pero no en «a precio de lista». *Pruebas:* `pruebas/inventarios/pedido-venta.test.ts` y reportes.
4. **`modulo:recibos`**: `emitir.ts`, `tipos.ts`, `vista.ts` («Venta por WhatsApp», en HTML y PDF), `respaldo.ts`. *Pruebas:* emisión, anulación y eventos desordenados.
5. **`coordinador`**: `venta-pedido.ts` nuevo, `index.ts`, `servidor/entorno.ts`.
   - `reportes-pos.ts`: el costo busca solo `venta-<id>` (`:74`); debe admitir `nc-<pedidoId>`.
   - `conciliacion.ts`: I1 exige `venta-<id>`; misma corrección.
   - *Pruebas de integración:* punta a punta, reintento, concurrencia, POS apagado, dos tenants.
6. **Conectores**: `http/novuchat.ts` y `conectores/firebase/errores.ts`. *Pruebas:* API, y cuerpos cruzados entre confirmar y anular.
7. **`central`**: `llamadas/sistema.ts:87` (leer `origen` y `pedidoId`), `api/tipos.ts` y transporte doble.
8. **Panel de `modulo:pos`, `modulo:recibos` y `modulo:inventarios`**: ventas, reportes, inicio y recibos con «WhatsApp» en lugar de «usuario no identificado»; aviso «Unida al pedido de WhatsApp»; sin botón de anular; dobles.
9. **`metodo`**:
   - Contrato y arquitectura: `integracion-novuchat.md`, `coordinador.md`, `decisiones.md`, `decisiones-negocio.md:11`.
   - Módulos: `pos.md` (excepción a «todo dinero dentro de un turno»), `recibos.md`, `inventarios.md`.
   - Manual: 01, 02, 03, 11, 12 y 13.
10. **Revisión**: `revisor-codigo` y `seguridad` (endpoint firmado y datos personales).

**NovuChat** (su sesión, otro PR): forma de pago al confirmar, los dos avisos, leer y guardar `recibo.numero`, admitir claves nuevas en la callable (`:367`), clasificar los 409 nuevos (`:231`) y la bandera.

**Terminado cuando:**
- `pnpm test`, `pnpm test:funciones`, `pnpm lint`, `pnpm typecheck` y `pnpm vitest run pruebas/fronteras pruebas/registro.test.ts` pasan.
- `pnpm reglas:verificar` no muestra cambios y `./security-local.sh` no da CRITICAL ni HIGH.
- Las referencias de `pruebas/equivalencia` siguen idénticas.
- En staging, con WhatsApp real: un pedido con recibo, uno unido y la anulación de ambos.

**Costo:** 2 PR con su CI y un tag de NovuTienda. Hasta 500 lecturas de Firestore por confirmación. Un cambio aditivo de contrato.

## F. Riesgos y decisión

**Decisión de Andres: qué precio imprime el recibo si difiere del de lista.**
- **Recomendado:** el del pedido, con aceptación de una persona si difiere más de 20 %. Costo: un aviso ocasional.
- **Alternativa:** siempre el de lista. Es más simple, pero el recibo puede no coincidir con lo cobrado.

**Riesgos:**
- Una venta de caja hecha entre la consulta y la confirmación no se detecta; la ventana es de segundos.
- Los productos muy vendidos darán avisos falsos. Los 7 días y el 20 % quedan como constantes ajustables.
- Los vendedores no verán estos recibos, porque solo ven los de sus ventas (`llamadas/recibos.ts:58`). Sí los ven supervisor y administrador.
- Si se anula en caja una venta unida, NovuChat no se entera y sigue mostrando ese número (límite conocido).
- Los pedidos unidos no saldrán en «Pedidos por estado», que parte de los movimientos (`llamadas/inventarios.ts:323`). Se ven en la venta.
- Durante el despliegue, una función vieja descartaría un evento con claves nuevas. Por eso la bandera se enciende al final.

**Supuesto sin verificar:** que NovuChat pueda mostrar los avisos en su pantalla actual; no revisé su interfaz web.

## G. Interfaz entre Inventarios y POS (la fija la sesión principal)

Inventarios define y exporta `PuertoVentaPedido`; POS exporta funciones con las mismas formas y tipos propios, sin importar Inventarios; el coordinador las une y calcula el `ventaId` (UUID determinista derivado de `pedidoId`).

```ts
type FormaPagoPedido = 'qr' | 'transferencia' | 'efectivo';
interface ReciboDePedido { numero: string; ventaId: string; unido: boolean; formaPago: FormaPagoPedido | 'credito' | 'mixto'; moneda: string; totalCentavos: number }
interface VentaPedido {
  pedidoId: string; items: readonly { productoId: string; cantidad: number }[];
  formaPago: FormaPagoPedido; moneda: string;
  precios: readonly { productoId: string; precioCentavos: number }[]; totalCentavos: number;
  cliente?: { nombre?: string; celular?: string }; preciosAceptados: boolean;
}
interface VentaParecida { ventaId: string; numero: string; fecha: string; moneda: string; totalCentavos: number; exacta: boolean; mismoTelefono: boolean;
  items: readonly { productoId: string; nombre: string; cantidad: number }[]; totalItems: number }
interface PuertoVentaPedido {
  // Fuera de la transacción
  disponible(tenantId): Promise<{ ok: true } | { ok: false; motivo: 'modulo-apagado' | 'configuracion-no-soportada' }>;
  buscarParecidas(tenantId, { items, celular?, despuesDe? /* ISO: solo ventas posteriores */ }): Promise<{ vistasHasta: string; total: number; parecidas: readonly VentaParecida[] }>;
  // Dentro de la transacción: preparar* solo lee, aplicar* solo escribe; `plan` es opaco
  prepararVenta(tx, tenantId, VentaPedido): Promise<
    | { ok: true; plan: unknown; recibo: ReciboDePedido }
    | { ok: false; error: 'precio-fuera-de-rango'; lineas: readonly { productoId: string; enviadoCentavos: number; listaCentavos: number | null }[] }
    | { ok: false; error: 'sin_cotizacion' | 'moneda-no-admitida' }>;
  aplicarVenta(tx, plan, lineas: readonly { productoId: string; almacenId: string; cantidad: number; series: readonly string[] }[]): void;
  prepararUnion(tx, tenantId, { pedidoId, ventaId, items }): Promise<
    | { ok: true; plan: unknown; recibo: ReciboDePedido }
    | { ok: false; error: 'venta-no-unible'; motivo: 'inexistente' | 'anulada' | 'ya-unida' | 'no-coincide' }>;
  aplicarUnion(tx, plan): void;
  leerRecibo(tx, tenantId, { pedidoId, ventaUnidaId? }): Promise<ReciboDePedido | null>;   // para `repetida`
  prepararAnulacion(tx, tenantId, { pedidoId, ventaUnidaId? }): Promise<{ plan: unknown; recibo: { numero: string; unido: boolean } } | null>;  // null = pedido sin recibo
  aplicarAnulacion(tx, plan): void;
}
```

- La transacción la abre Inventarios. La operación `nc-<pedidoId>` de un pedido unido guarda `ventaUnidaId`.
- En las funciones de POS, donde el puerto recibe solo `pedidoId`, se agrega el `ventaId` ya calculado.
- `aplicarVenta` recibe las series que asignó Inventarios (la más antigua) para que salgan en el recibo.
- Un pedido unido no cambia `pedidoId`/`origen` de la venta de caja: solo le agrega `pedidoUnido`.

## H. Hallazgos para el paso 8 (panel)

- El doble (`paquetes/panel/src/doble/otros.ts:151`) debe reflejar la regla de celular de `paquetes/recibos/src/envio.ts` cuando el recibo tiene `origen: 'whatsapp'`; los de caja no cambian. El tipo `Recibo` del panel necesita `origen`.
- `recibo-vista.tsx`: mostrar «Venta por WhatsApp»; no decir «registrado por el vendedor» en estos recibos; mostrar el campo de teléfono también cuando la respuesta es `sin_telefono`, aunque la venta traiga un celular guardado.
- `AVISO_SIN_TELEFONO` y la ayuda del campo hablan solo de ventas sin teléfono y de 8 dígitos de Bolivia: necesitan un texto que sirva para Argentina.
- `plataforma/conectores/firebase/errores.ts:28` (paso 6): falta el código `anulacion-en-novuchat`.
- El PR debe declarar que los eventos v1 de venta se ampliaron con claves opcionales, no con una versión nueva.
- Límite anterior, fuera de este PR: en recibos de caja, un celular argentino sin código de país genera un enlace equivocado.
