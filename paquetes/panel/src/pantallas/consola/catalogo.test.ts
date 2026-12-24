// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../../api/errores.js';
import { crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import { ProveedorGuardia } from '../../ui/guardia.js';
import { PantallaCatalogo } from './catalogo.js';
import { BloqueLogo } from './logo-vista.js';
import { PALETAS } from './plantillas-vista.js';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('catálogo: sin exportar', () => {
  it('ya no tiene pestaña Exportar: deja un enlace a Inventario (Importar y exportar)', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(PantallaCatalogo, { sub: 'exportar' })));
    expect(screen.queryByRole('link', { name: 'Exportar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Exportar productos (CSV)' })).toBeNull();
    expect(screen.queryByLabelText('Archivo a importar')).toBeNull();
    const enlace = screen.getByRole('link', { name: 'Importar o exportar productos (en Inventario)' });
    expect(enlace.getAttribute('href')).toBe('#/inventario/csv');
  });
});

describe('catálogo: fecha de la última publicación', () => {
  it('si el sistema publicó solo después de la manual, muestra esa fecha y dice que fue automática', async () => {
    const e = crearEntorno('adm');
    const api = e.api as unknown as { llamar: (a: string, d: unknown) => Promise<Record<string, unknown>> };
    const real = api.llamar.bind(api);
    vi.spyOn(api, 'llamar').mockImplementation(async (a, d) => {
      const r = await real(a, d);
      return a === 'obtenerTablero'
        ? { ...r, publicadoEn: '2026-11-25T10:00:00.000Z', publicadoAutomatico: { en: '2026-11-25T20:07:00.000Z', motivo: 'producto' } }
        : r;
    });
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    await waitFor(() => expect(document.querySelector('[data-prueba="ultima-publicacion"]')).not.toBeNull());
    expect(document.querySelector('[data-prueba="ultima-publicacion"]')?.textContent ?? '').toMatch(/\(automática, por un cambio en un producto\)/);
  });
});

describe('catálogo: fecha de la última publicación (logo)', () => {
  it('una publicación automática por el logo lo dice', async () => {
    const e = crearEntorno('adm');
    const api = e.api as unknown as { llamar: (a: string, d: unknown) => Promise<Record<string, unknown>> };
    const real = api.llamar.bind(api);
    vi.spyOn(api, 'llamar').mockImplementation(async (a, d) => {
      const r = await real(a, d);
      return a === 'obtenerTablero' ? { ...r, publicadoEn: '2026-11-25T10:00:00.000Z', publicadoAutomatico: { en: '2026-11-25T20:07:00.000Z', motivo: 'logo' } } : r;
    });
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    await waitFor(() => expect(document.querySelector('[data-prueba="ultima-publicacion"]')?.textContent ?? '').toMatch(/\(automática, al cambiar el logo\)/));
  });
});

describe('catálogo: mercados declarados', () => {
  it('el tenant de referencia ve los nombres de sus mercados', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    expect(await screen.findByText(/Bolivia:/)).toBeTruthy();
    expect(screen.getByText(/Argentina:/)).toBeTruthy();
  });
  it('un id de mercado no declarado se muestra tal cual', async () => {
    const e = crearEntorno('adm', undefined, { comercial: { mercados: [{ id: 'BO', nombre: 'Bolivia', monedaVenta: 'BOB', monedaBase: 'USD', tieneTipoCambio: true }], monedasCaja: ['BOB'] } });
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    expect(await screen.findByText(/Bolivia:/)).toBeTruthy();
    expect(screen.getByText(/AR:/)).toBeTruthy();
  });
  it('mientras la configuración comercial carga, no muestra mercados', async () => {
    const e = crearEntorno('adm');
    vi.spyOn(e.api, 'llamar').mockImplementation((() => new Promise(() => undefined)) as never);
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    expect(screen.queryByText(/Bolivia:|BO:/)).toBeNull();
    expect(document.body.textContent ?? '').toMatch(/Cargando/);
  });
  it('si la configuración comercial falla, muestra el error y no ids crudos', async () => {
    const e = crearEntorno('adm');
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) => (n === 'configuracionComercial' ? Promise.reject(new Error('falla comercial')) : llamar(n, x))) as never);
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    await waitFor(() => expect(document.querySelector('[role="alert"], .alerta')).not.toBeNull());
    expect(screen.queryByText(/BO:|AR:/)).toBeNull();
  });
});

describe('catálogo: tablero', () => {
  it('la fecha de publicación se llama «Última publicación del sitio»', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    expect(await screen.findByText('Última publicación del sitio')).toBeTruthy();
    expect(screen.getByText('Todavía no se publicó')).toBeTruthy();
    expect(screen.queryByText('Publicado')).toBeNull();
  });
});

describe('catálogo: apariencia', () => {
  const ver = (e: Entorno): void => void render(e.envolver(h(ProveedorGuardia, null, h(PantallaCatalogo, { sub: 'apariencia' }))));
  const subirFoto = async (e: Entorno): Promise<void> => {
    const r = await e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'tv-55', tipo: 'foto', bytes: 10 });
    await e.api.llamar('finalizarSubida', { subidaId: r.subidaId });
  };
  const agregarFoto = async (u: ReturnType<typeof userEvent.setup>): Promise<void> => {
    await u.type(await screen.findByRole('combobox', { name: 'Producto de la foto' }), 'Televisor');
    await u.click(await screen.findByRole('option', { name: /Televisor/ }));
    await u.click(await screen.findByRole('button', { name: /^Agregar foto/ }));
  };
  const whatsapp = (): HTMLElement => screen.getByLabelText(/WhatsApp de la tienda/);

  it('un número con 0 después del código de país avisa que parece de prueba, sin bloquear el guardado', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await screen.findByRole('button', { name: 'Guardar apariencia' });
    expect(screen.queryByText(/parece de prueba/)).toBeNull();
    await u.clear(whatsapp());
    await u.type(whatsapp(), '59100000001');
    expect(screen.getByText(/Este número parece de prueba \(un 0 después del código de país\): WhatsApp no lo acepta\. Escriba el número real de la tienda\./)).toBeTruthy();
    expect(whatsapp().getAttribute('aria-invalid')).not.toBe('true');
    expect((await screen.findByRole('button', { name: 'Guardar apariencia' })).getAttribute('aria-disabled')).not.toBe('true');
    await u.clear(whatsapp());
    await u.type(whatsapp(), '59170000001');
    expect(screen.queryByText(/parece de prueba/)).toBeNull();
  });

  it('mientras falta el WhatsApp, «Guardar apariencia» dice por qué y no guarda; el error va junto al campo', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    const guardar = await screen.findByRole('button', { name: 'Guardar apariencia' });
    expect(guardar.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('No hay cambios por guardar.')).toBeTruthy();
    await u.clear(whatsapp());
    expect(screen.getByText(/Escriba el WhatsApp de la tienda/)).toBeTruthy();
    await u.click(guardar);
    expect(e.api.llamadas.some((l) => l.nombre === 'guardarConfigSitio')).toBe(false);
    await u.type(whatsapp(), '123');
    expect(whatsapp().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(/Use solo dígitos, con código de país/)).toBeTruthy();
  });

  it('sin WhatsApp en el servidor, un cambio solo en el carrusel se guarda', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('guardarConfigSitio', { config: { plantillaActiva: 'cielo', whatsappNovuchat: '59171112222', medicion: {} } });
    await subirFoto(e);
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) => (n === 'leerConfigSitio' ? Promise.resolve({ plantillaActiva: 'cielo', whatsappNovuchat: '', medicion: {} }) : llamar(n, x))) as never);
    ver(e);
    const u = userEvent.setup();
    await agregarFoto(u);
    await u.click(await screen.findByRole('button', { name: 'Guardar apariencia' }));
    expect(await screen.findByText(/Apariencia guardada/)).toBeTruthy();
    expect(e.api.llamadas.filter((l) => l.nombre === 'guardarConfigSitio')).toHaveLength(1);
    expect(e.api.llamadas.filter((l) => l.nombre === 'guardarCarrusel')).toHaveLength(1);
  });

  it('lo guardado sale del borrador al llegar los datos nuevos: el campo no vuelve al valor viejo', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await screen.findByRole('button', { name: 'Guardar apariencia' });
    await u.clear(whatsapp());
    await u.type(whatsapp(), '59171112222');
    await u.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    expect(await screen.findByText(/Apariencia guardada/)).toBeTruthy();
    expect((whatsapp() as HTMLInputElement).value).toBe('59171112222');
    await waitFor(() => expect(e.api.llamadas.filter((l) => l.nombre === 'leerConfigSitio').length).toBeGreaterThan(1));
    expect(screen.getByText('No hay cambios por guardar.')).toBeTruthy();
  });

  it('el WhatsApp de la página Contacto y el convertidor se guardan con «Guardar apariencia»', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await screen.findByRole('button', { name: 'Guardar apariencia' });
    const contacto = screen.getByLabelText(/WhatsApp de la página Contacto/);
    await u.type(contacto, '123');
    expect(contacto.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(/Corrija el WhatsApp de la página Contacto/)).toBeTruthy();
    await u.clear(contacto);
    await u.type(contacto, '59100000003');
    const casilla = screen.getByLabelText('Mostrar el convertidor de precios en el pie del sitio') as HTMLInputElement;
    expect(casilla.checked).toBe(true);
    await u.click(casilla);
    await u.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    expect(await screen.findByText(/Apariencia guardada/)).toBeTruthy();
    const cfg = await e.api.llamar('leerConfigSitio', {});
    expect(cfg?.whatsappContacto).toBe('59100000003');
    expect(cfg?.mostrarConvertidor).toBe(false);
  });

  it('vaciar el WhatsApp de la página Contacto lo quita de la configuración', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('guardarConfigSitio', { config: { plantillaActiva: 'cielo', whatsappNovuchat: '59171112222', whatsappContacto: '59100000003', medicion: {} } });
    ver(e);
    const u = userEvent.setup();
    await screen.findByRole('button', { name: 'Guardar apariencia' });
    const contacto = screen.getByLabelText(/WhatsApp de la página Contacto/) as HTMLInputElement;
    expect(contacto.value).toBe('59100000003');
    await u.clear(contacto);
    await u.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    expect(await screen.findByText(/Apariencia guardada/)).toBeTruthy();
    expect((await e.api.llamar('leerConfigSitio', {})) ?? {}).not.toHaveProperty('whatsappContacto');
  });

  it('cambiar de plantilla no borra lo editado en el carrusel de la otra', async () => {
    const e = crearEntorno('adm');
    await subirFoto(e);
    ver(e);
    const u = userEvent.setup();
    await agregarFoto(u);
    const alt = await screen.findByLabelText('Texto alternativo de la foto 1');
    await u.clear(alt);
    await u.type(alt, 'Frente del televisor');
    await u.click(screen.getByRole('radio', { name: /Ciruela/ }));
    expect(screen.getByRole('heading', { name: /Carrusel de portada \(Ciruela\)/ })).toBeTruthy();
    expect(screen.queryByLabelText('Texto alternativo de la foto 1')).toBeNull();
    await u.click(screen.getByRole('radio', { name: new RegExp(PALETAS.cielo.nombre) }));
    expect((await screen.findByLabelText('Texto alternativo de la foto 1') as HTMLInputElement).value).toBe('Frente del televisor');
  });

  it('un solo «Guardar apariencia» guarda la plantilla y el carrusel editado', async () => {
    const e = crearEntorno('adm');
    await subirFoto(e);
    ver(e);
    const u = userEvent.setup();
    await agregarFoto(u);
    await u.clear(whatsapp());
    await u.type(whatsapp(), '59171112222');
    expect(screen.getAllByRole('button', { name: /^Guardar/ })).toHaveLength(1);
    await u.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    expect(await screen.findByText(/Apariencia guardada/)).toBeTruthy();
    expect(e.api.llamadas.filter((l) => l.nombre === 'guardarConfigSitio')).toHaveLength(1);
    expect(e.api.llamadas.filter((l) => l.nombre === 'guardarCarrusel')).toHaveLength(1);
    expect((await e.api.llamar('listarCarruseles', {}))[0]?.items).toHaveLength(1);
  });

  it('si el carrusel falla, el aviso dice qué quedó guardado y qué no, y conserva lo escrito', async () => {
    const e = crearEntorno('adm');
    await subirFoto(e);
    ver(e);
    const u = userEvent.setup();
    await agregarFoto(u);
    await u.clear(whatsapp());
    await u.type(whatsapp(), '59171112222');
    const llamar = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) => (n === 'guardarCarrusel' ? Promise.reject(new ErrorApi('unavailable', 'sin conexión')) : llamar(n, x))) as never);
    await u.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    const aviso = await screen.findByText(/Quedó guardado: la plantilla y los datos del sitio\. No quedó guardado: el carrusel de/);
    expect(aviso.textContent).not.toMatch(/Apariencia guardada/);
    expect((await e.api.llamar('leerConfigSitio', {}))?.whatsappNovuchat).toBe('59171112222');
    expect(await e.api.llamar('listarCarruseles', {})).toHaveLength(0);
    expect(screen.getByLabelText('Texto alternativo de la foto 1')).toBeTruthy();
  });

  it('con cambios sin guardar, cerrar la pestaña pregunta; sin cambios, no', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await screen.findByRole('button', { name: 'Guardar apariencia' });
    const cierre = (): boolean => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(cierre()).toBe(false);
    await u.type(whatsapp(), '5917');
    await waitFor(() => expect(cierre()).toBe(true));
  });
});

const BASE_MEDIOS = 'https://medios.ejemplo.test';
/** Hace que `listarMedios` entregue versiones WebP, como el servidor tras procesar la foto. */
const conVersiones = (e: Entorno): void => {
  const original = e.api.llamar.bind(e.api) as (n: string, d: unknown) => Promise<unknown>;
  vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: unknown) =>
    original(n, d).then((r) => (n === 'listarMedios' ? (r as { id: string }[]).map((m) => ({ ...m, versiones: [{ clase: 'imagen', lado: 960, formato: 'webp', ruta: `t/${m.id}-960.webp`, bytes: 9 }, { clase: 'imagen', lado: 480, formato: 'webp', ruta: `t/${m.id}-480.webp`, bytes: 5 }] })) : r))) as never);
};

describe('catálogo: miniaturas del carrusel', () => {
  const ver = (e: Entorno): void => void render(e.envolver(h(ProveedorGuardia, null, h(PantallaCatalogo, { sub: 'apariencia' }))));
  const preparar = async (e: Entorno): Promise<string> => {
    const r = await e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'tv-55', tipo: 'foto', bytes: 10 });
    await e.api.llamar('finalizarSubida', { subidaId: r.subidaId });
    return r.subidaId;
  };
  const elegir = async (u: ReturnType<typeof userEvent.setup>): Promise<void> => {
    await u.type(await screen.findByRole('combobox', { name: 'Producto de la foto' }), 'Televisor');
    await u.click(await screen.findByRole('option', { name: /Televisor/ }));
  };

  it('muestra la miniatura al elegir y al agregar la foto al carrusel', async () => {
    vi.stubEnv('VITE_MEDIOS_BASE_URL', BASE_MEDIOS);
    const e = crearEntorno('adm');
    const id = await preparar(e);
    conVersiones(e);
    ver(e);
    const u = userEvent.setup();
    await elegir(u);
    const boton = await screen.findByRole('button', { name: /^Agregar foto/ });
    expect(boton.querySelector('img')?.getAttribute('src')).toBe(`${BASE_MEDIOS}/t/${id}-480.webp`);
    await u.click(boton);
    const item = (await screen.findByLabelText('Texto alternativo de la foto 1')).closest('li');
    expect(item?.querySelector('img')?.getAttribute('src')).toBe(`${BASE_MEDIOS}/t/${id}-480.webp`);
    expect(item?.querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('sin base muestra el respaldo con el orden y las medidas', async () => {
    vi.stubEnv('VITE_MEDIOS_BASE_URL', '');
    const e = crearEntorno('adm');
    await preparar(e);
    conVersiones(e);
    ver(e);
    const u = userEvent.setup();
    await elegir(u);
    await u.click(await screen.findByRole('button', { name: /^Agregar foto/ }));
    const item = (await screen.findByLabelText('Texto alternativo de la foto 1')).closest('li');
    expect(item?.querySelector('img')).toBeNull();
    expect(item?.querySelector('[data-respaldo]')?.textContent).toMatch(/n\.º 1 · 1200 × 800/);
  });

  it('tras recargar, las fotos ya guardadas del carrusel muestran su miniatura', async () => {
    vi.stubEnv('VITE_MEDIOS_BASE_URL', BASE_MEDIOS);
    const e = crearEntorno('adm');
    const id = await preparar(e);
    await e.api.llamar('guardarFicha', { productoId: 'tv-55', ficha: { slug: 'tv-55', descripcion: 'Televisor.', garantia: '12 meses', medios: [{ medioId: id, alt: 'Frente del televisor' }], seo: { titulo: 'Televisor', descripcion: '' }, estado: 'borrador' } as never });
    const cfg = await e.api.llamar('leerConfigSitio', {});
    await e.api.llamar('guardarCarrusel', { carrusel: { plantilla: (cfg as NonNullable<typeof cfg>).plantillaActiva, items: [{ medioId: id, alt: 'Frente del televisor' }] } });
    conVersiones(e);
    ver(e);
    const item = (await screen.findByLabelText('Texto alternativo de la foto 1')).closest('li');
    await waitFor(() => expect(item?.querySelector('img')?.getAttribute('src')).toBe(`${BASE_MEDIOS}/t/${id}-480.webp`));
  });

  it('con 40 productos, la foto del producto 35 en el carrusel muestra su miniatura con una sola lectura de medios', async () => {
    vi.stubEnv('VITE_MEDIOS_BASE_URL', BASE_MEDIOS);
    const e = crearEntorno('adm');
    const productos = await e.api.llamar('listarProductos', {});
    const base = productos[0] as NonNullable<(typeof productos)[number]>;
    const muchos = Array.from({ length: 40 }, (_, i) => ({ ...base, id: `prod-${String(i + 1).padStart(2, '0')}`, nombre: `Producto ${String(i + 1)}` }));
    const original = e.api.llamar.bind(e.api) as (n: string, d: unknown) => Promise<unknown>;
    const id = await preparar(e);
    const medio = { id, productoId: 'prod-35', tipo: 'foto', bytesOriginal: 10, ancho: 1200, alto: 800, creadoEn: 0, por: 'u', versiones: [{ clase: 'imagen', lado: 480, formato: 'webp', ruta: `t/${id}-480.webp`, bytes: 5 }] };
    const ficha = { slug: 'p35', descripcion: '', garantia: '', medios: [{ medioId: id, alt: 'x' }], seo: { titulo: 'p', descripcion: '' }, estado: 'borrador' };
    const cfg = await e.api.llamar('leerConfigSitio', {});
    await e.api.llamar('guardarCarrusel', { carrusel: { plantilla: (cfg as NonNullable<typeof cfg>).plantillaActiva, items: [{ medioId: id, alt: 'Foto 35' }] } });
    const lecturas: string[] = [];
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: unknown) => {
      if (n === 'listarProductos') return Promise.resolve(muchos);
      if (n === 'listarFichas') return Promise.resolve([{ productoId: 'prod-35', ficha }]);
      if (n === 'listarMedios') { lecturas.push((d as { productoId: string }).productoId); return Promise.resolve((d as { productoId: string }).productoId === 'prod-35' ? [medio] : []); }
      return original(n, d);
    }) as never);
    ver(e);
    const item = (await screen.findByLabelText('Texto alternativo de la foto 1')).closest('li');
    await waitFor(() => expect(item?.querySelector('img')?.getAttribute('src')).toBe(`${BASE_MEDIOS}/t/${id}-480.webp`));
    // Aparte de la carpeta de la portada (fotos propias), solo se lee el producto de la foto del carrusel.
    expect(lecturas.filter((x) => x !== '_portada')).toEqual(['prod-35']);
  });

  it('un fallo que no es de sesión deja el respaldo sin romper la pantalla', async () => {
    vi.stubEnv('VITE_MEDIOS_BASE_URL', BASE_MEDIOS);
    const e = crearEntorno('adm');
    const id = await preparar(e);
    const cfg = await e.api.llamar('leerConfigSitio', {});
    await e.api.llamar('guardarCarrusel', { carrusel: { plantilla: (cfg as NonNullable<typeof cfg>).plantillaActiva, items: [{ medioId: id, alt: 'Frente' }] } });
    const original = e.api.llamar.bind(e.api) as (n: string, d: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: unknown) => (n === 'listarFichas' ? Promise.reject(new ErrorApi('internal', 'falla')) : original(n, d))) as never);
    ver(e);
    const item = (await screen.findByLabelText('Texto alternativo de la foto 1')).closest('li');
    expect(item?.querySelector('[data-respaldo]')).toBeTruthy();
  });
});

describe('catálogo: logo del negocio', () => {
  const ver = (e: Entorno): void => void render(e.envolver(h(ProveedorGuardia, null, h(PantallaCatalogo, { sub: 'apariencia' }))));
  const archivo = (nombre: string, tipo: string, bytes = 10): File => new File([new Uint8Array(bytes)], nombre, { type: tipo });
  const subir = async (nombre = 'logo.png', tipo = 'image/png'): Promise<void> => {
    fireEvent.change(await screen.findByLabelText('Archivo del logo'), { target: { files: [archivo(nombre, tipo)] } });
  };

  it('sin logo: «Subir logo»; subir uno lo muestra y deja «Reemplazar logo» sin tocar «Guardar apariencia»', async () => {
    vi.stubEnv('VITE_MEDIOS_BASE_URL', BASE_MEDIOS);
    const e = crearEntorno('adm');
    ver(e);
    expect(await screen.findByRole('button', { name: 'Subir logo' })).toBeTruthy();
    expect(screen.getByText(/El logo se guarda al subirlo/)).toBeTruthy();
    await subir();
    expect(await screen.findByText(/Logo guardado/)).toBeTruthy();
    const img = (await screen.findByAltText('Logo del negocio')) as HTMLImageElement;
    expect(img.getAttribute('src')).toMatch(new RegExp(`^${BASE_MEDIOS}/_negocio/logo-.*\\.webp$`));
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(screen.getByRole('button', { name: 'Reemplazar logo' })).toBeTruthy();
    expect(e.api.llamadas.some((l) => l.nombre === 'guardarConfigSitio')).toBe(false);
  });
  it('reemplazar deja un solo logo vigente', async () => {
    vi.stubEnv('VITE_MEDIOS_BASE_URL', BASE_MEDIOS);
    const e = crearEntorno('adm');
    ver(e);
    await subir('uno.png', 'image/png');
    await screen.findByAltText('Logo del negocio');
    const primero = e.api.estado.logo?.medio.id;
    await subir('dos.webp', 'image/webp');
    await waitFor(() => expect(e.api.estado.logo?.medio.id).not.toBe(primero));
    expect(e.api.estado.logo).not.toBeNull();
    await waitFor(() => expect((screen.getByAltText('Logo del negocio') as HTMLImageElement).getAttribute('src')).toContain(e.api.estado.logo?.medio.id ?? 'x'));
  });
  it('un archivo demasiado grande se rechaza antes de subir, con su motivo', async () => {
    const e = crearEntorno('adm');
    ver(e);
    await screen.findByLabelText('Archivo del logo');
    const grande = archivo('enorme.png', 'image/png');
    Object.defineProperty(grande, 'size', { value: 3 * 1024 * 1024 });
    fireEvent.change(screen.getByLabelText('Archivo del logo'), { target: { files: [grande] } });
    expect(await screen.findByText(/enorme\.png: El logo «enorme\.png» pesa .* y el máximo es/)).toBeTruthy();
    expect(e.api.llamadas.some((l) => l.nombre === 'reservarSubidaLogo')).toBe(false);
  });
  it('un SVG o un tipo no admitido se rechaza antes de subir', async () => {
    const e = crearEntorno('adm');
    ver(e);
    await subir('marca.svg', 'image/svg+xml');
    expect(await screen.findByText(/es un SVG y no se admite/)).toBeTruthy();
    await subir('doc.pdf', 'application/pdf');
    expect(await screen.findByText(/no es un formato permitido para el logo/)).toBeTruthy();
    expect(e.api.llamadas.some((l) => l.nombre === 'reservarSubidaLogo')).toBe(false);
  });
  it('si el servidor rechaza el archivo, muestra su motivo y no ofrece «Reintentar»', async () => {
    const e = crearEntorno('adm');
    e.api.estado.disparador.rechazo = 'El archivo no es una imagen válida';
    ver(e);
    await subir('roto.png');
    expect(await screen.findByText(/roto\.png: El archivo no es una imagen válida/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Elegir otro archivo' })).toBeTruthy();
    expect(e.api.estado.logo).toBeNull();
  });
  it('quitar pide confirmación y deja sin logo', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await subir();
    await screen.findByRole('button', { name: 'Reemplazar logo' });
    await u.click(screen.getByRole('button', { name: 'Quitar logo' }));
    expect(e.api.estado.logo).not.toBeNull();
    await u.click(screen.getByRole('button', { name: 'Sí, quitar' }));
    expect(await screen.findByText(/Logo quitado/)).toBeTruthy();
    expect(e.api.estado.logo).toBeNull();
    expect(await screen.findByRole('button', { name: 'Subir logo' })).toBeTruthy();
  });
  it('sin base de medios muestra el respaldo de texto', async () => {
    vi.stubEnv('VITE_MEDIOS_BASE_URL', '');
    const e = crearEntorno('adm');
    ver(e);
    await subir();
    expect(await screen.findByText(/la vista previa no está disponible/)).toBeTruthy();
    expect(screen.queryByAltText('Logo del negocio')).toBeNull();
  });
  it('al salir de la pantalla a mitad de la subida no se finaliza ni se avisa', async () => {
    const e = crearEntorno('adm');
    e.api.estado.disparador.demoraMs = Infinity;
    const { unmount } = render(e.envolver(h(ProveedorGuardia, null, h(PantallaCatalogo, { sub: 'apariencia' }))));
    await subir();
    await waitFor(() => expect(e.api.llamadas.some((l) => l.nombre === 'estadoSubidaLogo')).toBe(true));
    unmount();
    await new Promise((r) => setTimeout(r, 400));
    expect(e.api.llamadas.some((l) => l.nombre === 'finalizarSubidaLogo')).toBe(false);
    expect(e.api.estado.logo).toBeNull();
  });
  it('«Subir logo» y «Quitar logo» se deshabilitan entre sí mientras hay una subida o se quita', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await subir();
    await screen.findByRole('button', { name: 'Reemplazar logo' });
    // Subida en curso: el servidor tarda en procesar.
    e.api.estado.disparador.demoraMs = Infinity;
    await subir('otro.png');
    const quitar = await screen.findByRole('button', { name: 'Quitar logo' });
    await waitFor(() => expect((quitar as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByRole('button', { name: 'Reemplazar logo' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Hay una subida en curso')).toBeTruthy();
    void u;
  });
  it('mientras se quita el logo, «Reemplazar logo» queda deshabilitado con su motivo', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const u = userEvent.setup();
    await subir();
    await screen.findByRole('button', { name: 'Reemplazar logo' });
    const original = e.api.llamar.bind(e.api);
    let soltar: () => void = () => undefined;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, d: unknown) => (n === 'quitarLogo' ? new Promise((r) => { soltar = () => r(original(n as never, d as never)); }) : original(n as never, d as never))) as never);
    await u.click(screen.getByRole('button', { name: 'Quitar logo' }));
    await u.click(screen.getByRole('button', { name: 'Sí, quitar' }));
    expect(await screen.findByText('Se está quitando el logo')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reemplazar logo' }).getAttribute('aria-disabled')).toBe('true');
    soltar();
    expect(await screen.findByText(/Logo quitado/)).toBeTruthy();
  });
  it('el supervisor solo ve el logo: sin botones y con el aviso', async () => {
    // La pestaña Apariencia es del administrador; el bloque se prueba solo para el caso de verse con otro rol.
    const e = crearEntorno('sup');
    render(e.envolver(h(BloqueLogo, {})));
    expect(await screen.findByText('Solo el administrador cambia el logo.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /logo/i })).toBeNull();
    expect(screen.queryByLabelText('Archivo del logo')).toBeNull();
  });
});

describe('catálogo: aviso del sitio incompleto', () => {
  const EN = '2026-11-16T10:00:00.000Z';
  it('sin_productos: muestra el texto con la fecha local y el enlace a Inventario', async () => {
    const e = crearEntorno('adm');
    e.api.estado.avisoSitio = { motivo: 'sin_productos', en: EN };
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    const t = await screen.findByText(/El sitio quedó sin productos publicados \(desde el 16\/11\/2026 06:00\)\. Active o publique al menos un producto en Inventario y luego publique el sitio\./);
    expect(t.textContent).not.toContain('2026-11-16T');
    expect(screen.getAllByRole('link', { name: 'Ir a Inventario' }).map((l) => l.getAttribute('href'))).toContain('#/inventario');
  });
  it('sin_fotos: muestra el texto y los enlaces a fichas y carrusel', async () => {
    const e = crearEntorno('adm');
    e.api.estado.avisoSitio = { motivo: 'sin_fotos', en: EN };
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    expect(await screen.findByText(/El sitio quedó sin fotos \(desde el 16\/11\/2026 06:00\)\. Agregue al menos una foto a un producto visible en el sitio y luego publique el sitio\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Agregar fotos a un producto' }).getAttribute('href')).toBe('#/catalogo/fichas');
    expect(screen.getByRole('link', { name: 'Carrusel de la portada' }).getAttribute('href')).toBe('#/catalogo/apariencia');
  });
  it('null: sin alerta', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    await screen.findByRole('heading', { name: 'Sitio' });
    expect(screen.queryByText(/El sitio quedó sin/)).toBeNull();
  });
  it('fecha inválida: se omite el paréntesis', async () => {
    const e = crearEntorno('adm');
    e.api.estado.avisoSitio = { motivo: 'sin_fotos', en: 'no-es-fecha' };
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    expect(await screen.findByText('El sitio quedó sin fotos. Agregue al menos una foto a un producto visible en el sitio y luego publique el sitio.')).toBeTruthy();
  });
  it('el supervisor ve la alerta y el texto de que solo el administrador publica', async () => {
    const e = crearEntorno('sup');
    e.api.estado.avisoSitio = { motivo: 'sin_productos', en: EN };
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    expect(await screen.findByText(/El sitio quedó sin productos publicados/)).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Ir a Inventario' }).map((l) => l.getAttribute('href'))).toContain('#/inventario');
    expect(screen.getByText('Solo el administrador publica.')).toBeTruthy();
  });
  it.each([['adm', 'El módulo de Inventario no está activo.'], ['sup', 'Pida al administrador que active o publique un producto.']] as const)('sin el módulo de Inventario (%s): sin enlace y con el texto alternativo', async (rol, texto) => {
    const e = crearEntorno(rol);
    e.modulos = (e.modulos ?? []).filter((m) => m !== 'inventarios');
    e.api.estado.avisoSitio = { motivo: 'sin_productos', en: EN };
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    await screen.findByText(/El sitio quedó sin productos publicados/);
    expect(screen.queryByRole('link', { name: 'Ir a Inventario' })).toBeNull();
    expect(screen.getByText(texto)).toBeTruthy();
  });
  it('el supervisor con sin_fotos ve solo el enlace a las fichas', async () => {
    const e = crearEntorno('sup');
    e.api.estado.avisoSitio = { motivo: 'sin_fotos', en: EN };
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    await screen.findByText(/El sitio quedó sin fotos/);
    expect(screen.getByRole('link', { name: 'Agregar fotos a un producto' }).getAttribute('href')).toBe('#/catalogo/fichas');
    expect(screen.queryByRole('link', { name: 'Carrusel de la portada' })).toBeNull();
  });
  it('tras publicar, el aviso desaparece', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'cable-hdmi', cambios: { nombre: 'Cable HDMI 2,5 m' } });
    e.api.estado.avisoSitio = { motivo: 'sin_fotos', en: EN };
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    const u = userEvent.setup();
    await screen.findByText(/El sitio quedó sin fotos/);
    await u.click(screen.getByRole('button', { name: 'Publicar el sitio' }));
    await u.click(await screen.findByRole('button', { name: 'Sí, publicar' }));
    expect(await screen.findByText(/Publicación enviada \(versión 1/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/El sitio quedó sin fotos/)).toBeNull());
  });
  it('sin cambios, Publicar está apagado y dice por qué; con cambios, la confirmación da un tiempo honesto', async () => {
    const e = crearEntorno('adm');
    const r1 = render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    await screen.findByText('Cambios sin publicar');
    const u = userEvent.setup();
    expect(screen.getByText('No hay cambios sin publicar.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Publicar el sitio' }) as HTMLButtonElement).disabled).toBe(true);
    r1.unmount();
    await e.api.llamar('actualizarProducto', { operacionId: uuid(), productoId: 'cable-hdmi', cambios: { nombre: 'Cable HDMI 3 m' } });
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    await u.click(await screen.findByRole('button', { name: 'Publicar el sitio' }));
    expect(await screen.findByText(/El sitio se actualiza en unos 3 minutos\./)).toBeTruthy();
    expect(screen.queryByText('No hay cambios sin publicar.')).toBeNull();
  });
});

describe('catálogo: fotos propias de la portada', () => {
  const ver = (e: Entorno): void => void render(e.envolver(h(ProveedorGuardia, null, h(PantallaCatalogo, { sub: 'apariencia' }))));
  const archivo = (nombre: string, tipo: string, bytes = 10): File => new File([new Uint8Array(bytes)], nombre, { type: tipo });
  const subir = async (nombre = 'local.jpg', tipo = 'image/jpeg'): Promise<void> => {
    fireEvent.change(await screen.findByLabelText('Archivo de la foto de portada'), { target: { files: [archivo(nombre, tipo)] } });
  };

  it('subir una foto la agrega al carrusel con el texto alternativo por escribir, y se guarda con «Guardar apariencia»', async () => {
    const e = crearEntorno('adm');
    ver(e);
    expect(await screen.findByRole('button', { name: 'Subir foto a la portada' })).toBeTruthy();
    await subir();
    const campo = await screen.findByLabelText('Texto alternativo de la foto 1');
    expect((campo as HTMLInputElement).value).toBe('');
    const reserva = e.api.llamadas.find((l) => l.nombre === 'reservarSubida');
    expect(reserva?.entrada).toMatchObject({ productoId: '_portada', tipo: 'portada' });
    expect([...e.api.estado.medios.values()].filter((m) => m.productoId === '_portada')).toHaveLength(1);
    await userEvent.type(campo, 'El local');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    await waitFor(() => expect(e.api.llamadas.some((l) => l.nombre === 'guardarCarrusel')).toBe(true));
  });
  it('elegir varias fotos a la vez las sube una tras otra, avisa cuántas quedan en cola y un error no frena las siguientes', async () => {
    const e = crearEntorno('adm');
    ver(e);
    const entrada = await screen.findByLabelText('Archivo de la foto de portada');
    expect((entrada as HTMLInputElement).multiple).toBe(true);
    fireEvent.change(entrada, { target: { files: [archivo('uno.jpg', 'image/jpeg'), archivo('nota.txt', 'text/plain'), archivo('tres.jpg', 'image/jpeg')] } });
    expect(await screen.findByText(/Quedan 2 fotos en cola: se suben una tras otra\./)).toBeTruthy();
    // Tres subidas en fila tardan cerca de 1 s, el límite por defecto de `findBy`.
    await screen.findByLabelText('Texto alternativo de la foto 2', undefined, { timeout: 5000 });
    expect(await screen.findByText(/nota\.txt: «nota\.txt» no es una foto permitida/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Descartar' })).toBeTruthy();
    expect([...e.api.estado.medios.values()].filter((m) => m.productoId === '_portada')).toHaveLength(2);
  }, 20_000);
  it('un archivo que no es foto se rechaza antes de subir, con su motivo', async () => {
    const e = crearEntorno('adm');
    ver(e);
    await subir('video.mp4', 'video/mp4');
    expect(await screen.findByText(/no es una foto permitida/)).toBeTruthy();
    expect(e.api.llamadas.some((l) => l.nombre === 'reservarSubida')).toBe(false);
  });
  it('guardar con una foto propia sin texto alternativo queda bloqueado y dice por qué', async () => {
    const e = crearEntorno('adm');
    ver(e);
    await subir();
    await screen.findByLabelText('Texto alternativo de la foto 1');
    expect(await screen.findByText(/Escriba el texto alternativo de cada foto del carrusel/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    expect(e.api.llamadas.some((l) => l.nombre === 'guardarCarrusel')).toBe(false);
  });
  it('Reintentar tras una falla de red reutiliza el mismo subidaId', async () => {
    const e = crearEntorno('adm');
    const original = e.almacen.subir.bind(e.almacen);
    let intentos = 0;
    vi.spyOn(e.almacen, 'subir').mockImplementation(((...a: Parameters<typeof original>) => {
      intentos += 1;
      return intentos === 1 ? Promise.reject(new Error('sin red')) : original(...a);
    }) as never);
    ver(e);
    await subir();
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    await screen.findByLabelText('Texto alternativo de la foto 1');
    const ids = e.api.llamadas.filter((l) => l.nombre === 'reservarSubida').map((l) => (l.entrada as { subidaId: string }).subidaId);
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0]);
    expect([...e.api.estado.medios.values()].filter((m) => m.productoId === '_portada')).toHaveLength(1);
  });
  it('borrar una foto propia que está en un carrusel guardado: el servidor la quita del carrusel y el aviso lo dice', async () => {
    const e = crearEntorno('adm');
    ver(e);
    await subir();
    await screen.findByLabelText('Texto alternativo de la foto 1');
    const portada = (): number => [...e.api.estado.medios.values()].filter((m) => m.productoId === '_portada').length;
    await userEvent.type(screen.getByLabelText('Texto alternativo de la foto 1'), 'El local');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    await waitFor(() => expect(e.api.llamadas.some((l) => l.nombre === 'guardarCarrusel')).toBe(true));
    await userEvent.click(await screen.findByRole('button', { name: 'Borrar foto' }));
    // La confirmación avisa antes de borrar.
    expect(await screen.findByText(/también se quita de ahí; el sitio la deja de mostrar con la próxima publicación/)).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Sí, borrar' }));
    await waitFor(() => expect(portada()).toBe(0));
    expect(await screen.findByText(/Foto borrada\. También se quitó del carrusel de .*; el sitio la deja de mostrar con la próxima publicación\./)).toBeTruthy();
    expect([...e.api.estado.carruseles.values()].every((k) => k.items.length === 0)).toBe(true);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Borrar foto' })).toBeNull());
    await subir('otra.jpg');
    await waitFor(() => expect(portada()).toBe(1));
  });
  it('borrar una foto propia recién subida, sin guardar, la quita del carrusel y «Guardar apariencia» sigue funcionando', async () => {
    const e = crearEntorno('adm');
    ver(e);
    await subir();
    await screen.findByLabelText('Texto alternativo de la foto 1');
    await userEvent.click(await screen.findByRole('button', { name: 'Borrar foto' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sí, borrar' }));
    await waitFor(() => expect(screen.queryByLabelText('Texto alternativo de la foto 1')).toBeNull());
    expect([...e.api.estado.medios.values()].filter((m) => m.productoId === '_portada')).toHaveLength(0);
    // Con otra foto y su texto, guardar funciona: el borrador no arrastra el medio borrado.
    await subir('otra.jpg');
    await userEvent.type(await screen.findByLabelText('Texto alternativo de la foto 1'), 'El local');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    await waitFor(() => expect(e.api.llamadas.some((l) => l.nombre === 'guardarCarrusel')).toBe(true));
    expect(screen.queryByText(/No se guardó|no existe/)).toBeNull();
  });
  it('borrar una foto propia la quita de los borradores de TODAS las plantillas y guardar no falla', async () => {
    const e = crearEntorno('adm');
    ver(e);
    await subir();
    await screen.findByLabelText('Texto alternativo de la foto 1');
    // Otra plantilla con su propio borrador que incluye la misma foto.
    const otra = (await e.api.llamar('leerConfigSitio', {}))?.plantillaActiva === 'bosque' ? 'ciruela' : 'bosque';
    await userEvent.click(screen.getAllByRole('radio').find((r) => (r as HTMLInputElement).value === otra) as HTMLElement);
    const propia = [...e.api.estado.medios.values()].find((m) => m.productoId === '_portada');
    expect(propia).toBeDefined();
    await userEvent.click(await screen.findByRole('button', { name: 'Poner en el carrusel la foto propia 1' }));
    await userEvent.type(await screen.findByLabelText('Texto alternativo de la foto 1'), 'Otra');
    await userEvent.click(screen.getByRole('button', { name: 'Borrar foto' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sí, borrar' }));
    await waitFor(() => expect(screen.queryByLabelText('Texto alternativo de la foto 1')).toBeNull());
    // Se vuelve a la plantilla original: tampoco conserva la foto borrada.
    const original = otra === 'bosque' ? 'ciruela' : 'bosque';
    await userEvent.click(screen.getAllByRole('radio').find((r) => (r as HTMLInputElement).value === original) as HTMLElement);
    expect(screen.queryByLabelText('Texto alternativo de la foto 1')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Guardar apariencia' }));
    // Se espera a que termine el guardado antes de revisar lo enviado (aunque no haya nada que guardar, el botón vuelve a estar libre).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar apariencia' }).hasAttribute('disabled') || screen.getByRole('button', { name: 'Guardar apariencia' }).getAttribute('aria-disabled') === 'true').toBe(true));
    expect(screen.queryByText(/No quedó guardado/)).toBeNull();
    expect(e.api.llamadas.some((l) => l.nombre === 'guardarCarrusel' && JSON.stringify(l.entrada).includes(propia?.id ?? 'x'))).toBe(false);
  });
  it('con el carrusel lleno, subir otra foto avisa la causa exacta y la foto queda en «Fotos propias» sin entrar al carrusel', async () => {
    const e = crearEntorno('adm');
    const r = await e.api.llamar('reservarSubida', { subidaId: uuid(), productoId: 'tv-55', tipo: 'foto', bytes: 10 });
    await e.api.llamar('finalizarSubida', { subidaId: r.subidaId });
    ver(e);
    const u = userEvent.setup();
    await u.type(await screen.findByRole('combobox', { name: 'Producto de la foto' }), 'Televisor');
    await u.click(await screen.findByRole('option', { name: /Televisor/ }));
    await u.click(await screen.findByRole('button', { name: /^Agregar foto/ }));
    for (let i = 0; i < 7; i += 1) {
      await subir(`f${String(i)}.jpg`);
      await waitFor(() => expect(screen.queryByLabelText(`Texto alternativo de la foto ${String(i + 2)}`)).toBeTruthy());
      await waitFor(() => expect(screen.queryByText(/Procesando la foto/)).toBeNull());
    }
    expect(screen.getByText('El carrusel tiene 8 de 8 fotos.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Subir foto a la portada' }).getAttribute('aria-disabled')).not.toBe('true');
    await subir('octava.jpg');
    expect(await screen.findByText(/El carrusel ya tiene 8 fotos: quite una para agregar esta\. La foto quedó subida/)).toBeTruthy();
    expect(screen.queryByLabelText('Texto alternativo de la foto 9')).toBeNull();
    expect(await screen.findByText('El carrusel ya tiene 8 fotos: quite una para agregar esta.')).toBeTruthy();
  }, 20_000);
  it('las dos vías se ven con títulos claros, y una foto subida sale del vacío: el recuadro nunca dice «no tiene fotos» con fotos', async () => {
    const e = crearEntorno('adm');
    ver(e);
    expect(await screen.findByText('El carrusel no tiene fotos')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Usar la foto de un producto' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Subir una foto propia (local, promoción, tarjeta navideña)' })).toBeTruthy();
    await subir();
    await screen.findByLabelText('Texto alternativo de la foto 1');
    expect(screen.queryByText('El carrusel no tiene fotos')).toBeNull();
    expect(await screen.findByText('En el carrusel')).toBeTruthy();
    expect(screen.getByText('El carrusel tiene 1 de 8 fotos.')).toBeTruthy();
    expect(screen.getByText(/Cambió el carrusel, pero todavía no está guardado/)).toBeTruthy();
  });
  it('quitar una foto propia del carrusel la deja subida con «Poner en el carrusel», que la vuelve a poner', async () => {
    const e = crearEntorno('adm');
    ver(e);
    await subir();
    await screen.findByLabelText('Texto alternativo de la foto 1');
    await userEvent.click(screen.getByRole('button', { name: 'Quitar foto 1' }));
    expect(await screen.findByText('El carrusel no tiene fotos')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Poner en el carrusel la foto propia 1' }));
    expect(await screen.findByLabelText('Texto alternativo de la foto 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Poner en el carrusel/ })).toBeNull();
  });
  it('al superar el cupo del plan muestra el motivo del servidor', async () => {
    const e = crearEntorno('adm');
    ver(e);
    for (let i = 0; i < 8; i += 1) {
      await subir(`f${String(i)}.jpg`);
      await waitFor(() => expect([...e.api.estado.medios.values()].filter((m) => m.productoId === '_portada')).toHaveLength(i + 1));
      await waitFor(() => expect(screen.queryByText(/Procesando la foto/)).toBeNull());
    }
    await subir('novena.jpg');
    expect(await screen.findByText(/admite hasta 8 fotos propias/)).toBeTruthy();
  });
});

describe('catálogo: estado del sitio en el tablero', () => {
  it('una falla se muestra como alerta, también al supervisor', async () => {
    const e = crearEntorno('sup');
    e.api.estado.ultimaReconstruccion = { estado: 'fallida', version: 3, en: '2026-11-16T10:00:00.000Z', etapa: 'generar', enCurso: false, causas: [{ codigo: 'precio_fuera_de_tope', producto: 'Mesa' }] };
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    const p = await waitFor(() => {
      const n = document.querySelector('[data-prueba="estado-sitio"]');
      expect(n).not.toBeNull();
      return n as Element;
    });
    expect(p.getAttribute('role')).toBe('alert');
    expect(p.textContent).toContain('La última publicación no llegó al sitio');
  });
  it('tras publicar muestra que el sitio está al día', async () => {
    const e = crearEntorno('adm');
    await e.api.llamar('guardarConfigSitio', { plantilla: 'clasica', whatsapp: '+59170000000' } as never).catch(() => undefined);
    await e.api.llamar('publicarSitio', {}).catch(() => undefined);
    render(e.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    await screen.findByText(/El sitio está al día/);
    expect(document.querySelector('[data-prueba="estado-sitio"]')?.getAttribute('role')).toBe('status');
  });
});

describe('catálogo: vistas previas de las plantillas', () => {
  it('cada plantilla vigente usa su clase vp-<id>-<tema> y no queda ninguna vp-marfil', async () => {
    const e = crearEntorno('adm');
    render(e.envolver(h(ProveedorGuardia, null, h(PantallaCatalogo, { sub: 'apariencia' }))));
    await screen.findByText('Ciruela');
    const clases = Array.from(document.querySelectorAll('.vp')).flatMap((x) => Array.from(x.classList)).filter((c) => c.startsWith('vp-') && c !== 'vp-barra');
    for (const id of ['cielo', 'bosque', 'ambar', 'grafito', 'ciruela']) {
      expect(clases).toContain(`vp-${id}-claro`);
      expect(clases).toContain(`vp-${id}-oscuro`);
    }
    expect(document.querySelector('[class*="vp-marfil"]')).toBeNull();
  });
});

describe('catálogo: Textos del sitio', () => {
  const negocio = {
    nombre: 'Tienda', lema: 'Lema', telefono: null, correo: null, direccion: 'Calle 1', horario: null, enlacesPermitidos: [],
    portada: { insignia: 'N', titulo: ['a', 'b', 'c'], texto: 't', textoBotonCatalogo: 'v', textoBotonConsulta: 'c' }, beneficios: [],
    identidad: { etiqueta: 'N', titulo: 'T', texto: 'X', foto: null, cifra: null, valores: [], sello: { texto: 'S', confirmada: false } },
    textoPrivacidad: ['P'], categorias: {}, destacados: [],
  };
  it('la pestaña existe solo para el administrador', async () => {
    const adm = crearEntorno('adm');
    render(adm.envolver(h(PantallaCatalogo, { sub: 'tablero' })));
    expect(await screen.findByRole('link', { name: 'Textos del sitio' })).toBeTruthy();
    cleanup();
    const sup = crearEntorno('sup');
    render(sup.envolver(h(PantallaCatalogo, { sub: 'textos' })));
    expect(screen.queryByRole('link', { name: 'Textos del sitio' })).toBeNull();
    expect(screen.queryByText('Misión y visión')).toBeNull();
  });
  it('un conflicto de versión al guardar ofrece «Volver a cargar»', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) => {
      if (n === 'leerNegocioSitio') return Promise.resolve({ negocio, version: 3 });
      if (n === 'guardarNegocioSitio') return Promise.reject(new ErrorApi('failed-precondition', 'Los datos cambiaron desde que los leyó'));
      return original(n, x);
    }) as never);
    render(e.envolver(h(PantallaCatalogo, { sub: 'textos' })));
    const mision = await screen.findByLabelText('Misión');
    fireEvent.input(mision, { target: { value: 'Nuestra misión' } });
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    expect(await screen.findByRole('button', { name: 'Volver a cargar' })).toBeTruthy();
  });
  it('con un error de revisión, el foco va al primer campo inválido', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) => (n === 'leerNegocioSitio' ? Promise.resolve({ negocio, version: 1 }) : original(n, x))) as never);
    render(e.envolver(h(PantallaCatalogo, { sub: 'textos' })));
    const mision = await screen.findByLabelText('Misión');
    fireEvent.input(mision, { target: { value: 'a'.repeat(601) } });
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true'));
  });
  it('el enlace de Google Maps se guarda en el negocio; uno ajeno se rechaza antes de enviar y vacío lo quita', async () => {
    const e = crearEntorno('adm');
    const original = e.api.llamar.bind(e.api) as (n: string, x: unknown) => Promise<unknown>;
    const guardados: unknown[] = [];
    vi.spyOn(e.api, 'llamar').mockImplementation(((n: string, x: unknown) => {
      if (n === 'leerNegocioSitio') return Promise.resolve({ negocio: { ...negocio, mapa: 'https://maps.app.goo.gl/Viejo1' }, version: 2 });
      if (n === 'guardarNegocioSitio') { guardados.push((x as { negocio: unknown }).negocio); return Promise.resolve({ version: 3 }); }
      return original(n, x);
    }) as never);
    render(e.envolver(h(PantallaCatalogo, { sub: 'textos' })));
    const mapa = await screen.findByLabelText(/^Enlace de Google Maps/);
    expect((mapa as HTMLInputElement).value).toBe('https://maps.app.goo.gl/Viejo1');
    fireEvent.input(mapa, { target: { value: 'https://evil.example/maps' } });
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    expect(await screen.findByText(/Pegue un enlace de Google Maps/)).toBeTruthy();
    expect(guardados).toHaveLength(0);
    fireEvent.input(mapa, { target: { value: 'https://maps.app.goo.gl/Nuevo2' } });
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(guardados).toHaveLength(1));
    expect((guardados[0] as { mapa?: string }).mapa).toBe('https://maps.app.goo.gl/Nuevo2');
    fireEvent.input(mapa, { target: { value: '' } });
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(guardados).toHaveLength(2));
    expect('mapa' in (guardados[1] as object)).toBe(false);
  });
});
