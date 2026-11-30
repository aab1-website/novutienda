// Acciones agregadas para el panel (ola 3c), contra el emulador: cotizaciones y redondeo, series, auditoría, lecturas del
// sitio, créditos del vendedor, conteo ciego con resultado, costos fuera de movimientos para `sup`, `details.codigo` en
// todos los errores y la búsqueda de usuarios que no revela cuentas de otros negocios.
import { Timestamp } from 'firebase-admin/firestore';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { accion, crearUsuario, hayEmulador, herramientas, sembrarTenant, unico, TENANT_TODO_ENCENDIDO, type Herramientas, type Usuario } from './ayudas.js';

// La pieza que escribe el .xlsx vive en el panel: la prueba la carga por ruta, sin importación profunda estática.
const RUTA_ESCRITOR = '../../paquetes/panel/src/pantallas/inventarios/escritor-xlsx.ts';
type Escritor = typeof import('../../paquetes/panel/src/pantallas/inventarios/escritor-xlsx.js');
const { neutralizarCeldaXlsx } = (await import(/* @vite-ignore */ RUTA_ESCRITOR)) as Escritor;

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

const A = 'falt-a';
const B = 'falt-b';
type Obj = Record<string, unknown>;
const cuerpo = (r: { resultado?: unknown }): Obj => r.resultado as Obj;

describe.skipIf(!hayEmulador)('acciones faltantes del panel (emulador)', () => {
  let h: Herramientas;
  let adm: Usuario;
  let sup: Usuario;
  let caj: Usuario;
  let caj2: Usuario;
  let admB: Usuario;

  beforeAll(async () => {
    h = herramientas();
    await sembrarTenant(h, A, {
      productos: [
        { id: 'celular', nombre: 'Celular X1', precioUSD: { bo: 10000, ar: 10000 }, tienda: 3, conSerie: true, series: ['S-A', 'S-B', 'S-C'] },
        { id: 'lapiz', nombre: 'Lápiz HB', precioUSD: { bo: 1000, ar: 1000 }, tienda: 10 },
      ],
    });
    await sembrarTenant(h, B);
    adm = await crearUsuario(h, { rol: 'adm', tenant: A });
    sup = await crearUsuario(h, { rol: 'sup', tenant: A });
    caj = await crearUsuario(h, { rol: 'caj', tenant: A });
    caj2 = await crearUsuario(h, { rol: 'caj', tenant: A });
    admB = await crearUsuario(h, { rol: 'adm', tenant: B });
  });

  describe('pos.cotizaciones', () => {
    it('todos los roles reciben las dos cotizaciones y la política de redondeo por defecto', async () => {
      for (const u of [caj, sup, adm]) {
        const r = await accion('pos', 'cotizaciones', {}, u.token, A);
        expect(r.status, JSON.stringify(r.error)).toBe(200);
        expect(cuerpo(r)).toMatchObject({
          cotizaciones: { BO: { par: 'BOB/USD', valor: 7, estado: 'vigente', fuente: 'manual' }, AR: { par: 'ARS/USD', valor: 1000, estado: 'vigente' } },
          redondeo: { BOB: { tipo: 'decimales', decimales: 0, modo: 'cercano' }, ARS: { tipo: 'multiplo', multiplo: 1000, modo: 'cercano' } },
        });
      }
      expect((await accion('pos', 'cotizaciones', {}, undefined, A)).status).toBe(401);
      expect((await accion('pos', 'cotizaciones', {}, admB.token, A)).status).toBe(403);
    });

    it('respeta la política del tenant; sin cotización cargada devuelve null por mercado', async () => {
      const C = 'falt-c';
      await sembrarTenant(h, C);
      await h.firestore.doc(`tenants/${C}/config/redondeo`).set({ BOB: { tipo: 'decimales', decimales: 2, modo: 'cercano' }, ARS: { tipo: 'multiplo', multiplo: 500, modo: 'arriba' } });
      const u = await crearUsuario(h, { rol: 'caj', tenant: C });
      const r = await accion('pos', 'cotizaciones', {}, u.token, C);
      expect(r.status).toBe(200);
      expect(cuerpo(r)['redondeo']).toEqual({ BOB: { tipo: 'decimales', decimales: 2, modo: 'cercano' }, ARS: { tipo: 'multiplo', multiplo: 500, modo: 'arriba' } });
      const D = 'falt-d';
      await h.firestore.doc(`tenants/${D}`).set(TENANT_TODO_ENCENDIDO);
      const v = await crearUsuario(h, { rol: 'caj', tenant: D });
      expect(cuerpo(await accion('pos', 'cotizaciones', {}, v.token, D))['cotizaciones']).toEqual({ BO: null, AR: null });
    });
  });

  describe('inventarios.series', () => {
    it('todos los roles ven las unidades de un producto, con filtros y sin costos', async () => {
      const todas = await accion('inventarios', 'series', { productoId: 'celular' }, caj.token, A);
      expect(todas.status, JSON.stringify(todas.error)).toBe(200);
      const unidades = cuerpo(todas)['unidades'] as Obj[];
      expect(unidades.map((u) => u['serie'])).toEqual(['S-A', 'S-B', 'S-C']);
      expect(unidades[0]).toMatchObject({ productoId: 'celular', estado: 'disponible', ubicacionId: 'tienda' });
      expect(JSON.stringify(unidades)).not.toMatch(/costo/i);
      await h.firestore.doc(`tenants/${A}/unidades/celular__S-B`).set({ estado: 'vendida', ventaRef: { tipo: 'venta', id: 'venta-1' } }, { merge: true });
      const libres = cuerpo(await accion('inventarios', 'series', { productoId: 'celular', soloDisponibles: true }, sup.token, A))['unidades'] as Obj[];
      expect(libres.map((u) => u['serie'])).toEqual(['S-A', 'S-C']);
      const vendida = cuerpo(await accion('inventarios', 'series', { productoId: 'celular', ubicacionId: 'tienda' }, adm.token, A))['unidades'] as Obj[];
      expect(vendida.find((u) => u['serie'] === 'S-B')).toMatchObject({ estado: 'vendida', ventaRef: 'venta-1' });
      expect(cuerpo(await accion('inventarios', 'series', { productoId: 'celular', ubicacionId: 'deposito-1' }, adm.token, A))['unidades']).toEqual([]);
      expect((await accion('inventarios', 'series', { productoId: 'celular' }, admB.token, A)).status).toBe(403);
      expect((await accion('inventarios', 'series', { productoId: 'Mal Id' }, adm.token, A)).status).toBe(400);
    });
  });

  describe('consola.auditoria', () => {
    it('solo sup/adm; devuelve los campos de la vista, filtra por rango, acción y persona', async () => {
      // Tenant propio: el sembrado de los demás deja sus propias entradas de auditoría.
      const E = 'falt-e';
      await h.firestore.doc(`tenants/${E}`).set(TENANT_TODO_ENCENDIDO);
      const [supE, admE, cajE] = await Promise.all([crearUsuario(h, { rol: 'sup', tenant: E }), crearUsuario(h, { rol: 'adm', tenant: E }), crearUsuario(h, { rol: 'caj', tenant: E })]);
      const col = h.firestore.collection(`tenants/${E}/auditoria`);
      const base = Date.parse('2026-10-10T12:00:00Z');
      await col.add({ tenantId: E, uid: 'u-1', rol: 'adm', accion: 'seccion.crear', ruta: 'x', en: Timestamp.fromMillis(base), resumenDespues: { visible: true }, motivo: 'm1' });
      await col.add({ tenantId: E, uid: 'u-2', rol: 'sup', accion: 'ficha.guardar', ruta: 'y', en: Timestamp.fromMillis(base + 86_400_000) });
      await col.add({ tenantId: E, uid: 'u-1', rol: 'adm', accion: 'ficha.guardar', ruta: 'z', en: Timestamp.fromMillis(base + 2 * 86_400_000) });
      expect((await accion('consola', 'auditoria', {}, cajE.token, E)).status).toBe(403);
      const todas = cuerpo(await accion('consola', 'auditoria', {}, supE.token, E))['entradas'] as Obj[];
      expect(todas.map((e) => e['ruta'])).toEqual(['z', 'y', 'x']);
      expect(todas[2]).toMatchObject({ uid: 'u-1', rol: 'adm', accion: 'seccion.crear', fecha: '2026-10-10T12:00:00.000Z', motivo: 'm1' });
      expect(JSON.stringify(todas)).not.toContain('resumen');
      const rango = cuerpo(await accion('consola', 'auditoria', { desde: base + 3_600_000, hasta: base + 86_400_000 + 1000 }, admE.token, E))['entradas'] as Obj[];
      expect(rango.map((e) => e['ruta'])).toEqual(['y']);
      const porAccion = cuerpo(await accion('consola', 'auditoria', { accion: 'ficha.guardar', uid: 'u-1' }, admE.token, E))['entradas'] as Obj[];
      expect(porAccion.map((e) => e['ruta'])).toEqual(['z']);
      expect(cuerpo(await accion('consola', 'auditoria', { limite: 1 }, admE.token, E))['entradas']).toHaveLength(1);
      // Aislamiento: la auditoría de B no trae entradas de E.
      expect((cuerpo(await accion('consola', 'auditoria', {}, admB.token, B))['entradas'] as Obj[]).some((e) => ['x', 'y', 'z'].includes(String(e['ruta'])))).toBe(false);
    });
  });

  describe('lecturas del sitio', () => {
    it('fichas, secciones (en orden del índice), carruseles y configuración: solo sup/adm', async () => {
      await h.firestore.doc(`tenants/${A}/fichasWeb/celular`).set({ descripcion: 'Un celular' });
      await h.firestore.doc(`tenants/${A}/secciones/b-uno`).set({ id: 'b-uno', visible: true });
      await h.firestore.doc(`tenants/${A}/secciones/a-dos`).set({ id: 'a-dos', visible: false });
      await h.firestore.doc(`tenants/${A}/sitio/indice`).set({ secciones: ['b-uno', 'a-dos'] });
      await h.firestore.doc(`tenants/${A}/carruseles/inicio`).set({ plantilla: 'inicio', items: [] });
      for (const a of ['fichas', 'secciones', 'carruseles', 'configSitio']) expect((await accion('consola', a, {}, caj.token, A)).status, a).toBe(403);
      expect(cuerpo(await accion('consola', 'fichas', {}, sup.token, A))['fichas']).toEqual([{ productoId: 'celular', ficha: { descripcion: 'Un celular' } }]);
      expect((cuerpo(await accion('consola', 'secciones', {}, sup.token, A))['secciones'] as Obj[]).map((s) => s['id'])).toEqual(['b-uno', 'a-dos']);
      expect(cuerpo(await accion('consola', 'carruseles', {}, adm.token, A))['carruseles']).toEqual([{ plantilla: 'inicio', items: [] }]);
      expect(cuerpo(await accion('consola', 'configSitio', {}, sup.token, A))['config']).toBeNull();
      await h.firestore.doc(`tenants/${A}/sitio/config`).set({ plantilla: 'clasica' });
      expect(cuerpo(await accion('consola', 'configSitio', {}, adm.token, A))['config']).toEqual({ plantilla: 'clasica' });
      // Aislamiento por tenant.
      expect(cuerpo(await accion('consola', 'fichas', {}, admB.token, B))['fichas']).toEqual([]);
    });
  });

  describe('pos.resumenPeriodo', () => {
    const periodo = { desde: '2026-11-01T04:00:00.000Z', hasta: '2026-11-02T04:00:00.000Z', zona: 'America/La_Paz' };
    it('valida el rango y la zona, y niega al vendedor', async () => {
      expect((await accion('pos', 'resumenPeriodo', periodo, caj.token, A)).status).toBe(403);
      expect((await accion('pos', 'resumenPeriodo', { ...periodo, hasta: '2027-11-05T04:00:00.000Z' }, sup.token, A)).status).toBe(400);
      expect((await accion('pos', 'resumenPeriodo', { ...periodo, desde: '2026-11-01T00:00:00' }, sup.token, A)).status).toBe(400);
      expect((await accion('pos', 'resumenPeriodo', { ...periodo, desde: '2026-11-01T00:00:00-04:00' }, sup.token, A)).status).toBe(400);
      expect((await accion('pos', 'resumenPeriodo', { ...periodo, zona: 'America/Argentina/Buenos_Aires' }, sup.token, A)).status).toBe(400);
      expect((await accion('pos', 'resumenPeriodo', { ...periodo, hasta: periodo.desde }, sup.token, A)).status).toBe(400);
      expect((await accion('pos', 'resumenPeriodo', { ...periodo, zona: 'No/Existe' }, sup.token, A)).status).toBe(400);
      const ok = cuerpo(await accion('pos', 'resumenPeriodo', periodo, sup.token, A));
      expect(ok['periodo']).toEqual(periodo);
      expect((ok['resumen'] as Obj)['truncado']).toBe(false);
    });
  });

  describe('pos.reportes del período', () => {
    const periodo = { desde: '2026-11-01T04:00:00.000Z', hasta: '2026-11-02T04:00:00.000Z', zona: 'America/La_Paz' };
    it('niegan al vendedor, validan la agrupación y devuelven reportes vacíos con sup', async () => {
      for (const a of ['reporteVentas', 'reporteAnulaciones', 'reporteDescuentos', 'reporteCierres', 'reporteCaja']) {
        expect((await accion('pos', a, { ...periodo, agrupacion: 'moneda' }, caj.token, A)).status).toBe(403);
      }
      expect((await accion('pos', 'reporteCreditos', {}, caj.token, A)).status).toBe(403);
      expect((await accion('pos', 'exportarReporteCsv', { reporte: 'caja', ...periodo }, caj.token, A)).status).toBe(403);
      expect((await accion('pos', 'reporteVentas', { ...periodo, agrupacion: 'cliente' }, sup.token, A)).status).toBe(400);
      expect((await accion('pos', 'reporteVentas', periodo, sup.token, A)).status).toBe(400);
      expect((await accion('pos', 'exportarReporteCsv', { reporte: 'ventas', ...periodo }, sup.token, A)).status).toBe(400);
      expect((await accion('pos', 'exportarReporteCsv', { reporte: 'caja' }, sup.token, A)).status).toBe(400);
      const ok = cuerpo(await accion('pos', 'reporteVentas', { ...periodo, agrupacion: 'vendedor' }, sup.token, A));
      expect(ok['filas']).toEqual([]);
      expect(ok['truncado']).toBe(false);
      expect(cuerpo(await accion('pos', 'reporteCreditos', {}, sup.token, A))['filas']).toEqual([]);
      expect(cuerpo(await accion('pos', 'exportarReporteCsv', { reporte: 'cierres', ...periodo }, sup.token, A))['csv']).toContain('Turno');
    });
  });

  describe.each([['pos', 'respaldo de ventas y caja', 'pos.respaldo-descargado'], ['recibos', 'respaldo de recibos', 'recibos.respaldo-descargado']] as const)('%s.exportarRespaldo', (modulo, _texto, auditoria) => {
    const T = `falt-resp-${modulo}`;
    let admR: Usuario;
    beforeAll(async () => {
      await sembrarTenant(h, T);
      admR = await crearUsuario(h, { rol: 'adm', tenant: T });
      await h.firestore.doc(`tenants/${T}/ventas/v-1`).set({
        ventaId: 'v-1', turnoId: 't-1', cajaId: 'caja-1', cajeroUid: 'u-1', estado: 'confirmada', moneda: 'BOB', serie: 'A', receiptNo: 1, creadoEnMs: Date.parse('2026-11-10T03:30:00.000Z'),
        subtotal: 10_000, total: 10_000, lineas: [{ productoId: 'p', nombre: 'Lápiz', cantidad: 1, precioUnitario: 10_000, almacenId: 'tienda', series: [] }], pagos: [{ medio: 'efectivo', moneda: 'BOB', monto: 10_000 }],
        cliente: { nombre: '=HYPERLINK("http://malo","x")' },
      });
      await h.firestore.doc(`tenants/${T}/recibos/recibo-v-1`).set({
        reciboId: 'recibo-v-1', tenantId: T, ventaId: 'v-1', numero: 'A-000001', estado: 'EMITIDO', fecha: '2026-11-09', emitidoEn: '2026-11-10T03:30:00.000Z', moneda: 'BOB', total: 10_000,
        cotizacion: null, lineas: [], pagos: [], plantilla: { negocio: { nombre: 'Tienda' } }, envioWhatsapp: { estado: 'no_enviado' },
      });
    });

    it('el vendedor y el supervisor reciben 403; sin sesión, 401', async () => {
      const cajT = await crearUsuario(h, { rol: 'caj', tenant: T });
      const supT = await crearUsuario(h, { rol: 'sup', tenant: T });
      for (const u of [cajT, supT]) {
        const r = await accion(modulo, 'exportarRespaldo', {}, u.token, T);
        expect(r.status).toBe(403);
        expect(r.error?.status).toBe('PERMISSION_DENIED');
      }
      expect((await accion(modulo, 'exportarRespaldo', {}, undefined, T)).status).toBe(401);
    });

    it('el administrador recibe las hojas con los datos del comercio y queda auditado sin datos', async () => {
      const r = await accion(modulo, 'exportarRespaldo', {}, admR.token, T);
      expect(r.status, JSON.stringify(r.error)).toBe(200);
      const hojas = cuerpo(r)['hojas'] as { nombre: string; filas: (string | number)[][] }[];
      expect(cuerpo(r)['recortado']).toBe(false);
      if (modulo === 'pos') {
        expect(hojas.map((x) => x.nombre)).toEqual(['Ventas', 'Líneas de venta', 'Pagos', 'Anulaciones', 'Turnos', 'Movimientos de caja', 'Créditos', 'Cobros de crédito']);
        expect(hojas[0]?.filas[1]?.slice(0, 2)).toEqual(['A-000001', '2026-11-09 23:30']);
        expect(hojas[0]?.filas[1]?.[8]).toBe(100);
        // Las hojas llevan el texto tal cual; el escritor del .xlsx lo neutraliza una sola vez.
        expect(hojas[0]?.filas[1]?.[13]).toBe('=HYPERLINK("http://malo","x")');
        expect(neutralizarCeldaXlsx(String(hojas[0]?.filas[1]?.[13]))).toBe(`'=HYPERLINK("http://malo","x")`);
      } else {
        expect(hojas.map((x) => x.nombre)).toEqual(['Recibos']);
        expect(hojas[0]?.filas[1]).toEqual(['A-000001', '2026-11-09 23:30', '', 'BOB', 100, 'Emitido', '', 'Sin enviar']);
      }
      const aud = (await h.firestore.collection(`tenants/${T}/auditoria`).where('accion', '==', auditoria).get()).docs.map((d) => d.data());
      expect(aud.length).toBeGreaterThanOrEqual(1);
      expect(aud[0]?.['uid']).toBe(admR.uid);
      expect(aud[0]?.['rol']).toBe('adm');
      expect(aud[0]?.['resumenAntes']).toBeUndefined();
      expect(aud[0]?.['resumenDespues']).toBeUndefined();
    });

    it('el propietario de la plataforma sin rol en el comercio recibe denegado', async () => {
      const op = await crearUsuario(h, { roles: {}, propietario: true });
      const r = await accion(modulo, 'exportarRespaldo', {}, op.token, T);
      expect([403]).toContain(r.status);
      expect(r.error?.status).toBe('PERMISSION_DENIED');
    });

    it('limita los respaldos: el sexto en una hora se rechaza y no afecta a otro usuario', async () => {
      const otro = await crearUsuario(h, { rol: 'adm', tenant: T });
      for (let i = 0; i < 5; i++) expect((await accion(modulo, 'exportarRespaldo', {}, otro.token, T)).status).toBe(200);
      const sexta = await accion(modulo, 'exportarRespaldo', {}, otro.token, T);
      expect(sexta.status).toBe(429);
      expect(sexta.error?.status).toBe('RESOURCE_EXHAUSTED');
      expect(sexta.error?.message).toMatch(/descargó el respaldo/);
      expect((await accion(modulo, 'exportarRespaldo', {}, admR.token, T)).status).toBe(200);
    });
  });

  describe('pos: tipos de caja y depósitos', () => {
    const TD = 'falt-depositos';
    let admD: Usuario;
    let cajD: Usuario;
    let supD: Usuario;
    beforeAll(async () => {
      await sembrarTenant(h, TD);
      admD = await crearUsuario(h, { rol: 'adm', tenant: TD });
      cajD = await crearUsuario(h, { rol: 'caj', tenant: TD });
      supD = await crearUsuario(h, { rol: 'sup', tenant: TD });
    });

    it('el vendedor lee los tipos pero no los guarda', async () => {
      const leer = await accion('pos', 'leerTiposCaja', {}, cajD.token, TD);
      expect(leer.status, JSON.stringify(leer.error)).toBe(200);
      expect((cuerpo(leer)['egreso'] as Obj[]).map((t) => t['id'])).toEqual(['otro-egreso', 'deposito-banco']);
      const guardar = await accion('pos', 'guardarTiposCaja', { egreso: [], ingreso: [] }, cajD.token, TD);
      expect(guardar.status).toBe(403);
      expect((await accion('pos', 'guardarTiposCaja', { egreso: [], ingreso: [] }, supD.token, TD)).status).toBe(403);
    });

    it('el vendedor no anula depósitos', async () => {
      const r = await accion('pos', 'anularDeposito', { requestId: '00000000-0000-4000-8000-0000000000d1', depositoId: '00000000-0000-4000-8000-0000000000d2', motivo: 'x' }, cajD.token, TD);
      expect(r.status).toBe(403);
    });

    it('registrarMovimientoCaja sin categoriaId es 400', async () => {
      const r = await accion('pos', 'registrarMovimientoCaja', { requestId: '00000000-0000-4000-8000-0000000000d3', movimiento: { tipo: 'egreso', moneda: 'BOB', monto: 100, motivo: 'm' } }, cajD.token, TD);
      expect(r.status).toBe(400);
    });

    it('con un turno abierto: el que registró el depósito no lo anula; otro supervisor sí', async () => {
      const turnoId = '00000000-0000-4000-8000-0000000000d4';
      const ab = await accion('pos', 'abrirTurno', { turnoId, apertura: { BOB: 10_000 } }, supD.token, TD);
      expect(ab.status, JSON.stringify(ab.error)).toBe(200);
      const depId = '00000000-0000-4000-8000-0000000000d5';
      const dep = await accion('pos', 'registrarDeposito', { requestId: depId, deposito: { moneda: 'BOB', monto: 3000, banco: 'Banco Unión', comprobante: 'B-1' } }, supD.token, TD);
      expect(dep.status, JSON.stringify(dep.error)).toBe(200);
      const propio = await accion('pos', 'anularDeposito', { requestId: '00000000-0000-4000-8000-0000000000d6', depositoId: depId, motivo: 'error' }, supD.token, TD);
      expect(propio.status).toBe(403);
      const otro = await accion('pos', 'anularDeposito', { requestId: '00000000-0000-4000-8000-0000000000d6', depositoId: depId, motivo: 'error' }, admD.token, TD);
      expect(otro.status, JSON.stringify(otro.error)).toBe(200);
      expect((cuerpo(otro)['contramovimiento'] as Obj)['categoriaId']).toBe('anulacion-deposito');
      const otra = await accion('pos', 'anularDeposito', { requestId: '00000000-0000-4000-8000-0000000000d7', depositoId: depId, motivo: 'otra vez' }, admD.token, TD);
      // El callable traduce failed-precondition a HTTP 400 (no 412) y lleva el código del módulo en details.
      expect(otra.status).toBe(400);
      expect(otra.error?.status).toBe('FAILED_PRECONDITION');
      expect(otra.error?.details).toMatchObject({ codigo: 'movimiento-ya-anulado' });
    });
  });

  describe('pos: multas', () => {
    const TM = 'falt-multas';
    let admM: Usuario;
    let supM: Usuario;
    let sup2M: Usuario;
    let cajM: Usuario;
    let caj2M: Usuario;
    const id = (n: number): string => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
    const multa = (uid: string, extra: Obj = {}): Obj => ({ vendedorUid: uid, moneda: 'BOB', monto: 2500, motivo: 'Llegó tarde', ...extra });
    beforeAll(async () => {
      await sembrarTenant(h, TM);
      admM = await crearUsuario(h, { rol: 'adm', tenant: TM });
      supM = await crearUsuario(h, { rol: 'sup', tenant: TM });
      sup2M = await crearUsuario(h, { rol: 'sup', tenant: TM });
      cajM = await crearUsuario(h, { rol: 'caj', tenant: TM });
      caj2M = await crearUsuario(h, { rol: 'caj', tenant: TM });
      // El espejo de miembros lo escriben asignarRol y las invitaciones; aquí se siembra igual.
      for (const [u, rol] of [[admM, 'adm'], [supM, 'sup'], [sup2M, 'sup'], [cajM, 'caj'], [caj2M, 'caj']] as const) await h.firestore.doc(`tenants/${TM}/miembros/${u.uid}`).set({ rol });
    });

    it('el vendedor no impone ni anula multas', async () => {
      expect((await accion('pos', 'imponerMulta', { requestId: id(1), multa: multa(caj2M.uid) }, cajM.token, TM)).status).toBe(403);
      expect((await accion('pos', 'anularMulta', { multaId: id(1), motivo: 'x' }, cajM.token, TM)).status).toBe(403);
      expect((await accion('pos', 'multas', {}, cajM.token, TM)).status).toBe(403);
      expect((await accion('pos', 'reporteMultas', { desde: '2026-11-01T04:00:00.000Z', hasta: '2026-12-01T04:00:00.000Z', zona: 'America/La_Paz' }, cajM.token, TM)).status).toBe(403);
    });

    it('nadie se multa a sí mismo y el supervisor no multa a otro supervisor', async () => {
      const propia = await accion('pos', 'imponerMulta', { requestId: id(2), multa: multa(supM.uid) }, supM.token, TM);
      expect(propia.status).toBe(403);
      expect(propia.error?.details).toMatchObject({ codigo: 'automulta' });
      expect((await accion('pos', 'imponerMulta', { requestId: id(3), multa: multa(admM.uid) }, admM.token, TM)).error?.details).toMatchObject({ codigo: 'automulta' });
      expect((await accion('pos', 'imponerMulta', { requestId: id(4), multa: multa(sup2M.uid) }, supM.token, TM)).status).toBe(403);
      expect((await accion('pos', 'imponerMulta', { requestId: id(5), multa: multa('no-existe') }, supM.token, TM)).status).toBe(400);
    });

    it('el supervisor multa a un vendedor; el vendedor ve la suya, paga solo la suya y necesita un turno abierto', async () => {
      const imp = await accion('pos', 'imponerMulta', { requestId: id(10), multa: multa(cajM.uid) }, supM.token, TM);
      expect(imp.status, JSON.stringify(imp.error)).toBe(200);
      expect(cuerpo(imp)['multa']).toMatchObject({ multaId: id(10), estado: 'pendiente', impuestaRol: 'sup' });
      const mias = await accion('pos', 'misMultas', { estado: 'pendiente' }, cajM.token, TM);
      expect((cuerpo(mias)['multas'] as Obj[]).map((m) => m['multaId'])).toEqual([id(10)]);
      expect(cuerpo(await accion('pos', 'misMultas', {}, caj2M.token, TM))['multas']).toEqual([]);
      const ajena = await accion('pos', 'pagarMulta', { requestId: id(11), multaId: id(10) }, caj2M.token, TM);
      expect(ajena.status).toBe(403);
      const sinTurno = await accion('pos', 'pagarMulta', { requestId: id(11), multaId: id(10) }, cajM.token, TM);
      expect(sinTurno.status).toBe(404);
      expect(sinTurno.error?.details).toMatchObject({ codigo: 'sin-turno' });
      const inexistente = await accion('pos', 'pagarMulta', { requestId: id(12), multaId: id(99) }, cajM.token, TM);
      expect(inexistente.error?.details).toMatchObject({ codigo: 'multa-inexistente' });
    });

    it('paga en su turno: ingreso con el tipo del sistema, multa pagada y ya no se anula ni se paga otra vez', async () => {
      expect((await accion('pos', 'abrirTurno', { turnoId: id(20), apertura: { BOB: 10_000 } }, cajM.token, TM)).status).toBe(200);
      const pago = await accion('pos', 'pagarMulta', { requestId: id(21), multaId: id(10) }, cajM.token, TM);
      expect(pago.status, JSON.stringify(pago.error)).toBe(200);
      expect(cuerpo(pago)['movimiento']).toMatchObject({ tipo: 'ingreso', categoriaId: 'pago-multa', multaId: id(10), monto: 2500 });
      expect(cuerpo(pago)['multa']).toMatchObject({ estado: 'pagada' });
      const otra = await accion('pos', 'pagarMulta', { requestId: id(22), multaId: id(10) }, cajM.token, TM);
      expect(otra.status).toBe(400);
      expect(otra.error?.details).toMatchObject({ codigo: 'multa-no-pendiente' });
      const anular = await accion('pos', 'anularMulta', { multaId: id(10), motivo: 'x' }, admM.token, TM);
      expect(anular.error?.details).toMatchObject({ codigo: 'multa-no-pendiente' });
      const lista = await accion('pos', 'multas', { estado: 'pagada' }, supM.token, TM);
      expect((cuerpo(lista)['multas'] as Obj[]).map((m) => m['multaId'])).toEqual([id(10)]);
    });

    it('el administrador multa a un supervisor; el multado no la anula y otro sí', async () => {
      const imp = await accion('pos', 'imponerMulta', { requestId: id(30), multa: multa(supM.uid, { monto: 700 }) }, admM.token, TM);
      expect(imp.status, JSON.stringify(imp.error)).toBe(200);
      const propia = await accion('pos', 'anularMulta', { multaId: id(30), motivo: 'x' }, supM.token, TM);
      expect(propia.status).toBe(403);
      expect(propia.error?.details).toMatchObject({ codigo: 'multa-propia' });
      const otra = await accion('pos', 'anularMulta', { multaId: id(30), motivo: 'perdonada' }, admM.token, TM);
      expect(otra.status, JSON.stringify(otra.error)).toBe(200);
      expect(cuerpo(otra)['multa']).toMatchObject({ estado: 'anulada' });
    });

    it('visibilidad: el supervisor ve solo las multas de vendedores; las de supervisores, el administrador y el propio multado', async () => {
      const periodo = { desde: '2026-11-01T04:00:00.000Z', hasta: '2026-12-31T04:00:00.000Z', zona: 'America/La_Paz' };
      expect((await accion('pos', 'imponerMulta', { requestId: id(40), multa: multa(supM.uid, { monto: 900 }) }, admM.token, TM)).status).toBe(200);
      const ids = (r: Parameters<typeof cuerpo>[0], clave: string): unknown[] => (cuerpo(r)[clave] as Obj[]).map((m) => m['multaId'] ?? m['vendedorUid']);
      const deSup = await accion('pos', 'multas', {}, supM.token, TM);
      expect(ids(deSup, 'multas')).not.toContain(id(40));
      expect(ids(deSup, 'multas')).toContain(id(10));
      expect(ids(await accion('pos', 'multas', {}, admM.token, TM), 'multas')).toEqual(expect.arrayContaining([id(10), id(40)]));
      const repSup = await accion('pos', 'reporteMultas', periodo, supM.token, TM);
      const repAdm = await accion('pos', 'reporteMultas', periodo, admM.token, TM);
      expect((cuerpo(repSup)['filas'] as Obj[]).map((f) => f['multaId'])).not.toContain(id(40));
      expect((cuerpo(repAdm)['filas'] as Obj[]).map((f) => f['multaId'])).toContain(id(40));
      const csvSup = await accion('pos', 'exportarReporteCsv', { reporte: 'multas', ...periodo }, supM.token, TM);
      expect(String(cuerpo(csvSup)['csv'])).not.toContain(id(40));
      expect(String(cuerpo(csvSup)['csv'])).toContain('Persona multada');
      expect(String(cuerpo(await accion('pos', 'exportarReporteCsv', { reporte: 'multas', ...periodo }, admM.token, TM))['csv'])).toContain(id(40));
      // El multado sigue viendo la suya, con su motivo.
      const mias = await accion('pos', 'misMultas', { estado: 'pendiente' }, supM.token, TM);
      expect(cuerpo(mias)['multas']).toEqual([expect.objectContaining({ multaId: id(40), motivo: 'Llegó tarde', vendedorRol: 'sup' })]);
    });

    it('solo anula quien la impuso o un administrador', async () => {
      expect((await accion('pos', 'anularMulta', { multaId: id(40), motivo: 'x' }, sup2M.token, TM)).error?.details).toMatchObject({ codigo: 'no-autorizado' });
      expect((await accion('pos', 'imponerMulta', { requestId: id(41), multa: multa(caj2M.uid) }, supM.token, TM)).status).toBe(200);
      const ajena = await accion('pos', 'anularMulta', { multaId: id(41), motivo: 'x' }, sup2M.token, TM);
      expect(ajena.status).toBe(403);
      expect(ajena.error?.details).toMatchObject({ codigo: 'no-autorizado' });
      expect((await accion('pos', 'anularMulta', { multaId: id(41), motivo: 'la impuse yo' }, supM.token, TM)).status).toBe(200);
    });

    it('tope: el administrador lo fija; el supervisor no lo supera (failed-precondition) y el administrador sí', async () => {
      expect((await accion('pos', 'guardarTiposCaja', { egreso: [{ id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false }], ingreso: [{ id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false }], topeMulta: { BOB: 1000 } }, supM.token, TM)).status).toBe(403);
      const fijar = await accion('pos', 'guardarTiposCaja', { egreso: [{ id: 'otro-egreso', nombre: 'Otro egreso', activo: true, exigeComprobante: false }], ingreso: [{ id: 'otro-ingreso', nombre: 'Otro ingreso', activo: true, exigeComprobante: false }], topeMulta: { BOB: 1000 } }, admM.token, TM);
      expect(fijar.status, JSON.stringify(fijar.error)).toBe(200);
      const sobre = await accion('pos', 'imponerMulta', { requestId: id(50), multa: multa(cajM.uid, { monto: 1001 }) }, supM.token, TM);
      expect(sobre.status).toBe(400);
      expect(sobre.error?.details).toMatchObject({ codigo: 'multa-supera-tope' });
      expect((await accion('pos', 'imponerMulta', { requestId: id(51), multa: multa(cajM.uid, { monto: 1000 }) }, supM.token, TM)).status).toBe(200);
      expect((await accion('pos', 'imponerMulta', { requestId: id(52), multa: multa(cajM.uid, { monto: 99_999 }) }, admM.token, TM)).status).toBe(200);
    });
  });

  describe('recibos.exportarRespaldo con un documento corrupto', () => {
    it('un comprobante sin total entero no sale en el archivo: error, no una fila con basura', async () => {
      const TC = 'falt-resp-corrupto';
      await sembrarTenant(h, TC);
      const adm = await crearUsuario(h, { rol: 'adm', tenant: TC });
      await h.firestore.doc(`tenants/${TC}/recibos/recibo-x`).set({ reciboId: 'recibo-x', numero: 'A-000009', moneda: 'BOB', total: 'mucho', emitidoEn: '2026-11-10T03:30:00.000Z' });
      const r = await accion('recibos', 'exportarRespaldo', {}, adm.token, TC);
      // El error del módulo (dato corrupto) sale como rechazo, nunca como archivo con filas.
      expect(r.status).toBe(400);
      expect(r.resultado).toBeUndefined();
    });
  });

  describe('pos.creditos', () => {
    it('el vendedor solo ve los créditos de sus ventas; sup/adm ven todos', async () => {
      // El crédito guarda al vendedor: no se consulta a través de las ventas (sin tope de ventas recientes).
      const creditos = h.firestore.collection(`tenants/${A}/creditos`);
      await creditos.doc('v-1').set({ ventaId: 'v-1', cajeroUid: caj.uid, estado: 'pendiente', creadoEnMs: 1000 });
      await creditos.doc('v-2').set({ ventaId: 'v-2', cajeroUid: caj2.uid, estado: 'pendiente', creadoEnMs: 2000 });
      await creditos.doc('v-3').set({ ventaId: 'v-3', cajeroUid: caj.uid, estado: 'cobrado', creadoEnMs: 3000 });
      await creditos.doc('v-4').set({ ventaId: 'v-4', cajeroUid: caj.uid, estado: 'anulado', creadoEnMs: 4000 });
      const ids = async (u: Usuario, datos: object = {}): Promise<unknown[]> => ((cuerpo(await accion('pos', 'creditos', datos, u.token, A))['creditos'] as Obj[]).map((c) => c['ventaId']));
      expect(await ids(caj)).toEqual(['v-4', 'v-3', 'v-1']);
      expect(await ids(caj, { estado: 'pendiente' })).toEqual(['v-1']);
      expect(await ids(caj, { estado: 'anulado' })).toEqual(['v-4']);
      expect(await ids(caj2)).toEqual(['v-2']);
      expect(await ids(sup)).toEqual(['v-4', 'v-3', 'v-2', 'v-1']);
      expect(await ids(sup, { estado: 'anulado' })).toEqual(['v-4']);
      expect(await ids(adm, { estado: 'cobrado' })).toEqual(['v-3']);
      const sinVentas = await crearUsuario(h, { rol: 'caj', tenant: A });
      expect(await ids(sinVentas)).toEqual([]);
    });
  });

  describe('inventarios.conteo (ciego)', () => {
    it('el resultado (teórico, contado, diferencia) solo llega a sup/adm con el conteo cerrado', async () => {
      const conteoId = unico('cnt');
      expect((await accion('inventarios', 'abrirConteo', { operacionId: unico('op'), conteoId, ubicacionId: 'tienda' }, sup.token, A)).status).toBe(200);
      const lin = await accion('inventarios', 'registrarLineaConteo', { operacionId: unico('op'), conteoId, productoId: 'lapiz', contado: 8 }, caj.token, A);
      expect(lin.status, JSON.stringify(lin.error)).toBe(200);
      for (const u of [caj, sup, adm]) {
        const abierto = cuerpo(await accion('inventarios', 'conteo', { conteoId }, u.token, A));
        expect(abierto['resultado'], `abierto/${u.uid}`).toBeUndefined();
        expect(JSON.stringify(abierto)).not.toMatch(/teorico|esperado/i);
      }
      const cierre = await accion('inventarios', 'cerrarConteo', { operacionId: unico('op'), conteoId }, sup.token, A);
      expect(cierre.status, JSON.stringify(cierre.error)).toBe(200);
      expect(cuerpo(await accion('inventarios', 'conteo', { conteoId }, caj.token, A))['resultado']).toBeUndefined();
      for (const u of [sup, adm]) {
        const cerrado = cuerpo(await accion('inventarios', 'conteo', { conteoId }, u.token, A));
        expect(cerrado['resultado']).toEqual([{ productoId: 'lapiz', teorico: 10, contado: 8, diferencia: -2 }]);
      }
    });
  });

  describe('inventarios.movimientos', () => {
    it('el costo unitario es solo del administrador; filtros por tipo y persona', async () => {
      const col = h.firestore.collection(`tenants/${A}/movimientos`);
      const m = (id: string, tipo: string, por: string, ms: number): Promise<unknown> =>
        col.doc(id).set({ operacionId: id, productoId: 'filtro-p', ubicacionId: 'tienda', tipo, delta: 1, saldoUbicacion: 1, saldoTotal: 1, series: [], costoUSDUnit: 4.5, por, rol: 'sup', fecha: Timestamp.fromMillis(ms) });
      await m('mv-1', 'ingreso', 'u-a', 5_000_000_000_000);
      await m('mv-2', 'merma', 'u-b', 5_000_000_001_000);
      await m('mv-3', 'ingreso', 'u-b', 5_000_000_002_000);
      const ops = async (u: Usuario, datos: object): Promise<Obj[]> => cuerpo(await accion('inventarios', 'movimientos', { productoId: 'filtro-p', ...datos }, u.token, A))['movimientos'] as Obj[];
      expect((await ops(sup, {})).map((x) => x['operacionId'])).toEqual(['mv-3', 'mv-2', 'mv-1']);
      expect(JSON.stringify(await ops(sup, {}))).not.toContain('costoUSDUnit');
      expect((await ops(adm, {})).every((x) => x['costoUSDUnit'] === 4.5)).toBe(true);
      expect((await ops(sup, { tipo: 'ingreso' })).map((x) => x['operacionId'])).toEqual(['mv-3', 'mv-1']);
      expect((await ops(sup, { uid: 'u-b' })).map((x) => x['operacionId'])).toEqual(['mv-3', 'mv-2']);
      expect((await ops(adm, { tipo: 'ingreso', uid: 'u-b', limite: 1 })).map((x) => x['operacionId'])).toEqual(['mv-3']);
      expect((await accion('inventarios', 'movimientos', {}, caj.token, A)).status).toBe(403);
    });
  });

  describe('details.codigo en todos los errores', () => {
    it('los errores del borde, de autenticación y de los módulos llevan su código en kebab-case', async () => {
      const kebab = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
      const codigo = (r: { error?: { details?: unknown } }): unknown => (r.error?.details as { codigo?: unknown } | undefined)?.codigo;
      const casos = [
        { r: await accion('pos', 'leerConfig', {}, undefined, A), esperado: 'no-autenticado' },
        { r: await accion('pos', 'leerConfig', {}, admB.token, A), esperado: 'acceso-denegado' },
        { r: await accion('pos', 'guardarConfig', { config: {} }, sup.token, A), esperado: 'acceso-denegado' },
        { r: await accion('pos', 'noExiste', {}, caj.token, A), esperado: 'solicitud-invalida' },
        { r: await accion('pos', 'abrirTurno', { turnoId: 'x' }, caj.token, A), esperado: 'solicitud-invalida' },
        { r: await accion('pos', 'venta', { ventaId: '00000000-0000-4000-8000-0000000000aa' }, caj.token, A), esperado: 'recurso-inexistente' },
        { r: await accion('pos', 'cerrarTurno', { turnoId: '00000000-0000-4000-8000-0000000000bb', contado: {} }, caj.token, A), esperado: undefined },
        { r: await accion('inventarios', 'conteo', { conteoId: 'no-existe' }, sup.token, A), esperado: 'recurso-inexistente' },
        { r: await accion('inventarios', 'traspasar', { operacionId: unico('op'), origenId: 'tienda', destinoId: 'deposito-1', lineas: [{ productoId: 'lapiz', cantidad: 9999 }] }, sup.token, A), esperado: 'stock-insuficiente' },
        { r: await accion('recibos', 'leerRecibo', { reciboId: 'recibo-no-existe' }, sup.token, A), esperado: 'recurso-inexistente' },
        { r: await accion('consola', 'asignarRol', { uid: 'no-existe', rol: 'caj' }, adm.token, A), esperado: undefined },
      ];
      for (const { r, esperado } of casos) {
        expect(r.status, JSON.stringify(r.error)).toBeGreaterThanOrEqual(400);
        const c = codigo(r);
        expect(typeof c === 'string' && kebab.test(c), JSON.stringify(r.error)).toBe(true);
        if (esperado !== undefined) expect(c).toBe(esperado);
      }
      // Los datos inválidos conservan `campos` (sin valores) junto al código.
      const mal = await accion('pos', 'abrirTurno', { turnoId: 'no-es-uuid' }, caj.token, A);
      expect(mal.error?.details).toMatchObject({ codigo: 'solicitud-invalida', campos: expect.any(Array) });
      expect(JSON.stringify(mal.error)).not.toContain('no-es-uuid');
    });
  });

  describe('consola.buscarUsuarioPorCorreo no revela cuentas de otros negocios', () => {
    it('responde solo si la cuenta es miembro del negocio o no tiene ningún negocio; si no, igual que si no existiera', async () => {
      const libre = await crearUsuario(h, {});
      expect((await accion('consola', 'buscarUsuarioPorCorreo', { correo: libre.correo }, adm.token, A)).resultado).toMatchObject({ uid: libre.uid });
      // Miembro de este negocio.
      expect((await accion('consola', 'buscarUsuarioPorCorreo', { correo: sup.correo }, adm.token, A)).resultado).toMatchObject({ uid: sup.uid });
      // Cuenta de otro negocio (no miembro de A): indistinguible de una cuenta inexistente.
      const ajena = await accion('consola', 'buscarUsuarioPorCorreo', { correo: admB.correo }, adm.token, A);
      const inexistente = await accion('consola', 'buscarUsuarioPorCorreo', { correo: 'nadie@prueba.test' }, adm.token, A);
      expect(ajena.status).toBe(404);
      expect(ajena.error).toEqual(inexistente.error);
      // Cuenta con roles en A y en B: es miembro de A, se muestra.
      const doble = await crearUsuario(h, { roles: { [A]: 'caj', [B]: 'caj' } });
      expect((await accion('consola', 'buscarUsuarioPorCorreo', { correo: doble.correo }, adm.token, A)).status).toBe(200);
      // Y desde B tampoco se ve la cuenta que solo es de A.
      expect((await accion('consola', 'buscarUsuarioPorCorreo', { correo: caj.correo }, admB.token, B)).status).toBe(404);
    });
  });
});
