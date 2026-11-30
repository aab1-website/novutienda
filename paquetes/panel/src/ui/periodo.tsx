// Filtro de período común del Tablero, los Reportes y el Registro del sistema: hoy, ayer, esta semana (lunes a hoy, D6),
// este mes o entre fechas, resuelto por el núcleo en la zona del mercado principal del negocio (D7). Una sola pieza para
// que las tres pantallas digan lo mismo y manden al servidor el mismo `{ desde, hasta, zona }`.
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { resolverPeriodo, sumarDias, type Periodo, type TipoPeriodo } from '@novutienda/nucleo';
import { Campo } from './comun.js';
import { useConfiguracionComercial, zonaDeComercial } from './comercial.js';
import { fechaLocal } from '../util/rango.js';
import { guardarPreferencia, leerPreferencia } from '../util/preferencias.js';
import { useApp } from './contexto.js';

export const OPCIONES_PERIODO: readonly { id: TipoPeriodo; titulo: string }[] = [
  { id: 'hoy', titulo: 'Hoy' },
  { id: 'ayer', titulo: 'Ayer' },
  { id: 'semana', titulo: 'Esta semana' },
  { id: 'mes', titulo: 'Este mes' },
  { id: 'entre', titulo: 'Entre fechas' },
];

export const esTipoPeriodo = (x: unknown): x is TipoPeriodo => OPCIONES_PERIODO.some((o) => o.id === x);

/** Tipo de período de un texto (la ruta `#/inicio/semana`); lo desconocido es hoy. */
export const tipoDePeriodo = (x: string): TipoPeriodo => OPCIONES_PERIODO.find((o) => o.id === x)?.id ?? 'hoy';

const fechaCorta = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** «Día 04/11/2026» o «Del 02/11/2026 al 04/11/2026». */
export const textoPeriodo = (p: Periodo): string =>
  p.fechaDesde === p.fechaHasta ? `Día ${fechaCorta(p.fechaDesde)}` : `Del ${fechaCorta(p.fechaDesde)} al ${fechaCorta(p.fechaHasta)}`;

export type EstadoPeriodo =
  | { readonly estado: 'cargando' }
  | { readonly estado: 'error'; readonly mensaje: string }
  | { readonly estado: 'listo'; readonly periodo: Periodo };

export interface ControlPeriodo {
  readonly tipo: TipoPeriodo;
  readonly desde: string;
  readonly hasta: string;
  readonly setDesde: (v: string) => void;
  readonly setHasta: (v: string) => void;
  readonly resultado: EstadoPeriodo;
}

/**
 * Tipo de período de una pantalla, recordado en el navegador de la persona (D10): al volver a la pantalla sigue el último
 * que eligió. `nombre` distingue cada pantalla (`reportes`, `registro`).
 */
export function useTipoPeriodoGuardado(nombre: string, inicial: TipoPeriodo): [TipoPeriodo, (t: TipoPeriodo) => void] {
  const { usuario } = useApp();
  const [tipo, setTipo] = useState<TipoPeriodo>(() => leerPreferencia(usuario.tenantId, usuario.uid, `periodo.${nombre}`, esTipoPeriodo) ?? inicial);
  return [
    tipo,
    (t) => {
      setTipo(t);
      guardarPreferencia(usuario.tenantId, usuario.uid, `periodo.${nombre}`, t);
    },
  ];
}

/** Resuelve el período elegido con la zona del negocio. Mientras no se conoce la configuración comercial, «cargando». */
export function usePeriodo(tipo: TipoPeriodo, ahora: () => number = Date.now): ControlPeriodo {
  const comercial = useConfiguracionComercial();
  const hoy = fechaLocal(ahora());
  const [desde, setDesde] = useState(() => sumarDias(hoy, -6));
  const [hasta, setHasta] = useState(hoy);
  let resultado: EstadoPeriodo;
  if (comercial.estado === 'cargando') resultado = { estado: 'cargando' };
  else if (comercial.estado === 'error') resultado = { estado: 'error', mensaje: comercial.mensaje };
  else {
    const zona = zonaDeComercial(comercial.comercial);
    if (zona === undefined) resultado = { estado: 'error', mensaje: 'No se conoce la zona horaria del negocio. Recargue la página.' };
    else {
      const r = resolverPeriodo({ tipo, ahoraMs: ahora(), zona, desde, hasta });
      resultado = r.ok ? { estado: 'listo', periodo: r.valor } : { estado: 'error', mensaje: r.error };
    }
  }
  return { tipo, desde, hasta, setDesde, setHasta, resultado };
}

/**
 * Botonera del período. Con `base` cada opción es un enlace (`#/<base>/<tipo>`: el período queda en la ruta); sin `base`,
 * un botón que llama a `alElegir`.
 */
export function SelectorPeriodo(p: { control: ControlPeriodo; base?: string; alElegir?: (t: TipoPeriodo) => void }): JSX.Element {
  const { control } = p;
  return (
    <div class="inicio-periodo">
      <nav class="pestanas" aria-label="Período">
        {OPCIONES_PERIODO.map((o) =>
          p.base !== undefined ? (
            <a key={o.id} href={`#/${p.base}/${o.id}`} aria-current={control.tipo === o.id ? 'page' : undefined}>
              {o.titulo}
            </a>
          ) : (
            <button key={o.id} type="button" class="boton-pestana" aria-pressed={control.tipo === o.id} onClick={() => p.alElegir?.(o.id)}>
              {o.titulo}
            </button>
          ),
        )}
      </nav>
      {control.tipo === 'entre' && (
        <div class="inicio-fechas">
          <Campo etiqueta="Desde" tipo="date" valor={control.desde} onInput={control.setDesde} />
          <Campo etiqueta="Hasta" tipo="date" valor={control.hasta} onInput={control.setHasta} />
        </div>
      )}
    </div>
  );
}
