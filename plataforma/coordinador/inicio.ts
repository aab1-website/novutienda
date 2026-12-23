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
/** Proyecto de la instancia en ejecución (Functions): GCLOUD_PROJECT, si no GOOGLE_CLOUD_PROJECT, si no ''. */
export const proyectoDeLaInstancia = (): string => process.env['GCLOUD_PROJECT'] ?? process.env['GOOGLE_CLOUD_PROJECT'] ?? '';

export const MAX_HOSTS = 5;

const ES_HOST_TECNICO = /\.(web\.app|firebaseapp\.com)$/;

/**
 * Hosts públicos del tenant, el principal primero: primero los dominios propios (no los técnicos de Firebase), luego los
 * técnicos (`.web.app` antes que `.firebaseapp.com`) y al final el sitio por defecto del proyecto (`<proyecto>.web.app` y `<proyecto>.firebaseapp.com`), que en una
 * producción dedicada no es la tienda (muestra «Sitio en preparación») aunque esté mapeado porque una integración llama a la
 * API por él. Dentro de cada grupo, orden alfabético. Lista vacía si el operador todavía no mapeó ninguno.
 */
export async function hostsDelTenant(db: FirestoreInicio, tenantId: string, proyecto = ''): Promise<readonly string[]> {
  const snap = await (db.collection('dominios') as ConsultaDocs).where('tenantId', '==', tenantId).limit(MAX_HOSTS * 4).get();
  const porDefecto = proyecto === '' ? new Set<string>() : new Set([`${proyecto}.web.app`, `${proyecto}.firebaseapp.com`]);
  // Dominio propio, técnico `.web.app`, técnico `.firebaseapp.com` (mismo sitio, dirección menos clara), sitio por defecto.
  const grupo = (h: string): number => (porDefecto.has(h) ? 3 : h.endsWith('.firebaseapp.com') ? 2 : ES_HOST_TECNICO.test(h) ? 1 : 0);
  return snap.docs
    .map((d) => d.id)
    .filter((h) => esHostValido(h))
    .sort((a, b) => grupo(a) - grupo(b) || a.localeCompare(b))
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

/** Registro estructurado de avisos, sin datos personales (el servidor entrega `logger.warn`). */
export type AvisarConteo = (mensaje: string, datos: Readonly<Record<string, unknown>>) => void;

async function contar(coleccion: string, q: ConsultaConteo, avisar: AvisarConteo): Promise<number | null> {
  try {
    return (await q.count().get()).data().count;
  } catch (err) {
    // Un índice que falta o una lectura caída no tumba el Tablero: esa cifra no se muestra, pero queda en el registro
    // (sin datos del tenant ni del documento) para que alguien se entere.
    const codigo = (err as { code?: unknown } | null)?.code;
    avisar('conteo de pendientes fallido', { alerta: 'inicio', coleccion, codigo: typeof codigo === 'string' || typeof codigo === 'number' ? codigo : 'desconocido' });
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
  avisar: AvisarConteo = () => undefined,
): Promise<Pendientes> {
  const encendido = (m: string): boolean => modulos.includes(m);
  const col = (c: string): ConsultaConteo => db.collection(ruta(tenantId, c));
  const [aprobaciones, mermas, conteos, recibosFallidos, pedidosRechazados] = await Promise.all([
    encendido('pos') ? contar('aprobaciones_descuento', col('aprobaciones_descuento').where('estado', '==', 'pendiente'), avisar) : null,
    encendido('inventarios') ? contar('mermas', col('mermas').where('estado', '==', 'solicitada'), avisar) : null,
    encendido('inventarios') ? contar('conteos', col('conteos').where('estado', '==', 'abierto'), avisar) : null,
    encendido('recibos') ? contar('recibos', col('recibos').where('envioWhatsapp.estado', '==', 'fallido'), avisar) : null,
    // Usa el índice existente auditoria(accion asc, en desc), el mismo del filtro por acción del registro.
    encendido('inventarios')
      ? contar('auditoria', col('auditoria').where('accion', '==', 'inventarios.pedido-rechazado').where('en', '>=', new Date(periodo.desdeMs)).where('en', '<', new Date(periodo.hastaMs)).orderBy('en', 'desc'), avisar)
      : null,
  ]);
  return { aprobaciones, mermas, conteos, recibosFallidos, pedidosRechazados };
}
