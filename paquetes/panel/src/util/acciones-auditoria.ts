// Nombre legible de cada acción de la auditoría, para el Registro del sistema (Central). Solo texto de presentación: el
// código sigue siendo el dato. Lo que no esté aquí se muestra por su grupo («Inventario: …») o como «Otra acción».

const NOMBRES: Readonly<Record<string, string>> = {
  'panel.inicio-sesion': 'Inicio de sesión',
  'pos.turno.abrir': 'Apertura de caja',
  'pos.venta': 'Venta',
  'pos.venta.confirmar': 'Venta cobrada',
  'pos.carrito.crear': 'Carrito nuevo',
  'pos.aprobacion.solicitar': 'Pedido de aprobación',
  'pos.anulacion.solicitar': 'Pedido de anulación',
  'pos.anulacion.aprobar': 'Venta anulada',
  'pos.credito.cobrar': 'Cobro de crédito',
  'pos.config.guardar': 'Datos de la caja guardados',
  'inventarios.ingreso': 'Ingreso de mercadería',
  'inventarios.traspaso': 'Traspaso entre almacenes',
  'inventarios.ajuste': 'Ajuste de existencia',
  'inventarios.merma-solicitar': 'Merma solicitada',
  'inventarios.conteo-abrir': 'Conteo abierto',
  'inventarios.conteo-linea': 'Conteo: línea contada',
  'inventarios.conteo-cerrar': 'Conteo cerrado',
  'inventarios.conteo-cancelar': 'Conteo cancelado',
  'inventarios.producto-crear': 'Producto creado',
  'inventarios.importar-csv': 'Importación de productos',
  'inventarios.ubicacion-crear': 'Almacén creado',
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
  'ficha.guardar': 'Ficha web guardada',
  'medio.subir': 'Foto subida',
  'medio.borrar': 'Foto borrada',
  'logo.quitar': 'Logo quitado',
  'seccion.eliminar': 'Sección del sitio eliminada',
  'seccion.ordenar': 'Secciones del sitio reordenadas',
  'carrusel.guardar': 'Carrusel guardado',
  'sitio.config': 'Configuración del sitio',
  'sitio.negocio.guardar': 'Datos del negocio guardados',
  'sitio.publicar': 'Sitio publicado',
  'miembro.invitar': 'Invitación enviada',
  'miembro.reenviar-invitacion': 'Invitación reenviada',
  'miembro.anular-invitacion': 'Invitación anulada',
  'miembro.activar': 'Cuenta activada',
  'redondeo.fijar': 'Redondeo cambiado',
};

const GRUPOS: Readonly<Record<string, string>> = {
  pos: 'Venta y caja', inventarios: 'Inventario', recibos: 'Recibos', miembro: 'Usuarios', sitio: 'Sitio', ficha: 'Sitio', medio: 'Sitio',
  seccion: 'Sitio', carrusel: 'Sitio', logo: 'Sitio', producto: 'Productos', redondeo: 'Precios', tenant: 'Negocio', panel: 'Panel',
};

/** Acciones que el filtro del Registro ofrece, en el orden del diccionario. */
export const ACCIONES_REGISTRO: readonly { codigo: string; nombre: string }[] = Object.entries(NOMBRES).map(([codigo, nombre]) => ({ codigo, nombre }));

export function nombreAccion(codigo: string): string {
  const n = NOMBRES[codigo];
  if (n !== undefined) return n;
  const grupo = GRUPOS[codigo.split('.')[0] ?? ''];
  return grupo === undefined ? 'Otra acción' : `${grupo}: otra acción`;
}
