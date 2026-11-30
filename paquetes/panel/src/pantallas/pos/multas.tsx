import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { nuevoId } from '../../api/cliente.js';
import type { EstadoMultaVista, MultaVista, Rol, UsuarioVista } from '../../api/tipos.js';
import { Alerta, Boton, Campo, Cargando, ErrorCarga, Selector, Seccion, Vacio, fechaHora } from '../../ui/comun.js';
import { useConfiguracionComercial } from '../../ui/comercial.js';
import { useApp } from '../../ui/contexto.js';
import { useAccion, useCarga } from '../../ui/hooks.js';
import { Tabla } from '../../ui/tabla.js';
import { formatearMonto, textoACentavos } from '../../util/dinero.js';

// Multas a vendedores. Las impone un supervisor (a vendedores) o un administrador (a vendedores y supervisores), rigen al imponerse y
// nadie se multa a sí mismo. Quien la recibe la paga entera, en efectivo, desde su caja («Multas pendientes» de Venta); la anula,
// con motivo, quien la impuso o un administrador (nunca el multado). Un supervisor no supera el tope por moneda que fija el administrador
// y ve solo las multas de vendedores. Lo que se puede hacer lo decide el servidor: aquí solo se ofrece lo que corresponde al rol.

const ROL_TEXTO: Readonly<Record<string, string>> = { caj: 'Vendedor', sup: 'Supervisor', adm: 'Administrador' };
export const TEXTO_ESTADO_MULTA: Readonly<Record<EstadoMultaVista, string>> = { pendiente: 'Pendiente de pago', pagada: 'Pagada', anulada: 'Anulada' };

/** A quién puede multar cada rol: el supervisor, a vendedores; el administrador, a vendedores y supervisores. */
export function rolesMultables(rol: Rol): readonly Rol[] {
  return rol === 'adm' ? ['caj', 'sup'] : rol === 'sup' ? ['caj'] : [];
}

/** Las personas a quienes `quien` puede multar: miembros activos de un rol multable, nunca él mismo. */
export function multables(usuarios: readonly UsuarioVista[], quien: { readonly uid: string; readonly rol: Rol }): UsuarioVista[] {
  const roles = rolesMultables(quien.rol);
  return usuarios.filter((u) => u.uid !== quien.uid && u.estado !== 'invitado' && roles.includes(u.rol));
}

/** La anulación se ofrece solo en una multa pendiente, a quien la impuso o a un administrador, y nunca a quien la recibió. */
export const puedeAnularMulta = (m: MultaVista, quien: { readonly uid: string; readonly rol: Rol }): boolean =>
  m.estado === 'pendiente' && m.vendedorUid !== quien.uid && (quien.rol === 'adm' || (quien.rol === 'sup' && m.impuestaPor === quien.uid));

const nombreDe = (usuarios: readonly UsuarioVista[] | undefined, uid: string): string => usuarios?.find((u) => u.uid === uid)?.correo || 'usuario no identificado';

function ImponerMulta({ usuarios, alImponer }: { usuarios: readonly UsuarioVista[]; alImponer: () => void }): JSX.Element {
  const { api, usuario } = useApp();
  const comercial = useConfiguracionComercial();
  const catalogo = useCarga(() => api.llamar('leerTiposCaja', {}), []);
  const accion = useAccion();
  const personas = multables(usuarios, usuario);
  const monedas = comercial.estado === 'lista' ? comercial.comercial.monedasCaja : [];
  const [vendedorUid, setVendedorUid] = useState('');
  const [moneda, setMoneda] = useState('');
  const [monto, setMonto] = useState('');
  const [motivo, setMotivo] = useState('');
  const [requestId, setRequestId] = useState(nuevoId);
  const [ok, setOk] = useState<string | null>(null);
  // Cada cambio de persona, moneda, monto o motivo es otra multa: otro requestId. Reintentar sin cambiar nada reutiliza el mismo (idempotente).
  const cambia = <T,>(poner: (v: T) => void): ((v: T) => void) => (v) => {
    poner(v);
    setRequestId(nuevoId());
    setOk(null);
  };
  const elegido = personas.find((u) => u.uid === vendedorUid);
  const monedaElegida = monedas.includes(moneda) ? moneda : (monedas[0] ?? '');
  const c = textoACentavos(monto);
  const errorMonto = monto.trim() === '' ? undefined : c === null ? `El monto «${monto.trim()}» no es válido: escriba solo el número, por ejemplo 20 o 20,50.` : c <= 0 ? 'El monto debe ser mayor a cero.' : undefined;
  const tope = usuario.rol === 'sup' ? catalogo.datos?.topeMulta[monedaElegida] : undefined;
  const errorTope = tope !== undefined && c !== null && c > tope ? `Un supervisor puede multar hasta ${formatearMonto(tope, monedaElegida)}. Pida a un administrador que imponga una multa mayor.` : undefined;
  const falta =
    personas.length === 0 ? 'No hay a quién multar.' : elegido === undefined ? 'Elija a la persona a multar.' : monedaElegida === '' ? 'El comercio no tiene monedas de caja.'
      : monto.trim() === '' ? 'Escriba el monto.' : errorMonto ?? errorTope ?? (motivo.trim() === '' ? 'Escriba el motivo de la multa.' : undefined);
  const enviar = (e: Event): void => {
    e.preventDefault();
    if (falta !== undefined || elegido === undefined || c === null) return;
    void accion.ejecutar(async () => {
      const r = await api.llamar('imponerMulta', { requestId, multa: { vendedorUid: elegido.uid, moneda: monedaElegida, monto: c, motivo: motivo.trim() } });
      // El aviso sale de la multa que devolvió el servidor, no de lo que hay en el formulario.
      setOk(`Multa de ${formatearMonto(r.multa.monto, r.multa.moneda)} impuesta a ${nombreDe(usuarios, r.multa.vendedorUid)}. Rige desde ya: la pagará en su caja.`);
      setMonto('');
      setMotivo('');
      setRequestId(nuevoId());
      alImponer();
    });
  };
  return (
    <Seccion titulo="Imponer una multa">
      <p class="texto-suave">
        {usuario.rol === 'adm' ? 'Puede multar a vendedores y a supervisores.' : 'Puede multar a vendedores.'} La multa rige al imponerse, no necesita aprobación y no se puede poner a uno mismo.
        La persona la paga entera, en efectivo y en la misma moneda, desde su caja. Solo la anula quien la impuso o un administrador.
      </p>
      {tope !== undefined && <p class="texto-suave">Tope por multa en {monedaElegida}: {formatearMonto(tope, monedaElegida)}.</p>}
      {comercial.estado === 'cargando' && <Cargando />}
      {comercial.estado === 'error' && <Alerta>{comercial.mensaje}</Alerta>}
      <form class="formulario" onSubmit={enviar} noValidate>
        <div class="cuadricula">
          <Selector
            etiqueta="Persona a multar"
            valor={elegido?.uid ?? ''}
            onCambio={cambia(setVendedorUid)}
            opciones={[
              { valor: '', texto: personas.length === 0 ? 'No hay a quién multar' : 'Elija a la persona' },
              ...personas.map((u) => ({ valor: u.uid, texto: `${u.correo ?? 'Sin correo'} (${ROL_TEXTO[u.rol] ?? u.rol})` })),
            ]}
          />
          <Selector etiqueta="Moneda" valor={monedaElegida} onCambio={cambia(setMoneda)} opciones={monedas.map((m) => ({ valor: m, texto: m }))} />
          <Campo etiqueta="Monto" valor={monto} onInput={cambia(setMonto)} inputMode="decimal" requerido error={errorMonto ?? errorTope} />
          <Campo etiqueta="Motivo" valor={motivo} onInput={cambia(setMotivo)} requerido tope={400} />
        </div>
        {accion.error && <Alerta>{accion.error}</Alerta>}
        {ok && <Alerta tipo="ok">{ok}</Alerta>}
        <Boton tipo="submit" ocupado={accion.ocupado} motivo={falta}>Imponer multa</Boton>
      </form>
    </Seccion>
  );
}

/** Anular una multa pendiente: pide el motivo en la misma fila. Nunca se ofrece a quien recibió la multa. */
function AnularMulta({ multa, alAnular }: { multa: MultaVista; alAnular: () => void }): JSX.Element {
  const { api } = useApp();
  const accion = useAccion();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const nombre = `${formatearMonto(multa.monto, multa.moneda)} del ${fechaHora(multa.creadoEnMs)}`;
  if (!abierto) return <Boton chico variante="peligro" etiqueta={`Anular la multa de ${nombre}`} onClick={() => setAbierto(true)}>Anular</Boton>;
  const limpio = motivo.trim();
  return (
    <form class="formulario caja-aviso" onSubmit={(e) => e.preventDefault()} noValidate aria-label={`Anular la multa de ${nombre}`}>
      <p>La multa deja de cobrarse. No cambia ninguna caja.</p>
      <Campo etiqueta="Motivo de la anulación" valor={motivo} onInput={setMotivo} requerido tope={400} />
      {accion.error && <Alerta>{accion.error}</Alerta>}
      <div class="fila">
        <Boton
          chico
          variante="peligro"
          ocupado={accion.ocupado}
          motivo={limpio === '' ? 'Escriba el motivo de la anulación.' : undefined}
          onClick={() => void accion.ejecutar(async () => {
            await api.llamar('anularMulta', { multaId: multa.multaId, motivo: limpio });
            setAbierto(false);
            setMotivo('');
            alAnular();
          })}
        >
          Confirmar anulación
        </Boton>
        <Boton chico variante="secundario" onClick={() => { setAbierto(false); setMotivo(''); }}>Volver sin anular</Boton>
      </div>
    </form>
  );
}

/** Pestaña «Multas» de Supervisión: imponer, ver con filtro de estado y anular. */
export function MultasSupervision(): JSX.Element {
  const { api, usuario } = useApp();
  const [estado, setEstado] = useState<'' | EstadoMultaVista>('');
  const lista = useCarga(() => api.llamar('listarMultas', estado === '' ? {} : { estado }), [estado]);
  const usuarios = useCarga(() => api.llamar('listarUsuarios', {}), []);
  return (
    <div>
      {usuarios.datos && <ImponerMulta usuarios={usuarios.datos} alImponer={lista.recargar} />}
      {usuarios.error && <ErrorCarga error={usuarios.error} reintentar={usuarios.recargar} />}
      <Seccion titulo="Multas">
        <Selector
          etiqueta="Estado"
          valor={estado}
          onCambio={(v) => setEstado(v as '' | EstadoMultaVista)}
          opciones={[{ valor: '', texto: 'Todas' }, { valor: 'pendiente', texto: 'Pendientes de pago' }, { valor: 'pagada', texto: 'Pagadas' }, { valor: 'anulada', texto: 'Anuladas' }]}
        />
        {lista.cargando && <Cargando />}
        {lista.error && <ErrorCarga error={lista.error} reintentar={lista.recargar} />}
        {lista.datos && lista.datos.length === 0 && <Vacio titulo="No hay multas con ese estado" />}
        {lista.datos && lista.datos.length > 0 && (
          <Tabla
            titulo="Multas"
            vistaCelular="tarjetas"
            filas={lista.datos}
            clave={(m) => m.multaId}
            columnas={[
              { id: 'fecha', titulo: 'Impuesta', valor: (m) => m.creadoEnMs, celda: (m) => fechaHora(m.creadoEnMs), ordenable: true },
              { id: 'persona', titulo: 'Multada', valor: (m) => nombreDe(usuarios.datos, m.vendedorUid) },
              { id: 'monto', titulo: 'Monto', valor: (m) => m.monto, celda: (m) => formatearMonto(m.monto, m.moneda), numerica: true, ordenable: true },
              { id: 'motivo', titulo: 'Motivo', valor: (m) => m.motivo },
              { id: 'por', titulo: 'La impuso', valor: (m) => nombreDe(usuarios.datos, m.impuestaPor) },
              {
                id: 'estado', titulo: 'Estado', valor: (m) => TEXTO_ESTADO_MULTA[m.estado],
                celda: (m) => (m.anulacion !== undefined ? `Anulada: ${m.anulacion.motivo}` : m.pago !== undefined ? `Pagada el ${fechaHora(m.pago.enMs)}` : TEXTO_ESTADO_MULTA[m.estado]),
                ordenable: true,
              },
            ]}
            acciones={(m) => (puedeAnularMulta(m, usuario) ? <AnularMulta multa={m} alAnular={lista.recargar} /> : null)}
          />
        )}
      </Seccion>
    </div>
  );
}

/** Sección «Multas pendientes» de la caja: las propias, con «Cobrar en caja» (entera, en efectivo, en su moneda). */
export function MultasPendientes({ alCambiar }: { alCambiar: () => void }): JSX.Element | null {
  const { api } = useApp();
  const multas = useCarga(() => api.llamar('misMultas', { estado: 'pendiente' }), []);
  const accion = useAccion();
  // Un requestId por multa: cobrar otra multa nunca reutiliza el identificador de un intento anterior.
  const ids = useRef(new Map<string, string>());
  const [ok, setOk] = useState<string | null>(null);
  if (multas.cargando) return <Cargando />;
  if (multas.error) return <ErrorCarga error={multas.error} reintentar={multas.recargar} />;
  if (multas.datos === undefined || (multas.datos.length === 0 && ok === null)) return null;
  const cobrar = (m: MultaVista): void => {
    setOk(null);
    const requestId = ids.current.get(m.multaId) ?? nuevoId();
    ids.current.set(m.multaId, requestId);
    void accion.ejecutar(async () => {
      await api.llamar('pagarMulta', { requestId, multaId: m.multaId });
      setOk(`Multa pagada: ${formatearMonto(m.monto, m.moneda)} entraron a la caja de este turno.`);
      ids.current.delete(m.multaId);
      multas.recargar();
      alCambiar();
    });
  };
  return (
    <Seccion titulo="Multas pendientes">
      <p class="texto-suave">Se pagan enteras, en efectivo y en su misma moneda. El dinero entra a la caja del turno abierto.</p>
      {ok && <Alerta tipo="ok">{ok}</Alerta>}
      {accion.error && <Alerta>{accion.error}</Alerta>}
      <ul class="lista-simple">
        {multas.datos.map((m) => (
          <li key={m.multaId} class="tarjeta-interna">
            <div class="fila fila-entre">
              <strong>{formatearMonto(m.monto, m.moneda)}</strong>
              <span class="texto-suave">Impuesta {fechaHora(m.creadoEnMs)}</span>
            </div>
            <p>{m.motivo}</p>
            <Boton chico ocupado={accion.ocupado} etiqueta={`Cobrar en caja la multa de ${formatearMonto(m.monto, m.moneda)}`} onClick={() => cobrar(m)}>Cobrar en caja</Boton>
          </li>
        ))}
      </ul>
    </Seccion>
  );
}
