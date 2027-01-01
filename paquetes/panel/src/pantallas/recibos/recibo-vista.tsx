import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { Recibo } from '../../api/tipos.js';
import { formatearMonto } from '../../util/dinero.js';
import { Alerta, Boton, Campo, fechaHora } from '../../ui/comun.js';
import { useAvisos } from '../../ui/avisos.js';
import { useApp } from '../../ui/contexto.js';
import { useAccion } from '../../ui/hooks.js';
import { MENSAJE_TELEFONO_ENVIO, telefonoEnvioValido } from './telefono-envio.js';
import { textoFalloEnvio } from './motivos-envio.js';

export const AVISO_SIN_TELEFONO = 'La venta no tiene teléfono del cliente. Escríbalo arriba y pulse «Preparar WhatsApp».';
export const ROTULO_WHATSAPP = 'Venta por WhatsApp';
export const AVISO_CELULAR_PEDIDO = 'No hay un celular válido del cliente. Escríbalo arriba y pulse «Preparar WhatsApp».';
const AYUDA_TELEFONO = 'Escriba los 8 dígitos de Bolivia o el número con código de país.';
/** El celular de una venta por WhatsApp no se completa adivinando: se piden las formas que el servidor reconoce. */
const AYUDA_CELULAR_PEDIDO: Readonly<Record<string, string>> = {
  BOB: 'Escriba los 8 dígitos del celular de Bolivia o el número completo con código de país (591 Bolivia, 549 Argentina).',
  ARS: 'Escriba el código de área y el número (10 dígitos, sin el 0 ni el 15) o el número completo con 549 adelante.',
};
const AYUDA_CAJA_ARS = 'Escriba el código de área y el número de Argentina (10 dígitos, sin el 0 ni el 15), los 8 dígitos de Bolivia u otro número con «+» y su código de país.';
/** La caja admite más formas que un pedido de WhatsApp; en ARS, además, el número local argentino. */
export function ayudaTelefono(deWhatsapp: boolean, moneda: string): string {
  if (deWhatsapp) return AYUDA_CELULAR_PEDIDO[moneda] ?? AYUDA_TELEFONO;
  return moneda === 'ARS' ? AYUDA_CAJA_ARS : AYUDA_TELEFONO;
}
export const AVISO_ANULADO = 'No se envía: el recibo está anulado.';

const MEDIO_TEXTO: Record<string, string> = { efectivo: 'Efectivo', qr: 'QR', transferencia: 'Transferencia', credito: 'Crédito' };

/** Comprobante imprimible. Todo texto se pinta como texto (Preact escapa); no se inserta HTML. */
export function ReciboVista({ recibo, registradoPor }: { recibo: Recibo; registradoPor?: Readonly<Record<string, string>> }): JSX.Element {
  const m = recibo.moneda;
  return (
    <article class="recibo" aria-label={`Recibo ${recibo.numero}`}>
      {recibo.estado === 'ANULADO' && <p class="recibo-anulado">ANULADO</p>}
      <header>
        {recibo.plantilla.logoUrl && <img src={recibo.plantilla.logoUrl} alt="" class="recibo-logo" width={64} height={64} />}
        <h3>{recibo.plantilla.negocio.nombre}</h3>
        {recibo.plantilla.negocio.nit && <p>NIT {recibo.plantilla.negocio.nit}</p>}
        {recibo.plantilla.negocio.direccion && <p>{recibo.plantilla.negocio.direccion}</p>}
        {recibo.plantilla.negocio.telefono && <p>Tel. {recibo.plantilla.negocio.telefono}</p>}
      </header>
      <p class="recibo-numero">
        Recibo N.º <strong>{recibo.numero}</strong> · {fechaHora(recibo.emitidoEn)}
      </p>
      <p class="texto-suave">Comprobante no fiscal.{recibo.facturaSuma ? ` Factura SUMA N.º ${recibo.facturaSuma}.` : ''}</p>
      {recibo.origen === 'whatsapp' && <p>{ROTULO_WHATSAPP}</p>}
      {recibo.cliente && <p>Cliente: {recibo.cliente.nombre}</p>}
      <div class="tabla-contenedor" role="region" aria-label="Detalle del recibo" tabIndex={0}>
      <table class="tabla">
        <caption class="solo-lectores">Detalle del recibo</caption>
        <thead>
          <tr>
            <th scope="col">Producto</th>
            <th scope="col" class="num">Cant.</th>
            <th scope="col" class="num">Precio</th>
            <th scope="col" class="num">Subtotal</th>
          </tr>
        </thead>
        <tbody>
          {recibo.lineas.map((l) => (
            <tr key={l.productoId}>
              <td>
                {l.nombre}
                {l.series.length > 0 && <div class="texto-suave">Serie: {l.series.join(', ')}</div>}
                {l.garantiaHasta && <div class="texto-suave">Garantía hasta {l.garantiaHasta}</div>}
              </td>
              <td class="num">{l.cantidad}</td>
              <td class="num">{formatearMonto(l.precioUnitario, m)}</td>
              <td class="num">{formatearMonto(l.subtotal, m)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {recibo.descuento && <p>Descuento: {formatearMonto(recibo.descuento.monto, m)} ({recibo.descuento.motivo})</p>}
      <p class="recibo-total">Total: {formatearMonto(recibo.total, m)}</p>
      <ul class="lista-simple">
        {recibo.pagos.map((p, i) => (
          <li key={i}>
            {p.medio === 'qr' && recibo.origen !== 'whatsapp' ? `QR registrado por ${registradoPor?.['qr'] ?? 'el vendedor'}` : (MEDIO_TEXTO[p.medio] ?? p.medio)}: {formatearMonto(p.monto, p.moneda)}
            {p.cambio !== undefined && p.cambio > 0 && <div>Cambio: {formatearMonto(p.cambio, p.moneda)}</div>}
          </li>
        ))}
      </ul>
      {recibo.cotizacion && (
        <p class="texto-suave">
          Cotización usada: {recibo.cotizacion.par} {recibo.cotizacion.valor} ({recibo.cotizacion.fuente}, {recibo.cotizacion.fecha})
        </p>
      )}
      {recibo.plantilla.politicaGarantia && <p class="texto-suave">{recibo.plantilla.politicaGarantia}</p>}
      {recibo.plantilla.politicaCambios && <p class="texto-suave">{recibo.plantilla.politicaCambios}</p>}
      {recibo.plantilla.pie && <p class="texto-suave">{recibo.plantilla.pie}</p>}
      {recibo.anulacion && <p>Anulado: {recibo.anulacion.motivo}</p>}
    </article>
  );
}

/** Acciones del comprobante: imprimir, enlace de WhatsApp (`wa.me`, lo envía la persona) y referencia de la factura SUMA. */
export function AccionesRecibo({ recibo, alCambiar }: { recibo: Recibo; alCambiar: () => void }): JSX.Element {
  const { api, usuario } = useApp();
  const avisos = useAvisos();
  const wa = useAccion();
  const suma = useAccion();
  const [enlace, setEnlace] = useState<string | null>(null);
  const [telefono, setTelefono] = useState('');
  const [faltaTelefono, setFaltaTelefono] = useState(false);
  const anulado = recibo.estado === 'ANULADO';
  // Sin teléfono en la venta se pide aquí; no se guarda en el recibo, solo se usa para armar este enlace. En una venta por
  // WhatsApp también se pide si el celular del pedido no sirve (el servidor responde `sin_telefono`).
  const deWhatsapp = recibo.origen === 'whatsapp';
  const [celularNoSirve, setCelularNoSirve] = useState(false);
  const pideTelefono = !anulado && (recibo.cliente?.telefono === undefined || (deWhatsapp && (celularNoSirve || recibo.envioWhatsapp.estado === 'sin_telefono')));
  const avisoSinTelefono = deWhatsapp ? AVISO_CELULAR_PEDIDO : AVISO_SIN_TELEFONO;
  const errorTelefono = pideTelefono && !telefonoEnvioValido(telefono) ? MENSAJE_TELEFONO_ENVIO : undefined;
  const [factura, setFactura] = useState(recibo.facturaSuma ?? '');

  const enviar = (): void => {
    if (errorTelefono !== undefined) {
      avisos.error(errorTelefono);
      return;
    }
    const tel = telefono.trim();
    void wa.ejecutar(async () => {
      // El servidor genera y guarda el PDF y devuelve el enlace `wa.me` que la persona abre y envía.
      const r = await api.llamar('enviarRecibo', { reciboId: recibo.reciboId, ...(pideTelefono && tel !== '' ? { telefono: tel } : {}) });
      setEnlace(r.enlace ?? null);
      setFaltaTelefono(r.estado === 'sin_telefono');
      if (deWhatsapp && r.estado === 'sin_telefono') setCelularNoSirve(true);
      if (r.estado === 'sin_telefono') avisos.info(avisoSinTelefono);
      else if (r.estado === 'fallido') avisos.error(textoFalloEnvio(r));
      else avisos.ok('Enlace de WhatsApp preparado.');
      alCambiar();
    }, { error: 'ambos' });
  };

  const guardarFactura = (): void => {
    void suma.ejecutar(async () => {
      await api.llamar('referenciarFacturaSuma', { reciboId: recibo.reciboId, facturaSuma: factura.trim() });
      avisos.ok('Referencia de factura guardada.');
      alCambiar();
    }, { error: 'ambos' });
  };

  return (
    <div class="acciones-recibo no-imprimir">
      <div class="fila">
        <Boton variante="secundario" onClick={() => window.print()} chico>
          Imprimir
        </Boton>
        <Boton variante="secundario" onClick={enviar} ocupado={wa.ocupado} deshabilitado={anulado} chico>
          Preparar WhatsApp
        </Boton>
        {enlace && (
          <a class="boton boton-cta boton-chico" href={enlace} target="_blank" rel="noopener noreferrer">
            Abrir WhatsApp (se envía desde su teléfono)
          </a>
        )}
      </div>
      {pideTelefono && (
        <Campo etiqueta="Teléfono del cliente" valor={telefono} onInput={(v) => { setTelefono(v); }} inputMode="numeric" maxLength={30} error={errorTelefono} ayuda={ayudaTelefono(deWhatsapp, recibo.moneda)} />
      )}
      {faltaTelefono && pideTelefono && <p class="texto-suave">{avisoSinTelefono}</p>}
      {anulado && <p class="texto-suave">{AVISO_ANULADO}</p>}
      {wa.error && <Alerta>{wa.error}</Alerta>}
      {usuario.rol !== 'caj' && recibo.estado !== 'ANULADO' && (
        <div class="fila fila-alinear">
          <Campo etiqueta="N.º de factura SUMA" valor={factura} onInput={(v) => { setFactura(v); }} maxLength={40} ayuda="Solo referencia: el sistema no factura." />
          <Boton variante="secundario" chico onClick={guardarFactura} ocupado={suma.ocupado} deshabilitado={factura.trim() === ''}>
            Guardar referencia
          </Boton>
        </div>
      )}
      {suma.error && <Alerta>{suma.error}</Alerta>}
    </div>
  );
}
