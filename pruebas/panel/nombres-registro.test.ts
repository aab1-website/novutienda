// Registro del sistema: toda acción que el servidor deja en la auditoría tiene un nombre para la usuaria (nunca «Otra
// acción»), y los pedidos de NovuChat se muestran como «NovuChat (WhatsApp)», no como una persona no identificada.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTOR_SISTEMA } from '@novutienda/inventarios';
import { AUTORES_SISTEMA, autorSistema, nombreAccion } from '@novutienda/panel';

const RAIZ = join(import.meta.dirname, '..', '..');
/** Código que escribe el servidor (no el panel, que solo muestra). */
const CARPETAS = ['paquetes/nucleo/src', 'paquetes/inventarios/src', 'paquetes/pos/src', 'paquetes/recibos/src', 'paquetes/proformas/src', 'paquetes/consola/src', 'plataforma'];

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const r = join(dir, n);
    if (n === 'node_modules' || n.startsWith('.')) return [];
    if (statSync(r).isDirectory()) return archivos(r);
    return /\.ts$/.test(n) && !/\.test\.ts$/.test(n) ? [r] : [];
  });
}

/**
 * Códigos literales en las líneas que escriben la auditoría: las que mencionan la acción (`accion: '…'`, `ACCION_… = '…'`)
 * y las que llaman a un ayudante que la recibe por parámetro (`auditar(…, 'dominio.asignar', …)`, `escribirCancelado(…)`).
 */
function codigosEnElServidor(): Set<string> {
  const codigos = new Set<string>();
  for (const f of CARPETAS.flatMap((c) => archivos(join(RAIZ, c)))) {
    for (const linea of readFileSync(f, 'utf8').split('\n')) {
      if (!/accion|auditar\(|escribirCancelado\(/i.test(linea) || /^\s*(\/\/|\*)/.test(linea)) continue;
      for (const m of linea.matchAll(/'([a-z]+\.[a-z][\w.-]*)'/g)) codigos.add(m[1]!);
    }
  }
  return codigos;
}

/** Los que se arman con plantillas o se pasan por parámetro (el barrido de arriba no los ve). */
const ARMADOS = [
  'inventarios.salida-venta', 'inventarios.salida-pedido', 'inventarios.reversion-venta', 'inventarios.reversion-pedido',
  'inventarios.merma-aprobar', 'inventarios.merma-rechazar', 'pos.carrito.cancelar', 'pos.carrito.cancelar_forzado',
];
/** Literales de esas líneas que no son acciones de la auditoría (nombres de callables, archivos). */
const NO_SON_ACCIONES = new Set(['consola.ts', 'consola.conciliar', 'inventarios.reporte', 'inventarios.crearProducto', 'inventarios.listarProductos']);

describe('nombres del Registro del sistema', () => {
  it('toda acción de la auditoría tiene nombre propio', () => {
    const codigos = [...codigosEnElServidor(), ...ARMADOS].filter((c) => !NO_SON_ACCIONES.has(c));
    expect(codigos.length).toBeGreaterThan(60);
    const sinNombre = codigos.filter((c) => /otra acción$/i.test(nombreAccion(c)));
    expect(sinNombre).toEqual([]);
  });
  it('las cuatro partes de la copia de seguridad se nombran', () => {
    for (const c of ['pos.respaldo-descargado', 'recibos.respaldo-descargado', 'inventarios.descarga-total', 'sistema.respaldo-auditoria']) {
      expect(nombreAccion(c)).toMatch(/^Copia de seguridad: /);
    }
  });
  it('los pedidos de NovuChat salen a nombre de NovuChat (mismo uid que el actor de inventarios)', () => {
    expect(AUTORES_SISTEMA[ACTOR_SISTEMA.uid]).toBe('NovuChat (WhatsApp)');
  });
  it('el operador de NovuTienda se nombra como tal; una persona del comercio no es autor de sistema', () => {
    expect(autorSistema('operador')).toBe('NovuTienda (operador)');
    expect(autorSistema('operador:script')).toBe('NovuTienda (operador)');
    expect(autorSistema('u-adm')).toBeUndefined();
  });
});
