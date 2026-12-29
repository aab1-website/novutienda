import { esFechaCivil, fechaEnZona, sumarDias } from '@novutienda/nucleo';
import {
  MONEDAS_PROFORMA, type CalculoProforma, type CuentaCobro, type DescuentoAplicado, type LineaProforma, type MonedaProforma,
  type PedidoCalculo, type PedidoProforma, type Proforma, type VarianteProforma,
} from '../../api/tipos.js';
import { precioDeVentaMercado } from '../../util/precio.js';
import { auditar, exigirRol, fallo, type Contexto, type EstadoDoble } from '../estado.js';

// Cotizaciones del doble: el mismo cálculo y los mismos códigos de error que `paquetes/proformas` (el panel no importa el
// módulo). El estado vive aparte de `EstadoDoble` y se ata a él por referencia, como los tipos de caja.

const MAX_LINEAS = 50;
const MAX_CANTIDAD = 100_000;
const MAX_CUENTAS = 20;
const IMPORTE_MAXIMO = 100_000_000_000;
const MAX_VALIDEZ_DIAS = 365;
const LIMITE_LISTA = 50;

export interface EstadoProformaDoble {
  cuentas: CuentaCobro[];
  version: number;
  emitidas: Map<string, { proforma: Proforma; huella: string }>;
}

const estados = new WeakMap<EstadoDoble, EstadoProformaDoble>();

/** Estado de cotizaciones de un doble, con dos cuentas claramente ficticias. Las pruebas lo cambian directamente. */
export function estadoProformaDoble(e: EstadoDoble): EstadoProformaDoble {
  let s = estados.get(e);
  if (s === undefined) {
    s = {
      cuentas: [
        { id: 'cuenta-bob', titular: 'Titular de Ejemplo', banco: 'Banco Ficticio', numero: '000-0001111', moneda: 'BOB', activa: true },
        { id: 'cuenta-ars', titular: 'Titular de Muestra', banco: 'Banco Inventado', numero: 'alias.de.ejemplo.2222', moneda: 'ARS', activa: true },
      ],
      version: 0,
      emitidas: new Map(),
    };
    estados.set(e, s);
  }
  return s;
}

type Obj = Record<string, unknown>;
const invalida = (m: string): Error => fallo('entrada-invalida', m);

function variantes(c: Contexto): VarianteProforma[] {
  return MONEDAS_PROFORMA.flatMap((moneda) => {
    const ms = c.e.comercial.mercados;
    return (moneda === 'USD' ? ms.filter((m) => m.monedaBase === 'USD') : ms.filter((m) => m.monedaVenta === moneda).slice(0, 1)).map((m) => ({
      moneda, mercado: m.id, nombreMercado: m.nombre, monedasCuenta: [moneda, ...MONEDAS_PROFORMA.filter((x) => x !== moneda && x === m.monedaVenta)],
    }));
  });
}
const cuentaAdmitida = (c: Contexto, moneda: MonedaProforma): boolean => variantes(c).some((v) => v.monedasCuenta.includes(moneda));

function mercadoDe(c: Contexto, moneda: unknown, id?: string): Contexto['e']['comercial']['mercados'][number] {
  const v = variantes(c).find((x) => x.moneda === moneda && (id === undefined ? x.moneda !== 'USD' : x.mercado === id));
  const m = v === undefined ? undefined : c.e.comercial.mercados.find((x) => x.id === v.mercado);
  if (m === undefined) throw fallo('moneda-no-ofrecida', 'El comercio no vende en esa moneda');
  return m;
}

const tope = (c: Contexto): number => c.e.configPos.topesDescuentoBp[c.rol];

function descuentoDe(subtotal: number, p: PedidoCalculo, topeBp: number): DescuentoAplicado | undefined {
  const d = p.descuento;
  if (d === undefined) return undefined;
  const excede = (): Error => fallo('descuento-excede-tope', `El descuento supera el máximo permitido para su rol (${String(topeBp / 100).replace('.', ',')} %)`);
  if (d.tipo === 'porcentaje') {
    if (!Number.isInteger(d.bp) || d.bp < 1 || d.bp > 10_000) throw invalida('El porcentaje de descuento debe estar entre 0,01 y 100');
    if (d.bp > topeBp) throw excede();
    return { tipo: 'porcentaje', bp: d.bp, monto: Math.round((subtotal * d.bp) / 10_000) };
  }
  if (!Number.isSafeInteger(d.monto) || d.monto < 1) throw invalida('El descuento debe ser un monto mayor que cero');
  if (d.monto > subtotal) throw invalida('El descuento no puede ser mayor que la suma de los productos');
  if (d.monto * 10_000 > topeBp * subtotal) throw excede();
  return { tipo: 'monto', monto: d.monto };
}

function calcular(c: Contexto, p: PedidoCalculo): CalculoProforma {
  const mercado = mercadoDe(c, p.moneda, p.mercado);
  if (c.rol !== 'adm' && p.lineas.some((l) => l.precioUnitario !== undefined)) throw fallo('no-autorizado', 'Solo el administrador puede cambiar los precios de una cotización');
  if (!Array.isArray(p.lineas) || p.lineas.length < 1 || p.lineas.length > MAX_LINEAS) throw invalida(`La cotización debe tener entre 1 y ${String(MAX_LINEAS)} productos`);
  if (new Set(p.lineas.map((l) => l.productoId)).size !== p.lineas.length) throw invalida('Hay un producto repetido: junte las cantidades en una sola línea');
  const cot = p.moneda !== 'USD' && mercado.tieneTipoCambio ? (c.e.cotizaciones[mercado.id] ?? null) : null;
  let subtotal = 0;
  const lineas: LineaProforma[] = p.lineas.map((l) => {
    if (!Number.isInteger(l.cantidad) || l.cantidad < 1 || l.cantidad > MAX_CANTIDAD) throw invalida('La cantidad debe ser un número entero mayor que cero');
    const unidad = l.unidad?.trim() || 'Unidad';
    const prod = c.e.productos.get(l.productoId);
    if (prod === undefined) throw fallo('producto-inexistente', 'Uno de los productos ya no existe');
    if (!prod.activo) throw fallo('producto-inactivo', `El producto «${prod.nombre}» está desactivado`);
    // Como el servidor: cuenta lo que hay en todos los almacenes, aunque un conteo lo oculte en pantalla. Sin `stockTotal` no controla.
    const hay = Object.values(prod.existencias).reduce((a: number, x) => a + (x ?? 0), 0);
    if (prod.stockTotal !== undefined && l.cantidad > hay) throw fallo('sin-existencias', `No hay existencias suficientes de «${prod.nombre}» para cotizar esa cantidad`);
    const base = prod.precioUSD[mercado.id.toLowerCase()] ?? 0;
    const deVenta = p.moneda === 'USD' ? undefined : precioDeVentaMercado(base, mercado, cot, c.e.redondeo);
    const lista = deVenta === undefined ? (base > 0 ? base : null) : deVenta.tipo === 'precio' ? deVenta.centavos : null;
    if (l.precioUnitario !== undefined && (!Number.isSafeInteger(l.precioUnitario) || l.precioUnitario < 1)) throw invalida('El precio debe ser un monto mayor que cero');
    const precioUnitario = l.precioUnitario ?? lista;
    if (precioUnitario === null) throw fallo('sin-precio', `El producto «${prod.nombre}» no tiene precio en ${mercado.nombre}`);
    const total = precioUnitario * l.cantidad;
    subtotal += total;
    if (subtotal > IMPORTE_MAXIMO) throw invalida('El importe de la cotización es demasiado grande');
    return { productoId: l.productoId, codigo: prod.sku, nombre: prod.nombre, unidad, cantidad: l.cantidad, precioUnitario, ...(precioUnitario !== lista ? { precioLista: lista } : {}), total };
  });
  const descuento = descuentoDe(subtotal, p, tope(c));
  if (p.envio !== undefined && (!Number.isSafeInteger(p.envio) || p.envio < 0)) throw invalida('El monto de envío no es válido');
  const envio = p.envio === 0 ? undefined : p.envio;
  return {
    mercado: mercado.id, moneda: p.moneda,
    cotizacion: cot === null ? null : { par: cot.par, valor: cot.valor, fecha: cot.fecha, fuente: cot.fuente },
    lineas, subtotal,
    ...(descuento !== undefined ? { descuento } : {}),
    ...(envio !== undefined ? { envio } : {}),
    total: subtotal - (descuento?.monto ?? 0) + (envio ?? 0),
  };
}

function negocio(c: Contexto): Proforma['negocio'] {
  const n = c.e.configPos.negocio;
  return { nombre: n.nombre, ...(n.direccion !== undefined ? { direccion: n.direccion } : {}), ...(n.telefono !== undefined ? { telefono: n.telefono } : {}), ...(n.nit !== undefined ? { nit: n.nit } : {}) };
}

function emitir(c: Contexto, p: PedidoProforma): { proforma: Proforma; repetida: boolean } {
  const s = estadoProformaDoble(c.e);
  const huella = JSON.stringify([p, c.uid]);
  const previa = s.emitidas.get(p.requestId);
  if (previa !== undefined) {
    if (previa.huella !== huella) throw fallo('request-en-uso', 'Ya existe otra cotización con ese identificador; vuelva a empezar');
    return { proforma: previa.proforma, repetida: true };
  }
  const mercado = mercadoDe(c, p.moneda, p.mercado);
  const fecha = fechaEnZona(c.ahora, mercado.zonaHoraria ?? 'America/La_Paz');
  if (!Number.isInteger(p.validezDias) || p.validezDias < 1 || p.validezDias > MAX_VALIDEZ_DIAS) throw invalida(`La validez debe ser de 1 a ${String(MAX_VALIDEZ_DIAS)} días`);
  if (p.cliente.nombre.trim() === '') throw invalida('Nombre del cliente: complete este dato');
  if (p.ejecutivo.nombre.trim() === '') throw invalida('Nombre del ejecutivo comercial: complete este dato');
  if (p.entrega?.fecha !== undefined && (!esFechaCivil(p.entrega.fecha) || p.entrega.fecha < fecha)) throw invalida('La fecha de entrega no puede ser anterior a hoy');
  const cuenta = s.cuentas.find((x) => x.id === p.cuentaId && x.activa && (x.moneda === p.moneda || x.moneda === mercado.monedaVenta));
  if (cuenta === undefined) throw fallo('cuenta-inexistente', 'Elija una cuenta de cobro activa que sirva para esta cotización');
  const calculo = calcular(c, p);
  if (p.totalVisto !== calculo.total) throw fallo('importes-cambiaron', 'Los importes cambiaron desde que los vio. Revise el nuevo total y vuelva a emitir');
  const proforma: Proforma = {
    proformaId: p.requestId, tenantId: c.tenantId, numero: s.emitidas.size + 1, fecha, emitidaEnMs: c.ahora, ...calculo,
    validezDias: p.validezDias, validaHasta: sumarDias(fecha, p.validezDias),
    ...(p.entrega !== undefined ? { entrega: p.entrega } : {}),
    cliente: p.cliente, ejecutivo: p.ejecutivo, negocio: negocio(c),
    cuenta: { id: cuenta.id, titular: cuenta.titular, banco: cuenta.banco, numero: cuenta.numero, moneda: cuenta.moneda },
    emisor: { uid: c.uid, rol: c.rol },
  };
  s.emitidas.set(p.requestId, { proforma, huella });
  auditar(c, 'proformas.emitir', `proformas/${p.requestId}`);
  return { proforma, repetida: false };
}

const leer = (c: Contexto, proformaId: unknown): Proforma => {
  const p = estadoProformaDoble(c.e).emitidas.get(String(proformaId));
  if (p === undefined) throw fallo('proforma-inexistente', 'La cotización no existe');
  return p.proforma;
};

const normalizar = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function listar(c: Contexto, q: Obj): Obj {
  const { numero, cliente, desde, hasta, antesDe } = q as { numero?: number; cliente?: string; desde?: string; hasta?: string; antesDe?: number };
  if (desde !== undefined && hasta !== undefined && desde > hasta) throw invalida('La fecha inicial no puede ser posterior a la final');
  const limite = typeof q['limite'] === 'number' ? q['limite'] : LIMITE_LISTA;
  const busca = cliente === undefined ? '' : normalizar(cliente);
  const filas = [...estadoProformaDoble(c.e).emitidas.values()]
    .map((x) => x.proforma)
    .filter((p) => (numero === undefined || p.numero === numero) && (antesDe === undefined || p.numero < antesDe))
    .filter((p) => (desde === undefined || p.fecha >= desde) && (hasta === undefined || p.fecha <= hasta))
    .filter((p) => busca === '' || normalizar(p.cliente.nombre).includes(busca))
    .sort((a, b) => b.numero - a.numero);
  const pagina = filas.slice(0, limite);
  const ultima = pagina.at(-1);
  return {
    proformas: pagina.map((p) => ({ proformaId: p.proformaId, numero: p.numero, fecha: p.fecha, validaHasta: p.validaHasta, cliente: p.cliente.nombre, ejecutivo: p.ejecutivo.nombre, moneda: p.moneda, total: p.total })),
    ...(filas.length > limite && ultima !== undefined ? { siguiente: ultima.numero } : {}),
    recortado: false,
  };
}

function guardarCuentas(c: Contexto, entrada: unknown, version: unknown): Obj {
  exigirRol(c, ['adm']);
  if (!Array.isArray(entrada) || entrada.length > MAX_CUENTAS) throw invalida(`Se admiten hasta ${String(MAX_CUENTAS)} cuentas`);
  const cuentas = entrada as CuentaCobro[];
  cuentas.forEach((x, i) => {
    const n = `Cuenta ${String(i + 1)}`;
    if (!/^[A-Za-z0-9-]{1,40}$/.test(x.id)) throw invalida(`${n}: identificador inválido`);
    if (!MONEDAS_PROFORMA.includes(x.moneda)) throw invalida(`${n}: elija bolivianos, pesos argentinos o dólares`);
    for (const [valor, max] of [[x.titular, 120], [x.banco, 80], [x.numero, 40]] as const) {
      if (typeof valor !== 'string' || valor.trim() === '' || valor.length > max) throw invalida(`${n}: complete los datos`);
    }
    if (x.activa && !cuentaAdmitida(c, x.moneda)) throw fallo('moneda-no-ofrecida', 'El comercio no vende en esa moneda');
  });
  if (new Set(cuentas.map((x) => x.id)).size !== cuentas.length) throw invalida('Hay dos cuentas con el mismo identificador');
  const s = estadoProformaDoble(c.e);
  if (s.version !== version) throw fallo('cuentas-cambiaron', 'Otra persona cambió las cuentas de cobro. Cierre, revíselas y vuelva a intentar');
  s.cuentas = cuentas;
  s.version += 1;
  auditar(c, 'proformas.cuentas.guardar', 'proformas_config/cuentas');
  return { cuentas, version: s.version };
}

/** PDF mínimo de ejemplo (el servidor arma el real). */
const pdfDe = (p: Proforma): Obj => ({ pdfBase64: btoa(`%PDF-1.4\n% cotizacion de ejemplo ${String(p.numero)}\n%%EOF`), nombre: `cotizacion-${String(p.numero)}.pdf` });

export const accionesProforma: Readonly<Record<string, (c: Contexto, d: Obj) => unknown>> = {
  'proformas.leerOpciones': (c) => ({
    variantes: variantes(c),
    cuentas: estadoProformaDoble(c.e).cuentas.filter((x) => x.activa && cuentaAdmitida(c, x.moneda)),
    topeDescuentoBp: tope(c),
    negocio: negocio(c),
  }),
  'proformas.calcular': (c, d) => calcular(c, d as unknown as PedidoCalculo),
  'proformas.emitir': (c, d) => emitir(c, d as unknown as PedidoProforma),
  'proformas.listar': listar,
  'proformas.leer': (c, d) => ({ proforma: leer(c, d['proformaId']) }),
  'proformas.pdf': (c, d) => pdfDe(leer(c, d['proformaId'])),
  'proformas.leerCuentas': (c) => ({ cuentas: estadoProformaDoble(c.e).cuentas, version: estadoProformaDoble(c.e).version }),
  'proformas.guardarCuentas': (c, d) => guardarCuentas(c, d['cuentas'], d['version']),
};
