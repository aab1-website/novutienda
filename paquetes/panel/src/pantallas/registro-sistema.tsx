// Pantalla «Registro del sistema» (Central, administrador y supervisor): qué se hizo, quién y cuándo (auditoría del
// núcleo), las alertas del sistema y los inicios de sesión (D9). Lo ve todo comercio, tenga los módulos que tenga. Nunca
// muestra datos de clientes: la auditoría ya los rechaza al escribirse y aquí solo salen fecha, usuario, rol, acción y motivo.
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { TipoPeriodo } from '@novutienda/nucleo';
import type { EntradaAuditoriaVista, UsuarioVista } from '../api/tipos.js';
import { Alerta, Boton, Cargando, ErrorCarga, Pestanas, Seccion, Selector, fechaHora } from '../ui/comun.js';
import { useApp } from '../ui/contexto.js';
import { useCarga } from '../ui/hooks.js';
import { SelectorPeriodo, textoPeriodo, usePeriodo } from '../ui/periodo.js';
import { Tabla } from '../ui/tabla.js';
import { ACCIONES_REGISTRO, nombreAccion } from '../util/acciones-auditoria.js';
import { aCsv, descargarTexto } from '../util/csv.js';
import { textoAlerta } from './inicio.js';

/** Entradas por consulta (el servidor acepta hasta 200 y avisa si hay más). */
export const TOPE_REGISTRO = 200;
const ROL_TEXTO: Readonly<Record<string, string>> = { caj: 'Vendedor', sup: 'Supervisor', adm: 'Administrador', propietario: 'Operador de NovuTienda' };

const PESTANAS = [
  { id: 'acciones', titulo: 'Acciones' },
  { id: 'sesiones', titulo: 'Inicios de sesión' },
  { id: 'alertas', titulo: 'Alertas' },
] as const;

/** Usuario legible: el correo del personal (no es dato de un cliente) y su rol. */
function quien(a: EntradaAuditoriaVista, usuarios: readonly UsuarioVista[] | undefined): string {
  if (a.rol === 'propietario') return ROL_TEXTO['propietario'] ?? '';
  const correo = usuarios?.find((u) => u.uid === a.uid)?.correo || 'usuario no identificado';
  return `${correo} (${ROL_TEXTO[a.rol] ?? a.rol})`;
}

function Entradas({ soloSesiones }: { soloSesiones: boolean }): JSX.Element {
  const { api } = useApp();
  const [tipo, setTipo] = useState<TipoPeriodo>('semana');
  const control = usePeriodo(tipo);
  const [accion, setAccion] = useState('');
  const [uid, setUid] = useState('');
  const usuarios = useCarga(() => api.llamar('listarUsuarios', {}), [api]);
  const p = control.resultado.estado === 'listo' ? control.resultado.periodo : null;
  const filtroAccion = soloSesiones ? 'panel.inicio-sesion' : accion;
  const carga = useCarga(
    () =>
      p === null
        ? Promise.resolve(null)
        : api.llamar('registroAuditoria', {
            desdeMs: p.desdeMs, hastaMs: p.hastaMs, limite: TOPE_REGISTRO,
            // El servidor filtra por acción O por usuario: si hay ambos, la acción va al servidor y el usuario se filtra aquí.
            ...(filtroAccion !== '' ? { accion: filtroAccion } : uid !== '' ? { uid } : {}),
          }),
    [api, p?.desdeMs, p?.hastaMs, filtroAccion, uid],
  );
  const filas = (carga.datos?.entradas ?? []).filter((a) => uid === '' || a.uid === uid);
  const exportar = (): void => {
    descargarTexto(
      soloSesiones ? 'inicios-de-sesion.csv' : 'registro-del-sistema.csv',
      aCsv(['fecha', 'usuario', 'rol', 'accion', 'codigo', 'motivo'], filas.map((a) => [fechaHora(a.fecha), quien(a, usuarios.datos), a.rol, nombreAccion(a.accion), a.accion, a.motivo ?? ''])),
    );
  };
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
      <div class="fila">
        <Boton variante="secundario" onClick={exportar} deshabilitado={filas.length === 0}>
          Descargar CSV
        </Boton>
      </div>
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

export function PantallaRegistroSistema({ sub }: { sub: string }): JSX.Element {
  const actual = PESTANAS.find((p) => p.id === sub)?.id ?? 'acciones';
  return (
    <div>
      <h1>Registro del sistema</h1>
      <Pestanas etiqueta="Registro del sistema" base="registro" actual={actual} items={PESTANAS} />
      {actual === 'alertas' ? <Alertas /> : <Entradas key={actual} soloSesiones={actual === 'sesiones'} />}
    </div>
  );
}
