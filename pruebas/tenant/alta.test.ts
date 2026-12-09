import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Tenant } from '@novutienda/nucleo';
import { aplicarAlta, CONFIG_SITIO_BASE, construirTenant, diferenciasTenant, type AlmacenTenant } from '../../plataforma/operador/alta.js';
import { firmaHeredadaBloquea, type LectorCompuerta } from '../../plataforma/operador/firma-pedidos.js';
import { manifiestosEnOrden } from '../../plataforma/registro.js';

const manifiestos = manifiestosEnOrden();
const cfg = (extra: Record<string, unknown> = {}) => ({
  version: 2,
  plan: 'base',
  zonaHoraria: 'America/La_Paz',
  monedas: ['BOB', 'USD', 'ARS'],
  modulos: ['inventarios', 'pos', 'recibos', 'consola', 'website'],
  ...extra,
});
const tenantDe = (c: unknown): Tenant => {
  const r = construirTenant(c, manifiestos);
  if (!r.ok) throw new Error(r.error);
  return r.valor;
};

describe('alta de tenant: config.json v2 -> Tenant', () => {
  it('el config.json del tenant de referencia es v2 y construye un Tenant válido con las versiones del manifiesto', () => {
    const c = JSON.parse(readFileSync('tenants/casa-bermejo/config.json', 'utf8')) as unknown;
    const t = tenantDe(c);
    expect(Object.keys(t.modulos).sort()).toEqual(['consola', 'inventarios', 'pos', 'recibos', 'website']);
    for (const m of manifiestos) {
      if (t.modulos[m.id] !== undefined) expect(t.modulos[m.id]).toEqual({ version: m.version, submodulos: [...m.submodulos] });
    }
  });

  it.each([
    ['pos sin recibos', cfg({ modulos: ['inventarios', 'pos'] }), /recibos/],
    ['pos sin inventarios', cfg({ modulos: ['pos', 'recibos'] }), /inventarios/],
    ['módulo desconocido', cfg({ modulos: ['inexistente'] }), /desconocido/],
    ['módulo no encendible', cfg({ modulos: ['nucleo'] }), /no es encendible/],
    ['módulos repetidos', cfg({ modulos: ['inventarios', 'inventarios'] }), /repetidos/],
    ['modulos no es lista', cfg({ modulos: { pos: {} } }), /lista/],
    ['versión 1', { version: 1, modulosActivos: ['nucleo'], zonaHoraria: 'America/La_Paz' }, /versión 2/],
    ['clave ajena', cfg({ modulosActivos: [] }), /no admitidas/],
    ['plan desconocido', cfg({ plan: 'oro' }), /Plan/],
    ['zona distinta', cfg({ zonaHoraria: 'UTC' }), /zonaHoraria/],
    ['monedas incompletas', cfg({ monedas: ['BOB'] }), /monedas/],
    ['no objeto', 5, /objeto/],
  ])('rechaza: %s', (_n, c, patron) => {
    const r = construirTenant(c, manifiestos);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(patron);
  });

  it('acepta un encendido parcial coherente', () => {
    expect(construirTenant(cfg({ modulos: ['inventarios'] }), manifiestos).ok).toBe(true);
  });
});

describe('diferencias contra el documento actual', () => {
  const t = tenantDe(cfg());
  it('iguales: sin diferencias', () => {
    expect(diferenciasTenant(JSON.parse(JSON.stringify(t)), t)).toEqual([]);
  });
  it('ausente, plan, módulo faltante, sobrante y campo ajeno', () => {
    expect(diferenciasTenant(null, t)).toEqual(['documento ausente: se creará']);
    const otro = JSON.parse(JSON.stringify(t)) as Record<string, unknown> & { modulos: Record<string, unknown> };
    otro['plan'] = 'x';
    delete otro['modulos']['pos'];
    otro['modulos']['viejo'] = { version: '1.0.0', submodulos: [] };
    otro['extra'] = 1;
    const d = diferenciasTenant(otro, t);
    expect(d).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^plan:/),
        expect.stringMatching(/^modulos\.pos: falta/),
        expect.stringMatching(/^modulos\.viejo: sobra/),
        expect.stringMatching(/^extra: campo ajeno/),
      ]),
    );
  });
});

describe('aplicarAlta con almacén simulado (sin red)', () => {
  const memoria = (inicial: unknown = null, subcolecciones: () => Promise<boolean> = async () => false) => {
    const escrituras: Tenant[] = [];
    const almacen: AlmacenTenant = {
      leer: async () => inicial,
      escribir: async (_id, doc) => {
        escrituras.push(doc);
      },
      tieneSubcolecciones: subcolecciones,
      firmaHeredadaBloquea: async () => false,
    };
    return { almacen, escrituras };
  };

  it('un config con plan pruebas se rechaza y no escribe', async () => {
    expect(construirTenant(cfg({ plan: 'pruebas' }), manifiestos)).toEqual({ ok: false, error: 'el plan pruebas solo lo asigna plan-tenant.mjs en staging' });
    const { almacen, escrituras } = memoria();
    await expect(aplicarAlta({ tenantId: 't', config: cfg({ plan: 'pruebas' }), manifiestos, almacen, aplicar: true })).rejects.toThrow(/solo lo asigna plan-tenant/);
    expect(escrituras).toEqual([]);
  });
  it('un documento existente con pruebas lo conserva y lo informa', async () => {
    const previo = { ...JSON.parse(JSON.stringify(tenantDe(cfg()))), plan: 'pruebas' } as Record<string, unknown>;
    const { almacen, escrituras } = memoria(previo);
    const r = await aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true });
    expect(r.aplicado).toBe(false);
    expect(r.diferencias).toEqual([expect.stringContaining('pruebas se conserva')]);
    expect(escrituras).toEqual([]);
    const { almacen: a2, escrituras: e2 } = memoria(previo);
    const r2 = await aplicarAlta({ tenantId: 't', config: cfg({ modulos: ['inventarios'] }), manifiestos, almacen: a2, aplicar: true });
    expect(r2.aplicado).toBe(true);
    expect(e2[0]?.plan).toBe('pruebas');
    expect(r2.diferencias.some((d) => d.startsWith('plan: "pruebas" ->'))).toBe(false);
  });
  it('verificar no escribe', async () => {
    const { almacen, escrituras } = memoria();
    const r = await aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: false });
    expect(r.aplicado).toBe(false);
    expect(r.diferencias.length).toBeGreaterThan(0);
    expect(escrituras).toEqual([]);
  });
  it('aplicar escribe el Tenant construido', async () => {
    const { almacen, escrituras } = memoria();
    const r = await aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true });
    expect(r.aplicado).toBe(true);
    // Un tenant nuevo nace con clave de firma propia (derivada).
    expect(escrituras).toEqual([{ ...tenantDe(cfg()), firmaPedidos: 'derivada' }]);
    expect(escrituras[0]?.estado).toBe('activo');
  });
  it('documento existente conserva su estado (suspendido) y no lo cambia', async () => {
    const previo = { ...JSON.parse(JSON.stringify(tenantDe(cfg()))), estado: 'suspendido', plan: 'base' } as Record<string, unknown>;
    const { almacen, escrituras } = memoria(previo);
    const r = await aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true });
    expect(r).toEqual({ diferencias: [], aplicado: false });
    expect(escrituras).toEqual([]);
    const { almacen: a2, escrituras: e2 } = memoria(previo);
    await aplicarAlta({ tenantId: 't', config: cfg({ modulos: ['inventarios'] }), manifiestos, almacen: a2, aplicar: true });
    expect(e2).toHaveLength(1);
    expect(e2[0]?.estado).toBe('suspendido');
  });
  it('estado baja se rechaza y no escribe', async () => {
    const { almacen, escrituras } = memoria({ ...JSON.parse(JSON.stringify(tenantDe(cfg()))), estado: 'baja' });
    await expect(aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true })).rejects.toThrow(/dado de baja, no se reutiliza/);
    expect(escrituras).toEqual([]);
  });
  it('id fantasma (subcolecciones sin documento) se rechaza y no escribe', async () => {
    const { almacen, escrituras } = memoria(null, async () => true);
    await expect(aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true })).rejects.toThrow(/id con datos previos/);
    expect(escrituras).toEqual([]);
  });
  it('si tieneSubcolecciones falla, falla cerrado y no escribe', async () => {
    const { almacen, escrituras } = memoria(null, async () => {
      throw new Error('sin red');
    });
    await expect(aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true })).rejects.toThrow(/sin red/);
    expect(escrituras).toEqual([]);
  });
  it('aplicar sin diferencias no escribe', async () => {
    const { almacen, escrituras } = memoria(JSON.parse(JSON.stringify(tenantDe(cfg()))));
    const r = await aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true });
    expect(r).toEqual({ diferencias: [], aplicado: false });
    expect(escrituras).toEqual([]);
  });
  it('config inválida lanza y no escribe', async () => {
    const { almacen, escrituras } = memoria();
    await expect(
      aplicarAlta({ tenantId: 't', config: cfg({ modulos: ['pos'] }), manifiestos, almacen, aplicar: true }),
    ).rejects.toThrow(/Encendido/);
    expect(escrituras).toEqual([]);
  });
});

describe('firma de pedidos en el alta', () => {
  const inv = { modulos: { inventarios: { version: '1', submodulos: [] } } };
  // Datos: tenants/{t} y dominios/{h}.
  const montar = (docs: Record<string, Record<string, unknown>>, previo: unknown) => {
    const lector: LectorCompuerta = {
      get: async (ruta) => ({ existe: docs[ruta] !== undefined, data: () => docs[ruta] }),
      listar: async (col) => Object.entries(docs).filter(([r]) => r.startsWith(`${col}/`)).map(([ruta, d]) => ({ ruta, data: () => d })),
    };
    const escrituras: Tenant[] = [];
    const almacen: AlmacenTenant = {
      leer: async () => previo,
      escribir: async (_id, doc) => void escrituras.push(doc),
      tieneSubcolecciones: async () => false,
      firmaHeredadaBloquea: (id, deseado) => firmaHeredadaBloquea(lector, id, { exigirHostPropio: true, propio: deseado as unknown as Record<string, unknown> }),
    };
    return { almacen, escrituras };
  };
  const legado = (extra: Record<string, unknown> = {}) => ({ ...(JSON.parse(JSON.stringify(tenantDe(cfg({ modulos: [] })))) as Record<string, unknown>), extra: 1, ...extra }); // `extra`: campo ajeno, para que el alta tenga qué escribir
  const dominios = { 'dominios/uno.ejemplo.test': { tenantId: 'tenant-a' }, 'dominios/dos.ejemplo.test': { tenantId: 'tenant-b' } };

  it('un tenant nuevo nace con firma derivada; el diff de un tenant existente no la inventa', async () => {
    const { almacen, escrituras } = montar({}, null);
    const r = await aplicarAlta({ tenantId: 'tenant-b', config: cfg(), manifiestos, almacen, aplicar: true });
    expect(r.aplicado).toBe(true);
    expect(escrituras[0]?.firmaPedidos).toBe('derivada');
    const previo = legado();
    const m = montar({}, previo);
    await aplicarAlta({ tenantId: 'tenant-b', config: cfg({ modulos: [] }), manifiestos, almacen: m.almacen, aplicar: true });
    expect(m.escrituras[0]).not.toHaveProperty('firmaPedidos');
  });
  it('conserva firmaPedidos y urlSitio de un tenant existente (no son campos ajenos)', async () => {
    const previo = legado({ firmaPedidos: 'derivada', urlSitio: 'https://tienda.ejemplo.test' });
    expect(diferenciasTenant(previo, { ...tenantDe(cfg({ modulos: [] })), firmaPedidos: 'derivada', urlSitio: 'https://tienda.ejemplo.test' } as Tenant)).toEqual([
      'extra: campo ajeno -> se retira',
    ]);
    const m = montar({}, previo);
    await aplicarAlta({ tenantId: 'tenant-b', config: cfg({ modulos: [] }), manifiestos, almacen: m.almacen, aplicar: true });
    expect(m.escrituras[0]).toMatchObject({ firmaPedidos: 'derivada', urlSitio: 'https://tienda.ejemplo.test' });
    expect(m.escrituras[0]).not.toHaveProperty('extra');
  });
  it('un valor desconocido de firmaPedidos en el documento lanza y no escribe', async () => {
    const m = montar({}, legado({ firmaPedidos: 'otra' }));
    await expect(aplicarAlta({ tenantId: 'tenant-b', config: cfg({ modulos: [] }), manifiestos, almacen: m.almacen, aplicar: true })).rejects.toThrow(/firmaPedidos/);
    expect(m.escrituras).toEqual([]);
  });
  it('un tenant heredado con inventarios y host, con otro tenant con host, se rechaza (con y sin aplicar)', async () => {
    for (const aplicar of [false, true]) {
      const m = montar({ ...dominios }, legado());
      const e = await aplicarAlta({ tenantId: 'tenant-b', config: cfg(), manifiestos, almacen: m.almacen, aplicar }).catch((x: unknown) => x);
      expect((e as Error).message).toMatch(/heredada/);
      expect((e as Error).message).not.toMatch(/tenant-[ab]/);
      expect(m.escrituras).toEqual([]);
    }
  });
  it('un tenant derivado no choca con otro tenant derivado ni con uno sin inventarios', async () => {
    const m = montar({ 'tenants/tenant-a': { firmaPedidos: 'derivada', ...inv }, ...dominios }, legado({ firmaPedidos: 'derivada' }));
    await expect(aplicarAlta({ tenantId: 'tenant-b', config: cfg(), manifiestos, almacen: m.almacen, aplicar: true })).resolves.toMatchObject({ aplicado: true });
    const sinInv = montar({ 'tenants/tenant-a': { modulos: {} }, ...dominios }, legado());
    await expect(aplicarAlta({ tenantId: 'tenant-b', config: cfg({ modulos: [] }), manifiestos, almacen: sinInv.almacen, aplicar: true })).resolves.toMatchObject({ aplicado: true });
  });
  it('un tenant heredado sin host sigue funcionando', async () => {
    const sinHost = montar({ 'tenants/tenant-a': inv, 'dominios/uno.ejemplo.test': { tenantId: 'tenant-a' } }, legado());
    await expect(aplicarAlta({ tenantId: 'tenant-b', config: cfg(), manifiestos, almacen: sinHost.almacen, aplicar: true })).resolves.toMatchObject({ aplicado: true });
  });
  it('en la producción común se rechaza un tenant heredado y se admite uno derivado o nuevo', async () => {
    const heredado = montar({}, legado());
    await expect(aplicarAlta({ tenantId: 'tenant-b', config: cfg({ modulos: [] }), manifiestos, almacen: heredado.almacen, aplicar: true, produccionComun: true })).rejects.toThrow(/producción común/);
    expect(heredado.escrituras).toEqual([]);
    const nuevo = montar({}, null);
    await expect(aplicarAlta({ tenantId: 'tenant-b', config: cfg(), manifiestos, almacen: nuevo.almacen, aplicar: true, produccionComun: true })).resolves.toMatchObject({ aplicado: true });
    const derivado = montar({}, legado({ firmaPedidos: 'derivada' }));
    await expect(aplicarAlta({ tenantId: 'tenant-b', config: cfg({ modulos: [] }), manifiestos, almacen: derivado.almacen, aplicar: true, produccionComun: true })).resolves.toMatchObject({ aplicado: true });
  });
  it('sin produccionComun un heredado existente sigue igual (Casa Bermejo no cambia)', async () => {
    const previo = JSON.parse(JSON.stringify(tenantDe(cfg()))) as unknown;
    const m = montar({}, previo);
    expect(await aplicarAlta({ tenantId: 'tenant-b', config: cfg(), manifiestos, almacen: m.almacen, aplicar: true })).toEqual({ diferencias: [], aplicado: false });
    expect(m.escrituras).toEqual([]);
  });
});

describe('alta: apariencia base del sitio (sitio/config)', () => {
  const conSitio = (inicial: unknown = null, sitio: unknown = null) => {
    const creadas: unknown[] = [];
    const escrituras: Tenant[] = [];
    const almacen: AlmacenTenant = {
      leer: async () => inicial,
      escribir: async (_id, doc) => {
        escrituras.push(doc);
      },
      tieneSubcolecciones: async () => false,
      firmaHeredadaBloquea: async () => false,
      leerConfigSitio: async () => sitio,
      crearConfigSitio: async (_id, doc) => {
        creadas.push(doc);
      },
    };
    return { almacen, creadas, escrituras };
  };

  it('--verificar la muestra en el diff y no escribe nada', async () => {
    const { almacen, creadas, escrituras } = conSitio();
    const r = await aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: false });
    expect(r.diferencias).toContainEqual(expect.stringMatching(/^sitio\/config: ausente/));
    expect(creadas).toEqual([]);
    expect(escrituras).toEqual([]);
  });

  it('--aplicar crea sitio/config con la plantilla por defecto, sin WhatsApp y sin mediciones', async () => {
    const { almacen, creadas, escrituras } = conSitio();
    const r = await aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true });
    expect(r.aplicado).toBe(true);
    expect(escrituras).toHaveLength(1);
    expect(creadas).toEqual([CONFIG_SITIO_BASE]);
    expect(CONFIG_SITIO_BASE).toEqual({ plantillaActiva: 'cielo', whatsappNovuchat: '', medicion: {} });
  });

  it('nunca sobreescribe una configuración existente', async () => {
    const previo = JSON.parse(JSON.stringify(tenantDe(cfg()))) as unknown;
    const { almacen, creadas } = conSitio(previo, { plantillaActiva: 'ambar', whatsappNovuchat: '59171234567', medicion: {} });
    const r = await aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true });
    expect(r).toEqual({ diferencias: [], aplicado: false });
    expect(creadas).toEqual([]);
  });

  it('con el tenant ya dado de alta pero sin sitio/config, la crea sin tocar el documento del tenant', async () => {
    const previo = JSON.parse(JSON.stringify(tenantDe(cfg()))) as unknown;
    const { almacen, creadas, escrituras } = conSitio(previo);
    const r = await aplicarAlta({ tenantId: 't', config: cfg(), manifiestos, almacen, aplicar: true });
    expect(r.aplicado).toBe(true);
    expect(escrituras).toEqual([]);
    expect(creadas).toEqual([CONFIG_SITIO_BASE]);
  });

  it('sin la consola encendida no toca el sitio', async () => {
    const { almacen, creadas } = conSitio();
    const r = await aplicarAlta({ tenantId: 't', config: cfg({ modulos: ['inventarios'] }), manifiestos, almacen, aplicar: true });
    expect(r.diferencias.some((d) => d.startsWith('sitio/config'))).toBe(false);
    expect(creadas).toEqual([]);
  });
});
