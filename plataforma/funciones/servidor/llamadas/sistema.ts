// Acciones de sistema del tenant (Central, plano §5.2): lo que todo comercio ve igual en su Tablero de inicio, tenga los
// módulos que tenga (encargo del 29/11/2026, PR-4). Viajan dentro del callable `consola` (`index.ts` las compone) para no
// cambiar el contrato del panel; los roles los declara el manifiesto del panel.
//
// `resumenInicio` junta en una lectura lo que el Tablero muestra fuera de las tarjetas de módulo: el tipo de cambio cargado
// de cada mercado, el enlace al sitio, las últimas alertas del sistema y los pendientes internos (D2). Las cifras de ventas
// y de inventario las aportan las tarjetas de cada módulo con sus propios callables.
import { logger } from 'firebase-functions';
import { HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { leerCotizacionDe, SinCotizacionUtilizable, validarRangoPeriodo, zonaPrincipal } from '@novutienda/nucleo';
import { accion, moduloApagado, type TablaImplementaciones } from './marco.js';
import { objeto } from './comunes.js';
import { contarPendientes, hostsDelTenant, type FirestoreInicio } from '../../../coordinador/inicio.js';

const ruta = (t: string, col: string): string => `tenants/${t}/${col}`;

/** Cuántas alertas recientes muestra el Tablero (el resto, en el Registro del sistema). */
export const ALERTAS_INICIO = 5;

const PERIODO = objeto({ desde: z.string().max(40), hasta: z.string().max(40), zona: z.string().max(64) });

/** Tipo de cambio de un mercado tal como lo ve el Tablero. */
export type CotizacionInicio =
  | { readonly mercado: string; readonly estado: 'vigente' | 'ultimo_verificado' | string; readonly par: string; readonly valor: number; readonly fecha: string; readonly fuente: string }
  | { readonly mercado: string; readonly estado: 'sin_cotizacion' };

/**
 * Alerta del sistema, sin datos de clientes ni el detalle técnico: tipo (`fallas_fuente`, `cotizacion_vieja`…), mercado y
 * fecha. El panel la traduce a palabras de usuaria.
 */
export interface AlertaInicio {
  readonly id: string;
  readonly tipo: string;
  readonly mercado: string;
  readonly fecha: string;
}

const fechaIso = (x: unknown): string => {
  if (typeof x === 'string') return x;
  const d = x as { toDate?: () => Date } | undefined;
  return typeof d?.toDate === 'function' ? d.toDate().toISOString() : '';
};

/** Proyección cerrada de una alerta: lista blanca de campos cortos. */
export function vistaAlerta(id: string, x: Record<string, unknown>): AlertaInicio {
  const texto = (k: string, max: number): string => (typeof x[k] === 'string' ? (x[k] as string).slice(0, max) : '');
  return { id: id.slice(0, 120), tipo: texto('tipo', 40) || 'sistema', mercado: texto('mercado', 2), fecha: fechaIso(x['creadaEn']) };
}

export const accionesSistema: TablaImplementaciones = {
  /**
   * Resumen del Tablero de inicio (sup, adm). Recibe el período ya resuelto por el panel; la zona se contrasta con la del
   * mercado principal del tenant (D7) y, si difiere, se rechaza: el servidor no cree a ciegas la zona del cliente.
   */
  resumenInicio: accion({
    esquema: objeto({ periodo: PERIODO }),
    ejecutar: async (c, d) => {
      const rango = validarRangoPeriodo(d.periodo);
      if (!rango.ok) throw new HttpsError('invalid-argument', 'El período no es válido.');
      const comercial = await c.e.comercialDelTenant(c.tenantId);
      if (rango.valor.zona !== zonaPrincipal(comercial)) throw new HttpsError('invalid-argument', 'La zona horaria no es la del negocio. Recargue la página.');
      const modulos = await c.e.modulosDelTenant(c.tenantId);
      if (modulos === undefined) throw moduloApagado('Este negocio no está habilitado.');
      // El puerto pide solo lo que usa (colección, where, orderBy, limit, count, get); el tipo del Admin SDK lo cumple, pero sus
      // sobrecargas genéricas no calzan con una interfaz mínima, por eso la conversión.
      const db = c.e.firestore as unknown as FirestoreInicio;

      const cotizaciones = async (): Promise<CotizacionInicio[]> => {
        const salida: CotizacionInicio[] = [];
        for (const { id, tipoCambio } of comercial.mercados) {
          if (tipoCambio == null) continue;
          try {
            const k = await leerCotizacionDe(c.e.almacenCotizaciones, id, c.e.ahora(), { tenantId: c.tenantId, comercial });
            salida.push({ mercado: id, estado: k.estado, par: k.par, valor: k.valor, fecha: k.fecha, fuente: k.fuente });
          } catch (err) {
            if (!(err instanceof SinCotizacionUtilizable)) throw err;
            salida.push({ mercado: id, estado: 'sin_cotizacion' });
          }
        }
        return salida;
      };
      const alertas = async (): Promise<AlertaInicio[]> =>
        (await c.e.firestore.collection(ruta(c.tenantId, 'alertas')).orderBy('creadaEn', 'desc').limit(ALERTAS_INICIO).get()).docs.map((a) =>
          vistaAlerta(a.id, a.data()),
        );

      const [k, hosts, a, pendientes] = await Promise.all([
        cotizaciones(),
        hostsDelTenant(db, c.tenantId),
        alertas(),
        contarPendientes(db, c.tenantId, [...modulos], rango.valor, (m, datos) => logger.warn(m, datos)),
      ]);
      return { cotizaciones: k, sitio: { hosts: [...hosts] }, alertas: a, pendientes };
    },
  }),
};
