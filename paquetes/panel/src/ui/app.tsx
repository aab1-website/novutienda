import type { JSX } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ClienteApi } from '../api/cliente.js';
import type { AlmacenSubidas } from '../subidas/almacen.js';
import type { Sesion, UsuarioSesion } from '../sesion/sesion.js';
import { ITEMS_MENU, menuPara, parsearRuta, puedeVer, rutaPorOmision, type ModulosActivos } from '../util/menu.js';
import { BotonAyuda } from './ayuda.js';
import { ProveedorAvisos } from './avisos.js';
import { Cargando, Vacio } from './comun.js';
import { CtxApp, useApp } from './contexto.js';
import { ProveedorGuardia, useGuardia } from './guardia.js';
import { useOrden } from './reordenar.js';
import { Login } from './login.js';
import { PantallaAprobaciones } from '../pantallas/pos/aprobaciones.js';
import { PantallaCatalogo } from '../pantallas/consola/catalogo.js';
import { PantallaConfiguracion } from '../pantallas/configuracion.js';
import { PantallaInicio } from '../pantallas/inicio.js';
import { PantallaRegistroSistema } from '../pantallas/registro-sistema.js';
import { PantallaReportes } from '../pantallas/reportes.js';
import { PantallaInventario } from '../pantallas/inventarios/inventario.js';
import { PantallaManual } from '../pantallas/manual/manual.js';
import { PantallaMermas } from '../pantallas/inventarios/mermas.js';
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

type CargaModulos = { readonly estado: 'cargando' | 'error' } | { readonly estado: 'lista'; readonly modulos: readonly string[] };

/** Módulos encendidos del negocio. Falla cerrado: mientras carga o si falla, no hay módulos (solo pantallas de Central). */
function useModulosActivos(api: ClienteApi, uid: string | undefined): CargaModulos {
  const [carga, setCarga] = useState<CargaModulos>({ estado: 'cargando' });
  useEffect(() => {
    setCarga({ estado: 'cargando' });
    if (uid === undefined) return undefined;
    let vigente = true;
    api.llamar('modulosActivos', {}).then(
      (modulos) => vigente && setCarga({ estado: 'lista', modulos }),
      () => vigente && setCarga({ estado: 'error' }),
    );
    return () => {
      vigente = false;
    };
  }, [api, uid]);
  return carga;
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

/** La pestaña de la plantilla del recibo es del módulo recibos: se pasa solo si está encendido (mismo criterio que el menú). */
function ConfiguracionConRecibos({ sub }: { sub: string }): JSX.Element {
  const { puedeVer } = useApp();
  return <PantallaConfiguracion sub={sub} {...(puedeVer('recibos') ? { plantillaRecibo: PestanaPlantillaRecibo } : {})} />;
}

/** Mapa id de pantalla del registro → componente (L2-4); una prueba exige que sus claves sean las del registro. */
export const COMPONENTES_PANTALLA: Readonly<Record<string, (p: { sub: string }) => JSX.Element>> = {
  inicio: ({ sub }) => <PantallaInicio sub={sub} />,
  registro: ({ sub }) => <PantallaRegistroSistema sub={sub} />,
  reportes: ({ sub }) => <PantallaReportes sub={sub} />,
  venta: ({ sub }) => <PantallaVenta sub={sub} />,
  recibos: () => <PantallaRecibos />,
  inventario: ({ sub }) => <PantallaInventario sub={sub} />,
  mermas: () => <PantallaMermas />,
  aprobaciones: ({ sub }) => <PantallaAprobaciones sub={sub} />,
  supervision: ({ sub }) => <PantallaSupervision sub={sub} />,
  catalogo: ({ sub }) => <PantallaCatalogo sub={sub} />,
  usuarios: () => <PantallaUsuarios />,
  tipoCambio: () => <PantallaTipoCambio />,
  configuracion: ({ sub }) => <ConfiguracionConRecibos sub={sub} />,
  manual: ({ sub }) => <PantallaManual sub={sub} />,
};

function Pantalla({ seccion, sub }: { seccion: string; sub: string }): JSX.Element {
  const Componente = COMPONENTES_PANTALLA[seccion];
  return Componente === undefined ? <Cargando /> : <Componente sub={sub} />;
}

export function App(p: { sesion: Sesion; api: ClienteApi; almacen: AlmacenSubidas }): JSX.Element {
  const usuario = useUsuario(p.sesion);
  return (
    <ProveedorAvisos reiniciarCon={usuario?.uid}>
      <AppInterna {...p} usuario={usuario} />
    </ProveedorAvisos>
  );
}

function AppInterna({ sesion, api, almacen, usuario }: { sesion: Sesion; api: ClienteApi; almacen: AlmacenSubidas; usuario: UsuarioSesion | null }): JSX.Element {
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

  const carga = useModulosActivos(api, usuario?.uid);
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
    const titulo = main?.querySelector<HTMLElement>('h1') ?? main;
    if (titulo === null || titulo === undefined) return;
    if (titulo !== main) titulo.tabIndex = -1;
    titulo.focus({ preventScroll: false });
  }, [principalListo, ruta.seccion]);

  // D9: un ingreso con contraseña deja una entrada en la auditoría (sin IP). Si falla, el ingreso sigue igual.
  if (usuario === null || contexto === null) return <Login sesion={sesion} nombre={NOMBRE_APP} motivo={vencida ? 'vencida' : undefined} alIngresar={() => void api.llamar('registrarInicioSesion', {}).catch(() => undefined)} />;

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
      <Cabecera
        usuario={usuario}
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
          <Vacio titulo="No tiene acceso a esta página" detalle={carga.estado === 'error' ? 'No se pudieron cargar los módulos de su negocio. Recargue la página.' : 'Elija una opción de su menú.'} />
        )}
      </main>
      </ProveedorGuardia>
    </CtxApp.Provider>
  );
}

interface PropsCabecera {
  readonly usuario: UsuarioSesion;
  readonly cargando: boolean;
  readonly menu: readonly { id: string; titulo: string }[];
  readonly seccion: string;
  readonly hash: string;
  /** Ruta a la que llevó la redirección inicial: llegar a ella no es navegar, no cierra el menú. */
  readonly redirigidoA: { current: string };
  readonly textoTema: string;
  readonly alternarTema: () => void;
  readonly cerrarSesion: () => void;
}

/**
 * Cabecera. Desde 1024 px se ve completa; por debajo queda una sola fila (botón de hamburguesa «Menú» a la izquierda y la marca)
 * y el resto (navegación, tema, usuario, salir) se pliega en un panel vertical pegado al borde izquierdo. El botón lleva
 * `aria-expanded` y `aria-controls`; Esc, tocar fuera y el mismo botón cierran y devuelven el foco al botón; al abrir, el
 * foco pasa al primer enlace; navegar cierra el panel. El panel queda bajo los diálogos y los avisos (capas.css).
 */
function Cabecera(p: PropsCabecera): JSX.Element {
  const [abierto, setAbierto] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const { confirmarSalida } = useGuardia();
  // D12: las pestañas del menú se reordenan arrastrando (o con Alt+Mayús+flechas); el orden queda en el navegador (D10).
  const orden = useOrden('menu', p.menu.map((i) => i.id));
  const menu = orden.orden.flatMap((id) => p.menu.filter((i) => i.id === id));
  const [arrastrando, setArrastrando] = useState<number | null>(null);
  const [avisoOrden, setAvisoOrden] = useState('');
  const moverPestana = (desde: number, hasta: number): void => {
    if (hasta < 0 || hasta >= menu.length) return;
    orden.mover(desde, hasta);
    setAvisoOrden(`${menu[desde]?.titulo ?? ''}: lugar ${hasta + 1} de ${menu.length} en el menú.`);
    // El enlace movido conserva el foco.
    const id = menu[desde]?.id;
    setTimeout(() => panel.current?.querySelector<HTMLElement>(`a[href="#/${id ?? ''}"]`)?.focus(), 0);
  };

  // Navegar (cualquier cambio de ruta) cierra el menú.
  useEffect(() => {
    if (p.redirigidoA.current !== '' && p.hash === p.redirigidoA.current) {
      p.redirigidoA.current = '';
      return;
    }
    setAbierto(false);
  }, [p.hash]);
  useEffect(() => {
    if (!abierto) return undefined;
    panel.current?.querySelector<HTMLElement>('a[href]')?.focus();
    const alTeclear = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setAbierto(false);
      boton.current?.focus();
    };
    const alClicFuera = (e: MouseEvent): void => {
      if (e.target instanceof Node && !panel.current?.contains(e.target) && !boton.current?.contains(e.target)) setAbierto(false);
    };
    // Al pasar a pantalla ancha el menú ya es la barra de siempre: se cierra y se sueltan los oyentes.
    const ancho = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1024px)') : null;
    const alCambiarAncho = (): void => {
      if (ancho?.matches === true) setAbierto(false);
    };
    ancho?.addEventListener('change', alCambiarAncho);
    document.addEventListener('keydown', alTeclear);
    document.addEventListener('click', alClicFuera);
    return () => {
      ancho?.removeEventListener('change', alCambiarAncho);
      document.removeEventListener('keydown', alTeclear);
      document.removeEventListener('click', alClicFuera);
    };
  }, [abierto]);

  return (
    <header class="cabecera">
      <div class="cabecera-interior">
        <button
          ref={boton}
          type="button"
          class="boton boton-secundario boton-chico boton-menu"
          aria-label="Menú"
          aria-expanded={abierto}
          aria-controls="cabecera-panel"
          onClick={() => setAbierto((a) => !a)}
        >
          <span class="hamburguesa" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </button>
        <span class="marca-nombre">{NOMBRE_APP}</span>
        <div id="cabecera-panel" ref={panel} class={abierto ? 'cabecera-panel abierto' : 'cabecera-panel'}>
          {p.cargando ? (
            <span class="menu" />
          ) : (
            <nav aria-label="Menú principal" aria-describedby="ayuda-orden-menu" class="menu">
              {menu.map((i, n) => (
                <a
                  key={i.id}
                  href={`#/${i.id}`}
                  aria-current={p.seccion === i.id ? 'page' : undefined}
                  draggable
                  title="Arrastre para cambiar el orden del menú (o Alt+Mayús+flechas)"
                  class={arrastrando === n ? 'arrastrando' : undefined}
                  onDragStart={(e) => {
                    setArrastrando(n);
                    e.dataTransfer?.setData('text/plain', i.id);
                  }}
                  onDragEnd={() => setArrastrando(null)}
                  onDragOver={(e) => {
                    if (arrastrando !== null) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (arrastrando !== null) moverPestana(arrastrando, n);
                    setArrastrando(null);
                  }}
                  onKeyDown={(e) => {
                    if (!e.altKey || !e.shiftKey) return;
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      moverPestana(n, n - 1);
                    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      moverPestana(n, n + 1);
                    }
                  }}
                >
                  {i.titulo}
                </a>
              ))}
            </nav>
          )}
          <div class="controles">
            <span id="ayuda-orden-menu" class="solo-lectores">Para cambiar el orden del menú, arrastre una pestaña o use Alt+Mayús+flechas sobre ella.</span>
            <span class="solo-lectores" aria-live="polite">{avisoOrden}</span>
            {orden.propio && (
              <button type="button" class="boton boton-secundario boton-chico" onClick={() => { orden.restablecer(); setAvisoOrden('Orden del menú restablecido.'); setTimeout(() => panel.current?.querySelector<HTMLElement>('nav a[href]')?.focus(), 0); }}>
                Restablecer menú
              </button>
            )}
            <button type="button" class="boton boton-secundario boton-chico" onClick={p.alternarTema}>
              {p.textoTema}
            </button>
            <span class="texto-suave usuario-actual">
              {p.usuario.correo} · {ROL_TEXTO[p.usuario.rol]}
            </span>
            <button type="button" class="boton boton-secundario boton-chico" onClick={() => confirmarSalida(p.cerrarSesion)}>
              Salir
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
