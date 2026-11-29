// Exportación común de los reportes (Central, 29/11/2026): la misma tabla a CSV o a Excel, con el nombre del reporte y el
// período en el nombre del archivo. CSV y Excel neutralizan las celdas que una planilla leería como fórmula.
import { aCsv, descargarTexto, type CeldaCsv } from './csv.js';
import { descargarBytes, escribirXlsx } from './xlsx.js';

export type FormatoExportacion = 'csv' | 'xlsx';

/** Nombre de archivo seguro: minúsculas, sin tildes ni espacios (`ventas-por-cajero_2026-11-23_2026-11-29.csv`). */
export function nombreArchivo(base: string, desde: string, hasta: string, formato: FormatoExportacion): string {
  const limpio = base.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'reporte';
  return `${limpio}_${desde}${desde === hasta ? '' : `_${hasta}`}.${formato}`;
}

/** Descarga la tabla en el formato pedido. Las celdas de Excel van como texto, igual que en la descarga total del inventario. */
export function exportarTabla(nombre: string, encabezados: readonly string[], filas: readonly (readonly CeldaCsv[])[], formato: FormatoExportacion): void {
  if (formato === 'csv') {
    descargarTexto(nombre, aCsv(encabezados, filas));
    return;
  }
  const texto = (c: CeldaCsv): string => (c === null || c === undefined ? '' : String(c));
  const todas = [encabezados.map(texto), ...filas.map((f) => f.map(texto))];
  descargarBytes(nombre, escribirXlsx([{ nombre: 'Reporte', filas: todas, anchos: encabezados.map((e) => Math.max(14, e.length + 4)) }]));
}
