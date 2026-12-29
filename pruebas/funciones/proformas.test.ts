// Cotizaciones a clientes de punta a punta contra el emulador: callable, permisos, Firestore, consultas del histórico y PDF con logo.
// Datos ficticios.
import sharp from 'sharp';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { accion, crearUsuario, hayEmulador, hayEmuladorStorage, herramientas, hoyLaPaz, sembrarTenant, uuid, type Herramientas, type RespuestaLlamada, type Usuario } from './ayudas.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });
const A = 'cotiza-a';
const B = 'cotiza-b';
const CUENTAS = [
  { id: 'c-bob', titular: 'Titular Ficticio', banco: 'Banco de Prueba', numero: '0000-1111', moneda: 'BOB', activa: true },
  { id: 'c-ars', titular: 'Otra Titular', banco: 'Banco Inventado', numero: 'alias.prueba', moneda: 'ARS', activa: true },
  { id: 'c-usd', titular: 'Titular Dólar', banco: 'Banco de Prueba', numero: '2222-3333', moneda: 'USD', activa: true },
];
interface Emitida { readonly proforma: { proformaId: string; numero: number; total: number; fecha: string; moneda: string }; readonly repetida: boolean }

describe.skipIf(!hayEmulador)('cotizaciones (emulador)', () => {
  let h: Herramientas;
  let adm: Usuario;
  let sup: Usuario;
  let caj: Usuario;
  let admB: Usuario;
  const llamar = (u: Usuario, nombre: string, datos: unknown, tenant = A): Promise<RespuestaLlamada> => accion('proformas', nombre, datos, u.token, tenant);
  const bien = async <T>(p: Promise<RespuestaLlamada>): Promise<T> => {
    const r = await p;
    expect(r.status, JSON.stringify(r.error)).toBe(200);
    return r.resultado as T;
  };
  const pedido = (extra: object = {}): object => ({
    requestId: uuid(), moneda: 'BOB', lineas: [{ productoId: 'taza', cantidad: 2 }], validezDias: 10, cuentaId: 'c-bob',
    cliente: { nombre: 'Cliente Ficticio' }, ejecutivo: { nombre: 'Ejecutiva Ficticia' }, ...extra,
  });
  /** Como el panel: calcula primero y manda el total que vio (0 si el cálculo se rechaza). */
  const emitir = async (u: Usuario, p: object): Promise<RespuestaLlamada> => {
    const { moneda, mercado, lineas, descuento, envio } = p as Record<string, unknown>;
    const r = await llamar(u, 'calcular', { moneda, lineas, ...(mercado !== undefined ? { mercado } : {}), ...(descuento !== undefined ? { descuento } : {}), ...(envio !== undefined ? { envio } : {}) });
    return llamar(u, 'emitir', { totalVisto: (r.resultado as { total?: number } | undefined)?.total ?? 0, ...p });
  };
  const foto = async (): Promise<Record<string, unknown>> => {
    const r: Record<string, unknown> = {};
    for (const c of await h.firestore.doc(`tenants/${A}`).listCollections()) {
      if (['proformas', 'proformas_config', 'auditoria'].includes(c.id)) continue;
      for (const d of (await c.get()).docs) r[d.ref.path] = d.data();
    }
    return r;
  };

  beforeAll(async () => {
    h = herramientas();
    const productos = [{ id: 'taza', nombre: 'Taza de prueba', precioUSD: { bo: 1000, ar: 1000 }, tienda: 3 }];
    await sembrarTenant(h, A, { productos });
    await sembrarTenant(h, B, { productos });
    adm = await crearUsuario(h, { rol: 'adm', tenant: A });
    sup = await crearUsuario(h, { rol: 'sup', tenant: A });
    caj = await crearUsuario(h, { rol: 'caj', tenant: A });
    admB = await crearUsuario(h, { rol: 'adm', tenant: B });
    await bien(llamar(adm, 'guardarCuentas', { cuentas: CUENTAS, version: 0 }));
  });

  it('emite en bolivianos y en pesos, numera y no cambia ningún otro documento del comercio', async () => {
    const antes = await foto();
    const p = pedido({ descuento: { tipo: 'porcentaje', bp: 1000 }, envio: 500 });
    const a = await bien<Emitida>(emitir(sup, p));
    expect(a).toMatchObject({ repetida: false, proforma: { moneda: 'BOB', fecha: hoyLaPaz() } });
    expect(await bien<Emitida>(emitir(sup, p))).toEqual({ ...a, repetida: true });
    const b = await bien<Emitida>(emitir(adm, pedido({ moneda: 'ARS', cuentaId: 'c-ars', lineas: [{ productoId: 'taza', cantidad: 3 }] })));
    expect(b.proforma.numero).toBe(a.proforma.numero + 1);
    const demas = await emitir(sup, pedido({ lineas: [{ productoId: 'taza', cantidad: 4 }] }));
    expect(demas.error).toMatchObject({ details: { codigo: 'sin-existencias' } });
    expect(await foto()).toEqual(antes);
  });

  it('el histórico pagina, busca por número, cliente y fechas, y no lleva datos bancarios', async () => {
    for (let i = 0; i < 3; i += 1) await bien(emitir(sup, pedido({ cliente: { nombre: `Buscada Ñandú ${String(i)}` } })));
    type Pagina = { proformas: { numero: number }[]; siguiente?: number };
    const uno = await bien<Pagina>(llamar(sup, 'listar', { limite: 2 }));
    expect(uno.proformas).toHaveLength(2);
    const dos = await bien<Pagina>(llamar(sup, 'listar', { limite: 2, antesDe: uno.siguiente }));
    expect(dos.proformas[0]?.numero).toBe((uno.proformas[1]?.numero ?? 0) - 1);
    const numero = uno.proformas[0]?.numero ?? 0;
    expect((await bien<Pagina>(llamar(sup, 'listar', { numero }))).proformas).toHaveLength(1);
    expect((await bien<Pagina>(llamar(sup, 'listar', { cliente: 'nandu' }))).proformas).toHaveLength(3);
    const hoy = hoyLaPaz();
    const fechas = await bien<Pagina>(llamar(sup, 'listar', { desde: hoy, hasta: hoy }));
    expect(fechas.proformas.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(fechas)).not.toContain('0000-1111');
  });

  it('el PDF se descarga, y si el comercio subió su logo lo incrusta', async () => {
    const { proforma } = await bien<Emitida>(emitir(sup, pedido()));
    const pdf = async (): Promise<{ texto: string; nombre: string }> => {
      const r = await bien<{ pdfBase64: string; nombre: string }>(llamar(sup, 'pdf', { proformaId: proforma.proformaId }));
      return { texto: Buffer.from(r.pdfBase64, 'base64').toString('latin1'), nombre: r.nombre };
    };
    const sin = await pdf();
    expect(sin.nombre).toBe(`cotizacion-${String(proforma.numero)}.pdf`);
    expect(sin.texto.startsWith('%PDF-')).toBe(true);
    expect(sin.texto).not.toContain('/DCTDecode');
    if (!hayEmuladorStorage) return;
    const ruta = `tenants/${A}/publico/medios/_negocio/${'b'.repeat(32)}-logo256.png`;
    const png = await sharp({ create: { width: 256, height: 128, channels: 4, background: '#22aa77' } }).png().toBuffer();
    await h.bucketPublico.file(ruta).save(png, { contentType: 'image/png', resumable: false });
    await h.firestore.doc(`tenants/${A}/sitio/logo`).set({ medioId: 'm1', ancho: 256, alto: 128, actualizadoEn: new Date().toISOString(), versiones: [{ formato: 'png', lado: 256, ruta, bytes: png.length }] });
    expect((await pdf()).texto).toContain('/DCTDecode');
    await h.bucketPublico.file(ruta).delete();
    expect((await pdf()).texto).not.toContain('/DCTDecode');
  });

  it('permisos: el vendedor no entra a nada, el supervisor no toca cuentas y otro comercio no ve lo ajeno', async () => {
    const { proforma } = await bien<Emitida>(emitir(sup, pedido()));
    const id = { proformaId: proforma.proformaId };
    const datos: readonly (readonly [string, unknown])[] = [
      ['leerOpciones', {}], ['calcular', { moneda: 'BOB', lineas: [{ productoId: 'taza', cantidad: 1 }] }], ['emitir', pedido({ totalVisto: 0 })], ['listar', {}], ['leer', id], ['pdf', id], ['leerCuentas', {}], ['guardarCuentas', { cuentas: [], version: 0 }],
    ];
    for (const [nombre, d] of datos) expect((await llamar(caj, nombre, d)).status, nombre).toBe(403);
    for (const [nombre, d] of datos.slice(-2)) expect((await llamar(sup, nombre, d)).status, nombre).toBe(403);
    for (const [nombre, d] of datos) expect((await llamar(admB, nombre, d)).status, nombre).toBe(403);
    expect((await llamar(admB, 'leer', id, B)).status).toBe(404);
    expect((await llamar(admB, 'pdf', id, B)).status).toBe(404);
    expect(await bien(llamar(admB, 'leerCuentas', {}, B))).toEqual({ cuentas: [], version: 0 });
  });

  it('en dólares usa el precio de cada país, y solo el administrador cambia un precio', async () => {
    type Total = { proforma: { total: number; mercado: string; lineas: { precioLista?: number }[] } };
    const usd = (mercado: string, linea: object = {}): object => pedido({ moneda: 'USD', mercado, cuentaId: 'c-usd', lineas: [{ productoId: 'taza', cantidad: 2, ...linea }] });
    for (const m of ['BO', 'AR']) expect((await bien<Total>(emitir(sup, usd(m)))).proforma).toMatchObject({ total: 2000, mercado: m });
    expect((await bien<Total>(emitir(adm, usd('BO', { precioUnitario: 850 })))).proforma).toMatchObject({ total: 1700, lineas: [{ precioLista: 1000 }] });
    expect((await emitir(sup, usd('BO', { precioUnitario: 850 }))).status).toBe(403);
    expect((await emitir(adm, usd('BO', { precioUnitario: 0 }))).status).toBe(400);
  });

  it('rechaza precios enviados por el supervisor, campos de más y descuentos sobre el tope', async () => {
    const viejo = await emitir(sup, pedido({ totalVisto: 1 }));
    expect(viejo.status).toBe(400);
    expect(viejo.error?.details).toMatchObject({ codigo: 'importes-cambiaron' });
    expect((await llamar(sup, 'emitir', pedido())).status).toBe(400);
    expect((await emitir(sup, pedido({ total: 1 }))).status).toBe(400);
    expect((await emitir(sup, pedido({ lineas: [{ productoId: 'taza', cantidad: 1, precioUnitario: 1 }] }))).status).toBe(403);
    await h.firestore.doc(`tenants/${A}/pos_config/main`).set({ config: {
      negocio: { nombre: 'Comercio Ficticio' }, colores: { primario: '#000000', secundario: '#ffffff' }, mediosHabilitados: ['efectivo'], monedaPorDefecto: 'BOB',
      topesDescuentoBp: { caj: 0, sup: 1000, adm: 10_000 }, textoRecibo: '', serieRecibo: 'A',
    } });
    const r = await emitir(sup, pedido({ descuento: { tipo: 'porcentaje', bp: 1001 } }));
    expect(r.status).toBe(400);
    expect(r.error?.details).toMatchObject({ codigo: 'descuento-excede-tope' });
    await bien(emitir(sup, pedido({ descuento: { tipo: 'porcentaje', bp: 1000 } })));
  });
});
