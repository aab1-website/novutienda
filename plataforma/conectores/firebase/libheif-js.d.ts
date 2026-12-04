// Tipos mínimos de `libheif-js/wasm-bundle` (el paquete no los publica para ese punto de entrada): solo lo que usa
// `procesador-medios.ts`. libheif compilado a WebAssembly, con el decodificador HEVC (libde265) incluido.
declare module 'libheif-js/wasm-bundle' {
  export interface ImagenHeif {
    get_width(): number;
    get_height(): number;
    display(destino: { data: Uint8ClampedArray; width: number; height: number }, devolucion: (resultado: unknown) => void): void;
    free(): void;
  }
  export interface LibheifJs {
    readonly HeifDecoder: new () => { decode(datos: Uint8Array): ImagenHeif[] };
  }
  const libheif: LibheifJs;
  export default libheif;
}
