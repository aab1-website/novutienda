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
