// D8 (29/11/2026): la copia de seguridad del inventario (descarga total) queda en la auditoría: quién, cuándo y cuántas filas tenía
// cada hoja, sin el contenido de las filas.
import { describe, expect, it } from 'vitest';
import { ACCION_DESCARGA_TOTAL, registrarDescargaTotal } from './api.js';
import { ADM, nuevoEntorno, T } from './entorno.js';

describe('descarga total auditada', () => {
  it('registra la acción con las filas por hoja y los avisos de recorte, sin datos de las filas', async () => {
    const db = await nuevoEntorno();
    const resultado = {
      hojas: [
        { nombre: 'Productos', filas: [['nombre'], ['Lápiz'], ['Goma']] },
        { nombre: 'Movimientos', filas: [['Fecha']] },
      ],
      recortado: true,
      seriesRecortadas: false,
    };
    await db.runTransaction(async (tx) => registrarDescargaTotal(tx, { tenantId: T, por: ADM, resultado }));
    const a = db.coleccion(`tenants/${T}/auditoria`).find((x) => x.datos['accion'] === ACCION_DESCARGA_TOTAL);
    expect(a?.datos).toMatchObject({
      uid: ADM.uid,
      rol: 'adm',
      resumenDespues: { hojas: [{ nombre: 'Productos', filas: 2 }, { nombre: 'Movimientos', filas: 0 }], recortado: true, seriesRecortadas: false },
    });
    expect(JSON.stringify(a?.datos)).not.toContain('Lápiz');
  });
});
