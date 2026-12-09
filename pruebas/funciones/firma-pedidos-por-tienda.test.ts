// Firma de pedidos de NovuChat por tienda (sin emulador, entorno doble): cada host verifica con la clave de SU tenant. Una firma válida de
// la tienda A da 401 en el host de B; un tenant heredado (campo ausente) sigue con el maestro byte a byte. El doble de Firestore del
// manejador no tiene transacciones: la anulación lleva una fecha inválida para que, pasada la firma, responda 400 sin escribir nada.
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

function montar(docs: Record<string, unknown>, maestro = MAESTRO) {
  const firestore = { doc: (ruta: string) => ({ get: () => Promise.resolve({ exists: Object.hasOwn(docs, ruta), data: () => docs[ruta] }) }) };
  const modulos = crearLectoresModulos(firestore, () => AHORA);
  const e = { ahora: () => AHORA, tenantDelHost: crearLectorDominios(firestore, () => AHORA), modulosDelTenant: modulos.modulos, estadoModulosDelTenant: modulos.estado, firestore, db: {} } as never;
  const mem = () => limiteMemoria(1000, 60_000);
  const cfg: ConfigRouter = {
    secretoReconstruccion: '',
    recaptcha: { verificar: () => Promise.resolve({ valido: true, puntaje: 0.9 }) },
    appCheck: { verificar: () => Promise.resolve(true) },
    novuchat: { sitioUrl: '', mediosBaseUrl: 'https://medios.test', limite: mem(), secretoPedidos: maestro },
    limiteContacto: mem(),
    limiteMemoria: { novuchat: mem(), disponibilidad: mem(), contacto: mem(), vista: mem(), vistaGlobal: mem(), vistaProducto: mem(), hosts: mem(), hostsGlobal: mem() },
  };
  return { e, cfg };
}

const escenario = (): Record<string, unknown> => ({
  [`tenants/${A}`]: { ...TENANT_TODO_ENCENDIDO, firmaPedidos: 'derivada' },
  [`tenants/${B}`]: { ...TENANT_TODO_ENCENDIDO, firmaPedidos: 'derivada' },
  [`tenants/${C}`]: TENANT_TODO_ENCENDIDO, // heredada: sin el campo
  [`dominios/${HOST[A]}`]: { tenantId: A },
  [`dominios/${HOST[B]}`]: { tenantId: B },
  [`dominios/${HOST[C]}`]: { tenantId: C },
});

const RUTAS = ['/api/novuchat/v1/pedidos/anular', '/api/novuchat/v1/pedidos/confirmar'] as const;
const enviar = (ruta: (typeof RUTAS)[number], host: string, secreto: string, tenantId: string) => {
  // anular: fecha inválida -> 400 tras la firma. confirmar: cuerpo sin ítems válidos -> 400 tras la firma.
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
  describe(`${ruta}: clave de firma por tienda`, () => {
    it('la firma con la clave de la propia tienda pasa; la de otra tienda, la del maestro o una inventada dan 401', async () => {
      const m = montar(escenario());
      const claveA = derivarClavePedidos(MAESTRO, A);
      const claveB = derivarClavePedidos(MAESTRO, B);
      // Propia: pasa la firma (400 por el cuerpo, nunca 401 ni 404).
      expect((await enrutar(m.e, enviar(ruta, HOST[A], claveA, A), m.cfg)).status).toBe(400);
      expect((await enrutar(m.e, enviar(ruta, HOST[B], claveB, B), m.cfg)).status).toBe(400);
      // Una firma válida de A en el host de B (y al revés): 401.
      for (const [host, clave, t] of [[HOST[B], claveA, B], [HOST[A], claveB, A]] as const) {
        const r = await enrutar(m.e, enviar(ruta, host, clave, t), m.cfg);
        expect([r.status, r.cuerpo]).toEqual([401, { error: 'firma-invalida' }]);
      }
      // El maestro no firma por una tienda derivada.
      expect((await enrutar(m.e, enviar(ruta, HOST[A], MAESTRO, A), m.cfg)).status).toBe(401);
      expect((await enrutar(m.e, enviar(ruta, HOST[A], 'inventada', A), m.cfg)).status).toBe(401);
    });

    it('un tenant heredado (campo ausente) sigue firmando con el maestro, y la clave derivada no le sirve', async () => {
      const m = montar(escenario());
      expect((await enrutar(m.e, enviar(ruta, HOST[C], MAESTRO, C), m.cfg)).status).toBe(400);
      expect((await enrutar(m.e, enviar(ruta, HOST[C], derivarClavePedidos(MAESTRO, C), C), m.cfg)).status).toBe(401);
      // 'heredada' explícita equivale a la ausencia.
      const explicita = montar({ ...escenario(), [`tenants/${C}`]: { ...TENANT_TODO_ENCENDIDO, firmaPedidos: 'heredada' } });
      expect((await enrutar(explicita.e, enviar(ruta, HOST[C], MAESTRO, C), explicita.cfg)).status).toBe(400);
    });

    it('valor desconocido de firmaPedidos o sin secreto maestro: 503 no_configurado (falla cerrado)', async () => {
      const raro = montar({ ...escenario(), [`tenants/${A}`]: { ...TENANT_TODO_ENCENDIDO, firmaPedidos: 'otra' } });
      const r = await enrutar(raro.e, enviar(ruta, HOST[A], MAESTRO, A), raro.cfg);
      expect([r.status, r.cuerpo]).toEqual([503, { error: 'no_configurado' }]);
      const sinMaestro = montar(escenario(), '');
      expect((await enrutar(sinMaestro.e, enviar(ruta, HOST[A], MAESTRO, A), sinMaestro.cfg)).status).toBe(503);
    });
  });
}
