import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { CatalogoTiposCajaVista, TipoCajaEntrada } from '../../api/tipos.js';
import { Alerta, Boton, Campo, Casilla, Cargando, ErrorCarga, Seccion } from '../../ui/comun.js';
import { useApp } from '../../ui/contexto.js';
import { useAccion, useCarga } from '../../ui/hooks.js';

// Editor de los tipos de ingreso y de egreso de la caja. Lo monta Central en Configuración (solo administrador); el servidor
// vuelve a exigir el rol. Un tipo nuevo no lleva `id` (lo genera el servidor); un tipo que ya existe no se borra: se desactiva.

type Lista = 'egreso' | 'ingreso';
export interface FilaTipo extends TipoCajaEntrada {
  /** Clave estable de la fila en pantalla (los tipos nuevos aún no tienen id). */
  readonly clave: string;
}
export const MAX_TIPOS_POR_LISTA = 30;

const TITULO: Readonly<Record<Lista, string>> = { egreso: 'Tipos de egreso (salidas de dinero)', ingreso: 'Tipos de ingreso (entradas de dinero)' };
let contador = 0;
const claveNueva = (): string => `nuevo-${++contador}`;

/** Filas editables a partir de lo que guardó el servidor: sin los tipos del sistema, que no se editan. */
export function filasDe(catalogo: CatalogoTiposCajaVista, lista: Lista): FilaTipo[] {
  return catalogo[lista].filter((t) => t.sistema !== true).map((t) => ({ clave: t.id, id: t.id, nombre: t.nombre, activo: t.activo, exigeComprobante: t.exigeComprobante }));
}

/** Lo que se envía: sin la clave de pantalla; los tipos nuevos no llevan `id`. */
export const entradaDe = (filas: readonly FilaTipo[]): TipoCajaEntrada[] =>
  filas.map((f) => ({ ...(f.id !== undefined ? { id: f.id } : {}), nombre: f.nombre.trim(), activo: f.activo, exigeComprobante: f.exigeComprobante }));

/** Primer problema que el usuario puede corregir antes de guardar (el servidor valida de nuevo). */
export function problemaDeLista(filas: readonly FilaTipo[], sistema: readonly string[]): string | null {
  const norm = (n: string): string => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const vistos = new Set(sistema.map(norm));
  for (const f of filas) {
    const n = f.nombre.trim();
    if (n.length < 2 || n.length > 60) return 'Cada tipo necesita un nombre de entre 2 y 60 letras.';
    if (vistos.has(norm(n))) return `El nombre «${n}» está repetido.`;
    vistos.add(norm(n));
  }
  if (filas.length > MAX_TIPOS_POR_LISTA) return `Cada lista admite hasta ${MAX_TIPOS_POR_LISTA} tipos.`;
  return null;
}

function EditorLista({ lista, filas, sistema, onCambio }: { lista: Lista; filas: readonly FilaTipo[]; sistema: readonly string[]; onCambio: (f: readonly FilaTipo[]) => void }): JSX.Element {
  const cambiar = (clave: string, parche: Partial<FilaTipo>): void => onCambio(filas.map((f) => (f.clave === clave ? { ...f, ...parche } : f)));
  const problema = problemaDeLista(filas, sistema);
  return (
    <Seccion titulo={TITULO[lista]}>
      <ul class="lista-simple">
        {filas.map((f) => (
          <li key={f.clave} class="tarjeta-interna">
            <Campo etiqueta={`Nombre del tipo (${lista})`} valor={f.nombre} onInput={(v) => cambiar(f.clave, { nombre: v })} maxLength={60} requerido />
            <Casilla etiqueta="Se puede elegir" marcado={f.activo} onCambio={(v) => cambiar(f.clave, { activo: v })} />
            <Casilla etiqueta="Pedir siempre el número de comprobante" marcado={f.exigeComprobante} onCambio={(v) => cambiar(f.clave, { exigeComprobante: v })} />
            {f.id === undefined && <Boton chico variante="secundario" onClick={() => onCambio(filas.filter((x) => x.clave !== f.clave))}>Quitar este tipo nuevo</Boton>}
          </li>
        ))}
      </ul>
      <p class="texto-suave">
        Un tipo que ya se usó no se borra: quite la marca «Se puede elegir» y deja de aparecer en la caja, pero sus movimientos anteriores se conservan.
        {sistema.length > 0 && ` «${sistema.join('», «')}» lo pone el sistema y no se cambia.`}
      </p>
      {problema !== null && <Alerta>{problema}</Alerta>}
      <Boton chico variante="secundario" deshabilitado={filas.length >= MAX_TIPOS_POR_LISTA} onClick={() => onCambio([...filas, { clave: claveNueva(), nombre: '', activo: true, exigeComprobante: false }])}>
        Agregar un tipo
      </Boton>
    </Seccion>
  );
}

/** Editor del catálogo de tipos de caja (solo administrador). Central lo monta en Configuración. */
export function TiposCaja(): JSX.Element | null {
  const { api, usuario } = useApp();
  const carga = useCarga(() => (usuario.rol === 'adm' ? api.llamar('leerTiposCaja', {}) : Promise.resolve(null)), [usuario.rol]);
  const accion = useAccion();
  const [egreso, setEgreso] = useState<readonly FilaTipo[]>([]);
  const [ingreso, setIngreso] = useState<readonly FilaTipo[]>([]);
  const [ok, setOk] = useState<string | null>(null);
  const nombresSistema = (c: CatalogoTiposCajaVista, l: Lista): string[] => c[l].filter((t) => t.sistema === true).map((t) => t.nombre);
  useEffect(() => {
    if (carga.datos) {
      setEgreso(filasDe(carga.datos, 'egreso'));
      setIngreso(filasDe(carga.datos, 'ingreso'));
    }
  }, [carga.datos]);
  if (usuario.rol !== 'adm') return null;
  if (carga.error) return <ErrorCarga error={carga.error} reintentar={carga.recargar} />;
  if (carga.cargando || !carga.datos) return <Cargando />;
  const catalogo = carga.datos;
  const sisE = nombresSistema(catalogo, 'egreso');
  const sisI = nombresSistema(catalogo, 'ingreso');
  const problema = problemaDeLista(egreso, sisE) ?? problemaDeLista(ingreso, sisI);
  const guardar = (e: Event): void => {
    e.preventDefault();
    if (problema !== null) return;
    setOk(null);
    void accion.ejecutar(async () => {
      const r = await api.llamar('guardarTiposCaja', { egreso: entradaDe(egreso), ingreso: entradaDe(ingreso) });
      setEgreso(filasDe(r, 'egreso'));
      setIngreso(filasDe(r, 'ingreso'));
      setOk('Tipos guardados.');
    });
  };
  return (
    <Seccion titulo="Tipos de ingreso y egreso de la caja">
      <p class="texto-suave">Al registrar un ingreso o un egreso en la caja, se elige uno de estos tipos. Así los reportes muestran en qué se gastó y de dónde entró el dinero.</p>
      <form class="formulario" onSubmit={guardar} noValidate>
        <EditorLista lista="egreso" filas={egreso} sistema={sisE} onCambio={setEgreso} />
        <EditorLista lista="ingreso" filas={ingreso} sistema={sisI} onCambio={setIngreso} />
        {accion.error && <Alerta>{accion.error}</Alerta>}
        {ok !== null && <Alerta tipo="ok">{ok}</Alerta>}
        <Boton tipo="submit" ocupado={accion.ocupado} motivo={problema ?? undefined}>Guardar tipos</Boton>
      </form>
    </Seccion>
  );
}
