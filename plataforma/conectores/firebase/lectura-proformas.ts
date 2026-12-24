// `LecturaProformas` sobre Firestore. Solo índices de un campo: por correlativo (exacto o página) o por rango de fechas; lo demás
// (cliente, cursor dentro de un rango de fechas) lo completa `listarProformas`.
import type { Firestore, Query } from 'firebase-admin/firestore';
import { proformaDesdeDocumento, rutaProformas, type LecturaProformas } from '@novutienda/proformas';

export function crearLecturaProformas(firestore: Firestore): LecturaProformas {
  return {
    async consultar(tenantId, filtro, limite) {
      let q: Query = firestore.collection(rutaProformas(tenantId));
      if (filtro.numero !== undefined) {
        q = q.where('numero', '==', filtro.numero);
      } else if (filtro.desde !== undefined || filtro.hasta !== undefined) {
        if (filtro.desde !== undefined) q = q.where('fecha', '>=', filtro.desde);
        if (filtro.hasta !== undefined) q = q.where('fecha', '<=', filtro.hasta);
        q = q.orderBy('fecha', 'desc');
      } else {
        if (filtro.antesDe !== undefined) q = q.where('numero', '<', filtro.antesDe);
        q = q.orderBy('numero', 'desc');
      }
      const snap = await q.limit(limite).get();
      return snap.docs.map((d) => proformaDesdeDocumento(tenantId, d.data()));
    },
  };
}
