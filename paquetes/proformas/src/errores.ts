/** Códigos de error tipados. El mensaje es apto para el usuario y nunca incluye datos del cliente ni de la cuenta. */
export type CodigoErrorProforma =
  | 'entrada-invalida'
  | 'no-autorizado'
  | 'dato-corrupto'
  | 'request-en-uso'
  | 'producto-inexistente'
  | 'producto-inactivo'
  | 'sin-precio'
  | 'sin-existencias'
  | 'moneda-no-ofrecida'
  | 'descuento-excede-tope'
  | 'cuenta-inexistente'
  | 'importes-cambiaron'
  | 'cuentas-cambiaron'
  | 'proforma-inexistente';

export class ErrorProforma extends Error {
  constructor(
    readonly codigo: CodigoErrorProforma,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'ErrorProforma';
  }
}
