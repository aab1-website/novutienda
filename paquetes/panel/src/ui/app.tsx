import type { JSX } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ClienteApi } from '../api/cliente.js';
import type { AlmacenSubidas } from '../subidas/almacen.js';
import type { ServicioMarca } from '../util/marca.js';
import type { Sesion, UsuarioSesion } from '../sesion/sesion.js';
import { ITEMS_MENU, menuPara, parsearRuta, puedeVer, rutaPorOmision, type ModulosActivos } from '../util/menu.js';
import { BotonAyuda } from './ayuda.js';
import { ProveedorAvisos } from './avisos.js';
import { Cargando, Vacio } from './comun.js';
import { CtxApp, useApp } from './contexto.js';
import { ProveedorGuardia } from './guardia.js';
import { CabeceraLateral } from './menu-lateral.js';
import { Login } from './login.js';
import { PantallaAprobaciones } from '../pantallas/pos/aprobaciones.js';
import { PantallaCatalogo } from '../pantallas/consola/catalogo.js';
import { PantallaConfiguracion } from '../pantallas/configuracion.js';
import { PantallaInicio, type BloqueInicio } from '../pantallas/inicio.js';
import { InicioPos } from '../pantallas/pos/inicio-pos.js';
import { TiposCaja } from '../pantallas/pos/tipos-caja.js';
import { InicioInventarios } from '../pantallas/inventarios/inicio-inventarios.js';
import { PantallaRegistroSistema } from '../pantallas/registro-sistema.js';
import { PantallaReportes, type ReporteDef } from '../pantallas/reportes.js';
import { REPORTES_INVENTARIO } from '../pantallas/inventarios/reportes-inventario.js';
import { REPORTES_POS } from '../pantallas/pos/reportes-pos.js';
import { PantallaInventario } from '../pantallas/inventarios/inventario.js';
import { PantallaManual } from '../pantallas/manual/manual.js';
import { PantallaRespaldo } from '../pantallas/respaldo/respaldo.js';
import { PantallaMermas } from '../pantallas/inventarios/mermas.js';
import { PestanaCuentasCobro } from '../pantallas/proformas/cuentas.js';
import { PantallaProformas } from '../pantallas/proformas/proformas.js';
import { PantallaRecibos } from '../pantallas/recibos/recibos.js';
import { PestanaPlantillaRecibo } from '../pantallas/recibos/plantilla.js';
import { PantallaSupervision } from '../pantallas/pos/supervision.js';
import { PantallaTipoCambio } from '../pantallas/tipo-cambio.js';
import { PantallaUsuarios } from '../pantallas/usuarios.js';
import { PantallaVenta } from '../pantallas/pos/venta.js';
import { restablecerRedondeo } from '../util/precio.js';
import { restablecerZonaSesion } from '../util/rango.js';

const NOMBRE_APP = 'Panel de gestión';
const ROL_TEXTO = { caj: 'Vendedor', sup: 'Supervisor', adm: 'Administrador' } as const;

function useHash(): string {
  const [h, setH] = useState(window.location.hash);
  useEffect(() => {
    const f = (): void => setH(window.location.hash);
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return h;
}

const existe_ = (seccion: string): boolean => seccion === '' || ITEMS_MENU.some((i) => i.id === seccion);

function useUsuario(sesion: Sesion): UsuarioSesion | null {
  const [u, setU] = useState<UsuarioSesion | null>(sesion.actual());
  useEffect(() => sesion.alCambiar(setU), [sesion]);
  return u;
}

type CausaFallo = 'sesion' | 'negocio' | 'conexion';
type CargaModulos =
  | { readonly estado: 'cargando' }
  | { readonly estado: 'error'; readonly causa: CausaFallo }
  | { readonly estado: 'lista'; readonly modulos: readonly string[] };

export const TEXTO_FALLO_MODULOS: Record<CausaFallo, string> = {
  sesion: 'Su sesión aún no tiene los permisos de su negocio. Pulse «Reintentar»; si sigue igual, salga e ingrese de nuevo o pida a su administrador que revise su invitación.',
  negocio: 'Este negocio no está habilitado en el panel. Comuníquese con su administrador.',
  conexion: 'No se pudieron cargar los módulos de su negocio. Revise su conexión y pulse «Reintentar».',
};

function causaDe(e: unknown): CausaFallo {
  const o = (typeof e === 'object' && e !== null ? e : {}) as { codigoHttps?: unknown; detalle?: { codigo?: unknown } };
  if (o.detalle?.codigo === 'modulo-apagado') return 'negocio';
  return o.codigoHttps === 'unauthenticated' || o.codigoHttps === 'permission-denied' ? 'sesion' : 'conexion';
}

/**
 * Módulos encendidos del negocio. Falla cerrado: mientras carga o si falla, no hay módulos (solo pantallas de Central).
 * Se vuelve a pedir cuando cambia la cuenta, el negocio o el rol (la activación de una invitación cambia el token después del
 * primer aviso). Si el servidor rechaza por permisos (el token aún no trae el rol), se renueva el token y se reintenta UNA vez.
 */
function useModulosActivos(api: ClienteApi, sesion: Sesion, uid: string | undefined, tenantId: string | undefined, rol: string | undefined): [CargaModulos, () => void] {
  const [carga, setCarga] = useState<CargaModulos>({ estado: 'cargando' });
  const [intento, setIntento] = useState(0);
  useEffect(() => {
    setCarga({ estado: 'cargando' });
    if (uid === undefined) return undefined;
    let vigente = true;
    const pedir = (): Promise<readonly string[]> => api.llamar('modulosActivos', {});
    pedir()
      .catch(async (e: unknown) => {
        if (causaDe(e) !== 'sesion') throw e;
        await sesion.renovar();
        return pedir();
      })
      .then(
        (modulos) => vigente && setCarga({ estado: 'lista', modulos }),
        (e: unknown) => vigente && setCarga({ estado: 'error', causa: causaDe(e) }),
      );
    return () => {
      vigente = false;
    };
  }, [api, sesion, uid, tenantId, rol, intento]);
  return [carga, useCallback(() => setIntento((n) => n + 1), [])];
}

/**
 * Nombre del comercio para la barra superior: el de los datos de la caja (el que sale en los recibos) si el módulo pos
 * está encendido; si no se conoce, `undefined` (la barra muestra el nombre del panel). Nunca el identificador del tenant.
 */
function useNombreComercio(api: ClienteApi, usuario: UsuarioSesion | null, conPos: boolean): string | undefined {
  const [nombre, setNombre] = useState<string | undefined>(undefined);
  const uid = usuario?.uid;
  const tenantId = usuario?.tenantId;
  useEffect(() => {
    setNombre(undefined);
    if (uid === undefined || !conPos) return undefined;
    let vigente = true;
    api.llamar('leerConfigPos', {}).then(
      (c) => {
        const n = c.negocio.nombre.trim();
        // «Mi negocio» es el valor de fábrica de una caja sin configurar: no es el nombre del comercio.
        if (vigente && n !== '' && n !== 'Mi negocio') setNombre(n.slice(0, 60));
      },
      () => undefined,
    );
    return () => {
      vigente = false;
    };
  }, [api, uid, tenantId, conPos]);
  return nombre;
}

type Tema = 'auto' | 'claro' | 'oscuro';

function useTema(): [Tema, () => void] {
  const [tema, setTema] = useState<Tema>(() => {
    const g = localStorage.getItem('panel.tema');
    return g === 'claro' || g === 'oscuro' ? g : 'auto';
  });
  useEffect(() => {
    if (tema === 'auto') document.documentElement.removeAttribute('data-tema');
    else document.documentElement.setAttribute('data-tema', tema);
    if (tema === 'auto') localStorage.removeItem('panel.tema');
    else localStorage.setItem('panel.tema', tema);
  }, [tema]);
  const alternar = (): void => setTema((t) => (t === 'auto' ? 'oscuro' : t === 'oscuro' ? 'claro' : 'auto'));
  return [tema, alternar];
}

/** Pestañas de módulo en Configuración: la plantilla del recibo (recibos), los tipos de ingreso y egreso de la caja (pos) y las cuentas de cobro (proformas) se pasan solo si su módulo está encendido (mismo criterio que el menú). */
function ConfiguracionConModulos({ sub }: { sub: string }): JSX.Element {
  const { puedeVer } = useApp();
  return (
    <PantallaConfiguracion
      sub={sub}
      {...(puedeVer('recibos') ? { plantillaRecibo: PestanaPlantillaRecibo } : {})}
      {...(puedeVer('venta') ? { tiposCaja: TiposCaja } : {})}
      {...(puedeVer('proformas') ? { cuentasCobro: PestanaCuentasCobro } : {})}
    />
  );
}

/**
 * Bloques de tarjetas de los módulos en el Tablero de inicio (PR-5): cada módulo aporta su componente con `{ periodo }`.
 * Se montan solo si el rol ve su pantalla y el módulo está encendido (lo decide `PantallaInicio`).
 */
export const BLOQUES_INICIO: readonly BloqueInicio[] = [
  { id: 'pos', pantalla: 'venta', Componente: InicioPos },
  { id: 'inventarios', pantalla: 'inventario', Componente: InicioInventarios },
];

/**
 * Reportes que aportan los módulos a la página Reportes (PR-7). Cada uno se muestra solo si el rol ve su pantalla y el módulo
 * está encendido (lo decide `PantallaReportes`). Un módulo que no está aquí no aparece en Reportes.
 */
// Todo reporte de pos exige además la pantalla Supervisión, que solo existe con pos encendido: «Margen y utilidad» usa la
// pantalla Configuración (solo adm), que es de Central y no se apaga.
export const REPORTES_MODULOS: readonly ReporteDef[] = [...REPORTES_POS.map((r) => ({ ...r, tambien: 'supervision' })), ...REPORTES_INVENTARIO];

/** Mapa id de pantalla del registro → componente (L2-4); una prueba exige que sus claves sean las del registro. */
export const COMPONENTES_PANTALLA: Readonly<Record<string, (p: { sub: string }) => JSX.Element>> = {
  inicio: ({ sub }) => <PantallaInicio sub={sub} bloques={BLOQUES_INICIO} />,
  registro: ({ sub }) => <PantallaRegistroSistema sub={sub} />,
  reportes: ({ sub }) => <PantallaReportes sub={sub} reportes={REPORTES_MODULOS} />,
  venta: ({ sub }) => <PantallaVenta sub={sub} />,
  recibos: () => <PantallaRecibos />,
  proformas: ({ sub }) => <PantallaProformas sub={sub} />,
  inventario: ({ sub }) => <PantallaInventario sub={sub} />,
  mermas: () => <PantallaMermas />,
  aprobaciones: ({ sub }) => <PantallaAprobaciones sub={sub} />,
  supervision: ({ sub }) => <PantallaSupervision sub={sub} />,
  catalogo: ({ sub }) => <PantallaCatalogo sub={sub} />,
  usuarios: () => <PantallaUsuarios />,
  tipoCambio: () => <PantallaTipoCambio />,
  configuracion: ({ sub }) => <ConfiguracionConModulos sub={sub} />,
  manual: ({ sub }) => <PantallaManual sub={sub} />,
  respaldo: () => <PantallaRespaldo />,
};

function Pantalla({ seccion, sub }: { seccion: string; sub: string }): JSX.Element {
  const Componente = COMPONENTES_PANTALLA[seccion];
  return Componente === undefined ? <Cargando /> : <Componente sub={sub} />;
}

export function App(p: { sesion: Sesion; api: ClienteApi; almacen: AlmacenSubidas; marca?: ServicioMarca | undefined }): JSX.Element {
  const usuario = useUsuario(p.sesion);
  return (
    <ProveedorAvisos reiniciarCon={usuario?.uid}>
      <AppInterna {...p} usuario={usuario} />
    </ProveedorAvisos>
  );
}

function AppInterna({ sesion, api, almacen, marca, usuario }: { sesion: Sesion; api: ClienteApi; almacen: AlmacenSubidas; marca?: ServicioMarca | undefined; usuario: UsuarioSesion | null }): JSX.Element {
  const [vencida, setVencida] = useState(false);
  const rutaGuardada = useRef('');
  const yaVencida = useRef(false);
  const hash = useHash();
  const [tema, alternarTema] = useTema();
  const ruta = parsearRuta(hash);
  // G-15: el servidor dijo «unauthenticated» y el token no se pudo renovar (ver hooks.ts). Se guarda la ruta, se cierra la sesión y el ingreso explica por qué; al
  // entrar de nuevo, la ruta sigue en la barra de direcciones y se vuelve a ella.
  const sesionVencida = useCallback(() => {
    if (yaVencida.current) return;
    yaVencida.current = true;
    rutaGuardada.current = window.location.hash;
    setVencida(true);
    void sesion.cerrar();
  }, [sesion]);

  useEffect(() => {
    if (usuario === null) return;
    const guardada = rutaGuardada.current;
    rutaGuardada.current = '';
    yaVencida.current = false;
    setVencida(false);
    if (guardada !== '' && window.location.hash !== guardada) window.location.hash = guardada;
  }, [usuario]);

  // Al cerrar la sesión (o vencerse) no quedan reglas de redondeo ni zona horaria de ese comercio para quien entre después.
  const sinSesion = usuario === null;
  useEffect(() => {
    if (!sinSesion) return;
    restablecerRedondeo();
    restablecerZonaSesion();
  }, [sinSesion]);

  const [carga, reintentarModulos] = useModulosActivos(api, sesion, usuario?.uid, usuario?.tenantId, usuario?.rol);
  const nombreComercio = useNombreComercio(api, usuario, carga.estado === 'lista' && carga.modulos.includes('pos'));
  const modulos: ModulosActivos = carga.estado === 'lista' ? carga.modulos : null;
  const rol = usuario?.rol;
  const contexto = useMemo(
    () =>
      usuario === null
        ? null
        : { api, almacen, usuario, cerrarSesion: () => void sesion.cerrar(), sesionVencida, renovarSesion: () => sesion.renovar(), puedeVer: (seccion: string) => puedeVer(usuario.rol, seccion, modulos) },
    [api, almacen, usuario, sesion, sesionVencida, modulos],
  );

  // La redirección inicial solo aplica si la ruta REAL está vacía: `ruta` sale del estado `hash`, que va un evento detrás de la barra de
  // direcciones, así que un clic del usuario ya hecho pero aún no reflejado no debe pisarse.
  const redirigidoA = useRef('');
  useEffect(() => {
    if (rol === undefined || carga.estado === 'cargando' || ruta.seccion !== '') return;
    if (parsearRuta(window.location.hash).seccion !== '') return;
    const inicio = rutaPorOmision(rol, modulos);
    if (inicio === null) return;
    redirigidoA.current = inicio;
    window.location.hash = inicio;
  }, [rol, carga.estado, modulos, ruta.seccion]);

  const tituloPantalla = usuario === null ? undefined : menuPara(usuario.rol, modulos).find((i) => i.id === ruta.seccion)?.titulo;
  useEffect(() => {
    document.title =
      usuario === null ? `Ingreso · ${NOMBRE_APP}` : `${tituloPantalla === undefined ? '' : `${tituloPantalla} · `}${NOMBRE_APP}`;
  }, [usuario, tituloPantalla]);

  const principalListo = usuario !== null && existe_(ruta.seccion) && !(carga.estado === 'cargando' && !puedeVer(usuario.rol, ruta.seccion, modulos));
  // Al cambiar de pantalla el foco pasa al encabezado principal (G-12): quien usa lector de pantalla o teclado se entera del cambio.
  useEffect(() => {
    if (!principalListo) return;
    const main = document.getElementById('contenido');
    // Si la pantalla ya puso el foco en su contenido (el Manual abierto en la sección de una pestaña), se respeta.
    const activo = document.activeElement;
    if (main !== null && activo !== null && activo !== main && main.contains(activo)) return;
    const titulo = main?.querySelector<HTMLElement>('h1') ?? main;
    if (titulo === null || titulo === undefined) return;
    if (titulo !== main) titulo.tabIndex = -1;
    titulo.focus({ preventScroll: false });
  }, [principalListo, ruta.seccion]);

  // D9: un ingreso con contraseña deja una entrada en la auditoría (sin IP). Si falla, el ingreso sigue igual.
  if (usuario === null || contexto === null) return <Login sesion={sesion} nombre={NOMBRE_APP} marca={marca} motivo={vencida ? 'vencida' : undefined} alIngresar={() => void api.llamar('registrarInicioSesion', {}).catch(() => undefined)} />;

  const menu = menuPara(usuario.rol, modulos);
  const existe = ruta.seccion === '' || ITEMS_MENU.some((i) => i.id === ruta.seccion);
  const permitida = ruta.seccion === '' || puedeVer(usuario.rol, ruta.seccion, modulos);
  // Una pantalla de módulo espera a saber qué módulos hay encendidos (sin parpadeo de «no tiene acceso»).
  const esperando = carga.estado === 'cargando' && existe && !permitida;
  const textoTema = tema === 'auto' ? 'Tema: automático' : tema === 'claro' ? 'Tema: claro' : 'Tema: oscuro';

  return (
    <CtxApp.Provider value={contexto}>
      <ProveedorGuardia>
      <a class="salto" href="#contenido" onClick={(e) => { e.preventDefault(); document.getElementById('contenido')?.focus(); }}>
        Saltar al contenido
      </a>
      <CabeceraLateral
        usuario={usuario}
        cargo={ROL_TEXTO[usuario.rol]}
        nombre={nombreComercio ?? NOMBRE_APP}
        cargando={carga.estado === 'cargando'}
        menu={menu}
        seccion={ruta.seccion}
        hash={hash}
        redirigidoA={redirigidoA}
        textoTema={textoTema}
        alternarTema={alternarTema}
        cerrarSesion={contexto.cerrarSesion}
      />
      <main id="contenido" tabIndex={-1} class="contenedor principal">
        {!existe ? (
          <Vacio titulo="Esta página no existe" detalle="Elija una opción del menú." />
        ) : esperando ? (
          <Cargando />
        ) : permitida ? (
          <>
            <div class="barra-ayuda">
              <BotonAyuda key={`${ruta.seccion}/${ruta.sub}`} pantalla={ruta.seccion} sub={ruta.sub} />
            </div>
            <Pantalla seccion={ruta.seccion} sub={ruta.sub} />
          </>
        ) : (
          <>
            <Vacio titulo="No tiene acceso a esta página" detalle={carga.estado === 'error' ? TEXTO_FALLO_MODULOS[carga.causa] : 'Elija una opción de su menú.'} />
            {carga.estado === 'error' && carga.causa !== 'negocio' && (
              <p>
                <button type="button" class="boton" onClick={reintentarModulos}>
                  Reintentar
                </button>
              </p>
            )}
          </>
        )}
      </main>
      </ProveedorGuardia>
    </CtxApp.Provider>
  );
}
