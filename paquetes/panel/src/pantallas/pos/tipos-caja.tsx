import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { CatalogoTiposCajaVista, TipoCajaEntrada } from '../../api/tipos.js';
import { Alerta, Boton, Campo, Casilla, Cargando, ErrorCarga, Seccion } from '../../ui/comun.js';
import { useApp } from '../../ui/contexto.js';
import { useCambiosSinGuardar } from '../../ui/guardia.js';
import { useAccion, useCarga } from '../../ui/hooks.js';
import { useConfiguracionComercial } from '../../ui/comercial.js';
import { centavosATexto, textoACentavos } from '../../util/dinero.js';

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

/** Tope por moneda a partir de lo escrito: vacío = sin tope. `null` si algún valor no es un monto positivo. */
export function topeDeTextos(textos: Readonly<Record<string, string>>): Record<string, number> | null {
  const salida: Record<string, number> = {};
  for (const [moneda, t] of Object.entries(textos)) {
    if (t.trim() === '') continue;
    const c = textoACentavos(t);
    if (c === null || c < 1) return null;
    salida[moneda] = c;
  }
  return salida;
}

/** Textos editables del tope a partir de lo guardado. */
export const textosDeTope = (tope: Readonly<Record<string, number>>): Record<string, string> => Object.fromEntries(Object.entries(tope).map(([m, c]) => [m, centavosATexto(c)]));

function EditorTope({ monedas, textos, onCambio }: { monedas: readonly string[]; textos: Readonly<Record<string, string>>; onCambio: (t: Record<string, string>) => void }): JSX.Element {
  const problema = topeDeTextos(textos) === null ? 'Cada tope debe ser un monto mayor a cero, por ejemplo 50 o 50,50. Déjelo vacío para no poner tope.' : null;
  return (
    <Seccion titulo="Tope de multa para supervisores">
      <p class="texto-suave">Lo máximo que un supervisor puede imponer en una multa, por moneda. Vacío: sin tope. El administrador no tiene tope.</p>
      <div class="cuadricula">
        {monedas.map((m) => (
          <Campo key={m} etiqueta={`Tope en ${m}`} valor={textos[m] ?? ''} onInput={(v) => onCambio({ ...textos, [m]: v })} inputMode="decimal" error={textos[m] !== undefined && textos[m] !== '' && textoACentavos(textos[m]) === null ? 'Monto no válido.' : undefined} />
        ))}
      </div>
      {problema !== null && <Alerta>{problema}</Alerta>}
    </Seccion>
  );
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
  const [tope, setTope] = useState<Readonly<Record<string, string>>>({});
  const comercial = useConfiguracionComercial();
  const monedas = comercial.estado === 'lista' ? comercial.comercial.monedasCaja : [];
  const [ok, setOk] = useState<string | null>(null);
  // Lo último cargado o guardado: si el formulario difiere, hay cambios sin guardar y la guardia avisa al salir.
  const [base, setBase] = useState<string | null>(null);
  const actual = JSON.stringify([egreso, ingreso, tope]);
  const { marcarGuardado } = useCambiosSinGuardar(base !== null && actual !== base);
  const nombresSistema = (c: CatalogoTiposCajaVista, l: Lista): string[] => c[l].filter((t) => t.sistema === true).map((t) => t.nombre);
  useEffect(() => {
    if (carga.datos) {
      setEgreso(filasDe(carga.datos, 'egreso'));
      setIngreso(filasDe(carga.datos, 'ingreso'));
      setTope(textosDeTope(carga.datos.topeMulta));
      setBase(JSON.stringify([filasDe(carga.datos, 'egreso'), filasDe(carga.datos, 'ingreso'), textosDeTope(carga.datos.topeMulta)]));
    }
  }, [carga.datos]);
  if (usuario.rol !== 'adm') return null;
  if (carga.error) return <ErrorCarga error={carga.error} reintentar={carga.recargar} />;
  if (carga.cargando || !carga.datos) return <Cargando />;
  const catalogo = carga.datos;
  const sisE = nombresSistema(catalogo, 'egreso');
  const sisI = nombresSistema(catalogo, 'ingreso');
  const topeEntrada = topeDeTextos(tope);
  const problema = problemaDeLista(egreso, sisE) ?? problemaDeLista(ingreso, sisI) ?? (topeEntrada === null ? 'Revise el tope de multa para supervisores.' : null);
  const guardar = (e: Event): void => {
    e.preventDefault();
    if (problema !== null || topeEntrada === null) return;
    setOk(null);
    void accion.ejecutar(async () => {
      const r = await api.llamar('guardarTiposCaja', { egreso: entradaDe(egreso), ingreso: entradaDe(ingreso), topeMulta: topeEntrada });
      setEgreso(filasDe(r, 'egreso'));
      setIngreso(filasDe(r, 'ingreso'));
      setTope(textosDeTope(r.topeMulta));
      setBase(JSON.stringify([filasDe(r, 'egreso'), filasDe(r, 'ingreso'), textosDeTope(r.topeMulta)]));
      marcarGuardado();
      setOk('Tipos guardados.');
    });
  };
  return (
    <Seccion titulo="Tipos de ingreso y egreso de la caja">
      <p class="texto-suave">Al registrar un ingreso o un egreso en la caja, se elige uno de estos tipos. Así los reportes muestran en qué se gastó y de dónde entró el dinero.</p>
      <form class="formulario" onSubmit={guardar} noValidate>
        <EditorLista lista="egreso" filas={egreso} sistema={sisE} onCambio={setEgreso} />
        <EditorLista lista="ingreso" filas={ingreso} sistema={sisI} onCambio={setIngreso} />
        <EditorTope monedas={monedas} textos={tope} onCambio={setTope} />
        {accion.error && <Alerta>{accion.error}</Alerta>}
        {ok !== null && <Alerta tipo="ok">{ok}</Alerta>}
        <Boton tipo="submit" ocupado={accion.ocupado} motivo={problema ?? undefined}>Guardar tipos</Boton>
      </form>
    </Seccion>
  );
}
