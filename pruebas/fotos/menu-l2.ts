// Foto del menú del panel (ITEMS_MENU de paquetes/panel/src/util/menu.ts antes de L2-2). El orden es la posición.
export const FOTO_MENU_L2: readonly { readonly id: string; readonly titulo: string; readonly roles: readonly string[] }[] = [
  // Tablero de inicio (29/11/2026): entrada por omisión del administrador y del supervisor (D5).
  { id: 'inicio', titulo: 'Inicio', roles: ['sup', 'adm'] },
  { id: 'reportes', titulo: 'Reportes', roles: ['sup', 'adm'] },
  { id: 'venta', titulo: 'Venta', roles: ['caj', 'sup', 'adm'] },
  { id: 'recibos', titulo: 'Recibos', roles: ['caj', 'sup', 'adm'] },
  { id: 'proformas', titulo: 'Cotizaciones', roles: ['sup', 'adm'] },
  { id: 'inventario', titulo: 'Inventario', roles: ['sup', 'adm'] },
  { id: 'mermas', titulo: 'Mermas', roles: ['sup', 'adm'] },
  { id: 'aprobaciones', titulo: 'Aprobaciones', roles: ['sup', 'adm'] },
  { id: 'supervision', titulo: 'Supervisión', roles: ['sup', 'adm'] },
  { id: 'catalogo', titulo: 'Catálogo y sitio', roles: ['sup', 'adm'] },
  { id: 'usuarios', titulo: 'Usuarios', roles: ['adm'] },
  { id: 'tipoCambio', titulo: 'Tipo de cambio', roles: ['adm'] },
  { id: 'registro', titulo: 'Registro del sistema', roles: ['sup', 'adm'] },
  { id: 'configuracion', titulo: 'Configuración', roles: ['adm'] },
  { id: 'respaldo', titulo: 'Copia de seguridad', roles: ['adm'] },
  { id: 'manual', titulo: 'Manual', roles: ['caj', 'sup', 'adm'] },
];

/** Título que `caj` ve para la pantalla `recibos`. */
export const TITULO_RECIBOS_CAJ = 'Mis recibos';
