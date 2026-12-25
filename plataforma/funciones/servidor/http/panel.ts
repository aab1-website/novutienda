// Marca del ingreso al panel: `GET /api/panel/v1/marca` → `{ nombre, logo }`, sin credencial (la pide la pantalla de ingreso).
// Solo responde con datos cuando la instalación tiene UN comercio y está activo (uno suspendido también cuenta): con cero o con varios
// devuelve los dos campos en `null`, así no se revela la lista de comercios de una instalación compartida (mientras aloje uno solo, sí muestra la marca de ese).
// Solo salen el nombre del negocio y la URL pública del logo, los mismos datos de vitrina de su sitio.
import { esTenantIdValido } from '@novutienda/nucleo';
import { logger } from 'firebase-functions';
import type { Entorno } from '../entorno.js';
import { json, type PeticionHttp, type RespuestaApi } from './tipos.js';

export interface MarcaPanel {
  readonly nombre: string | null;
  readonly logo: string | null;
}

export const RUTA_MARCA = '/api/panel/v1/marca';
/** La ruta es pública: la caché acota las lecturas de Firestore a una tanda por instancia y por ventana; más corta si faltó algo. */
export const TTL_MARCA_MS = 300_000;
export const TTL_MARCA_FALLA_MS = 30_000;

const SIN_MARCA: MarcaPanel = { nombre: null, logo: null };
const cache = new WeakMap<Entorno, { venceMs: number; readonly valor: Promise<MarcaPanel | undefined> }>();

async function leerMarca(e: Entorno): Promise<MarcaPanel> {
  // Dos bastan para saber si es el único: el costo no crece con la cantidad de comercios.
  const { docs } = await e.firestore.collection('tenants').where('estado', 'in', ['activo', 'suspendido']).limit(2).get();
  const unico = docs.length === 1 ? docs[0] : undefined;
  const tenantId = unico?.id;
  if (unico?.get('estado') !== 'activo' || !esTenantIdValido(tenantId)) return SIN_MARCA;
  const [nombre, logo] = await Promise.all([e.nombreDelNegocio(tenantId), e.logoDelNegocio(tenantId)]);
  return { nombre, logo };
}

/** `undefined` = no se pudo leer (distinto de «no hay marca», para que el navegador conserve la que recuerda). */
function marcaEnCache(e: Entorno): Promise<MarcaPanel | undefined> {
  const guardada = cache.get(e);
  if (guardada !== undefined && e.ahora() < guardada.venceMs) return guardada.valor;
  const entrada = {
    venceMs: e.ahora() + TTL_MARCA_MS,
    valor: leerMarca(e).then(
      (m) => {
        // Los puertos devuelven `null` tanto si el dato no existe como si su lectura falló: se vuelve a mirar pronto.
        if (m !== SIN_MARCA && (m.nombre === null || m.logo === null)) entrada.venceMs = e.ahora() + TTL_MARCA_FALLA_MS;
        return m;
      },
      (err: unknown) => {
        logger.warn('marca del panel: no se pudo leer', { error: err instanceof Error ? err.name : 'desconocido' });
        entrada.venceMs = e.ahora() + TTL_MARCA_FALLA_MS;
        return undefined;
      },
    ),
  };
  cache.set(e, entrada);
  return entrada.valor;
}

export async function manejarMarcaPanel(e: Entorno, req: PeticionHttp): Promise<RespuestaApi> {
  if (req.metodo.toUpperCase() !== 'GET') return json(405, { error: 'metodo_no_permitido' }, { Allow: 'GET' });
  const marca = await marcaEnCache(e);
  return marca === undefined ? json(503, { error: 'no_disponible' }) : json(200, marca);
}
