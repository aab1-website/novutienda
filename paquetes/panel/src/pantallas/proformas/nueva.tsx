import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ErrorApi, mensajeDeError } from '../../api/errores.js';
import type { CalculoProforma, DescuentoPedido, OpcionesProforma, PedidoCalculo, PedidoProforma, Proforma, ProductoPanel, VarianteProforma } from '../../api/tipos.js';
import { Alerta, Boton, Campo, ConCarga, Seccion, Selector } from '../../ui/comun.js';
import { useApp } from '../../ui/contexto.js';
import { useCambiosSinGuardar } from '../../ui/guardia.js';
import { useAccion, useCarga } from '../../ui/hooks.js';
import { SelectorBuscable } from '../../ui/selector-buscable.js';
import { formatearMonto, textoACentavos } from '../../util/dinero.js';
import { guardarPreferencia, leerPreferencia } from '../../util/preferencias.js';
import { AVISO_NO_RESERVA, NOMBRE_MONEDA, nombreVariante, porcentajeDe, textoCuenta, textoPrecioLista } from './comun.js';
import { AccionesPdf, DetalleProforma } from './detalle.js';

/** Espera tras el último cambio antes de pedir los importes. */
export const ESPERA_CALCULO_MS = 300;
const MAX_CANTIDAD = 100_000;
const MAX_LINEAS = 50;
const MAX_VALIDEZ = 365;
const UNIDAD = 'Unidad';
/** Rechazos que indican que los importes en pantalla ya no valen: se vuelven a pedir. */
const CAMBIO_DE_PRECIOS: ReadonlySet<unknown> = new Set(['importes-cambiaron', 'descuento-excede-tope', 'sin-precio', 'sin-existencias', 'producto-inactivo', 'producto-inexistente']);
/** Rechazos cuyo mensaje del servidor nombra el producto. */
const NOMBRAN_PRODUCTO: ReadonlySet<unknown> = new Set(['sin-precio', 'sin-existencias', 'producto-inactivo']);
const PREFERENCIA_EJECUTIVO = 'proformas.ejecutivo';
// Las mismas formas que exige el servidor.
const CORREO = /^[^\s@]{1,64}@[^\s@]{1,185}\.[^\s@]{2,}$/;
const TELEFONO = /^\+?[\d\s\-()]{6,30}$/;

interface Linea { readonly productoId: string; readonly nombre: string; readonly cantidad: string; readonly unidad: string; readonly precio: string }
interface EjecutivoRecordado { readonly nombre: string }
type TipoDescuento = 'ninguno' | 'porcentaje' | 'monto';

const esEjecutivo = (x: unknown): x is EjecutivoRecordado =>
  typeof x === 'object' && x !== null && typeof (x as EjecutivoRecordado).nombre === 'string';

const cantidadDe = (t: string): number | null => {
  const n = /^\d+$/.test(t.trim()) ? Number(t.trim()) : 0;
  return n >= 1 && n <= MAX_CANTIDAD ? n : null;
};

/** Precio escrito por el administrador: vacío usa el de lista; `null` si lo escrito no es un monto mayor que cero. */
const precioDe = (t: string): number | undefined | null => {
  if (t.trim() === '') return undefined;
  const c = textoACentavos(t);
  return c === null || c < 1 ? null : c;
};
const claveVariante = (v: VarianteProforma): string => `${v.moneda}-${v.mercado}`;

const errorCorreo = (t: string): string | undefined => (t.trim() !== '' && !CORREO.test(t.trim()) ? 'Escriba un correo como nombre@dominio.com.' : undefined);
const errorTelefono = (t: string): string | undefined => (t.trim() !== '' && !TELEFONO.test(t.trim()) ? 'Use solo números, espacios, guiones, paréntesis y un «+» al inicio (mínimo 6).' : undefined);

/** Con estos códigos el mensaje del servidor nombra el producto: es más útil que el texto general. */
function textoErrorCalculo(e: unknown): string {
  if (e instanceof ErrorApi && NOMBRAN_PRODUCTO.has(e.detalle.codigo) && e.message.trim() !== '') return e.message;
  return mensajeDeError(e);
}

/** Importes del servidor para el pedido actual; las respuestas de un pedido anterior se descartan. */
function useCalculo(pedido: PedidoCalculo | null): { calculo: CalculoProforma | undefined; error: string | null; reintentar: () => void } {
  const { api } = useApp();
  const clave = pedido === null ? null : JSON.stringify(pedido);
  const actual = useRef(clave);
  actual.current = clave;
  const carga = useCarga(async (): Promise<{ clave: string; calculo?: CalculoProforma; error?: string } | null> => {
    if (clave === null || pedido === null) return null;
    await new Promise((r) => setTimeout(r, ESPERA_CALCULO_MS));
    if (actual.current !== clave) return null;
    try {
      return { clave, calculo: await api.llamar('calcularProforma', pedido) };
    } catch (e) {
      // La sesión vencida la resuelve `useCarga` (renueva y reintenta).
      if (e instanceof ErrorApi && e.codigoHttps === 'unauthenticated') throw e;
      return { clave, error: textoErrorCalculo(e) };
    }
  }, [clave]);
  const vigente = clave !== null && carga.datos?.clave === clave ? carga.datos : undefined;
  return { calculo: vigente?.calculo, error: vigente?.error ?? (clave !== null && !carga.cargando && vigente === undefined ? carga.error : null), reintentar: carga.recargar };
}

function Formulario({ opciones, productos, alEmitir, recargarOpciones }: {
  opciones: OpcionesProforma; productos: readonly ProductoPanel[]; alEmitir: (p: Proforma) => void; recargarOpciones: () => void;
}): JSX.Element {
  const { api, usuario } = useApp();
  const accion = useAccion();
  const [recordado] = useState(() => leerPreferencia(usuario.tenantId, usuario.uid, PREFERENCIA_EJECUTIVO, esEjecutivo));
  const [varianteElegida, setVariante] = useState('');
  const [lineas, setLineas] = useState<readonly Linea[]>([]);
  const [tipoDescuento, setTipoDescuento] = useState<TipoDescuento>('ninguno');
  const [descuentoTexto, setDescuentoTexto] = useState('');
  const [envioTexto, setEnvioTexto] = useState('');
  const [validez, setValidez] = useState('7');
  const [cuentaElegida, setCuenta] = useState('');
  const [cliente, setCliente] = useState({ nombre: '', telefono: '', correo: '' });
  const [ejecutivo, setEjecutivo] = useState({ nombre: recordado?.nombre ?? '', celular: '', correo: usuario.correo });
  const [entrega, setEntrega] = useState({ fecha: '', lugar: '' });
  const [aviso, setAviso] = useState('');
  const buscador = useRef<HTMLDivElement>(null);
  const intento = useRef<{ huella: string; id: string } | null>(null);

  const sucio = lineas.length > 0 || cliente.nombre !== '' || cliente.telefono !== '' || cliente.correo !== '';
  const { marcarGuardado } = useCambiosSinGuardar(sucio);

  // `NuevaCotizacion` solo dibuja el formulario si hay al menos una variante.
  const variante = opciones.variantes.find((v) => claveVariante(v) === varianteElegida) ?? (opciones.variantes[0] as VarianteProforma);
  const m = variante.moneda;
  const cuentas = variante.monedasCuenta.flatMap((x) => opciones.cuentas.filter((c) => c.moneda === x));
  const cambiaPrecios = usuario.rol === 'adm';
  const cuentaId = cuentas.some((c) => c.id === cuentaElegida) ? cuentaElegida : cuentas.length === 1 ? (cuentas[0]?.id ?? '') : '';

  const tope = opciones.topeDescuentoBp;
  const valorDescuento = textoACentavos(descuentoTexto);
  let descuento: DescuentoPedido | undefined;
  let errorDescuento: string | undefined;
  if (tipoDescuento !== 'ninguno') {
    if (valorDescuento === null || valorDescuento < 1) errorDescuento = descuentoTexto.trim() === '' ? undefined : 'Escriba un número mayor que cero.';
    else if (tipoDescuento === 'monto') descuento = { tipo: 'monto', monto: valorDescuento };
    else if (valorDescuento > tope) errorDescuento = `El máximo para su rol es ${porcentajeDe(tope)} %.`;
    else descuento = { tipo: 'porcentaje', bp: valorDescuento };
  }
  const faltaDescuento = tipoDescuento !== 'ninguno' && descuento === undefined;
  const valorEnvio = envioTexto.trim() === '' ? 0 : textoACentavos(envioTexto);
  const cantidadesBien = lineas.every((l) => cantidadDe(l.cantidad) !== null);
  const preciosBien = lineas.every((l) => precioDe(l.precio) !== null);
  const pedidoCalculo: PedidoCalculo | null = lineas.length === 0 || !cantidadesBien || !preciosBien || faltaDescuento || valorEnvio === null ? null : {
    moneda: m,
    mercado: variante.mercado,
    lineas: lineas.map((l) => {
      const precioUnitario = precioDe(l.precio);
      return {
        productoId: l.productoId, cantidad: cantidadDe(l.cantidad) as number, ...(l.unidad.trim() !== '' ? { unidad: l.unidad.trim() } : {}),
        ...(typeof precioUnitario === 'number' ? { precioUnitario } : {}),
      };
    }),
    ...(descuento !== undefined ? { descuento } : {}),
    ...(valorEnvio > 0 ? { envio: valorEnvio } : {}),
  };
  const { calculo, error, reintentar } = useCalculo(pedidoCalculo);

  const dias = /^\d+$/.test(validez.trim()) ? Number(validez.trim()) : 0;
  const errorValidez = dias >= 1 && dias <= MAX_VALIDEZ ? undefined : `Escriba un número de 1 a ${String(MAX_VALIDEZ)}.`;
  const eTelCliente = errorTelefono(cliente.telefono);
  const eCorreoCliente = errorCorreo(cliente.correo);
  const eCelular = errorTelefono(ejecutivo.celular);
  const eCorreoEjecutivo = errorCorreo(ejecutivo.correo);
  const motivo = lineas.length === 0 ? 'Agregue al menos un producto'
    : !cantidadesBien ? 'Revise las cantidades'
    : !preciosBien ? 'Revise los precios que escribió'
    : faltaDescuento ? 'Complete el descuento o elija «Sin descuento»'
    : valorEnvio === null ? 'Revise el monto de envío'
    : error !== null ? 'Corrija el problema de los importes'
    : calculo === undefined ? 'Espere a que se calculen los importes'
    : cuentaId === '' ? 'Elija la cuenta de cobro'
    : cliente.nombre.trim() === '' ? 'Escriba el nombre del cliente'
    : ejecutivo.nombre.trim() === '' ? 'Escriba el nombre del ejecutivo comercial'
    : (errorValidez ?? eTelCliente ?? eCorreoCliente ?? eCelular ?? eCorreoEjecutivo) !== undefined ? 'Revise los datos marcados con error'
    : undefined;

  const emitir = (e: Event): void => {
    e.preventDefault();
    if (motivo !== undefined || pedidoCalculo === null || calculo === undefined) return;
    const opcional = <K extends string>(k: K, v: string): Partial<Record<K, string>> => (v.trim() === '' ? {} : ({ [k]: v.trim() } as Record<K, string>));
    const datos: Omit<PedidoProforma, 'requestId'> = {
      ...pedidoCalculo,
      totalVisto: calculo.total,
      validezDias: dias,
      cuentaId,
      cliente: { nombre: cliente.nombre.trim(), ...opcional('telefono', cliente.telefono), ...opcional('correo', cliente.correo) },
      ejecutivo: { nombre: ejecutivo.nombre.trim(), ...opcional('celular', ejecutivo.celular), ...opcional('correo', ejecutivo.correo) },
      ...(entrega.fecha !== '' || entrega.lugar.trim() !== '' ? { entrega: { ...opcional('fecha', entrega.fecha), ...opcional('lugar', entrega.lugar) } } : {}),
    };
    // El mismo contenido conserva su identificador (un reintento no duplica); si algo cambia, es otra cotización.
    const huella = JSON.stringify(datos);
    if (intento.current?.huella !== huella) intento.current = { huella, id: crypto.randomUUID() };
    const requestId = intento.current.id;
    void accion.ejecutar(async () => {
      try {
        const r = await api.llamar('emitirProforma', { requestId, ...datos });
        guardarPreferencia(usuario.tenantId, usuario.uid, PREFERENCIA_EJECUTIVO, { nombre: datos.ejecutivo.nombre });
        marcarGuardado();
        alEmitir(r.proforma);
      } catch (err) {
        if (err instanceof ErrorApi && err.detalle.codigo === 'request-en-uso') intento.current = null;
        if (err instanceof ErrorApi && err.detalle.codigo === 'cuenta-inexistente') recargarOpciones();
        if (err instanceof ErrorApi && CAMBIO_DE_PRECIOS.has(err.detalle.codigo)) reintentar();
        throw err;
      }
    }, { error: 'ambos' });
  };

  const agregar = (id: string): void => {
    const p = productos.find((x) => x.id === id);
    if (p === undefined) return;
    const ya = lineas.find((l) => l.productoId === id);
    if (ya !== undefined) {
      const n = Math.min((cantidadDe(ya.cantidad) ?? 0) + 1, MAX_CANTIDAD);
      setLineas(lineas.map((l) => (l.productoId === id ? { ...l, cantidad: String(n) } : l)));
      setAviso(`${p.nombre}: cantidad ${String(n)}.`);
    } else if (lineas.length >= MAX_LINEAS) {
      setAviso(`Una cotización admite hasta ${String(MAX_LINEAS)} productos.`);
    } else {
      setLineas([...lineas, { productoId: id, nombre: p.nombre, cantidad: '1', unidad: UNIDAD, precio: '' }]);
      setAviso(`Se agregó ${p.nombre}.`);
    }
  };
  const cambiar = (id: string, c: Partial<Linea>): void => setLineas(lineas.map((l) => (l.productoId === id ? { ...l, ...c } : l)));
  const quitar = (l: Linea): void => {
    setLineas(lineas.filter((x) => x.productoId !== l.productoId));
    setAviso(`Se quitó ${l.nombre}.`);
    buscador.current?.querySelector('input')?.focus();
  };
  const cambiarMoneda = (v: string): void => {
    setVariante(v);
    setCuenta('');
    // Los montos escritos estaban en la moneda anterior.
    setLineas(lineas.map((l) => ({ ...l, precio: '' })));
    setEnvioTexto('');
    if (tipoDescuento === 'monto') setDescuentoTexto('');
  };

  return (
    <form class="formulario" onSubmit={emitir} noValidate>
      <Alerta tipo="info">{AVISO_NO_RESERVA}</Alerta>
      <Seccion titulo="Productos">
        {opciones.variantes.length > 1 && (
          <Selector etiqueta="Moneda de la cotización" valor={claveVariante(variante)} onCambio={cambiarMoneda} opciones={opciones.variantes.map((v) => ({ valor: claveVariante(v), texto: nombreVariante(v) }))} />
        )}
        <div ref={buscador}>
          <SelectorBuscable
            etiqueta="Buscar producto para agregar"
            valor={null}
            onCambio={agregar}
            opciones={productos.map((p) => ({ valor: p.id, texto: p.nombre, detalle: [p.sku, p.marca].filter(Boolean).join(' · ') }))}
            ayuda="No puede cotizar más unidades de las que hay, sumando la tienda y los depósitos."
          />
        </div>
        <p class="solo-lectores" role="status">{aviso}</p>
        {lineas.length === 0 && <p class="texto-suave">Todavía no agregó productos.</p>}
        <ul class="lista-simple" aria-label="Productos agregados">
          {lineas.map((l) => {
            const calc = calculo?.lineas.find((x) => x.productoId === l.productoId);
            return (
              <li key={l.productoId} class="tarjeta-interna">
                <p><strong>{l.nombre}</strong></p>
                <div class="fila fila-alinear">
                  <Campo etiqueta={`Cantidad de ${l.nombre}`} valor={l.cantidad} onInput={(v) => cambiar(l.productoId, { cantidad: v })} inputMode="numeric" maxLength={6} error={cantidadDe(l.cantidad) === null ? 'Escriba un número entero mayor que cero.' : undefined} />
                  <Campo etiqueta={`Unidad de ${l.nombre}`} valor={l.unidad} onInput={(v) => cambiar(l.productoId, { unidad: v })} maxLength={20} />
                  {cambiaPrecios && (
                    <Campo etiqueta={`Otro precio para ${l.nombre} (${m}, opcional)`} valor={l.precio} onInput={(v) => cambiar(l.productoId, { precio: v })} inputMode="decimal" error={precioDe(l.precio) === null ? 'Escriba un monto mayor que cero.' : undefined} />
                  )}
                  <Boton variante="secundario" chico onClick={() => quitar(l)} etiqueta={`Quitar ${l.nombre}`}>Quitar</Boton>
                </div>
                {calc && <p class="texto-suave">{`${formatearMonto(calc.precioUnitario, m)} por ${calc.unidad} · Total ${formatearMonto(calc.total, m)}`}{calc.precioLista !== undefined && ` · ${textoPrecioLista(calc.precioLista, m)}`}</p>}
              </li>
            );
          })}
        </ul>
      </Seccion>
      <Seccion titulo="Descuento y envío">
        <div class="cuadricula">
          <Selector
            etiqueta="Descuento"
            valor={tipoDescuento}
            onCambio={(v) => { setTipoDescuento(v as TipoDescuento); setDescuentoTexto(''); }}
            opciones={[{ valor: 'ninguno', texto: 'Sin descuento' }, { valor: 'porcentaje', texto: 'Porcentaje' }, { valor: 'monto', texto: 'Monto' }]}
            ayuda={`Máximo para su rol: ${porcentajeDe(tope)} %.`}
          />
          {tipoDescuento !== 'ninguno' && (
            <Campo etiqueta={tipoDescuento === 'porcentaje' ? 'Porcentaje de descuento' : `Monto de descuento (${m})`} valor={descuentoTexto} onInput={setDescuentoTexto} inputMode="decimal" error={errorDescuento} />
          )}
          <Campo etiqueta={`Envío (${m}, opcional)`} valor={envioTexto} onInput={setEnvioTexto} inputMode="decimal" error={valorEnvio === null ? 'Escriba un monto válido.' : undefined} />
        </div>
      </Seccion>
      <Seccion titulo="Importes">
        {error !== null ? (
          <Alerta>
            <span>{error}</span>
            <button type="button" class="boton boton-secundario boton-chico" onClick={reintentar}>Volver a calcular</button>
          </Alerta>
        ) : calculo !== undefined ? (
          <div role="status">
            <p>Subtotal: {formatearMonto(calculo.subtotal, m)}</p>
            {calculo.descuento && <p>Descuento: {formatearMonto(calculo.descuento.monto, m)}</p>}
            {calculo.envio !== undefined && <p>Envío: {formatearMonto(calculo.envio, m)}</p>}
            <p class="recibo-total">Total: {formatearMonto(calculo.total, m)}</p>
          </div>
        ) : (
          <p class="texto-suave" role="status">{pedidoCalculo === null ? 'Complete los productos y el descuento para ver los importes.' : 'Calculando los importes…'}</p>
        )}
      </Seccion>
      <Seccion titulo="Cuenta de cobro y validez">
        {cuentas.length === 0 ? (
          <Alerta tipo="info">
            <span>{`No hay una cuenta de cobro en ${variante.monedasCuenta.map((x) => NOMBRE_MONEDA[x].toLowerCase()).join(' ni en ')}. `}</span>
            {usuario.rol === 'adm' ? <a href="#/configuracion/cobro">Cargar una cuenta en Configuración</a> : <span>Pida al administrador que la cargue en Configuración.</span>}
          </Alerta>
        ) : (
          <Selector
            etiqueta="Cuenta de cobro"
            valor={cuentaId}
            onCambio={setCuenta}
            opciones={[...(cuentas.length > 1 ? [{ valor: '', texto: 'Elija una cuenta' }] : []), ...cuentas.map((c) => ({ valor: c.id, texto: textoCuenta(c) }))]}
          />
        )}
        <Campo etiqueta="Validez en días" valor={validez} onInput={setValidez} inputMode="numeric" maxLength={3} error={errorValidez} />
      </Seccion>
      <Seccion titulo="Cliente">
        <div class="cuadricula">
          <Campo etiqueta="Nombre del cliente" requerido valor={cliente.nombre} onInput={(v) => setCliente({ ...cliente, nombre: v })} maxLength={120} />
          <Campo etiqueta="Teléfono del cliente (opcional)" valor={cliente.telefono} onInput={(v) => setCliente({ ...cliente, telefono: v })} maxLength={30} error={eTelCliente} />
          <Campo etiqueta="Correo del cliente (opcional)" tipo="email" valor={cliente.correo} onInput={(v) => setCliente({ ...cliente, correo: v })} maxLength={254} error={eCorreoCliente} />
        </div>
      </Seccion>
      <Seccion titulo="Ejecutivo comercial">
        <div class="cuadricula">
          <Campo etiqueta="Nombre del ejecutivo" requerido valor={ejecutivo.nombre} onInput={(v) => setEjecutivo({ ...ejecutivo, nombre: v })} maxLength={120} />
          <Campo etiqueta="Celular del ejecutivo (opcional)" valor={ejecutivo.celular} onInput={(v) => setEjecutivo({ ...ejecutivo, celular: v })} maxLength={30} error={eCelular} />
          <Campo etiqueta="Correo del ejecutivo (opcional)" tipo="email" valor={ejecutivo.correo} onInput={(v) => setEjecutivo({ ...ejecutivo, correo: v })} maxLength={254} error={eCorreoEjecutivo} />
        </div>
      </Seccion>
      <Seccion titulo="Entrega (opcional)">
        <div class="cuadricula">
          <Campo etiqueta="Fecha de entrega" tipo="date" valor={entrega.fecha} onInput={(v) => setEntrega({ ...entrega, fecha: v })} />
          <Campo etiqueta="Lugar de entrega" valor={entrega.lugar} onInput={(v) => setEntrega({ ...entrega, lugar: v })} maxLength={200} />
        </div>
      </Seccion>
      {accion.error && <Alerta>{accion.error}</Alerta>}
      <Boton tipo="submit" ocupado={accion.ocupado} motivo={motivo}>Emitir cotización</Boton>
    </form>
  );
}

export function NuevaCotizacion(): JSX.Element {
  const { api } = useApp();
  const opciones = useCarga(() => api.llamar('opcionesProforma', {}), []);
  const productos = useCarga(() => api.llamar('listarProductos', {}), []);
  const [emitida, setEmitida] = useState<Proforma | null>(null);
  const titulo = useRef<HTMLDivElement>(null);
  useEffect(() => { if (emitida !== null) titulo.current?.focus(); }, [emitida]);

  if (emitida !== null) {
    return (
      <Seccion titulo={`Cotización N.º ${String(emitida.numero)}`}>
        <div ref={titulo} tabIndex={-1}>
          <Alerta tipo="ok">La cotización se emitió correctamente.</Alerta>
        </div>
        <AccionesPdf proforma={emitida} />
        <DetalleProforma proforma={emitida} />
        <Boton variante="secundario" onClick={() => setEmitida(null)}>Nueva cotización</Boton>
      </Seccion>
    );
  }
  return (
    <ConCarga carga={opciones}>
      {(o) => (o.variantes.length === 0 ? (
        <Alerta tipo="info">Su comercio no tiene precios en bolivianos, pesos argentinos ni dólares: no se pueden hacer cotizaciones.</Alerta>
      ) : (
        <ConCarga carga={productos}>
          {(ps) => <Formulario opciones={o} productos={ps.filter((p) => p.activo)} alEmitir={setEmitida} recargarOpciones={opciones.recargar} />}
        </ConCarga>
      ))}
    </ConCarga>
  );
}
