export interface Contexto { proyecto: string; numero: string; sitios?: { panel?: string; sitio?: string }; sujeto?: string; extra?: string[] }
export interface Bucket { nombre?: string; ubicacion: string; ubla: boolean; pap: string; versionado: boolean; iam: Set<string> }
export interface Estado {
  errores: string[];
  ctx?: Contexto;
  facturacion?: boolean;
  apis?: Set<string>;
  iamProyecto?: Set<string>;
  rolesPropios?: Map<string, Set<string>>;
  cuentas?: Map<string, { deshabilitada: boolean }>;
  iamCuentas?: Map<string, Set<string>>;
  secretos?: Map<string, { ubicacion: string; iam: Set<string> }>;
  buckets?: Map<string, Bucket>;
  run?: Map<string, Set<string>>;
  hosting?: Map<string, { id?: string; versiones: boolean }>;
  auth?: { dominios: Set<string>; correo: boolean; proveedores: Set<string> };
  appCheck?: { apps: number; conRecaptcha: number; exigencia: Map<string, string> };
  firestore?: { existe: boolean; ubicacion?: string; tipo?: string };
  artefactos?: { existe: boolean; limpieza: boolean };
  wif?: Map<string, { pool: string; condicion: string; mapeo: string }>;
  scheduler?: Map<string, TareaScheduler>;
}
export interface TareaScheduler { horario: string; zona: string; estado: string; metodo: string; uri: string; audiencia: string; cuenta: string; plazo: string; reintentos: string }
export const CAMPOS_SCHEDULER: string[];
export type Fase = 'antes-del-primer-tag' | 'publicada';
export interface Diferencia { categoria: string; clave: string; tipo: 'falta' | 'sobra' | 'distinto' | 'regla'; detalle?: string; noBloquea?: boolean; porque?: string; bloquea?: boolean }
export interface ListaDestino { requeridas: string[]; opcionales: string[]; prohibidas: { nombre: string; valor?: string }[] }
type ListaPorDestino = { variables: ListaDestino; secretos: ListaDestino };
export type ListaDocumento = { repositorio: ListaPorDestino; production: ListaPorDestino; 'produccion-sitio': ListaPorDestino } & Record<string, ListaPorDestino>;
export interface DestinoGithub { variables: Map<string, string>; secretos: Set<string> }
export interface EstadoGithub { repositorio: DestinoGithub; production: DestinoGithub; 'produccion-sitio': DestinoGithub; staging: DestinoGithub; publicada: boolean; sujeto?: string; idsRepo?: string[] }
export const REGION: string;
export const ID_PROYECTO: RegExp;
export const CUENTA_REAL_PROD: Record<string, string>;
export const PERMISOS_EXTRA_ROL_DESPLIEGUE: string[];
export const ROL_DESPLIEGUE: string;
export const EXPLICADAS: { categoria: string; clave: RegExp; porque: string; cuando?: (prod: Estado) => boolean }[];
export function miembroLogico(miembro: string, ctx: Contexto): string;
export function cuentaLogica(correo: string, ctx: Contexto): string;
export function miembroReal(logico: string, ctx: Contexto): string | undefined;
export function rolLogico(rol: string): string;
export function bucketLogico(nombre: string, ctx: Contexto): string;
export function sitioLogico(id: string, tipo: string, ctx: { sitios: { panel?: string; sitio?: string } }): string;
export function dominioLogico(dominio: string, ctx: { proyecto: string; sitios: { panel?: string; sitio?: string } }): string;
export function sanearError(texto: string, ...contextos: (Partial<Contexto> & { extra?: string[] } | undefined)[]): string;
export const PERMISOS_FIJOS_ROL_DESPLIEGUE: string[];
export function sanear(texto: string, ...contextos: (Partial<Contexto> | undefined)[]): string;
export function leerListaDocumento(texto: string): ListaDocumento;
export function cargarListaDocumento(ruta?: string | URL): ListaDocumento;
export function leerGithub(repo: string, ejecutar?: (args: string[]) => string): EstadoGithub;
export function diferenciasParidad(stg: Estado, prod: Estado, o: { fase: Fase }): Diferencia[];
export function reglasProduccion(prod: Estado, o: { fase: Fase; sitiosProd?: { panel?: string; sitio?: string } }): Diferencia[];
export function reglasGithub(gh: EstadoGithub, lista: ListaDocumento, o: { proyectoProd: string }): Diferencia[];
export function clasificar(d: Diferencia[], prod: Estado): (Diferencia & { bloquea: boolean })[];
export function leerEstado(o: { proyecto: string; sitios?: { panel?: string; sitio?: string }; token?: string; cliente?: unknown }): Promise<Estado>;
export function tokenGcp(): string;
export function repoPorDefecto(): string | undefined;
