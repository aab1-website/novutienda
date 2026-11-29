// Pantalla «Inicio» (Central): el Tablero con que entran el administrador y el supervisor (D5; el vendedor sigue en Venta).
// Arriba, el período (hoy, ayer, esta semana de lunes a hoy, este mes o entre fechas), resuelto en la zona del mercado
// principal del negocio (D6, D7). Debajo, las tarjetas que todo comercio ve igual (pendientes internos, tipo de cambio
// cargado, enlace al sitio y alertas) y los bloques de cada módulo encendido, que monta el compositor (`ui/app.tsx`) y
// reciben el mismo `{ periodo }`. Cada tarjeta lleva a su detalle. El panel no suma cifras: las calcula el servidor.
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { resolverPeriodo, sumarDias, type Periodo, type TipoPeriodo } from '@novutienda/nucleo';
import type { AlertaSistema, CotizacionInicio, PendientesInicio, ResumenInicio } from '../api/tipos.js';
import { Alerta, Campo, Cargando, ConCarga, ErrorCarga, fechaHora } from '../ui/comun.js';
import { useConfiguracionComercial, zonaDeComercial } from '../ui/comercial.js';
import { useApp } from '../ui/contexto.js';
import { useCarga } from '../ui/hooks.js';
import { fechaLocal } from '../util/rango.js';

/** Bloque de tarjetas que aporta un módulo encendido (lo arma el compositor). */
export interface BloqueInicio {
  readonly id: string;
  /** Pantalla del módulo dueño (`venta`, `inventario`…): si el rol no la ve o el módulo está apagado, el bloque no se monta. */
  readonly pantalla: string;
  readonly Componente: (p: { periodo: Periodo }) => JSX.Element | null;
}

export const OPCIONES_PERIODO: readonly { id: TipoPeriodo; titulo: string }[] = [
  { id: 'hoy', titulo: 'Hoy' },
  { id: 'ayer', titulo: 'Ayer' },
  { id: 'semana', titulo: 'Esta semana' },
  { id: 'mes', titulo: 'Este mes' },
  { id: 'entre', titulo: 'Entre fechas' },
];

/** Tipo de período de la ruta (`#/inicio/semana`); por omisión, hoy. */
export const tipoDeRuta = (sub: string): TipoPeriodo => OPCIONES_PERIODO.find((o) => o.id === sub)?.id ?? 'hoy';

const NOMBRE_MERCADO: Readonly<Record<string, string>> = { BO: 'Bolivia', AR: 'Argentina' };
const nombreMercado = (id: string): string => NOMBRE_MERCADO[id] ?? id;
const FUENTE: Readonly<Record<string, string>> = { BCB: 'Banco Central de Bolivia', BNA: 'Banco de la Nación Argentina', BCRA: 'Banco Central de la República Argentina', manual: 'Carga manual' };
const numero = (v: number): string => v.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const fechaCorta = (iso: string): string => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);

/** Texto de una alerta del sistema en palabras de usuaria (sin el detalle técnico). */
export function textoAlerta(a: AlertaSistema): string {
  const m = a.mercado === '' ? '' : ` (${nombreMercado(a.mercado)})`;
  if (a.tipo === 'cotizacion_vieja') return `No hay tipo de cambio al día${m}: los precios en esa moneda pueden no mostrarse.`;
  if (a.tipo === 'fallas_fuente') return `Una fuente del tipo de cambio no respondió${m}; se usó otra o el último valor verificado.`;
  return 'Aviso del sistema.';
}

/** Filas de pendientes (D2) con su destino; solo las de módulos encendidos que el rol puede ver. */
export function filasPendientes(p: PendientesInicio, puedeVer: (s: string) => boolean): { clave: string; texto: string; cantidad: number; destino: string }[] {
  const filas: { clave: string; texto: string; cantidad: number | null; destino: string; pantalla: string }[] = [
    { clave: 'aprobaciones', texto: 'Descuentos o créditos por aprobar', cantidad: p.aprobaciones, destino: '#/aprobaciones', pantalla: 'aprobaciones' },
    { clave: 'mermas', texto: 'Mermas por resolver', cantidad: p.mermas, destino: '#/mermas', pantalla: 'mermas' },
    { clave: 'conteos', texto: 'Conteos abiertos', cantidad: p.conteos, destino: '#/inventario/conteo', pantalla: 'inventario' },
    { clave: 'recibosFallidos', texto: 'Recibos que no llegaron por WhatsApp', cantidad: p.recibosFallidos, destino: '#/recibos', pantalla: 'recibos' },
    { clave: 'pedidosRechazados', texto: 'Pedidos de WhatsApp rechazados por falta de stock (en el período)', cantidad: p.pedidosRechazados, destino: '#/inventario/registro', pantalla: 'inventario' },
  ];
  return filas
    .filter((f): f is typeof f & { cantidad: number } => f.cantidad !== null && puedeVer(f.pantalla))
    .map(({ clave, texto, cantidad, destino }) => ({ clave, texto, cantidad, destino }));
}

function SelectorPeriodo({ actual, desde, hasta, onDesde, onHasta }: { actual: TipoPeriodo; desde: string; hasta: string; onDesde: (v: string) => void; onHasta: (v: string) => void }): JSX.Element {
  return (
    <div class="inicio-periodo">
      <nav class="pestanas" aria-label="Período">
        {OPCIONES_PERIODO.map((o) => (
          <a key={o.id} href={`#/inicio/${o.id}`} aria-current={actual === o.id ? 'page' : undefined}>
            {o.titulo}
          </a>
        ))}
      </nav>
      {actual === 'entre' && (
        <div class="inicio-fechas">
          <Campo etiqueta="Desde" tipo="date" valor={desde} onInput={onDesde} />
          <Campo etiqueta="Hasta" tipo="date" valor={hasta} onInput={onHasta} />
        </div>
      )}
    </div>
  );
}

function TarjetaPendientes({ pendientes }: { pendientes: PendientesInicio }): JSX.Element {
  const { puedeVer } = useApp();
  const filas = filasPendientes(pendientes, puedeVer);
  const total = filas.reduce((s, f) => s + f.cantidad, 0);
  return (
    <section class="tarjeta inicio-tarjeta" aria-labelledby="inicio-pendientes">
      <h2 id="inicio-pendientes">
        Pendientes{' '}
        {total > 0 && (
          <span class="insignia-alerta">
            {total}
            <span class="solo-lectores"> por revisar</span>
          </span>
        )}
      </h2>
      {filas.length === 0 ? (
        <p class="texto-suave">No hay nada pendiente de revisar.</p>
      ) : (
        <ul class="inicio-lista">
          {filas.map((f) => (
            <li key={f.clave}>
              <a href={f.destino} class={f.cantidad > 0 ? 'inicio-fila con-pendiente' : 'inicio-fila'}>
                <span>{f.texto}</span>
                <strong>{f.cantidad}</strong>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TarjetaTipoCambio({ cotizaciones }: { cotizaciones: readonly CotizacionInicio[] }): JSX.Element | null {
  const { puedeVer } = useApp();
  if (cotizaciones.length === 0) return null;
  const contenido = (
    <>
      <h2 id="inicio-tc">Tipo de cambio cargado</h2>
      <ul class="inicio-lista">
        {cotizaciones.map((k) => (
          <li key={k.mercado} class="inicio-fila">
            <span>{nombreMercado(k.mercado)}</span>
            {k.estado === 'sin_cotizacion' ? (
              <strong class="texto-error">Sin tipo de cambio</strong>
            ) : (
              <span class="inicio-tc-valor">
                <strong>{numero(k.valor)}</strong> {k.par}
                <span class="texto-suave">
                  {' '}· {fechaCorta(k.fecha)} · {FUENTE[k.fuente] ?? k.fuente}
                  {k.estado === 'ultimo_verificado' ? ' · último valor verificado' : ''}
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
  // El supervisor ve el valor, pero la pantalla Tipo de cambio es solo del administrador: sin enlace para él.
  return (
    <section class="tarjeta inicio-tarjeta" aria-labelledby="inicio-tc">
      {contenido}
      {puedeVer('tipoCambio') && (
        <p>
          <a href="#/tipoCambio">Ir a Tipo de cambio</a>
        </p>
      )}
    </section>
  );
}

function TarjetaSitio({ hosts }: { hosts: readonly string[] }): JSX.Element {
  const { puedeVer } = useApp();
  const principal = hosts[0];
  return (
    <section class="tarjeta inicio-tarjeta" aria-labelledby="inicio-sitio">
      <h2 id="inicio-sitio">Sitio web</h2>
      {principal === undefined ? (
        <p class="texto-suave">El sitio todavía no tiene una dirección asignada. Pídala a NovuTienda.</p>
      ) : (
        <p>
          <a href={`https://${principal}`} target="_blank" rel="noopener noreferrer" class="boton boton-secundario">
            Abrir {principal}
            <span class="solo-lectores"> (se abre en otra pestaña)</span>
          </a>
        </p>
      )}
      {puedeVer('catalogo') && (
        <p>
          <a href="#/catalogo">Ver si hay cambios sin publicar</a>
        </p>
      )}
    </section>
  );
}

function TarjetaAlertas({ alertas }: { alertas: readonly AlertaSistema[] }): JSX.Element {
  const { puedeVer } = useApp();
  return (
    <section class="tarjeta inicio-tarjeta" aria-labelledby="inicio-alertas">
      <h2 id="inicio-alertas">Alertas del sistema</h2>
      {alertas.length === 0 ? (
        <p class="texto-suave">Sin alertas recientes.</p>
      ) : (
        <ul class="inicio-lista">
          {alertas.map((a) => (
            <li key={a.id} class="inicio-fila">
              <span>{textoAlerta(a)}</span>
              <span class="texto-suave">{fechaHora(a.fecha)}</span>
            </li>
          ))}
        </ul>
      )}
      {alertas.length > 0 && puedeVer('tipoCambio') && (
        <p>
          <a href="#/tipoCambio">Revisar el tipo de cambio</a>
        </p>
      )}
    </section>
  );
}

function Tarjetas({ datos }: { datos: ResumenInicio }): JSX.Element {
  return (
    <div class="inicio-rejilla">
      <TarjetaPendientes pendientes={datos.pendientes} />
      <TarjetaTipoCambio cotizaciones={datos.cotizaciones} />
      <TarjetaSitio hosts={datos.sitio.hosts} />
      <TarjetaAlertas alertas={datos.alertas} />
    </div>
  );
}

function ResumenCentral({ periodo }: { periodo: Periodo }): JSX.Element {
  const { api } = useApp();
  const carga = useCarga(() => api.llamar('resumenInicio', { periodo: { desde: periodo.desde, hasta: periodo.hasta, zona: periodo.zona } }), [api, periodo.desde, periodo.hasta, periodo.zona], undefined, { alVolver: true });
  return <ConCarga carga={carga}>{(datos) => <Tarjetas datos={datos} />}</ConCarga>;
}

export function PantallaInicio({ sub, bloques = [], ahora = Date.now }: { sub: string; bloques?: readonly BloqueInicio[]; /** Reloj (las pruebas fijan uno). */ ahora?: () => number }): JSX.Element {
  const { puedeVer } = useApp();
  const comercial = useConfiguracionComercial();
  const tipo = tipoDeRuta(sub);
  const hoy = fechaLocal(ahora());
  const [desde, setDesde] = useState(() => sumarDias(hoy, -6));
  const [hasta, setHasta] = useState(hoy);

  let cuerpo: JSX.Element;
  if (comercial.estado === 'cargando') cuerpo = <Cargando />;
  else if (comercial.estado === 'error') cuerpo = <ErrorCarga error={comercial.mensaje} />;
  else {
    const zona = zonaDeComercial(comercial.comercial);
    const r = zona === undefined ? null : resolverPeriodo({ tipo, ahoraMs: ahora(), zona, desde, hasta });
    if (r === null) cuerpo = <ErrorCarga error="No se conoce la zona horaria del negocio. Recargue la página." />;
    else if (!r.ok) cuerpo = <Alerta>{r.error}</Alerta>;
    else {
      const p = r.valor;
      const visibles = bloques.filter((b) => puedeVer(b.pantalla));
      cuerpo = (
        <>
          <p class="texto-suave" data-prueba="periodo">
            {p.fechaDesde === p.fechaHasta ? `Día ${fechaCorta(p.fechaDesde)}` : `Del ${fechaCorta(p.fechaDesde)} al ${fechaCorta(p.fechaHasta)}`}
          </p>
          {visibles.map((b) => <b.Componente key={b.id} periodo={p} />)}
          <ResumenCentral periodo={p} />
        </>
      );
    }
  }
  return (
    <>
      <h1>Inicio</h1>
      <SelectorPeriodo actual={tipo} desde={desde} hasta={hasta} onDesde={setDesde} onHasta={setHasta} />
      {cuerpo}
    </>
  );
}
