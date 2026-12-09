import type { Diferencia } from './produccion-estado.mjs';
export interface ArgumentosParidad { proyecto: string; staging: string; repo?: string; sitioPanel?: string; sitio?: string; json: boolean; entorno: string; entornoSitio: string; sufijo: string; perfil: 'dedicada' | 'comun'; presupuesto?: { monto: number; moneda: string } | undefined }
export const USO: string;
export function leerArgumentos(args: readonly string[], env?: Record<string, string | undefined>): ArgumentosParidad & { ayuda?: boolean };
export function informe(r: { diferencias: (Diferencia & { bloquea: boolean })[]; errores: string[]; fase: string }): string;
export function evaluar(o: Record<string, unknown>): Promise<Record<string, unknown>>;
