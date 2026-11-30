import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { resolverPeriodo } from '@novutienda/nucleo';
import { nuevoId } from '../../api/cliente.js';
import type { FilaCajaVista } from '../../api/tipos.js';
import { Alerta, Boton, Campo, Cargando, ErrorCarga, Seccion, fechaHora } from '../../ui/comun.js';
import { useApp } from '../../ui/contexto.js';
import { useAccion, useCarga } from '../../ui/hooks.js';
import { Tabla } from '../../ui/tabla.js';
import { rangoUltimoMes, zonaSesion } from '../../util/rango.js';
import { formatearMonto } from '../../util/dinero.js';

/** Texto que guarda el servidor como motivo cuando el depósito no trae nota. */
const NOTA_POR_OMISION = 'Depósito en banco';

/** Un depósito del reporte de caja: el egreso con el tipo del sistema «Depósito en banco». */
export const esFilaDeposito = (f: FilaCajaVista): boolean => f.tipo === 'egreso' && f.categoriaId === 'deposito-banco';

/**
 * Anular un depósito: pide el motivo en la misma pantalla. Quien registró el depósito no puede anularlo (lo hace otra persona
 * con permiso), así que a esa persona no se le ofrece el botón.
 */
function AnularDeposito({ fila, alAnular }: { fila: FilaCajaVista; alAnular: () => void }): JSX.Element {
  const { api } = useApp();
  const accion = useAccion();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [requestId, setRequestId] = useState(nuevoId);
  const nombre = `${formatearMonto(fila.monto, fila.moneda)} del ${fechaHora(fila.fecha)}`;
  if (!abierto) {
    return <Boton chico variante="peligro" etiqueta={`Anular depósito de ${nombre}`} onClick={() => setAbierto(true)}>Anular</Boton>;
  }
  const limpio = motivo.trim();
  return (
    <form class="formulario caja-aviso" onSubmit={(e) => e.preventDefault()} noValidate aria-label={`Anular depósito de ${nombre}`}>
      <p>Si el turno de este depósito sigue abierto, el dinero vuelve a la caja. Si ya se cerró, el depósito solo queda marcado como anulado y no cambia ninguna caja.</p>
      <Campo etiqueta="Motivo de la anulación" valor={motivo} onInput={setMotivo} requerido maxLength={200} />
      {accion.error && <Alerta>{accion.error}</Alerta>}
      <div class="fila">
        <Boton
          chico
          variante="peligro"
          ocupado={accion.ocupado}
          motivo={limpio === '' ? 'Escriba el motivo de la anulación.' : undefined}
          onClick={() => void accion.ejecutar(async () => {
            if (fila.movimientoId === null) return;
            await api.llamar('anularDeposito', { requestId, depositoId: fila.movimientoId, motivo: limpio });
            setRequestId(nuevoId());
            setAbierto(false);
            setMotivo('');
            alAnular();
          })}
        >
          Confirmar anulación
        </Boton>
        <Boton chico variante="secundario" onClick={() => { setAbierto(false); setMotivo(''); }}>Volver sin anular</Boton>
      </div>
    </form>
  );
}

/** Pestaña «Depósitos» de Supervisión: los depósitos en banco de un período, con su estado y la anulación. */
export function DepositosDelPeriodo(): JSX.Element {
  const { api, usuario } = useApp();
  const inicial = rangoUltimoMes(Date.now());
  const [desde, setDesde] = useState(inicial.desde);
  const [hasta, setHasta] = useState(inicial.hasta);
  const periodo = resolverPeriodo({ tipo: 'entre', ahoraMs: Date.now(), zona: zonaSesion(), desde, hasta });
  const reporte = useCarga(
    () => (periodo.ok ? api.llamar('reporteCaja', { desde: periodo.valor.desde, hasta: periodo.valor.hasta, zona: periodo.valor.zona }) : Promise.resolve(null)),
    [periodo.ok ? periodo.valor.desde : '', periodo.ok ? periodo.valor.hasta : '', periodo.ok ? periodo.valor.zona : ''],
  );
  const usuarios = useCarga(() => api.llamar('listarUsuarios', {}), []);
  const nombreDe = (uid: string): string => usuarios.datos?.find((u) => u.uid === uid)?.correo || 'usuario no identificado';
  const filas = (reporte.datos?.filas ?? []).filter(esFilaDeposito);
  return (
    <Seccion titulo="Depósitos en banco">
      <p class="texto-suave">Dinero que salió de la caja para depositarlo en el banco, con su boleta. Una persona distinta de quien lo registró puede anularlo si hubo un error.</p>
      <div class="cuadricula">
        <Campo etiqueta="Depósitos desde" tipo="date" valor={desde} onInput={setDesde} requerido />
        <Campo etiqueta="Depósitos hasta" tipo="date" valor={hasta} onInput={setHasta} requerido />
      </div>
      {!periodo.ok && <Alerta>{periodo.error}</Alerta>}
      {reporte.cargando && <Cargando />}
      {reporte.error && <ErrorCarga error={reporte.error} reintentar={reporte.recargar} />}
      {reporte.datos?.truncado === true && <Alerta tipo="info">Hay más movimientos de los que se pueden mostrar: la lista es parcial. Acorte el período.</Alerta>}
      {reporte.datos && (
        <Tabla
          titulo="Depósitos en banco del período"
          vistaCelular="tarjetas"
          filas={filas}
          clave={(f) => f.movimientoId ?? `${f.fecha}/${f.monto}`}
          vacio={{ titulo: 'No hubo depósitos en este período' }}
          columnas={[
            { id: 'fecha', titulo: 'Fecha y hora', valor: (f) => f.fecha, celda: (f) => fechaHora(f.fecha), ordenable: true },
            { id: 'monto', titulo: 'Monto', valor: (f) => f.monto, celda: (f) => formatearMonto(f.monto, f.moneda), numerica: true, ordenable: true },
            { id: 'banco', titulo: 'Banco', valor: (f) => f.banco ?? '' },
            { id: 'comprobante', titulo: 'N.º de comprobante', valor: (f) => f.comprobante ?? '' },
            { id: 'nota', titulo: 'Nota', valor: (f) => f.motivo, celda: (f) => (f.motivo === NOTA_POR_OMISION ? 'Sin nota' : f.motivo) },
            { id: 'por', titulo: 'Lo registró', valor: (f) => nombreDe(f.registradoPor) },
            {
              id: 'estado', titulo: 'Estado', valor: (f) => (f.anulacion === null ? 'Vigente' : 'Anulado'),
              celda: (f) => (f.anulacion === null ? 'Vigente' : `Anulado: ${f.anulacion.motivo} (${f.anulacion.efectoCaja === 'contramovimiento' ? 'el dinero volvió a la caja' : 'el turno ya estaba cerrado'})`),
            },
          ]}
          acciones={(f) => (f.anulacion === null && f.registradoPor !== usuario.uid && f.movimientoId !== null ? <AnularDeposito fila={f} alAnular={reporte.recargar} /> : null)}
        />
      )}
    </Seccion>
  );
}
