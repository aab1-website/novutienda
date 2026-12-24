import { SesionDoble } from '../sesion/doble.js';
import { AlmacenSubidasDoble } from '../subidas/almacen.js';
import { montar } from '../montar.js';
import { conCorreoDeInvitacion } from '../api/invitaciones.js';
import { ClienteDoble } from './doble.js';
import { sembrarEjemplos } from './estado.js';

// Arranque del modo `humo` (pruebas de navegador): dobles en memoria, sin Firebase. Solo entra al HTML en ese modo.
const sesion = new SesionDoble();
const doble = new ClienteDoble({ usuario: () => sesion.actual() ?? { uid: 'anonimo', rol: 'caj' } });
// `?semilla` en la dirección carga datos de ejemplo (turno cerrado, ventas, créditos, mermas) para medir las listas.
if (new URLSearchParams(window.location.search).has('semilla')) sembrarEjemplos(doble.estado, Date.now());
const api = conCorreoDeInvitacion(doble, sesion);
// `?marca` pinta en el ingreso un comercio de ejemplo (como una instalación con un único comercio).
const LOGO_EJEMPLO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="#111"/><circle cx="48" cy="48" r="24" fill="#fff"/></svg>')}`;
const ejemplo = { nombre: 'Tienda de Ejemplo', logo: LOGO_EJEMPLO };
const marca = new URLSearchParams(window.location.search).has('marca') ? { recordada: () => null, pedir: () => Promise.resolve(ejemplo) } : undefined;
montar({ sesion, api, almacen: new AlmacenSubidasDoble(), marca });
