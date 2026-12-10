// FIRMA_SOLO_DERIVADA (producción común, B3): con `soloDerivada` solo firman los tenants con `firmaPedidos: 'derivada'`; los demás dan 503.
import { describe, expect, it } from 'vitest';
import { limiteMemoria } from '@novutienda/nucleo';
import { derivarClavePedidos } from '@novutienda/nucleo/servidor';
import { crearLectorDominios } from '../../plataforma/coordinador/dominios.js';
import { crearLectoresModulos } from '../../plataforma/coordinador/modulos-activos.js';
import { enrutar, type ConfigRouter } from '../../plataforma/funciones/servidor/http/router.js';
import { firmar, TENANT_TODO_ENCENDIDO } from './ayudas.js';

const A = 'tienda-a';
const B = 'tienda-b';
const C = 'tienda-c';
const HOST = { [A]: 'tienda-a.test', [B]: 'tienda-b.test', [C]: 'tienda-c.test' } as const;
const AHORA = 1_700_000_000_000;
const MAESTRO = 'maestro-ficticio-de-pedidos';

function montar(soloDerivada?: boolean) {
  const docs: Record<string, unknown> = {
    [`tenants/${A}`]: { ...TENANT_TODO_ENCENDIDO, firmaPedidos: 'derivada' },
    [`tenants/${B}`]: TENANT_TODO_ENCENDIDO,
    [`tenants/${C}`]: { ...TENANT_TODO_ENCENDIDO, firmaPedidos: 'heredada' },
    [`dominios/${HOST[A]}`]: { tenantId: A },
    [`dominios/${HOST[B]}`]: { tenantId: B },
    [`dominios/${HOST[C]}`]: { tenantId: C },
  };
  const firestore = { doc: (ruta: string) => ({ get: () => Promise.resolve({ exists: Object.hasOwn(docs, ruta), data: () => docs[ruta] }) }) };
  const modulos = crearLectoresModulos(firestore, () => AHORA);
  const e = { ahora: () => AHORA, tenantDelHost: crearLectorDominios(firestore, () => AHORA), modulosDelTenant: modulos.modulos, estadoModulosDelTenant: modulos.estado, firestore, db: {} } as never;
  const mem = () => limiteMemoria(1000, 60_000);
  const cfg: ConfigRouter = {
    secretoReconstruccion: '',
    recaptcha: { verificar: () => Promise.resolve({ valido: true, puntaje: 0.9 }) },
    appCheck: { verificar: () => Promise.resolve(true) },
    novuchat: { sitioUrl: '', mediosBaseUrl: 'https://medios.test', limite: mem(), secretoPedidos: MAESTRO, ...(soloDerivada === undefined ? {} : { soloDerivada }) },
    limiteContacto: mem(),
    limiteMemoria: { novuchat: mem(), disponibilidad: mem(), contacto: mem(), vista: mem(), vistaGlobal: mem(), vistaProducto: mem(), hosts: mem(), hostsGlobal: mem() },
  };
  return { e, cfg };
}

const RUTAS = ['/api/novuchat/v1/pedidos/anular', '/api/novuchat/v1/pedidos/confirmar'] as const;
const enviar = (ruta: (typeof RUTAS)[number], host: string, secreto: string, tenantId: string) => {
  const cuerpo = ruta.endsWith('anular')
    ? JSON.stringify({ pedidoId: 'p1', anuladoEn: 'ayer', tenantId })
    : JSON.stringify({ pedidoId: 'p1', items: [], confirmadoEn: 'ayer' });
  const marca = String(AHORA);
  return {
    metodo: 'POST', ruta, url: ruta, consulta: {}, cuerpoCrudo: cuerpo, cuerpo: JSON.parse(cuerpo) as unknown, origen: '203.0.113.1',
    cabeceras: { 'x-forwarded-host': host, 'x-marca-tiempo': marca, 'x-firma': firmar(secreto, marca, cuerpo) },
  };
};

for (const ruta of RUTAS) {
  describe(`${ruta}: FIRMA_SOLO_DERIVADA`, () => {
    it('con true, un tenant derivado con firma correcta pasa la firma (400 por el cuerpo)', async () => {
      const m = montar(true);
      expect((await enrutar(m.e, enviar(ruta, HOST[A], derivarClavePedidos(MAESTRO, A), A), m.cfg)).status).toBe(400);
    });

    it('con true, un tenant sin el campo o con heredada da 503 no_configurado, aun firmado con el maestro', async () => {
      const m = montar(true);
      for (const [host, t] of [[HOST[B], B], [HOST[C], C]] as const) {
        const r = await enrutar(m.e, enviar(ruta, host, MAESTRO, t), m.cfg);
        expect([r.status, r.cuerpo]).toEqual([503, { error: 'no_configurado' }]);
      }
    });

    it('con false o ausente, el tenant heredado sigue firmando con el maestro', async () => {
      for (const valor of [false, undefined]) {
        const m = montar(valor);
        expect((await enrutar(m.e, enviar(ruta, HOST[B], MAESTRO, B), m.cfg)).status).toBe(400);
        expect((await enrutar(m.e, enviar(ruta, HOST[C], MAESTRO, C), m.cfg)).status).toBe(400);
      }
    });
  });
}
