// @vitest-environment jsdom
import { h, type JSX } from 'preact';
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../../api/errores.js';
import type { Medio } from '../../api/tipos.js';
import { crearEntorno, type Entorno } from '../../ayuda-pruebas.js';
import { useSubidaPortada, type SubidaPortada } from './subidas-portada.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const jpg = (n: string): File => new File(['x'], n, { type: 'image/jpeg' });

function Probador({ alListo, salida }: { alListo: (m: Medio) => void; salida: { actual?: SubidaPortada } }): JSX.Element {
  const s = useSubidaPortada(alListo);
  salida.actual = s;
  return h('ul', null, s.items.map((x) => h('li', { key: x.id }, `${x.nombre}|${x.fase}|${x.reintentable ? 'reintentable' : 'fijo'}|${x.motivo ?? ''}`)));
}
const montar = (e: Entorno, alListo: (m: Medio) => void = () => undefined): { actual?: SubidaPortada } => {
  const salida: { actual?: SubidaPortada } = {};
  render(e.envolver(h(Probador, { alListo, salida })));
  return salida;
};

describe('useSubidaPortada: cola de fotos', () => {
  it('una segunda foto elegida con otra en curso no se pierde: se sube después y las dos llegan a «listo»', async () => {
    const e = crearEntorno('adm');
    const listos: Medio[] = [];
    const s = montar(e, (m) => listos.push(m));
    s.actual?.elegir([jpg('uno.jpg')]);
    s.actual?.elegir([jpg('dos.jpg')]);
    await waitFor(() => expect(listos).toHaveLength(2));
    expect(e.api.llamadas.filter((l) => l.nombre === 'reservarSubida')).toHaveLength(2);
    expect(screen.getByText('uno.jpg|listo|fijo|')).toBeTruthy();
    expect(screen.getByText('dos.jpg|listo|fijo|')).toBeTruthy();
  });
  it('varias fotos a la vez: la primera corre y las demás quedan «en-cola» contadas; se suben en orden, una a la vez', async () => {
    const e = crearEntorno('adm');
    const orden: string[] = [];
    let activas = 0;
    let maxActivas = 0;
    const original = e.almacen.subir.bind(e.almacen);
    e.almacen.subir = async (ruta, a, p) => {
      activas += 1;
      maxActivas = Math.max(maxActivas, activas);
      orden.push((a as File).name);
      try { await original(ruta, a, p); } finally { activas -= 1; }
    };
    const listos: Medio[] = [];
    const s = montar(e, (m) => listos.push(m));
    s.actual?.elegir([jpg('a.jpg'), jpg('b.jpg'), jpg('c.jpg')]);
    await waitFor(() => expect(s.actual?.enCola).toBe(2));
    expect(s.actual?.enCurso).toBe(true);
    await waitFor(() => expect(listos).toHaveLength(3));
    expect(orden).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect(maxActivas).toBe(1);
    expect(s.actual?.enCurso).toBe(false);
    expect(s.actual?.enCola).toBe(0);
  });
  it('el error de una no frena las siguientes y queda visible con su motivo; se puede descartar', async () => {
    const e = crearEntorno('adm');
    const listos: Medio[] = [];
    const s = montar(e, (m) => listos.push(m));
    s.actual?.elegir([new File(['x'], 'nota.txt', { type: 'text/plain' }), jpg('buena.jpg')]);
    await waitFor(() => expect(listos).toHaveLength(1));
    expect(screen.getByText(/^nota.txt\|error\|fijo\|«nota.txt» no es una foto permitido/)).toBeTruthy();
    const id = s.actual?.items.find((x) => x.fase === 'error')?.id ?? '';
    s.actual?.descartar(id);
    await waitFor(() => expect(screen.queryByText(/^nota.txt/)).toBeNull());
  });
  it('el rechazo del cupo por el servidor se ve con su motivo y no frena la siguiente; la de red se reintenta con el mismo id', async () => {
    const e = crearEntorno('adm');
    const llamar = e.api.llamar.bind(e.api);
    const errores: ErrorApi[] = [new ErrorApi('resource-exhausted', 'La portada admite hasta 8 fotos propias según su plan', { codigo: 'limite' }), new ErrorApi('unavailable', 'sin conexión')];
    const reservas: string[] = [];
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: never) => {
      if (n === 'reservarSubida') reservas.push((x as { subidaId: string }).subidaId);
      const falla = n === 'reservarSubida' ? errores.shift() : undefined;
      return falla ? Promise.reject(falla) : llamar(n as never, x);
    }) as never);
    const listos: Medio[] = [];
    const s = montar(e, (m) => listos.push(m));
    s.actual?.elegir([jpg('uno.jpg'), jpg('dos.jpg'), jpg('tres.jpg')]);
    await waitFor(() => expect(listos).toHaveLength(1));
    expect(screen.getByText(/^uno.jpg\|error\|fijo\|La portada admite hasta 8 fotos propias/)).toBeTruthy();
    expect(screen.getByText(/^dos.jpg\|error\|reintentable\|/)).toBeTruthy();
    const dos = s.actual?.items.find((x) => x.nombre === 'dos.jpg')?.id ?? '';
    s.actual?.reintentar(dos);
    await waitFor(() => expect(listos).toHaveLength(2));
    expect(reservas.filter((i) => i === dos)).toHaveLength(2);
  });
});
