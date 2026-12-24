// Marca del comercio en la pantalla de ingreso (antes de iniciar sesión). El servidor la entrega solo si la instalación tiene un
// único comercio; si no, el ingreso sale sin marca. Es decorativa: ningún fallo de red o de almacenamiento frena el ingreso.

export interface MarcaPanel {
  readonly nombre: string | null;
  readonly logo: string | null;
}

export interface ServicioMarca {
  /** Última marca vista en este navegador, para pintarla sin esperar a la red. */
  readonly recordada: () => MarcaPanel | null;
  /** Marca vigente, o `null` si no hay ninguna que mostrar. */
  readonly pedir: () => Promise<MarcaPanel | null>;
}

const RUTA = '/api/panel/v1/marca';
const CLAVE = 'panel.marca.v1';
const MAX_NOMBRE = 60;
const MAX_URL = 500;

/** Valida lo recibido (de la red o del navegador): nombre acotado y logo solo por https. Sin nombre ni logo, `null`. */
export function validarMarca(x: unknown): MarcaPanel | null {
  if (typeof x !== 'object' || x === null) return null;
  const { nombre: n, logo: l } = x as { nombre?: unknown; logo?: unknown };
  const nombre = typeof n === 'string' && n.trim() !== '' ? n.trim().slice(0, MAX_NOMBRE) : null;
  const logo = typeof l === 'string' && l.length <= MAX_URL && /^https:\/\/[^\s"'<>]+$/.test(l) ? l : null;
  return nombre === null && logo === null ? null : { nombre, logo };
}

function leerRecordada(): MarcaPanel | null {
  try {
    return validarMarca(JSON.parse(localStorage.getItem(CLAVE) ?? 'null'));
  } catch {
    return null;
  }
}

function recordar(marca: MarcaPanel | null): void {
  try {
    if (marca === null) localStorage.removeItem(CLAVE);
    else localStorage.setItem(CLAVE, JSON.stringify(marca));
  } catch {
    // Sin lugar o sin permiso: no se recuerda.
  }
}

export function crearServicioMarca(pedirRed: typeof fetch = (...a) => fetch(...a)): ServicioMarca {
  return {
    recordada: leerRecordada,
    pedir: async () => {
      try {
        const r = await pedirRed(RUTA, { credentials: 'omit', headers: { Accept: 'application/json' } });
        if (!r.ok) return leerRecordada();
        const marca = validarMarca(await r.json());
        recordar(marca);
        return marca;
      } catch {
        return leerRecordada();
      }
    },
  };
}
