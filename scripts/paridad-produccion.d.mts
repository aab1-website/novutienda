import type { Diferencia } from './produccion-estado.mjs';
export interface ArgumentosParidad { proyecto: string; staging: string; repo?: string; sitioPanel?: string; sitio?: string; json: boolean }
export const USO: string;
export function leerArgumentos(args: readonly string[], env?: Record<string, string | undefined>): ArgumentosParidad & { ayuda?: boolean };
export function informe(r: { diferencias: (Diferencia & { bloquea: boolean })[]; errores: string[]; fase: string }): string;
export function evaluar(o: Record<string, unknown>): Promise<Record<string, unknown>>;
