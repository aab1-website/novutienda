// Lógica pura de «Copia de seguridad»: el registro de fuentes (una por módulo), la unión de sus hojas en un solo libro y el nombre del archivo.
import type { ClienteApi } from '../../api/cliente.js';
import type { CeldaXlsx } from '../../util/xlsx.js';

export interface HojaParte {
  readonly nombre: string;
  readonly filas: readonly (readonly CeldaXlsx[])[];
}

export interface ResultadoParte {
  readonly hojas: readonly HojaParte[];
  /** El servidor cortó la parte (tope de filas): la copia de esa parte es incompleta y se avisa. */
  readonly recortado: boolean;
}

/** Una parte de la copia: la entrega un módulo por su propia acción (solo `adm`; el servidor audita cada una). */
export interface FuenteRespaldo {
  readonly id: string;
  /** Texto para la persona, sin jerga. */
  readonly etiqueta: string;
  /** Prefijo legible de sus hojas en el libro único («Inventario», «Ventas y caja»…); nunca el id interno. */
  readonly prefijo: string;
  /** Pantalla cuyo módulo debe estar encendido para que la parte exista (`puedeVer(pantalla)`). */
  readonly pantalla: string;
  readonly obtener: (api: ClienteApi) => Promise<ResultadoParte>;
}

/**
 * Registro de fuentes. Para sumar una parte se agrega UNA fila aquí cuando su entrada exista en `api/contrato.ts`.
 * Las celdas llegan SIN neutralizar: el único que las neutraliza es el escritor `util/xlsx.ts`, una sola vez, al armar el libro.
 */
export const FUENTES_RESPALDO: readonly FuenteRespaldo[] = [
  {
    id: 'pos',
    etiqueta: 'Ventas y caja: ventas, pagos, turnos, movimientos de caja y créditos',
    prefijo: 'Ventas y caja',
    pantalla: 'venta',
    obtener: (api) => api.llamar('exportarRespaldoPos', {}),
  },
  {
    id: 'recibos',
    etiqueta: 'Recibos: comprobantes emitidos y su envío',
    prefijo: 'Recibos',
    pantalla: 'recibos',
    obtener: (api) => api.llamar('exportarRespaldoRecibos', {}),
  },
  {
    id: 'auditoria',
    etiqueta: 'Registro del sistema: qué se hizo, quién y cuándo',
    prefijo: 'Sistema',
    pantalla: 'registro',
    obtener: (api) => api.llamar('exportarRespaldoAuditoria', {}),
  },
  {
    id: 'inventario',
    etiqueta: 'Inventario: productos, existencias, series, movimientos, y costos y márgenes',
    prefijo: 'Inventario',
    pantalla: 'inventario',
    obtener: async (api) => {
      const r = await api.llamar('exportarInventarioTotal', {});
      return { hojas: r.hojas, recortado: r.recortado || r.seriesRecortadas };
    },
  },
];

/** Partes que corresponden a lo que la persona ve (módulos encendidos), en el orden del registro. */
export const fuentesVisibles = (puedeVer: (pantalla: string) => boolean, fuentes: readonly FuenteRespaldo[] = FUENTES_RESPALDO): readonly FuenteRespaldo[] =>
  fuentes.filter((f) => puedeVer(f.pantalla));

export const MAX_NOMBRE_HOJA = 31;
// Excel no admite estos caracteres en el nombre de una pestaña, ni un apóstrofe al inicio o al final, ni el nombre «History» (reservado).
const limpiar = (t: string): string => {
  const sinProhibidos = t.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').trim();
  return sinProhibidos.toLowerCase() === 'history' ? 'Historial' : sinProhibidos;
};
/** Corta a 31 unidades de Excel sin partir un carácter (por puntos de código) y sin dejar apóstrofe ni espacio al final. */
const cortar = (t: string, max = MAX_NOMBRE_HOJA): string => {
  let largo = 0;
  let salida = '';
  for (const c of Array.from(t)) {
    if (largo + c.length > max) break;
    largo += c.length;
    salida += c;
  }
  return limpiar(salida);
};

export interface ParteObtenida {
  readonly fuente: Pick<FuenteRespaldo, 'id' | 'etiqueta' | 'prefijo'>;
  readonly resultado: ResultadoParte;
}

/**
 * Arma un solo libro: nombres de hoja únicos (sin distinguir mayúsculas, como Excel) y de hasta 31 caracteres.
 * Con más de una parte, TODAS las hojas llevan el prefijo legible de su parte; con una sola, el nombre va tal cual
 * (y, si se repite dentro de la parte, se numera).
 */
export function unirHojas(partes: readonly ParteObtenida[]): { hojas: HojaParte[]; recortadas: string[] } {
  const usados = new Set<string>();
  const hojas: HojaParte[] = [];
  const recortadas: string[] = [];
  const conPrefijo = partes.length > 1;
  for (const p of partes) {
    if (p.resultado.recortado) recortadas.push(p.fuente.etiqueta);
    for (const h of p.resultado.hojas) {
      const base = limpiar(h.nombre) || 'Hoja';
      const deseado = conPrefijo ? `${p.fuente.prefijo} - ${base}` : base;
      let nombre = cortar(deseado) || 'Hoja';
      for (let i = 2; usados.has(nombre.toLowerCase()); i += 1) {
        const sufijo = ` ${String(i)}`;
        nombre = `${cortar(deseado, MAX_NOMBRE_HOJA - sufijo.length)}${sufijo}`;
      }
      usados.add(nombre.toLowerCase());
      hojas.push({ nombre, filas: h.filas });
    }
  }
  return { hojas, recortadas };
}

/** `copia-de-seguridad-AAAA-MM-DD.xlsx` con la fecha del negocio (`fecha` ya viene de `util/rango.ts`). */
export const nombreArchivoRespaldo = (fecha: string): string => `copia-de-seguridad-${fecha}.xlsx`;
