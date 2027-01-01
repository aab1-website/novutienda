import type { ResultadoEnvio } from '../../api/tipos.js';

/** Texto claro para cada causa de que no se pueda preparar el enlace de WhatsApp: qué pasó y qué hacer. */
export function textoFalloEnvio(r: Pick<ResultadoEnvio, 'motivo' | 'digitos'>): string {
  const d = r.digitos ?? 0;
  switch (r.motivo) {
    case 'telefono_corto':
      return `El teléfono del cliente tiene solo ${d} dígitos y es demasiado corto para WhatsApp. Si lo escribió aquí, corríjalo y vuelva a pulsar «Preparar WhatsApp». Si quedó guardado con la venta, no se puede cambiar: imprima el recibo.`;
    case 'telefono_largo':
      return `El teléfono del cliente tiene ${d} dígitos, más de los que admite WhatsApp (15). Si lo escribió aquí, corríjalo y vuelva a pulsar «Preparar WhatsApp». Si quedó guardado con la venta, no se puede cambiar: imprima el recibo.`;
    case 'pdf_no_generado':
      return 'No se pudo generar el PDF del recibo (error del servidor). Imprima el recibo; ya se avisó al administrador.';
    case 'firma_enlace':
      return 'El PDF del recibo no se pudo guardar o su enlace seguro no se pudo firmar (error del servidor). Pulse «Preparar WhatsApp» otra vez; si sigue igual, imprima el recibo. Ya se avisó al administrador.';
    case 'enlace_invalido':
      return 'El enlace al PDF del recibo salió en un formato que WhatsApp no admite (error del sistema, no del teléfono). Imprima el recibo; ya se avisó al administrador.';
    case 'error_envio':
      return 'Falló la preparación del mensaje de WhatsApp por un error inesperado. Pulse «Preparar WhatsApp» otra vez; si sigue igual, imprima el recibo y avise al administrador.';
    default:
      return 'No se pudo preparar el enlace de WhatsApp y el servidor no indicó la causa. Pulse «Preparar WhatsApp» otra vez; si sigue igual, imprima el recibo y avise al administrador.';
  }
}
