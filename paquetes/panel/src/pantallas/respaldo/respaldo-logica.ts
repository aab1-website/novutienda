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
  /** Pantalla cuyo módulo debe estar encendido para que la parte exista (`puedeVer(pantalla)`). */
  readonly pantalla: string;
  readonly obtener: (api: ClienteApi) => Promise<ResultadoParte>;
}

/**
 * Registro de fuentes. Para sumar una parte se agrega UNA fila aquí cuando su entrada exista en `api/contrato.ts`:
 *  - Punto de venta: `pos.exportarRespaldo` ({ hojas, recortado }), pantalla `venta`.
 *  - Recibos: `recibos.exportarRespaldo` ({ hojas, recortado }), pantalla `recibos`.
 *  - Registro del sistema: `sistema.exportarRespaldo` (hoja de Auditoría), pantalla `registro`.
 * Cada una es `obtener: async (api) => { const r = await api.llamar('<accion>', {}); return { hojas: r.hojas, recortado: r.recortado }; }`.
 * Las celdas llegan SIN neutralizar: el único que las neutraliza es el escritor `util/xlsx.ts`, una sola vez, al armar el libro.
 */
export const FUENTES_RESPALDO: readonly FuenteRespaldo[] = [
  {
    id: 'inventario',
    etiqueta: 'Inventario: productos, existencias, movimientos y series',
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
// Excel no admite estos caracteres en el nombre de una pestaña.
const limpiar = (t: string): string => t.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim();
const cortar = (t: string): string => t.slice(0, MAX_NOMBRE_HOJA).trim();

export interface ParteObtenida {
  readonly fuente: Pick<FuenteRespaldo, 'id' | 'etiqueta'>;
  readonly resultado: ResultadoParte;
}

/** Arma un solo libro: nombres de hoja únicos (sin distinguir mayúsculas, como Excel) y de hasta 31 caracteres; si se repiten, lleva el prefijo de la parte. */
export function unirHojas(partes: readonly ParteObtenida[]): { hojas: HojaParte[]; recortadas: string[] } {
  const usados = new Set<string>();
  const hojas: HojaParte[] = [];
  const recortadas: string[] = [];
  const libre = (n: string): boolean => !usados.has(n.toLowerCase());
  for (const p of partes) {
    if (p.resultado.recortado) recortadas.push(p.fuente.etiqueta);
    for (const h of p.resultado.hojas) {
      const base = limpiar(h.nombre) || 'Hoja';
      let nombre = cortar(base);
      if (!libre(nombre)) nombre = cortar(`${p.fuente.id} ${base}`);
      for (let i = 2; !libre(nombre); i += 1) {
        const sufijo = ` ${String(i)}`;
        nombre = `${cortar(`${p.fuente.id} ${base}`).slice(0, MAX_NOMBRE_HOJA - sufijo.length).trim()}${sufijo}`;
      }
      usados.add(nombre.toLowerCase());
      hojas.push({ nombre, filas: h.filas });
    }
  }
  return { hojas, recortadas };
}

/** `copia-de-seguridad-AAAA-MM-DD.xlsx` con la fecha del negocio (`fecha` ya viene de `util/rango.ts`). */
export const nombreArchivoRespaldo = (fecha: string): string => `copia-de-seguridad-${fecha}.xlsx`;
