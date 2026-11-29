// Botones «Descargar CSV» y «Descargar Excel» de cualquier reporte (Central): la misma tabla que se ve, con el período en
// el nombre del archivo. Lo usan el Registro del sistema y los reportes de cada módulo.
import type { JSX } from 'preact';
import type { Periodo } from '@novutienda/nucleo';
import type { CeldaCsv } from '../util/csv.js';
import { exportarTabla, nombreArchivo, type FormatoExportacion } from '../util/exportar.js';
import { Boton } from './comun.js';

export interface PropsExportar {
  /** Nombre del reporte («Ventas por cajero»): sale en el nombre del archivo. */
  readonly nombre: string;
  readonly periodo: Pick<Periodo, 'fechaDesde' | 'fechaHasta'>;
  readonly encabezados: readonly string[];
  readonly filas: readonly (readonly CeldaCsv[])[];
}

export function BotonesExportar(p: PropsExportar): JSX.Element {
  const vacio = p.filas.length === 0;
  const bajar = (f: FormatoExportacion): void => exportarTabla(nombreArchivo(p.nombre, p.periodo.fechaDesde, p.periodo.fechaHasta, f), p.encabezados, p.filas, f);
  return (
    <div class="fila">
      <Boton variante="secundario" onClick={() => bajar('csv')} deshabilitado={vacio}>
        Descargar CSV
      </Boton>
      <Boton variante="secundario" onClick={() => bajar('xlsx')} deshabilitado={vacio}>
        Descargar Excel
      </Boton>
    </div>
  );
}
