export const USO: string;
export function leerArgumentos(args: readonly string[]): {
  tenant: string;
  proyectoArg: string | undefined;
  inactivar: string[];
  sku: { id: string; sku: string }[];
  vaciarTitulosSeo: boolean;
  informe: string | undefined;
  aplicar: boolean;
  confirmarProduccion: boolean;
};
export function validarEntornoAjuste(o: { proyectoArg: string | undefined; aplicar: boolean; confirmarProduccion: boolean; env?: Record<string, string | undefined> }): {
  proyecto: string;
  ambiente: string;
  enEmulador: boolean;
};
export function sinIdentificadores<T>(fn: () => Promise<T>): Promise<T>;
export function cuentaDelOperador(env?: Record<string, string | undefined>): string;
