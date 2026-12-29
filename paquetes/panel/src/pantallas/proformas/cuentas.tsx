import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { ErrorApi } from '../../api/errores.js';
import { MONEDAS_PROFORMA, type CuentaCobro, type CuentasCobro, type MonedaProforma } from '../../api/tipos.js';
import { Alerta, Boton, BotonConfirmado, Campo, ConCarga, Seccion, Selector } from '../../ui/comun.js';
import { useConfiguracionComercial } from '../../ui/comercial.js';
import { useApp } from '../../ui/contexto.js';
import { Dialogo } from '../../ui/dialogo.js';
import { useAccion, useCarga } from '../../ui/hooks.js';
import { Tabla } from '../../ui/tabla.js';
import { NOMBRE_MONEDA } from './comun.js';

const MAX_CUENTAS = 20;

/** `vista` es la lista que la persona tenía delante: con su versión, el servidor rechaza si otra persona guardó después. */
type Guardar = (vista: CuentasCobro, cambio: (cuentas: readonly CuentaCobro[]) => readonly CuentaCobro[], exito: string) => Promise<boolean>;

/** Alta o edición de una cuenta. Lo escrito solo vive en memoria mientras el diálogo está abierto. */
function FormularioCuenta({ cuenta, vista, monedas, guardar, ocupado, error, alCerrar }: {
  cuenta: CuentaCobro | null; vista: CuentasCobro; monedas: readonly MonedaProforma[]; guardar: Guardar; ocupado: boolean; error: string | null; alCerrar: () => void;
}): JSX.Element {
  const inicial = { titular: cuenta?.titular ?? '', banco: cuenta?.banco ?? '', numero: cuenta?.numero ?? '', moneda: cuenta?.moneda ?? monedas[0] ?? 'BOB' };
  const [d, setD] = useState(inicial);
  // Fijo mientras el diálogo está abierto: reintentar un alta no la duplica.
  const [id] = useState(() => cuenta?.id ?? crypto.randomUUID());
  // Una cuenta guardada conserva su moneda aunque el comercio ya no venda en ella.
  const opciones = MONEDAS_PROFORMA.filter((m) => monedas.includes(m) || m === cuenta?.moneda);
  const motivo = d.titular.trim() === '' ? 'Escriba el nombre del titular' : d.banco.trim() === '' ? 'Escriba el banco' : d.numero.trim() === '' ? 'Escriba el número o el alias' : undefined;
  const enviar = (e: Event): void => {
    e.preventDefault();
    if (motivo !== undefined) return;
    const nueva: CuentaCobro = {
      id, titular: d.titular.trim(), banco: d.banco.trim(), numero: d.numero.trim(), moneda: d.moneda, activa: cuenta?.activa ?? true,
    };
    void guardar(vista, (v) => (v.some((c) => c.id === nueva.id) ? v.map((c) => (c.id === nueva.id ? nueva : c)) : [...v, nueva]), 'Cuenta guardada.').then((bien) => { if (bien) alCerrar(); });
  };
  return (
    <Dialogo titulo={cuenta === null ? 'Agregar cuenta de cobro' : 'Editar cuenta de cobro'} onCerrar={alCerrar} sucio={JSON.stringify(d) !== JSON.stringify(inicial)}>
      <form class="formulario" onSubmit={enviar} noValidate>
        <Campo etiqueta="Nombre del titular" requerido valor={d.titular} onInput={(v) => setD({ ...d, titular: v })} maxLength={120} autocompletar="off" />
        <Campo etiqueta="Banco" requerido valor={d.banco} onInput={(v) => setD({ ...d, banco: v })} maxLength={80} autocompletar="off" />
        <Campo etiqueta="Número de cuenta o alias" requerido valor={d.numero} onInput={(v) => setD({ ...d, numero: v })} maxLength={40} autocompletar="off" />
        <Selector etiqueta="Moneda" valor={d.moneda} onCambio={(v) => setD({ ...d, moneda: v as MonedaProforma })} opciones={opciones.map((m) => ({ valor: m, texto: NOMBRE_MONEDA[m] }))} />
        {error && <Alerta>{error}</Alerta>}
        <Boton tipo="submit" ocupado={ocupado} motivo={motivo}>Guardar cuenta</Boton>
      </form>
    </Dialogo>
  );
}

/** Pestaña «Cuentas de cobro» de Configuración (solo administrador). */
export function PestanaCuentasCobro(): JSX.Element {
  const { api } = useApp();
  const carga = useCarga(() => api.llamar('leerCuentasCobro', {}), []);
  const comercial = useConfiguracionComercial();
  const accion = useAccion();
  const [editando, setEditando] = useState<{ cuenta: CuentaCobro | null; vista: CuentasCobro } | null>(null);
  const monedas = comercial.estado === 'lista' ? MONEDAS_PROFORMA.filter((m) => comercial.comercial.mercados.some((x) => (m === 'USD' ? x.monedaBase : x.monedaVenta) === m)) : [];

  const guardar: Guardar = async (vista, cambio, exito) => {
    const bien = await accion.ejecutar(async () => {
      try {
        await api.llamar('guardarCuentasCobro', { cuentas: cambio(vista.cuentas), version: vista.version });
        return true;
      } catch (e) {
        // Se muestra la lista nueva para revisarla; un diálogo abierto conserva la suya y debe abrirse otra vez.
        if (e instanceof ErrorApi && e.detalle.codigo === 'cuentas-cambiaron') carga.recargar();
        throw e;
      }
    }, { exito, error: 'ambos' });
    if (bien === true) carga.recargar();
    return bien === true;
  };
  const abrir = (cuenta: CuentaCobro | null, vista: CuentasCobro): void => {
    accion.limpiar();
    setEditando({ cuenta, vista });
  };

  return (
    <Seccion titulo="Cuentas de cobro">
      <p class="texto-suave">Se muestran en las cotizaciones para que el cliente sepa dónde pagar. No están conectadas con el QR de cobro de NovuChat: si cambia la cuenta allá, cámbiela también aquí.</p>
      <ConCarga carga={carga}>
        {(vista) => {
          const { cuentas } = vista;
          const motivo = comercial.estado !== 'lista' ? 'Espere a que carguen las monedas de su comercio'
            : monedas.length === 0 ? 'Su comercio no tiene precios en bolivianos, pesos argentinos ni dólares'
            : cuentas.length >= MAX_CUENTAS ? `Se admiten hasta ${String(MAX_CUENTAS)} cuentas`
            : undefined;
          return (
            <>
              <Boton onClick={() => abrir(null, vista)} motivo={motivo}>Agregar cuenta</Boton>
              <Tabla
                titulo="Cuentas de cobro"
                filas={cuentas}
                clave={(c) => c.id}
                vistaCelular="tarjetas"
                vacio={{ titulo: 'Todavía no hay cuentas de cobro' }}
                columnas={[
                  { id: 'titular', titulo: 'Titular', valor: (c) => c.titular, encabezadoFila: true },
                  { id: 'banco', titulo: 'Banco', valor: (c) => c.banco },
                  { id: 'numero', titulo: 'Número o alias', valor: (c) => c.numero },
                  { id: 'moneda', titulo: 'Moneda', valor: (c) => NOMBRE_MONEDA[c.moneda] },
                  { id: 'estado', titulo: 'Estado', valor: (c) => (c.activa ? 'Activa' : 'Desactivada') },
                ]}
                acciones={(c) => {
                  const nombre = `${c.banco} terminada en ${c.numero.slice(-4)}`;
                  return (
                    <div class="fila">
                      <Boton chico variante="secundario" onClick={() => abrir(c, vista)} etiqueta={`Editar la cuenta de ${nombre}`}>Editar</Boton>
                      <Boton chico variante="secundario" ocupado={accion.ocupado} etiqueta={`${c.activa ? 'Desactivar' : 'Activar'} la cuenta de ${nombre}`}
                        onClick={() => void guardar(vista, (v) => v.map((x) => (x.id === c.id ? { ...x, activa: !c.activa } : x)), c.activa ? 'Cuenta desactivada.' : 'Cuenta activada.')}>
                        {c.activa ? 'Desactivar' : 'Activar'}
                      </Boton>
                      <BotonConfirmado texto="Quitar" chico peligro pregunta={`¿Quitar la cuenta de ${nombre}?`} textoConfirmar="Sí, quitar"
                        resumen="Las cotizaciones ya emitidas no cambian." onConfirmar={() => void guardar(vista, (v) => v.filter((x) => x.id !== c.id), 'Cuenta quitada.')} />
                    </div>
                  );
                }}
              />
            </>
          );
        }}
      </ConCarga>
      {accion.error && editando === null && <Alerta>{accion.error}</Alerta>}
      {editando !== null && (
        <FormularioCuenta cuenta={editando.cuenta} vista={editando.vista} monedas={monedas} guardar={guardar} ocupado={accion.ocupado} error={accion.error} alCerrar={() => setEditando(null)} />
      )}
    </Seccion>
  );
}
