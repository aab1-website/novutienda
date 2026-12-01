// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../../api/errores.js';
import { crearEntorno, type Entorno } from '../../ayuda-pruebas.js';
import type { Rol, VistaComercial } from '../../api/tipos.js';
import { reglasDeclaradasActuales, restablecerRedondeo } from '../../util/precio.js';
import { ProveedorGuardia } from '../../ui/guardia.js';
import { PantallaInventario } from './inventario.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const CABLE = 'Cable HDMI 2 m';
const PARLANTE = 'Parlante portátil';
const ver = (e: Entorno): void => void render(e.envolver(h(ProveedorGuardia, null, h(PantallaInventario, { sub: 'productos' }))));
const nuevoProducto = async (u: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
  await u.click(await screen.findByRole('button', { name: 'Nuevo producto' }));
  return screen.findByRole('dialog', { name: 'Nuevo producto' });
};
const editar = async (u: ReturnType<typeof userEvent.setup>, nombre = CABLE): Promise<HTMLElement> => {
  await u.click(await screen.findByRole('button', { name: `Datos del producto de ${nombre}` }));
  return screen.findByRole('dialog', { name: `Datos del producto: ${nombre}` });
};
const llamadas = (e: Entorno, nombre: string): { entrada: Record<string, unknown> }[] => e.api.llamadas.filter((l) => l.nombre === nombre) as never;
const completarAlta = async (u: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await u.type(screen.getByLabelText(/^Nombre/), 'Teclado mecánico');
  await u.type(screen.getByLabelText(/^Categoría/), 'accesorios');
  await u.type(screen.getByLabelText(/^SKU/), 'TEC-1');
  await u.type(screen.getByLabelText(/^Bolivia \(USD\)/), '15');
  await u.type(screen.getByLabelText(/^Argentina \(USD\)/), '16');
};

describe('categoría y aviso de precios en el alta', () => {
  it('ofrece «Usar «audio»» para una categoría con mayúsculas y la aplica', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await nuevoProducto(u);
    expect(within(d).queryByRole('button', { name: /^Usar «/ })).toBeNull();
    await u.type(screen.getByLabelText(/^Categoría/), 'Audio');
    await u.click(within(d).getByRole('button', { name: 'Usar «audio»' }));
    expect((screen.getByLabelText(/^Categoría/) as HTMLInputElement).value).toBe('audio');
    expect(within(d).queryByRole('button', { name: /^Usar «/ })).toBeNull();
  });
  it('la categoría tiene una lista de sugerencias enlazada', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    const campo = screen.getByLabelText(/^Categoría/);
    expect(document.getElementById(campo.getAttribute('list') ?? 'x')?.tagName).toBe('DATALIST');
    const valores = [...document.querySelectorAll('[data-prueba="categorias-existentes"] option')].map((o) => o.getAttribute('value') ?? '');
    expect(valores.every((v) => v !== '' && v === v.toLowerCase())).toBe(true);
    expect(new Set(valores).size).toBe(valores.length);
  });
  it('un precio 10 veces mayor que el de otro mercado avisa, pero no bloquea el guardado', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await nuevoProducto(u);
    await completarAlta(u);
    await u.clear(screen.getByLabelText(/^Argentina \(USD\)/));
    await u.type(screen.getByLabelText(/^Argentina \(USD\)/), '500');
    expect(within(d).getByText(/más de 10 veces/)).toBeTruthy();
    await u.click(within(d).getByRole('button', { name: 'Crear producto' }));
    await waitFor(() => expect(llamadas(e, 'crearProducto')).toHaveLength(1));
  });
});

describe('alta en el panel lateral', () => {
  it('abre a la derecha con el foco en el primer campo, sin estilos en línea', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await nuevoProducto(u);
    expect(d.closest('.dialogo-lateral')).toBeTruthy();
    expect(d.closest('.dialogo-derecha')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^Nombre/)));
    expect(d.querySelectorAll('[style]').length).toBe(0);
  });

  it('no hay campo de identificador: la clave interna es automática y no se ve', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await nuevoProducto(u);
    expect(screen.queryByLabelText(/Identificador/)).toBeNull();
    await u.type(screen.getByLabelText(/^Nombre/), 'Teclado mecánico');
    expect(within(d).queryByText(/teclado-mecanico/)).toBeNull();
  });

  it('crea con la clave generada desde el nombre, y desde el SKU si el nombre no alcanza ("!!" o "a")', async () => {
    for (const [nombre, id] of [['!!', 'tec-1'], ['a', 'tec-1']] as const) {
      const e = crearEntorno('adm');
      ver(e);
      const u = userEvent.setup();
      await nuevoProducto(u);
      await u.type(screen.getByLabelText(/^Nombre/), nombre);
      await u.type(screen.getByLabelText(/^Categoría/), 'accesorios');
      await u.type(screen.getByLabelText(/^SKU/), 'TEC-1');
      await u.type(screen.getByLabelText(/^Bolivia \(USD\)/), '15');
      await u.type(screen.getByLabelText(/^Argentina \(USD\)/), '16');
      await u.click(screen.getByRole('button', { name: 'Crear producto' }));
      await waitFor(() => expect(llamadas(e, 'crearProducto').length).toBe(1));
      expect(llamadas(e, 'crearProducto')[0]?.entrada['producto']).toMatchObject({ id, nombre });
      cleanup();
    }
  });

  it('si la clave ya la usa un producto que el panel no tenía cargado, reintenta solo con otra y otro operacionId', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api);
    let choques = 2;
    const intentos: { id: string; operacionId: unknown }[] = [];
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, en: unknown) => {
      if (n === 'crearProducto') intentos.push({ id: (en as { producto: { id: string } }).producto.id, operacionId: (en as { operacionId: unknown }).operacionId });
      if (n === 'crearProducto' && choques > 0) {
        choques -= 1;
        return Promise.reject(new ErrorApi('failed-precondition', `El producto ${((en as { producto: { id: string } }).producto.id)} ya existe`, { codigo: 'estado-invalido' }));
      }
      return original(n as never, en as never);
    }) as never);
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await completarAlta(u);
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    await u.click(await screen.findByRole('button', { name: 'Listo' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(intentos.map((x) => x.id)).toEqual(['teclado-mecanico', 'teclado-mecanico-2', 'teclado-mecanico-3']);
    expect(new Set(intentos.map((x) => x.operacionId)).size).toBe(3);
    expect(screen.queryByText(/ya existe/)).toBeNull();
  });

  it('tras 5 choques seguidos dice «No se pudo crear el producto. Intente de nuevo.» sin jerga', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api);
    let intentos = 0;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, en: unknown) => (n === 'crearProducto'
      ? (intentos += 1, Promise.reject(new ErrorApi('failed-precondition', `El producto ${((en as { producto: { id: string } }).producto.id)} ya existe`, { codigo: 'estado-invalido' })))
      : original(n as never, en as never))) as never);
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await completarAlta(u);
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    expect(await screen.findByText(/No se pudo crear el producto\. Intente de nuevo\./)).toBeTruthy();
    expect(intentos).toBe(5);
    expect(screen.queryByText(/teclado-mecanico/)).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Nuevo producto' })).toBeTruthy();
  });

  it('el aviso de SKU repetido aparece al salir del campo, sin pulsar Guardar; el de mayúsculas no bloquea', async () => {
    const e = crearEntorno('adm');
    const existente = (await e.api.llamar('listarProductos', {}))[0]?.sku as string;
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await u.type(screen.getByLabelText(/^SKU/), existente);
    expect(screen.queryByText(/Ese SKU ya lo usa otro producto/)).toBeNull();
    await u.tab();
    expect(await screen.findByText(/Ese SKU ya lo usa otro producto/)).toBeTruthy();
    await u.clear(screen.getByLabelText(/^SKU/));
    await u.type(screen.getByLabelText(/^SKU/), existente.toLowerCase() === existente ? existente.toUpperCase() : existente.toLowerCase());
    await u.tab();
    expect(await screen.findByText('Se parece al SKU de otro producto (difiere solo en mayúsculas)')).toBeTruthy();
    expect(screen.queryByText(/Ese SKU ya lo usa otro producto/)).toBeNull();
    expect(screen.getByLabelText(/^SKU/).getAttribute('aria-invalid')).toBeNull();
  });

  it('«Crear producto» nunca se apaga: revisa, marca el error junto a cada campo y enfoca el primero', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await nuevoProducto(u);
    const boton = within(d).getByRole('button', { name: 'Crear producto' }) as HTMLButtonElement;
    expect(boton.disabled).toBe(false);
    await u.click(boton);
    expect(boton.disabled).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^Nombre/)));
    expect(screen.getByLabelText(/^Nombre/).getAttribute('aria-invalid')).toBe('true');
    expect(within(d).getByText(/Escriba el nombre del producto/)).toBeTruthy();
    expect(within(d).getByText(/Falta el precio de Bolivia/)).toBeTruthy();
    expect(within(d).getByText(/Falta el precio de Argentina/)).toBeTruthy();
    expect(llamadas(e, 'crearProducto').length).toBe(0);
    // Corregir un campo borra su error y el foco se va al siguiente con error al volver a pulsar.
    await u.type(screen.getByLabelText(/^Nombre/), 'Teclado');
    await u.click(boton);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^Categoría/)));
  });

  it('crea el producto con un operacionId, avisa, cierra y devuelve el foco al botón de origen', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await completarAlta(u);
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    await u.click(await screen.findByRole('button', { name: 'Listo' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Producto creado: Teclado mecánico.')).toBeTruthy();
    const [c] = llamadas(e, 'crearProducto');
    expect(typeof c?.entrada['operacionId']).toBe('string');
    expect(c?.entrada['producto']).toMatchObject({ id: 'teclado-mecanico', sku: 'TEC-1', precioUSD: { bo: 1500, ar: 1600 } });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Nuevo producto' })));
    expect(await screen.findByText('Teclado mecánico')).toBeTruthy();
  });

  it('un error del servidor va al campo que corresponde, con el foco, y el panel sigue abierto', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, en: unknown) => (n === 'crearProducto' ? Promise.reject(new ErrorApi('failed-precondition', 'El sku TEC-1 ya está en uso', { codigo: 'estado-invalido' })) : original(n as never, en as never))) as never);
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await completarAlta(u);
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    expect(await screen.findByText(/Ese SKU ya lo usa otro producto/)).toBeTruthy();
    expect(screen.getByLabelText(/^SKU/).getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^SKU/)));
    expect(screen.getByRole('dialog', { name: 'Nuevo producto' })).toBeTruthy();
  });

  it('un reintento tras un fallo de conexión usa el mismo operacionId', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api);
    const ids: unknown[] = [];
    let fallo = true;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, en: { operacionId?: unknown }) => {
      if (n === 'crearProducto') {
        ids.push(en.operacionId);
        if (fallo) {
          fallo = false;
          return Promise.reject(new ErrorApi('unavailable', 'sin red'));
        }
      }
      return original(n as never, en as never);
    }) as never);
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await completarAlta(u);
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    expect(await screen.findByText(/No hay conexión/)).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    await u.click(await screen.findByRole('button', { name: 'Listo' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(ids.length).toBe(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it('los precios se piden por cada mercado, con ayuda y la conversión del día', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await nuevoProducto(u);
    expect(within(d).getByText(/Obligatorio en cada mercado/)).toBeTruthy();
    await u.type(screen.getByLabelText(/^Bolivia \(USD\)/), '450');
    expect(d.querySelector('[data-prueba="precio-bo"]')?.textContent).toContain('Bs');
    expect(d.querySelector('[data-prueba="precio-ar"]')?.textContent).toContain('—');
  });
});

describe('edición', () => {
  it('vaciar marca, garantía, mínimo o costo advierte antes de guardar y envía null con un operacionId', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u, PARLANTE);
    await u.clear(within(d).getByLabelText('Marca'));
    await u.clear(within(d).getByLabelText(/^Garantía/));
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
    const aviso = await screen.findByRole('dialog', { name: '¿Guardar estos cambios?' });
    expect(within(aviso).getByText(/Se quitará del producto la marca y la garantía/)).toBeTruthy();
    expect(llamadas(e, 'actualizarProducto').length).toBe(0);
    // «Volver a editar» no guarda nada.
    await u.click(within(aviso).getByRole('button', { name: 'Volver a editar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '¿Guardar estos cambios?' })).toBeNull());
    expect(llamadas(e, 'actualizarProducto').length).toBe(0);
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
    await u.click(within(await screen.findByRole('dialog', { name: '¿Guardar estos cambios?' })).getByRole('button', { name: 'Sí, guardar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [c] = llamadas(e, 'actualizarProducto');
    expect(c?.entrada).toMatchObject({ productoId: 'parlante', cambios: { marca: null, garantiaMeses: null } });
    expect(typeof c?.entrada['operacionId']).toBe('string');
    const p = (await e.api.llamar('listarProductos', {})).find((x) => x.id === 'parlante');
    expect(p?.marca).toBeUndefined();
    expect(await screen.findByText(`Cambios guardados: ${PARLANTE}.`)).toBeTruthy();
  });

  it('desactivar solo advierte: dice qué pasa, que el stock no se pierde, y pide confirmar', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    await u.click(within(d).getByLabelText('Activo'));
    expect(within(d).getByText(/deja de venderse en caja y sale del sitio en la siguiente publicación/)).toBeTruthy();
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
    const aviso = await screen.findByRole('dialog', { name: '¿Guardar estos cambios?' });
    expect(aviso.textContent).toMatch(/deja de venderse en caja/);
    expect(aviso.textContent).toMatch(/sale del sitio en la siguiente publicación/);
    expect(aviso.textContent).toMatch(/El stock no se pierde \(hay 35 en total\)/);
    expect(llamadas(e, 'actualizarProducto').length).toBe(0);
    await u.click(within(aviso).getByRole('button', { name: 'Sí, guardar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(llamadas(e, 'actualizarProducto')[0]?.entrada).toMatchObject({ cambios: { activo: false } });
    expect((await e.api.llamar('listarProductos', {})).find((x) => x.id === 'cable-hdmi')?.stockTotal).toBe(35);
  });

  it('cambiar solo el precio llama a actualizarProducto con precioUSD, un operacionId y sin advertencia', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    await u.clear(within(d).getByLabelText(/^Bolivia \(USD\)/));
    await u.type(within(d).getByLabelText(/^Bolivia \(USD\)/), '10,50');
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(llamadas(e, 'cambiarPrecioUSD').length).toBe(0);
    const [c] = llamadas(e, 'actualizarProducto');
    expect(c?.entrada).toMatchObject({ productoId: 'cable-hdmi', cambios: { precioUSD: { bo: 1050, ar: 900 } } });
    expect(typeof c?.entrada['operacionId']).toBe('string');
  });

  it('datos y precio juntos van en UNA sola llamada con un solo operacionId', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    await u.clear(within(d).getByLabelText(/^Categoría/));
    await u.type(within(d).getByLabelText(/^Categoría/), 'cables');
    await u.clear(within(d).getByLabelText(/^Bolivia \(USD\)/));
    await u.type(within(d).getByLabelText(/^Bolivia \(USD\)/), '10,50');
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(llamadas(e, 'cambiarPrecioUSD').length).toBe(0);
    const todas = llamadas(e, 'actualizarProducto');
    expect(todas.length).toBe(1);
    expect(todas[0]?.entrada).toMatchObject({ cambios: { categoria: 'cables', precioUSD: { bo: 1050, ar: 900 } } });
    expect(typeof todas[0]?.entrada['operacionId']).toBe('string');
  });

  it('la casilla de número de serie sigue activa con stock, dice la restricción y muestra el rechazo del servidor junto a ella', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, en: unknown) => (n === 'actualizarProducto'
      ? Promise.reject(new ErrorApi('failed-precondition', 'No se puede cambiar si el producto se controla por número de serie: ya tiene movimientos de inventario.', { codigo: 'estado-invalido' }))
      : original(n as never, en as never))) as never);
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    const casilla = within(d).getByLabelText('Se controla por número de serie') as HTMLInputElement;
    expect(casilla.disabled).toBe(false);
    expect(within(d).getByText('No se puede cambiar si el producto ya tuvo movimientos.')).toBeTruthy();
    await u.click(casilla);
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
    const msg = await within(d).findByText('No se puede cambiar: el producto ya tuvo movimientos.');
    expect(msg.id).toBe('inv-con-serie-ayuda');
    expect(casilla.getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(casilla));
    expect(within(d).queryByRole('alert')).toBeNull();
  });

  it('sin cambios avisa y no llama al servidor (que rechaza un cambio vacío)', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('No hay cambios que guardar.')).toBeTruthy();
    expect(llamadas(e, 'actualizarProducto').length).toBe(0);
  });

  it('un valor inválido marca el campo y enfoca; no se envía nada', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    await u.clear(within(d).getByLabelText('Mínimo de existencias'));
    await u.type(within(d).getByLabelText('Mínimo de existencias'), '1,5');
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(document.activeElement).toBe(within(d).getByLabelText('Mínimo de existencias')));
    expect(within(d).getByText(/Indique un número entero desde 0/)).toBeTruthy();
    expect(llamadas(e, 'actualizarProducto').length).toBe(0);
  });

  it('guardia: con cambios, Cancelar pregunta antes de descartar; sin cambios cierra y devuelve el foco a la fila', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    await u.type(within(d).getByLabelText(/^Categoría/), '-y-mas');
    await u.click(within(d).getByRole('button', { name: 'Cancelar' }));
    const pregunta = await screen.findByRole('dialog', { name: '¿Salir sin guardar?' });
    await u.click(within(pregunta).getByRole('button', { name: 'Seguir editando' }));
    expect(screen.getByRole('dialog', { name: `Datos del producto: ${CABLE}` })).toBeTruthy();
    await u.click(within(d).getByRole('button', { name: 'Cancelar' }));
    await u.click(within(await screen.findByRole('dialog', { name: '¿Salir sin guardar?' })).getByRole('button', { name: 'Salir sin guardar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: `Datos del producto de ${CABLE}` })));
    // El borrador se descartó: al abrir otra vez, el campo vuelve a su valor.
    const otra = await editar(u);
    expect((within(otra).getByLabelText(/^Categoría/) as HTMLInputElement).value).toBe('accesorios');
  });

  it('Escape con cambios pregunta antes de descartar', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    await u.type(within(d).getByLabelText(/^Categoría/), 'x');
    await u.keyboard('{Escape}');
    expect(await screen.findByRole('dialog', { name: '¿Descartar los cambios?' })).toBeTruthy();
  });

  it('el borrador sobrevive al cambio de pestaña dentro del panel', async () => {
    const e = crearEntorno('adm');
    const pantalla = (sub: string): ReturnType<Entorno['envolver']> => e.envolver(h(ProveedorGuardia, null, h(PantallaInventario, { sub })));
    const { rerender } = render(pantalla('productos'));
    const u = userEvent.setup();
    const d = await editar(u);
    await u.type(within(d).getByLabelText(/^Categoría/), '-nueva');
    rerender(pantalla('ingreso'));
    await screen.findByRole('heading', { name: 'Ingreso de mercadería' });
    rerender(pantalla('productos'));
    const otra = await editar(u);
    expect((within(otra).getByLabelText(/^Categoría/) as HTMLInputElement).value).toBe('accesorios-nueva');
  });

  it('el supervisor consulta los datos pero no ve «Guardar» ni el costo', async () => {
    const e = crearEntorno('sup' as Rol);
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    expect(within(d).getByText(/Solo el administrador edita/)).toBeTruthy();
    expect(within(d).queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
    expect(within(d).queryByText(/Costo y margen/)).toBeNull();
    expect(within(d).getAllByRole('button', { name: 'Cerrar' }).length).toBe(2);
  });
});

const UN_MERCADO: VistaComercial = {
  mercados: [{ id: 'PE', nombre: 'Perú', monedaVenta: 'PEN', monedaBase: 'PEN', tieneTipoCambio: false }],
  monedasCaja: ['PEN'],
  monedaCosto: 'PEN',
};
const REDONDEO_PE = { PEN: { tipo: 'decimales', decimales: 2, modo: 'cercano' } } as const;

describe('comercio de un solo mercado y una sola moneda', () => {
  it('pide un solo precio sin nombre de mercado y rotula el costo con su moneda', async () => {
    const e = crearEntorno('adm', undefined, { comercial: UN_MERCADO, redondeo: REDONDEO_PE });
    ver(e);
    const u = userEvent.setup();
    const d = await nuevoProducto(u);
    expect(within(d).getByLabelText(/^Precio base \(PEN\)/)).toBeTruthy();
    expect(within(d).queryByLabelText(/Bolivia/)).toBeNull();
    expect(within(d).getByText('Precio base en PEN')).toBeTruthy();
    expect(within(d).getByLabelText(/^Costo \(PEN\)/)).toBeTruthy();
    expect(within(d).getByText('Margen')).toBeTruthy();
    expect(within(d).queryByText(/Margen Perú/)).toBeNull();
    await u.type(within(d).getByLabelText(/^Precio base/), '12,5');
    await waitFor(() => expect(d.querySelector('[data-prueba="precio-pe"]')?.textContent).toContain('PEN 12,50'));
  });

  it('crea el producto con la clave del mercado declarado y sin otras', async () => {
    const e = crearEntorno('adm', undefined, { comercial: UN_MERCADO, redondeo: REDONDEO_PE });
    ver(e);
    const u = userEvent.setup();
    const d = await nuevoProducto(u);
    await u.type(screen.getByLabelText(/^Nombre/), 'Lápiz');
    await u.type(screen.getByLabelText(/^Categoría/), 'utiles');
    await u.type(screen.getByLabelText(/^SKU/), 'LAP-1');
    await u.type(screen.getByLabelText(/^Precio base/), '2,50');
    await u.click(within(d).getByRole('button', { name: 'Crear producto' }));
    await waitFor(() => expect(llamadas(e, 'crearProducto').length).toBe(1));
    expect(llamadas(e, 'crearProducto')[0]?.entrada['producto']).toMatchObject({ id: 'lapiz', precioUSD: { pe: 250 } });
  });

  it('un no administrador no ve costo ni moneda de costo inventada', async () => {
    const e = crearEntorno('sup', undefined, { comercial: { mercados: UN_MERCADO.mercados, monedasCaja: ['PEN'] }, redondeo: REDONDEO_PE });
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    expect(within(d).queryByText(/Costo y margen/)).toBeNull();
    expect(within(d).queryByLabelText(/^Costo/)).toBeNull();
  });
});

describe('D21: sin regla de redondeo no se muestra precio calculado', () => {
  it('en vez del precio dice que falta la regla del comercio', async () => {
    const e = crearEntorno('adm', undefined, { comercial: UN_MERCADO, redondeo: {} });
    ver(e);
    const u = userEvent.setup();
    const d = await nuevoProducto(u);
    await u.type(within(d).getByLabelText(/^Precio base/), '12,5');
    await waitFor(() => expect(d.querySelector('[data-prueba="precio-pe"]')?.textContent).toContain('Sin regla de redondeo'));
    expect(d.querySelector('[data-prueba="precio-pe"]')?.textContent).not.toMatch(/\d,\d\d/);
    expect(reglasDeclaradasActuales()).toEqual({});
    restablecerRedondeo();
  });
});

describe('marca «sin precio»', () => {
  it('se ve en la ficha del producto y deja editar sin exigir ese precio', async () => {
    const e = crearEntorno('adm');
    // Producto de referencia al que se le quitó el precio de un mercado declarado (clave ausente).
    const productos = e.api.estado.productos as unknown as Map<string, { precioUSD: Record<string, number> }>;
    delete (productos.get('cable-hdmi') as { precioUSD: Record<string, number> }).precioUSD['ar'];
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    expect(d.querySelector('[data-prueba="sin-precio-ar"]')?.textContent).toContain('Sin precio en Argentina');
    expect(d.querySelector('[data-prueba="sin-precio-bo"]')).toBeNull();
    await u.clear(within(d).getByLabelText(/^Categoría/));
    await u.type(within(d).getByLabelText(/^Categoría/), 'cables');
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(llamadas(e, 'actualizarProducto').length).toBe(1));
    expect(llamadas(e, 'actualizarProducto')[0]?.entrada['cambios']).toEqual({ categoria: 'cables' });
  });
});

describe('el doble exige los precios como el servidor', () => {
  const alta = (precioUSD: Record<string, number>): Promise<unknown> =>
    crearEntorno('adm').api.llamar('crearProducto', { operacionId: 'op-alta-1', producto: { id: 'lapiz-2', nombre: 'Lápiz', categoria: 'papeleria', sku: 'LAP-2', precioUSD } as never });
  const editarPrecios = (precioUSD: Record<string, number>): Promise<unknown> =>
    crearEntorno('adm').api.llamar('actualizarProducto', { operacionId: 'op-edi-1', productoId: 'cable-hdmi', cambios: { precioUSD } as never });

  it('rechaza quitar u omitir un precio existente al editar', async () => {
    await expect(editarPrecios({ bo: 1000 })).rejects.toThrow('No se puede quitar el precio de AR');
  });

  it('rechaza un mercado no declarado al editar', async () => {
    await expect(editarPrecios({ bo: 1000, ar: 900, xx: 5 })).rejects.toThrow('Mercado desconocido en el precio: xx');
  });

  it('el alta exige precio en todos los mercados declarados', async () => {
    await expect(alta({ bo: 1000 })).rejects.toThrow('Falta el precio del mercado AR');
    await expect(alta({ bo: 1000, ar: 900 })).resolves.toBeTruthy();
  });

  it('acepta editar con todos los precios', async () => {
    await expect(editarPrecios({ bo: 1000, ar: 900 })).resolves.toBeTruthy();
  });
});

describe('configuración comercial con error', () => {
  it('muestra el error de carga arriba de la tabla en vez de no abrir nada', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, en: unknown) => (n === 'configuracionComercial' ? Promise.reject(new ErrorApi('unavailable', 'sin conexión')) : original(n as never, en as never))) as never);
    ver(e);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: `Datos del producto de ${CABLE}` }));
    expect((await screen.findByText(/No se pudo leer la configuración comercial/)).textContent).toContain('configuración comercial');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('aviso «Publicar el sitio» al guardar un producto activo', () => {
  const AVISO = /Para que aparezca en el sitio, toque «Publicar el sitio»/;
  const aviso = async (): Promise<HTMLElement> => waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-prueba="aviso-publicar-sitio"]');
    if (el === null) throw new Error('sin aviso');
    return el;
  });
  const guardarEdicion = async (u: ReturnType<typeof userEvent.setup>, d: HTMLElement): Promise<void> => {
    await u.click(within(d).getByRole('button', { name: 'Guardar cambios' }));
  };
  const desactivar = async (u: ReturnType<typeof userEvent.setup>): Promise<void> => {
    const d = await editar(u);
    await u.click(within(d).getByLabelText('Activo'));
    await guardarEdicion(u, d);
    await u.click(within(await screen.findByRole('dialog', { name: '¿Guardar estos cambios?' })).getByRole('button', { name: 'Sí, guardar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };

  it('crear un producto activo avisa con el camino por Fichas y enlace a Fichas, y «Listo» cierra', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await completarAlta(u);
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    const el = await aviso();
    expect(el.textContent).toBe('Para que aparezca en el sitio, ábralo en Catálogo › Fichas, márquelo «Visible en el sitio» y toque «Publicar el sitio».');
    expect(within(el).getByRole('link', { name: 'Catálogo › Fichas' }).getAttribute('href')).toBe('#/catalogo/fichas');
    expect(screen.getByRole('dialog')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Listo' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('el foco pasa a «Listo» y Enter cierra el panel', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await completarAlta(u);
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    const listo = await screen.findByRole('button', { name: 'Listo' });
    await waitFor(() => expect(document.activeElement).toBe(listo));
    expect(listo.getAttribute('aria-describedby')).toBe('inv-aviso-sitio');
    await u.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('Escape cierra el panel con el aviso', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await completarAlta(u);
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Listo' })));
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('sin acceso a la pantalla de catálogo muestra el texto sin enlace', async () => {
    const e = crearEntorno('adm');
    e.modulos = (e.modulos ?? []).filter((m) => m !== 'consola');
    ver(e);
    const u = userEvent.setup();
    await nuevoProducto(u);
    await completarAlta(u);
    await u.click(screen.getByRole('button', { name: 'Crear producto' }));
    const el = await aviso();
    expect(el.textContent).toMatch(/ábralo en Catálogo › Fichas/);
    expect(within(el).queryByRole('link')).toBeNull();
  });
  it('reactivar un producto inactivo avisa con enlace al Tablero', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await desactivar(u);
    const d = await editar(u);
    await u.click(within(d).getByLabelText('Activo'));
    await guardarEdicion(u, d);
    const el = await aviso();
    expect(el.textContent).toBe('Para que aparezca en el sitio, toque «Publicar el sitio» en Catálogo y sitio, pestaña Tablero.');
    expect(within(el).getByRole('link', { name: /pestaña Tablero/ }).getAttribute('href')).toBe('#/catalogo/tablero');
  });
  it('editar un producto activo que sigue activo no avisa', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const d = await editar(u);
    await u.clear(within(d).getByLabelText(/^Bolivia \(USD\)/));
    await u.type(within(d).getByLabelText(/^Bolivia \(USD\)/), '10,50');
    await guardarEdicion(u, d);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(AVISO)).toBeNull();
  });
  it('desactivar un producto no avisa', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await desactivar(u);
    expect(screen.queryByText(AVISO)).toBeNull();
  });
});
