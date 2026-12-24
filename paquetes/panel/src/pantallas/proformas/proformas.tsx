import type { JSX } from 'preact';
import { Pestanas } from '../../ui/comun.js';
import { useConfiguracionComercial } from '../../ui/comercial.js';
import { HistoricoCotizaciones } from './historico.js';
import { NuevaCotizacion } from './nueva.js';

/** Cotizaciones (supervisor y administrador): armar una nueva y consultar las emitidas. */
export function PantallaProformas({ sub }: { sub: string }): JSX.Element {
  // Fija la zona horaria del negocio, con la que se decide si una cotización está vencida.
  useConfiguracionComercial();
  const actual = sub === 'historico' ? 'historico' : 'nueva';
  return (
    <div>
      <h1>Cotizaciones</h1>
      <Pestanas etiqueta="Cotizaciones" base="proformas" actual={actual} items={[{ id: 'nueva', titulo: 'Nueva cotización' }, { id: 'historico', titulo: 'Histórico' }]} />
      {actual === 'historico' ? <HistoricoCotizaciones /> : <NuevaCotizacion />}
    </div>
  );
}
