import type { Rol } from '@novutienda/nucleo';
import type { PuertoReportesPos } from '../../plataforma/coordinador/reportes-pos.js';

// Contexto mínimo para ejecutar las acciones de reportes del callable `pos` sin emulador: un Firestore de consulta (colección con
// `where` de rango, `orderBy` y `limit`) y un puerto de reportes con los datos que cada prueba le da.

type Doc = Record<string, unknown>;

class Consulta {
  constructor(private readonly docs: readonly Doc[], private readonly filtros: readonly ((d: Doc) => boolean)[] = [], private readonly tope = Infinity, private readonly campoOrden?: string) {}
  where(campo: string, op: string, valor: unknown): Consulta {
    const f = (d: Doc): boolean => {
      const x = d[campo] as number | undefined;
      if (x === undefined) return false;
      return op === '>=' ? x >= (valor as number) : op === '<' ? x < (valor as number) : op === '==' ? (x as unknown) === valor : false;
    };
    return new Consulta(this.docs, [...this.filtros, f], this.tope, this.campoOrden);
  }
  orderBy(campo: string): Consulta { return new Consulta(this.docs, this.filtros, this.tope, campo); }
  limit(n: number): Consulta { return new Consulta(this.docs, this.filtros, n, this.campoOrden); }
  async get(): Promise<{ docs: { data(): Doc }[]; size: number }> {
    let r = this.docs.filter((d) => this.filtros.every((f) => f(d)));
    const campo = this.campoOrden;
    if (campo !== undefined) r = [...r].sort((a, b) => Number(a[campo]) - Number(b[campo]));
    const docs = r.slice(0, this.tope).map((d) => ({ data: (): Doc => d }));
    return { docs, size: docs.length };
  }
}

export interface OpcionesContexto {
  readonly rol: Rol;
  /** Documentos por colección del tenant (`ventas`, `anulaciones`, …). */
  readonly colecciones?: Readonly<Record<string, readonly Doc[]>>;
  readonly puerto?: Partial<PuertoReportesPos>;
  readonly monedas?: readonly string[];
  readonly monedaCosto?: string;
}

/** Contexto con `{ e, tenantId, rol, sesion }` suficiente para `reporteVentas`, `reporteMargen` y `exportarReporteCsv`. */
export function contextoReportes(o: OpcionesContexto): never {
  const colecciones = o.colecciones ?? {};
  const e = {
    firestore: { collection: (ruta: string) => new Consulta(colecciones[ruta.split('/').pop() as string] ?? []) },
    comercialDelTenant: () => Promise.resolve({ monedas: o.monedas ?? ['BOB', 'USD'], mercados: [], ...(o.monedaCosto === undefined ? {} : { monedaCosto: o.monedaCosto }) }),
    ahora: () => 0,
    reportesPos: {
      datosReporteProductos: () => Promise.resolve({}),
      costoDeOperaciones: () => Promise.resolve({}),
      ...o.puerto,
    },
  };
  return { e, tenantId: 't1', rol: o.rol, sesion: { uid: 'u1' } } as never;
}
