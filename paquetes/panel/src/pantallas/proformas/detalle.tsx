import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Proforma } from '../../api/tipos.js';
import { Alerta, Boton, Dato } from '../../ui/comun.js';
import { useConfiguracionComercial } from '../../ui/comercial.js';
import { useApp } from '../../ui/contexto.js';
import { useAccion } from '../../ui/hooks.js';
import { formatearMonto } from '../../util/dinero.js';
import { descargarBytes } from '../../util/xlsx.js';
import { AVISO_NO_RESERVA, NOMBRE_MONEDA, estaVencida, fechaCorta, nombreVariante, porcentajeDe, textoPrecioLista } from './comun.js';

const TIPO_PDF = 'application/pdf';
/** Tiempo que la dirección temporal del PDF sigue viva después de abrirlo en otra pestaña. */
const VIDA_ENLACE_MS = 60_000;

const bytesDe = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** «Ver PDF» y «Descargar PDF» de una cotización ya emitida. */
export function AccionesPdf({ proforma }: { proforma: Proforma }): JSX.Element {
  const { api } = useApp();
  const accion = useAccion();
  const [enlace, setEnlace] = useState<string | null>(null);
  useEffect(() => () => { if (enlace !== null) URL.revokeObjectURL(enlace); }, [enlace]);
  const pedir = (): Promise<{ pdfBase64: string; nombre: string }> => api.llamar('pdfProforma', { proformaId: proforma.proformaId });

  const ver = (): void => {
    // La pestaña se abre antes de pedir el archivo: después, el navegador la bloquearía.
    const ventana = window.open('', '_blank');
    if (ventana !== null) ventana.opener = null;
    void accion.ejecutar(async () => {
      try {
        const pdf = await pedir();
        const url = URL.createObjectURL(new Blob([bytesDe(pdf.pdfBase64) as BlobPart], { type: TIPO_PDF }));
        if (ventana === null) setEnlace(url);
        else {
          ventana.location.href = url;
          setTimeout(() => URL.revokeObjectURL(url), VIDA_ENLACE_MS);
        }
      } catch (e) {
        ventana?.close();
        throw e;
      }
    });
  };
  const descargar = (): void => {
    void accion.ejecutar(async () => {
      const pdf = await pedir();
      descargarBytes(pdf.nombre, bytesDe(pdf.pdfBase64), TIPO_PDF);
    });
  };

  return (
    <div class="acciones-recibo">
      <div class="fila">
        <Boton variante="secundario" chico onClick={ver} ocupado={accion.ocupado}>Ver PDF</Boton>
        <Boton chico onClick={descargar} ocupado={accion.ocupado}>Descargar PDF</Boton>
        {enlace !== null && <a href={enlace} target="_blank" rel="noopener noreferrer">Abrir el PDF</a>}
      </div>
      {accion.error && <Alerta>{accion.error}</Alerta>}
    </div>
  );
}

/** Todo lo que muestra una cotización emitida (es una copia fija: no cambia si cambian los precios o las cuentas). */
export function DetalleProforma({ proforma: p }: { proforma: Proforma }): JSX.Element {
  const m = p.moneda;
  const comercial = useConfiguracionComercial();
  const nombreMercado = (comercial.estado === 'lista' ? comercial.comercial.mercados.find((x) => x.id === p.mercado)?.nombre : undefined) ?? p.mercado;
  return (
    <article class="detalle-proforma" aria-label={`Cotización ${String(p.numero)}`}>
      <dl class="datos">
        <Dato etiqueta="Negocio">{p.negocio.nombre}</Dato>
        <Dato etiqueta="Fecha">{fechaCorta(p.fecha)}</Dato>
        <Dato etiqueta="Válida hasta">{fechaCorta(p.validaHasta)}{estaVencida(p.validaHasta) && <strong> · Vencida</strong>}</Dato>
        <Dato etiqueta="Moneda">{nombreVariante({ moneda: m, nombreMercado })}</Dato>
        <Dato etiqueta="Cliente">{p.cliente.nombre}</Dato>
        {p.cliente.telefono && <Dato etiqueta="Teléfono del cliente">{p.cliente.telefono}</Dato>}
        {p.cliente.correo && <Dato etiqueta="Correo del cliente">{p.cliente.correo}</Dato>}
        <Dato etiqueta="Ejecutivo comercial">{p.ejecutivo.nombre}</Dato>
        {p.ejecutivo.celular && <Dato etiqueta="Celular del ejecutivo">{p.ejecutivo.celular}</Dato>}
        {p.ejecutivo.correo && <Dato etiqueta="Correo del ejecutivo">{p.ejecutivo.correo}</Dato>}
        {p.entrega?.fecha && <Dato etiqueta="Fecha de entrega">{fechaCorta(p.entrega.fecha)}</Dato>}
        {p.entrega?.lugar && <Dato etiqueta="Lugar de entrega">{p.entrega.lugar}</Dato>}
      </dl>
      <div class="tabla-contenedor" role="region" aria-label="Productos de la cotización" tabIndex={0}>
        <table class="tabla">
          <caption class="solo-lectores">Productos de la cotización</caption>
          <thead>
            <tr>
              <th scope="col">Producto</th>
              <th scope="col">Unidad</th>
              <th scope="col" class="num">Cant.</th>
              <th scope="col" class="num">Precio</th>
              <th scope="col" class="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {p.lineas.map((l) => (
              <tr key={l.productoId}>
                <td>{l.nombre}{l.codigo && <div class="texto-suave">{l.codigo}</div>}</td>
                <td>{l.unidad}</td>
                <td class="num">{l.cantidad}</td>
                <td class="num">{formatearMonto(l.precioUnitario, m)}{l.precioLista !== undefined && <div class="texto-suave">{textoPrecioLista(l.precioLista, m)}</div>}</td>
                <td class="num">{formatearMonto(l.total, m)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>Subtotal: {formatearMonto(p.subtotal, m)}</p>
      {p.descuento && <p>Descuento{p.descuento.bp !== undefined ? ` (${porcentajeDe(p.descuento.bp)} %)` : ''}: {formatearMonto(p.descuento.monto, m)}</p>}
      {p.envio !== undefined && <p>Envío: {formatearMonto(p.envio, m)}</p>}
      <p class="recibo-total">Total: {formatearMonto(p.total, m)}</p>
      {p.cotizacion && <p class="texto-suave">Tipo de cambio usado: {p.cotizacion.par} {p.cotizacion.valor} ({p.cotizacion.fuente}, {fechaCorta(p.cotizacion.fecha)})</p>}
      <h3>Cuenta de cobro</h3>
      <p>{p.cuenta.titular} · {p.cuenta.banco} · {p.cuenta.numero}{p.cuenta.moneda !== m && ` · Cuenta en ${NOMBRE_MONEDA[p.cuenta.moneda].toLowerCase()}`}</p>
      <p class="texto-suave">{AVISO_NO_RESERVA}</p>
    </article>
  );
}
