import type { AccionManifiesto, ManifiestoModulo, Rol } from '@novutienda/nucleo';

const accion = (callable: string, nombre: string, roles: readonly Rol[]): AccionManifiesto => ({ callable, nombre, roles });

const ACCIONES_PROFORMAS: readonly (readonly [string, readonly Rol[]])[] = [
  ['leerOpciones', ['sup', 'adm']],
  ['calcular', ['sup', 'adm']],
  ['emitir', ['sup', 'adm']],
  ['listar', ['sup', 'adm']],
  ['leer', ['sup', 'adm']],
  ['pdf', ['sup', 'adm']],
  // Datos bancarios del comercio: el supervisor elige una cuenta al cotizar, pero solo el administrador las edita.
  ['leerCuentas', ['adm']],
  ['guardarCuentas', ['adm']],
];

/**
 * Manifiesto del módulo proformas: las cotizaciones que el comercio entrega a sus clientes. En el código se llaman «proformas»
 * porque «cotización» ya nombra el tipo de cambio (colección `cotizaciones` del núcleo); en pantalla dicen «Cotizaciones».
 *
 * Una proforma es un documento informativo: no reserva ni mueve existencias, no crea ventas ni movimientos de caja y no emite
 * eventos. Por eso `emite` y `consume` van vacíos y el catálogo le llega por un puerto de solo lectura.
 *
 * `encendidoConDependencias` (decisión de Andres del 23/12/2026): rige para todo comercio que tenga inventarios y caja, sin
 * escribir en su documento.
 */
export const manifiestoProformas: ManifiestoModulo = {
  id: 'proformas',
  version: '0.1.0',
  dependeDe: ['nucleo'],
  requiere: ['inventarios', 'pos'],
  encendidoConDependencias: true,
  zona: 'modulo',
  submodulos: [],
  colecciones: [
    { ruta: 'proformas', lectura: [], escritura: 'servidor' },
    // `cuentas` (datos bancarios del comercio) y `contador` (correlativo).
    { ruta: 'proformas_config', lectura: [], escritura: 'servidor' },
  ],
  emite: [],
  consume: [],
  acciones: ACCIONES_PROFORMAS.map(([nombre, roles]) => accion('proformas', nombre, roles)),
  pantallas: [{ id: 'proformas', titulo: 'Cotizaciones', roles: ['sup', 'adm'], orden: 25 }],
};
