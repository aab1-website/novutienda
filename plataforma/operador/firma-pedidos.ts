// Compuerta de la firma de pedidos (reemplaza a D-B1). Cada tenant firma con su clave: `derivada` (HKDF del maestro con su id) o
// `heredada` (el propio maestro, los tenants anteriores). Dos tenants `heredada` compartirían clave y una firma de uno valdría 5 min
// en el host del otro; por eso, mientras un tenant `heredada` con `inventarios` tenga host, ningún otro tenant del proyecto puede
// tenerlo. Un tenant `derivada` no tiene este problema: su clave no verifica la de otro. La usan el mapeo de dominios y el alta.
// Lógica pura: el lector llega por inyección; los mensajes no llevan identificadores.
import { firmaEsHeredada } from '@novutienda/nucleo';

/** Lectura mínima (dentro de una transacción): un documento y los de una colección. */
export interface LectorCompuerta {
  get(ruta: string): Promise<{ readonly existe: boolean; data(): Readonly<Record<string, unknown>> | undefined }>;
  listar(coleccion: string): Promise<readonly { readonly ruta: string; data(): Readonly<Record<string, unknown>> | undefined }[]>;
}

export const MENSAJE_FIRMA_HEREDADA =
  'un tenant con firma de pedidos heredada e inventarios tiene host: ningún otro tenant del proyecto puede tener host mientras comparta la clave maestra (use firma derivada)';
export const MENSAJE_HEREDADA_EN_COMUN =
  'la producción común no admite tenants con firma de pedidos heredada: el tenant debe nacer con firma derivada';

/** Misma fuente que el servidor (`tenants/{t}.modulos`, claves = módulos encendidos). */
export function tieneInventarios(datos: Readonly<Record<string, unknown>> | undefined): boolean {
  const m = datos?.['modulos'];
  return typeof m === 'object' && m !== null && !Array.isArray(m) && Object.hasOwn(m, 'inventarios');
}

/** `true` si el documento firma con el maestro (campo ausente, `heredada` o desconocido) y tiene `inventarios`: es el que bloquea. */
export const heredadaConInventarios = (datos: Readonly<Record<string, unknown>> | undefined): boolean => firmaEsHeredada(datos) && tieneInventarios(datos);

/**
 * `true` si `tenantId` (que tiene o va a tener host) choca con otro por la clave maestra: o bien `tenantId` es `heredada` con
 * `inventarios` y algún otro tenant tiene host, o bien algún otro tenant `heredada` con `inventarios` tiene host. `ignorar` es la ruta
 * de un host que se está moviendo (no cuenta). `propio` son los datos de `tenantId` (por defecto, `tenants/{id}` leído con el lector;
 * el alta pasa los que va a escribir). Con `exigirHostPropio`, solo vale si `tenantId` ya tiene algún host (caso del alta).
 * Cuenta cualquier tenant con la clave, aunque esté suspendido o de baja: es lo más estricto.
 */
export async function firmaHeredadaBloquea(
  lector: LectorCompuerta,
  tenantId: string,
  o: { readonly ignorar?: string; readonly exigirHostPropio?: boolean; readonly propio?: Readonly<Record<string, unknown>> | undefined } = {},
): Promise<boolean> {
  const docs = await lector.listar('dominios');
  const duenos = new Set(docs.filter((d) => d.ruta !== o.ignorar).map((d) => d.data()?.['tenantId']));
  if (o.exigirHostPropio === true && !duenos.has(tenantId)) return false;
  const otros = [...duenos].filter((x): x is string => typeof x === 'string' && x !== tenantId);
  if (otros.length === 0) return false;
  const propio = 'propio' in o ? o.propio : (await lector.get(`tenants/${tenantId}`)).data();
  if (heredadaConInventarios(propio)) return true;
  for (const otro of otros) {
    const ot = await lector.get(`tenants/${otro}`);
    if (ot.existe && heredadaConInventarios(ot.data())) return true;
  }
  return false;
}
