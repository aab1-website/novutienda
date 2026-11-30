import type { CatalogoTiposCajaVista, TipoCajaEntrada, TipoCajaVista } from '../../api/tipos.js';
import { fallo, type Contexto, type EstadoDoble } from '../estado.js';

// Catálogo de tipos de caja del doble: la misma regla que `paquetes/pos/src/tipos-caja.ts` (el panel no importa el módulo).
// Vive aparte de `EstadoDoble` (cuyo archivo es de Central) y se ata a él por referencia, como los carritos.

const RESERVADOS: readonly string[] = ['deposito-banco', 'anulacion-deposito', 'pago-multa', 'sin-tipo'];
const CLAVES_TIPO = ['id', 'nombre', 'activo', 'exigeComprobante'];
const MAX_POR_LISTA = 30;
export const TIPO_DEPOSITO_DOBLE: TipoCajaVista = { id: 'deposito-banco', nombre: 'Depósito en banco', activo: true, exigeComprobante: true, sistema: true };
export const TIPO_ANULACION_DOBLE: TipoCajaVista = { id: 'anulacion-deposito', nombre: 'Anulación de depósito', activo: true, exigeComprobante: false, sistema: true };
export const TIPO_PAGO_MULTA_DOBLE: TipoCajaVista = { id: 'pago-multa', nombre: 'Pago de multa', activo: true, exigeComprobante: false, sistema: true };
/** Nombres que ningún tipo editable puede usar (como el servidor): los del sistema, el de las multas y «Sin tipo». */
const NOMBRES_RESERVADOS: readonly string[] = [TIPO_DEPOSITO_DOBLE.nombre, TIPO_ANULACION_DOBLE.nombre, TIPO_PAGO_MULTA_DOBLE.nombre, 'Sin tipo'];

interface Editable { egreso: TipoCajaVista[]; ingreso: TipoCajaVista[]; topeMulta: Record<string, number> }
const INICIAL = (): Editable => ({
  egreso: [{ id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false }],
  ingreso: [{ id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false }],
  topeMulta: {},
});

const ESTADOS = new WeakMap<EstadoDoble, Editable>();
function editable(c: Contexto): Editable {
  let x = ESTADOS.get(c.e);
  if (x === undefined) {
    x = INICIAL();
    ESTADOS.set(c.e, x);
  }
  return x;
}

const clave = (n: string): string => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function catalogoDoble(c: Contexto): CatalogoTiposCajaVista {
  const x = editable(c);
  return { egreso: [...x.egreso, TIPO_DEPOSITO_DOBLE], ingreso: [...x.ingreso, TIPO_ANULACION_DOBLE, TIPO_PAGO_MULTA_DOBLE], topeMulta: { ...x.topeMulta } };
}

/** El tipo elegido de una lista: existe, está activo y no es del sistema; si exige comprobante, lo pide. */
export function tipoElegibleDoble(c: Contexto, lista: 'ingreso' | 'egreso', id: string, comprobante: string | undefined): TipoCajaVista {
  if (typeof id !== 'string' || id === '') throw fallo('entrada-invalida', 'Elija el tipo del movimiento');
  if (RESERVADOS.includes(id)) throw fallo('entrada-invalida', 'Ese tipo lo pone el sistema y no se puede elegir');
  const t = editable(c)[lista].find((x) => x.id === id);
  if (t === undefined) throw fallo('entrada-invalida', 'El tipo elegido no existe');
  if (!t.activo) throw fallo('entrada-invalida', 'El tipo elegido está desactivado');
  if (t.exigeComprobante && (comprobante === undefined || comprobante.trim() === '')) throw fallo('entrada-invalida', `El tipo «${t.nombre}» exige el número de comprobante`);
  return t;
}

export function validarLista(entrada: readonly TipoCajaEntrada[], lista: 'ingreso' | 'egreso', previa: readonly TipoCajaVista[]): TipoCajaVista[] {
  if (!Array.isArray(entrada)) throw fallo('entrada-invalida', `${lista} debe ser una lista`);
  if (entrada.length > MAX_POR_LISTA) throw fallo('entrada-invalida', `Cada lista admite hasta ${MAX_POR_LISTA} tipos`);
  const nombres = new Set<string>(NOMBRES_RESERVADOS.map(clave));
  const usados = new Set<string>([...RESERVADOS, ...previa.map((p) => p.id)]);
  const vistos = new Set<string>();
  const salida: (TipoCajaVista | undefined)[] = [];
  entrada.forEach((t, i) => {
    if (typeof t !== 'object' || t === null || Array.isArray(t)) throw fallo('entrada-invalida', 'Cada tipo debe ser un objeto');
    for (const k of Object.keys(t)) if (!CLAVES_TIPO.includes(k)) throw fallo('entrada-invalida', `Un tipo no admite «${k}»`);
    if (typeof t.activo !== 'boolean' || typeof t.exigeComprobante !== 'boolean') throw fallo('entrada-invalida', '«activo» y «exigeComprobante» deben ser sí o no');
    const nombre = (typeof t.nombre === 'string' ? t.nombre : '').trim().replace(/\s+/g, ' ');
    if (nombre.length < 2 || nombre.length > 60) throw fallo('entrada-invalida', 'El nombre debe tener entre 2 y 60 caracteres');
    if (nombres.has(clave(nombre))) throw fallo('entrada-invalida', `El nombre «${nombre}» está repetido`);
    nombres.add(clave(nombre));
    if (t.id === undefined) return void (salida[i] = undefined);
    if (RESERVADOS.includes(t.id) || !previa.some((p) => p.id === t.id) || vistos.has(t.id)) throw fallo('entrada-invalida', 'Identificador de tipo inválido');
    vistos.add(t.id);
    salida[i] = { id: t.id, nombre, activo: t.activo, exigeComprobante: t.exigeComprobante };
  });
  for (const p of previa) if (!vistos.has(p.id)) throw fallo('entrada-invalida', `El tipo «${p.nombre}» no se puede quitar: desactívelo`);
  return entrada.map((t, i) => {
    const hecho = salida[i];
    if (hecho !== undefined) return hecho;
    const nombre = t.nombre.trim().replace(/\s+/g, ' ');
    const base = (clave(nombre).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'tipo').slice(0, 40);
    let id = base;
    for (let n = 2; usados.has(id); n++) {
      const sufijo = `-${n}`;
      id = `${base.slice(0, 40 - sufijo.length)}${sufijo}`;
    }
    usados.add(id);
    return { id, nombre, activo: t.activo, exigeComprobante: t.exigeComprobante };
  });
}

/** Como el servidor: monedas de la caja del comercio y centavos enteros positivos. */
function validarTope(c: Contexto, x: unknown): Record<string, number> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw fallo('entrada-invalida', 'topeMulta debe ser un objeto de moneda a monto');
  const salida: Record<string, number> = {};
  for (const [moneda, v] of Object.entries(x)) {
    if (!c.e.comercial.monedasCaja.includes(moneda)) throw fallo('entrada-invalida', 'Tope de multa: la moneda no está entre las que el comercio declara para la caja');
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw fallo('entrada-invalida', `El tope de multa en ${moneda} debe ser un entero de centavos positivo`);
    salida[moneda] = v;
  }
  return salida;
}

export function guardarCatalogoDoble(c: Contexto, e: { egreso: readonly TipoCajaEntrada[]; ingreso: readonly TipoCajaEntrada[]; topeMulta?: Readonly<Record<string, number>> }): CatalogoTiposCajaVista {
  if (c.rol !== 'adm') throw fallo('no-autorizado', 'Solo el administrador cambia los tipos de ingreso y egreso');
  const x = editable(c);
  // Sin `topeMulta` se conserva el anterior; con él se reemplaza entero.
  const nuevo: Editable = {
    egreso: validarLista(e.egreso, 'egreso', x.egreso), ingreso: validarLista(e.ingreso, 'ingreso', x.ingreso),
    topeMulta: e.topeMulta === undefined ? x.topeMulta : validarTope(c, e.topeMulta),
  };
  ESTADOS.set(c.e, nuevo);
  return catalogoDoble(c);
}
