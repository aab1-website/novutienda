// Puertos de los reportes de pos que leen datos de inventarios (encargo del 29/11/2026, PR-8 y PR-10 de S2). Cruzan dos
// módulos, por eso viven en el coordinador (prueba de ubicación, pregunta 6). Solo lectura, fuera de transacción.
//  - `datosReporteProductos`: categoría y marca VIGENTES de cada producto (la línea de venta no las guarda: H5 del plan;
//    el reporte lo rotula «categoría vigente»).
//  - `costoDeOperaciones`: costo de lo vendido de cada venta = Σ |delta| × costoUSDUnit de los movimientos de su operación
//    `venta-{id}`, o `nc-{pedidoId}` si la venta es de un pedido de WhatsApp (se lee de la venta solo cuando `venta-{id}`
//    no tiene movimientos) (el costo del momento de la venta, en la moneda de costo del comercio: H4, I7). Las unidades de un
//    movimiento sin costo cargado se cuentan aparte (`sinCosto`), para avisar «margen incompleto».

/** Lo mínimo de Firestore que usan (Admin SDK o un doble). */
export interface FirestoreReportes {
  doc(ruta: string): { get(): Promise<{ readonly exists: boolean; data(): Record<string, unknown> | undefined }> };
  collection(ruta: string): {
    where(campo: string, op: 'in', valores: readonly string[]): { get(): Promise<{ readonly docs: readonly { data(): Record<string, unknown> }[] }> };
  };
}

export interface DatosProductoReporte {
  readonly categoria: string | null;
  readonly marca: string | null;
}

export interface CostoOperacion {
  readonly monedaCosto: string;
  /** Centavos de la moneda de costo. */
  readonly costo: number;
  /** Unidades vendidas cuyo movimiento no tiene costo cargado. */
  readonly sinCosto: number;
}

export interface PuertoReportesPos {
  datosReporteProductos(tenantId: string, productoIds: readonly string[]): Promise<Readonly<Record<string, DatosProductoReporte>>>;
  costoDeOperaciones(tenantId: string, ventaIds: readonly string[]): Promise<Readonly<Record<string, CostoOperacion>>>;
}

/** Tope de ids por llamada (un reporte pide por tandas; más allá se rechaza para no leer sin límite). */
export const MAX_IDS_REPORTE = 2_000;
/** Firestore admite hasta 30 valores en un filtro `in`. */
const TANDA_IN = 30;
/** Lecturas de documentos en paralelo por tanda. */
const TANDA_DOCS = 100;

const SEGMENTO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const unicos = (ids: readonly string[]): string[] => {
  if (ids.length > MAX_IDS_REPORTE) throw new RangeError(`a lo sumo ${MAX_IDS_REPORTE} ids por llamada`);
  return [...new Set(ids)].filter((x) => SEGMENTO.test(x));
};
const texto = (x: unknown): string | null => (typeof x === 'string' && x.trim() !== '' ? x : null);

function partir<T>(xs: readonly T[], n: number): T[][] {
  const salida: T[][] = [];
  for (let i = 0; i < xs.length; i += n) salida.push(xs.slice(i, i + n));
  return salida;
}

/** `monedaCostoDe(tenantId)` la da el lector comercial del coordinador (USD si el comercio no declara otra). */
export function crearPuertoReportesPos(db: FirestoreReportes, monedaCostoDe: (tenantId: string) => Promise<string>): PuertoReportesPos {
  return {
    async datosReporteProductos(tenantId, productoIds) {
      const salida: Record<string, DatosProductoReporte> = {};
      for (const tanda of partir(unicos(productoIds), TANDA_DOCS)) {
        const snaps = await Promise.all(tanda.map((id) => db.doc(`tenants/${tenantId}/productos/${id}`).get()));
        snaps.forEach((s, i) => {
          const d = s.exists ? s.data() : undefined;
          if (d !== undefined) salida[tanda[i] as string] = { categoria: texto(d['categoria']), marca: texto(d['marca']) };
        });
      }
      return salida;
    },
    async costoDeOperaciones(tenantId, ventaIds) {
      const ids = unicos(ventaIds);
      const monedaCosto = await monedaCostoDe(tenantId);
      const salida: Record<string, CostoOperacion> = Object.fromEntries(ids.map((id) => [id, { monedaCosto, costo: 0, sinCosto: 0 }]));
      /** Suma los movimientos de las operaciones pedidas (`operacionId` → venta); devuelve las ventas que tenían movimientos. */
      const sumar = async (ventaDe: ReadonlyMap<string, string>): Promise<Set<string>> => {
        const con = new Set<string>();
        for (const tanda of partir([...ventaDe.keys()], TANDA_IN)) {
          const snap = await db.collection(`tenants/${tenantId}/movimientos`).where('operacionId', 'in', tanda).get();
          for (const m of snap.docs) {
            const d = m.data();
            const ventaId = ventaDe.get(String(d['operacionId']));
            const previo = ventaId === undefined ? undefined : salida[ventaId];
            if (ventaId === undefined || previo === undefined) continue;
            con.add(ventaId);
            const unidades = Math.abs(typeof d['delta'] === 'number' ? d['delta'] : 0);
            const unit = d['costoUSDUnit'];
            salida[ventaId] = typeof unit === 'number' && Number.isFinite(unit)
              ? { ...previo, costo: previo.costo + unidades * unit }
              : { ...previo, sinCosto: previo.sinCosto + unidades };
          }
        }
        return con;
      };
      const conMovimientos = await sumar(new Map(ids.map((id) => [`venta-${id}`, id])));
      // La venta de un pedido de WhatsApp no tiene `venta-{id}`: su salida es la del pedido, que dice la propia venta.
      const dePedidos = new Map<string, string>();
      for (const tanda of partir(ids.filter((id) => !conMovimientos.has(id)), TANDA_DOCS)) {
        const snaps = await Promise.all(tanda.map((id) => db.doc(`tenants/${tenantId}/ventas/${id}`).get()));
        snaps.forEach((s, i) => {
          const d = s.exists ? s.data() : undefined;
          const pedidoId = d?.['origen'] === 'whatsapp' ? texto(d['pedidoId']) : null;
          if (pedidoId !== null) dePedidos.set(`nc-${pedidoId}`, tanda[i] as string);
        });
      }
      await sumar(dePedidos);
      return salida;
    },
  };
}
