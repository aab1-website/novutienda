import type { JSX } from 'preact';
import { periodoAnterior, rangoDe, type Periodo } from '@novutienda/nucleo';
import type { ProyeccionMonedaVista, ResumenPeriodoMonedaVista, ResumenPeriodoVista, UsuarioVista } from '../../api/tipos.js';
import { Alerta, Cargando, Dato, ErrorCarga, fechaHora } from '../../ui/comun.js';
import { Comparativo } from '../../ui/comparativo.js';
import { useApp } from '../../ui/contexto.js';
import { useCarga } from '../../ui/hooks.js';
import { useIdUnico } from '../../ui/ids.js';
import { ORIGEN_WHATSAPP, TEXTO_WHATSAPP } from '../../util/acciones-auditoria.js';
import { formatearMonto } from '../../util/dinero.js';

// Tarjetas de ventas y caja del Inicio para el supervisor y el administrador. Todo sale de `resumenPeriodo` (por moneda, sin
// convertir). No muestra costo ni margen: aún no existen.

const TOPE_CAJEROS = 5;
const NOMBRE_MONEDA: Readonly<Record<string, string>> = { BOB: 'Bolivianos', USD: 'Dólares', ARS: 'Pesos argentinos' };
const nombreMoneda = (m: string): string => NOMBRE_MONEDA[m] ?? m;
const ventas = (n: number): string => `${n} ${n === 1 ? 'venta' : 'ventas'}`;
const veces = (n: number, uno: string, varias: string): string => `${n} ${n === 1 ? uno : varias}`;

// Destinos: el panel aún no tiene una página de reportes; se enlaza a las pantallas actuales.
const DESTINO_VENTAS = '#/venta/historial';
const DESTINO_CAJA = '#/venta/caja';
const DESTINO_CREDITOS = '#/venta/creditos';
const DESTINO_TURNO = '#/supervision/vivo';

function Tarjeta({ titulo, enlaces, children }: { titulo: string; enlaces: readonly { href: string; texto: string }[]; children: JSX.Element | (JSX.Element | false)[] }): JSX.Element {
  const id = useIdUnico();
  return (
    <section class="tarjeta inicio-tarjeta" aria-labelledby={id}>
      <h2 id={id}>{titulo}</h2>
      {children}
      <p>
        {enlaces.map((e, i) => (
          <span key={e.href}>
            {i > 0 && ' · '}
            <a href={e.href}>{e.texto}</a>
          </span>
        ))}
      </p>
    </section>
  );
}

/** Un bloque por moneda: nunca se suman monedas distintas. */
function PorMoneda({ monedas, children }: { monedas: readonly string[]; children: (m: string) => JSX.Element }): JSX.Element {
  return (
    <>
      {monedas.map((m) => (
        <div key={m} class="inicio-moneda">
          {monedas.length > 1 && <h3>{nombreMoneda(m)}</h3>}
          {children(m)}
        </div>
      ))}
    </>
  );
}

function Vendido({ r, m, antes, periodo }: { r: ResumenPeriodoMonedaVista; m: string; antes: ResumenPeriodoMonedaVista | null; periodo: Periodo }): JSX.Element {
  const f = (c: number): string => formatearMonto(c, m);
  return (
    <>
    <dl class="datos">
      <Dato etiqueta="Ventas realizadas">{r.vendido.cantidad}</Dato>
      <Dato etiqueta="Vendido">{f(r.vendido.total)}</Dato>
      <Dato etiqueta="Anulado en el período">{f(r.anulado.monto)}</Dato>
      <Dato etiqueta="Neto"><strong>{f(r.neto)}</strong></Dato>
    </dl>
    {/* Cada moneda se compara con su propio período anterior, en centavos y sin convertir. */}
    <Comparativo actual={r.neto} anterior={antes?.neto ?? null} periodo={periodo} />
    {r.whatsapp !== undefined && <p class="texto-suave">El total vendido incluye las ventas de caja y las de WhatsApp.</p>}
    {r.luegoAnuladas.cantidad > 0 && <p class="texto-suave">De estas ventas, {veces(r.luegoAnuladas.cantidad, 'ya está anulada', 'ya están anuladas')}.</p>}
    </>
  );
}

function efectivoDeTurno(p: Readonly<Partial<Record<string, ProyeccionMonedaVista>>>): [string, number][] {
  return Object.entries(p).flatMap(([m, x]) => (x === undefined ? [] : [[m, x.efectivoEsperado] as [string, number]]));
}

function Contenido({ datos, anterior, periodo, nombreDe }: { datos: ResumenPeriodoVista; anterior: ResumenPeriodoVista | null; periodo: Periodo; nombreDe: (uid: string) => string }): JSX.Element {
  const { resumen, turnoAbierto } = datos;
  const monedas = resumen.monedas;
  const sinMovimientos = monedas.length === 0;
  const hayWhatsapp = monedas.some((m) => resumen.porMoneda[m]?.whatsapp !== undefined);
  const topCajeros = (m: string): [string, { ventas: number; neto: number }][] =>
    Object.entries(resumen.porCajero)
      .flatMap(([uid, pm]) => (pm[m] === undefined ? [] : [[uid, pm[m]] as [string, { ventas: number; neto: number }]]))
      .sort((a, b) => b[1].neto - a[1].neto)
      .slice(0, TOPE_CAJEROS);
  const cajas = (m: string): [string, { ventas: number; neto: number }][] =>
    Object.entries(resumen.porCaja)
      .flatMap(([id, pm]) => (pm[m] === undefined ? [] : [[id, pm[m]] as [string, { ventas: number; neto: number }]]))
      .sort((a, b) => b[1].neto - a[1].neto);
  const vacio = <p class="texto-suave">No hubo movimientos en este período.</p>;
  return (
    <>
      {resumen.truncado && <Alerta tipo="info">Hay más movimientos de los que se pueden sumar aquí: las cifras son parciales; acorte el período.</Alerta>}
      <div class="inicio-rejilla">
        <Tarjeta titulo={hayWhatsapp ? 'Vendido' : 'Vendido en caja'} enlaces={[{ href: DESTINO_VENTAS, texto: 'Ver ventas' }]}>
          {sinMovimientos ? vacio : <PorMoneda monedas={monedas}>{(m) => <Vendido r={resumen.porMoneda[m] as ResumenPeriodoMonedaVista} m={m} antes={anterior?.resumen.porMoneda[m] ?? null} periodo={periodo} />}</PorMoneda>}
        </Tarjeta>
        <Tarjeta titulo="Cobrado por medio de pago" enlaces={[{ href: DESTINO_VENTAS, texto: 'Ver ventas' }]}>
          {sinMovimientos ? vacio : (
            <PorMoneda monedas={monedas}>
              {(m) => {
                const { cobradoPorMedio: c, whatsapp: w } = resumen.porMoneda[m] as ResumenPeriodoMonedaVista;
                const caja = (
                  <dl class="datos">
                    <Dato etiqueta="En efectivo">{formatearMonto(c.efectivo, m)}</Dato>
                    <Dato etiqueta="Con QR">{formatearMonto(c.qr, m)}</Dato>
                    <Dato etiqueta="Por transferencia">{formatearMonto(c.transferencia, m)}</Dato>
                    <Dato etiqueta="A crédito">{formatearMonto(c.credito, m)}</Dato>
                  </dl>
                );
                if (w === undefined) return caja;
                const total = c.efectivo + c.qr + c.transferencia + w.efectivo + w.qr + w.transferencia;
                return (
                  <>
                    <p><strong>En caja</strong></p>
                    {caja}
                    <p><strong>Por WhatsApp</strong></p>
                    <dl class="datos">
                      <Dato etiqueta="En efectivo">{formatearMonto(w.efectivo, m)}</Dato>
                      <Dato etiqueta="Con QR">{formatearMonto(w.qr, m)}</Dato>
                      <Dato etiqueta="Por transferencia">{formatearMonto(w.transferencia, m)}</Dato>
                    </dl>
                    <p>Cobrado en total (caja y WhatsApp): <strong>{formatearMonto(total, m)}</strong></p>
                  </>
                );
              }}
            </PorMoneda>
          )}
        </Tarjeta>
        <Tarjeta titulo="Anulaciones" enlaces={[{ href: DESTINO_VENTAS, texto: 'Ver anulaciones' }]}>
          {sinMovimientos ? vacio : (
            <PorMoneda monedas={monedas}>
              {(m) => {
                const a = (resumen.porMoneda[m] as ResumenPeriodoMonedaVista).anulado;
                return <p>{veces(a.cantidad, 'venta anulada', 'ventas anuladas')} por {formatearMonto(a.monto, m)}</p>;
              }}
            </PorMoneda>
          )}
        </Tarjeta>
        <Tarjeta titulo="Descuentos" enlaces={[{ href: DESTINO_VENTAS, texto: 'Ver ventas' }]}>
          {sinMovimientos ? vacio : (
            <PorMoneda monedas={monedas}>
              {(m) => {
                const d = (resumen.porMoneda[m] as ResumenPeriodoMonedaVista).vendido.descuentos;
                return <p>{veces(d.cantidad, 'venta con descuento', 'ventas con descuento')} por {formatearMonto(d.monto, m)}</p>;
              }}
            </PorMoneda>
          )}
        </Tarjeta>
        <Tarjeta titulo="Por cajero" enlaces={[{ href: DESTINO_VENTAS, texto: 'Ver ventas' }]}>
          {sinMovimientos ? vacio : (
            <PorMoneda monedas={monedas}>
              {(m) => (
                <ul class="lista-simple">
                  {topCajeros(m).map(([uid, x]) => (
                    <li key={uid}>
                      {nombreDe(uid)}: {formatearMonto(x.neto, m)} ({ventas(x.ventas)})
                    </li>
                  ))}
                </ul>
              )}
            </PorMoneda>
          )}
        </Tarjeta>
        <Tarjeta titulo="Por caja" enlaces={[{ href: DESTINO_VENTAS, texto: 'Ver ventas' }]}>
          {sinMovimientos ? vacio : (
            <PorMoneda monedas={monedas}>
              {(m) => (
                <ul class="lista-simple">
                  {cajas(m).map(([id, x]) => (
                    <li key={id}>
                      {id === ORIGEN_WHATSAPP ? TEXTO_WHATSAPP : `Caja ${id}`}: {formatearMonto(x.neto, m)} ({ventas(x.ventas)})
                    </li>
                  ))}
                </ul>
              )}
            </PorMoneda>
          )}
        </Tarjeta>
        <Tarjeta titulo="Turno abierto" enlaces={[{ href: DESTINO_TURNO, texto: 'Ver turno en vivo' }]}>
          {turnoAbierto === null ? (
            <p>No hay turno abierto.</p>
          ) : (
            <>
              <dl class="datos">
                <Dato etiqueta="Cajero">{nombreDe(turnoAbierto.cajeroUid)}</Dato>
                <Dato etiqueta="Abierto desde">{fechaHora(turnoAbierto.abiertoEnMs)}</Dato>
              </dl>
              {turnoAbierto.abiertoAntesDelPeriodo && <Alerta tipo="info">Este turno se abrió antes del período: ¿quedó sin cerrar?</Alerta>}
              <p>Efectivo que debería haber en la caja:</p>
              <ul class="lista-simple">
                {efectivoDeTurno(turnoAbierto.proyeccion).map(([m, v]) => (
                  <li key={m}>
                    {nombreMoneda(m)}: {formatearMonto(v, m)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Tarjeta>
        <Tarjeta titulo="Ingresos, egresos y cobros de crédito" enlaces={[{ href: DESTINO_CAJA, texto: 'Ver ingresos y egresos' }, { href: DESTINO_CREDITOS, texto: 'Ver créditos' }]}>
          {sinMovimientos ? vacio : (
            <PorMoneda monedas={monedas}>
              {(m) => {
                const r = resumen.porMoneda[m] as ResumenPeriodoMonedaVista;
                return (
                  <dl class="datos">
                    <Dato etiqueta="Ingresos">{formatearMonto(r.ingresos.monto, m)} ({r.ingresos.cantidad})</Dato>
                    <Dato etiqueta="Egresos">{formatearMonto(r.egresos.monto, m)} ({r.egresos.cantidad})</Dato>
                    <Dato etiqueta="Cobros de crédito">{formatearMonto(r.cobrosCredito.monto, m)} ({r.cobrosCredito.cantidad})</Dato>
                  </dl>
                );
              }}
            </PorMoneda>
          )}
        </Tarjeta>
      </div>
    </>
  );
}

/** Ventas y caja del período para sup y adm; el vendedor no ve nada. */
export function InicioPos({ periodo }: { periodo: Periodo }): JSX.Element | null {
  const { api, usuario } = useApp();
  const veTodo = usuario.rol !== 'caj';
  const carga = useCarga(
    () => (veTodo ? api.llamar('resumenPeriodo', { desde: periodo.desde, hasta: periodo.hasta, zona: periodo.zona }) : Promise.resolve(null)),
    [veTodo, periodo.desde, periodo.hasta, periodo.zona],
  );
  // Período anterior (hoy → ayer, semana → la pasada…). Si falla o viene truncado, la tarjeta se ve igual, sin comparar.
  const previo = useCarga(
    () => {
      if (!veTodo) return Promise.resolve(null);
      const r = rangoDe(periodoAnterior(periodo));
      return api.llamar('resumenPeriodo', { desde: r.desde, hasta: r.hasta, zona: r.zona }).catch(() => null);
    },
    [veTodo, periodo.tipo, periodo.desde, periodo.hasta, periodo.zona],
  );
  const usuarios = useCarga(() => (veTodo ? api.llamar('listarUsuarios', {}).catch((): readonly UsuarioVista[] => []) : Promise.resolve<readonly UsuarioVista[]>([])), [veTodo]);
  if (!veTodo) return null;
  // Igual que en el resto de pantallas del POS: el nombre visible de una persona es su correo; si no se conoce, no se inventa.
  const nombreDe = (uid: string): string => (uid === ORIGEN_WHATSAPP ? TEXTO_WHATSAPP : usuarios.datos?.find((u) => u.uid === uid)?.correo || 'usuario no identificado');
  if (carga.error) return <ErrorCarga error={carga.error} reintentar={carga.recargar} />;
  if (carga.cargando || carga.datos === undefined || carga.datos === null) return <Cargando />;
  const anterior = !previo.cargando && previo.datos !== undefined && previo.datos !== null && !previo.datos.resumen.truncado && !carga.datos.resumen.truncado ? previo.datos : null;
  return <Contenido datos={carga.datos} anterior={anterior} periodo={periodo} nombreDe={nombreDe} />;
}
