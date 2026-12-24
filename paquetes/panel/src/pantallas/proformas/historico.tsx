import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { ConsultaProformas, PaginaProformas, ResumenProforma } from '../../api/tipos.js';
import { Alerta, Boton, Campo, ConCarga, Seccion } from '../../ui/comun.js';
import { useApp } from '../../ui/contexto.js';
import { Dialogo } from '../../ui/dialogo.js';
import { useAccion, useCarga } from '../../ui/hooks.js';
import { Tabla } from '../../ui/tabla.js';
import { formatearMonto } from '../../util/dinero.js';
import { estaVencida, fechaCorta } from './comun.js';
import { AccionesPdf, DetalleProforma } from './detalle.js';

/** La cotización elegida, completa, con sus botones de PDF. */
function Detalle({ fila, alCerrar }: { fila: ResumenProforma; alCerrar: () => void }): JSX.Element {
  const { api } = useApp();
  const carga = useCarga(() => api.llamar('proforma', { proformaId: fila.proformaId }), [fila.proformaId]);
  return (
    <Dialogo titulo={`Cotización N.º ${String(fila.numero)}`} foco="cerrar" onCerrar={alCerrar}>
      <ConCarga carga={carga}>
        {(p) => (
          <>
            <AccionesPdf proforma={p} />
            <DetalleProforma proforma={p} />
          </>
        )}
      </ConCarga>
    </Dialogo>
  );
}

export function HistoricoCotizaciones(): JSX.Element {
  const { api } = useApp();
  const [numero, setNumero] = useState('');
  const [cliente, setCliente] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [consulta, setConsulta] = useState<ConsultaProformas>({});
  const [elegida, setElegida] = useState<ResumenProforma | null>(null);
  const primera = useCarga(async () => ({ consulta, base: await api.llamar('proformas', consulta) }), [consulta]);
  // La página viaja con la consulta que la produjo: si una búsqueda falla y sigue la lista anterior, «Cargar más» no mezcla filtros.
  // Las páginas siguientes valen solo mientras siga la misma primera página.
  const [mas, setMas] = useState<{ base: PaginaProformas; pagina: PaginaProformas } | null>(null);
  const accion = useAccion();

  const numeroMalo = numero.trim() !== '' && !/^[1-9]\d{0,8}$/.test(numero.trim());
  const buscar = (e: Event): void => {
    e.preventDefault();
    if (numeroMalo) return;
    setElegida(null);
    setMas(null);
    setConsulta({
      ...(numero.trim() !== '' ? { numero: Number(numero.trim()) } : {}), ...(cliente.trim() !== '' ? { cliente: cliente.trim() } : {}),
      ...(desde !== '' ? { desde } : {}), ...(hasta !== '' ? { hasta } : {}),
    });
  };

  return (
    <>
      <Seccion titulo="Buscar">
        <form class="formulario" onSubmit={buscar} role="search" noValidate>
          <div class="cuadricula">
            <Campo etiqueta="Número de cotización" valor={numero} onInput={setNumero} inputMode="numeric" error={numeroMalo ? 'Escriba solo el número, por ejemplo 12.' : undefined} />
            <Campo etiqueta="Cliente" valor={cliente} onInput={setCliente} />
            <Campo etiqueta="Desde" tipo="date" valor={desde} onInput={setDesde} />
            <Campo etiqueta="Hasta" tipo="date" valor={hasta} onInput={setHasta} />
          </div>
          <Boton tipo="submit">Buscar</Boton>
        </form>
      </Seccion>
      <Seccion titulo="Cotizaciones emitidas">
        <ConCarga carga={primera}>
          {({ consulta: usada, base }) => {
            const siguientes = mas?.base === base ? mas.pagina : null;
            const filas = siguientes === null ? base.proformas : [...base.proformas, ...siguientes.proformas];
            const ultima = siguientes ?? base;
            const cargarMas = (): void => {
              const antesDe = ultima.siguiente;
              if (antesDe === undefined) return;
              void accion.ejecutar(async () => {
                const r = await api.llamar('proformas', { ...usada, antesDe });
                setMas({ base, pagina: { ...r, proformas: [...(siguientes?.proformas ?? []), ...r.proformas], recortado: r.recortado || (siguientes?.recortado ?? false) } });
              });
            };
            return (
              <>
                <Tabla
                  titulo="Cotizaciones emitidas"
                  filas={filas}
                  clave={(p) => p.proformaId}
                  vistaCelular="tarjetas"
                  cortada={base.recortado || ultima.recortado ? { mostradas: filas.length, mensaje: 'La búsqueda revisó el máximo de cotizaciones y puede haber más. Acote las fechas para ver el resto.' } : undefined}
                  masDelServidor={{ hay: ultima.siguiente !== undefined, cargar: cargarMas, cargando: accion.ocupado || primera.cargando }}
                  vacio={{ titulo: 'No hay cotizaciones que coincidan' }}
                  columnas={[
                    { id: 'numero', titulo: 'Número', valor: (p) => p.numero, encabezadoFila: true, ordenable: true },
                    { id: 'fecha', titulo: 'Fecha', valor: (p) => p.fecha, celda: (p) => fechaCorta(p.fecha), ordenable: true },
                    { id: 'cliente', titulo: 'Cliente', valor: (p) => p.cliente },
                    { id: 'ejecutivo', titulo: 'Ejecutivo', valor: (p) => p.ejecutivo },
                    { id: 'total', titulo: 'Total', valor: (p) => p.total, celda: (p) => formatearMonto(p.total, p.moneda), numerica: true },
                    { id: 'valida', titulo: 'Válida hasta', valor: (p) => p.validaHasta, celda: (p) => <>{fechaCorta(p.validaHasta)}{estaVencida(p.validaHasta) && <strong> · Vencida</strong>}</> },
                  ]}
                  acciones={(p) => (
                    <Boton chico variante="secundario" onClick={() => setElegida(p)} etiqueta={`Ver cotización ${String(p.numero)}`}>Ver</Boton>
                  )}
                />
                {accion.error && <Alerta>{accion.error}</Alerta>}
              </>
            );
          }}
        </ConCarga>
      </Seccion>
      {elegida !== null && <Detalle fila={elegida} alCerrar={() => setElegida(null)} />}
    </>
  );
}
