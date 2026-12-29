// Errores del contrato y su traducción a mensajes legibles. El servidor real responde con un HttpsError cuyo `code` es el
// de Firebase Functions, cuyo `message` es el del error tipado del módulo (apto para el usuario, en español) y cuyos
// `details` pueden traer `faltantes` (stock), `campos` (rutas inválidas, nunca valores), `detalles` (filas de una
// importación) y `clave`/`tope` (límite del plan). El servidor real envía SIEMPRE `details.codigo` (código del módulo en
// kebab-case): el panel mapea el mensaje por ese código. Si el código no tiene mensaje propio (los del borde, como
// `solicitud-invalida`, o uno nuevo), se usa el mensaje que el servidor controla.

import type { CarritoGuardado } from './tipos.js';

export interface DetalleError {
  readonly codigo?: string;
  /** Stock insuficiente con faltantes ocultos por un conteo abierto: no hay lista, ids ni cantidades. */
  readonly faltantesOcultos?: boolean;
  /** Almacén con conteo abierto que bloquea un traspaso (`conteo-abierto`). */
  readonly ubicacionId?: string;
  readonly conteoId?: string;
  readonly abiertoEn?: string | null;
  /** Faltantes de stock (StockInsuficiente). */
  readonly faltantes?: readonly { readonly productoId: string; readonly almacenId: string; readonly pedido: number; readonly disponible?: number; readonly productoNombre?: string; readonly almacenNombre?: string }[];
  /** Mensajes por campo o fila (ErrorConsola.detalles). */
  readonly detalles?: readonly string[];
  /** Rutas de los campos inválidos de `datos` (esquema estricto del servidor; nunca los valores). */
  readonly campos?: readonly string[];
  /** Límite del plan alcanzado (`resource-exhausted`). */
  readonly clave?: string;
  readonly tope?: number;
  /** `carrito-conflicto`: el carrito vigente en el servidor (versión y contenido actuales). */
  readonly carrito?: CarritoGuardado;
  /** `carritos-abiertos`: carritos que bloquean el cierre del turno. */
  readonly carritos?: readonly { readonly carritoId: string; readonly etiqueta: string }[];
}

export class ErrorApi extends Error {
  constructor(
    readonly codigoHttps: string,
    mensaje: string,
    readonly detalle: DetalleError = {},
  ) {
    super(mensaje);
    this.name = 'ErrorApi';
  }
}

const POR_CODIGO_MODULO: Readonly<Record<string, string>> = {
  // POS
  'entrada-invalida': 'Hay datos que no son válidos. Revise el formulario.',
  'no-autorizado': 'No tiene permiso para esta acción.',
  'dato-corrupto': 'Hay un dato guardado que no se puede leer. Avise al administrador.',
  'sin-turno': 'No hay un turno abierto. Abra el turno para vender.',
  'turno-ajeno': 'El turno abierto es de otra persona.',
  'turno-no-abierto': 'Ese turno ya está cerrado.',
  'turno-ya-abierto': 'Ya hay un turno abierto en la caja.',
  'request-en-uso': 'Esa operación ya se registró con otros datos. Vuelva a empezar.',
  'precio-alterado': 'El precio cambió mientras vendía. Revise el carrito y vuelva a cobrar.',
  'producto-inexistente': 'El producto no existe.',
  'producto-inactivo': 'El producto está inactivo.',
  'sin-precio': 'El producto no tiene precio en esta lista (a consultar).',
  'series-invalidas': 'Indique una serie distinta por cada unidad.',
  'descuento-sin-aprobacion': 'El descuento supera su tope: pida la aprobación de un supervisor.',
  'aprobacion-inexistente': 'La aprobación no existe.',
  'aprobacion-no-aprobada': 'La aprobación todavía no fue aprobada.',
  'aprobacion-usada': 'Esa aprobación ya se usó.',
  'aprobacion-vencida': 'La aprobación venció. Solicite otra.',
  'aprobacion-no-coincide': 'La aprobación no corresponde a este descuento o crédito.',
  autoaprobacion: 'Nadie puede aprobar su propia solicitud.',
  'pagos-invalidos': 'Los pagos no suman el total o no son válidos. Revíselos.',
  'medio-no-habilitado': 'Ese medio de pago no está habilitado.',
  'conteo-faltante': 'Falta contar el efectivo de una moneda.',
  'egreso-excede-efectivo': 'El egreso es mayor que el efectivo disponible en esa moneda.',
  'venta-inexistente': 'La venta no existe.',
  'venta-ya-anulada': 'La venta ya está anulada.',
  'anulacion-en-novuchat': 'Esta venta es de un pedido de WhatsApp: para anularla, anule el pedido en NovuChat.',
  'movimiento-inexistente': 'El depósito no existe.',
  'movimiento-ya-anulado': 'Ese depósito ya está anulado.',
  'multa-inexistente': 'La multa no existe.',
  'multa-no-pendiente': 'Esa multa ya no está pendiente: se pagó o se anuló.',
  automulta: 'Nadie puede multarse a sí mismo.',
  'multa-propia': 'No puede anular una multa que le impusieron a usted.',
  'multa-supera-tope': 'El monto supera el tope de multa de esa moneda. Pida a un administrador que la imponga.',
  'anulacion-sin-solicitud': 'La venta no tiene una solicitud de anulación pendiente. Quizá otra persona ya la resolvió: actualice la lista.',
  'credito-inexistente': 'El crédito no existe.',
  'credito-saldo-insuficiente': 'El cobro es mayor que el saldo del crédito.',
  'carritos-abiertos': 'Hay ventas en espera sin cobrar ni cancelar. Cóbrelas o cancélelas antes de cerrar el turno.',
  'carrito-inexistente': 'El carrito no existe.',
  'carrito-cerrado': 'Ese carrito ya no está abierto.',
  'carrito-ajeno': 'Ese carrito es de otra persona.',
  'carrito-conflicto': 'El carrito cambió desde otra pantalla. Se muestra la versión vigente.',
  'limite-carritos': 'Hay demasiadas ventas en espera en este turno. Cobre o cancele alguna.',
  // Tipo de cambio manual
  'salto-sin-confirmar': 'El valor cambia más del 5 % respecto del vigente. Confirme que es correcto para guardarlo.',
  'carga-no-autorizada': 'Solo un administrador que entró con correo y contraseña, o el propietario con Google, puede cambiar el tipo de cambio.',
  'confirmacion-requerida': 'Falta confirmar la operación.',
  'sin-manual': 'No hay un tipo de cambio manual vigente: ya rige el del banco central.',
  'limite-tipo-cambio': 'Se hicieron demasiados cambios del tipo de cambio. Intente de nuevo más tarde.',
  // Redondeo de precios
  'redondeo-conflicto': 'Otra persona cambió el redondeo mientras usted lo editaba. Se muestran las reglas actuales: revíselas y vuelva a intentarlo.',
  'redondeo-regla-invalida': 'Alguna de las reglas de redondeo no es válida. Revise cada moneda.',
  // Consola
  'no-encontrado': 'No se encontró lo que buscaba.',
  conflicto: 'Eso ya existe o está en uso. Revise los datos.',
  limite: 'Se alcanzó un límite del plan. Si necesita más, avise al administrador.',
  'cuota-excedida': 'Se superó la cuota de almacenamiento (10 GB).',
  'tipo-no-permitido': 'El archivo no es de un tipo permitido. Elija otro archivo.',
  estado: 'La acción no se puede hacer en el estado actual.',
  'contador-corrupto': 'Hay un contador dañado. Avise al administrador.',
  procesamiento: 'No se pudo procesar el archivo. Pruebe con otro o vuelva a intentarlo más tarde.',
  'no-disponible': 'El servicio no está disponible por ahora. Intente de nuevo más tarde.',
  // Identidad
  anonimo: 'Debe iniciar sesión con su correo.',
  proveedor: 'Esa cuenta no puede iniciar sesión así.',
  claim: 'No se pudo actualizar el rol. Intente de nuevo.',
  'correo-no-verificado': 'Verifique su correo para continuar.',
  jerarquia: 'Solo el propietario de la plataforma puede cambiar a un administrador.',
  'correo-no-enviado': 'La invitación quedó registrada, pero no se pudo enviar el correo. Use Reenviar.',
  'limite-invitaciones': 'Se enviaron demasiadas invitaciones. Intente de nuevo en una hora.',
  'ultimo-adm': 'No se puede quitar al último administrador.',
  'no-miembro': 'Esa persona no pertenece al negocio.',
  concurrencia: 'Otra persona cambió lo mismo al mismo tiempo. Intente de nuevo.',
  // Inventarios
  'stock-insuficiente': 'No hay existencias suficientes.',
  'conteo-abierto': 'No se puede traspasar desde ni hacia un almacén mientras tiene un conteo abierto. Puede hacerlo un administrador o esperar al cierre.',
  'existencias-ocultas': 'Este filtro no está disponible mientras hay un conteo abierto.',
  'serie-no-disponible': 'Esa serie no está disponible en ese almacén.',
  'operacion-conflicto': 'Esa operación ya se hizo con otros datos. Vuelva a empezar.',
  'sin-permiso': 'No tiene permiso para esta acción.',
  'estado-invalido': 'La acción no se puede hacer en el estado actual.',
  'limite-del-plan': 'Se alcanzó el límite del plan.',
  // Recibos
  'recibo-no-encontrado': 'No se encontró el comprobante.',
  'plantilla-invalida': 'La plantilla del recibo tiene datos inválidos.',
  'accion-no-permitida': 'Esa acción no está permitida para este comprobante.',
  // Cotizaciones
  'moneda-no-ofrecida': 'Su comercio no vende en esa moneda.',
  'descuento-excede-tope': 'El descuento supera el máximo permitido para su rol.',
  'cuenta-inexistente': 'Elija una cuenta de cobro activa que sirva para esta cotización.',
  'sin-existencias': 'No hay existencias suficientes para cotizar esa cantidad.',
  'importes-cambiaron': 'Los importes cambiaron desde que los vio. Revise el nuevo total y vuelva a emitir.',
  'cuentas-cambiaron': 'Otra persona cambió las cuentas de cobro. Cierre, revíselas y vuelva a intentar.',
  'proforma-inexistente': 'La cotización no existe.',
  // Encendido por tenant (L2-6): el servidor rechaza las acciones de un módulo apagado.
  'modulo-apagado': 'Este módulo no está habilitado para su negocio.',
};

const POR_CODIGO_HTTPS: Readonly<Record<string, string>> = {
  unauthenticated: 'Su sesión venció. Inicie sesión de nuevo.',
  'permission-denied': 'No tiene permiso para esta acción.',
  'invalid-argument': 'Hay datos que no son válidos. Revise el formulario.',
  'not-found': 'No se encontró lo que buscaba.',
  'already-exists': 'Esa operación ya se hizo con otros datos.',
  'failed-precondition': 'La acción no se puede hacer en este momento.',
  'resource-exhausted': 'Se alcanzó un límite. Intente más tarde.',
  unavailable: 'No hay conexión con el servidor. Revise su internet e intente de nuevo.',
  'deadline-exceeded': 'El servidor tardó demasiado. Intente de nuevo.',
  internal: 'Ocurrió un error inesperado. Intente de nuevo.',
};

/**
 * Códigos HTTPS cuyo `message` el servidor controla (errores tipados de los módulos, aptos para el usuario). Los demás
 * (`internal`, `unavailable`, `unauthenticated`, `aborted`…) llevan texto genérico o técnico y se reemplazan por el del panel.
 */
const CON_MENSAJE_DEL_SERVIDOR: ReadonlySet<string> = new Set(['failed-precondition', 'not-found', 'already-exists', 'permission-denied', 'invalid-argument', 'resource-exhausted']);

/**
 * Códigos del módulo cuyo texto fijo del panel es demasiado vago: se prefiere el mensaje preciso del servidor
 * («Falta el motivo», «El conteo c1 no está abierto»…) cuando existe y es de los que el servidor controla.
 */
const PREFIERE_MENSAJE_DEL_SERVIDOR: ReadonlySet<string> = new Set(['entrada-invalida', 'conflicto', 'estado', 'estado-invalido', 'no-encontrado', 'limite', 'cuota-excedida', 'procesamiento', 'tipo-no-permitido', 'no-disponible', 'series-invalidas', 'descuento-excede-tope']);

/** Texto que el usuario nunca debe ver: código HTTP entre corchetes, «campo desconocido», nombres internos (camelCase), una ruta de campo al inicio («ficha.titulo: …»; los dos puntos en medio de una frase son prosa) o valores vacíos. */
const TECNICO = /\[\d{3}\]|campo desconocido|\b[a-z]+[A-Z][A-Za-z]*\b|\bundefined\b|\bnull\b|^\s*[a-z][\w.[\]]*:\s/;
const esLegible = (t: string): boolean => t.trim() !== '' && !TECNICO.test(t);

export const MENSAJE_DATOS_NO_RECONOCIDOS =
  'No se pudo guardar: el panel envió un dato que el servidor no reconoce. Recargue la página e intente de nuevo; si sigue, avise al administrador.';

export const MENSAJE_GENERICO = 'Ocurrió un error inesperado. Intente de nuevo.';

/** Nombres de los almacenes para los mensajes (la capa de API no importa de las pantallas). */
const NOMBRE_ALMACEN_MENSAJE: Readonly<Record<string, string>> = { tienda: 'Tienda', 'deposito-1': 'Depósito 1', 'deposito-2': 'Depósito 2' };

export const MENSAJE_STOCK_OCULTO = 'No alcanza el stock de uno o más productos de esta operación. Durante un conteo abierto no se indica cuál.';
export const mensajeConteoAbierto = (almacen: string): string =>
  `No se puede traspasar desde ni hacia ${almacen} mientras tiene un conteo abierto. Puede hacerlo un administrador o esperar al cierre.`;

/** Mensaje legible para cualquier error (nunca el texto técnico del servidor). */
export function mensajeDeError(e: unknown): string {
  if (!(e instanceof ErrorApi)) return MENSAJE_GENERICO;
  // El SDK agrega « [NNN]» al final del mensaje: no es parte del motivo.
  const texto = e.message.replace(/\s\[\d{3}\]$/, '');
  const delServidorDisponible = CON_MENSAJE_DEL_SERVIDOR.has(e.codigoHttps) && esLegible(texto) ? texto.trim() : undefined;
  const codigo = e.detalle.codigo;
  // Validación inesperada del servidor (campos que el panel no debió enviar): el detalle técnico va solo al registro.
  const invalido = e.codigoHttps === 'invalid-argument' || codigo === 'entrada-invalida';
  if (invalido && ((e.detalle.campos?.length ?? 0) > 0 || [e.message, ...(e.detalle.detalles ?? [])].some((t) => /campo desconocido/i.test(t)))) {
    console.error('Validación rechazada por el servidor', { codigo, campos: e.detalle.campos, detalles: e.detalle.detalles, mensaje: e.message });
    return MENSAJE_DATOS_NO_RECONOCIDOS;
  }
  // Un `invalid-argument` con motivo legible (sin campos desconocidos) muestra ese motivo, no el texto genérico.
  if (invalido && delServidorDisponible !== undefined && codigo === 'entrada-invalida' && (e.detalle.detalles ?? []).length === 0) return delServidorDisponible;
  if (codigo === 'stock-insuficiente' && e.detalle.faltantesOcultos === true) return MENSAJE_STOCK_OCULTO;
  if (codigo === 'conteo-abierto') {
    const u = e.detalle.ubicacionId;
    return u === undefined ? (POR_CODIGO_MODULO['conteo-abierto'] ?? MENSAJE_GENERICO) : mensajeConteoAbierto(NOMBRE_ALMACEN_MENSAJE[u] ?? u);
  }
  let modulo = codigo === undefined ? undefined : POR_CODIGO_MODULO[codigo];
  if (codigo !== undefined && PREFIERE_MENSAJE_DEL_SERVIDOR.has(codigo) && delServidorDisponible !== undefined) modulo = delServidorDisponible;
  // El mismo código sirve al egreso de caja y al reembolso de una anulación: se distinguen por el mensaje del servidor.
  if (codigo === 'egreso-excede-efectivo' && /reembolso/i.test(e.message)) modulo = 'El reembolso en efectivo es mayor que el efectivo disponible en esa moneda de la caja.';
  // El mismo código sirve al descuento y a la anulación: la anulación se distingue por el mensaje del servidor.
  if (codigo === 'autoaprobacion' && /anulaci[oó]n/i.test(e.message)) modulo = 'No puedes aprobar la anulación de una venta que vendiste o pediste anular';
  const delServidor = modulo === undefined ? delServidorDisponible : undefined;
  let base = modulo ?? delServidor ?? POR_CODIGO_HTTPS[e.codigoHttps] ?? MENSAJE_GENERICO;
  const sinCodigoConFaltantes = e.detalle.codigo === undefined && e.codigoHttps === 'failed-precondition';
  if ((e.detalle.codigo === 'stock-insuficiente' || sinCodigoConFaltantes) && e.detalle.faltantes !== undefined && e.detalle.faltantes.length > 0) {
    if (sinCodigoConFaltantes) base = POR_CODIGO_MODULO['stock-insuficiente'] ?? base;
    const nombre = (x: { productoId: string; almacenId: string; productoNombre?: string; almacenNombre?: string }): string => `${x.productoNombre ?? x.productoId} en ${x.almacenNombre ?? x.almacenId}`;
    const faltantes = e.detalle.faltantes;
    if (faltantes.every((x) => x.disponible === undefined)) {
      // Conteo abierto y rol que no es `adm`: no se dice cuántas hay, solo que no alcanza.
      base = faltantes.map((x) => `No alcanza el stock de ${nombre(x)}.`).join(' ');
    } else {
      // Sin nombre se muestra el código del producto y del almacén (legibles): es mejor que no decir cuál falta.
      const f = faltantes.map((x) => (x.disponible === undefined ? `${nombre(x)}: no alcanza` : `${nombre(x)}: pidió ${x.pedido}, hay ${x.disponible}`)).join('; ');
      base = `${base} ${f}.`;
    }
  }
  const filas = (e.detalle.detalles ?? []).filter(esLegible);
  if (filas.length > 0) base = `${base} ${filas.join(' ')}`;
  return base;
}

/** Códigos del módulo conocidos (para pruebas de que cada código tiene mensaje). */
export const CODIGOS_CONOCIDOS: readonly string[] = Object.keys(POR_CODIGO_MODULO);
