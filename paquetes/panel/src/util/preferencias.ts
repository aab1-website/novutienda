// Preferencias del panel guardadas en el navegador de cada persona (D10, 29/11/2026): el último filtro de cada pantalla y
// el orden de las tarjetas y de las pestañas (D12). Nada de esto va al servidor ni es dato del negocio: la clave lleva el
// comercio y la persona, para que en una computadora compartida cada una vea lo suyo. Si el navegador no deja guardar
// (modo privado, cuota), se sigue sin recordar: nunca falla una pantalla por esto.

const PREFIJO = 'panel.pref.v1';
/** Tope de tamaño de un valor guardado (un filtro o un orden; nunca listas de datos). */
const MAX_CARACTERES = 4_000;

const clave = (tenantId: string, uid: string, nombre: string): string => `${PREFIJO}:${tenantId}:${uid}:${nombre}`;

function almacen(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Lee una preferencia; `valida` decide si lo guardado sirve (si no, como si no hubiera nada). */
export function leerPreferencia<T>(tenantId: string, uid: string, nombre: string, valida: (x: unknown) => x is T): T | undefined {
  try {
    const crudo = almacen()?.getItem(clave(tenantId, uid, nombre));
    if (crudo === null || crudo === undefined || crudo.length > MAX_CARACTERES) return undefined;
    const x: unknown = JSON.parse(crudo);
    return valida(x) ? x : undefined;
  } catch {
    return undefined;
  }
}

export function guardarPreferencia(tenantId: string, uid: string, nombre: string, valor: unknown): void {
  try {
    const texto = JSON.stringify(valor);
    if (texto.length <= MAX_CARACTERES) almacen()?.setItem(clave(tenantId, uid, nombre), texto);
  } catch {
    // Sin lugar o sin permiso: no se recuerda.
  }
}

export function borrarPreferencia(tenantId: string, uid: string, nombre: string): void {
  try {
    almacen()?.removeItem(clave(tenantId, uid, nombre));
  } catch {
    // nada
  }
}

export const esListaDeTextos = (x: unknown): x is string[] => Array.isArray(x) && x.length <= 100 && x.every((y) => typeof y === 'string' && y.length <= 80);

/**
 * Aplica un orden guardado a la lista actual: primero los ids guardados que siguen existiendo, en ese orden; después los
 * nuevos, en su orden original. Así una tarjeta nueva nunca desaparece y una que ya no existe no deja hueco.
 */
export function aplicarOrden<T>(items: readonly T[], id: (t: T) => string, orden: readonly string[] | undefined): T[] {
  if (orden === undefined || orden.length === 0) return [...items];
  const porId = new Map(items.map((t) => [id(t), t] as const));
  const primero = orden.flatMap((k) => (porId.has(k) ? [porId.get(k) as T] : []));
  const vistos = new Set(orden);
  return [...primero, ...items.filter((t) => !vistos.has(id(t)))];
}

/** Mueve el elemento `desde` a la posición de `hasta` (índices), devolviendo una lista nueva. */
export function mover<T>(lista: readonly T[], desde: number, hasta: number): T[] {
  if (desde === hasta || desde < 0 || hasta < 0 || desde >= lista.length || hasta >= lista.length) return [...lista];
  const copia = [...lista];
  const [x] = copia.splice(desde, 1);
  copia.splice(hasta, 0, x as T);
  return copia;
}
