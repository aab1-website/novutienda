export const RE_TENANT: RegExp;
export const RE_PROYECTO: RegExp;
export const RE_CUENTA: RegExp;
export const SECRETO_MAESTRO: string;
export const ROL_LECTOR: string;
export const REGION: string;
export function idSecretoDe(tenant: string): string;
export function gcloud(argumentos: string[], entrada?: string): { ok: boolean; salida: string };
export function ejecutar(
  args: string[],
  env?: Record<string, string | undefined>,
  deps?: {
    gcloud?: (argumentos: string[], entrada?: string) => { ok: boolean; salida: string };
    leerFirmaTenant?: (proyecto: string, tenant: string) => Promise<unknown>;
    derivar?: (maestro: string, tenant: string) => string | Promise<string>;
  },
): Promise<{ codigo: number; salida?: string; error?: string }>;
