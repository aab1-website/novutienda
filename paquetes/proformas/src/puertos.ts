import type { BaseDatosIdentidad, ConfiguracionComercial, RedondeoPorMoneda, Rol, TransaccionIdentidad } from '@novutienda/nucleo';
import type { NegocioProforma, Proforma } from './tipos.js';

/**
 * Lo único que el módulo puede hacer con la base fuera de sus documentos: leer. Los puertos reciben esto y no la transacción
 * completa, así un adaptador no puede escribir existencias, ventas ni caja.
 */
export type SoloLectura = Pick<TransaccionIdentidad, 'get'>;

export interface ProductoCotizable {
  readonly nombre: string;
  readonly codigo?: string;
  readonly activo: boolean;
  /** Unidades sumando todos los almacenes. Ausente: el producto no controla existencias. */
  readonly existencias?: number;
  /** Precio base decimal por id de mercado; un mercado sin precio no lleva clave. */
  readonly preciosBase: Readonly<Record<string, number>>;
}

/** Catálogo de solo lectura (lo cablea el coordinador sobre Inventarios). `null` si el producto no existe. */
export interface PuertoCatalogoProformas {
  leerProducto(tx: SoloLectura, tenantId: string, productoId: string, comercial: ConfiguracionComercial): Promise<ProductoCotizable | null>;
}

/** Datos del negocio y topes de descuento por rol (puntos básicos): viven en la configuración de la caja. */
export interface PuertoNegocioProformas {
  leer(tx: SoloLectura, tenantId: string, comercial: ConfiguracionComercial): Promise<{ readonly negocio: NegocioProforma; readonly topesDescuentoBp: Readonly<Record<Rol, number>> }>;
}

export interface DepsProformas {
  readonly db: BaseDatosIdentidad;
  readonly catalogo: PuertoCatalogoProformas;
  readonly negocio: PuertoNegocioProformas;
  readonly comercial: ConfiguracionComercial;
  readonly redondeo: RedondeoPorMoneda;
  readonly ahora: () => number;
}

export interface FiltroProformas {
  /** Correlativo exacto. */
  readonly numero?: number;
  /** Fechas aaaa-mm-dd, inclusive. */
  readonly desde?: string;
  readonly hasta?: string;
  /** Solo correlativos menores que este (página siguiente). */
  readonly antesDe?: number;
}

/** Consulta acotada del histórico, de la más nueva a la más vieja. */
export interface LecturaProformas {
  consultar(tenantId: string, filtro: FiltroProformas, limite: number): Promise<readonly Proforma[]>;
}
