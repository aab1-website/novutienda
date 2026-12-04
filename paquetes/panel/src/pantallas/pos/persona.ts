import type { UsuarioVista } from '../../api/tipos.js';
import { textoRol } from '../../util/acciones-auditoria.js';

/** Cuando la persona no se puede identificar (ya no es miembro o la lista no se pudo leer); nunca el uid ni un rol inventado. */
export const PERSONA_NO_REGISTRADA = 'Otra persona';
/** Mientras la lista de usuarios carga, no se afirma nada. */
export const PERSONA_CARGANDO = '…';

/**
 * Quién es una persona para quien supervisa: su correo y su rol vigente en palabras («ana@correo.com (Supervisor)»).
 * `usuarios` es `undefined` mientras carga (se muestra «…»); si ya cargó y no se conoce, «Otra persona».
 */
export function personaDe(uid: string, usuarios: readonly UsuarioVista[] | undefined, cargando = false): string {
  if (cargando && usuarios === undefined) return PERSONA_CARGANDO;
  const u = usuarios?.find((x) => x.uid === uid);
  return u?.correo ? `${u.correo} (${textoRol(u.rol)})` : PERSONA_NO_REGISTRADA;
}
