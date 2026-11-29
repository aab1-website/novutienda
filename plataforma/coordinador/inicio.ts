// Puertos del Tablero de inicio (pantalla Central `inicio`, encargo del 29/11/2026) que cruzan zonas, por eso viven en el
// coordinador (prueba de ubicación, pregunta 6):
//  - `hostsDelTenant`: el enlace al sitio público sale de `dominios/{host}` = {tenantId} (lo escribe solo el operador,
//    zona Plataforma); Central no puede leerlo por su cuenta.
//  - `contarPendientes`: «mensajes no resueltos» según D2 = pendientes INTERNOS de NovuTienda, que están repartidos en
//    colecciones de pos, inventarios y recibos. Solo se cuentan los de módulos ENCENDIDOS; un módulo apagado da `null`
//    (la tarjeta no lo muestra). Solo conteos (agregados de Firestore: una lectura por cada 1000 documentos), nunca
//    documentos: nada de nombres, teléfonos ni montos de clientes sale de aquí.
import { esHostValido } from '../operador/dominio.js';

/** Lo mínimo de Firestore que usan estos puertos (Admin SDK o un doble en las pruebas). */
export interface ConsultaConteo {
  where(campo: string, op: '==' | '>=' | '<', valor: unknown): ConsultaConteo;
  orderBy(campo: string, dir: 'desc'): ConsultaConteo;
  count(): { get(): Promise<{ data(): { count: number } }> };
}
export interface ConsultaDocs {
  where(campo: string, op: '==', valor: unknown): ConsultaDocs;
  limit(n: number): ConsultaDocs;
  get(): Promise<{ docs: readonly { id: string }[] }>;
}
export interface FirestoreInicio {
  collection(ruta: string): ConsultaConteo & ConsultaDocs;
}

/** Tope de hosts que se devuelven (un tenant tiene uno o dos: su dominio y, a lo sumo, el de prueba). */
export const MAX_HOSTS = 5;

const ES_HOST_TECNICO = /\.(web\.app|firebaseapp\.com)$/;

/**
 * Hosts públicos del tenant, el principal primero: primero los dominios propios (no los técnicos de Firebase), luego en
 * orden alfabético. Lista vacía si el operador todavía no mapeó ninguno.
 */
export async function hostsDelTenant(db: FirestoreInicio, tenantId: string): Promise<readonly string[]> {
  const snap = await (db.collection('dominios') as ConsultaDocs).where('tenantId', '==', tenantId).limit(MAX_HOSTS * 4).get();
  return snap.docs
    .map((d) => d.id)
    .filter((h) => esHostValido(h))
    .sort((a, b) => Number(ES_HOST_TECNICO.test(a)) - Number(ES_HOST_TECNICO.test(b)) || a.localeCompare(b))
    .slice(0, MAX_HOSTS);
}

/** Pendientes internos (D2). `null` = el módulo dueño está apagado o la cifra no se pudo leer (la tarjeta no la muestra). */
export interface Pendientes {
  /** Solicitudes de descuento o crédito esperando que un supervisor las apruebe (pos). */
  readonly aprobaciones: number | null;
  /** Mermas solicitadas sin resolver (inventarios). */
  readonly mermas: number | null;
  /** Conteos ciegos abiertos (inventarios). */
  readonly conteos: number | null;
  /** Recibos cuyo envío por WhatsApp falló (recibos). */
  readonly recibosFallidos: number | null;
  /** Pedidos de WhatsApp rechazados por falta de stock en el período (inventarios; quedan solo en la auditoría). */
  readonly pedidosRechazados: number | null;
}

const ruta = (t: string, col: string): string => `tenants/${t}/${col}`;

async function contar(q: ConsultaConteo): Promise<number | null> {
  try {
    return (await q.count().get()).data().count;
  } catch {
    // Un índice que falta o una lectura caída no tumba el Tablero: esa cifra no se muestra.
    return null;
  }
}

/**
 * Cuenta los pendientes internos del tenant. `desdeMs`/`hastaMs` acotan solo los pedidos rechazados (son eventos del
 * período); el resto son estados abiertos HOY, sin importar cuándo se crearon.
 */
export async function contarPendientes(
  db: FirestoreInicio,
  tenantId: string,
  modulos: readonly string[],
  periodo: { readonly desdeMs: number; readonly hastaMs: number },
): Promise<Pendientes> {
  const encendido = (m: string): boolean => modulos.includes(m);
  const col = (c: string): ConsultaConteo => db.collection(ruta(tenantId, c));
  const [aprobaciones, mermas, conteos, recibosFallidos, pedidosRechazados] = await Promise.all([
    encendido('pos') ? contar(col('aprobaciones_descuento').where('estado', '==', 'pendiente')) : null,
    encendido('inventarios') ? contar(col('mermas').where('estado', '==', 'solicitada')) : null,
    encendido('inventarios') ? contar(col('conteos').where('estado', '==', 'abierto')) : null,
    encendido('recibos') ? contar(col('recibos').where('envioWhatsapp.estado', '==', 'fallido')) : null,
    // Usa el índice existente auditoria(accion asc, en desc), el mismo del filtro por acción del registro.
    encendido('inventarios')
      ? contar(col('auditoria').where('accion', '==', 'inventarios.pedido-rechazado').where('en', '>=', new Date(periodo.desdeMs)).where('en', '<', new Date(periodo.hastaMs)).orderBy('en', 'desc'))
      : null,
  ]);
  return { aprobaciones, mermas, conteos, recibosFallidos, pedidosRechazados };
}
