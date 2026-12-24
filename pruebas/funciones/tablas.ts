// Composición de los callables como la hace `servidor/index.ts`: implementaciones de cada borde unidas a los permisos del
// registro con `tablaDeCallable`. Fuente común de las pruebas que antes leían `roles` y `propietario` de `llamadas/*.ts`.
import { tablaDeCallable } from '../../plataforma/coordinador/encendido.js';
import { accionesConsola } from '../../plataforma/funciones/servidor/llamadas/consola.js';
import { accionesInventarios } from '../../plataforma/funciones/servidor/llamadas/inventarios.js';
import type { TablaAcciones, TablaImplementaciones } from '../../plataforma/funciones/servidor/llamadas/marco.js';
import { accionesMedios } from '../../plataforma/funciones/servidor/llamadas/medios.js';
import { accionesPos } from '../../plataforma/funciones/servidor/llamadas/pos.js';
import { accionesProformas } from '../../plataforma/funciones/servidor/llamadas/proformas.js';
import { accionesRecibos } from '../../plataforma/funciones/servidor/llamadas/recibos.js';
import { accionesRedondeo } from '../../plataforma/funciones/servidor/llamadas/redondeo.js';
import { accionesSistema } from '../../plataforma/funciones/servidor/llamadas/sistema.js';
import { accionesTipoCambio } from '../../plataforma/funciones/servidor/llamadas/tipo-cambio.js';
import { accionesUsuarios } from '../../plataforma/funciones/servidor/llamadas/usuarios.js';

/** Implementaciones por callable; `consola` lleva además las de usuarios y de sistema (Central), igual que en `index.ts`. */
export const IMPLEMENTACIONES: Readonly<Record<string, TablaImplementaciones>> = {
  pos: accionesPos,
  inventarios: accionesInventarios,
  consola: { ...accionesConsola, ...accionesUsuarios, ...accionesTipoCambio, ...accionesRedondeo, ...accionesSistema },
  recibos: accionesRecibos,
  proformas: accionesProformas,
  medios: accionesMedios,
};

/** Tablas finales (con roles y `propietario` del registro) de los seis callables. Lanza si registro y bordes no coinciden. */
export function tablasCompuestas(): Readonly<Record<string, TablaAcciones>> {
  return Object.fromEntries(Object.entries(IMPLEMENTACIONES).map(([callable, impl]) => [callable, tablaDeCallable(callable, impl)]));
}
