import type { UsuarioVista } from '../../api/tipos.js';
import { textoRol } from '../../util/acciones-auditoria.js';

/** Lo que se muestra cuando el uid ya no corresponde a ningún miembro del comercio (nunca el uid). */
export const PERSONA_NO_REGISTRADA = 'Persona ya no registrada (Vendedor)';

/**
 * Quién es una persona para quien supervisa: su correo y su rol en palabras («ana@correo.com (Supervisor)»).
 * Si no se conoce (ya no es miembro, o la lista no se pudo leer) dice «Persona ya no registrada (Vendedor)»; el uid no se muestra.
 */
export function personaDe(uid: string, usuarios: readonly UsuarioVista[] | undefined): string {
  const u = usuarios?.find((x) => x.uid === uid);
  return u?.correo ? `${u.correo} (${textoRol(u.rol)})` : PERSONA_NO_REGISTRADA;
}
