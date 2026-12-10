export const USO: string;
export function leerArgumentos(args: readonly string[]): {
  tenant: string;
  proyectoArg: string | undefined;
  entrada: string;
  informe: string | undefined;
  aplicar: boolean;
  confirmarProduccion: boolean;
};
export function validarEntornoStock(o: { proyectoArg: string | undefined; aplicar: boolean; confirmarProduccion: boolean; env?: Record<string, string | undefined> }): {
  proyecto: string;
  ambiente: string;
  enEmulador: boolean;
};
export function sinIdentificadores<T>(fn: () => Promise<T>): Promise<T>;
