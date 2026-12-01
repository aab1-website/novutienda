// Pantalla «Registro del sistema» (Central, administrador y supervisor): qué se hizo, quién y cuándo (auditoría del
// núcleo), las alertas del sistema y los inicios de sesión (D9). Lo ve todo comercio, tenga los módulos que tenga. Nunca
// muestra datos de clientes: la auditoría ya los rechaza al escribirse y aquí solo salen fecha, usuario, rol, acción y motivo.
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { EntradaAuditoriaVista, ResultadoConciliacion, UsuarioVista } from '../api/tipos.js';
import { Alerta, Boton, Cargando, ErrorCarga, Pestanas, Seccion, Selector, fechaHora } from '../ui/comun.js';
import { useApp } from '../ui/contexto.js';
import { BotonesExportar } from '../ui/exportar.js';
import { useAccion, useCarga } from '../ui/hooks.js';
import { SelectorPeriodo, textoPeriodo, usePeriodo, useTipoPeriodoGuardado } from '../ui/periodo.js';
import { Tabla } from '../ui/tabla.js';
import { ACCIONES_REGISTRO, autorSistema, nombreAccion } from '../util/acciones-auditoria.js';
import { borrarPreferencia, guardarPreferencia, leerPreferencia } from '../util/preferencias.js';
import { textoAlerta } from './inicio.js';

/** Entradas por consulta (el servidor acepta hasta 200 y avisa si hay más). */
export const TOPE_REGISTRO = 200;
const ROL_TEXTO: Readonly<Record<string, string>> = { caj: 'Vendedor', sup: 'Supervisor', adm: 'Administrador', propietario: 'Operador de NovuTienda' };

const esTexto = (x: unknown): x is string => typeof x === 'string' && x.length <= 200;

const PESTANAS = [
  { id: 'acciones', titulo: 'Acciones' },
  { id: 'sesiones', titulo: 'Inicios de sesión' },
  { id: 'alertas', titulo: 'Alertas' },
  { id: 'cuadre', titulo: '¿Todo cuadra?' },
] as const;

const QUE_REVISA: Readonly<Record<string, string>> = {
  I1: 'Ventas e inventario',
  I2: 'Pedidos de WhatsApp e inventario',
  I3: 'Existencias y movimientos',
  I4: 'Caja de cada turno',
};

/** Usuario legible: el correo del personal (no es dato de un cliente) y su rol. */
function quien(a: EntradaAuditoriaVista, usuarios: readonly UsuarioVista[] | undefined): string {
  if (a.rol === 'propietario') return ROL_TEXTO['propietario'] ?? '';
  const sistema = autorSistema(a.uid);
  if (sistema !== undefined) return sistema;
  const correo = usuarios?.find((u) => u.uid === a.uid)?.correo || 'usuario no identificado';
  return `${correo} (${ROL_TEXTO[a.rol] ?? a.rol})`;
}

function Entradas({ soloSesiones }: { soloSesiones: boolean }): JSX.Element {
  const { api, usuario } = useApp();
  const [tipo, setTipo] = useTipoPeriodoGuardado('registro', 'semana');
  const control = usePeriodo(tipo);
  // Filtros recordados en el navegador (D10), por persona y por comercio. Lo guardado se valida al usarlo: una acción que ya
  // no existe se ignora; una persona se valida cuando llega la lista (mientras carga se conserva, sin borrar nada).
  const [accionGuardada, setAccionGuardada] = useState(() => leerPreferencia(usuario.tenantId, usuario.uid, 'registro.accion', esTexto) ?? '');
  const [personaGuardada, setPersonaGuardada] = useState(() => (soloSesiones ? '' : (leerPreferencia(usuario.tenantId, usuario.uid, 'registro.persona', esTexto) ?? '')));
  const usuarios = useCarga(() => api.llamar('listarUsuarios', {}), [api]);
  const accion = ACCIONES_REGISTRO.some((a) => a.codigo === accionGuardada) ? accionGuardada : '';
  const uid = personaGuardada === '' || usuarios.error !== null ? '' : usuarios.datos === undefined ? personaGuardada : usuarios.datos.some((u) => u.uid === personaGuardada && u.estado !== 'invitado') ? personaGuardada : '';
  const setAccion = (v: string): void => {
    setAccionGuardada(v);
    if (v === '') borrarPreferencia(usuario.tenantId, usuario.uid, 'registro.accion');
    else guardarPreferencia(usuario.tenantId, usuario.uid, 'registro.accion', v);
  };
  const setUid = (v: string): void => {
    setPersonaGuardada(v);
    // En «Inicios de sesión» el filtro vive solo en memoria: no toca lo guardado de Acciones.
    if (soloSesiones) return;
    if (v === '') borrarPreferencia(usuario.tenantId, usuario.uid, 'registro.persona');
    else guardarPreferencia(usuario.tenantId, usuario.uid, 'registro.persona', v);
  };
  const p = control.resultado.estado === 'listo' ? control.resultado.periodo : null;
  const filtroAccion = soloSesiones ? 'panel.inicio-sesion' : accion;
  // Con una persona guardada, la consulta espera a la lista de usuarios para no pedir con una persona que ya no existe.
  const esperaLista = personaGuardada !== '' && usuarios.datos === undefined && usuarios.error === null;
  const carga = useCarga(
    () =>
      p === null || esperaLista
        ? Promise.resolve(null)
        : api.llamar('registroAuditoria', {
            desdeMs: p.desdeMs, hastaMs: p.hastaMs, limite: TOPE_REGISTRO,
            // El servidor filtra por acción O por usuario: si hay ambos, la acción va al servidor y el usuario se filtra aquí.
            ...(filtroAccion !== '' ? { accion: filtroAccion } : uid !== '' ? { uid } : {}),
          }),
    [api, p?.desdeMs, p?.hastaMs, filtroAccion, uid, esperaLista],
  );
  const filas = (carga.datos?.entradas ?? []).filter((a) => uid === '' || a.uid === uid);
  const opcionesUsuario = [{ valor: '', texto: 'Todas las personas' }, ...(usuarios.datos ?? []).filter((u) => u.estado !== 'invitado').map((u) => ({ valor: u.uid, texto: u.correo || u.uid }))];
  return (
    <Seccion titulo={soloSesiones ? 'Inicios de sesión' : 'Acciones registradas'}>
      <SelectorPeriodo control={control} alElegir={setTipo} />
      {control.resultado.estado === 'error' && <Alerta>{control.resultado.mensaje}</Alerta>}
      {p !== null && <p class="texto-suave">{textoPeriodo(p)}</p>}
      <div class="cuadricula">
        {!soloSesiones && (
          <Selector etiqueta="Acción" valor={accion} onCambio={setAccion} opciones={[{ valor: '', texto: 'Todas las acciones' }, ...ACCIONES_REGISTRO.map((a) => ({ valor: a.codigo, texto: a.nombre }))]} />
        )}
        <Selector etiqueta="Persona" valor={uid} onCambio={setUid} opciones={opcionesUsuario} />
      </div>
      {p !== null && (
        <BotonesExportar
          nombre={soloSesiones ? 'Inicios de sesion' : 'Registro del sistema'}
          periodo={p}
          encabezados={['Fecha y hora', 'Persona', 'Rol', 'Acción', 'Código', 'Motivo']}
          filas={filas.map((a) => [fechaHora(a.fecha), quien(a, usuarios.datos), autorSistema(a.uid) === undefined ? (ROL_TEXTO[a.rol] ?? a.rol) : 'Sistema', nombreAccion(a.accion), a.accion, a.motivo ?? ''])}
        />
      )}
      {(carga.cargando || control.resultado.estado === 'cargando') && <Cargando />}
      {carga.error !== null && <ErrorCarga error={carga.error} reintentar={carga.recargar} />}
      {carga.datos?.truncado === true && (
        <Alerta tipo="info">
          Hay más de {TOPE_REGISTRO} registros en este período: se muestran los más recientes.{' '}
          {filtroAccion !== '' && uid !== '' ? 'Con una acción y una persona a la vez, la persona se busca solo entre esos registros: acorte el período para no perder ninguno.' : 'Acorte el período o elija una acción o una persona.'}
        </Alerta>
      )}
      {carga.datos !== undefined && carga.datos !== null && (
        <Tabla
          titulo={soloSesiones ? 'Inicios de sesión' : 'Registro de acciones'}
          vistaCelular="tarjetas"
          filas={filas}
          clave={(a) => a.id}
          vacio={{ titulo: 'No hay registros en este período con esos filtros' }}
          columnas={[
            { id: 'fecha', titulo: 'Fecha y hora', valor: (a) => a.fecha, celda: (a) => fechaHora(a.fecha), ordenable: true },
            { id: 'usuario', titulo: 'Persona', valor: (a) => quien(a, usuarios.datos) },
            ...(soloSesiones ? [] : [{ id: 'accion', titulo: 'Acción', valor: (a: EntradaAuditoriaVista) => nombreAccion(a.accion) }, { id: 'motivo', titulo: 'Motivo', valor: (a: EntradaAuditoriaVista) => a.motivo ?? '' }]),
          ]}
        />
      )}
    </Seccion>
  );
}

function Alertas(): JSX.Element {
  const { api } = useApp();
  const carga = useCarga(() => api.llamar('alertasSistema', { limite: 100 }), [api]);
  return (
    <Seccion titulo="Alertas del sistema">
      {carga.cargando && <Cargando />}
      {carga.error !== null && <ErrorCarga error={carga.error} reintentar={carga.recargar} />}
      {carga.datos !== undefined && (
        <Tabla
          titulo="Alertas"
          vistaCelular="tarjetas"
          filas={carga.datos}
          clave={(a) => a.id}
          vacio={{ titulo: 'Sin alertas: aquí aparecen los avisos del tipo de cambio' }}
          columnas={[
            { id: 'fecha', titulo: 'Fecha y hora', valor: (a) => a.fecha, celda: (a) => fechaHora(a.fecha), ordenable: true },
            { id: 'texto', titulo: 'Qué pasó', valor: (a) => textoAlerta(a) },
          ]}
        />
      )}
    </Seccion>
  );
}

/**
 * Diagnóstico de conciliación (solo administrador): revisa, a pedido, que cada venta y cada pedido haya movido el
 * inventario que corresponde, que las existencias sean la suma de sus movimientos y que la caja de cada turno cerrado
 * salga de sus operaciones. No se corre solo: lee todo el historial y tiene un tope por hora.
 */
function Cuadre(): JSX.Element {
  const { api } = useApp();
  const accion = useAccion();
  const [r, setR] = useState<ResultadoConciliacion | null>(null);
  const revisar = (): void => {
    void accion.ejecutar(async () => setR(await api.llamar('conciliar', {})));
  };
  return (
    <Seccion titulo="¿Todo cuadra?">
      <p class="texto-suave">
        Revisa todo el historial del negocio: que cada venta y cada pedido de WhatsApp hayan descontado el inventario que corresponde (y lo
        hayan devuelto si se anularon), que cada existencia sea la suma de sus movimientos y que la caja de cada turno cerrado salga de sus
        ventas, cobros y movimientos. Puede tardar unos segundos y se puede usar hasta 3 veces por hora.
      </p>
      <div class="fila">
        <Boton onClick={revisar} ocupado={accion.ocupado}>Revisar ahora</Boton>
      </div>
      {r !== null && (
        <>
          {!r.completo ? (
            <Alerta tipo="info">El negocio tiene más registros de los que esta revisión puede leer de una vez, así que no se revisó: pida a NovuTienda una revisión completa.</Alerta>
          ) : r.total === 0 ? (
            <Alerta tipo="ok">
              Todo cuadra. Se revisaron {r.revisados.ventas} ventas, {r.revisados.turnos} turnos, {r.revisados.movimientos} movimientos y {r.revisados.productos} productos.
            </Alerta>
          ) : (
            <>
              <Alerta>
                Hay {r.total} diferencia{r.total === 1 ? '' : 's'}{r.total > r.diferencias.length ? ` (se muestran las primeras ${r.diferencias.length})` : ''}. Avise a NovuTienda
                con esta lista.
              </Alerta>
              <Tabla
                titulo="Diferencias encontradas"
                vistaCelular="tarjetas"
                filas={r.diferencias}
                clave={(d) => `${d.invariante}-${d.objeto}-${d.detalle}`}
                vacio={{ titulo: 'Sin diferencias' }}
                columnas={[
                  { id: 'que', titulo: 'Qué se revisó', valor: (d) => QUE_REVISA[d.invariante] ?? d.invariante },
                  { id: 'objeto', titulo: 'Dónde', valor: (d) => d.objeto },
                  { id: 'detalle', titulo: 'Qué no cuadra', valor: (d) => d.detalle },
                ]}
              />
            </>
          )}
        </>
      )}
    </Seccion>
  );
}

export function PantallaRegistroSistema({ sub }: { sub: string }): JSX.Element {
  const { puedeVer } = useApp();
  // El diagnóstico es solo del administrador (la pantalla Usuarios es solo suya: sirve de señal del rol).
  const items = PESTANAS.filter((p) => p.id !== 'cuadre' || puedeVer('usuarios'));
  const actual = items.find((p) => p.id === sub)?.id ?? 'acciones';
  return (
    <div>
      <h1>Registro del sistema</h1>
      <Pestanas etiqueta="Registro del sistema" base="registro" actual={actual} items={items} />
      {actual === 'alertas' ? <Alertas /> : actual === 'cuadre' ? <Cuadre /> : <Entradas key={actual} soloSesiones={actual === 'sesiones'} />}
    </div>
  );
}
