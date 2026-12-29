// Nombre legible de cada acción de la auditoría, para el Registro del sistema (Central). Solo texto de presentación: el
// código sigue siendo el dato. Lo que no esté aquí se muestra por su grupo («Inventario: …») o como «Otra acción».

/** Valor con el que el servidor marca una venta por WhatsApp: origen, turno, caja, vendedor y autor de sus acciones. */
export const ORIGEN_WHATSAPP = 'whatsapp';
export const TEXTO_WHATSAPP = 'WhatsApp';

const NOMBRES: Readonly<Record<string, string>> = {
  'panel.inicio-sesion': 'Inicio de sesión',
  'pos.turno.abrir': 'Apertura de caja',
  'pos.turno.cerrar': 'Cierre de caja',
  'pos.turno.cerrar_forzado': 'Cierre forzado de caja',
  'pos.venta': 'Venta',
  'pos.venta.confirmar': 'Venta cobrada',
  'pos.carrito.crear': 'Carrito nuevo',
  'pos.carrito.cancelar': 'Carrito cancelado',
  'pos.carrito.cancelar_forzado': 'Carrito cancelado al cerrar la caja',
  'pos.aprobacion.solicitar': 'Pedido de aprobación',
  'pos.aprobacion.aprobar': 'Aprobación concedida',
  'pos.aprobacion.rechazar': 'Aprobación rechazada',
  'pos.anulacion.solicitar': 'Pedido de anulación',
  'pos.anulacion.aprobar': 'Venta anulada',
  'pos.anulacion.rechazar': 'Pedido de anulación rechazado',
  'pos.venta.whatsapp': 'Venta por WhatsApp',
  'pos.venta.unir-pedido': 'Pedido de WhatsApp unido a una venta',
  'pos.venta.desunir-pedido': 'Pedido de WhatsApp separado de una venta',
  'pos.anulacion.whatsapp': 'Venta por WhatsApp anulada',
  'pos.credito.cobrar': 'Cobro de crédito',
  'pos.caja.ingreso': 'Ingreso de dinero a la caja',
  'pos.caja.egreso': 'Egreso de dinero de la caja',
  'pos.caja.deposito': 'Depósito en banco',
  'pos.caja.deposito_anular': 'Depósito en banco anulado',
  'pos.tipos_caja.guardar': 'Tipos de ingreso y egreso guardados',
  'pos.multa.imponer': 'Multa impuesta',
  'pos.multa.pagar': 'Multa pagada en caja',
  'pos.multa.anular': 'Multa anulada',
  'pos.config.guardar': 'Datos de la caja guardados',
  'inventarios.ingreso': 'Ingreso de mercadería',
  'inventarios.traspaso': 'Traspaso entre almacenes',
  'inventarios.ajuste': 'Ajuste de existencia',
  'inventarios.merma-solicitar': 'Merma solicitada',
  'inventarios.merma-aprobar': 'Merma aprobada',
  'inventarios.merma-rechazar': 'Merma rechazada',
  'inventarios.conteo-abrir': 'Conteo abierto',
  'inventarios.conteo-linea': 'Conteo: línea contada',
  'inventarios.conteo-cerrar': 'Conteo cerrado',
  'inventarios.conteo-cancelar': 'Conteo cancelado',
  'inventarios.producto-crear': 'Producto creado',
  'inventarios.producto-actualizar': 'Producto modificado',
  'inventarios.producto-precio': 'Cambio de precio del producto',
  'inventarios.importar-csv': 'Importación de productos',
  'inventarios.ubicacion-crear': 'Almacén creado',
  'inventarios.salida-venta': 'Salida de inventario por una venta',
  'inventarios.salida-pedido': 'Salida de inventario por un pedido de WhatsApp',
  'inventarios.reversion-venta': 'Devolución al inventario por una venta anulada',
  'inventarios.reversion-pedido': 'Devolución al inventario por un pedido anulado',
  'inventarios.pedido-rechazado': 'Pedido de WhatsApp rechazado por falta de existencia',
  'inventarios.pedido-anulado': 'Pedido de WhatsApp anulado',
  'inventarios.pedido-descartado-anulado': 'Pedido de WhatsApp anulado antes de confirmarse',
  'producto.precio': 'Cambio de precio',
  'recibos.emitir': 'Recibo emitido',
  'recibos.enviar': 'Recibo enviado por WhatsApp',
  'recibos.anular': 'Recibo anulado',
  'recibos.anulacion-pendiente': 'Anulación de recibo pendiente',
  'recibos.factura-suma': 'Factura asociada',
  'recibos.plantilla.guardar': 'Plantilla del recibo guardada',
  'proformas.emitir': 'Cotización emitida',
  'proformas.cuentas.guardar': 'Cuentas de cobro guardadas',
  'ficha.guardar': 'Ficha web guardada',
  'medio.subir': 'Foto subida',
  'medio.borrar': 'Foto borrada',
  'logo.quitar': 'Logo quitado',
  'seccion.crear': 'Sección del sitio creada',
  'seccion.editar': 'Sección del sitio editada',
  'seccion.eliminar': 'Sección del sitio eliminada',
  'seccion.ordenar': 'Secciones del sitio reordenadas',
  'carrusel.guardar': 'Carrusel guardado',
  'sitio.config': 'Configuración del sitio',
  'sitio.negocio.guardar': 'Datos del negocio guardados',
  'sitio.publicar': 'Sitio publicado',
  'sitio.negocio.sembrar': 'Datos del negocio cargados por NovuTienda',
  'miembro.invitar': 'Invitación enviada',
  'miembro.reenviar-invitacion': 'Invitación reenviada',
  'miembro.anular-invitacion': 'Invitación anulada',
  'miembro.invitacion-vencida': 'Invitación vencida',
  'miembro.invitacion-sin-efecto': 'Invitación sin efecto',
  'miembro.activar': 'Cuenta activada',
  'miembro.revertir-activacion': 'Activación de cuenta revertida',
  'miembro.asignar-rol': 'Rol asignado',
  'miembro.quitar-rol': 'Rol quitado',
  'miembro.revertir-rol': 'Cambio de rol revertido',
  'miembro.asignar-primer-adm': 'Primer administrador asignado',
  'redondeo.fijar': 'Redondeo cambiado',
  'tipoCambio.manual.fijar': 'Tipo de cambio manual cargado',
  'tipoCambio.manual.quitar': 'Volvió al tipo de cambio del banco central',
  'dominio.asignar': 'Dominio web asignado',
  'dominio.reasignar': 'Dominio web pasado a otro negocio',
  'dominio.eliminar': 'Dominio web quitado',
  'tenant.plan': 'Plan del negocio cambiado',
  'tenant.estado': 'Estado del negocio cambiado',
  'tenant.url-sitio': 'Dirección del sitio del negocio fijada',
  // Copia de seguridad (D8): cada parte que se descarga queda registrada aparte.
  'pos.respaldo-descargado': 'Copia de seguridad: ventas y caja descargadas',
  'recibos.respaldo-descargado': 'Copia de seguridad: recibos descargados',
  'inventarios.descarga-total': 'Copia de seguridad: inventario descargado',
  'sistema.respaldo-auditoria': 'Copia de seguridad: registro del sistema descargado',
};

/**
 * Códigos que el servidor ya no escribe pero siguen en registros viejos (la consola creaba y editaba productos hasta el
 * 12/11/2026, #88). Se nombran igual que su equivalente actual y no se ofrecen en el filtro, para no repetir opciones.
 */
const HISTORICOS: Readonly<Record<string, string>> = {
  'producto.crear': 'Producto creado',
  'producto.editar': 'Producto modificado',
};

const GRUPOS: Readonly<Record<string, string>> = {
  pos: 'Venta y caja', inventarios: 'Inventario', recibos: 'Recibos', proformas: 'Cotizaciones', miembro: 'Usuarios', sitio: 'Sitio', ficha: 'Sitio', medio: 'Sitio',
  seccion: 'Sitio', carrusel: 'Sitio', logo: 'Sitio', producto: 'Productos', redondeo: 'Precios', tipoCambio: 'Precios', tenant: 'Negocio', panel: 'Panel', sistema: 'Sistema', dominio: 'Sitio',
};

/** Acciones que el filtro del Registro ofrece, en el orden del diccionario. */
export const ACCIONES_REGISTRO: readonly { codigo: string; nombre: string }[] = Object.entries(NOMBRES).map(([codigo, nombre]) => ({ codigo, nombre }));

/**
 * Autores que no son personas. Los pedidos que llegan por NovuChat quedan a nombre del actor de sistema del módulo de
 * inventarios (`ACTOR_SISTEMA` de `@novutienda/inventarios`; Central no lo importa, por eso el valor está aquí y
 * `pruebas/panel/nombres-registro.test.ts` exige que coincidan).
 */
export const AUTORES_SISTEMA: Readonly<Record<string, string>> = {
  'sistema-pedidos': 'NovuChat (WhatsApp)',
  [ORIGEN_WHATSAPP]: TEXTO_WHATSAPP,
};

/** Texto del autor cuando no es una persona del comercio: NovuChat o el operador de NovuTienda (`operador`, `operador:<cuenta>`). */
export function autorSistema(uid: string): string | undefined {
  const fijo = AUTORES_SISTEMA[uid];
  if (fijo !== undefined) return fijo;
  return uid === 'operador' || uid.startsWith('operador:') ? 'NovuTienda (operador)' : undefined;
}

/** Rol en palabras, igual en el Registro del sistema y en el Registro de acciones de Inventario. Un rol desconocido sale tal cual. */
export const ROL_TEXTO: Readonly<Record<string, string>> = { caj: 'Vendedor', sup: 'Supervisor', adm: 'Administrador', propietario: 'Operador de NovuTienda' };

export const textoRol = (rol: string): string => ROL_TEXTO[rol] ?? rol;

export function nombreAccion(codigo: string): string {
  const n = NOMBRES[codigo] ?? HISTORICOS[codigo];
  if (n !== undefined) return n;
  const grupo = GRUPOS[codigo.split('.')[0] ?? ''];
  return grupo === undefined ? 'Otra acción' : `${grupo}: otra acción`;
}
