/**
 * Textos de ayuda por pantalla del panel: la versión corta de cada capítulo del
 * manual (`docs/manual/`). Solo texto plano, sin HTML ni Markdown. La clave es
 * el id de la pantalla en el registro (`util/pantallas.generado.ts`).
 */
export interface TextoAyuda {
  readonly titulo: string;
  /** Uno o dos párrafos: para qué sirve la pantalla. */
  readonly parrafos: readonly string[];
  readonly pasos?: readonly string[];
  readonly ejemplo?: string;
  readonly botones?: readonly { readonly nombre: string; readonly que: string }[];
  readonly siFalla?: readonly { readonly problema: string; readonly solucion: string }[];
}

/** Clave = id de pantalla del registro, o `pantalla/pestaña` para una pestaña con texto propio. */
export const TEXTOS_AYUDA: Readonly<Record<string, TextoAyuda>> = {
  venta: {
    titulo: 'Venta',
    parrafos: [
      'Es la pantalla donde se vende: se abre la caja del día (el «turno»), se arman las ventas, se cobra, se entrega el recibo y, al terminar el día, se cierra la caja. Tres pestañas («Terminal», «Ing. y Egr. Excepcionales» y «Cierre de turno») necesitan que tenga la caja abierta.',
    ],
    pasos: [
      'Para empezar, cuente el efectivo de la caja, escriba el monto en cada moneda que use y pulse «Abrir turno».',
      'En «Terminal», busque el producto en «Buscar por nombre, SKU o marca» y pulse «Agregar». Revise «Almacén» y «Cantidad» en el carrito.',
      'Si el cliente pide un descuento, escriba el monto en «Descuento (monto)» y la razón en «Motivo del descuento». Si pasa su tope, pulse «Solicitar aprobación» y espere al supervisor.',
      'Pulse «Cobrar». Todo crédito que da un Vendedor necesita la aprobación del supervisor. En «Medio» elija cómo paga el cliente, escriba el monto y, con efectivo, lo recibido para ver el «Cambio a entregar». «Restante por cobrar» debe quedar en cero.',
      'Pulse «Confirmar cobro». Cuando aparezca «La venta se registró correctamente.», pulse «Imprimir» o «Preparar WhatsApp» y luego «Nueva venta».',
      'Para atender a otro cliente sin perder lo armado, pulse «Nuevo carrito». Puede tener hasta 10 abiertos.',
      'En «Ing. y Egr. Excepcionales» elija «Movimiento» (ingreso o egreso) y su «Tipo», y registre el dinero que entra o sale de la caja sin ser una venta. Para llevar efectivo al banco, elija egreso y el tipo de depósito en banco, escriba «Banco» y «N.º de comprobante» y pulse «Registrar»; un error lo anula otra persona en «Supervisión». Si le pusieron una multa, aparece en «Multas pendientes»: pulse «Cobrar en caja». En «Créditos» cobre lo que le deben.',
      'Al terminar el día, vaya a «Cierre de turno», escriba el efectivo contado en cada moneda, revise la «Diferencia» y pulse «Cerrar turno» y «Sí, cerrar turno».',
    ],
    botones: [
      { nombre: 'Abrir turno', que: 'Abre su caja con el efectivo inicial que escribió.' },
      { nombre: 'Agregar', que: 'Pone el producto en el carrito.' },
      { nombre: 'Nuevo carrito', que: 'Abre otro carrito para atender a otro cliente sin perder el actual.' },
      { nombre: 'Solicitar aprobación', que: 'Pide al supervisor que apruebe un descuento que pasa su tope.' },
      { nombre: 'Cobrar', que: 'Pasa a la pantalla de cobro.' },
      { nombre: 'Confirmar cobro', que: 'Registra la venta.' },
      { nombre: 'Nueva venta', que: 'Vuelve al terminal para la próxima venta.' },
      { nombre: 'Cobrar en caja', que: 'Paga una multa pendiente, entera y en efectivo, con el dinero de su caja.' },
      { nombre: 'Solicitar anulación', que: 'En «Ventas y anulaciones», pide anular una venta con su motivo.' },
      { nombre: 'Cerrar turno', que: 'En «Cierre de turno», cierra la caja con el efectivo que contó.' },
    ],
    ejemplo:
      'Ana abre el turno con 150 Bs. Un cliente lleva dos parlantes de 350 Bs: el subtotal es Bs 700,00. Pide 50 Bs de descuento y su tope es 5 % (35 Bs en esta venta), así que pulsa «Solicitar aprobación». Luis, el supervisor, lo aprueba y el total queda en Bs 650,00. El cliente paga con un billete de 700 y el panel muestra «Cambio a entregar: Bs 50,00». Ana pulsa «Confirmar cobro». Al mediodía hay mucho efectivo: en «Ing. y Egr. Excepcionales» elige egreso, el tipo de depósito en banco, escribe 500, «Banco Ejemplo» y el número de su boleta, y ve «Depósito registrado.» A la noche cierra el turno con «Efectivo esperado: Bs 300,00» y «Diferencia: Bs 0,00 (cuadra)».',
    siFalla: [
      { problema: '«No hay un turno abierto. Abra el turno para vender.»', solucion: 'Abra la caja con «Abrir turno».' },
      { problema: '«El descuento necesita la aprobación de un supervisor: solicítela abajo.»', solucion: 'Pulse «Solicitar aprobación» y espere la respuesta; cada aprobación sirve solo para ese carrito.' },
      { problema: '«El depósito es mayor que el efectivo disponible en esa moneda.»', solucion: 'Revise el monto: no hay tanto efectivo en la caja. Si falta el banco o la boleta, complételos.' },
      { problema: '«No hay existencias suficientes.»', solucion: 'Cambie la cantidad o elija otro «Almacén».' },
      { problema: '«Hay ventas en espera sin cobrar ni cancelar. Cóbrelas o cancélelas antes de cerrar el turno.»', solucion: 'En «Cierre de turno», cobre cada carrito con «Retomar» o cancélelo con «Cancelar con motivo».' },
    ],
  },

  recibos: {
    titulo: 'Recibos',
    parrafos: [
      'Aquí se buscan los recibos ya emitidos, se imprimen y se envían al cliente por WhatsApp. El recibo se crea solo al confirmar una venta; aquí no se crean recibos nuevos.',
    ],
    pasos: [
      'Al entrar ya se muestran los recibos más recientes en «Comprobantes».',
      'Para acotar, escriba el «Número de recibo», el «Cliente» o las fechas «Desde» y «Hasta», y pulse «Buscar».',
      'Revise en la lista el «Número», la «Fecha», el «Total» y el «Estado» (por ejemplo «Emitido» o «Anulado»).',
      'Pulse «Ver» en la fila para abrir el recibo completo.',
      'Pulse «Imprimir» para mandarlo a la impresora.',
      'Para enviarlo por WhatsApp pulse «Preparar WhatsApp» y luego «Abrir WhatsApp (se envía desde su teléfono)». Usted revisa el mensaje y lo envía; el panel no envía nada solo.',
      'El supervisor y el administrador pueden anotar el número de la factura oficial en «N.º de factura SUMA» y pulsar «Guardar referencia».',
    ],
    botones: [
      { nombre: 'Buscar', que: 'Trae los recibos que coinciden con lo que escribió.' },
      { nombre: 'Ver', que: 'Abre el recibo completo.' },
      { nombre: 'Imprimir', que: 'Imprime el recibo.' },
      { nombre: 'Preparar WhatsApp', que: 'Prepara el enlace para mandar el recibo al cliente. No sirve en un recibo anulado.' },
      { nombre: 'Abrir WhatsApp (se envía desde su teléfono)', que: 'Abre WhatsApp con el mensaje listo; usted lo envía.' },
      { nombre: 'Guardar referencia', que: 'Guarda el número de factura que anotó (supervisor y administrador).' },
      { nombre: 'Anterior / Siguiente', que: 'Pasan de página en la lista.' },
    ],
    ejemplo:
      'Un cliente perdió su recibo de dos parlantes de 350 Bs. Ana escribe «Pérez» en «Cliente» y pulsa «Buscar». Aparece el recibo A-000012, «Bs 650,00», «Emitido». Pulsa «Ver», comprueba los productos y, como el cliente dejó su teléfono, pulsa «Preparar WhatsApp» y «Abrir WhatsApp (se envía desde su teléfono)». Revisa el mensaje y lo envía.',
    siFalla: [
      { problema: '«No hay recibos que coincidan»', solucion: 'Revise lo escrito en la búsqueda o amplíe las fechas.' },
      { problema: '«La venta no tiene teléfono del cliente.»', solucion: 'Pida el número al cliente, escríbalo en «Teléfono del cliente» y pulse de nuevo «Preparar WhatsApp». No queda guardado en la venta.' },
      { problema: '«El teléfono del cliente tiene solo N dígitos…» o «…más de los que admite WhatsApp»', solucion: 'Si lo escribió en «Teléfono del cliente», corríjalo y vuelva a pulsar «Preparar WhatsApp». Si quedó guardado con la venta, no se puede cambiar: imprima el recibo.' },
      { problema: '«No se pudo generar el PDF del recibo…», «El PDF del recibo no se pudo guardar o su enlace seguro no se pudo firmar…» o «El enlace al PDF del recibo salió en un formato que WhatsApp no admite…»', solucion: 'Es un error del sistema: imprima el recibo. Ya se avisó al administrador; si era un fallo pasajero, «Preparar WhatsApp» de nuevo puede funcionar.' },
      { problema: '«Falló la preparación del mensaje de WhatsApp por un error inesperado.»', solucion: 'Pulse «Preparar WhatsApp» de nuevo. Si sigue igual, imprima el recibo y avise al administrador.' },
      { problema: '«Esta venta todavía no tiene recibo emitido. Pruebe de nuevo en unos instantes.»', solucion: 'Espere unos segundos y ábralo otra vez.' },
      { problema: '«Se muestran los 50 recibos más recientes; puede haber más.»', solucion: 'Acote la búsqueda por número, cliente o fechas para ver el resto.' },
    ],
  },

  proformas: {
    titulo: 'Cotizaciones',
    parrafos: [
      'Aquí se arman las cotizaciones que se entregan a los clientes y se consultan las ya emitidas. Solo la ven el supervisor y el administrador.',
      'Una cotización no aparta productos ni descuenta existencias. Tampoco es una venta ni mueve dinero de la caja.',
    ],
    pasos: [
      'En «Nueva cotización», elija la «Moneda de la cotización». En dólares hay una opción por país, porque cada uno tiene su precio.',
      'Escriba en «Buscar producto para agregar», elija el producto y revise la cantidad y la unidad. No puede cotizar más unidades de las que hay, sumando la tienda y los depósitos.',
      'Solo el administrador: para cobrar un precio distinto, escríbalo en «Otro precio». Vacío usa el precio de siempre.',
      'Si corresponde, elija un «Descuento» (porcentaje o monto) y escriba el envío. El máximo depende de su rol.',
      'Elija la «Cuenta de cobro», escriba la validez en días y complete los datos del cliente y del ejecutivo comercial.',
      'Pulse «Emitir cotización» y luego «Descargar PDF» para enviársela al cliente.',
      'En «Histórico» busque por número, cliente o fechas, pulse «Buscar» y abra una cotización con «Ver».',
    ],
    botones: [
      { nombre: 'Quitar', que: 'Saca el producto de la cotización.' },
      { nombre: 'Volver a calcular', que: 'Pide otra vez los importes si hubo un problema.' },
      { nombre: 'Emitir cotización', que: 'Guarda la cotización con su número. Después ya no cambia.' },
      { nombre: 'Ver PDF', que: 'Abre el documento en otra pestaña.' },
      { nombre: 'Descargar PDF', que: 'Guarda el documento en su equipo.' },
      { nombre: 'Nueva cotización', que: 'Empieza otra desde cero.' },
      { nombre: 'Buscar', que: 'Muestra las cotizaciones que coinciden.' },
      { nombre: 'Cargar más', que: 'Trae cotizaciones más antiguas.' },
    ],
    ejemplo:
      'Un cliente pide precio por tres cables. Luis, supervisor, agrega el producto, pone 3 en la cantidad, elige la cuenta en bolivianos, escribe el nombre del cliente y pulsa «Emitir cotización». Después pulsa «Descargar PDF» y se lo envía.',
    siFalla: [
      { problema: '«No hay una cuenta de cobro en bolivianos.»', solucion: 'El administrador debe cargarla en «Configuración», pestaña «Cuentas de cobro».' },
      { problema: '«El descuento supera el máximo permitido para su rol.»', solucion: 'Baje el descuento o pida a un administrador que emita la cotización.' },
      { problema: 'El botón «Emitir cotización» está apagado.', solucion: 'Lea el motivo que aparece junto al botón y complete ese dato.' },
    ],
  },

  'configuracion/cobro': {
    titulo: 'Configuración',
    parrafos: [
      'La pestaña «Cuentas de cobro» es solo del administrador. Las cuentas activas se muestran en las cotizaciones para que el cliente sepa dónde pagar. No están conectadas con el QR de cobro de NovuChat: si cambia allá, cámbiela también aquí.',
    ],
    pasos: [
      'Pulse «Agregar cuenta».',
      'Escriba el nombre del titular, el banco, el número o alias y elija la moneda.',
      'Pulse «Guardar cuenta».',
    ],
    botones: [
      { nombre: 'Agregar cuenta', que: 'Abre el formulario de una cuenta nueva.' },
      { nombre: 'Editar', que: 'Cambia los datos de una cuenta.' },
      { nombre: 'Desactivar / Activar', que: 'Deja de ofrecer la cuenta, o la vuelve a ofrecer.' },
      { nombre: 'Quitar', que: 'Borra la cuenta, después de confirmar.' },
    ],
    ejemplo:
      'La dueña cambia de banco. Desactiva la cuenta anterior y agrega la nueva en bolivianos. Desde ese momento las cotizaciones ofrecen la nueva; las ya emitidas no cambian.',
    siFalla: [
      { problema: '«El comercio no vende en esa moneda.»', solucion: 'Elija una moneda en la que su comercio venda.' },
      { problema: 'El botón «Agregar cuenta» está apagado.', solucion: 'Lea el motivo que aparece junto al botón.' },
    ],
  },

  inventario: {
    titulo: 'Inventario',
    parrafos: [
      'Aquí se controla la mercadería: cuántas unidades hay de cada producto y en qué almacén («Tienda», «Depósito 1» y «Depósito 2»), qué entró, qué se movió y qué se corrigió. También se crean y editan los productos y sus precios. El supervisor registra ingresos y traspasos, abre y cierra conteos y exporta; solo el administrador crea o edita productos y precios, hace ajustes, importa y cancela conteos.',
    ],
    pasos: [
      'En «Productos y existencias» busque por nombre, SKU, categoría o marca. En «Mostrar» elija «Todos», «Bajo el mínimo» o «Inactivos».',
      'Pulse «Datos del producto» para ver o editar. El administrador cambia nombre, precios y mínimo, y pulsa «Guardar cambios». Para crear uno, pulse «Nuevo producto» y «Crear producto».',
      'En «Ingreso» elija el «Almacén de destino», el producto y la «Cantidad» (con serie, una serie por unidad). Pulse «Registrar ingreso» y confirme con «Sí, registrar el ingreso».',
      'En «Traspasos» elija «Origen» y «Destino» distintos, los productos y las cantidades. Pulse «Traspasar» y confirme con «Sí, traspasar».',
      'En «Ajuste» (solo administrador) elija producto y almacén, escriba la «Diferencia» (por ejemplo 5 o -2) y el «Motivo», y pulse «Aplicar ajuste».',
      'En «Conteo ciego» elija el almacén y pulse «Abrir conteo». Cuente cada producto, pase al siguiente casillero o toque fuera, hasta ver «Guardado», y pulse «Cerrar y firmar el conteo». Mientras dura, el vendedor y el supervisor ven «Oculto» en ese almacén.',
      'En «Buscar serie» escriba un número de serie para ver su producto, estado y garantía. «Registro de acciones» muestra todo lo que movió mercadería.',
      'En «Importar y exportar» descargue la plantilla de Excel, llénela y cárguela: el panel hace primero una simulación y solo guarda cuando usted pulsa «Sí, importar».',
    ],
    botones: [
      { nombre: 'Nuevo producto', que: 'Abre el panel para crear un producto (administrador).' },
      { nombre: 'Datos del producto', que: 'Abre el panel de un producto para verlo o editarlo.' },
      { nombre: 'Guardar cambios', que: 'Guarda los cambios del producto.' },
      { nombre: 'Registrar ingreso', que: 'Pide el resumen para confirmar la entrada de mercadería.' },
      { nombre: 'Traspasar', que: 'Pide el resumen para mover mercadería de un almacén a otro.' },
      { nombre: 'Aplicar ajuste', que: 'Pide el resumen para corregir una existencia (administrador).' },
      { nombre: 'Abrir conteo', que: 'Abre un conteo ciego del almacén elegido.' },
      { nombre: 'Cerrar y firmar el conteo', que: 'Cierra el conteo con su usuario; no se deshace.' },
      { nombre: 'Exportar CSV', que: 'Baja el registro de acciones como planilla que se abre con Excel.' },
      { nombre: 'Descargar plantilla (Excel)', que: 'Baja una planilla vacía para cargar productos.' },
    ],
    ejemplo:
      'El administrador recibe 12 parlantes. En «Ingreso» elige «Almacén de destino: Depósito 1», el «Parlante bluetooth» y «Cantidad: 12», y confirma con «Sí, registrar el ingreso». Después, en «Traspasos», pasa 6 de «Depósito 1» a «Tienda»: la tienda tenía 2 y ahora tiene 8, y el depósito queda con 6. El sábado abre un conteo de la tienda; Luis cuenta 7 donde el sistema decía 8, cierra y firma, y el faltante de 1 queda como merma por resolver.',
    siFalla: [
      { problema: '«Elija un producto de la lista.»', solucion: 'Escriba para buscar y elija el producto de la lista que aparece; no basta con escribir el nombre.' },
      { problema: '«En Tienda hay 3 de «…»; no se pueden pasar 5.»', solucion: 'Baje la cantidad a lo que hay.' },
      { problema: '«No se puede traspasar desde ni hacia … mientras tiene un conteo abierto.»', solucion: 'Espere a que cierre el conteo o pida al administrador que haga el traspaso.' },
      { problema: '«Hay 3 cantidades sin guardar: salga de cada campo para guardarlas.»', solucion: 'Pase al siguiente casillero o toque fuera de cada campo del conteo y espere a ver «Guardado».' },
      { problema: '«Los archivos .xls (Excel antiguo) no se admiten. Guárdelo como .xlsx o como .csv.»', solucion: 'Guarde la planilla en uno de esos formatos y elíjala de nuevo.' },
    ],
  },

  mermas: {
    titulo: 'Mermas',
    parrafos: [
      'Una merma es mercadería que se pierde, se rompe, se vence o se roba. Aquí se avisa que pasó y otra persona lo aprueba o lo rechaza antes de descontarlo de las existencias. Quien pide la merma no la resuelve.',
    ],
    pasos: [
      'En «Solicitar una merma» elija el producto de la lista (puede escribir para buscar) y el «Almacén» de donde falta.',
      'Escriba la «Cantidad». Si el producto tiene número de serie, escriba las «Series (separadas por coma)», una por unidad.',
      'Escriba el «Motivo»: qué pasó. Pulse «Solicitar merma». La existencia no cambia hasta que se apruebe.',
      'Para resolver, mire «Mermas registradas»: el filtro «Estado» viene en «Pendientes».',
      'Pulse «Aprobar» o «Rechazar» en la fila. Al aprobar, lea el resumen y pulse «Sí, aprobar»: se descuenta del stock.',
      'Al rechazar, escriba el «Motivo del rechazo» (es obligatorio) y pulse «Sí, rechazar».',
      'Las mermas que usted pidió dicen «La generó usted: la resuelve un supervisor u otro administrador».',
    ],
    botones: [
      { nombre: 'Solicitar merma', que: 'Manda la solicitud para que otra persona la resuelva.' },
      { nombre: 'Aprobar', que: 'Abre la confirmación para aceptar la merma y descontarla de las existencias.' },
      { nombre: 'Rechazar', que: 'Abre la confirmación para negarla, con motivo.' },
      { nombre: 'Sí, aprobar / Sí, rechazar', que: 'Confirman la decisión.' },
      { nombre: 'Volver', que: 'Cierra la ventana sin decidir.' },
      { nombre: 'Ver movimientos', que: 'Lleva al registro de acciones de ese producto.' },
      { nombre: 'Anterior / Siguiente', que: 'Pasan de página.' },
    ],
    ejemplo:
      'Luis (supervisor) ve que un televisor del depósito se golpeó al descargar. Elige «Televisor 32 pulgadas», «Almacén: Depósito 1», «Cantidad: 1» y escribe «Pantalla rota al descargar el camión». Pulsa «Solicitar merma». La dueña entra a «Mermas», ve la existencia actual de 5 y pulsa «Aprobar». La ventana dice «Hay 5, quedarán 4.» y ella pulsa «Sí, aprobar»: el depósito queda con 4.',
    siFalla: [
      { problema: '«Elija un producto de la lista.»', solucion: 'Elija el producto de la lista que aparece al escribir.' },
      { problema: '«Escriba una cantidad entera mayor que 0.»', solucion: 'Escriba solo un número entero, desde 1.' },
      { problema: '«En Depósito 1 hay 5: no se puede dar de baja más.»', solucion: 'Baje la cantidad a lo que hay.' },
      { problema: '«Escriba por qué rechaza la merma.»', solucion: 'Complete «Motivo del rechazo».' },
      { problema: '«No tiene permiso para esta acción.»', solucion: 'Solo el supervisor y el administrador resuelven mermas.' },
    ],
  },

  aprobaciones: {
    titulo: 'Aprobaciones',
    parrafos: [
      'Es la pantalla del supervisor y del administrador para decidir sobre lo que pide quien vende: descuentos por encima del tope, créditos y anulaciones de ventas. Nadie aprueba lo que pidió o vendió él mismo.',
    ],
    pasos: [
      'En «Descuentos y créditos» verá «Descuentos y créditos por aprobar». La lista se actualiza sola cada 10 segundos; también puede pulsar «Actualizar».',
      'Cada solicitud muestra qué se pide, la fecha, el «Motivo» y quién lo pide. Pulse «Aprobar» o «Rechazar».',
      'Lea el resumen de la ventana. Para aprobar pulse «Sí, aprobar»; para rechazar pulse «Sí, rechazar» (puede escribir un motivo opcional que verá la vendedora).',
      'Una aprobación sirve solo para ese carrito y hasta el monto aprobado. Si se necesita más, hay que pedir otra.',
      'En «Anulaciones» verá las ventas que alguien pidió anular, con recibo, total y motivo. Pulse «Aprobar anulación».',
      'Escriba el «Motivo de la aprobación» y pulse «Sí, anular la venta». Se devuelve el dinero por los mismos medios del cobro y las unidades vuelven al inventario.',
      'El reembolso en efectivo sale de su caja: necesita tener el turno abierto en «Venta».',
    ],
    botones: [
      { nombre: 'Actualizar', que: 'Vuelve a leer las solicitudes.' },
      { nombre: 'Aprobar', que: 'Abre la ventana para aprobar un descuento o un crédito.' },
      { nombre: 'Rechazar', que: 'Abre la ventana para rechazarlo.' },
      { nombre: 'Sí, aprobar / Sí, rechazar', que: 'Confirman la decisión.' },
      { nombre: 'Volver', que: 'Cierra la ventana sin decidir nada.' },
      { nombre: 'Aprobar anulación', que: 'Abre el cuadro para aprobar la anulación de una venta.' },
      { nombre: 'Sí, anular la venta', que: 'Confirma la anulación y el reembolso. Se activa al escribir el motivo.' },
      { nombre: 'Cancelar', que: 'Cierra el cuadro de anulación sin anular.' },
    ],
    ejemplo:
      'Ana quiere dar 50 Bs de descuento en una venta de 700 Bs; su tope es 5 % (35 Bs en esta venta). Luis, el supervisor, ve «Descuento hasta Bs 50,00», «Motivo: cliente frecuente», pulsa «Aprobar» y «Sí, aprobar». Ana ve la aprobación y cobra. Después pide anular el recibo A-000012; Luis abre «Anulaciones», pulsa «Aprobar anulación», escribe «Devolución con producto sin uso» y «Sí, anular la venta». Aparece «Anulación aprobada. Reembolsos: efectivo Bs 650,00.»',
    siFalla: [
      { problema: '«Nadie puede aprobar su propia solicitud.»', solucion: 'Pida a otra persona que la apruebe.' },
      { problema: '«No tiene un turno abierto: ábralo en «Venta» para poder aprobar anulaciones con reembolso.»', solucion: 'Abra su turno en «Venta» y vuelva a aprobar.' },
      { problema: '«El reembolso en efectivo es mayor que el efectivo disponible en esa moneda de la caja.»', solucion: 'Registre antes un ingreso en «Ing. y Egr. Excepcionales» o pida que la apruebe otra persona con más efectivo en su caja.' },
      { problema: '«La solicitud ya no está pendiente.»', solucion: 'Otra persona ya la resolvió; pulse «Actualizar».' },
      { problema: '«La aprobación venció. Solicite otra.»', solucion: 'La vendedora debe pedir una aprobación nueva desde «Venta».' },
    ],
  },

  supervision: {
    titulo: 'Supervisión',
    parrafos: [
      'Es el tablero de control del supervisor y del administrador: permite ver en vivo qué cajas están abiertas y qué carritos hay sin cobrar, revisar los depósitos en banco, poner multas, bajar las ventas a una planilla y revisar el registro de quién hizo qué. Tiene cuatro pestañas: «En vivo», «Depósitos», «Multas» y «Auditoría y CSV».',
    ],
    pasos: [
      'En «En vivo», «Cajas abiertas» lista cada turno abierto con lo que lleva por moneda. Se actualiza cada 10 segundos; pulse «Actualizar» para traer los datos al momento.',
      'Más abajo, «Carritos abiertos» lista las ventas armadas y sin cobrar. Para cancelar uno olvidado, pulse «Cancelar con motivo», escriba por qué y pulse «Confirmar cancelación».',
      'Solo el administrador: si una vendedora se fue sin cerrar su turno, pulse «Cierre forzado…», escriba el motivo y el efectivo contado, y pulse «Cerrar turno a la fuerza».',
      'En «Depósitos» elija «Depósitos desde» y «Depósitos hasta» y mire la tabla: «Monto», «Banco», «N.º de comprobante», «Lo registró» y «Estado». Si hubo un error, pulse «Anular», escriba el «Motivo de la anulación» y pulse «Confirmar anulación». No puede anular uno que registró usted. Si el turno sigue abierto, el dinero vuelve a la caja.',
      'En «Multas», elija a la persona en «Persona a multar», la «Moneda», el «Monto (obligatorio)» y el «Motivo (obligatorio)», y pulse «Imponer multa». Rige al instante y la persona la paga entera, en efectivo, desde su caja. No puede multarse a sí mismo.',
      'Debajo, filtre las multas por «Estado» («Todas», «Pendientes de pago», «Pagadas» o «Anuladas»). Una multa sin pagar se anula con «Anular» y un motivo; la anula quien la impuso o un administrador, nunca la persona multada.',
      'En «Auditoría y CSV», elija «Ventas desde» y «Ventas hasta» (máximo 366 días) y pulse «Exportar ventas (CSV)» para bajar una planilla que se abre con Excel.',
      'En «Auditoría del POS» elija «Desde», «Hasta» y, si quiere, una «Acción». Pulse «Filtrar» y, si lo necesita, «Exportar auditoría (CSV)».',
    ],
    botones: [
      { nombre: 'Actualizar', que: 'Trae los datos de cajas y carritos al momento.' },
      { nombre: 'Cancelar con motivo', que: 'Cancela un carrito abierto, con motivo; se confirma con «Confirmar cancelación».' },
      { nombre: 'Cierre forzado…', que: 'Abre el formulario para cerrar la caja de otra persona (administrador).' },
      { nombre: 'Cerrar turno a la fuerza', que: 'Cierra esa caja con el efectivo que usted contó.' },
      { nombre: 'Anular', que: 'En «Depósitos» y «Multas», abre el cuadro para anular con motivo; se confirma con «Confirmar anulación».' },
      { nombre: 'Imponer multa', que: 'Registra la multa a la persona elegida.' },
      { nombre: 'Exportar ventas (CSV)', que: 'Baja las ventas del período como planilla.' },
      { nombre: 'Filtrar', que: 'Aplica los filtros de la auditoría.' },
      { nombre: 'Exportar auditoría (CSV)', que: 'Baja la auditoría que ve en pantalla. Está apagado si no hay registros.' },
    ],
    ejemplo:
      'La dueña quiere saber qué pasó el sábado. En «En vivo» ve una caja abierta desde las 9:00 con «Efectivo esperado: Bs 1.850,00» y un carrito de 3 productos que lleva «4 h 20 min» sin cobrarse. El cliente se fue, así que pulsa «Cancelar con motivo», escribe «Cliente se fue» y «Confirmar cancelación». Una clienta se quejó de que Ana le cobró de más: en «Multas» elige a Ana, escribe 20 en «Monto (obligatorio)» y «Cobró de más» en «Motivo (obligatorio)», y pulsa «Imponer multa». En «Depósitos» ve el del viernes por Bs 1.000,00 en «Banco Ejemplo»: todo en orden.',
    siFalla: [
      { problema: '«Ese carrito ya no está abierto.»', solucion: 'Alguien lo cobró o canceló; pulse «Actualizar».' },
      { problema: '«El rango puede abarcar hasta 366 días. Acórtelo.»', solucion: 'Corrija las fechas de «Exportar ventas».' },
      { problema: '«Un supervisor puede multar hasta …»', solucion: 'El monto pasa su tope: pida a un administrador que imponga una multa mayor.' },
      { problema: '«No hubo depósitos en este período»', solucion: 'No se registró ninguno en esas fechas; amplíe el período.' },
      { problema: '«No tiene permiso para esta acción.»', solucion: 'El cierre forzado es solo del administrador.' },
    ],
  },

  catalogo: {
    titulo: 'Catálogo y sitio',
    parrafos: [
      'Maneja la página web de su tienda: qué productos se muestran, con qué fotos y textos, cómo se ve el sitio y cuándo se publican los cambios. Los productos salen del inventario: aquí no se crean. Guardar no es publicar: la página no cambia hasta que el administrador pulsa «Publicar el sitio» en «Tablero».',
    ],
    pasos: [
      'En «Tablero» mire «Cambios sin publicar», «Último cambio» y «Uso del plan».',
      'Para publicar (solo administrador), pulse «Publicar el sitio» y confirme con «Sí, publicar». El sitio se actualiza en unos 3 minutos.',
      'En «Fichas, fotos y video» busque el producto y pulse «Editar página» (o «Mostrar en el sitio»). Se abre un panel a la derecha.',
      'En «En el sitio» elija «Visible en el sitio» y escriba la «Descripción del producto»: sin descripción no se puede publicar.',
      'En «Fotos y video» pulse «Elegir fotos» o «Elegir video» (hasta 5 fotos y 1 video). La primera foto es la portada. Escriba la descripción de cada foto.',
      'Pulse «Guardar». Aparece «Página guardada. Falta publicar el sitio (lo hace el administrador).»',
      'El administrador también tiene «Páginas extra» (opcionales, para el menú), «Apariencia» (logo, color, WhatsApp, carrusel), «Textos del sitio» y «Categorías».',
    ],
    botones: [
      { nombre: 'Publicar el sitio', que: 'Envía los cambios guardados a la página web (administrador). Se confirma con «Sí, publicar».' },
      { nombre: 'Editar página', que: 'Abre la ficha de un producto.' },
      { nombre: 'Elegir fotos / Elegir video', que: 'Suben archivos a la ficha.' },
      { nombre: 'Quitar de la ficha', que: 'Saca el archivo de la página; no lo borra.' },
      { nombre: 'Borrar archivo', que: 'Borra el archivo para siempre (pide confirmar).' },
      { nombre: 'Guardar', que: 'Guarda la ficha del producto.' },
      { nombre: 'Guardar apariencia', que: 'Guarda plantilla de color, WhatsApp y carrusel.' },
      { nombre: 'Guardar textos del sitio', que: 'Guarda los textos de la página.' },
      { nombre: 'Nueva categoría', que: 'Crea una categoría para agrupar productos.' },
    ],
    ejemplo:
      'La dueña quiere que el parlante bluetooth aparezca en la página. En «Inventario» comprueba que está activo y con precio. En «Fichas, fotos y video» pulsa «Editar página», elige tres fotos («Subiendo 40 %» y luego «Listo»), escribe «Parlante inalámbrico, 10 horas de batería, resistente al agua» y marca «Visible en el sitio». Pulsa «Guardar». En «Tablero» ve «Cambios sin publicar: 1», pulsa «Publicar el sitio» y «Sí, publicar».',
    siFalla: [
      { problema: '«Para publicar la página, escriba la descripción del producto.»', solucion: 'Complete «Descripción del producto».' },
      { problema: '«El sitio quedó sin productos publicados…»', solucion: 'Active un producto en «Inventario» y póngale su ficha «Visible en el sitio».' },
      { problema: '«El sitio quedó sin fotos…»', solucion: 'Suba fotos en «Fichas, fotos y video».' },
      { problema: '«Máximo 5 fotos y 1 video.»', solucion: 'Borre o quite una antes de agregar otra.' },
      { problema: '«Esa dirección ya la usa la página de otro producto. Elija otra.»', solucion: 'Cambie la «Dirección de la página» (minúsculas, números y guiones, por ejemplo televisor-55).' },
    ],
  },

  usuarios: {
    titulo: 'Usuarios',
    parrafos: [
      'Aquí el administrador decide quién entra al panel de su tienda y con qué cargo: «Vendedor», «Supervisor» o «Administrador». El plan incluye un número limitado de personas, y las invitaciones pendientes también ocupan lugar.',
    ],
    pasos: [
      'En «Agregar a una persona» escriba el «Correo de la persona».',
      'En «Rol de la persona» elija «Vendedor», «Supervisor» o «Administrador».',
      'Pulse el botón verde, por ejemplo «Agregar como supervisor». A la persona le llega un correo con un enlace para elegir su contraseña; la invitación vence a los 7 días.',
      'En «Invitaciones pendientes», si el correo no llegó, pulse «Reenviar». Para cambiar el cargo reservado, elija otro y pulse «Cambiar rol». Para cancelarla, pulse «Anular» y «Sí, anular».',
      'En «Usuarios del negocio», para cambiar el cargo de un vendedor o supervisor, elíjalo en la lista de la fila y pulse «Guardar rol». La persona lo verá al volver a iniciar sesión.',
      'Para sacar a alguien, pulse «Quitar acceso» y confirme con «Sí, quitar». Se libera su lugar en el plan.',
    ],
    botones: [
      { nombre: 'Agregar como vendedor / supervisor / administrador', que: 'Invita a la persona con ese cargo.' },
      { nombre: 'Reenviar', que: 'Manda de nuevo el correo de la invitación.' },
      { nombre: 'Cambiar rol', que: 'Cambia el cargo reservado en una invitación pendiente.' },
      { nombre: 'Anular', que: 'Cancela una invitación; se confirma con «Sí, anular».' },
      { nombre: 'Guardar rol', que: 'Guarda el cambio de cargo de una persona. Está apagado hasta que cambie la lista.' },
      { nombre: 'Quitar acceso', que: 'Retira a la persona del panel; se confirma con «Sí, quitar».' },
      { nombre: 'Cancelar', que: 'Cierra la pregunta sin hacer nada.' },
    ],
    ejemplo:
      'La dueña contrata a Luis como supervisor. Arriba dice «Personas con acceso (2 de 3)»: hay un lugar libre. Escribe luis@ejemplo.com, elige «Supervisor» y pulsa «Agregar como supervisor». Aparece «Listo. Enviamos un correo a luis@ejemplo.com.» Luis elige su contraseña y entra. Meses después deja el trabajo: la dueña pulsa «Quitar acceso» y «Sí, quitar», y aparece «Acceso retirado.»',
    siFalla: [
      { problema: 'El botón dice «El plan no tiene cupos libres: anule una invitación o quite un acceso».', solucion: 'Anule una invitación o quite el acceso de alguien.' },
      { problema: '«La invitación quedó registrada, pero no se pudo enviar el correo. Use Reenviar.»', solucion: 'Pulse «Reenviar» en «Invitaciones pendientes».' },
      { problema: '«… ya tiene acceso. Cambie su rol en la tabla de abajo.»', solucion: 'Use «Guardar rol» en la fila de esa persona.' },
      { problema: 'No aparecen botones en la fila de un administrador.', solucion: 'Un administrador solo lo puede cambiar o quitar el propietario de la plataforma (NovuTienda). Escríbales.' },
      { problema: '«Solo el propietario de la plataforma puede cambiar a un administrador.»', solucion: 'Pídaselo al propietario de la plataforma.' },
    ],
  },

  tipoCambio: {
    titulo: 'Tipo de cambio',
    parrafos: [
      'El tipo de cambio dice cuántas unidades de su moneda local vale un dólar y sirve para calcular precios cuando su comercio vende en una moneda y fija sus precios en otra. Rige el del banco central, que se actualiza solo, salvo que usted cargue uno manual; mientras exista, el manual manda en la caja, el sitio, los recibos y WhatsApp.',
    ],
    pasos: [
      'Arriba de cada tarjeta, una línea dice cuál rige hoy: «Hoy rige el valor manual.» o «Hoy rige el del banco central.»',
      'En «Del banco central» vea el valor, la fecha y si está «Al día».',
      'En «Manual vigente» vea el valor que usted cargó, quién lo cargó y cuándo.',
      'Para cargar un valor manual, escriba el número en «Nuevo valor manual (BOB/USD)» (acepta «6,96» o «6.96») y pulse «Guardar valor manual». Rige desde ese momento y no vence.',
      'Si el valor cambia más de 5 % respecto del vigente, el panel pide confirmar. Si es correcto, pulse «Sí, guardar este valor»; si se equivocó, pulse «Cancelar».',
      'Para volver al del banco central, pulse «Volver al del banco central» y confirme con «Sí, volver al del banco central».',
      'Abajo, «Historial de …» lista cada cambio con la fecha, el valor, el valor «Antes» y «Quién».',
    ],
    botones: [
      { nombre: 'Guardar valor manual', que: 'Fija el tipo de cambio que escribió. Está apagado hasta que escriba un valor.' },
      { nombre: 'Sí, guardar este valor', que: 'Confirma un valor que cambia más de 5 %.' },
      { nombre: 'Cancelar', que: 'Descarta el valor que escribió.' },
      { nombre: 'Volver al del banco central', que: 'Quita el valor manual. Solo aparece si hay uno cargado.' },
      { nombre: 'Sí, volver al del banco central', que: 'Confirma que vuelve a regir el del banco central.' },
      { nombre: 'Anterior / Siguiente', que: 'Pasan de página en el historial.' },
    ],
    ejemplo:
      'El banco central tarda en actualizar y la tienda quiere vender con el valor del mercado. La dueña ve «Hoy rige el del banco central.» con 6,96. Escribe 7,05 en «Nuevo valor manual (BOB/USD)» y pulsa «Guardar valor manual»: ahora dice «Hoy rige el valor manual.» Un parlante de 100 USD se calcula con 7,05 en la caja, el sitio y los recibos. Una semana después pulsa «Volver al del banco central» y confirma.',
    siFalla: [
      { problema: '«Escriba un número mayor que cero, con hasta 6 decimales. Por ejemplo, 6,96.»', solucion: 'Escriba solo el número, sin símbolos ni separador de miles.' },
      { problema: '«El valor cambia más del 5 % respecto del vigente. Confirme que es correcto para guardarlo.»', solucion: 'Compruebe el número; si es correcto, confirme.' },
      { problema: '«Solo un administrador que entró con correo y contraseña, o el propietario con Google, puede cambiar el tipo de cambio.»', solucion: 'Entre al panel con su correo y su contraseña.' },
      { problema: '«Se hicieron demasiados cambios del tipo de cambio. Intente de nuevo más tarde.»', solucion: 'Espere un rato.' },
      { problema: 'Aparece «Sin dato» en «Del banco central».', solucion: 'El banco aún no dio ningún valor; cargue uno manual.' },
    ],
  },

  configuracion: {
    titulo: 'Configuración',
    parrafos: [
      'Es donde el administrador deja listos los datos de su comercio: nombre, dirección y NIT; cómo se cobra en la caja (medios de pago, topes de descuento, serie de los recibos); el diseño de los recibos; y cómo se redondean los precios. Lo que cambia aquí afecta a todo el comercio.',
    ],
    pasos: [
      'En «Negocio y POS», bloque «Datos del negocio», escriba el «Nombre del negocio» (obligatorio), la «Dirección», el «Teléfono» y el «NIT», y pulse «Guardar datos del negocio».',
      'En «Punto de venta» elija la «Moneda por defecto» y escriba la «Serie del recibo» (de 1 a 6 letras o números, por ejemplo A).',
      'En «Medios de pago habilitados» marque los que acepta; debe haber al menos uno.',
      'En «Tope de descuento sin aprobación (% del subtotal)» escriba un porcentaje para «Vendedor», «Supervisor» y «Administrador». Por encima, se necesita la aprobación de un supervisor.',
      'Pulse «Guardar configuración». Aparece «Configuración guardada.»',
      'En «Mercados y monedas» solo se mira; en «Redondeo de precios» normalmente solo se lee, y lo cambia el operador de NovuTienda.',
      'En «Plantilla del recibo» escriba el «Pie de página», la «Política de garantía» y la «Política de cambios», mire la «Vista previa» y pulse «Guardar plantilla».',
    ],
    botones: [
      { nombre: 'Guardar datos del negocio', que: 'Guarda nombre, dirección, teléfono, NIT y logo.' },
      { nombre: 'Reintentar en la configuración de la caja', que: 'Repite el guardado que falló en la caja.' },
      { nombre: 'Reintentar en la plantilla de recibos', que: 'Repite el guardado que falló en la plantilla.' },
      { nombre: 'Guardar configuración', que: 'Guarda colores, moneda, serie, medios de pago, topes y texto del recibo.' },
      { nombre: 'Guardar el redondeo', que: 'Cambia la regla de redondeo, si su cuenta lo permite; se confirma con «Sí, cambiar el redondeo».' },
      { nombre: 'Guardar plantilla', que: 'Guarda el diseño del recibo.' },
    ],
    ejemplo:
      'La dueña acaba de contratar el sistema. En «Datos del negocio» escribe «Electro Hogar de Ejemplo», «Av. Principal 123» y teléfono «2123456», y pulsa «Guardar datos del negocio». En «Punto de venta» deja «BOB», escribe la serie «A», marca «Efectivo», «QR» y «Transferencia», y pone topes de 5, 10 y 100 para «Vendedor», «Supervisor» y «Administrador». Pulsa «Guardar configuración». En «Plantilla del recibo» escribe «Gracias por su compra» y pulsa «Guardar plantilla».',
    siFalla: [
      { problema: '«Habilite al menos un medio de pago»', solucion: 'Marque uno en «Medios de pago habilitados».' },
      { problema: '«Los topes de descuento deben estar entre 0 y 100»', solucion: 'Corrija los porcentajes.' },
      { problema: '«La dirección del logo debe empezar con https://, sin espacios ni comillas»', solucion: 'Corrija la dirección, o suba el logo en «Catálogo y sitio».' },
      { problema: '«Guarde primero los Datos del negocio»', solucion: 'Vuelva a la primera pestaña y complete el nombre.' },
      { problema: '«Los datos del negocio se guardaron en la configuración de la caja, pero no en la plantilla de recibos: …»', solucion: 'Pulse «Reintentar en la plantilla de recibos».' },
    ],
  },

  'configuracion/caja': {
    titulo: 'Configuración',
    parrafos: [
      'La pestaña «Tipos de ingreso y egreso» es solo del administrador. Ahí se arman las listas de tipos que se eligen al registrar un ingreso o un egreso en la caja, para que los reportes muestren en qué se gastó y de dónde entró el dinero. También se fija el «Tope de multa para supervisores».',
    ],
    pasos: [
      'Abra «Configuración» y pulse la pestaña «Tipos de ingreso y egreso».',
      'Para crear un tipo, pulse «Agregar un tipo» en la lista de egresos o en la de ingresos y escriba el «Nombre del tipo» (obligatorio).',
      'Deje marcada «Se puede elegir» para que el tipo aparezca en la caja. Marque «Pedir siempre el número de comprobante» si al usarlo la caja debe exigir ese número.',
      'Un tipo ya guardado no se borra: quite la marca «Se puede elegir» y deja de aparecer en la caja; sus movimientos anteriores se conservan.',
      'En «Tope de multa para supervisores» escriba el máximo por moneda («Tope en BOB», «Tope en USD», «Tope en ARS»). Vacío significa sin tope; el administrador nunca tiene tope.',
      'Pulse «Guardar tipos». Aparece «Tipos guardados.»',
    ],
    botones: [
      { nombre: 'Agregar un tipo', que: 'Añade una fila nueva, con «Se puede elegir» marcada, a la lista de egresos o a la de ingresos.' },
      { nombre: 'Quitar este tipo nuevo', que: 'Descarta una fila que aún no guardó. Los tipos ya guardados no tienen este botón.' },
      { nombre: 'Guardar tipos', que: 'Guarda las dos listas y el tope de multa.' },
    ],
    ejemplo:
      'La dueña quiere separar lo que gasta en insumos. En la lista de egresos pulsa «Agregar un tipo», escribe «Compra de insumos» en «Nombre del tipo», deja marcada «Se puede elegir» y marca «Pedir siempre el número de comprobante». En «Tope en BOB» escribe 50, para que un supervisor no pueda imponer una multa de más de 50 Bs. Pulsa «Guardar tipos» y ve «Tipos guardados.» Desde ese momento, «Compra de insumos» aparece en la caja y pide el comprobante. «Depósito en banco», «Anulación de depósito» y «Pago de multa» ya están: los pone el sistema y no se cambian.',
    siFalla: [
      { problema: '«Cada tipo necesita un nombre de entre 2 y 60 letras.»', solucion: 'Escriba un nombre más largo, o pulse «Quitar este tipo nuevo» si no lo necesita.' },
      { problema: '«El nombre «…» está repetido.»', solucion: 'Use un nombre distinto; no puede repetir uno de la lista ni uno que pone el sistema, y da igual si cambia mayúsculas o tildes.' },
      { problema: '«Revise el tope de multa para supervisores.»', solucion: 'Escriba un monto mayor que cero, o deje el campo vacío para no poner tope.' },
      { problema: 'El botón «Guardar tipos» está apagado.', solucion: 'Corrija el aviso que aparece en la lista o en el tope; entonces se habilita.' },
    ],
  },

  inicio: {
    titulo: 'Inicio',
    parrafos: [
      'Es el tablero con que entran el supervisor y el administrador: en una mirada muestra lo vendido, lo cobrado, las alertas de existencias, lo pendiente de revisar y los avisos del sistema, para el período que usted elija. Cada tarjeta tiene un enlace al detalle. Algunas tarjetas salen solo si su comercio tiene contratado el punto de venta o el inventario.',
    ],
    pasos: [
      'Arriba elija el período: «Hoy», «Ayer», «Esta semana», «Este mes» o «Entre fechas» (con «Desde» y «Hasta»). El panel recuerda su elección en este navegador.',
      'Mire las tarjetas de ventas y caja, por ejemplo «Vendido en caja» y «Cobrado por medio de pago». Con varias monedas hay un bloque por cada una; nunca se suman.',
      'En «Alertas de stock» pulse una cifra o «Ver productos bajo el mínimo» para abrir el inventario ya filtrado.',
      'En «Pendientes» cada fila lleva a la pantalla donde se resuelve: descuentos o créditos por aprobar, mermas, conteos abiertos y recibos que no llegaron por WhatsApp.',
      'Para cambiar el orden, arrastre el asa «⠿» de una tarjeta o de un grupo de tarjetas. Queda guardado solo para usted; «Restablecer orden» lo devuelve al de fábrica.',
    ],
    botones: [
      { nombre: 'Hoy / Ayer / Esta semana / Este mes / Entre fechas', que: 'Eligen el período de todas las tarjetas.' },
      { nombre: 'Ver ventas', que: 'Lleva al detalle de ventas de la tarjeta.' },
      { nombre: 'Ver productos bajo el mínimo', que: 'Abre «Inventario» con la lista ya filtrada.' },
      { nombre: 'Ver todas las alertas', que: 'Abre el registro con los avisos del sistema.' },
      { nombre: '⠿', que: 'Asa para mover un grupo de tarjetas.' },
      { nombre: 'Restablecer orden', que: 'Devuelve las tarjetas a su lugar de fábrica.' },
    ],
    ejemplo:
      'Es lunes por la mañana. Luis, supervisor, pulsa «Ayer». En «Vendido en caja» lee «Ventas realizadas 12» y «Neto Bs 8.400,00». En «Alertas de stock» ve «Productos bajo el mínimo 3»: pulsa la cifra y se abre «Inventario» con esos tres productos. Vuelve a «Inicio», ve en «Pendientes» «Descuentos o créditos por aprobar 1», pulsa la fila y aprueba el pedido de Ana.',
    siFalla: [
      { problema: '«No hubo movimientos en este período.»', solucion: 'No hay ventas ni movimientos en esas fechas; pruebe con otro período.' },
      { problema: '«Hay más movimientos de los que se pueden sumar aquí: las cifras son parciales; acorte el período.»', solucion: 'Elija un período más corto.' },
      { problema: '«Mientras hay un conteo abierto, las existencias solo las ve el administrador.»', solucion: 'Las cifras vuelven cuando se cierra el conteo.' },
      { problema: '«No hay tipo de cambio al día: los precios en esa moneda pueden no mostrarse.»', solucion: 'El administrador debe cargarlo en «Tipo de cambio».' },
    ],
  },

  reportes: {
    titulo: 'Reportes',
    parrafos: [
      'Es el índice de todos los reportes de su negocio, en cuatro grupos: «Ventas y caja», «Inventario», «Recibos» y «Sistema». Cada reporte responde una pregunta, como cuánto vendió o qué se está agotando. El supervisor no ve costos: esas columnas salen solo para el administrador.',
    ],
    pasos: [
      'Entre a «Reportes» y pulse el reporte que quiera. Algunos se abren aquí; otros lo llevan a su pantalla.',
      'Elija el período: «Hoy», «Ayer», «Esta semana», «Este mes» o «Entre fechas». Algunos reportes tienen filtros propios, como «Almacén», «Producto» o «Últimos» (30, 60 o 90 días).',
      'Pulse el título de una columna para ordenar, cuando se pueda.',
      'Pulse «Descargar CSV» o «Descargar Excel» para bajar la misma tabla que ve. Están apagados si no hay filas.',
      'Para volver al índice pulse «Todos los reportes».',
    ],
    botones: [
      { nombre: 'Todos los reportes', que: 'Vuelve al índice.' },
      { nombre: 'Hoy / Ayer / Esta semana / Este mes / Entre fechas', que: 'Eligen el período del reporte.' },
      { nombre: 'Descargar CSV', que: 'Baja la tabla como planilla simple que se abre con Excel.' },
      { nombre: 'Descargar Excel', que: 'Baja la tabla como libro de Excel.' },
    ],
    ejemplo:
      'Luis, supervisor, quiere saber qué pedir al proveedor. Abre «Cobertura de existencias» con «Últimos» en 30 días y ve «Parlante portátil» con «Existencia 1» y «Días que alcanza la existencia 10». Pulsa «Descargar Excel» y se lo manda al encargado de compras. Luego abre «Productos sin movimiento» con 90 días y ve tres televisores parados: decide hacer una oferta.',
    siFalla: [
      { problema: '«No hay nada que mostrar en este período.»', solucion: 'Pruebe con otro período o filtro.' },
      { problema: '«Elija un producto» (en «Kardex de un producto»)', solucion: 'El reporte no se arma hasta que elija uno.' },
      { problema: '«Hay más movimientos de los que se pueden mostrar: las cifras son parciales; acorte el período.»', solucion: 'Elija un período más corto.' },
      { problema: '«Este reporte no se muestra mientras haya un conteo abierto…»', solucion: 'Espere a que se cierre el conteo.' },
      { problema: '«Falta el tipo de cambio para valorar en: …»', solucion: 'El administrador debe cargarlo en «Tipo de cambio».' },
    ],
  },

  registro: {
    titulo: 'Registro del sistema',
    parrafos: [
      'Es el cuaderno donde el panel anota qué se hizo, quién lo hizo y cuándo: ventas, anulaciones, cambios de precio, ingresos de mercadería y más. También guarda quién entró al panel y los avisos del sistema. Tiene cuatro pestañas: «Acciones», «Inicios de sesión», «Alertas» y «¿Todo cuadra?» (esta última, solo del administrador).',
    ],
    pasos: [
      'En «Acciones» elija el período («Hoy», «Ayer», «Esta semana», «Este mes» o «Entre fechas»). Por defecto se ve la semana.',
      'Para acotar, elija una «Acción» (por ejemplo «Venta anulada») o una «Persona».',
      'Lea la tabla «Registro de acciones»: «Fecha y hora», «Persona», «Acción» y «Motivo». Pulse «Descargar CSV» o «Descargar Excel» para guardarla.',
      'En «Inicios de sesión» vea quién entró al panel y cuándo; en «Alertas», los avisos del sistema.',
      'Solo el administrador: en «¿Todo cuadra?» pulse «Revisar ahora» (hasta 3 veces por hora). Verá «Todo cuadra.» o la tabla «Diferencias encontradas».',
    ],
    botones: [
      { nombre: 'Hoy / Ayer / Esta semana / Este mes / Entre fechas', que: 'Eligen el período.' },
      { nombre: 'Descargar CSV', que: 'Baja lo que ve como planilla simple.' },
      { nombre: 'Descargar Excel', que: 'Baja lo que ve como libro de Excel.' },
      { nombre: 'Revisar ahora', que: 'Comprueba que ventas, existencias y cajas cuadren (administrador).' },
    ],
    ejemplo:
      'La dueña quiere saber quién cambió un precio. En «Acciones» pulsa «Esta semana» y elige «Cambio de precio» en «Acción»: la tabla muestra «30/11/2026 10:15», «luis@ejemplo.com (Supervisor)». Pulsa «Descargar Excel». Después, en «¿Todo cuadra?», pulsa «Revisar ahora» y lee «Todo cuadra. Se revisaron 120 ventas, 30 turnos, 400 movimientos y 80 productos.»',
    siFalla: [
      { problema: '«No hay registros en este período con esos filtros»', solucion: 'Amplíe el período o quite la acción o la persona.' },
      { problema: '«Hay más de 200 registros en este período: se muestran los más recientes.»', solucion: 'Acorte el período o elija una acción o una persona.' },
      { problema: '«Hay … diferencias» (en «¿Todo cuadra?»)', solucion: 'Avise a NovuTienda con la lista de diferencias.' },
      { problema: '«Ya se revisó varias veces en esta hora. Intente más tarde.»', solucion: 'Se puede usar hasta 3 veces por hora; espere un rato y vuelva a intentar.' },
    ],
  },

  respaldo: {
    titulo: 'Copia de seguridad',
    parrafos: [
      'Baja a su computadora una copia de los datos de su negocio, en un archivo de Excel con una hoja por tema. Solo la ve el administrador. Queda anotado en el «Registro del sistema» quién la bajó y cuándo.',
    ],
    pasos: [
      'En «Qué incluye» vea la lista de lo que se copia: «Ventas y caja», «Recibos», «Registro del sistema» e «Inventario», según lo que su comercio tenga contratado.',
      'Pulse «Descargar copia de seguridad» y espere unos segundos.',
      'Cuando vea «La copia de seguridad se descargó.», busque el archivo «copia-de-seguridad» con la fecha del día en la carpeta de descargas.',
      'Guárdelo en un lugar seguro: tiene costos y datos de ventas. No lo comparta.',
    ],
    botones: [
      { nombre: 'Descargar copia de seguridad', que: 'Prepara y baja el archivo de Excel con todas las partes.' },
    ],
    ejemplo:
      'Es fin de mes. La dueña pulsa «Descargar copia de seguridad» y aparece «La copia de seguridad se descargó.» Queda el archivo «copia-de-seguridad-2026-11-30». Lo abre con Excel, ve las hojas de «Ventas y caja», «Recibos», «Sistema» e «Inventario», y lo guarda en una memoria USB en la caja fuerte.',
    siFalla: [
      { problema: '«No se descargó nada: falló la parte «…».»', solucion: 'Pulse el botón de nuevo. Si sigue, avise a NovuTienda e indique qué parte falló.' },
      { problema: '«Estas partes tenían más datos de los que caben en la copia y salieron incompletas: …»', solucion: 'La copia se bajó, pero esas partes están cortadas; para el detalle use «Reportes» o la pantalla de cada tema.' },
      { problema: '«Ya descargó la copia de seguridad varias veces en esta hora. Intente más tarde.»', solucion: 'Espere un rato y vuelva a intentar.' },
      { problema: '«Solo el administrador puede bajar la copia de seguridad.»', solucion: 'Pídala al administrador.' },
    ],
  },
};

/** Busca `pantalla/pestaña` y, si no hay, `pantalla`; `undefined` si ninguno existe. */
export function textoAyuda(id: string): TextoAyuda | undefined {
  const buscar = (k: string): TextoAyuda | undefined => (Object.hasOwn(TEXTOS_AYUDA, k) ? TEXTOS_AYUDA[k] : undefined);
  return buscar(id) ?? buscar(id.split('/')[0] ?? '');
}
