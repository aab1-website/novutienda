// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { MENSAJE_NIT } from '@novutienda/nucleo';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../api/errores.js';
import { crearEntorno, uuid, type Entorno, type Nodo } from '../ayuda-pruebas.js';
import { PantallaCatalogo } from './consola/catalogo.js';
import { PantallaConfiguracion } from './configuracion.js';
import { PantallaInventario } from './inventarios/inventario.js';
import { PantallaMermas } from './inventarios/mermas.js';
import { ProveedorGuardia } from '../ui/guardia.js';
import { PantallaVenta } from './pos/venta.js';
import { PantallaRecibos } from './recibos/recibos.js';
import { PestanaPlantillaRecibo } from './recibos/plantilla.js';
import { PantallaUsuarios } from './usuarios.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ver = (e: Entorno, nodo: Nodo): void => void render(e.envolver(nodo));
const campo = (re: RegExp | string): HTMLElement => screen.getByLabelText(re);

describe('inventario', () => {
  it('la ficha muestra el precio en Bs y ARS del día; el costo y el margen son solo del administrador', async () => {
    const e = crearEntorno('sup');
    ver(e, h(PantallaInventario, { sub: 'productos' }));
    const u = userEvent.setup();
    expect((await screen.findByRole('link', { name: 'Fotos y página en el sitio de Televisor 55 pulgadas' })).getAttribute('href')).toBe('#/catalogo/fichas');
    await u.click(await screen.findByRole('button', { name: 'Datos del producto de Televisor 55 pulgadas' }));
    expect(await screen.findByText(/Solo el administrador edita/)).toBeTruthy();
    expect(document.querySelector('[data-prueba="precio-bo"]')?.textContent).toContain('Bs 3.132,00');
    expect(document.querySelector('[data-prueba="precio-ar"]')?.textContent).toContain('ARS 480.000,00');
    expect(screen.queryByText(/Costo y margen/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
    cleanup();
    const adm = crearEntorno('adm');
    ver(adm, h(PantallaInventario, { sub: 'productos' }));
    await u.click(await screen.findByRole('button', { name: 'Datos del producto de Televisor 55 pulgadas' }));
    expect(await screen.findByText(/Costo y margen \(solo administrador\)/)).toBeTruthy();
    expect(screen.getByText('33,3 %', { exact: false })).toBeTruthy();
  });

  it('el administrador cambia precio y mínimo de una sola vez', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaInventario, { sub: 'productos' }));
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Datos del producto de Cable HDMI 2 m' }));
    await u.clear(await screen.findByLabelText(/^Bolivia \(USD\)/));
    await u.type(screen.getByLabelText(/^Bolivia \(USD\)/), '10,50');
    await u.clear(screen.getByLabelText('Mínimo de existencias'));
    await u.type(screen.getByLabelText('Mínimo de existencias'), '12');
    await u.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Cambios guardados: Cable HDMI 2 m.')).toBeTruthy();
    const p = (await e.api.llamar('listarProductos', {})).find((x) => x.id === 'cable-hdmi');
    expect(p?.precioUSD.bo).toBe(1050);
    expect(p?.minimo).toBe(12);
  });

  it('un error del servidor en un traspaso se muestra legible', async () => {
    const e = crearEntorno('sup');
    // Las existencias cambiaron entre la vista previa y el envío: el servidor rechaza el traspaso.
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, en: unknown) => (n === 'traspasar' ? Promise.reject(new ErrorApi('failed-precondition', 'No hay existencias suficientes en el origen.')) : original(n as never, en as never))) as never);
    ver(e, h(PantallaInventario, { sub: 'traspasos' }));
    const u = userEvent.setup();
    const producto = await screen.findByRole('combobox', { name: /^Producto/ });
    await u.click(producto);
    await u.type(producto, 'cable');
    await u.click(await screen.findByRole('option', { name: /Cable HDMI/ }));
    await u.type(screen.getByLabelText(/^Cantidad/), '1');
    await u.click(screen.getByRole('button', { name: 'Traspasar' }));
    const d = await screen.findByRole('dialog', { name: '¿Registrar este traspaso?' });
    await u.click(within(d).getByRole('button', { name: 'Sí, traspasar' }));
    expect((await within(d).findByRole('alert')).textContent).toContain('No hay existencias suficientes');
  });

  it('busca por serie y muestra estado, venta y garantía', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 0 } });
    await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'tv-55', cantidad: 1, series: ['TV55-001'] }] }, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 313200 }] });
    ver(e, h(PantallaInventario, { sub: 'series' }));
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/Número de serie/), 'TV55-001');
    await u.click(screen.getByRole('button', { name: 'Buscar' }));
    const tabla = await screen.findByRole('table', { name: 'Resultado de la búsqueda por serie' });
    expect(tabla.textContent).toContain('Vendida');
    expect(tabla.textContent).toContain('2027-11-04');
    await u.clear(screen.getByLabelText(/Número de serie/));
    await u.type(screen.getByLabelText(/Número de serie/), 'zzz');
    await u.click(screen.getByRole('button', { name: 'Buscar' }));
    expect(await screen.findByText('No se encontró esa serie')).toBeTruthy();
  });

  it('registro de acciones con filtros y exportación CSV; importar y exportar', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('ingresar', { operacionId: uuid(), ubicacionId: 'tienda', lineas: [{ productoId: 'cable-hdmi', cantidad: 2 }] });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined);
    const u = userEvent.setup();
    ver(e, h(PantallaInventario, { sub: 'registro' }));
    expect(await screen.findByRole('table', { name: 'Movimientos de inventario' })).toBeTruthy();
    await u.selectOptions(screen.getByLabelText('Tipo'), 'venta');
    await u.click(screen.getByRole('button', { name: 'Filtrar' }));
    expect(await screen.findByText('No hay movimientos con esos filtros')).toBeTruthy();
    await u.selectOptions(screen.getByLabelText('Tipo'), '');
    await u.click(screen.getByRole('button', { name: 'Filtrar' }));
    await u.click(await screen.findByRole('button', { name: 'Exportar CSV' }));
    expect(clic).toHaveBeenCalled();
    cleanup();
    ver(e, h(PantallaInventario, { sub: 'csv' }));
    await u.click(await screen.findByRole('button', { name: 'Exportar en CSV' }));
    expect(await screen.findByText('Archivo exportado.')).toBeTruthy();
    const archivo = new File(['id,nombre,categoria,sku,precioUSDbo,precioUSDar\r\ncsv-1,Del CSV,cat,C-1,100,110\r\n'], 'p.csv', { type: 'text/csv' });
    await u.upload(screen.getByLabelText('Archivo de productos (CSV o Excel)'), archivo);
    await u.click(await screen.findByRole('button', { name: 'Importar 1 fila' }));
    const d = await screen.findByRole('dialog', { name: '¿Importar este archivo?' });
    await u.click(within(d).getByRole('button', { name: 'Sí, importar' }));
    expect(await screen.findByText(/Importación terminada/, { selector: '.alerta' })).toBeTruthy();
    expect((await e.api.llamar('listarProductos', {})).some((p) => p.id === 'csv-1')).toBe(true);
  });

  it('el supervisor no ve ajuste ni importación', () => {
    const e = crearEntorno('sup');
    ver(e, h(PantallaInventario, { sub: 'ajuste' }));
    expect(screen.queryByRole('link', { name: 'Ajuste' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Importar y exportar' })).toBeTruthy();
  });
});

describe('mermas', () => {
  it('se solicita y la resuelve otra persona', async () => {
    const e = crearEntorno('sup');
    ver(e, h(PantallaMermas, {}));
    const u = userEvent.setup();
    const producto = await screen.findByRole('combobox', { name: /^Producto/ });
    await u.click(producto);
    await u.type(producto, 'cable');
    await u.click(await screen.findByRole('option', { name: /Cable HDMI/ }));
    await u.clear(screen.getByLabelText(/^Cantidad/));
    await u.type(screen.getByLabelText(/^Cantidad/), '2');
    await u.type(screen.getByLabelText(/^Motivo/), 'Cable cortado');
    await u.click(screen.getByRole('button', { name: 'Solicitar merma' }));
    expect(await screen.findByText(/no mueve el stock hasta entonces/)).toBeTruthy();
    expect(await screen.findByText('La generó usted: la resuelve un supervisor u otro administrador')).toBeTruthy();
    cleanup();
    e.como('adm');
    ver(e, h(PantallaMermas, {}));
    await u.click(await screen.findByRole('button', { name: 'Aprobar la merma de Cable HDMI 2 m' }));
    await u.click(within(await screen.findByRole('dialog', { name: '¿Aprobar esta merma?' })).getByRole('button', { name: 'Sí, aprobar' }));
    expect(await screen.findByText(/Merma de Cable HDMI 2 m aprobada/)).toBeTruthy();
    expect((await e.api.llamar('listarProductos', {})).find((p) => p.id === 'cable-hdmi')?.existencias.tienda).toBe(23);
  });
});

describe('recibos', () => {
  async function conRecibo() {
    const e = crearEntorno('caj');
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 0 } });
    await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }], cliente: { nombre: 'María López', telefono: '71234567' } }, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 5568 }] });
    return e;
  }
  it('busca por número y cliente, abre el recibo y prepara el enlace de WhatsApp', async () => {
    const e = await conRecibo();
    ver(e, h(PantallaRecibos, {}));
    const u = userEvent.setup();
    expect(await screen.findByRole('heading', { name: 'Mis recibos' })).toBeTruthy();
    await u.type(screen.getByLabelText('Cliente'), 'maria lopez');
    await u.click(screen.getByRole('button', { name: 'Buscar' }));
    await u.click(await screen.findByRole('button', { name: 'Ver recibo A-000001' }));
    expect(await screen.findByRole('article', { name: 'Recibo A-000001' })).toBeTruthy();
    expect(screen.queryByLabelText('N.º de factura SUMA')).toBeNull(); // el vendedor no la referencia
    await u.click(screen.getByRole('button', { name: 'Preparar WhatsApp' }));
    const enlace = await screen.findByRole('link', { name: /Abrir WhatsApp/ });
    expect(enlace.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/59171234567\?text=/);
    expect(enlace.getAttribute('rel')).toContain('noopener');
    const imprimir = vi.fn();
    window.print = imprimir;
    await u.click(screen.getByRole('button', { name: 'Imprimir' }));
    expect(imprimir).toHaveBeenCalled();
    await u.clear(screen.getByLabelText('Cliente'));
    await u.type(screen.getByLabelText('Cliente'), 'nadie');
    await u.click(screen.getByRole('button', { name: 'Buscar' }));
    expect(await screen.findByText('No hay recibos que coincidan')).toBeTruthy();
  });
  it('el supervisor referencia la factura SUMA', async () => {
    const e = await conRecibo();
    e.como('sup');
    ver(e, h(PantallaRecibos, {}));
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Ver recibo A-000001' }));
    await u.type(await screen.findByLabelText('N.º de factura SUMA'), 'F-2026/55');
    await u.click(screen.getByRole('button', { name: 'Guardar referencia' }));
    expect(await screen.findByText('Referencia de factura guardada.')).toBeTruthy();
    expect(await screen.findByText(/Factura SUMA N.º F-2026\/55/)).toBeTruthy();
    await u.clear(screen.getByLabelText('N.º de factura SUMA'));
    await u.type(screen.getByLabelText('N.º de factura SUMA'), '<b>');
    await u.click(screen.getByRole('button', { name: 'Guardar referencia' }));
    expect((await screen.findAllByRole('alert'))[0]?.textContent).toContain('Hay datos que no son válidos');
  });
  it('el texto del cliente se escapa: no se interpreta como HTML', async () => {
    const e = crearEntorno('caj');
    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 0 } });
    await e.api.llamar('confirmarVenta', { requestId: uuid(), carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }], cliente: { nombre: '<img src=x onerror=alert(1)>' } }, pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 5568 }] });
    ver(e, h(PantallaRecibos, {}));
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Ver recibo A-000001' }));
    const art = await screen.findByRole('article', { name: 'Recibo A-000001' });
    expect(art.querySelector('img')).toBeNull();
    expect(art.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('usuarios y configuración', () => {
  it('cambia el rol de un usuario y quita otro con confirmación en la página; no permite tocar al administrador', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    expect(await screen.findByText('Personas con acceso (3 de 3)')).toBeTruthy();
    await u.selectOptions(screen.getByLabelText('Rol de caj@ejemplo.test'), 'sup');
    await u.click(screen.getAllByRole('button', { name: 'Guardar rol' })[1] as HTMLElement);
    expect(await screen.findByText(/Rol actualizado/)).toBeTruthy();
    const confirmar = vi.spyOn(window, 'confirm');
    await u.click(screen.getAllByRole('button', { name: 'Quitar acceso' })[0] as HTMLElement);
    expect(await screen.findByText(/¿Quitar el acceso de/)).toBeTruthy();
    expect(confirmar).not.toHaveBeenCalled();
    await u.click(screen.getByRole('button', { name: 'Sí, quitar' }));
    expect(await screen.findByText('Acceso retirado.')).toBeTruthy();
    expect(await screen.findByText('Personas con acceso (2 de 3)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Quitar acceso de adm' })).toBeNull();
  });
  it('las tablas de usuarios e invitaciones usan tarjetas en celular', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('quitarRol', { uid: 'u-sup' });
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/Correo de la persona/), 'nueva@ejemplo.test');
    await u.selectOptions(screen.getByLabelText('Rol de la persona'), 'sup');
    await u.click(screen.getByRole('button', { name: /^Agregar como/ }));
    await screen.findByText(/Enviamos un correo/);
    const tablas = await screen.findAllByRole('table');
    expect(tablas.length).toBe(2);
    for (const t of tablas) expect(t.className).toContain('tabla-tarjetas');
  });
  it('alta: con el plan lleno avisa el tope y deja «Agregar» apagado; al quitar a alguien se habilita', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    expect(await screen.findByText(/ya están todos ocupados/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Agregar como/ }).getAttribute('aria-disabled')).toBe('true');
    await u.click(screen.getAllByRole('button', { name: 'Quitar acceso' })[0] as HTMLElement);
    await u.click(screen.getByRole('button', { name: 'Sí, quitar' }));
    await waitFor(() => expect(screen.queryByText(/ya están todos ocupados/)).toBeNull());
    expect(screen.getByRole('button', { name: /^Agregar como/ })).toBeTruthy();
  });
  it('alta: cuenta existente con correo verificado → se invita con el rol elegido (se activa al iniciar sesión)', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('quitarRol', { uid: 'u-sup' });
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/Correo de la persona/), ' Nueva@Ejemplo.test ');
    await u.selectOptions(screen.getByLabelText('Rol de la persona'), 'sup');
    await u.click(screen.getByRole('button', { name: /^Agregar como/ }));
    expect(await screen.findByText(/Enviamos un correo a nueva@ejemplo.test. Tendrá el rol de supervisor cuando inicie sesión/)).toBeTruthy();
    expect(await screen.findByText('Personas con acceso (2) e invitaciones pendientes (1), de 3 del plan')).toBeTruthy();
    expect((await e.api.llamar('listarUsuarios', {})).find((x) => x.uid === 'u-nueva')).toMatchObject({ rol: 'sup', estado: 'invitado' });
  });
  it('alta: cuenta sin verificar sigue el mismo camino, sin avisos propios ni búsqueda', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('quitarRol', { uid: 'u-sup' });
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/Correo de la persona/), 'pendiente@ejemplo.test');
    await u.click(screen.getByRole('button', { name: /^Agregar como/ }));
    expect(await screen.findByText(/Enviamos un correo a pendiente@ejemplo.test/)).toBeTruthy();
    expect(screen.queryByText(/todavía no está verificado/)).toBeNull();
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('buscarUsuarioPorCorreo');
  });
  it('alta: cuenta inexistente se invita igual (ya no manda a la consola del proveedor) y no se asigna rol directo', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('quitarRol', { uid: 'u-sup' });
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/Correo de la persona/), 'nadie@ejemplo.test');
    await u.click(screen.getByRole('button', { name: /^Agregar como/ }));
    expect(await screen.findByText(/Enviamos un correo a nadie@ejemplo.test/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Add user|Firebase Console|No existe una cuenta/);
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('asignarRol');
  });
  it('quitar acceso: el error de último administrador se muestra con su mensaje', async () => {
    const e = crearEntorno('adm');
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) =>
      n === 'quitarRol' ? Promise.reject(new ErrorApi('failed-precondition', 'x', { codigo: 'ultimo-adm' })) : llamar(n, x)) as never);
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    await u.click((await screen.findAllByRole('button', { name: 'Quitar acceso' }))[0] as HTMLElement);
    await u.click(screen.getByRole('button', { name: 'Sí, quitar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('No se puede quitar al último administrador.');
  });
  it('configuración del POS: tope de descuento, medios y serie; valida antes de enviar', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Punto de venta' });
    expect((campo('Vendedor') as HTMLInputElement).value).toBe('5');
    await u.clear(campo('Vendedor'));
    await u.type(campo('Vendedor'), '8,5');
    await u.clear(campo('Supervisor'));
    await u.type(campo('Supervisor'), '200');
    expect(await screen.findByText(/entre 0 y 100/)).toBeTruthy();
    // El botón sigue enfocable (aria-disabled) y el motivo está a la vista.
    expect(screen.getByRole('button', { name: 'Guardar configuración' }).getAttribute('aria-disabled')).toBe('true');
    await u.clear(campo('Supervisor'));
    await u.type(campo('Supervisor'), '50');
    await u.click(screen.getByLabelText('QR'));
    await u.click(screen.getByRole('button', { name: 'Guardar configuración' }));
    expect(await screen.findByText('Configuración guardada.')).toBeTruthy();
    const c = await e.api.llamar('leerConfigPos', {});
    expect(c.topesDescuentoBp).toEqual({ caj: 850, sup: 5000, adm: 10000 });
    expect(c.mediosHabilitados).not.toContain('qr');
  });
  it('muestra los mercados y monedas del comercio de referencia en solo lectura y ofrece sus monedas', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    await screen.findByRole('heading', { name: 'Mercados y monedas' });
    const tabla = await screen.findByRole('table', { name: /Mercados del comercio/ });
    expect(within(tabla).getByText('Bolivia')).toBeTruthy();
    expect(within(tabla).getByText('Argentina')).toBeTruthy();
    expect(screen.getByText(/Monedas de cobro en caja: BOB, USD, ARS\./)).toBeTruthy();
    expect(screen.getByText(/Moneda del costo: USD\./)).toBeTruthy();
    await waitFor(() => expect(within(campo('Moneda por defecto')).getAllByRole('option').map((o) => o.textContent)).toEqual(['BOB', 'USD', 'ARS']));
    expect(screen.queryByRole('button', { name: /mercado/i })).toBeNull();
  });
  it('un comercio de una sola moneda: solo ofrece esa moneda y un único mercado', async () => {
    const e = crearEntorno('adm', undefined, { comercial: { mercados: [{ id: 'PE', nombre: 'Peru', monedaVenta: 'PEN', monedaBase: 'PEN', tieneTipoCambio: false }], monedasCaja: ['PEN'], monedaCosto: 'PEN' } });
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    const tabla = await screen.findByRole('table', { name: /Mercados del comercio/ });
    expect(within(tabla).getByText('Peru')).toBeTruthy();
    expect(within(tabla).queryByText('Bolivia')).toBeNull();
    expect(within(tabla).getByText('No: el precio base es el precio')).toBeTruthy();
    await waitFor(() => expect(within(campo('Moneda por defecto')).getAllByRole('option').map((o) => o.textContent)).toEqual(['PEN']));
  });
  it('falla cerrado: sin la configuración comercial no se inventan monedas ni mercados', async () => {
    const e = crearEntorno('adm');
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) =>
      n === 'configuracionComercial' ? Promise.reject(new ErrorApi('internal', 'x')) : llamar(n, x)) as never);
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    expect((await screen.findByText(/No se pudieron cargar los mercados y monedas/))).toBeTruthy();
    expect(screen.queryByRole('table', { name: /Mercados del comercio/ })).toBeNull();
    await screen.findByRole('heading', { name: 'Punto de venta' });
    expect(within(campo('Moneda por defecto')).getAllByRole('option').map((o) => o.textContent)).toEqual(['BOB']);
    expect((campo('Moneda por defecto') as HTMLSelectElement).disabled).toBe(true);
  });
  it('mientras carga la configuración comercial, la moneda por defecto vigente se muestra deshabilitada', async () => {
    const e = crearEntorno('adm');
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    let abrir: (v: unknown) => void = () => undefined;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) =>
      n === 'configuracionComercial' ? new Promise((r) => { abrir = r; }) : llamar(n, x)) as never);
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    await screen.findByRole('heading', { name: 'Punto de venta' });
    expect(within(campo('Moneda por defecto')).getAllByRole('option').map((o) => o.textContent)).toEqual(['BOB']);
    expect((campo('Moneda por defecto') as HTMLSelectElement).disabled).toBe(true);
    abrir({ mercados: [], monedasCaja: ['BOB', 'USD'] });
    await waitFor(() => expect((campo('Moneda por defecto') as HTMLSelectElement).disabled).toBe(false));
  });
  it('sin el módulo de recibos no hay pestaña de plantilla y «recibo» cae en Negocio y POS', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'recibo' }));
    await screen.findByRole('heading', { name: 'Punto de venta' });
    expect(screen.queryByRole('link', { name: 'Plantilla del recibo' })).toBeNull();
  });
  it('la pestaña de tipos de caja existe solo si el compositor la aporta, en su orden', async () => {
    const e = crearEntorno('adm');
    const Tipos = (): Nodo => h('p', null, 'editor de tipos');
    ver(e, h(PantallaConfiguracion, { sub: 'caja', tiposCaja: Tipos, plantillaRecibo: PestanaPlantillaRecibo }));
    expect(await screen.findByText('editor de tipos')).toBeTruthy();
    const pestanas = screen.getByRole('navigation', { name: 'Configuración' });
    expect(within(pestanas).getAllByRole('link').map((a) => a.textContent)).toEqual(['Negocio y POS', 'Tipos de ingreso y egreso', 'Plantilla del recibo']);
    cleanup();
    ver(crearEntorno('adm'), h(PantallaConfiguracion, { sub: 'caja' }));
    await screen.findByRole('heading', { name: 'Punto de venta' });
    expect(screen.queryByRole('link', { name: 'Tipos de ingreso y egreso' })).toBeNull();
  });
  it('plantilla del recibo', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'recibo', plantillaRecibo: PestanaPlantillaRecibo }));
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Pie de página'), ' Vuelva pronto.');
    await u.click(screen.getByRole('button', { name: 'Guardar plantilla' }));
    expect(await screen.findByText('Plantilla guardada.')).toBeTruthy();
    expect((await e.api.llamar('leerPlantilla', {})).pie).toContain('Vuelva pronto.');
  });
});

describe('conteo abierto: lo que ven cajera y administrador', () => {
  it('caj no ve cantidades en Inventario pero vende en la caja; adm las ve', async () => {
    const e = crearEntorno('sup');
    await e.api.llamar('abrirConteo', { operacionId: uuid(), conteoId: 'conteo-tienda', ubicacionId: 'tienda' });
    e.como('caj');
    ver(e, h(PantallaInventario, { sub: 'productos' }));
    expect(await screen.findByText(/Hay un conteo abierto en Tienda/)).toBeTruthy();
    expect((await screen.findAllByText('Oculto')).length).toBeGreaterThan(0);
    cleanup();

    await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 10000 } });
    ver(e, h(PantallaVenta, { sub: 'terminal' }));
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Agregar Cable HDMI 2 m' }));
    await waitFor(() => expect(document.querySelector('[data-prueba="total"]')?.textContent).toBe('Bs 55,68'));
    await u.click(screen.getByRole('button', { name: 'Cobrar' }));
    await screen.findByRole('heading', { name: 'Cobro' });
    await u.clear(campo(/Monto que paga con este medio/));
    await u.type(campo(/Monto que paga con este medio/), '55,68');
    await u.type(campo(/Efectivo recibido/), '100000');
    await u.click(screen.getByRole('button', { name: 'Confirmar cobro' }));
    await screen.findByText('La venta se registró correctamente.');
    cleanup();

    e.como('adm');
    ver(e, h(PantallaInventario, { sub: 'productos' }));
    await screen.findByRole('button', { name: 'Datos del producto de Cable HDMI 2 m' });
    // D6: el administrador ve el aviso del conteo aunque sus cifras no se oculten.
    expect(screen.getByText(/Hay un conteo abierto en Tienda/)).toBeTruthy();
    expect(screen.queryByText('Oculto')).toBeNull();
  });
});

describe('catálogo y sitio', () => {
  it('tablero: cambios sin publicar, cotización vigente, uso del plan y publicar con confirmación', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('actualizarProducto', { operacionId: crypto.randomUUID(), productoId: 'cable-hdmi', cambios: { nombre: 'Cable HDMI 2,5 m' } });
    ver(e, h(PantallaCatalogo, { sub: 'tablero' }));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Sitio' });
    expect(document.querySelector('[data-prueba="cambios"]')?.textContent).toBe('1');
    expect(screen.getByText(/BOB\/USD = 6,96 · BCB · .* · vigente/)).toBeTruthy();
    expect(screen.getByText('5 de 200')).toBeTruthy();
    expect(screen.getByText('3 de 3')).toBeTruthy();
    expect(screen.getByText('0 B de 10,0 GB')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Publicar el sitio' }));
    await u.click(await screen.findByRole('button', { name: 'Sí, publicar' }));
    expect(await screen.findByText(/Publicación enviada \(versión 1/)).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-prueba="cambios"]')?.textContent).toBe('0'));
  });
  it('el supervisor solo ve tablero y fichas, sin publicar', async () => {
    const e = crearEntorno('sup');
    ver(e, h(PantallaCatalogo, { sub: 'secciones' }));
    expect(await screen.findByText('Solo el administrador publica.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Apariencia' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Fichas, fotos y video' })).toBeTruthy();
  });
  it('secciones: crea una con bloques tipados, la ordena y la elimina con confirmación', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaCatalogo, { sub: 'secciones' }));
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Nueva página extra' }));
    await u.type(await screen.findByLabelText(/Nombre de la página/), 'Cómo comprar');
    // La sección nueva ya trae un bloque de texto.
    await u.type(screen.getByLabelText('Subtítulo del texto (opcional)'), 'Pasos');
    await u.type(screen.getByLabelText(/Párrafos/), 'Elija el producto.\n\nEscriba por WhatsApp.');
    await u.click(screen.getByRole('button', { name: 'Agregar una lista de enlaces' }));
    await u.type(screen.getByLabelText(/Enlaces \(uno por línea/), 'Contacto | /contacto');
    await u.click(screen.getByRole('button', { name: 'Guardar página' }));
    expect(await screen.findByText('Cómo comprar')).toBeTruthy();
    const s = (await e.api.llamar('listarSecciones', {}))[0];
    expect(s?.id).toBe('como-comprar');
    expect(s?.bloques[0]).toEqual({ tipo: 'texto', titulo: 'Pasos', parrafos: ['Elija el producto.', 'Escriba por WhatsApp.'] });
    await u.click(screen.getByRole('button', { name: 'Eliminar' }));
    await u.click(await screen.findByRole('button', { name: 'Sí, eliminar' }));
    await screen.findByText(/^No agregó páginas extra\./);
  });
  it('apariencia: elige una de las 5 plantillas con vista previa y guarda la configuración', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaCatalogo, { sub: 'apariencia' }));
    const u = userEvent.setup();
    const grupo = await screen.findByRole('group', { name: 'Plantilla activa' });
    expect(within(grupo).getAllByRole('radio')).toHaveLength(5);
    expect(within(grupo).getAllByRole('img').length).toBe(10);
    await u.click(within(grupo).getByRole('radio', { name: /Ciruela/ }));
    await u.clear(screen.getByLabelText(/WhatsApp de la tienda/));
    await u.type(screen.getByLabelText(/WhatsApp de la tienda/), '59171112222');
    await u.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    expect(await screen.findByText(/Apariencia guardada/)).toBeTruthy();
    const c = await e.api.llamar('leerConfigSitio', {});
    expect(c?.plantillaActiva).toBe('ciruela');
    expect(c?.whatsappNovuchat).toBe('59171112222');
  });
  it('exportar: el Catálogo ya no exporta ni importa; deja un enlace a Inventario', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaCatalogo, { sub: 'exportar' }));
    expect(await screen.findByRole('link', { name: 'Importar o exportar productos (en Inventario)' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Importar o exportar productos (en Inventario)' }).getAttribute('href')).toBe('#/inventario/csv');
    expect(screen.queryByLabelText('Archivo a importar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Exportar productos (CSV)' })).toBeNull();
  });
});

const regionAvisos = (tipo: 'estado' | 'error-visual'): HTMLElement => document.querySelector(`[data-region="avisos-${tipo}"]`) as HTMLElement;

describe('usuarios: avisos, motivos y datos ausentes', () => {
  it('el resultado se anuncia en el aviso compartido', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    await u.selectOptions(await screen.findByLabelText('Rol de caj@ejemplo.test'), 'sup');
    await u.click(screen.getAllByRole('button', { name: 'Guardar rol' })[1] as HTMLElement);
    await waitFor(() => expect(regionAvisos('estado').textContent).toContain('Rol actualizado'));
  });
  it('un error se ve en la sección donde se actuó y también en el aviso compartido', async () => {
    const e = crearEntorno('adm');
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) =>
      n === 'quitarRol' ? Promise.reject(new ErrorApi('failed-precondition', 'x', { codigo: 'ultimo-adm' })) : llamar(n, x)) as never);
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    await u.click((await screen.findAllByRole('button', { name: 'Quitar acceso' }))[0] as HTMLElement);
    await u.click(screen.getByRole('button', { name: 'Sí, quitar' }));
    const local = await screen.findByRole('alert');
    expect(local.textContent).toContain('No se puede quitar al último administrador.');
    expect(local.closest('section')?.querySelector('h2')?.textContent).toContain('Personas con acceso');
    expect(regionAvisos('error-visual').textContent).toContain('No se puede quitar al último administrador.');
  });
  it('un error al agregar aparece junto a «Agregar», no en la otra tarjeta', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('quitarRol', { uid: 'u-sup' });
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) =>
      n === 'invitarUsuario' ? Promise.reject(new ErrorApi('unavailable', 'x')) : llamar(n, x)) as never);
    ver(e, h(PantallaUsuarios, {}));
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/Correo de la persona/), 'alguien@ejemplo.test');
    await u.click(screen.getByRole('button', { name: /^Agregar como/ }));
    const local = await screen.findByRole('alert');
    expect(local.closest('section')?.querySelector('h2')?.textContent).toBe('Agregar a una persona');
    expect(regionAvisos('error-visual').textContent).not.toBe('');
  });
  it('«Agregar» apagado dice por qué y no envía', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('quitarRol', { uid: 'u-sup' });
    ver(e, h(PantallaUsuarios, {}));
    const boton = await screen.findByRole('button', { name: /^Agregar como/ });
    expect(boton.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Escriba el correo de la persona')).toBeTruthy();
    await userEvent.setup().click(boton);
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('invitarUsuario');
    await userEvent.setup().type(screen.getByLabelText(/Correo de la persona/), 'a@ejemplo.test');
    expect(screen.queryByText('Escriba el correo de la persona')).toBeNull();
  });
  it('«Guardar rol» sin cambios dice por qué (descripción accesible)', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaUsuarios, {}));
    const boton = (await screen.findAllByRole('button', { name: 'Guardar rol' }))[0] as HTMLElement;
    expect(boton.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(boton.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Cambie el rol para guardar');
  });
  it('el tope de usuarios es el que devuelve el servidor, no la constante', async () => {
    const e = crearEntorno('adm');
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation((async (n: string, x: unknown) => {
      const r = await llamar(n, x);
      return n === 'obtenerTablero' ? { ...(r as { uso: object }), uso: { ...(r as { uso: object }).uso, usuarios: { usados: 3, tope: 5 } } } : r;
    }) as never);
    ver(e, h(PantallaUsuarios, {}));
    expect(await screen.findByText(/El plan incluye 5 usuarios\./)).toBeTruthy();
    expect(await screen.findByText('Personas con acceso (3 de 5)')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Agregar como/ })).toBeTruthy();
  });
  it('el tope de usuarios sale del dato y no de un texto fijo', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaUsuarios, {}));
    expect(await screen.findByText(/El plan incluye 3 usuarios\./)).toBeTruthy();
    expect(screen.queryByText(/incluye tres/)).toBeNull();
  });
  it('una cuenta sin correo no se pinta como «null» y no rompe el alta', async () => {
    const e = crearEntorno('adm');
    e.api.estado.usuarios = e.api.estado.usuarios.filter((x) => x.uid !== 'u-sup' && x.uid !== 'u-caj');
    e.api.estado.usuarios.unshift({ uid: 'u-sc', correo: null as never, rol: 'caj', verificado: true });
    ver(e, h(PantallaUsuarios, {}));
    expect(await screen.findByText('Sin correo registrado')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/null|undefined/);
    expect(screen.getByLabelText('Rol de Sin correo registrado')).toBeTruthy();
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/Correo de la persona/), 'adm@ejemplo.test');
    await u.click(screen.getByRole('button', { name: /^Agregar como/ }));
    expect(await screen.findByText(/ya tiene acceso/)).toBeTruthy();
    // Y un correo nuevo, con una cuenta de correo nulo en la lista del servicio: se invita, no se rompe.
    await u.clear(screen.getByLabelText(/Correo de la persona/));
    await u.type(screen.getByLabelText(/Correo de la persona/), 'nadie@ejemplo.test');
    await u.click(screen.getByRole('button', { name: /^Agregar como/ }));
    expect(await screen.findByText(/Enviamos un correo a nadie@ejemplo.test/)).toBeTruthy();
  });
});

describe('configuración: avisos, motivos y cambios sin guardar', () => {
  const conGuardia = async (e: Entorno, sub: 'negocio' | 'recibo'): Promise<void> => {
    window.location.hash = '#/configuracion';
    // Deja correr los eventos de hash pendientes (de la prueba anterior y de esta) antes de montar.
    await new Promise((r) => setTimeout(r, 20));
    render(e.envolver(h(ProveedorGuardia, null, h('div', null, h('a', { href: '#/otra' }, 'Otra pantalla'), h(PantallaConfiguracion, { sub, plantillaRecibo: PestanaPlantillaRecibo })))));
  };
  const irA = (): void => (document.querySelector('a[href="#/otra"]') as HTMLElement).click();
  afterEach(() => { window.location.hash = ''; });

  it('«Configuración guardada» sale por el aviso compartido y se retira al cambiar algo', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Punto de venta' });
    await u.type(campo('Dirección'), ' 1');
    await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
    await waitFor(() => expect(regionAvisos('estado').textContent).toContain('Datos del negocio guardados'));
    await u.type(campo('Teléfono'), '7');
    await waitFor(() => expect(regionAvisos('estado').textContent).not.toContain('Datos del negocio guardados'));
  });
  it('cambiar un color también retira el «guardado»', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Punto de venta' });
    await u.click(screen.getByRole('button', { name: 'Guardar configuración' }));
    await waitFor(() => expect(regionAvisos('estado').textContent).toContain('Configuración guardada.'));
    fireEvent.input(campo('Color primario'), { target: { value: '#112233' } });
    await waitFor(() => expect(regionAvisos('estado').textContent).not.toContain('Configuración guardada.'));
  });
  it('un error al guardar se ve junto al botón y en el aviso compartido', async () => {
    const e = crearEntorno('adm');
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) =>
      n === 'guardarConfigPos' ? Promise.reject(new ErrorApi('failed-precondition', 'No se pudo guardar la configuración.')) : llamar(n, x)) as never);
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    await screen.findByRole('heading', { name: 'Punto de venta' });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Guardar configuración' }));
    const local = await screen.findByRole('alert');
    expect(regionAvisos('error-visual').textContent).toContain('No se pudo guardar la configuración.');
    expect(local.textContent).toContain('No se pudo guardar la configuración.');
  });
  it('los botones apagados dicen por qué', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Punto de venta' });
    await u.clear(campo(/^Nombre del negocio/));
    expect(screen.getByText('Escriba el nombre del negocio')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarConfigPos');
    await u.type(campo(/^Nombre del negocio/), 'Tienda');
    await u.click(screen.getByLabelText('Efectivo'));
    await u.click(screen.getByLabelText('QR'));
    await u.click(screen.getByLabelText('Transferencia'));
    await u.click(screen.getByLabelText('Crédito'));
    expect(screen.getByText('Habilite al menos un medio de pago')).toBeTruthy();
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarConfigPos');
    await u.click(screen.getByRole('button', { name: 'Guardar configuración' }));
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarConfigPos');
  });
  it('el logo sin https y el NIT de 21 dígitos: el formulario avisa y no llama al servidor', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Punto de venta' });
    await u.type(campo(/^Logo por dirección web/), 'http://sitio.test/logo.png');
    expect(screen.getAllByText(/debe empezar con https:\/\//).length).toBeGreaterThan(0);
    await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
    await u.clear(campo(/^Logo por dirección web/));
    await u.clear(campo('NIT'));
    await u.type(campo('NIT'), '1'.repeat(21));
    expect(screen.getAllByText(MENSAJE_NIT).length).toBeGreaterThan(0);
    await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarConfigPos');
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarPlantilla');
    await u.clear(campo('NIT'));
    await u.type(campo('NIT'), '12a45');
    expect(screen.getAllByText(MENSAJE_NIT).length).toBeGreaterThan(0);
    await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarConfigPos');
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarPlantilla');
  });
  it('Enter con el nombre vacío no envía nada', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Punto de venta' });
    await u.clear(campo(/^Nombre del negocio/));
    await u.type(campo('Dirección'), 'x{Enter}');
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarConfigPos');
    expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarPlantilla');
  });
  it('la plantilla del recibo ya no pide el nombre ni el logo: se editan en «Datos del negocio»', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'recibo', plantillaRecibo: PestanaPlantillaRecibo }));
    await screen.findByLabelText('Pie de página');
    expect(screen.queryByLabelText(/^Nombre del negocio/)).toBeNull();
    expect(screen.queryByLabelText(/logo/)).toBeNull();
  });
  it('sin cambios no hay pregunta al salir', async () => {
    const e = crearEntorno('adm');
    await conGuardia(e, 'negocio');
    await screen.findByRole('heading', { name: 'Punto de venta' });
    irA();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(window.location.hash).toBe('#/otra'));
  });
  it('con cambios sin guardar pregunta antes de salir', async () => {
    const e = crearEntorno('adm');
    await conGuardia(e, 'negocio');
    await screen.findByRole('heading', { name: 'Punto de venta' });
    await userEvent.setup().type(campo('Dirección'), ' 2');
    irA();
    expect(await screen.findByRole('dialog', { name: '¿Salir sin guardar?' })).toBeTruthy();
    expect(window.location.hash).toBe('#/configuracion');
  });
  it('tras guardar ya no pregunta', async () => {
    const e = crearEntorno('adm');
    await conGuardia(e, 'negocio');
    const u = userEvent.setup();
    await screen.findByRole('heading', { name: 'Punto de venta' });
    await u.type(campo('Dirección'), ' 2');
    await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
    await waitFor(() => expect(regionAvisos('estado').textContent).toContain('Datos del negocio guardados'));
    irA();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(window.location.hash).toBe('#/otra'));
  });
  it('la plantilla del recibo también protege los cambios sin guardar', async () => {
    const e = crearEntorno('adm');
    await conGuardia(e, 'recibo');
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Pie de página'), ' Gracias.');
    irA();
    expect(await screen.findByRole('dialog', { name: '¿Salir sin guardar?' })).toBeTruthy();
  });
  describe('datos del negocio, una sola vez', () => {
    const rechazar = (e: Entorno, accion: string, mensaje: string, vecesQueFalla = 1): void => {
      const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
      let fallos = 0;
      vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) =>
        n === accion && fallos++ < vecesQueFalla ? Promise.reject(new ErrorApi('failed-precondition', mensaje)) : llamar(n, x)) as never);
    };
    it('hay una sola sección con nombre, dirección, teléfono, NIT y logo, y ninguna otra los repite', async () => {
      const e = crearEntorno('adm');
      ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
      await screen.findByRole('heading', { name: 'Datos del negocio' });
      for (const etiqueta of [/^Nombre del negocio/, 'Dirección', 'Teléfono', 'NIT', /logo/]) expect(screen.getAllByLabelText(etiqueta)).toHaveLength(1);
      cleanup();
      ver(e, h(PantallaConfiguracion, { sub: 'recibo', plantillaRecibo: PestanaPlantillaRecibo }));
      await screen.findByLabelText('Pie de página');
      for (const etiqueta of [/^Nombre del negocio/, 'Dirección', 'Teléfono', 'NIT', /logo/]) expect(screen.queryByLabelText(etiqueta)).toBeNull();
    });
    describe('logo subido', () => {
      const BASE = 'https://medios.ejemplo.test';
      afterEach(() => vi.unstubAllEnvs());
      const subirLogo = async (e: Entorno): Promise<void> => {
        const id = uuid();
        await e.api.llamar('reservarSubidaLogo', { subidaId: id, bytes: 100 });
        await e.api.llamar('finalizarSubidaLogo', { subidaId: id });
      };
      const seccion = async (e: Entorno): Promise<void> => {
        ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
        await screen.findByRole('heading', { name: 'Datos del negocio' });
        await waitFor(() => expect(document.querySelector('[data-prueba^="logo-"]')).not.toBeNull());
      };
      it('con logo subido lo muestra como imagen con su texto y deja la dirección web de respaldo', async () => {
        vi.stubEnv('VITE_MEDIOS_BASE_URL', `${BASE}/`);
        const e = crearEntorno('adm');
        await subirLogo(e);
        await seccion(e);
        const img = screen.getByAltText('Logo del negocio') as HTMLImageElement;
        expect(img.getAttribute('src')).toMatch(new RegExp(`^${BASE}/_negocio/logo-[0-9a-f-]+\\.webp$`));
        expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
        expect(img.getAttribute('width')).toBe('96');
        const enlace = screen.getByRole('link', { name: 'Catálogo y sitio → Apariencia' });
        expect(enlace.getAttribute('href')).toBe('#/catalogo/apariencia');
        expect(screen.getByText(/Este logo se sube en/)).toBeTruthy();
        expect(screen.getAllByLabelText(/logo/)).toHaveLength(1);
      });
      it('sin logo subido pero con dirección escrita conserva el campo como respaldo y avisa que se puede subir un archivo', async () => {
        const e = crearEntorno('adm');
        await e.api.llamar('guardarConfigPos', { config: { ...(await e.api.llamar('leerConfigPos', {})), logoUrl: 'https://logos.ejemplo.test/a.png' } });
        await seccion(e);
        expect((campo(/logo/) as HTMLInputElement).value).toBe('https://logos.ejemplo.test/a.png');
        expect(screen.queryByAltText('Logo del negocio')).toBeNull();
        expect(document.querySelector('[data-prueba="logo-sin-subir"]')?.textContent).toContain('Puede subir un archivo en Catálogo y sitio');
      });
      it('sin logo ni dirección dice que no hay logo subido', async () => {
        const e = crearEntorno('adm');
        await seccion(e);
        expect(document.querySelector('[data-prueba="logo-sin-subir"]')?.textContent).toContain('Sin logo subido');
        expect(screen.queryByAltText('Logo del negocio')).toBeNull();
      });
      it('si la imagen no carga, muestra el texto del caso y no un ícono roto', async () => {
        vi.stubEnv('VITE_MEDIOS_BASE_URL', BASE);
        const e = crearEntorno('adm');
        await subirLogo(e);
        await seccion(e);
        fireEvent.error(screen.getByAltText('Logo del negocio'));
        await waitFor(() => expect(screen.queryByAltText('Logo del negocio')).toBeNull());
        expect(document.querySelector('[data-prueba="logo-sin-subir"]')?.textContent).toContain('Sin logo subido');
      });
      it('una ruta maliciosa o una base ausente no pintan ninguna imagen', async () => {
        vi.stubEnv('VITE_MEDIOS_BASE_URL', BASE);
        for (const ruta of ['../secreto/logo.webp', 'a/./b.webp', 'a/%2e%2e/b.webp', '/abs.webp', 'a b.webp', 'https://malo.test/x.webp', '']) {
          cleanup();
          const e = crearEntorno('adm');
          await subirLogo(e);
          const logo = e.api.estado.logo as NonNullable<typeof e.api.estado.logo>;
          e.api.estado.logo = { ...logo, medio: { ...logo.medio, versiones: logo.medio.versiones.map((v) => ({ ...v, ruta })) } };
          await seccion(e);
          expect(document.querySelector('img'), ruta).toBeNull();
          expect(document.querySelector('[data-prueba="logo-subido"]')).not.toBeNull();
        }
        cleanup();
        vi.stubEnv('VITE_MEDIOS_BASE_URL', '');
        const e = crearEntorno('adm');
        await subirLogo(e);
        await seccion(e);
        expect(document.querySelector('img')).toBeNull();
      });
      it('si la acción falla (módulo apagado o error) dice «Sin logo subido» y la pantalla sigue entera', async () => {
        const e = crearEntorno('adm');
        const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
        vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) =>
          n === 'leerLogo' ? Promise.reject(new ErrorApi('permission-denied', 'Módulo apagado')) : llamar(n, x)) as never);
        await seccion(e);
        expect(document.querySelector('[data-prueba="logo-no-disponible"]')?.textContent).toBe('Sin logo subido');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(campo('NIT')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Guardar datos del negocio' })).toBeTruthy();
      });
    });
    it('al guardar escribe en la caja y en la plantilla, y conserva lo demás de cada una', async () => {
      const e = crearEntorno('adm');
      ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
      const u = userEvent.setup();
      await screen.findByRole('heading', { name: 'Datos del negocio' });
      await u.clear(campo('NIT'));
      await u.type(campo('NIT'), '12345');
      await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
      await waitFor(() => expect(regionAvisos('estado').textContent).toContain('Datos del negocio guardados. Se usan en la caja y en los recibos nuevos.'));
      expect((await e.api.llamar('leerConfigPos', {})).negocio.nit).toBe('12345');
      const pl = await e.api.llamar('leerPlantilla', {});
      expect(pl.negocio.nit).toBe('12345');
      expect(pl.pie).toBe('Comprobante no fiscal.');
    });
    it('si falla la plantilla, dice que la caja quedó guardada y reintenta solo la plantilla', async () => {
      const e = crearEntorno('adm');
      rechazar(e, 'guardarPlantilla', 'La plantilla no se pudo guardar.');
      ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
      const u = userEvent.setup();
      await screen.findByRole('heading', { name: 'Datos del negocio' });
      await u.type(campo('Dirección'), ' 9');
      await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
      const alerta = await screen.findByRole('alert');
      expect(alerta.textContent).toBe('Los datos del negocio se guardaron en la configuración de la caja, pero no en la plantilla de recibos: La plantilla no se pudo guardar.');
      expect((await e.api.llamar('leerConfigPos', {})).negocio.direccion).toBe('Calle Ejemplo 123 9');
      expect((await e.api.llamar('leerPlantilla', {})).negocio.direccion).toBe('Calle Ejemplo 123');
      expect(screen.queryByRole('button', { name: 'Reintentar en la configuración de la caja' })).toBeNull();
      const cajaAntes = e.api.llamadas.filter((l) => l.nombre === 'guardarConfigPos').length;
      await u.click(screen.getByRole('button', { name: 'Reintentar en la plantilla de recibos' }));
      await waitFor(() => expect(regionAvisos('estado').textContent).toContain('Datos del negocio guardados. Se usan en la caja y en los recibos nuevos.'));
      expect((await e.api.llamar('leerPlantilla', {})).negocio.direccion).toBe('Calle Ejemplo 123 9');
      expect(e.api.llamadas.filter((l) => l.nombre === 'guardarConfigPos')).toHaveLength(cajaAntes);
      expect(screen.queryByRole('button', { name: /Reintentar/ })).toBeNull();
    });
    it('si falla la caja, dice que la plantilla quedó guardada y reintenta solo la caja', async () => {
      const e = crearEntorno('adm');
      rechazar(e, 'guardarConfigPos', 'La caja no se pudo guardar.');
      ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
      const u = userEvent.setup();
      await screen.findByRole('heading', { name: 'Datos del negocio' });
      await u.type(campo('Teléfono'), '1');
      await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
      expect((await screen.findByRole('alert')).textContent).toBe('Los datos del negocio se guardaron en la plantilla de recibos, pero no en la configuración de la caja: La caja no se pudo guardar.');
      await u.click(screen.getByRole('button', { name: 'Reintentar en la configuración de la caja' }));
      await waitFor(() => expect(regionAvisos('estado').textContent).toContain('Datos del negocio guardados'));
      expect((await e.api.llamar('leerConfigPos', {})).negocio.telefono).toBe('700000001');
    });
    it('con un guardado a medias avisa antes de salir', async () => {
      const e = crearEntorno('adm');
      rechazar(e, 'guardarPlantilla', 'No se pudo.');
      await conGuardia(e, 'negocio');
      const u = userEvent.setup();
      await screen.findByRole('heading', { name: 'Datos del negocio' });
      await u.type(campo('Dirección'), ' 9');
      await u.click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
      await screen.findByRole('alert');
      irA();
      expect(await screen.findByRole('dialog', { name: '¿Salir sin guardar?' })).toBeTruthy();
    });
    it('si la caja y la plantilla traen valores distintos, muestra los de la caja, avisa y no escribe nada', async () => {
      const e = crearEntorno('adm');
      const pl = await e.api.llamar('leerPlantilla', {});
      await e.api.llamar('guardarPlantilla', { plantilla: { ...pl, negocio: { ...pl.negocio, nombre: 'Otro nombre' } } });
      const antes = e.api.llamadas.length;
      ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
      await screen.findByRole('heading', { name: 'Datos del negocio' });
      expect((campo(/^Nombre del negocio/) as HTMLInputElement).value).toBe('Negocio de ejemplo');
      expect(screen.getByText(/tenían datos distintos/)).toBeTruthy();
      expect(e.api.llamadas.slice(antes).map((l) => l.nombre).filter((n) => n.startsWith('guardar'))).toEqual([]);
      await userEvent.setup().click(screen.getByRole('button', { name: 'Guardar datos del negocio' }));
      await waitFor(() => expect(regionAvisos('estado').textContent).toContain('Datos del negocio guardados'));
      expect((await e.api.llamar('leerPlantilla', {})).negocio.nombre).toBe('Negocio de ejemplo');
      expect(screen.queryByText(/tenían datos distintos/)).toBeNull();
    });
    it('«Guardar plantilla» conserva los datos del negocio vigentes, no los cargados al abrir', async () => {
      const e = crearEntorno('adm');
      ver(e, h(PantallaConfiguracion, { sub: 'recibo', plantillaRecibo: PestanaPlantillaRecibo }));
      const u = userEvent.setup();
      await u.type(await screen.findByLabelText('Pie de página'), ' Fin.');
      const pl = await e.api.llamar('leerPlantilla', {});
      await e.api.llamar('guardarPlantilla', { plantilla: { ...pl, negocio: { ...pl.negocio, nombre: 'Nombre nuevo' } } });
      await u.click(screen.getByRole('button', { name: 'Guardar plantilla' }));
      await screen.findByText('Plantilla guardada.');
      const g = await e.api.llamar('leerPlantilla', {});
      expect(g.negocio.nombre).toBe('Nombre nuevo');
      expect(g.pie).toContain('Fin.');
    });
    it('«Guardar plantilla» con el nombre vacío dice que se guarden primero los datos del negocio y no envía', async () => {
      const e = crearEntorno('adm');
      const pl = await e.api.llamar('leerPlantilla', {});
      vi.spyOn(e.api, 'llamar').mockImplementation(((n: string) => n === 'leerPlantilla' ? Promise.resolve({ ...pl, negocio: { ...pl.negocio, nombre: '' } }) : Promise.resolve({})) as never);
      ver(e, h(PantallaConfiguracion, { sub: 'recibo', plantillaRecibo: PestanaPlantillaRecibo }));
      await screen.findByLabelText('Pie de página');
      expect(screen.getByText('Guarde primero los Datos del negocio')).toBeTruthy();
      const b = screen.getByRole('button', { name: 'Guardar plantilla' });
      expect(b.getAttribute('aria-disabled')).toBe('true');
      await userEvent.setup().click(b);
      expect(e.api.llamadas.map((l) => l.nombre)).not.toContain('guardarPlantilla');
    });
    it('sin diferencias no muestra el aviso de divergencia', async () => {
      const e = crearEntorno('adm');
      ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
      await screen.findByRole('heading', { name: 'Datos del negocio' });
      expect(screen.queryByText(/tenían datos distintos/)).toBeNull();
    });
  });
  it('no deja textos internos a la vista', async () => {
    const e = crearEntorno('adm');
    ver(e, h(PantallaConfiguracion, { sub: 'negocio' }));
    await screen.findByRole('heading', { name: 'Punto de venta' });
    expect(document.body.textContent).not.toMatch(/Decisión vigente/);
  });
});
