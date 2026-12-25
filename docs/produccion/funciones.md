# Funciones del servidor (Cloud Functions v2, us-east1, Node 22)

Paquete `@novutienda/funciones` (`plataforma/funciones/`). Adaptadores reales en `plataforma/conectores/firebase/`.
Todo lo que escribe ventas, stock, movimientos, cotizaciones o auditoría pasa por estas funciones; el navegador solo lee,
según las reglas de Firestore. Región `us-east1` en todo. No hay identificadores del proyecto ni secretos en el repositorio.

## 1. Qué se despliega

| Función | Tipo | Para qué |
|---|---|---|
| `pos`, `inventarios`, `consola`, `recibos`, `proformas` | callable | Una por módulo; despacha por `accion` (ver §3). 512 MiB. |
| `medios` | callable | Reserva, finalización y borrado de medios. 2 GiB, 540 s. |
| `api` | HTTP | Rutas `/api/**` y `/healthz` de Hosting (ver §4). |
| `eventos` | Firestore `tenants/{t}/eventos/{id}` | Bus de eventos hacia Recibos e Inventarios (§5). |
| `subidaFinalizada` | Storage | Finaliza una subida al terminar de llegar el original (§6). 2 GiB, 540 s. |
| `cotizacion` | programada | 07:00, 13:00 y 19:00 de La Paz: BO y AR por tenant (§7). |
| `limpiezaSubidas` | programada | Cada hora: libera reservas vencidas y reintenta borrados. |
| `temporizadorSitio` | programada | Cada 5 minutos: encola la reconstrucción del sitio agendada. |
| `avisoSitioInmediato` | Firestore (`tenants/{t}/sitio/aviso-github`) | Modo `github`: al publicar, avisa a GitHub en el acto (un intento, 5 s) y borra la marca; si falla, lo reintenta el temporizador. Con el secreto `GITHUB_DISPARO_SITIO`. |

Cloud Scheduler: 3 trabajos (el plan gratuito incluye 3 por cuenta; verificar el límite vigente en la documentación oficial al desplegar).
`maxInstances` 10 por función (3 en las de medios): tope de costo.

## 2. Llamar a un callable (contrato común para el panel)

```ts
const llamar = httpsCallable(functions, 'pos');            // 'pos' | 'inventarios' | 'consola' | 'recibos' | 'proformas' | 'medios'
const { data } = await llamar({ accion: 'abrirTurno', tenantId: '<tenant>', datos: { turnoId, apertura: { BOB: 10000 } } });
```

- Sobre estricto: `{ accion: string, tenantId: string, datos?: objeto }`. Claves de más → `invalid-argument`.
- Sesión: ID token vigente, **no revocado** (`checkRevoked`), con **correo verificado**, proveedor `password` (personal) y un rol en
  **ese** tenant en el claim `pl`. El rol nunca viaja en `datos`. El propietario de la plataforma (sesión con Google y claim `p`) solo
  puede `buscarUsuarioPorCorreo`, `asignarRol` y `quitarRol`.
- App Check: se exige cuando `APP_CHECK_EXIGIDO=true` (producción). El SDK del panel debe enviar el token (`getToken` de App Check).
- Errores (`HttpsError`): `unauthenticated` (sin sesión, sesión revocada o correo sin verificar; HTTP 401), `permission-denied` (rol
  insuficiente u otro tenant; 403), `invalid-argument` (datos inválidos; `details.campos` lista rutas, nunca valores),
  `not-found`, `already-exists` (mismo `requestId`/`operacionId` con otro contenido), `failed-precondition` (regla de negocio:
  stock insuficiente con `details.faltantes`, turno ya abierto, aprobación vencida, etc.), `resource-exhausted` (límite del plan,
  cuota; `details.{clave,tope}`), `aborted` (reintentar), `unavailable`, `internal` (mensaje genérico; el detalle va al registro).
- **`details.codigo`:** TODO `HttpsError` lleva `details.codigo`, el código del módulo en kebab-case (`sin-turno`, `stock-insuficiente`,
  `serie-no-disponible`, `recibo-no-encontrado`, `limite-del-plan`, `ultimo-adm`…). Los errores que nacen en el borde (marco,
  sesión, acción desconocida, datos inválidos) llevan un código genérico por tipo: `solicitud-invalida`, `no-autenticado`,
  `acceso-denegado`, `recurso-inexistente`, `precondicion-fallida`, `ya-existe`, `limite-alcanzado`, `error-interno`, `no-disponible`,
  `tiempo-agotado`. El panel mapea el mensaje por ese código; si no tiene mensaje propio para él (los del borde), usa el `message`
  del servidor, que es apto para el usuario.
- Idempotencia: cada operación de escritura lleva un identificador del cliente (`requestId`, `turnoId`, `operacionId`…). Reintentar
  la misma petición devuelve el resultado original sin repetir efectos. Montos en **centavos enteros**; precios base en **USD decimales**
  en `consola` y en **centavos de USD** en `inventarios` (convención de cada módulo).
- Salida: JSON plano (las marcas de tiempo de Firestore salen como texto ISO 8601).

## 3. Acciones por callable

`TODOS` = `caj`, `sup`, `adm`; `SUP` = `sup`, `adm`; `ADM` = `adm`. Todas validan además lo suyo en el módulo dueño.

### `pos`
| Acción | Roles | `datos` | Devuelve |
|---|---|---|---|
| `abrirTurno` | TODOS | `{ turnoId (UUID), apertura: { BOB?, USD?, ARS? } }` | turno |
| `cerrarTurno` | TODOS (el dueño del turno) | `{ turnoId, contado: {…} }` | `{ turno, arqueo }`; con carritos abiertos falla con `carritos-abiertos` |
| `cerrarTurnoForzado` | ADM | `{ turnoId, contado, motivo }` | `{ turno, arqueo }`; cancela los carritos abiertos con ese motivo |
| `confirmarVenta` | TODOS | `{ requestId (UUID), carrito, pagos[], aprobacionId?, aprobacionCreditoId?, carritoId?, carritoVersion? }` (los dos últimos van juntos; con carrito, `requestId` = `carritoId`) | `{ venta, repetida }` |
| `solicitarAprobacion` | TODOS | `{ aprobacionId (UUID), solicitud: { tipo: 'descuento'\|'credito', moneda, monto, motivo, deudor? } }` | aprobación |
| `resolverAprobacion` | SUP | `{ aprobacionId, decision: 'aprobar'\|'rechazar' }` | aprobación |
| `solicitarAnulacion` | TODOS (el vendedor, solo sus ventas) | `{ ventaId, motivo }` | venta |
| `aprobarAnulacion` | SUP | `{ ventaId, motivo }` (motivo del aprobador; `autoaprobacion` si vendió o solicitó) | `{ ventaId, reembolsos[], turnoIdReembolso }` |
| `rechazarAnulacion` | SUP | `{ ventaId, motivo }` (motivo obligatorio; idempotente) | la venta, de nuevo «confirmada», con `rechazoAnulacion` |
| `registrarMovimientoCaja` | TODOS | `{ requestId, movimiento: { tipo: 'ingreso'\|'egreso', moneda, monto, motivo, comprobante?, categoriaId } }` (`categoriaId` obligatorio: un tipo activo de la lista correcta, nunca uno del sistema; si el tipo exige comprobante, `comprobante` es obligatorio) | `{ movimiento, repetido }` |
| `registrarDeposito` | TODOS (quien opera el turno) | `{ requestId, deposito: { moneda, monto, banco, comprobante, nota? } }`: egreso del turno abierto con tipo `deposito-banco`; no supera el efectivo de esa moneda; idempotente por `requestId`. Auditoría `pos.caja.deposito` | `{ movimiento, repetido }` |
| `anularDeposito` | SUP | `{ requestId, depositoId, motivo }`: nunca quien registró el depósito (`autoaprobacion`). Turno del depósito abierto: ingreso `anulacion-deposito` en ese turno (`efectoCaja: 'contramovimiento'`); turno cerrado: solo marca el depósito (`'ninguno'`, no toca ninguna caja). `movimiento-ya-anulado` si ya se anuló con otro `requestId`; `movimiento-inexistente` si el id no es un depósito. Auditoría `pos.caja.deposito_anular` | `{ deposito, contramovimiento?, repetido }` |
| `imponerMulta` | SUP | `{ requestId, multa: { vendedorUid, moneda, monto, motivo } }`: el sup multa a vendedores y el adm a vendedores y supervisores (`no-autorizado` si no); el multado debe ser miembro activo (`entrada-invalida` si no existe, está de baja o con invitación pendiente); nadie se multa a sí mismo (`automulta`). Rige al imponerse, sin aprobación; no toca ningún turno. Un supervisor no supera el tope de la moneda (`multa-supera-tope`, `failed-precondition`). Guarda `vendedorRol`. Quien actúa se relee en la transacción (`no-autorizado` si ya no es sup/adm activo). Idempotente por `requestId` (= `multaId`); el mismo `requestId` con otra persona, monto o moneda es `request-en-uso`. Auditoría `pos.multa.imponer` | `{ multa, repetido }` |
| `pagarMulta` | TODOS (el vendedor, solo la suya) | `{ requestId, multaId }`: se paga entera, en efectivo y en su moneda, como ingreso del turno abierto (tipo del sistema `pago-multa`, con `multaId`); `multa-no-pendiente` si ya está pagada o anulada, `multa-inexistente`, `sin-turno`, `turno-ajeno`. Una sola transacción (movimiento, totales del turno y multa `pagada`). Idempotente por `requestId`. Auditoría `pos.multa.pagar` | `{ multa, movimiento, repetido }` |
| `anularMulta` | SUP | `{ multaId, motivo }`: solo una multa pendiente (`multa-no-pendiente`); solo quien la impuso o un administrador (`no-autorizado` si no); nunca el multado (`multa-propia`); no toca ninguna caja; idempotente por estado. Auditoría `pos.multa.anular` | `{ multa, repetido }` |
| `multas` | SUP | `{ estado?, limite? }` (hasta 100 por defecto), de la más reciente a la más antigua; el adm ve todas y el sup solo las de vendedores (filtra en memoria sobre las últimas 1000; `truncado` avisa) | `{ multas[], truncado }` |
| `misMultas` | TODOS | `{ estado? }`: solo las propias, con motivo (hasta 500; el estado se filtra en la consulta, sin perder ninguna pendiente) | `{ multas[], truncado }` |
| `reporteMultas` | SUP | `{ desde, hasta, zona }` (igual que `resumenPeriodo`) | `{ filas, totales, truncado, periodo }` (el sup solo ve multas de vendedores); multas impuestas en el período (`creadoEnMs`) con su estado vigente; totales por vendedor y moneda: impuestas, pagadas, pendientes y anuladas (cantidad y monto); Σ filas == totales. Los pagos de multa también salen en `reporteCaja` (referencia = `multaId`) y en `resumenPeriodo.ingresos.porTipo['pago-multa']`. |
| `leerTiposCaja` / `guardarTiposCaja` | TODOS / ADM | `{}` / `{ egreso: [{ id?, nombre, activo, exigeComprobante }], ingreso: [...], topeMulta?: { MONEDA: centavos } }` (`topeMulta`: tope por multa del supervisor por moneda de caja; sin la clave se conserva, con ella se reemplaza entero; la auditoría guarda el de antes y el de después; `pos_config/tipos_caja`; hasta 30 por lista; nombre 2-60 sin repetir; el servidor genera el `id` de los nuevos; un tipo existente no se quita, se desactiva). Sin documento: «Otro egreso» y «Otro ingreso». Auditoría `pos.tipos_caja.guardar` | `{ egreso[], ingreso[] }` con los tipos del sistema (`sistema: true`) al final de cada lista |
| `cobrarCredito` | TODOS | `{ requestId, ventaId, cobro: { medio, monto, referencia? } }` | `{ cobro, repetido }` |
| `leerConfig` / `guardarConfig` | TODOS / ADM | `{}` / `{ config }` | `{ config }` |
| `miTurno` | TODOS | `{}` | `{ turno \| null, cajaOcupada, proyeccion? }` (el vendedor ve solo el suyo) |
| `misVentas` | TODOS | `{ turnoId?, desde?, hasta?, limite?, soloMias?, despuesDe?: { creadoEnMs, ventaId } }` (ms Unix) | `{ ventas[], siguiente }` (el vendedor, solo las suyas, todo su histórico; de a 50 por página; `siguiente` es el cursor para la página que sigue o `null`) |
| `resumenTurno` | TODOS (el vendedor, solo sus turnos) | `{ turnoId?, cajeroUid? }` (sin `turnoId`, el turno abierto de la caja; con `cajeroUid`, solo si es de ese cajero, y si no, `{ resumen: null }`; «Mi reporte» de SUP/ADM envía su propio uid) | `{ resumen \| null }`; por moneda: ventas confirmadas, bruto, descuentos (cantidad y monto), neto, cobros por medio, anuladas, reembolsos, ingresos y egresos excepcionales; las ventas se cuentan y suman con agregaciones de Firestore por moneda y estado (`count`, `sum` de `subtotal` y `total`; descuento = bruto − neto; cantidad con descuento = `count` de `descuento.monto > 0`), sin leer documentos; las anulaciones se leen (hasta 2000) y `truncado` avisa si hay más (solo afecta a los reembolsos). Índices de `ventas` requeridos en producción: ver «Índices de las agregaciones» en este documento. Sin turno abierto: `{ resumen: null }`. Turno ajeno pedido por un vendedor: `permission-denied`. |
| `misTurnos` | TODOS (el vendedor, solo los suyos; SUP/ADM pueden filtrar con `cajeroUid`) | `{ desde?, hasta?, limite? (máx. 50), cajeroUid?, despuesDe?: { abiertoEnMs, turnoId } }` | `{ turnos[], siguiente }`: del más reciente al más antiguo, con sus totales, sin datos internos (carritos, motivos de cierre) |
| `venta` | TODOS (el vendedor, solo las suyas) | `{ ventaId }` | `{ venta }` |
| `aprobaciones` / `aprobacion` | TODOS (el vendedor, solo las que él solicitó) | `{ estado?, limite? }` / `{ aprobacionId }` | `{ aprobaciones[] }` / `{ aprobacion }` |
| `movimientosCaja` | TODOS (el vendedor, solo su turno) | `{ turnoId, limite? }` | `{ movimientos[] }` |
| `creditos` | TODOS (el vendedor, solo los créditos de SUS ventas: el crédito guarda `cajeroUid` y se consulta por él, sin tope de ventas; los créditos creados antes de este campo no aparecen para el vendedor) | `{ estado?: pendiente\|cobrado\|anulado, limite? }` | `{ creditos[] }` |
| `crearCarrito` | TODOS | `{ carritoId (UUID), etiqueta? (1-40) }` | `{ carrito }` (idempotente; turno abierto propio; máximo 10 abiertos: `limite-carritos`) |
| `guardarCarrito` | TODOS (el dueño) | `{ carritoId, version, contenido?, etiqueta? }` (hasta 64 000 caracteres; sin precios) | `{ carrito }`; versión distinta: `carrito-conflicto` con el carrito vigente en `details`; ajeno: `carrito-ajeno`; terminado: `carrito-cerrado` |
| `cancelarCarrito` | TODOS (el dueño; SUP cancela también el ajeno) | `{ carritoId, motivo }` | `{ carrito }` (sin contenido; audita `pos.carrito.cancelar`) |
| `misCarritos` | TODOS | `{}` | `{ carritos[] }`: los abiertos de su turno abierto, con contenido |
| `cotizaciones` | TODOS | `{}` | `{ cotizaciones: { BO, AR }, redondeo }`: cada mercado es `{ cotizacionId, par, valor, fecha, fuente, estado }` o `null` si no hay una utilizable; `redondeo` es la política de `tenants/{t}/config/redondeo` (por defecto, la regla del tenant de referencia: BOB enteros, ARS múltiplo de 1.000, la mitad hacia arriba). El panel calcula con ese redondeo. |
| `turnos`, `supervision` | SUP | `{ limite? }` / `{}` | listas; `supervision`: `{ turno, proyeccion, ultimasVentas[], carritos[] }` (resumen de carritos abiertos sin cliente, teléfono ni series) |
| `resumenPeriodo` | SUP | `{ desde, hasta, zona }` (instantes ISO en UTC, `…Z`, como los da `Periodo` del núcleo; período semiabierto `[desde, hasta)`, `hasta > desde` y hasta 366 días, validado con `validarRangoPeriodo`; `zona` debe ser la `zonaPrincipal` del negocio (mercados[0]), si no, 400; el corte del día ya viene resuelto en esa zona: en un negocio con dos mercados manda el principal) | `{ resumen, turnoAbierto \| null, periodo }`; `resumen` por moneda, sin convertir (`vendido`, `anulado` por fecha de anulación, `neto`, `luegoAnuladas`, `cobradoPorMedio`, `cobrosCredito`, `ingresos`, `egresos`) más `porCaja` y `porCajero`; todo sale de `resumirPeriodo` (fuente única de Tablero, Reportes y CSV). Lee `ventas` (por `creadoEnMs` y por `anuladaEnMs`), `anulaciones`, `cobros_credito` y `movimientos_caja` por rango de un solo campo, hasta 2000 documentos cada una (`truncado` si hay más; tope bajo por costo de lecturas y memoria del callable). Sin índices compuestos nuevos. |
| `reporteVentas` | SUP | `{ desde, hasta, zona, agrupacion }`, `agrupacion` ∈ vendedor, caja, turno, moneda, medio, producto, categoria, marca | `{ filas, totales, resumen, truncado, periodo, nota? }`; por moneda y sin convertir, montos en centavos. Σ `neto` (y Σ importe en producto/categoría/marca, Σ cobrado por medio) de cada moneda == `resumen.porMoneda[m]` (mismas lecturas y definiciones que `resumenPeriodo`, función pura `reporteAgrupado`). El descuento se prorratea entre las líneas por mayor resto (Σ líneas == total de la venta). Categoría y marca: según la categoría y marca vigentes (`nota`): el borde junta los `productoId` de las ventas del período (creadas y anuladas, únicos, en tandas de a lo sumo `MAX_IDS_REPORTE` = 2000) y los pide a `reportesPos.datosReporteProductos` del coordinador; un producto que ya no existe, o sin categoría o marca, cae en «Sin categoría»/«Sin marca». Sin datos del cliente. Sin índices compuestos nuevos. |
| `reporteAnulaciones` | SUP | `{ desde, hasta, zona }` (igual que `resumenPeriodo`) | `{ filas, totales, truncado, periodo }`; una fila por anulación (recibo, total, motivo, quién solicitó y aprobó, reembolsos por medio, crédito cancelado). Lee `anulaciones` y `ventas` (por `anuladaEnMs`). |
| `reporteDescuentos` | SUP | `{ desde, hasta, zona }` (igual que `resumenPeriodo`) | `{ filas, totales, truncado, periodo }`; ventas creadas con descuento; Σ descuento == `resumen.vendido.descuentos.monto`; `aprobadoPor` es `null` si estuvo dentro del tope del rol. |
| `reporteCierres` | SUP | `{ desde, hasta, zona }` (igual que `resumenPeriodo`) | `{ filas, totales, truncado, periodo }`; turnos con `cerradoEnMs` en el período (rango sobre un solo campo, hasta 2000), una fila por turno y moneda con apertura, esperado, contado y diferencia; totales por moneda de faltante, sobrante y diferencia. |
| `reporteCaja` | SUP | `{ desde, hasta, zona }` (igual que `resumenPeriodo`) | `{ filas, totales, truncado, periodo }`; ingresos, egresos y cobros de crédito del período; totales por moneda y tipo (== `resumen.ingresos`, `egresos`, `cobrosCredito`). |
| `reporteCreditos` | SUP | `{}` (sin período) | `{ filas, totales, truncado }`; créditos pendientes con saldo > 0 (`estado == pendiente` ordenado por `creadoEnMs`, índice existente, hasta 5000; con más de 5000 pendientes se pierden los más ANTIGUOS, así que la lista muestra los más recientes y los totales por antigüedad son parciales), con días de antigüedad y totales por moneda por tramo (0-30, 31-60, 61-90, >90). No lleva el nombre del deudor. |
| `exportarReporteCsv` | SUP (`margen`: solo ADM) | `{ reporte, agrupacion?, desde?, hasta?, zona? }`, `reporte` ∈ ventas, anulaciones, descuentos, cierres, caja, creditos, multas, margen (`agrupacion` obligatoria en ventas; período obligatorio salvo en creditos) | `{ csv, truncado }`; el CSV sale de las mismas filas del reporte (celdas neutralizadas contra fórmulas). |
| `reporteMargen` | ADM | `{ desde, hasta, zona }` (igual que `resumenPeriodo`) | `{ monedaCosto, filas, totales, sinCosto, ventasSinConversion, avisos, truncado, periodo }`; margen y utilidad en UNA moneda, la de costo del comercio (`monedaCostoDe`, USD si no declara otra). Neto = vendido (ventas creadas) − anulado (por `anuladaEnMs`), igual que `resumenPeriodo`; costo neto = Σ costo de lo creado − Σ costo de lo anulado, del puerto `reportesPos.costoDeOperaciones` (costo de la operación `venta-{id}`, pedido en tandas de a lo sumo `MAX_IDS_REPORTE`). Una fila por moneda de venta: neto en su moneda, neto convertido, costo, margen y % de margen (1 decimal; 0 si el neto es 0); `totales` = Σ filas. Conversión con la cotización guardada en cada venta (par `<moneda de venta>/<moneda de costo>`, `round(total / valor)`); una venta en otra moneda y sin cotización utilizable no entra y se cuenta en `ventasSinConversion`. Las unidades con movimiento sin costo cargado suman en `sinCosto`. Límite conocido: un producto que no controla stock no genera movimiento, así que no aporta costo ni aviso y su margen sale inflado (el puerto del coordinador no informa las unidades con movimiento; queda anotado para ese dueño). y `avisos` dice «Margen incompleto: N unidades sin costo cargado». Lee `ventas` por rango de un solo campo (hasta 2000 cada una; `truncado` si hay más) y los movimientos de las ventas por el puerto; sin colecciones nuevas. El sup recibe `permission-denied` (manifiesto y defensa en `exportarReporteCsv`). |
| `exportarVentasCsv` / `exportarMovimientosCajaCsv` | SUP | `{ desde, hasta }` / `{ turnoId }` | `{ csv, truncado }` (celdas con `= + - @` neutralizadas; máximo 5000 filas: si hay más, `truncado: true` y el panel avisa) |
| `exportarRespaldo` (pos) | ADM | `{}` | `{ hojas: [{ nombre, filas }], recortado }`: ocho hojas (Ventas, Líneas de venta, Pagos, Anulaciones, Turnos, Movimientos de caja, Créditos, Cobros de crédito); fila 0 = encabezados; montos en unidades; fechas `AAAA-MM-DD HH:MM` en la zona del mercado principal (UTC si no hay); incluye cliente, teléfono y deudor (copia de seguridad del propio comercio); las más recientes, hasta 5000 documentos por colección (`recortado: true` si había más); texto sin neutralizar (lo hace el escritor del .xlsx). Tope: 5 por hora por usuario (`resource-exhausted`). Auditoría `pos.respaldo-descargado` sin datos |

Reglas del POS (descuento de 5 % sin permiso, aprobaciones de un solo uso, anulación con reembolso por los medios originales, arqueo sin tope en cero)
las aplica el módulo; el redondeo del precio sale de `tenants/{t}/config/redondeo` (§8).

### `inventarios`
| Acción | Roles | `datos` | Devuelve |
|---|---|---|---|
| `ingresar` | SUP | `{ operacionId, ubicacionId, lineas: [{ productoId, cantidad, series? }] }` | `{ resultado, repetida }` |
| `traspasar` | SUP | `{ operacionId, origenId, destinoId, lineas[] }` | idem |
| `ajustar` | ADM | `{ operacionId, motivo, lineas: [{ productoId, ubicacionId, delta }] }` | idem |
| `solicitarMerma` | TODOS | `{ operacionId, productoId, ubicacionId, cantidad, series?, motivo }` | idem (`mermaId` = `operacionId`) |
| `resolverMerma` | SUP (distinto de quien la solicitó) | `{ operacionId, mermaId, decision: 'aprobada'\|'rechazada', motivo? }` | idem |
| `abrirConteo` | SUP | `{ operacionId, conteoId, ubicacionId }` | idem |
| `cerrarConteo` | SUP | `{ operacionId, conteoId, sinContar?: 'igual'\|'cero' }` (`'igual'` por defecto; sin líneas contadas y con `'igual'` se rechaza) | idem |
| `cancelarConteo` | ADM | `{ operacionId, conteoId, motivo }` | idem (`{ conteoId, ubicacionId }`; sin efecto en el stock) |
| `registrarLineaConteo` | TODOS | `{ operacionId, conteoId, productoId, contado?, series? }` | `{ resultado, repetida }` (sin el teórico: conteo ciego) |
| `crearUbicacion` | ADM | `{ operacionId, ubicacionId, nombre }` | idem |
| `importarProductosCsv` | ADM | `{ operacionId?, cargaInicial?, simular?, omitirErrores?, archivo?, csv? }`: `archivo` (base64 de un `.csv` o `.xlsx`, hasta 2 MB) o `csv` (texto), uno solo; hasta 1000 filas; `operacionId` obligatorio salvo con `simular`. Crea los productos nuevos y reconoce cada producto por su SKU y actualiza los existentes (celda vacía = sin cambio); una planilla que traiga la columna `id` se sigue aceptando, y la columna `codigo` se interpreta como SKU; un SKU solo de dígitos que coincide con el de otro producto al quitar ceros iniciales da el error de ceros a la izquierda (Excel los quita) en lugar de crear un duplicado; el stock solo entra con `cargaInicial`, en productos sin serie: nuevos, o ya existentes sin movimientos ni existencias (se ingresa con referencia `carga-inicial`; un reintento con el mismo `operacionId` no lo duplica); si ya tienen movimientos o existencias, la fila es un error | con `simular: true`: `{ simular: true, simulacion: { filas: [{ linea, id, nombre?, sku?, accion: 'crear'\|'actualizar'\|'sin-cambios'\|'error', errores: [{ columna, motivo }], advertencias[], cambios[] }], resumen, columnasIgnoradas[] } }`; sin `simular`: `{ simular: false, completa, creados, actualizados, sinCambios, omitidas, lotes: { total, aplicados }, productos[], detencion?, simulacion }`. Se aplica por tandas (no es «todo o nada» entre tandas): si `completa` es `false`, se repite con el mismo `operacionId` |
| `listarProductos` | TODOS | `{ soloBajoMinimo? }` | `{ productos[] }` con `existencias` por almacén, `disponible`, `bajoMinimo`; sin costos |
| `ubicaciones`, `buscarSerie`, `conteos` | TODOS | `{}` / `{ serie, productoId? }` / `{ estado?, limite? }` | listas |
| `series` | TODOS | `{ productoId, ubicacionId?, soloDisponibles?, limite? }` | `{ unidades[] }` (`productoId, serie, estado, ubicacionId, ventaRef?` como id de venta, `garantiaHasta?`); sin costos |
| `conteo` | TODOS | `{ conteoId }` | `{ conteo, lineas[] }` (a `sup`/`adm`, con el conteo abierto, además `faltan`: cuántos productos con existencia aún no se contaron); **conteo ciego:** nunca trae teóricos mientras está abierto ni al vendedor. Con el conteo **cerrado**, `sup`/`adm` reciben además `resultado: [{ productoId, teorico, contado, diferencia }]` |
| `movimientos` | SUP | `{ productoId?, desde?, hasta?, tipo?, uid?, limite? }` | `{ movimientos[], cortada }`; `costoUSDUnit` solo lo ve ADM. `tipo` y `uid` (autor) se filtran sobre los últimos 1000 movimientos del resto de los filtros, para no exigir índices compuestos nuevos |
| `mermas`, `exportarCsv` | SUP | `{ estado?, limite? }` / `{ conCostos? }` (costos solo ADM) | `{ mermas[], cortada }`; `{ csv }` con columnas `nombre, categoria, marca, sku, conSerie, garantiaMeses, minimo, precioBO, precioAR, costo, activo, publicado` y USD con 2 decimales |
| `costos` | ADM | `{}` | `{ costos[] }` |

### `consola`
| Acción | Roles | `datos` | Devuelve |
|---|---|---|---|
| `catalogo` | SUP | `{}` | `{ productos[] }` con `disponible` |
| `preciosDelDia` | SUP | `{ precioUSD: { bo, ar } }` | `{ BO, AR }` (`precioFinal` con el redondeo del tenant) |
| `guardarFicha` / `leerFicha` | SUP | `{ productoId, ficha }` / `{ productoId }` | `{ productoId }` / `{ ficha }` |
| `guardarSeccion`, `eliminarSeccion`, `ordenarSecciones`, `guardarCarrusel`, `guardarConfigSitio` | ADM | `{ seccion }` / `{ seccionId }` / `{ orden[] }` / `{ carrusel }` / `{ config }` | `{ ok }` |
| `publicarSitio` | ADM | `{}` | `{ version, productos, decision, advertencias[] }` |
| `tablero` | SUP | `{}` | tablero (cotizaciones, cambios sin publicar, uso frente a topes) |
| `alertas` | SUP | `{ limite? }` | `{ alertas[] }` (cotización: fuentes caídas o valor viejo) |
| `listarUsuarios` | SUP | `{}` | `{ usuarios: [{ uid, rol, correo, correoVerificado, deshabilitado }] }` |
| `auditoria` | SUP | `{ desde?, hasta?, accion?, uid?, limite? }` (ms Unix, rango de hasta 366 días) | `{ entradas[] }` de `tenants/{t}/auditoria`, de la más reciente a la más antigua: `{ id, fecha, uid, rol, accion, ruta, motivo? }` (sin los resúmenes antes/después). `accion` y `uid` se filtran sobre las últimas 1000 entradas del rango (sin índice compuesto nuevo) |
| `fichas` / `secciones` / `carruseles` / `configSitio` | SUP | `{}` | `{ fichas: [{ productoId, ficha }] }` / `{ secciones[] }` (en el orden del índice del sitio) / `{ carruseles[] }` / `{ config }` (o `null`); solo lectura |
| `buscarUsuarioPorCorreo` | ADM / propietario | `{ correo }` | `{ uid, correoVerificado, conContrasena }`. **Privacidad:** responde solo si la cuenta ya es miembro de ESTE negocio o no tiene ningún negocio en su claim; en cualquier otro caso responde `not-found` exactamente igual que si no existiera, para que no revele qué correos usa otro negocio |
| `asignarRol` / `quitarRol` | ADM / propietario | `{ uid, rol }` / `{ uid }` | `{ claim }` (solo el propietario toca a un `adm`; el último `adm` no se quita) |

`asignarRol` **no crea la cuenta**: solo asigna el rol a un `uid` existente. El panel **no** puede crear cuentas de Firebase Auth: el personal debe existir (correo y contraseña, correo verificado) antes de `asignarRol`.

### `medios`
| Acción | Roles | `datos` | Devuelve |
|---|---|---|---|
| `reservarSubida` | SUP | `{ subidaId (8–40: A-Z a-z 0-9 _ -), productoId, tipo: 'foto'\|'video', bytes }` | `{ subidaId, rutaOriginal, venceEn }` |
| `finalizarSubida` | SUP | `{ subidaId }` | `{ medio }` (idempotente; respaldo: el panel solo la llama si tras 30 s el disparador no resolvió la subida) |
| `estadoSubida` | SUP | `{ subidaId }` | `{ estado: 'reservada'\|'procesada'\|'borrando'\|'rechazada', medio?, motivo? }` (`medio` solo si `procesada`; `motivo` si la subida se rechazó; `not-found` si no existe). El panel la consulta con retroceso tras subir el original, sin forzar el procesamiento |
| `borrarMedio` | SUP | `{ medioId }` | `{ ok }` |
| `listarMedios` | SUP | `{ productoId, limite? }` | `{ medios[] }` |

Flujo de subida: `reservarSubida` → el navegador sube a `rutaOriginal` con el SDK de Storage (`contentType` de foto: jpeg/png/webp/heic; video:
mp4/quicktime/webm) → el disparador procesa → el panel consulta `estadoSubida` con retroceso (200 ms, ×1,5, tope 5 s) hasta `procesada` o `rechazada`; si tras 30 s sigue `reservada`, llama una vez a `finalizarSubida` como respaldo.

Carrera entre el disparador y `finalizarSubida`: si dos ejecuciones procesan el mismo original, gana la que confirma primero; la otra borra sus
temporales y las versiones publicadas que el ganador no usa, y devuelve el medio ganador (la acción sigue siendo idempotente). Como el panel consulta
`estadoSubida` (que no procesa) y solo recurre a `finalizarSubida` pasados 30 s, el original no se procesa dos veces. El respaldo conserva su espera con reintentos y retroceso
(hasta ~2 minutos si la llamada se corta por tiempo o por red); la pantalla muestra el tiempo transcurrido.

### `recibos`
| Acción | Roles | `datos` | Devuelve |
|---|---|---|---|
| `leerPlantilla` / `guardarPlantilla` | TODOS / SUP | `{}` / `{ plantilla }` | `{ plantilla }` / `{ ok }` |
| `buscarComprobantes` | TODOS (el vendedor, solo los de sus ventas; el filtro se aplica antes del límite) | `{ numero?, desde?, hasta?, cliente?, limite? }` (fechas `aaaa-mm-dd`; `numero` sin distinguir mayúsculas: con serie `A-0001` es prefijo indexado, sin serie `123`/`000123` busca `{serie}-000123` en cada serie del tenant) | `{ recibos[] }` |
| `leerRecibo`, `htmlRecibo`, `pdfRecibo` | TODOS (el vendedor, solo los suyos) | `{ reciboId }` (el id del comprobante de una venta es `recibo-<ventaId>`) | `{ recibo }` / `{ html }` / `{ pdfBase64 }` |
| `referenciarFacturaSuma` | SUP | `{ reciboId, facturaSuma }` | `{ ok }` |
| `enviarRecibo` | TODOS (el vendedor, solo los suyos) | `{ reciboId, codigoPais? }` (por defecto `591`) | `{ estado, enlace? }`: `enlace` es el `wa.me` que la persona abre y envía |
| `exportarRespaldo` (recibos) | ADM | `{}` | `{ hojas: [{ nombre: 'Recibos', filas }], recortado }`: número, fecha (zona del mercado principal), cliente, moneda, total en unidades, estado, factura SUMA y WhatsApp; los 5000 más recientes (`recortado: true` si había más). Tope: 5 por hora por usuario. Auditoría `recibos.respaldo-descargado` sin datos |

### `proformas`

En pantalla, «Cotizaciones» a clientes (`cotizacion` es la programada del tipo de cambio). Importes en centavos enteros; la petición nunca lleva precios. No toca existencias, ventas ni caja.

| Acción | Roles | Datos | Respuesta |
|---|---|---|---|
| `leerOpciones` | SUP, ADM | `{}` | `{ monedas, cuentas (activas), topeDescuentoBp, negocio }` |
| `calcular` | SUP, ADM | `{ moneda, lineas: [{ productoId, cantidad, unidad? }], descuento?, envio? }`; `descuento`: `{ tipo: 'porcentaje', bp }` o `{ tipo: 'monto', monto }` | importes calculados; no escribe |
| `emitir` | SUP, ADM | lo de `calcular` más `{ requestId, validezDias, cuentaId, cliente, ejecutivo, entrega? }` | `{ proforma, repetida }`; idempotente por `requestId` |
| `listar` | SUP, ADM | `{ numero?, cliente?, desde?, hasta?, limite?, antesDe? }` | `{ proformas[], siguiente?, recortado }`, sin datos bancarios |
| `leer` | SUP, ADM | `{ proformaId }` | `{ proforma }` |
| `pdf` | SUP, ADM | `{ proformaId }` | `{ pdfBase64, nombre }`; no se guarda ni se publica |
| `leerCuentas` / `guardarCuentas` | ADM | `{}` / `{ cuentas[] }` | `{ cuentas[] }` |

Errores propios (`details.codigo`): `moneda-no-ofrecida`, `descuento-excede-tope`, `cuenta-inexistente`, `producto-inactivo`, `sin-precio`, `sin-existencias`, `importes-cambiaron`, `cuentas-cambiaron`, `proforma-inexistente`, `request-en-uso`.

## 4. API HTTP (`/api/**`, función `api`)

Hosting reescribe `/api/**` y `/healthz` a la función `api` (región `us-east1`). Todas las respuestas JSON llevan `Cache-Control` y `nosniff`.

| Ruta | Autenticación | Contrato |
|---|---|---|
| `GET /api/salud` | ninguna | `200 ok` (texto). Es la ruta de salud pública (`HEALTH_PATH`): el frontend de Google intercepta `/healthz` exacto en Cloud Run |
| `GET /healthz` | ninguna | `200 ok` solo en el emulador y las pruebas; en Cloud Run no llega a la función |
| `GET /api/panel/v1/marca` | pública | `{ nombre, logo }` del comercio para la pantalla de ingreso del panel (Hosting del panel reescribe `/api/panel/**` a `api`). Solo si la instalación tiene UN comercio y está activo (los suspendidos cuentan); si no, los dos campos en `null`. `503` si no se pudo leer. Caché de 5 min en memoria |
| `GET /api/cotizacion[?mercado=BO\|AR]` | pública | handler del núcleo; `Cache-Control: public, max-age=0, s-maxage=240` |
| `GET /api/disponibilidad?ids=a,b` | pública | `{ disponibilidad: { id: 'disponible'\|'agotado' } }`, nunca cantidades |
| `GET /api/vista?id=<productoId>` · `POST /api/vista` | GET pública; POST solo desde el mismo sitio (`Origin` o `Referer` del host del tenant; otro origen, `403`) | POST suma una vista a un producto publicado; GET devuelve el número de vistas. `Cache-Control: public, max-age=60` en GET. Un límite por origen y producto y un tope global por instancia, en memoria, sin guardar la IP. La ficha lo muestra desde 10 vistas |
| `POST /api/contacto` | límite en memoria por origen (antes de todo) + App Check de un solo uso (`X-Firebase-AppCheck`) + límite de tasa por origen + reCAPTCHA Enterprise | `200 { ok, repetido }`; `401 app_check`; `403 recaptcha`; `429` con `Retry-After`; idempotente por `envioId` |
| `GET /api/novuchat/v1/catalogo?mercado=BO\|AR` | `Authorization: Bearer <token>` (SHA-256 en `novuchatTokens/{hash}`) | Contrato de `docs/integracion-novuchat.md` §1; `ETag` y `Cache-Control: private, max-age=60`; `304` con `If-None-Match`; `401 sin_credencial\|credencial_invalida`, `400 mercado_invalido`, `429 limite`, `503 sin_cotizacion` |
| `GET /api/novuchat/v1/inventario` | idem | `{ version, generadoEn, items: [{ id, nombre, sku, activo, conSerie, stockTotal, stockPorAlmacen, minimo, bajoMinimo }] }`, sin costos; `ETag` |
| `POST /api/novuchat/v1/pedidos/confirmar` | HMAC-SHA256 de `"{X-Marca-Tiempo}.{cuerpo exacto}"` en `X-Firma`, ventana de 5 min | `confirmarPedidoFirmado` del módulo: `200` (aplicado o ya aplicado), `400`, `401`, `409` (`faltantes`) |
| `GET/POST /api/sitio/v1/…` | HMAC (ver `reconstruccion-sitio.md`) | Cola de reconstrucción del sitio |

Notas del catálogo: solo productos activos y publicados con copia en `publicado/` y precio en ese mercado (máx. 200). `precio` es el monto
decimal en la moneda del mercado; `precioCentavos` el mismo monto en centavos (el contrato original dice «mismo entero»: ver §10).
`stock` es la existencia del almacén `tienda`. `foto`/`fotos` salen de las versiones WebP publicadas (960 px de preferencia).

### Encendido por tenant en HTTP

Cada ruta de la API pertenece a un módulo: el dueño sale de `rutasHttp` de los manifiestos (`registro.rutasHttp()`; `plataforma/coordinador/rutas-http.ts`),
sin lista aparte. `/api/salud` y `/healthz` no tienen dueño y siempre responden. Una ruta sin dueño, un tenant sin documento `tenants/{t}` (o inválido) o un
módulo fuera de los efectivos del tenant **no se sirven** (falla cerrado). Si Firestore falla al leer los módulos, la petición da error y no se sirve.

Orden del control: 1) límite en memoria por origen; 2) **autenticar primero** (token de NovuChat, firma HMAC del pedido o del sitio); 3) el encendido; 4) el límite de
Firestore y la lectura de datos. Sin credencial válida no se consultan módulos, de modo que nadie puede averiguar qué tiene encendido un tenant.

| Ruta | Tenant que se controla | Módulo apagado |
|---|---|---|
| `/api/cotizacion`, `/api/disponibilidad`, `/api/vista`, `/api/contacto` | el del host (`x-forwarded-host`, tabla `dominios`), antes del manejador; host sin mapeo, `404` | `404 no_encontrado` |
| `/api/novuchat/v1/catalogo`, `/api/novuchat/v1/inventario` | el del token, tras autenticarlo y antes de leer datos | `401 credencial_invalida` (igual que un token inválido; sin cambio de contrato) |
| `/api/novuchat/v1/pedidos/confirmar` | el del host (`x-forwarded-host`, tabla `dominios`); el encendido se controla tras verificar la firma | `401 credencial_invalida` |
| `/api/sitio/v1/…` | el `tenantId` firmado, tras la firma y su validación | `404 no_encontrado` |

Cada rechazo deja un `logger.warn` con `motivo` (`modulo-apagado`, `sin-documento`, `ruta-sin-dueno`, `host-invalido` o `host-sin-mapeo`), la ruta y el tenant; nunca el token ni la IP. El log lleva además los nombres de TODAS las cabeceras recibidas (sin valores), para diagnosticar el riesgo R1.

Caché: la lista de módulos de un tenant se guarda 60 s si existe y **10 s si falta** (caché negativa). Las respuestas de NovuChat llevan además
`Cache-Control: private, max-age=60`, así que apagar un módulo puede tardar **hasta ~120 s** en notarse del lado de NovuChat. Antes de desplegar en un ambiente,
el documento `tenants/{t}` debe existir en él (alta de tenant) y su host debe estar mapeado en `dominios/{host}` (`docs/produccion/dominios-de-tenant.md`); sin él, estas rutas responden como apagadas.

## 5. Bus de eventos

Los módulos publican `tenants/{t}/eventos/{id}` dentro de su transacción. `eventos` (Firestore `onDocumentCreated`, `retry: true`) entrega
`venta.confirmada` y `venta.anulada` a Recibos, `venta.anulada` y `pedido.confirmado` a Inventarios. `consumir` (núcleo) es idempotente por id y por
clave de idempotencia; tras 5 intentos fallidos por consumidor y evento queda «descartado» (`procesados/{consumidor}~descartado~{id}`) y
Functions deja de reintentar. Hay que vigilar `procesados/*~fallo~*` y `*~descartado~*`.

## 6. Medios

Reglas de Storage (`storage.rules`): crear en `tenants/{t}/privado/originales/{producto}/{subida}` solo con correo+contraseña verificado, rol `sup`/`adm`
**en ese tenant**, reserva vigente en Firestore (mismo producto y misma persona), ≤ 15 MB foto / ≤ 200 MB video y tipo permitido; no se reemplaza
ni se borra desde el navegador. Lectura pública solo de `tenants/{t}/publico/medios/**`. Todo lo demás, negado.

Procesamiento (sharp): AVIF y WebP a 480, 960, 1600 y 2400 px (sin ampliar), orientación aplicada, **sin EXIF/GPS/XMP/IPTC**, tope de 100 megapíxeles.
Las versiones se publican con el hash del contenido en el nombre y `Cache-Control: public, max-age=31536000, immutable`.

**Video: usa el ffmpeg del runtime de Google.** El procesador (720p/1080p H.264 sin metadatos y póster WebP) ejecuta `/usr/bin/ffmpeg` y
`/usr/bin/ffprobe`, que el script de despliegue fija en `FFMPEG_PATH` y `FFPROBE_PATH` (salvo `P_FFMPEG_PATH`/`P_FFPROBE_PATH`; nunca vacíos). En el
emulador quedan vacíos. Al arrancar, una sonda comprueba que el binario existe, ejecuta y **trae `libx264`**; su versión queda en el log. Formatos
admitidos: MP4, MOV y WebM. El archivo se trata como no confiable: sin shell, entorno mínimo, solo protocolo `file`, demuxer forzado según ffprobe, una
pista de video y una de audio, sin subtítulos ni datos, y tope de tamaño de salida. Si el ffmpeg falta o no tiene `libx264`, `reservarSubida` rechaza el
video **antes de subir** con un mensaje claro, el procesador no publica nada y se registra `video no disponible` como error. El ffmpeg del sistema **no
aparece en los escáneres del repositorio**: lo parchea Google y su versión solo se ve en el log de la sonda. Que el runtime de staging traiga ffmpeg con
`libx264` está **por confirmar** con un humo (un `.mp4` y un `.webm` reales); la decisión está en `decisiones.md` (11/11/2026, D1). Falta decidir si
`subidaFinalizada` y `medios` necesitan más memoria o tiempo (D2). Tampoco se procesa HEIC (el sharp
precompilado no lo decodifica): el navegador debe convertir a JPEG antes de subir.

## 7. Cotización y alertas

`cotizacion` llama `actualizarMercado` para BO (BCB) y AR (BNA con control del BCRA) por cada tenant, con el `Notificador` real: documento
`tenants/{t}/alertas/{tipo}-{mercado}-{aaaa-mm-dd-hh}` y un registro estructurado de severidad ERROR con `jsonPayload.alerta="cotizacion"`.
Cómo crear la alerta por correo (no se creó): `docs/produccion/alertas.md`. A las 07:00 de La Paz la misma corrida dispara la reconstrucción diaria del sitio.

## 8. Redondeo

`DepsPos.redondeo` y los precios del catálogo salen de `tenants/{t}/config/redondeo` (caché de 60 s). Sin documento rige la decisión vigente:
BOB a bolivianos enteros; ARS al múltiplo de 1.000; la mitad hacia arriba. Un solo lector, `redondeoDelTenant`, sirve al catálogo de NovuChat, al sitio, a la caja y al panel. Solo el operador de NovuTienda cambia la regla. Documento válido de ejemplo:
`{ "BOB": { "tipo": "decimales", "decimales": 0, "modo": "cercano" }, "ARS": { "tipo": "multiplo", "multiplo": 1000, "modo": "cercano" } }`.
Un documento inválido **no se adivina**: las operaciones que lo necesitan fallan con `failed-precondition`.

## 9. Variables, secretos y despliegue (solo nombres)

Secretos (Secret Manager, `defineSecret`): `NOVUCHAT_PEDIDOS_SECRETO`, `SITIO_RECONSTRUCCION_SECRETO`, `LIMITE_TASA_SAL`.

Parámetros (`.env.<alias>` en el origen de las funciones o variables de despliegue; valores por defecto entre paréntesis):
`APP_CHECK_EXIGIDO` (`false`; **`true` en producción**, el despliegue lo exige), `APP_CHECK_MODO` (`real`),
`RECAPTCHA_MODO` (`real`), `RECAPTCHA_CLAVE_SITIO`, `SITIO_URL`, `MEDIOS_BASE_URL` (**obligatoria**, https, origen público aparte; sin valor por defecto al bucket por defecto), `MEDIOS_BUCKET_PUBLICO` (**obligatoria**: bucket público donde se escriben los derivados, solo bajo `tenants/<t>/publico/medios/`; distinto del bucket por defecto; ver `pase-a-staging.md` 9.5),
`FUNCIONES_SERVICE_ACCOUNT` (vacío = cuenta por defecto; en producción, una dedicada), `PROXY_SALTOS` (`2`), `FFMPEG_PATH`, `FFPROBE_PATH`, `CONTACTO_MAXIMO` (`5`),
`CONTACTO_VENTANA_SEG` (`600`), `NOVUCHAT_MAXIMO_POR_MINUTO` (`120`), `DISPONIBILIDAD_MAXIMO_POR_MINUTO` (`60`), `CONTACTO_MAXIMO_POR_MINUTO` (`30`, límite en memoria por instancia y origen de `/api/contacto`, antes de App Check). Fuera del emulador y de las pruebas, `LIMITE_TASA_SAL` y
`MEDIOS_BASE_URL` y `MEDIOS_BUCKET_PUBLICO` faltantes o inválidos hacen fallar la API (`ConfiguracionIncompleta`) y, además, impiden que arranque cualquier función que use el entorno (eventos, cotización, limpieza y medios), no solo medios. Los modos `simulado` solo funcionan en el emulador (`FUNCTIONS_EMULATOR`) o con `PLATAFORMA_PRUEBAS=1`: en la nube lanzan al arrancar.

En las rutas sin token de usuario (sitio, contacto y pedido firmado) el tenant sale del host: `x-forwarded-host` de un solo valor, nunca `host`, resuelto por `plataforma/coordinador/dominios.ts` contra `dominios/{host}`; sin mapeo, `404`. Los parámetros `TENANT_ID` y `P_TENANT_ID` ya no existen. El catálogo y el inventario toman el tenant del token.
Riesgo R1: qué cabecera de host llega tras Firebase Hosting no está confirmado en la documentación oficial; se verifica tras el despliegue a staging (`docs/produccion/pase-a-staging.md`, §11). Firma de pedidos: cada tenant firma con su clave (`tenants/{t}.firmaPedidos`: `derivada` del maestro, o `heredada`/ausente = el maestro); la compuerta que limita los hosts de los tenants heredados está en `docs/produccion/dominios-de-tenant.md`.

Construcción: `node plataforma/funciones/scripts/empaquetar.mjs` genera `dist/funciones/` (un `index.js` empaquetado con esbuild y un `package.json` con las
dependencias de ejecución de versión exacta y su `package-lock.json`, que Cloud Build usa con `npm ci` y el CI analiza con osv-scanner). `firebase.json` lo declara como `source` y lo ejecuta como `predeploy`.

Hosting: dos sitios con **targets** (`sitio` → `dist/website`, `panel` → `dist/panel`); el CI hace `firebase target:apply hosting sitio|panel`
con los ids de las variables de Environment `FIREBASE_SITE_SITIO` y `FIREBASE_SITE_PANEL` (nunca en el repositorio). La CSP del sitio se sella en
cada build (`dist/website/_cabeceras.json`) y `pnpm build` la compone con `componer-hosting.mjs` en `dist/firebase.json`, que el CI usa al
desplegar (sin sello, rige la CSP base estricta). Parámetros en el despliegue: el CI los escribe desde variables y los pasa por
`FUNCIONES_PARAMETROS` (contrato pendiente en `empaquetar.mjs`; ver `docs/arquitectura/decisiones.md`). Procedimiento completo: `pase-a-staging.md`.
`FIREBASE_DEPLOY_ONLY` coherente con este `firebase.json`: en producción `hosting,functions,firestore,storage`; en staging `hosting:panel,functions,firestore,storage`, porque el sitio público de cada tenant (un sitio de Hosting por tenant, `dist/firebase.json` con una sola entrada) lo despliega `reconstruir-sitio.yml` (`reconstruccion-sitio.md`) y el CI lo impide con `scripts/sitios-tenant.mjs validar-solo`.

Índices (`firestore.indexes.json`; **el emulador no exige índices compuestos, así que una consulta sin índice solo falla en la nube**):

| Consulta | Índice |
|---|---|
| `subidas` por `estado` + `venceEn` | `subidas (estado, venceEn)` |
| `movimientos` por `productoId`, `fecha` desc | `movimientos (productoId, fecha desc)` |
| `movimientos` por `tipo`, `fecha` desc | `movimientos (tipo, fecha desc)` (nuevo) |
| `movimientos` por `por` (usuario), `fecha` desc | `movimientos (por, fecha desc)` (nuevo) |
| `auditoria` por `accion`, `en` desc | `auditoria (accion, en desc)` (nuevo) |
| `auditoria` por `uid`, `en` desc | `auditoria (uid, en desc)` (nuevo) |
| `auditoria` y `movimientos` solo por rango de fecha (`en` / `fecha`) | campo único (automático) |
| `ventas` del vendedor / del turno | `ventas (cajeroUid, creadoEnMs desc)`, `(turnoId, creadoEnMs desc)`, `(cajeroUid, turnoId, creadoEnMs desc)` |
| `pos.exportarVentasCsv` (rango de `creadoEnMs`, orden ascendente) | campo único (automático): filtro de rango y orden sobre el mismo campo |
| `aprobaciones_descuento` por estado / por solicitante | `(estado, solicitadoEnMs desc)`, `(solicitadoPor, estado, solicitadoEnMs desc)` |
| `movimientos_caja` de un turno | `(turnoId, creadoEnMs desc)` y `(turnoId, creadoEnMs asc)` |
| `creditos` por estado | `(estado, creadoEnMs desc)` |
| `multas` por estado (`pos.multas`) / de un vendedor (`pos.misMultas`) | `multas (estado, creadoEnMs desc)`, `multas (vendedorUid, creadoEnMs desc)` y `multas (vendedorUid, estado, creadoEnMs desc)` (nuevos, D12b; el último sirve a `misMultas` con estado); `reporteMultas` usa el rango sobre `creadoEnMs` (campo único) |
| `creditos` del vendedor | `(cajeroUid, creadoEnMs desc)` y `(cajeroUid, estado, creadoEnMs desc)` |
| `inventarios.series` (`productoId` + `ubicacionId` + `estado`) y `buscarSerie` (`serie` + `productoId`) | ninguno: solo igualdades, que Firestore resuelve combinando los índices de campo único; el orden por serie se hace en memoria |
| `reconstrucciones` por estado | `(estado, solicitadaEnMs asc)` |
| `recibos` por número (prefijo) o por fecha | campo único (automático) |
| `proformas` por `numero` o por `fecha` | campo único (automático) |
| TTL de `limitesTasa.expiraEn` | `fieldOverrides` con `ttl: true` |

Los cuatro índices nuevos (`movimientos` por `tipo` y por `por`; `auditoria` por `accion` y por `uid`, todos con orden descendente por fecha)
respaldan filtros que hoy el servidor aplica **en memoria** sobre las últimas 1000 filas (`inventarios.movimientos` con `tipo`/`uid`;
`consola.auditoria` con `accion`/`uid`). Con ellos esas consultas pueden pasar a consulta exacta (`where` + `orderBy` + `limit`) sin recorrer
el tope de 1000; ese cambio es del dueño de `plataforma/funciones/servidor` y no se hizo aquí (la nota de §3 sobre «sin índice compuesto
nuevo» deja de ser cierta cuando se haga). Con `accion` y `uid` a la vez, Firestore combina ambos índices. Los índices se despliegan con
`firebase deploy --only firestore:indexes` (el CI ya incluye `firestore` en `FIREBASE_DEPLOY_ONLY`) y tardan en construirse: despliéguelos
antes de activar la consulta exacta.

Pruebas contra el emulador: `pnpm test:funciones` (puertos de `firebase.json`; proyecto `demo-pruebas`; los secretos de la prueba se generan al vuelo). Corre con `APP_CHECK_EXIGIDO=true` (las ayudas envían un token del emulador) e incluye `pruebas/panel/emulador.test.ts` y `paquetes/panel/src/appcheck/appcheck.emulador.test.ts`; con `PRUEBAS_FUNCIONES_EXIGIR=1` ninguna se omite en silencio.

## 10. Decisiones, límites y hallazgos para el coordinador

- **Colección fuera de las reglas generadas:** el servidor (Admin SDK) escribe además `novuchatTokens` (raíz), `limitesTasa` (raíz), `tenants/{t}/alertas` y
  `tenants/{t}/reconstrucciones`. No están en ningún manifiesto, así que las reglas de Firestore las niegan al navegador (correcto). Si el panel debe **leerlas
  directo** (alertas), hace falta declararlas en un manifiesto; mientras tanto se leen por `consola.alertas`.
- **Contrato del catálogo:** «`precio` (unidades) y `precioCentavos` (mismo entero)» es ambiguo; se implementó `precio` = monto decimal y `precioCentavos` = ese monto × 100.
- **Enlace del PDF:** `enviarRecibo` guarda el PDF en una ruta privada y firma una URL v4 de hasta 7 días; el enlace de WhatsApp caduca a los 7 días. La cuenta de servicio de
  las funciones necesita el rol «Creador de tokens de cuenta de servicio» sobre sí misma para firmar.
- **Excel:** no hay lector de `.xlsx` (puerto `LectorHojas` sin implementación); solo CSV.
- **Catálogo de NovuChat y productos sin control de stock:** un producto activo que no controla stock sale con `stock: null` y `disponible: true` (antes `stock: 0`, que el
  asistente leía como agotado). Todos los ítems llevan `disponible` (regla única de Inventarios). Cambio de contrato a confirmar con la sesión de NovuChat.
- **Sitio y redondeo:** `GET /api/sitio/v1/publicado` entrega además `redondeo` (de `tenants/{t}/config/redondeo`); ver `reconstruccion-sitio.md`.
- **Eventos fuera de contrato:** el bus valida el contrato completo (`validarEvento`); un evento inválido se registra y se descarta sin relanzar.
- **Origen del límite de tasa:** último salto confiable de `X-Forwarded-For` (`PROXY_SALTOS`, 2 detrás de Hosting + GFE); jamás `Fastly-Client-IP` ni el primer elemento. Además hay un límite en
  memoria por instancia antes de autenticar (NovuChat), de leer (`/api/disponibilidad`) y de verificar App Check (`/api/contacto`, `CONTACTO_MAXIMO_POR_MINUTO`); el límite de Firestore
  de `/api/contacto` va después de App Check, con token de un solo uso (`consume: true`; el sitio pide un token nuevo por envío con `getLimitedUseToken`, proveedor `cbAppCheck`).
- **Vistas por producto:** `vistasProducto/{productoId}` en `tenants/{t}/…` guarda el contador; solo lo escribe el servidor (`/api/vista`), las reglas lo niegan al cliente. El límite por origen y producto y el tope global por instancia viven en memoria, antes de escribir, y no guardan la IP.
- **Configuración en la nube pendiente:** App Check, reCAPTCHA Enterprise, IAM y secretos no se crearon (§11).

## 11. Qué debe autorizar Andres (lo ejecuta Claude con su «sí»)

Guion paso a paso con los comandos exactos: `pase-a-staging.md`.

1. Crear los tres secretos en Secret Manager del proyecto de staging y dar acceso a la cuenta de servicio de las funciones.
2. Primer despliegue a staging de `functions`, `hosting`, `firestore` (reglas e índices) y `storage` (reglas), y la variable `FIREBASE_DEPLOY_ONLY`.
3. Crear en staging los dos sitios de Hosting y aplicar los targets.
4. Registrar App Check (reCAPTCHA Enterprise) y la clave de sitio; fijar `APP_CHECK_EXIGIDO=true` y `RECAPTCHA_CLAVE_SITIO`.
5. Registrar el token de NovuChat (`token-novuchat.mjs registrar --tenant <tenant> --proyecto <proyecto>`, con `NOVUTIENDA_AMBIENTE=staging`, `GCP_PROJECT_ID_STAGING` y `GOOGLE_CLOUD_PROJECT` definidos; el tenant debe estar activo) y entregárselo a n8n sin mostrarlo.
6. Crear la alerta de Cloud Monitoring y su canal de correo (`alertas.md`).
7. Activar la política TTL de `limitesTasa.expiraEn` (viene en `firestore.indexes.json`).
8. Confirmar en staging que el runtime trae ffmpeg con `libx264` (humo con un `.mp4` y un `.webm` reales) y decidir D2 y D3 del video (`decisiones.md`, 11/11/2026).


## Índices de las agregaciones de `resumenTurno`

`resumenTurno` consulta `ventas` con igualdades sobre `turnoId`, `moneda` y `estado` y agrega con `count()`, `sum('subtotal')` y `sum('total')`; la cantidad de ventas con descuento usa además `descuento.monto > 0`. El emulador no exige índices compuestos, así que esto se confirma en staging (un `FAILED_PRECONDITION` trae el enlace del índice exacto). Índices esperados en `ventas` (alcance COLLECTION): `(turnoId, moneda, estado, total)`, `(turnoId, moneda, estado, subtotal)` y `(turnoId, moneda, estado, descuento.monto)`. La lectura de `anulaciones` por `turnoIdReembolso ==` usa solo el índice de campo único.
