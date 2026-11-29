// El escritor de .xlsx pasó a `util/xlsx.ts` (Central, 29/11/2026) para que todos los reportes exporten a Excel con la
// misma pieza. Este archivo lo reexporta para que Inventarios siga importándolo desde aquí sin cambios.
export * from '../../util/xlsx.js';
