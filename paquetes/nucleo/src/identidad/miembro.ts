// Lectura del miembro activo de un tenant dentro de una transacción (pedido de pos para las multas a vendedores, D12b,
// 29/11/2026): quien multa necesita saber, en la misma transacción que escribe, el rol VIGENTE del multado. El espejo
// `tenants/{t}/miembros/{uid}` lo escriben `asignarRol` ({ rol }) y la activación de invitaciones ({ rol, estado: 'activo' });
// una invitación pendiente tiene `estado: 'invitado'` y un miembro dado de baja no tiene documento.
import type { Rol } from '../registro/tipos.js';
import type { TransaccionMin } from '../limites/transaccion.js';
import { esRol } from './asignar.js';

const SEGMENTO = /^[^/\s]{1,128}$/;

/**
 * Rol del miembro si está ACTIVO en el tenant; `undefined` si no existe, está dado de baja, su invitación sigue
 * pendiente o el documento no tiene un rol válido (falla cerrado). Lee dentro de `tx`: la decisión y la escritura que
 * dependen de ella quedan en la misma transacción.
 */
export async function leerMiembroActivo(tx: Pick<TransaccionMin, 'get'>, tenantId: string, uid: string): Promise<{ rol: Rol } | undefined> {
  if (!SEGMENTO.test(tenantId) || !SEGMENTO.test(uid)) return undefined;
  const doc = await tx.get(`tenants/${tenantId}/miembros/${uid}`);
  if (!doc.existe) return undefined;
  const d = doc.data();
  const estado = d?.['estado'];
  if (estado !== undefined && estado !== 'activo') return undefined;
  const rol = d?.['rol'];
  return esRol(rol) ? { rol } : undefined;
}
