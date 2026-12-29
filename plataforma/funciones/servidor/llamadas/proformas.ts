// Callable `proformas` (en pantalla, «Cotizaciones»): calcular y emitir cotizaciones, histórico, PDF y cuentas de cobro. Emitir no toca
// existencias, ventas ni caja. Los importes los calcula siempre el servidor;
// la petición solo puede llevar un precio si es del administrador (lo comprueba el módulo).
import { z } from 'zod';
import {
  calcular, emitirProforma, generarPdfProforma, guardarCuentas, leerCuentas, leerOpciones, leerProforma, listarProformas, MAX_CUENTAS, MAX_LINEAS, MAX_VALIDEZ_DIAS, MONEDAS_PROFORMA,
} from '@novutienda/proformas';
import { accion, actorPos, type TablaImplementaciones } from './marco.js';
import { ID_PRODUCTO, LIMITE, objeto, TEXTO, UUID, VACIO } from './comunes.js';

const MONEDA = z.enum(MONEDAS_PROFORMA);
const FECHA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const CENTAVOS = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const NUMERO = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** Texto opcional: el panel puede mandar vacío; el módulo lo trata como ausente y valida la forma. */
const OPCIONAL = (max: number) => z.string().max(max).optional();

const CALCULO = {
  moneda: MONEDA,
  mercado: z.string().regex(/^[A-Z]{2}$/).optional(),
  lineas: z.array(objeto({ productoId: ID_PRODUCTO, cantidad: z.number().int().positive(), unidad: OPCIONAL(20), precioUnitario: CENTAVOS.positive().optional() })).min(1).max(MAX_LINEAS),
  descuento: z.discriminatedUnion('tipo', [
    objeto({ tipo: z.literal('porcentaje'), bp: z.number().int().positive().max(10_000) }),
    objeto({ tipo: z.literal('monto'), monto: CENTAVOS }),
  ]).optional(),
  envio: CENTAVOS.optional(),
};

/** Quita las claves `undefined` que deja zod en los opcionales (los tipos del módulo son exactos). */
type SinIndefinidos<T> = T extends readonly (infer U)[] ? SinIndefinidos<U>[] : T extends object ? { [K in keyof T]: SinIndefinidos<Exclude<T[K], undefined>> } : T;
function limpio<T>(x: T): SinIndefinidos<T> {
  if (Array.isArray(x)) return x.map((v: unknown) => limpio(v)) as SinIndefinidos<T>;
  if (typeof x !== 'object' || x === null) return x as SinIndefinidos<T>;
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined).map(([k, v]) => [k, limpio(v as unknown)])) as SinIndefinidos<T>;
}

export const accionesProformas: TablaImplementaciones = {
  leerOpciones: accion({
    esquema: VACIO,
    ejecutar: async (c) => leerOpciones(await c.e.depsProformas(c.tenantId), c.tenantId, actorPos(c)),
  }),
  calcular: accion({
    esquema: objeto(CALCULO),
    ejecutar: async (c, d) => calcular(await c.e.depsProformas(c.tenantId), c.tenantId, actorPos(c), limpio(d)),
  }),
  emitir: accion({
    esquema: objeto({
      ...CALCULO,
      requestId: UUID,
      totalVisto: CENTAVOS,
      validezDias: z.number().int().min(1).max(MAX_VALIDEZ_DIAS),
      cuentaId: TEXTO(40),
      cliente: objeto({ nombre: TEXTO(120), telefono: OPCIONAL(30), correo: OPCIONAL(254) }),
      ejecutivo: objeto({ nombre: TEXTO(120), celular: OPCIONAL(30), correo: OPCIONAL(254) }),
      entrega: objeto({ fecha: FECHA.optional(), lugar: OPCIONAL(200) }).optional(),
    }),
    ejecutar: async (c, d) => emitirProforma(await c.e.depsProformas(c.tenantId), c.tenantId, actorPos(c), limpio(d)),
  }),
  listar: accion({
    esquema: objeto({ numero: NUMERO.optional(), cliente: OPCIONAL(100), desde: FECHA.optional(), hasta: FECHA.optional(), limite: LIMITE.optional(), antesDe: NUMERO.optional() }),
    ejecutar: (c, d) => listarProformas(c.e.lecturaProformas, c.tenantId, actorPos(c), limpio(d)),
  }),
  leer: accion({
    esquema: objeto({ proformaId: UUID }),
    ejecutar: async (c, d) => ({ proforma: await leerProforma({ db: c.e.db }, c.tenantId, actorPos(c), d.proformaId) }),
  }),
  /** El PDF se arma en cada descarga desde el documento congelado; no se guarda ni se publica en ningún enlace. */
  pdf: accion({
    esquema: objeto({ proformaId: UUID }),
    ejecutar: async (c, d) => {
      const proforma = await leerProforma({ db: c.e.db }, c.tenantId, actorPos(c), d.proformaId);
      const pdf = generarPdfProforma(proforma, await c.e.logoParaPdf(c.tenantId));
      return { pdfBase64: Buffer.from(pdf).toString('base64'), nombre: `cotizacion-${String(proforma.numero)}.pdf` };
    },
  }),
  leerCuentas: accion({
    esquema: VACIO,
    ejecutar: async (c) => leerCuentas(c.e.db, c.tenantId, actorPos(c)),
  }),
  guardarCuentas: accion({
    // El módulo valida cada campo; aquí solo se acota la forma. Ningún mensaje de error repite el dato bancario.
    esquema: objeto({
      cuentas: z.array(objeto({ id: TEXTO(40), titular: TEXTO(120), banco: TEXTO(80), numero: TEXTO(40), moneda: MONEDA, activa: z.boolean() })).max(MAX_CUENTAS),
      version: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    }),
    ejecutar: async (c, d) => guardarCuentas(await c.e.depsProformas(c.tenantId), c.tenantId, actorPos(c), d.cuentas, d.version),
  }),
};
