import type { ArgumentosParidad } from './paridad-produccion.mjs';
import type { Diferencia, Estado } from './produccion-estado.mjs';
export interface Paso { id: string; grupo: string; descripcion: string; comando?: { programa: string; args: string[]; entrada?: () => string }; accion?: () => Promise<void>; manual?: string }
export function leerArgumentos(args: readonly string[], env?: Record<string, string | undefined>): ArgumentosParidad & { aplicar: boolean; confirmarProduccion: boolean; huella?: string };
export function planificar(
  d: (Diferencia & { bloquea: boolean })[],
  ctx: { proyecto: string; numero: string; repo: string; sujeto?: string; pool?: string; stg: Estado; prod: Estado; sitiosProd?: { panel?: string; sitio?: string }; token?: string;
    entornos?: import('./produccion-estado.mjs').Entornos; sufijo?: string; perfil?: 'dedicada' | 'comun'; presupuesto?: { monto: number; moneda: string } | undefined },
): Paso[];
export function argsScheduler(v: import('./produccion-estado.mjs').TareaScheduler, ctx: { proyecto: string; numero: string }): string[] | undefined;
export function huellaPlan(pasos: readonly Paso[]): string;
export function modoConfirmacion(o: { tty: boolean; huellaArg?: string; huella: string }): { interactivo?: boolean; rechazo?: string };
export function motivoManual(categoria: string, miembro: string, rol: string, recurso?: string): string | undefined;
export const USO_ARMAR: string;
