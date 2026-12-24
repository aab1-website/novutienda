// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, fireEvent as fireEventPreact, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearEntorno } from '../ayuda-pruebas.js';
import { CUENTAS_DOBLE, SesionDoble } from '../sesion/doble.js';
import { ErrorApi } from '../api/errores.js';
import { App, REPORTES_MODULOS } from './app.js';
import { REPORTES_EXISTENTES } from '../pantallas/reportes.js';
import { REPORTES_INVENTARIO } from '../pantallas/inventarios/reportes-inventario.js';
import { REPORTES_POS } from '../pantallas/pos/reportes-pos.js';

afterEach(() => {
  cleanup();
  window.location.hash = '';
  localStorage.clear();
});
beforeEach(() => {
  window.location.hash = '';
});

/** La sesión ya entró y el marco está listo: la barra superior muestra el botón «Menú». */
const listo = async (): Promise<void> => {
  await screen.findByRole('button', { name: 'Menú' });
};

/** Abre el menú lateral, lee sus opciones en orden y lo cierra. */
async function opcionesDelMenu(): Promise<string[]> {
  const boton = screen.getByRole('button', { name: 'Menú' });
  if (boton.getAttribute('aria-expanded') !== 'true') fireEventPreact.click(boton);
  const nav = await screen.findByRole('navigation', { name: 'Menú principal' });
  const textos = within(nav).getAllByRole('link').map((a) => a.textContent ?? '');
  fireEventPreact.keyDown(document, { key: 'Escape' });
  return textos;
}

function montar(apagar: readonly string[] = []): { sesion: SesionDoble } {
  const sesion = new SesionDoble();
  const entorno = crearEntorno('caj');
  // La sesión manda: el doble de la API toma el usuario de la sesión.
  const api = new (entorno.api.constructor as new (o: { usuario: () => { uid: string; rol: 'caj' | 'sup' | 'adm' } }) => typeof entorno.api)({
    usuario: () => sesion.actual() ?? { uid: 'anonimo', rol: 'caj' },
  });
  api.estado.modulos = api.estado.modulos.filter((m) => !apagar.includes(m));
  render(h(App, { sesion, api, almacen: entorno.almacen }));
  return { sesion };
}

async function entrar(correo: string, clave: string): Promise<void> {
  const u = userEvent.setup();
  await u.type(screen.getByLabelText(/Correo/), correo);
  await u.type(screen.getByLabelText(/Contraseña/), clave);
  await u.click(screen.getByRole('button', { name: 'Entrar' }));
}

describe('inicio de sesión', () => {
  it('un correo no verificado muestra «verifique su correo» y no entra', async () => {
    montar();
    await entrar('nuevo@ejemplo.test', 'clave-nuevo-1');
    expect(await screen.findByText(/Verifique su correo/)).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Menú principal' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reenviar enlace' }));
    expect(await screen.findByText(/Enlace reenviado/)).toBeTruthy();
  });
  it('credenciales incorrectas muestran un mensaje legible', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'incorrecta');
    expect((await screen.findByRole('alert')).textContent).toContain('no son correctos');
  });
  it('el botón Entrar espera correo y contraseña', () => {
    montar();
    expect((screen.getByRole('button', { name: 'Entrar' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('identificador del comercio', () => {
  const cuentas = [
    ...CUENTAS_DOBLE,
    { correo: 'otro@ejemplo.test', contrasena: 'clave-otro-1', uid: 'u-otro', tenantId: 'otro-comercio', rol: 'adm' as const, verificado: true },
  ];
  function montarCon(): SesionDoble {
    const sesion = new SesionDoble(cuentas);
    const entorno = crearEntorno('caj');
    render(h(App, { sesion, api: entorno.api, almacen: entorno.almacen }));
    return sesion;
  }
  it('no aparece en el ingreso', () => {
    montarCon();
    expect(screen.queryByText(/Comercio:/)).toBeNull();
    expect(document.title).toBe('Ingreso · Panel de gestión');
  });
  it('ni la cabecera ni el título de la pestaña llevan el identificador del comercio', async () => {
    montarCon();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    const cab = await screen.findByRole('banner');
    await waitFor(() => expect(document.title).toBe('Inicio · Panel de gestión'));
    expect(cab.textContent).not.toContain('demo');
    expect(within(cab).queryByText(/Comercio:/)).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Salir' }));
    await screen.findByRole('button', { name: 'Entrar' });
    await entrar('otro@ejemplo.test', 'clave-otro-1');
    const cab2 = await screen.findByRole('banner');
    await waitFor(() => expect(document.title).toBe('Inicio · Panel de gestión'));
    expect(cab2.textContent).not.toContain('otro-comercio');
    expect(document.title).not.toContain('otro-comercio');
  });
});

describe('avisos y cambio de usuario', () => {
  it('un error visible no pasa a la persona que entra después de «Salir»', async () => {
    const sesion = new SesionDoble();
    const entorno = crearEntorno('adm');
    const base = entorno.api;
    const api = {
      llamar: (nombre: string, ...resto: unknown[]) => (nombre === 'guardarPlantilla' ? Promise.reject(new Error('La plantilla no se pudo guardar.')) : (base.llamar as (...a: unknown[]) => Promise<unknown>)(nombre, ...resto)),
    } as unknown as typeof entorno.api;
    render(h(App, { sesion, api, almacen: entorno.almacen }));
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    window.location.hash = '#/configuracion';
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Datos del negocio' });
    await u.type(screen.getByLabelText('Dirección'), ' 9');
    await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
    await waitFor(() => expect(document.querySelectorAll('.aviso-error').length).toBeGreaterThan(0));
    await u.click(screen.getByRole('button', { name: 'Salir' }));
    await u.click(await screen.findByRole('button', { name: 'Salir sin guardar' }));
    await screen.findByRole('button', { name: 'Entrar' });
    await waitFor(() => expect(document.querySelectorAll('.aviso-error').length).toBe(0));
    await entrar('sup@ejemplo.test', 'clave-sup-1');
    await listo();
    expect(document.querySelectorAll('.aviso-error').length).toBe(0);
  });
});

describe('menú por rol', () => {
  it('vendedor: Venta y Mis recibos', async () => {
    montar();
    await entrar('caj@ejemplo.test', 'clave-caj-1');
    await listo();
    expect(await opcionesDelMenu()).toEqual(['Venta', 'Mis recibos', 'Manual']);
    await waitFor(() => expect(window.location.hash).toBe('#/venta/terminal'));
  });
  it('supervisor agrega Inventario, Mermas, Aprobaciones y Supervisión', async () => {
    montar();
    await entrar('sup@ejemplo.test', 'clave-sup-1');
    await listo();
    expect(await opcionesDelMenu()).toEqual(['Inicio', 'Reportes', 'Venta', 'Recibos', 'Cotizaciones', 'Aprobaciones', 'Supervisión', 'Inventario', 'Mermas', 'Catálogo y sitio', 'Registro del sistema', 'Manual']);
  });
  it('administrador ve todo, incluidos Usuarios y Configuración', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    expect(await opcionesDelMenu()).toEqual(['Inicio', 'Reportes', 'Venta', 'Recibos', 'Cotizaciones', 'Aprobaciones', 'Supervisión', 'Inventario', 'Mermas', 'Catálogo y sitio', 'Usuarios', 'Tipo de cambio', 'Configuración', 'Registro del sistema', 'Copia de seguridad', 'Manual']);
  });
  it('una ruta fuera del rol muestra «no tiene acceso» y salir vuelve al ingreso', async () => {
    montar();
    await entrar('caj@ejemplo.test', 'clave-caj-1');
    await listo();
    window.location.hash = '#/usuarios';
    expect(await screen.findByText('No tiene acceso a esta página')).toBeTruthy();
    window.location.hash = '#/nada';
    expect(await screen.findByText('Esta página no existe')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Salir' }));
    expect(await screen.findByRole('button', { name: 'Entrar' })).toBeTruthy();
  });
  it('pos apagado: el menú no muestra «Venta» y #/venta dice que no tiene acceso', async () => {
    montar(['pos']);
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    expect(await opcionesDelMenu()).toEqual(['Inicio', 'Reportes', 'Recibos', 'Inventario', 'Mermas', 'Catálogo y sitio', 'Usuarios', 'Tipo de cambio', 'Configuración', 'Registro del sistema', 'Copia de seguridad', 'Manual']);
    await waitFor(() => expect(window.location.hash).toBe('#/inicio'));
    window.location.hash = '#/venta';
    expect(await screen.findByText('No tiene acceso a esta página')).toBeTruthy();
  });
  it('si modulosActivos falla, el menú solo muestra Central', async () => {
    const sesion = new SesionDoble();
    const entorno = crearEntorno('adm');
    const api = { llamar: () => Promise.reject(new Error('sin conexión')) } as unknown as typeof entorno.api;
    render(h(App, { sesion, api, almacen: entorno.almacen }));
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    expect(await opcionesDelMenu()).toEqual(['Inicio', 'Reportes', 'Usuarios', 'Tipo de cambio', 'Configuración', 'Registro del sistema', 'Copia de seguridad', 'Manual']);
  });
  it('el tema se puede alternar y se recuerda', async () => {
    montar();
    await entrar('caj@ejemplo.test', 'clave-caj-1');
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Menú' }));
    await u.click(await screen.findByRole('button', { name: 'Tema: automático' }));
    expect(document.documentElement.getAttribute('data-tema')).toBe('oscuro');
    await u.click(screen.getByRole('button', { name: 'Tema: oscuro' }));
    expect(document.documentElement.getAttribute('data-tema')).toBe('claro');
    expect(localStorage.getItem('panel.tema')).toBe('claro');
    await u.click(screen.getByRole('button', { name: 'Tema: claro' }));
    expect(document.documentElement.hasAttribute('data-tema')).toBe(false);
  });
});

describe('sesión vencida (G-15)', () => {
  it('un callable que responde «unauthenticated» cierra la sesión, explica el motivo y, al ingresar, vuelve a la misma ruta', async () => {
    const sesion = new SesionDoble();
    const entorno = crearEntorno('adm');
    let vencer = false;
    const base = entorno.api;
    const api = {
      llamar: (nombre: string, ...resto: unknown[]) => (vencer && nombre !== 'modulosActivos' ? Promise.reject(new ErrorApi('unauthenticated', 'x')) : (base.llamar as (...a: unknown[]) => Promise<unknown>)(nombre, ...resto)),
    } as unknown as typeof entorno.api;
    render(h(App, { sesion, api, almacen: entorno.almacen }));
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    window.location.hash = '#/usuarios';
    await screen.findByText(/Personas con acceso/);
    vencer = true;
    sesion.renovable = false;
    window.location.hash = '#/configuracion';
    expect(await screen.findByText(/Su sesión venció\. Ingrese de nuevo para seguir donde estaba/)).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Menú principal' })).toBeNull();
    vencer = false;
    sesion.renovable = true;
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    expect(window.location.hash).toBe('#/configuracion');
    expect(screen.queryByText(/Su sesión venció/)).toBeNull();
  });
});

describe('Tablero de inicio con los bloques de los módulos (PR-5)', () => {
  it('el administrador ve las tarjetas de ventas del módulo pos junto a las de Central', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    expect(await screen.findByRole('heading', { name: 'Vendido en caja' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: /Pendientes/ })).toBeTruthy();
  });
  it('con pos apagado no aparece el bloque de ventas', async () => {
    montar(['pos']);
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    expect(await screen.findByRole('heading', { name: /Pendientes/ })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Vendido en caja' })).toBeNull();
  });
  it('el bloque de Inventario aparece con inventarios encendido y desaparece si está apagado', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await screen.findByRole('heading', { name: /Pendientes/ });
    await waitFor(() => expect(document.querySelector('[data-prueba="inicio-inventarios"]')).not.toBeNull());
    cleanup();
    montar(['inventarios']);
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await screen.findByRole('heading', { name: /Pendientes/ });
    expect(document.querySelector('[data-prueba="inicio-inventarios"]')).toBeNull();
  });
});

describe('Configuración con las pestañas de los módulos', () => {
  it('con pos encendido, el administrador edita los tipos de ingreso y egreso de la caja', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    window.location.hash = '#/configuracion/caja';
    expect(await screen.findByRole('heading', { name: 'Tipos de ingreso y egreso de la caja' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Tipos de ingreso y egreso' })).toBeTruthy();
  });
  it('con pos apagado no hay pestaña y la ruta cae en Negocio y POS', async () => {
    montar(['pos']);
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    window.location.hash = '#/configuracion/caja';
    expect(await screen.findByRole('heading', { name: 'Punto de venta' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Tipos de ingreso y egreso' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Tipos de ingreso y egreso de la caja' })).toBeNull();
  });
});

describe('ayuda de una pestaña hacia el Manual (con el marco completo)', () => {
  it('desde Inventario › Traspasos, el enlace abre el Manual con el foco en esa sección, no en el título', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    window.location.hash = '#/inventario/traspasos';
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: /^Ayuda: / }));
    const enlace = screen.getByRole('link', { name: 'Abrir el manual de esta pantalla' });
    expect(enlace.getAttribute('href')).toBe('#/manual/inventario?pestana=Traspasos');
    await u.click(enlace);
    window.location.hash = enlace.getAttribute('href') ?? '';
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Pestaña «Traspasos»'));
  });
  it('al entrar a otra pantalla el foco sigue yendo a su título', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    window.location.hash = '#/manual/inventario';
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Inventario'));
  });
});

describe('índice de Reportes sin duplicados', () => {
  it('Traspasos y Mermas aparecen una sola vez: solo como reportes de inventario', () => {
    expect(REPORTES_INVENTARIO.map((r) => r.id)).toEqual(expect.arrayContaining(['inv-traspasos', 'inv-mermas']));
    expect(REPORTES_EXISTENTES.map((r) => r.id)).not.toContain('traspasos');
    expect(REPORTES_EXISTENTES.map((r) => r.id)).not.toContain('mermas');
  });
});

describe('índice de Reportes con los reportes de ventas y caja', () => {
  it('la página Reportes recibe los reportes de pos y de inventarios, sin ids repetidos', () => {
    const ids = (l: readonly { id: string }[]): string[] => l.map((r) => r.id);
    expect(ids(REPORTES_MODULOS)).toEqual([...ids(REPORTES_POS), ...ids(REPORTES_INVENTARIO)]);
    expect(REPORTES_MODULOS.filter((r) => ids(REPORTES_POS).includes(r.id)).every((r) => r.tambien === 'supervision')).toBe(true);
    const todos = ids([...REPORTES_MODULOS, ...REPORTES_EXISTENTES]);
    expect(new Set(todos).size).toBe(todos.length);
  });
  it('el administrador ve los reportes de ventas y caja, con «Margen y utilidad»', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    window.location.hash = '#/reportes';
    expect(await screen.findByRole('link', { name: /Ventas por vendedor/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Cierres de turno/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Margen y utilidad/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Kardex de un producto/ })).toBeTruthy();
  });
  it('el supervisor ve los reportes de ventas y caja, pero no «Margen y utilidad»', async () => {
    montar();
    await entrar('sup@ejemplo.test', 'clave-sup-1');
    await listo();
    window.location.hash = '#/reportes';
    expect(await screen.findByRole('link', { name: /Ventas por vendedor/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Margen y utilidad/ })).toBeNull();
  });
  it('con pos apagado no aparecen los reportes de ventas y caja', async () => {
    montar(['pos']);
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    window.location.hash = '#/reportes';
    expect(await screen.findByRole('link', { name: /Kardex de un producto/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Ventas por vendedor/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Margen y utilidad/ })).toBeNull();
  });
});

describe('barra superior y menú lateral izquierdo', () => {
  const abrir = async (): Promise<{ u: ReturnType<typeof userEvent.setup>; boton: HTMLElement; panel: HTMLElement }> => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Inicio'));
    const u = userEvent.setup();
    const boton = screen.getByRole('button', { name: 'Menú' });
    const panel = document.getElementById(boton.getAttribute('aria-controls') ?? '') as HTMLElement;
    await u.click(boton);
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    return { u, boton, panel };
  };
  it('barra delgada: el botón «Menú» es el primero, con tres barras; no hay enlaces del menú en la barra', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    const boton = await screen.findByRole('button', { name: 'Menú' });
    expect(document.querySelector('.cabecera-interior')?.firstElementChild).toBe(boton);
    expect(boton.querySelectorAll('.hamburguesa > span')).toHaveLength(3);
    expect(boton.textContent).toBe('');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(boton.getAttribute('aria-controls')).toBe('menu-lateral');
    expect(document.querySelector('.cabecera-interior a')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Menú principal' })).toBeNull();
    expect(screen.getByText(/Administrador/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Salir' })).toBeTruthy();
  });
  it('la barra muestra el nombre del comercio de la caja; sin pos, el del panel; nunca el identificador', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await waitFor(() => expect(document.querySelector('.marca-nombre')?.textContent).toBe('Negocio de ejemplo'));
    expect(document.querySelector('.cabecera')?.textContent).not.toContain('demo');
    cleanup();
    montar(['pos']);
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    expect(document.querySelector('.marca-nombre')?.textContent).toBe('Panel de gestión');
  });
  it('con el menú abierto, el resto de la página queda inerte y vuelve al cerrarlo', async () => {
    const { u } = await abrir();
    expect(document.getElementById('contenido')?.closest('[inert]')).not.toBeNull();
    await u.keyboard('{Escape}');
    expect(document.getElementById('contenido')?.closest('[inert]')).toBeNull();
  });
  it('abre un panel modal con secciones, íconos y la pantalla actual marcada; el foco va a la actual', async () => {
    const { panel } = await abrir();
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(within(panel).getAllByRole('heading', { level: 2 }).map((x) => x.textContent)).toEqual(['General', 'Ventas', 'Inventario', 'Sitio web', 'Administración', 'Ayuda']);
    const actual = within(panel).getByRole('link', { name: 'Inicio' });
    expect(actual.getAttribute('aria-current')).toBe('page');
    expect(actual.querySelector('svg')).not.toBeNull();
    expect(document.activeElement).toBe(actual);
    expect(within(panel).getByRole('link', { name: 'Manual' })).toBeTruthy();
  });
  it('el mismo botón lo cierra y el foco vuelve al botón', async () => {
    const { u, boton, panel } = await abrir();
    fireEventPreact.click(boton);
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    await u.click(boton);
    await u.click(within(panel).getByRole('button', { name: 'Cerrar el menú' }));
    await waitFor(() => expect(document.activeElement).toBe(boton));
  });
  it('Escape lo cierra y el foco vuelve al botón', async () => {
    const { u, boton } = await abrir();
    await u.keyboard('{Escape}');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(document.activeElement).toBe(boton));
  });
  it('tocar fuera (el velo) lo cierra; tocar dentro del panel no', async () => {
    const { u, boton, panel } = await abrir();
    await u.click(panel);
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    await u.click(document.querySelector('.menu-velo') as HTMLElement);
    expect(boton.getAttribute('aria-expanded')).toBe('false');
  });
  it('el foco queda dentro: Tab desde la última opción vuelve a la primera', async () => {
    const { u, panel } = await abrir();
    const enfocables = Array.from(panel.querySelectorAll<HTMLElement>('a[href], button'));
    (enfocables[enfocables.length - 1] as HTMLElement).focus();
    await u.tab();
    expect(document.activeElement).toBe(enfocables[0]);
    await u.tab({ shift: true });
    expect(document.activeElement).toBe(enfocables[enfocables.length - 1]);
  });
  it('elegir una opción navega y lo cierra', async () => {
    const { u, boton } = await abrir();
    await u.click(screen.getByRole('link', { name: 'Mermas' }));
    await waitFor(() => expect(window.location.hash).toBe('#/mermas'));
    await waitFor(() => expect(boton.getAttribute('aria-expanded')).toBe('false'));
  });
  it('dentro de una sección, las opciones se reordenan con Alt+Mayús+flechas y el orden se recuerda (D12)', async () => {
    localStorage.clear();
    const { u, panel } = await abrir();
    fireEventPreact.keyDown(within(panel).getByRole('link', { name: 'Reportes' }), { key: 'ArrowUp', altKey: true, shiftKey: true });
    const general = (): string[] => within(within(panel).getByRole('heading', { name: 'General' }).closest('section') as HTMLElement).getAllByRole('link').map((a) => a.textContent ?? '');
    expect(general()).toEqual(['Reportes', 'Inicio']);
    await u.click(within(panel).getByRole('button', { name: 'Restablecer el orden de General' }));
    expect(general()).toEqual(['Inicio', 'Reportes']);
    localStorage.clear();
  });
  it('la redirección inicial no pisa una navegación del usuario ni cierra el menú abierto', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    const boton = await screen.findByRole('button', { name: 'Menú' });
    window.location.hash = '#/mermas';
    await new Promise((r) => setTimeout(r, 150));
    expect(window.location.hash).toBe('#/mermas');
    await userEvent.setup().click(boton);
    await new Promise((r) => setTimeout(r, 150));
    expect(boton.getAttribute('aria-expanded')).toBe('true');
  });
  it('con la ruta vacía, abrir el menú antes de la redirección inicial no lo cierra', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    const boton = await screen.findByRole('button', { name: 'Menú' });
    await userEvent.setup().click(boton);
    await waitFor(() => expect(window.location.hash).toBe('#/inicio'));
    await new Promise((r) => setTimeout(r, 100));
    expect(boton.getAttribute('aria-expanded')).toBe('true');
  });
  it('el título del documento sigue a la pantalla y el foco pasa a su encabezado principal', async () => {
    montar();
    await entrar('adm@ejemplo.test', 'clave-adm-1');
    await listo();
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Inicio'));
    window.location.hash = '#/mermas';
    await waitFor(() => expect(document.title).toBe('Mermas · Panel de gestión'));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Mermas'));
    expect(document.activeElement?.tagName).toBe('H1');
    window.location.hash = '#/usuarios';
    await waitFor(() => expect(document.title).toBe('Usuarios · Panel de gestión'));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Usuarios'));
  });
});
