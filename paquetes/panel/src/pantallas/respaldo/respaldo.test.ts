// @vitest-environment jsdom
// Pantalla «Copia de seguridad»: descarga con la parte de inventario, nombres de hoja únicos, falla de una parte y rol.
import { h } from 'preact';
import { cleanup, render, screen } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../../api/errores.js';
import { crearEntorno } from '../../ayuda-pruebas.js';
import { FUENTES_RESPALDO, nombreArchivoRespaldo, unirHojas, type FuenteRespaldo } from './respaldo-logica.js';
import { PantallaRespaldo } from './respaldo.js';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const espiar = (): { crear: ReturnType<typeof vi.fn>; clic: ReturnType<typeof vi.fn> } => {
  const crear = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
  const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined);
  return { crear: crear as unknown as ReturnType<typeof vi.fn>, clic: clic as unknown as ReturnType<typeof vi.fn> };
};
/** Lee el libro entregado a la descarga: el ZIP va sin comprimir, así el XML se lee como texto. */
const leerLibro = async (crear: ReturnType<typeof vi.fn>): Promise<string> => {
  const blob = crear.mock.calls[0]?.[0] as Blob;
  const bytes = await new Promise<ArrayBuffer>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as ArrayBuffer); r.onerror = () => rej(new Error('lectura')); r.readAsArrayBuffer(blob); });
  return new TextDecoder().decode(bytes);
};
const parte = (id: string, nombres: string[], recortado = false): FuenteRespaldo => ({
  id, etiqueta: `Parte ${id}`, prefijo: `P${id}`, pantalla: 'inventario', obtener: () => Promise.resolve({ hojas: nombres.map((nombre) => ({ nombre, filas: [['a'], ['=1+1']] })), recortado }),
});

describe('lógica de la copia de seguridad', () => {
  it('con más de una parte todas las hojas llevan el prefijo legible; únicas y de hasta 31 caracteres', () => {
    const largo = 'Movimientos de inventario del almacén central';
    const { hojas, recortadas } = unirHojas([
      { fuente: { id: 'pos', etiqueta: 'Ventas', prefijo: 'Ventas y caja' }, resultado: { hojas: [{ nombre: 'Productos', filas: [] }, { nombre: largo, filas: [] }], recortado: true } },
      { fuente: { id: 'inventario', etiqueta: 'Inventario', prefijo: 'Inventario' }, resultado: { hojas: [{ nombre: 'productos', filas: [] }, { nombre: largo, filas: [] }, { nombre: 'a/b:c', filas: [] }], recortado: false } },
    ]);
    const nombres = hojas.map((x) => x.nombre);
    expect(new Set(nombres.map((n) => n.toLowerCase())).size).toBe(nombres.length);
    for (const n of nombres) expect(n.length).toBeLessThanOrEqual(31);
    expect(nombres).toContain('Ventas y caja - Productos');
    expect(nombres).toContain('Inventario - productos');
    expect(nombres).toContain('Inventario - a b c');
    expect(recortadas).toEqual(['Ventas']);
  });
  it('una sola parte conserva el nombre y numera los repetidos', () => {
    const f = { id: 'i', etiqueta: 'I', prefijo: 'I' };
    const { hojas } = unirHojas([{ fuente: f, resultado: { hojas: [{ nombre: 'Datos', filas: [] }, { nombre: 'datos', filas: [] }], recortado: false } }]);
    expect(hojas.map((x) => x.nombre)).toEqual(['Datos', 'datos 2']);
  });
  it('limpia apóstrofes en los extremos, evita «History» y corta por puntos de código', () => {
    const f = { id: 'i', etiqueta: 'I', prefijo: 'I' };
    const emojis = '😀'.repeat(20);
    const { hojas } = unirHojas([{ fuente: f, resultado: { hojas: [{ nombre: "'Ventas'", filas: [] }, { nombre: 'History', filas: [] }, { nombre: emojis, filas: [] }, { nombre: `${'x'.repeat(30)}'zz`, filas: [] }], recortado: false } }]);
    const n = hojas.map((x) => x.nombre);
    expect(n[0]).toBe('Ventas');
    expect(n[1]?.toLowerCase()).not.toBe('history');
    expect(n[2]).toBe('😀'.repeat(15));
    expect(n[2]?.length).toBeLessThanOrEqual(31);
    expect(n[3]).toBe('x'.repeat(30));
  });
  it('nombre del archivo con la fecha', () => {
    expect(nombreArchivoRespaldo('2026-11-29')).toBe('copia-de-seguridad-2026-11-29.xlsx');
  });
  it('el registro tiene inventario, ventas y caja, y recibos', () => {
    expect(FUENTES_RESPALDO.map((f) => f.id).sort()).toEqual(['auditoria', 'inventario', 'pos', 'recibos']);
  });
});

describe('pantalla Copia de seguridad', () => {
  it('adm descarga el libro con la parte de inventario', async () => {
    const e = crearEntorno('adm');
    const { crear, clic } = espiar();
    render(e.envolver(h(PantallaRespaldo, null)));
    expect(screen.getByText(/Inventario: productos/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    expect(await screen.findByText('La copia de seguridad se descargó.')).toBeTruthy();
    expect(crear).toHaveBeenCalledTimes(1);
    expect(clic).toHaveBeenCalledTimes(1);
    const libro = await leerLibro(crear);
    const esperadas = (await e.api.llamar('exportarInventarioTotal', {})).hojas.map((x) => x.nombre);
    expect(esperadas.length).toBeGreaterThan(0);
    for (const hoja of esperadas) expect(libro).toContain(`<sheet name="${`Inventario - ${hoja}`.slice(0, 31).trim()}`);
  });

  it('con las tres partes los nombres de hoja llevan el prefijo de su parte y son únicos', async () => {
    const e = crearEntorno('adm');
    const { crear } = espiar();
    render(e.envolver(h(PantallaRespaldo, null)));
    for (const t of [/Ventas y caja:/, /Recibos:/, /Inventario:/]) expect(screen.getByText(t)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    await screen.findByText('La copia de seguridad se descargó.');
    const libro = await leerLibro(crear);
    const nombres = [...libro.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1] as string);
    expect(nombres.length).toBeGreaterThan(2);
    expect(new Set(nombres.map((n) => n.toLowerCase())).size).toBe(nombres.length);
    for (const n of nombres) expect(n.length).toBeLessThanOrEqual(31);
    const prefijos = ['Ventas y caja - ', 'Recibos - ', 'Sistema - ', 'Inventario - '];
    for (const pre of prefijos) expect(nombres.some((n) => n.startsWith(pre))).toBe(true);
    expect(nombres.every((n) => prefijos.some((pre) => n.startsWith(pre)))).toBe(true);
  });

  it('caj y sup reciben error de las acciones de respaldo; adm no', async () => {
    const e = crearEntorno('adm');
    await expect(e.api.llamar('exportarRespaldoPos', {})).resolves.toHaveProperty('recortado', false);
    for (const rol of ['caj', 'sup'] as const) {
      e.como(rol);
      await expect(e.api.llamar('exportarRespaldoPos', {})).rejects.toThrow();
      await expect(e.api.llamar('exportarRespaldoRecibos', {})).rejects.toThrow();
      await expect(e.api.llamar('exportarRespaldoAuditoria', {})).rejects.toThrow();
    }
  });

  it('las celdas se neutralizan una sola vez (un solo apóstrofe) y los nombres de hoja salen en el libro', async () => {
    const e = crearEntorno('adm');
    const { crear } = espiar();
    render(e.envolver(h(PantallaRespaldo, { fuentes: [parte('a', ['Hoja uno']), parte('b', ['Hoja uno'])] })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    await screen.findByText('La copia de seguridad se descargó.');
    const libro = await leerLibro(crear);
    expect(libro).toContain('<sheet name="Pa - Hoja uno"');
    expect(libro).toContain('<sheet name="Pb - Hoja uno"');
    expect(libro).toContain('>\'=1+1</t>');
    expect(libro).not.toContain("''=1+1");
  });

  it('con la sesión vencida no descarga nada', async () => {
    const e = crearEntorno('adm');
    e.renovacion.acepta = false;
    const { crear } = espiar();
    const vencida: FuenteRespaldo = { id: 'v', etiqueta: 'Parte v', prefijo: 'V', pantalla: 'inventario', obtener: () => Promise.reject(new ErrorApi('unauthenticated', 'La sesión no es válida')) };
    render(e.envolver(h(PantallaRespaldo, { fuentes: [vencida] })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    await vi.waitFor(() => expect(e.sesionesVencidas()).toBe(1));
    expect(crear).not.toHaveBeenCalled();
  });

  it('si la sesión se renueva a mitad del intento no vuelve a pedir las partes que ya llegaron', async () => {
    const e = crearEntorno('adm');
    espiar();
    const primera = vi.fn(() => Promise.resolve({ hojas: [{ nombre: 'Uno', filas: [['a']] }], recortado: false }));
    let intentos = 0;
    const segunda = vi.fn(() => (intentos++ === 0 ? Promise.reject(new ErrorApi('unauthenticated', 'x')) : Promise.resolve({ hojas: [{ nombre: 'Dos', filas: [['b']] }], recortado: false })));
    const fuentes: FuenteRespaldo[] = [
      { id: 'a', etiqueta: 'A', prefijo: 'A', pantalla: 'inventario', obtener: primera },
      { id: 'b', etiqueta: 'B', prefijo: 'B', pantalla: 'inventario', obtener: segunda },
    ];
    render(e.envolver(h(PantallaRespaldo, { fuentes })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    expect(await screen.findByText('La copia de seguridad se descargó.')).toBeTruthy();
    expect(primera).toHaveBeenCalledTimes(1);
    expect(segunda).toHaveBeenCalledTimes(2);
    expect(e.renovacion.llamadas).toBe(1);
  });

  it('avisa las partes recortadas y la descarga sigue', async () => {
    const e = crearEntorno('adm');
    espiar();
    render(e.envolver(h(PantallaRespaldo, { fuentes: [parte('x', ['Hoja'], true)] })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    expect(await screen.findByText(/salieron incompletas: Parte x/)).toBeTruthy();
  });

  it('si una parte falla no descarga nada y dice cuál', async () => {
    const e = crearEntorno('adm');
    const { crear } = espiar();
    const mala: FuenteRespaldo = { id: 'mala', etiqueta: 'Parte mala', prefijo: 'Mala', pantalla: 'inventario', obtener: () => Promise.reject(new Error('sin conexión')) };
    render(e.envolver(h(PantallaRespaldo, { fuentes: [parte('buena', ['Hoja']), mala] })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar copia de seguridad' }));
    expect(await screen.findByText(/No se descargó nada: falló la parte «Parte mala»/)).toBeTruthy();
    expect(crear).not.toHaveBeenCalled();
    expect(screen.queryByText('La copia de seguridad se descargó.')).toBeNull();
  });

  it('sup no ve la pantalla', () => {
    const e = crearEntorno('sup');
    render(e.envolver(h(PantallaRespaldo, null)));
    expect(screen.getByText('Solo el administrador puede bajar la copia de seguridad.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Descargar copia de seguridad' })).toBeNull();
  });
});
