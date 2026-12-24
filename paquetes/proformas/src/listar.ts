import { esFechaCivil } from '@novutienda/nucleo';
import type { LecturaProformas } from './puertos.js';
import type { ActorProforma, Proforma, ResumenProforma } from './tipos.js';
import { exigirRol, invalida } from './validar.js';

export const LIMITE_LISTA = 50;
/** Tope de documentos que se revisan para buscar por cliente o por fechas (el nombre no está indexado). */
export const MAX_CANDIDATOS = 500;

export interface ConsultaProformas {
  readonly numero?: number;
  /** Parte del nombre del cliente, sin distinguir mayúsculas ni tildes. */
  readonly cliente?: string;
  readonly desde?: string;
  readonly hasta?: string;
  readonly limite?: number;
  /** Cursor: correlativo de la última fila recibida. */
  readonly antesDe?: number;
}

export interface PaginaProformas {
  readonly proformas: readonly ResumenProforma[];
  /** Cursor de la página siguiente; ausente si no hay más. */
  readonly siguiente?: number;
  /** La búsqueda revisó el máximo de documentos: puede haber más coincidencias; conviene acotar las fechas. */
  readonly recortado: boolean;
}

const normalizar = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const resumir = (p: Proforma): ResumenProforma => ({
  proformaId: p.proformaId, numero: p.numero, fecha: p.fecha, validaHasta: p.validaHasta,
  cliente: p.cliente.nombre, ejecutivo: p.ejecutivo.nombre, moneda: p.moneda, total: p.total,
});

/** Histórico, de la más nueva a la más vieja. Descarta cualquier documento de otro comercio. */
export async function listarProformas(lectura: LecturaProformas, tenantId: string, actor: ActorProforma, c: ConsultaProformas): Promise<PaginaProformas> {
  exigirRol(actor, ['sup', 'adm']);
  for (const f of [c.desde, c.hasta]) if (f !== undefined && !esFechaCivil(f)) throw invalida('Las fechas no son válidas');
  if (c.desde !== undefined && c.hasta !== undefined && c.desde > c.hasta) throw invalida('La fecha inicial no puede ser posterior a la final');
  const limite = c.limite ?? LIMITE_LISTA;
  if (!Number.isInteger(limite) || limite < 1 || limite > 200) throw invalida('El límite debe estar entre 1 y 200');
  const cliente = c.cliente === undefined || normalizar(c.cliente) === '' ? undefined : normalizar(c.cliente);
  const enMemoria = cliente !== undefined || c.desde !== undefined || c.hasta !== undefined;
  const tope = enMemoria ? MAX_CANDIDATOS : limite + 1;
  const docs = await lectura.consultar(tenantId, {
    ...(c.numero !== undefined ? { numero: c.numero } : {}), ...(c.desde !== undefined ? { desde: c.desde } : {}),
    ...(c.hasta !== undefined ? { hasta: c.hasta } : {}), ...(c.antesDe !== undefined ? { antesDe: c.antesDe } : {}),
  }, tope);
  const filas = docs
    .filter((p) => p.tenantId === tenantId)
    .filter((p) => c.numero === undefined || p.numero === c.numero)
    .filter((p) => c.antesDe === undefined || p.numero < c.antesDe)
    .filter((p) => (c.desde === undefined || p.fecha >= c.desde) && (c.hasta === undefined || p.fecha <= c.hasta))
    .filter((p) => cliente === undefined || normalizar(p.cliente.nombre).includes(cliente))
    .sort((a, b) => b.numero - a.numero);
  const pagina = filas.slice(0, limite);
  const ultima = pagina.at(-1);
  return {
    proformas: pagina.map(resumir),
    ...(filas.length > limite && ultima !== undefined ? { siguiente: ultima.numero } : {}),
    recortado: enMemoria && docs.length >= MAX_CANDIDATOS,
  };
}
