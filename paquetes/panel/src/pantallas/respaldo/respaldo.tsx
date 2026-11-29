// Pantalla «Copia de seguridad» (Central, solo administrador): un solo libro de Excel con los datos de cada módulo encendido.
// Cada parte la pide al servidor su módulo (que exige administrador y deja registro de quién la bajó). Si una falla, no se descarga
// nada: una copia incompleta sin aviso es peor que ninguna.
import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { Alerta, Boton, Seccion } from '../../ui/comun.js';
import { useApp } from '../../ui/contexto.js';
import { useAccion } from '../../ui/hooks.js';
import { fechaLocal } from '../../util/rango.js';
import { descargarBytes, escribirXlsx } from '../../util/xlsx.js';
import { FUENTES_RESPALDO, fuentesVisibles, nombreArchivoRespaldo, unirHojas, type FuenteRespaldo, type ParteObtenida, type ResultadoParte } from './respaldo-logica.js';

export function PantallaRespaldo({ fuentes = FUENTES_RESPALDO }: { fuentes?: readonly FuenteRespaldo[] }): JSX.Element {
  const { api, puedeVer } = useApp();
  const accion = useAccion();
  const [recortadas, setRecortadas] = useState<readonly string[]>([]);
  const [hecha, setHecha] = useState(false);
  const [fallida, setFallida] = useState<string | null>(null);
  // Partes ya recibidas en este intento: si la sesión se renueva y se reintenta, no se vuelven a pedir (ni a auditar).
  const recibidas = useRef(new Map<string, ResultadoParte>());
  if (!puedeVer('respaldo')) return <Alerta tipo="info">Solo el administrador puede bajar la copia de seguridad.</Alerta>;
  const partes = fuentesVisibles(puedeVer, fuentes);

  const descargar = (): void => {
    setRecortadas([]);
    setHecha(false);
    setFallida(null);
    recibidas.current = new Map();
    void accion.ejecutar(async () => {
      const obtenidas: ParteObtenida[] = [];
      for (const f of partes) {
        try {
          let resultado = recibidas.current.get(f.id);
          if (resultado === undefined) {
            resultado = await f.obtener(api);
            recibidas.current.set(f.id, resultado);
          }
          obtenidas.push({ fuente: f, resultado });
        } catch (e) {
          setFallida(f.etiqueta);
          throw e;
        }
      }
      const { hojas, recortadas: cortadas } = unirHojas(obtenidas);
      descargarBytes(nombreArchivoRespaldo(fechaLocal(Date.now())), escribirXlsx(hojas.map((h) => ({ ...h, anchos: (h.filas[0] ?? []).map((c) => Math.max(14, String(c).length + 4)) }))));
      setRecortadas(cortadas);
      setHecha(true);
    }, { error: 'local' });
  };

  return (
    <>
      <h1>Copia de seguridad</h1>
      <Seccion titulo="Qué incluye">
        <p>
          Baja en un archivo de Excel una copia de los datos de su negocio, con una hoja por cada tema. Sirve para guardarla en su computadora o revisarla con calma.
          Queda registrado quién la bajó y cuándo.
        </p>
        {partes.length === 0 ? <p class="texto-suave">Todavía no hay datos para copiar.</p> : (
          <ul class="lista-simple" aria-label="Partes de la copia">
            {partes.map((f) => <li key={f.id}>{f.etiqueta}</li>)}
          </ul>
        )}
        <p class="texto-suave">Si alguna parte no se puede preparar, no se baja nada y se le dice cuál falló, para que no guarde una copia incompleta sin saberlo.</p>
        <Boton ocupado={accion.ocupado} deshabilitado={partes.length === 0} onClick={descargar}>Descargar copia de seguridad</Boton>
      </Seccion>
      {accion.error !== null && <Alerta>{`No se descargó nada: ${fallida === null ? '' : `falló la parte «${fallida}». `}${accion.error}`}</Alerta>}
      {hecha && <Alerta tipo="ok">La copia de seguridad se descargó.</Alerta>}
      {recortadas.length > 0 && (
        <Alerta tipo="info">
          {`Estas partes tenían más datos de los que caben en la copia y salieron incompletas: ${recortadas.join('; ')}. Para el detalle completo revise la página Reportes o la pantalla de cada tema (por ejemplo, Inventario).`}
        </Alerta>
      )}
    </>
  );
}
