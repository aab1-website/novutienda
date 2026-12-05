import type { UsuarioVista } from '../../api/tipos.js';
import { useApp } from '../../ui/contexto.js';
import { useCarga } from '../../ui/hooks.js';

/**
 * Usuarios del comercio para rotular «quién fue» en las tablas de Inventario. Solo `sup` y `adm` pueden listarlos; para el
 * resto (o si la llamada falla) la lista queda vacía. Quien mira siempre figura con su correo de sesión, así que su propio
 * nombre sale aunque la lista no lo traiga.
 */
export function useUsuarios(): readonly UsuarioVista[] {
  const { api, usuario } = useApp();
  const puede = usuario.rol === 'sup' || usuario.rol === 'adm';
  const c = useCarga(() => (puede ? api.llamar('listarUsuarios', {}).catch((): readonly UsuarioVista[] => []) : Promise.resolve<readonly UsuarioVista[]>([])), [puede]);
  const lista = c.datos ?? [];
  const yo: UsuarioVista = { uid: usuario.uid, correo: usuario.correo === '' ? null : usuario.correo, rol: usuario.rol, verificado: true };
  return [yo, ...lista.filter((u) => u.uid !== usuario.uid)];
}
