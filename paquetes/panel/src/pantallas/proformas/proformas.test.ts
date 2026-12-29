// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import { ErrorApi } from '../../api/errores.js';
import type { MonedaProforma, PedidoProforma, Rol } from '../../api/tipos.js';
import { estadoProformaDoble } from '../../doble/proformas/proformas.js';
import { menuPara, puedeVer } from '../../util/menu.js';
import { PantallaConfiguracion } from '../configuracion.js';
import { PestanaCuentasCobro } from './cuentas.js';
import { PantallaProformas } from './proformas.js';

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Usuario = ReturnType<typeof userEvent.setup>;

function montar(rol: Rol = 'sup', sub = ''): { e: Entorno; u: Usuario } {
  const e = crearEntorno(rol);
  render(e.envolver(h(PantallaProformas, { sub })));
  return { e, u: userEvent.setup() };
}

/** Registra las llamadas y deja cambiar el resultado de una operación. */
function espiar(e: Entorno, cambiar: Record<string, (entrada: unknown, seguir: () => Promise<unknown>) => Promise<unknown>> = {}): { nombre: string; entrada: unknown }[] {
  const llamadas: { nombre: string; entrada: unknown }[] = [];
  const original = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
  vi.spyOn(e.api, 'llamar').mockImplementation(((nombre: string, entrada: unknown) => {
    llamadas.push({ nombre, entrada });
    const seguir = (): Promise<unknown> => original(nombre, entrada);
    return cambiar[nombre]?.(entrada, seguir) ?? seguir();
  }) as never);
  return llamadas;
}

const emisiones = (l: readonly { nombre: string; entrada: unknown }[]): PedidoProforma[] => l.filter((x) => x.nombre === 'emitirProforma').map((x) => x.entrada as PedidoProforma);

async function agregar(u: Usuario, texto = 'Cable'): Promise<void> {
  await u.type(await screen.findByRole('combobox', { name: 'Buscar producto para agregar' }), texto);
  await u.keyboard('{Enter}');
}

async function completar(u: Usuario): Promise<void> {
  await agregar(u);
  await u.type(screen.getByLabelText(/Nombre del cliente/), 'Cliente de prueba');
  const nombre = screen.getByLabelText(/Nombre del ejecutivo/);
  await u.clear(nombre);
  await u.type(nombre, 'Ejecutiva de prueba');
}

const boton = (): HTMLButtonElement => screen.getByRole('button', { name: 'Emitir cotización' }) as HTMLButtonElement;
const listoParaEmitir = (): Promise<void> => waitFor(() => expect(boton().getAttribute('aria-disabled')).toBeNull());

/** Cotización emitida directamente contra el doble (para el histórico). */
async function emitir(e: Entorno, cliente: string, moneda: MonedaProforma = 'BOB'): Promise<void> {
  const lineas = [{ productoId: 'cable-hdmi', cantidad: 1 }];
  const { total } = await e.api.llamar('calcularProforma', { moneda, lineas });
  await e.api.llamar('emitirProforma', {
    requestId: uuid(), moneda, lineas, totalVisto: total, validezDias: 7,
    cuentaId: moneda === 'BOB' ? 'cuenta-bob' : 'cuenta-ars', cliente: { nombre: cliente }, ejecutivo: { nombre: 'Ejecutiva de prueba' },
  });
}

describe('nueva cotización', () => {
  it('calcula con los importes del servidor, emite y muestra el detalle con el PDF', async () => {
    const { e, u } = montar();
    const llamadas = espiar(e);
    expect(await screen.findByText('Una cotización no aparta productos ni descuenta existencias.')).toBeTruthy();
    await completar(u);
    const cantidad = screen.getByLabelText('Cantidad de Cable HDMI 2 m');
    await u.clear(cantidad);
    await u.type(cantidad, '3');
    expect(await screen.findByText('Total: Bs 167,04')).toBeTruthy();
    await listoParaEmitir();
    await u.click(boton());
    expect(await screen.findByRole('heading', { name: 'Cotización N.º 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Descargar PDF' })).toBeTruthy();
    expect(screen.getByText('Titular de Ejemplo · Banco Ficticio · 000-0001111')).toBeTruthy();
    const [pedido] = emisiones(llamadas);
    expect(pedido).toMatchObject({ moneda: 'BOB', validezDias: 7, cuentaId: 'cuenta-bob', lineas: [{ productoId: 'cable-hdmi', cantidad: 3, unidad: 'Unidad' }] });
    expect(pedido?.ejecutivo.correo).toBe('sup@ejemplo.test');
    // Nada vacío viaja al servidor, y el navegador solo recuerda nombre y celular del ejecutivo.
    expect(Object.keys(pedido ?? {})).not.toContain('entrega');
    const guardado = Object.entries(localStorage).map(([k, v]) => `${k}=${String(v)}`).join(' ');
    expect(guardado).toContain('Ejecutiva de prueba');
    expect(guardado).not.toMatch(/Cliente de prueba|Banco Ficticio|000-0001111/);
  });

  it('la cuenta se elige por titular, banco y terminación del número', async () => {
    montar();
    expect(await screen.findByRole('option', { name: 'Titular de Ejemplo · Banco Ficticio · Bolivianos · terminada en 1111' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /2222/ })).toBeNull();
  });

  it('no deja emitir más unidades que las que hay entre todos los almacenes, y nombra el producto', async () => {
    const { e, u } = montar();
    const p = e.api.estado.productos.get('cable-hdmi');
    if (p) p.existencias = { tienda: 0, 'deposito-1': 2, 'deposito-2': 0 };
    await completar(u);
    await listoParaEmitir();
    const cantidad = screen.getByLabelText('Cantidad de Cable HDMI 2 m');
    await u.clear(cantidad);
    await u.type(cantidad, '3');
    expect(await screen.findByText('No hay existencias suficientes de «Cable HDMI 2 m» para cotizar esa cantidad')).toBeTruthy();
    expect(boton().getAttribute('aria-disabled')).toBe('true');
    await u.clear(cantidad);
    await u.type(cantidad, '2');
    await listoParaEmitir();
  });

  it('un producto que no controla existencias se cotiza sin límite', async () => {
    const { e, u } = montar();
    const p = e.api.estado.productos.get('cable-hdmi');
    if (p) {
      p.existencias = { tienda: 0, 'deposito-1': 0, 'deposito-2': 0 };
      delete (p as { stockTotal?: number }).stockTotal;
    }
    await agregar(u);
    expect(await screen.findByText('Total: Bs 55,68')).toBeTruthy();
  });

  it('se agregan y se quitan productos', async () => {
    const { u } = montar();
    await agregar(u);
    expect(await screen.findByText('Total: Bs 55,68')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Quitar Cable HDMI 2 m' }));
    expect(screen.getByText('Todavía no agregó productos.')).toBeTruthy();
    expect(boton().getAttribute('aria-disabled')).toBe('true');
  });

  it('un reintento conserva el identificador; si cambia el contenido, usa otro', async () => {
    const { e, u } = montar();
    let fallos = 2;
    const llamadas = espiar(e, {
      emitirProforma: (_x, seguir) => (fallos-- > 0 ? Promise.reject(new ErrorApi('unavailable', 'sin red')) : seguir()),
    });
    await completar(u);
    await listoParaEmitir();
    await u.click(boton());
    await waitFor(() => expect(emisiones(llamadas)).toHaveLength(1));
    await listoParaEmitir();
    await u.click(boton());
    await waitFor(() => expect(emisiones(llamadas)).toHaveLength(2));
    await u.type(screen.getByLabelText('Lugar de entrega'), 'Oficina');
    await listoParaEmitir();
    await u.click(boton());
    await screen.findByRole('heading', { name: 'Cotización N.º 1' });
    const [a, b, c] = emisiones(llamadas);
    expect(b?.requestId).toBe(a?.requestId);
    expect(c?.requestId).not.toBe(a?.requestId);
  });

  it('si el precio cambió con el formulario abierto, no emite, muestra el total nuevo y deja emitir de nuevo', async () => {
    const { e, u } = montar();
    await completar(u);
    await listoParaEmitir();
    const antes = screen.getByText(/^Total: /).textContent;
    const p = e.api.estado.productos.get('cable-hdmi');
    if (p === undefined) throw new Error('falta el producto');
    e.api.estado.productos.set('cable-hdmi', { ...p, precioUSD: Object.fromEntries(Object.entries(p.precioUSD).map(([k, v]) => [k, (v as number) * 2])) } as typeof p);
    await u.click(boton());
    expect((await screen.findAllByText(/Los importes cambiaron/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: /^Cotización N/ })).toBeNull();
    await waitFor(() => expect(screen.getByText(/^Total: /).textContent).not.toBe(antes));
    await listoParaEmitir();
    await u.click(boton());
    await screen.findByRole('heading', { name: 'Cotización N.º 1' });
  });

  it('un doble clic no emite dos veces', async () => {
    const { e, u } = montar();
    const llamadas = espiar(e, { emitirProforma: (_x, seguir) => new Promise((r) => setTimeout(r, 100)).then(seguir) });
    await completar(u);
    await listoParaEmitir();
    await u.dblClick(boton());
    await screen.findByRole('heading', { name: 'Cotización N.º 1' });
    expect(emisiones(llamadas)).toHaveLength(1);
    expect(estadoProformaDoble(e.api.estado).emitidas.size).toBe(1);
  });

  it('muestra el máximo de descuento del rol y no deja pasarlo', async () => {
    const e = crearEntorno('sup');
    e.api.estado.configPos = { ...e.api.estado.configPos, topesDescuentoBp: { caj: 500, sup: 1000, adm: 10000 } };
    render(e.envolver(h(PantallaProformas, { sub: '' })));
    const u = userEvent.setup();
    await completar(u);
    expect(screen.getByText('Máximo para su rol: 10 %.')).toBeTruthy();
    await u.selectOptions(screen.getByLabelText('Descuento'), 'porcentaje');
    await u.type(screen.getByLabelText('Porcentaje de descuento'), '15');
    expect(screen.getByText('Error: El máximo para su rol es 10 %.')).toBeTruthy();
    expect(boton().getAttribute('aria-disabled')).toBe('true');
    // Por monto lo decide el servidor, que conoce el subtotal.
    await u.selectOptions(screen.getByLabelText('Descuento'), 'monto');
    await u.type(screen.getByLabelText('Monto de descuento (BOB)'), '50');
    expect(await screen.findByText(/El descuento supera el máximo permitido para su rol \(10 %\)/)).toBeTruthy();
    expect(boton().getAttribute('aria-disabled')).toBe('true');
  });

  it('mientras recalcula no se puede emitir y una respuesta vieja se descarta', async () => {
    const { e, u } = montar();
    const sueltas: (() => void)[] = [];
    let retener = false;
    espiar(e, { calcularProforma: (_x, seguir) => (retener ? seguir() : new Promise((r) => sueltas.push(() => r(seguir())))) });
    await completar(u);
    expect(screen.getByText('Calculando los importes…')).toBeTruthy();
    expect(boton().getAttribute('aria-disabled')).toBe('true');
    await waitFor(() => expect(sueltas).toHaveLength(1));
    retener = true;
    const cantidad = screen.getByLabelText('Cantidad de Cable HDMI 2 m');
    await u.clear(cantidad);
    await u.type(cantidad, '2');
    expect(await screen.findByText('Total: Bs 111,36')).toBeTruthy();
    sueltas[0]?.();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText('Total: Bs 111,36')).toBeTruthy();
    expect(screen.queryByText('Total: Bs 55,68')).toBeNull();
  });

  it('un problema de precio nombra el producto y bloquea la emisión', async () => {
    const { e, u } = montar();
    const p = e.api.estado.productos.get('cable-hdmi');
    if (p) p.precioUSD = { bo: 0, ar: 0 };
    await completar(u);
    expect(await screen.findByText(/El producto «Cable HDMI 2 m» no tiene precio en Bolivia/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Volver a calcular' })).toBeTruthy();
    expect(boton().getAttribute('aria-disabled')).toBe('true');
  });

  it('al cambiar de moneda cambian los importes y las cuentas', async () => {
    const { u } = montar();
    await completar(u);
    expect(await screen.findByText('Total: Bs 55,68')).toBeTruthy();
    await u.type(screen.getByLabelText('Envío (BOB, opcional)'), '10');
    await u.selectOptions(screen.getByLabelText('Moneda de la cotización'), 'Pesos argentinos');
    expect(await screen.findByText('Total: ARS 9.000,00')).toBeTruthy();
    expect((screen.getByLabelText('Envío (ARS, opcional)') as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('option', { name: /terminada en 2222/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /terminada en 1111/ })).toBeNull();
  });

  it('sin cuentas, el administrador recibe el enlace a Configuración', async () => {
    const e = crearEntorno('adm');
    estadoProformaDoble(e.api.estado).cuentas = [];
    render(e.envolver(h(PantallaProformas, { sub: '' })));
    const enlace = await screen.findByRole('link', { name: 'Cargar una cuenta en Configuración' });
    expect(enlace.getAttribute('href')).toBe('#/configuracion/cobro');
  });

  it('sin cuentas, el supervisor lee que se la pida al administrador', async () => {
    const e = crearEntorno('sup');
    estadoProformaDoble(e.api.estado).cuentas = [];
    render(e.envolver(h(PantallaProformas, { sub: '' })));
    expect(await screen.findByText('Pida al administrador que la cargue en Configuración.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Configuración/ })).toBeNull();
  });
});

describe('dólares y precio del administrador', () => {
  const elegirDolares = async (u: Usuario, pais: string): Promise<void> => { await u.selectOptions(await screen.findByLabelText('Moneda de la cotización'), `Dólares (${pais})`); };

  it('en dólares usa el precio del país elegido y ofrece cuentas en dólares o en la moneda del país', async () => {
    const e = crearEntorno('sup');
    estadoProformaDoble(e.api.estado).cuentas.push({ id: 'cuenta-usd', titular: 'Titular Dólar', banco: 'Banco Ficticio', numero: '000-3333', moneda: 'USD', activa: true });
    const p = e.api.estado.productos.get('cable-hdmi');
    if (p) p.precioUSD = { bo: 1050, ar: 1275 };
    const llamadas = espiar(e);
    render(e.envolver(h(PantallaProformas, { sub: '' })));
    const u = userEvent.setup();
    await elegirDolares(u, 'Bolivia');
    await completar(u);
    expect(await screen.findByText('Total: USD 10,50')).toBeTruthy();
    expect(screen.getByRole('option', { name: /Dólares · terminada en 3333/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Bolivianos · terminada en 1111/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /terminada en 2222/ })).toBeNull();
    await elegirDolares(u, 'Argentina');
    expect(await screen.findByText('Total: USD 12,75')).toBeTruthy();
    expect(screen.queryByRole('option', { name: /terminada en 1111/ })).toBeNull();
    await u.selectOptions(screen.getByLabelText('Cuenta de cobro'), 'cuenta-ars');
    await listoParaEmitir();
    await u.click(boton());
    await screen.findByRole('heading', { name: 'Cotización N.º 1' });
    expect(emisiones(llamadas)[0]).toMatchObject({ moneda: 'USD', mercado: 'AR', cuentaId: 'cuenta-ars' });
    expect(await screen.findByText('Dólares (Argentina)')).toBeTruthy();
    expect(screen.getByText(/Cuenta en pesos argentinos/)).toBeTruthy();
  });

  it('el administrador cambia el precio de un producto, ve el de lista y vuelve a él al borrarlo', async () => {
    const { e, u } = montar('adm');
    const llamadas = espiar(e);
    await completar(u);
    expect(await screen.findByText('Total: Bs 55,68')).toBeTruthy();
    const precio = screen.getByLabelText('Otro precio para Cable HDMI 2 m (BOB, opcional)');
    await u.type(precio, '0');
    expect(screen.getByText('Error: Escriba un monto mayor que cero.')).toBeTruthy();
    expect(boton().getAttribute('aria-disabled')).toBe('true');
    await u.clear(precio);
    await u.type(precio, '40,5');
    expect(await screen.findByText('Total: Bs 40,50')).toBeTruthy();
    expect(screen.getByText(/Precio cambiado por el administrador · Lista: Bs 55,68/)).toBeTruthy();
    await u.clear(precio);
    expect(await screen.findByText('Total: Bs 55,68')).toBeTruthy();
    await u.type(precio, '60');
    expect(await screen.findByText('Total: Bs 60,00')).toBeTruthy();
    await listoParaEmitir();
    await u.click(boton());
    await screen.findByRole('heading', { name: 'Cotización N.º 1' });
    expect(emisiones(llamadas)[0]?.lineas).toEqual([{ productoId: 'cable-hdmi', cantidad: 1, unidad: 'Unidad', precioUnitario: 6000 }]);
    expect(screen.getByText('Precio cambiado por el administrador · Lista: Bs 55,68')).toBeTruthy();
  });

  it('al cambiar de moneda se borra el precio escrito', async () => {
    const { u } = montar('adm');
    await completar(u);
    await u.type(screen.getByLabelText('Otro precio para Cable HDMI 2 m (BOB, opcional)'), '40');
    await elegirDolares(u, 'Bolivia');
    expect((screen.getByLabelText('Otro precio para Cable HDMI 2 m (USD, opcional)') as HTMLInputElement).value).toBe('');
  });

  it('el supervisor no ve el cuadro de precio y el servidor lo rechaza si lo manda', async () => {
    const { e, u } = montar('sup');
    await completar(u);
    expect(await screen.findByText('Total: Bs 55,68')).toBeTruthy();
    expect(screen.queryByLabelText(/Otro precio/)).toBeNull();
    await expect(e.api.llamar('calcularProforma', { moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1, precioUnitario: 100 }] })).rejects.toMatchObject({ codigoHttps: 'permission-denied' });
  });
});

describe('histórico', () => {
  it('filtra por cliente y por número, abre el detalle y descarga o abre el PDF', async () => {
    const e = crearEntorno('sup');
    await emitir(e, 'Ana Pérez');
    await emitir(e, 'Bruno Rojas');
    const llamadas = espiar(e);
    render(e.envolver(h(PantallaProformas, { sub: 'historico' })));
    const u = userEvent.setup();
    expect(await screen.findByRole('button', { name: 'Ver cotización 2' })).toBeTruthy();
    await u.type(screen.getByLabelText('Cliente'), 'perez');
    await u.click(screen.getByRole('button', { name: 'Buscar' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Ver cotización 2' })).toBeNull());
    await u.click(screen.getByRole('button', { name: 'Ver cotización 1' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Cotización N.º 1' });

    const creadas = vi.fn(() => 'blob:ejemplo');
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: creadas, revokeObjectURL: vi.fn() }));
    const descargas: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { descargas.push(this.download); });
    await u.click(await within(dialogo).findByRole('button', { name: 'Descargar PDF' }));
    await waitFor(() => expect(descargas).toEqual(['cotizacion-1.pdf']));
    const ventana = { opener: {} as unknown, location: { href: '' }, close: vi.fn() };
    vi.stubGlobal('open', vi.fn(() => ventana));
    await u.click(within(dialogo).getByRole('button', { name: 'Ver PDF' }));
    await waitFor(() => expect(ventana.location.href).toBe('blob:ejemplo'));
    expect(ventana.opener).toBeNull();

    await u.keyboard('{Escape}');
    await u.clear(screen.getByLabelText('Cliente'));
    await u.type(screen.getByLabelText('Número de cotización'), '2');
    await u.click(screen.getByRole('button', { name: 'Buscar' }));
    expect(await screen.findByRole('button', { name: 'Ver cotización 2' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ver cotización 1' })).toBeNull();
    expect(llamadas.filter((x) => x.nombre === 'proformas').at(-1)?.entrada).toEqual({ numero: 2 });
  });

  it('marca las vencidas', async () => {
    const e = crearEntorno('sup');
    await emitir(e, 'Ana Pérez');
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2027, 0, 1));
    render(e.envolver(h(PantallaProformas, { sub: 'historico' })));
    expect(await screen.findByText(/· Vencida/)).toBeTruthy();
  });

  it('si una búsqueda falla, «Cargar más» sigue con el filtro de la lista que se ve', async () => {
    const e = crearEntorno('sup');
    for (let i = 0; i < 51; i++) await emitir(e, `Cliente ${String(i)}`);
    const llamadas = espiar(e, { proformas: (x, seguir) => ((x as { cliente?: string }).cliente !== undefined ? Promise.reject(new ErrorApi('unavailable', 'sin red')) : seguir()) });
    render(e.envolver(h(PantallaProformas, { sub: 'historico' })));
    const u = userEvent.setup();
    await screen.findByRole('button', { name: 'Cargar más' });
    await u.type(screen.getByLabelText('Cliente'), 'nadie');
    await u.click(screen.getByRole('button', { name: 'Buscar' }));
    await waitFor(() => expect(llamadas.at(-1)?.entrada).toEqual({ cliente: 'nadie' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cargar más' }).getAttribute('aria-disabled')).toBeNull());
    await u.click(screen.getByRole('button', { name: 'Cargar más' }));
    await waitFor(() => expect(llamadas.at(-1)?.entrada).toEqual({ antesDe: 2 }));
  });

  it('«Cargar más» pide las siguientes desde el último número', async () => {
    const e = crearEntorno('sup');
    for (let i = 0; i < 51; i++) await emitir(e, `Cliente ${String(i)}`);
    const llamadas = espiar(e);
    render(e.envolver(h(PantallaProformas, { sub: 'historico' })));
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Cargar más' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull());
    expect(llamadas.filter((x) => x.nombre === 'proformas').at(-1)?.entrada).toEqual({ antesDe: 2 });
    expect(screen.getByText('1–25 de 51')).toBeTruthy();
  });
});

describe('cuentas de cobro', () => {
  it('alta, edición, desactivación y baja con confirmación', async () => {
    const e = crearEntorno('adm');
    estadoProformaDoble(e.api.estado).cuentas = [];
    render(e.envolver(h(PestanaCuentasCobro, {})));
    const u = userEvent.setup();
    const cuentas = (): unknown[] => estadoProformaDoble(e.api.estado).cuentas;
    expect(screen.getByText(/No están conectadas con el QR de cobro de NovuChat/)).toBeTruthy();
    const nuevo = await screen.findByRole('button', { name: 'Agregar cuenta' });
    await waitFor(() => expect(nuevo.getAttribute('aria-disabled')).toBeNull());
    await u.click(nuevo);
    await u.type(screen.getByLabelText(/Nombre del titular/), 'Titular Ficticio');
    await u.type(screen.getByLabelText(/^Banco/), 'Banco de Ensayo');
    await u.type(screen.getByLabelText(/Número de cuenta o alias/), '999-3333');
    await u.click(screen.getByRole('button', { name: 'Guardar cuenta' }));
    await waitFor(() => expect(cuentas()).toMatchObject([{ titular: 'Titular Ficticio', banco: 'Banco de Ensayo', numero: '999-3333', moneda: 'BOB', activa: true }]));
    await u.click(await screen.findByRole('button', { name: 'Desactivar la cuenta de Banco de Ensayo terminada en 3333' }));
    await waitFor(() => expect(cuentas()).toMatchObject([{ activa: false }]));
    await u.click(await screen.findByRole('button', { name: 'Quitar' }));
    expect(cuentas()).toHaveLength(1);
    await u.click(screen.getByRole('button', { name: 'Sí, quitar' }));
    await waitFor(() => expect(cuentas()).toEqual([]));
    expect(localStorage.length).toBe(0);
  });

  it('si otro administrador cambió la cuenta con el diálogo abierto, no revierte su cambio y muestra la lista nueva', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(PestanaCuentasCobro, {})));
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Editar la cuenta de Banco Ficticio terminada en 1111' }));
    const vista = await e.api.llamar('leerCuentasCobro', {});
    await e.api.llamar('guardarCuentasCobro', { version: vista.version, cuentas: vista.cuentas.map((c) => (c.id === 'cuenta-bob' ? { ...c, numero: '000-7777' } : c)) });
    await u.type(screen.getByLabelText(/^Banco/), ' editado');
    await u.click(screen.getByRole('button', { name: 'Guardar cuenta' }));
    expect((await screen.findAllByText(/Otra persona cambió las cuentas de cobro/)).length).toBeGreaterThan(0);
    expect(estadoProformaDoble(e.api.estado).cuentas.find((c) => c.id === 'cuenta-bob')).toMatchObject({ numero: '000-7777', banco: 'Banco Ficticio' });
    expect((await screen.findAllByText('000-7777')).length).toBeGreaterThan(0);
  });

  it('la pestaña de Configuración existe solo si el compositor la aporta', async () => {
    const e = crearEntorno('adm');
    const { rerender } = render(e.envolver(h(PantallaConfiguracion, { sub: 'cobro' })));
    expect(screen.queryByRole('link', { name: 'Cuentas de cobro' })).toBeNull();
    rerender(e.envolver(h(PantallaConfiguracion, { sub: 'cobro', cuentasCobro: PestanaCuentasCobro })));
    expect(screen.getByRole('link', { name: 'Cuentas de cobro' }).getAttribute('aria-current')).toBe('page');
    expect(await screen.findByRole('heading', { name: 'Cuentas de cobro' })).toBeTruthy();
  });

  it('solo el administrador las lee y las guarda', async () => {
    for (const rol of ['sup', 'caj'] as const) {
      const e = crearEntorno(rol);
      await expect(e.api.llamar('leerCuentasCobro', {})).rejects.toMatchObject({ codigoHttps: 'permission-denied' });
      await expect(e.api.llamar('guardarCuentasCobro', { cuentas: [], version: 0 })).rejects.toMatchObject({ codigoHttps: 'permission-denied' });
    }
  });
});

describe('el vendedor', () => {
  const TODOS = ['inventarios', 'pos', 'recibos', 'proformas'] as const;
  it('no ve las cotizaciones ni puede pedir nada de ellas', async () => {
    expect(menuPara('caj', TODOS).map((i) => i.titulo)).toEqual(['Venta', 'Mis recibos', 'Manual']);
    expect(puedeVer('caj', 'proformas', TODOS)).toBe(false);
    const e = crearEntorno('caj');
    for (const p of [e.api.llamar('opcionesProforma', {}), e.api.llamar('proformas', {}), e.api.llamar('proforma', { proformaId: 'x' }), e.api.llamar('pdfProforma', { proformaId: 'x' })]) {
      await expect(p).rejects.toMatchObject({ codigoHttps: 'permission-denied' });
    }
  });
  it('sin caja o sin inventario, las cotizaciones no quedan encendidas', async () => {
    const e = crearEntorno('adm');
    expect(await e.api.llamar('modulosActivos', {})).toContain('proformas');
    e.api.estado.modulos = e.api.estado.modulos.filter((m) => m !== 'pos');
    expect(await e.api.llamar('modulosActivos', {})).not.toContain('proformas');
  });
});
