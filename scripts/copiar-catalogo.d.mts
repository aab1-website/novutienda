export function validarEntornoCopia(o: { proyectoArg: string | undefined; aplicar: boolean; confirmarProduccion: boolean; env?: Record<string, string | undefined> }): {
  proyecto: string;
  origen: string;
  buckets: { origen: string; publicoOrigen: string; destino: string; publicoDestino: string };
};
export function leerArgumentos(args: readonly string[]): {
  tenant: string;
  proyectoArg: string | undefined;
  informe: string | undefined;
  conExistencias: boolean;
  aplicar: boolean;
  confirmarProduccion: boolean;
};
export function sinIdentificadores<T>(fn: () => Promise<T>): Promise<T>;
export function copiarSinTokens(
  origen: { copy(destino: unknown): Promise<unknown> },
  destino: { getMetadata(): Promise<[{ metadata?: Record<string, unknown> | null }]>; setMetadata(m: unknown): Promise<unknown> },
): Promise<void>;
