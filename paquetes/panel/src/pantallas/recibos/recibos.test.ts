// @vitest-environment jsdom
import { h } from 'preact';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AHORA, crearEntorno, uuid, type Entorno } from '../../ayuda-pruebas.js';
import type { EstadoEnvio, Recibo } from '../../api/tipos.js';
import { ReciboVista, ayudaTelefono } from './recibo-vista.js';
import { textoFalloEnvio } from './motivos-envio.js';
import { PantallaRecibos, TOPE_LISTA, textoEnvio } from './recibos.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function conRecibo(): Promise<{ e: Entorno; base: Recibo }> {
  const e = crearEntorno('caj');
  await e.api.llamar('abrirTurno', { turnoId: uuid(), apertura: { BOB: 10000 } });
  const ventaId = uuid();
  await e.api.llamar('confirmarVenta', {
    requestId: ventaId,
    carrito: { mercado: 'BO', moneda: 'BOB', lineas: [{ productoId: 'cable-hdmi', cantidad: 1 }], cliente: { nombre: 'Cliente de prueba', telefono: '70012345' } },
    pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 5568 }],
  });
  const base = await e.api.llamar('obtenerRecibo', { ventaId });
  if (!base) throw new Error('sin recibo');
  return { e, base };
}

/** Responde la búsqueda con una lista armada a partir de un recibo real. */
function lista(e: Entorno, filas: readonly Recibo[]): void {
  const original = e.api.llamar.bind(e.api);
  vi.spyOn(e.api, 'llamar').mockImplementation((async (n: string, en: never) => (n === 'buscarComprobantes' ? filas : original(n as never, en))) as never);
}

describe('ayudaTelefono', () => {
  it('en caja ARS nombra las tres formas que admite; en BOB y USD conserva la ayuda de Bolivia', () => {
    for (const forma of ['código de área', '8 dígitos de Bolivia', 'código de país']) expect(ayudaTelefono(false, 'ARS')).toContain(forma);
    expect(ayudaTelefono(true, 'ARS')).toContain('549');
    expect(ayudaTelefono(false, 'BOB')).toContain('8 dígitos de Bolivia');
    expect(ayudaTelefono(false, 'USD')).toBe(ayudaTelefono(false, 'BOB'));
  });
});

describe('textoEnvio', () => {
  const estados: EstadoEnvio[] = ['no_enviado', 'sin_telefono', 'enlace_generado', 'enviado', 'fallido'];
  it.each(estados)('«%s» se muestra con texto legible, no crudo', (estado) => {
    const t = textoEnvio(estado);
    expect(t).not.toBe(estado);
    expect(t).not.toMatch(/_/);
    expect(t).toMatch(/^[A-ZÁÉÍÓÚ]/);
  });
  it('un valor desconocido no se muestra crudo', () => {
    expect(textoEnvio('raro' as EstadoEnvio)).toBe('Estado desconocido');
  });
});

describe('Archivo de recibos', () => {
  it('«Recibos emitidos» usa tarjetas en el celular, para que «Ver» no quede fuera de la vista', async () => {
    const { e, base } = await conRecibo();
    lista(e, [base]);
    render(e.envolver(h(PantallaRecibos, {})));
    await screen.findByRole('button', { name: `Ver recibo ${base.numero}` });
    expect(document.querySelector('table.tabla-tarjetas')).not.toBeNull();
  });
  it('«Ver» abre el recibo en un diálogo con el foco dentro y lo devuelve al botón al cerrar', async () => {
    const { e, base } = await conRecibo();
    lista(e, [base]);
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    const ver = await screen.findByRole('button', { name: `Ver recibo ${base.numero}` });
    await u.click(ver);
    const dialogo = await screen.findByRole('dialog', { name: `Recibo ${base.numero}` });
    expect(dialogo.contains(document.activeElement)).toBe(true);
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: `Ver recibo ${base.numero}` }));
  });

  it('muestra el estado de envío en el diálogo con texto legible', async () => {
    const { e, base } = await conRecibo();
    lista(e, [{ ...base, envioWhatsapp: { estado: 'enlace_generado' } }]);
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.click(await screen.findByRole('button', { name: `Ver recibo ${base.numero}` }));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByText(/WhatsApp: Enlace preparado/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/enlace_generado/);
  });

  it('avisa cuando la lista está cortada por el tope del servidor', async () => {
    const { e, base } = await conRecibo();
    lista(e, Array.from({ length: TOPE_LISTA }, (_, i) => ({ ...base, reciboId: `r${String(i)}`, numero: `A-${String(i + 1).padStart(6, '0')}`, emitidoEn: new Date(AHORA - i * 1000).toISOString() })));
    render(e.envolver(h(PantallaRecibos, {})));
    expect(await screen.findByText(/Se muestran los 50 recibos más recientes/)).toBeTruthy();
    expect(screen.getByRole('navigation', { name: /Páginas/ })).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: 'Buscar en esta lista' })).toBeTruthy();
  });

  it('«Buscar en esta lista» encuentra por la forma corta una serie con dígitos', async () => {
    const { e, base } = await conRecibo();
    lista(e, [{ ...base, reciboId: 'r1', numero: 'B2-000006' }, { ...base, reciboId: 'r2', numero: 'A-000001' }]);
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.type(await screen.findByRole('searchbox', { name: 'Buscar en esta lista' }), 'B2-6');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Ver recibo A-000001' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Ver recibo B2-000006' })).toBeTruthy();
  });

  it('no avisa de corte con una lista corta', async () => {
    const { e, base } = await conRecibo();
    lista(e, [base]);
    render(e.envolver(h(PantallaRecibos, {})));
    await screen.findByRole('button', { name: `Ver recibo ${base.numero}` });
    expect(screen.queryByText(/más recientes/)).toBeNull();
  });

  it('el resultado del envío por WhatsApp sale por los avisos compartidos', async () => {
    const { e, base } = await conRecibo();
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.click(await screen.findByRole('button', { name: `Ver recibo ${base.numero}` }));
    await u.click(await screen.findByRole('button', { name: 'Preparar WhatsApp' }));
    const region = document.querySelector('[data-region="avisos-estado"]') as HTMLElement;
    expect(await within(region).findByText('Enlace de WhatsApp preparado.')).toBeTruthy();
  });

  it('un error de la acción se ve junto a ella y también como aviso', async () => {
    const { e, base } = await conRecibo();
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation((async (n: string, en: never) => {
      if (n === 'enviarRecibo') throw new Error('fallo de prueba');
      return original(n as never, en);
    }) as never);
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.click(await screen.findByRole('button', { name: `Ver recibo ${base.numero}` }));
    await u.click(await screen.findByRole('button', { name: 'Preparar WhatsApp' }));
    await waitFor(() => expect(document.querySelectorAll('.aviso-error').length).toBeGreaterThan(0));
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toBeTruthy();
  });
});

describe('Preparar WhatsApp fallido: mensajes explícitos', () => {
  const casos: ReadonlyArray<[string, { motivo?: 'enlace_invalido' | 'telefono_corto' | 'telefono_largo' | 'pdf_no_generado' | 'firma_enlace' | 'error_envio'; digitos?: number }, RegExp]> = [
    ['telefono_corto', { motivo: 'telefono_corto', digitos: 4 }, /tiene solo 4 dígitos.*Si lo escribió aquí, corríjalo y vuelva a pulsar «Preparar WhatsApp»\. Si quedó guardado con la venta, no se puede cambiar: imprima el recibo\./],
    ['telefono_largo', { motivo: 'telefono_largo', digitos: 16 }, /tiene 16 dígitos.*Si lo escribió aquí, corríjalo y vuelva a pulsar «Preparar WhatsApp»\. Si quedó guardado con la venta, no se puede cambiar: imprima el recibo\./],
    ['pdf_no_generado', { motivo: 'pdf_no_generado' }, /No se pudo generar el PDF.*Imprima el recibo.*avisó al administrador/],
    ['firma_enlace', { motivo: 'firma_enlace' }, /no se pudo guardar o su enlace seguro no se pudo firmar/],
    ['enlace_invalido', { motivo: 'enlace_invalido' }, /formato que WhatsApp no admite/],
    ['error_envio', { motivo: 'error_envio' }, /error inesperado/],
    ['sin motivo', {}, /el servidor no indicó la causa/],
  ];

  it.each(casos)('el texto del motivo %s dice la causa y qué hacer', (_n, r, patron) => {
    const t = textoFalloEnvio(r);
    expect(t).toMatch(patron);
    expect(t).not.toBe('No se pudo preparar el enlace.');
  });

  it('en pantalla, el aviso muestra el texto del motivo que devuelve el servidor (caso teléfono de 5 dígitos)', async () => {
    const { e, base } = await conRecibo();
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation((async (n: string, en: never) => {
      if (n === 'enviarRecibo') return { estado: 'fallido', motivo: 'telefono_corto', digitos: 5 };
      return original(n as never, en);
    }) as never);
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.click(await screen.findByRole('button', { name: `Ver recibo ${base.numero}` }));
    await u.click(await screen.findByRole('button', { name: 'Preparar WhatsApp' }));
    await waitFor(() => expect(document.querySelectorAll('.aviso-error').length).toBeGreaterThan(0));
    expect(document.querySelector('.aviso-error')?.textContent).toMatch(/tiene solo 5 dígitos/);
  });
});

describe('ReciboVista: cambio', () => {
  it('muestra «Cambio» solo si el pago lo trae mayor que cero', async () => {
    const { base } = await conRecibo();
    const con: Recibo = { ...base, pagos: [{ medio: 'efectivo', moneda: 'USD', monto: 40000, cambio: 5000 }] };
    render(h(ReciboVista, { recibo: con }));
    expect(screen.getByText(/Cambio:/).textContent).toContain('50,00');
    cleanup();
    const sin: Recibo = { ...base, pagos: [{ medio: 'efectivo', moneda: 'USD', monto: 40000 }] };
    render(h(ReciboVista, { recibo: sin }));
    expect(screen.queryByText(/Cambio:/)).toBeNull();
  });
});

describe('Preparar WhatsApp sin teléfono en la venta y con recibo anulado', () => {
  const sinTelefono = (base: Recibo): Recibo => {
    const copia: { -readonly [K in keyof Recibo]?: Recibo[K] } = { ...base };
    delete copia.cliente;
    return copia as Recibo;
  };

  it('sin teléfono se muestra el campo, usa el número escrito y no lo guarda en el recibo', async () => {
    const { e, base } = await conRecibo();
    const original = e.api.llamar.bind(e.api);
    const espia = vi.spyOn(e.api, 'llamar').mockImplementation((async (n: string, en: never) => {
      if (n === 'buscarComprobantes') return [sinTelefono(base)];
      if (n === 'enviarRecibo') return { estado: 'enlace_generado', enlace: 'https://wa.me/59170012345?text=x' };
      return original(n as never, en);
    }) as never);
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.click(await screen.findByRole('button', { name: `Ver recibo ${base.numero}` }));
    const campo = await screen.findByLabelText(/Teléfono del cliente/);
    await u.type(campo, '70012345');
    await u.click(screen.getByRole('button', { name: 'Preparar WhatsApp' }));
    await waitFor(() => expect(espia).toHaveBeenCalledWith('enviarRecibo', { reciboId: base.reciboId, telefono: '70012345' }));
    expect(await screen.findByRole('link', { name: /Abrir WhatsApp/ })).toBeTruthy();
  });

  it('un teléfono inválido no llama al servidor y dice qué hacer', async () => {
    const { e, base } = await conRecibo();
    lista(e, [sinTelefono(base)]);
    const espia = vi.spyOn(e.api, 'llamar');
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.click(await screen.findByRole('button', { name: `Ver recibo ${base.numero}` }));
    await u.type(await screen.findByLabelText(/Teléfono del cliente/), '123');
    await u.click(screen.getByRole('button', { name: 'Preparar WhatsApp' }));
    expect(await screen.findAllByText(/El teléfono debe tener de 6 a 15 dígitos/)).not.toHaveLength(0);
    expect(espia).not.toHaveBeenCalledWith('enviarRecibo', expect.anything());
  });

  it('si el servidor responde sin teléfono, el mensaje pide escribirlo arriba', async () => {
    const { e, base } = await conRecibo();
    const original = e.api.llamar.bind(e.api);
    vi.spyOn(e.api, 'llamar').mockImplementation((async (n: string, en: never) => {
      if (n === 'buscarComprobantes') return [sinTelefono(base)];
      if (n === 'enviarRecibo') return { estado: 'sin_telefono' };
      return original(n as never, en);
    }) as never);
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.click(await screen.findByRole('button', { name: `Ver recibo ${base.numero}` }));
    await u.click(await screen.findByRole('button', { name: 'Preparar WhatsApp' }));
    expect(await screen.findAllByText('La venta no tiene teléfono del cliente. Escríbalo arriba y pulse «Preparar WhatsApp».')).not.toHaveLength(0);
  });

  it('con teléfono en la venta no se pide el campo', async () => {
    const { e, base } = await conRecibo();
    lista(e, [base]);
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.click(await screen.findByRole('button', { name: `Ver recibo ${base.numero}` }));
    await screen.findByRole('button', { name: 'Preparar WhatsApp' });
    expect(screen.queryByLabelText(/Teléfono del cliente/)).toBeNull();
  });

  it('un recibo anulado dice por qué no se envía, no un estado viejo', async () => {
    const { e, base } = await conRecibo();
    lista(e, [{ ...base, estado: 'ANULADO', envioWhatsapp: { estado: 'enlace_generado' } }]);
    const u = userEvent.setup();
    render(e.envolver(h(PantallaRecibos, {})));
    await u.click(await screen.findByRole('button', { name: `Ver recibo ${base.numero}` }));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByText('WhatsApp: No se envía: el recibo está anulado.')).toBeTruthy();
    expect(within(dialogo).getByText('No se envía: el recibo está anulado.')).toBeTruthy();
    expect(dialogo.textContent).not.toMatch(/Enlace preparado/);
    expect((within(dialogo).getByRole('button', { name: 'Preparar WhatsApp' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
