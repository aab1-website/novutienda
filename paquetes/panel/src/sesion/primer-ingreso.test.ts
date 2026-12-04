// Primer ingreso de una persona invitada: el aviso de Firebase Auth y el inicio explícito evalúan la cuenta a la vez. Las dos
// consultas de activación no deben pisarse: la segunda respondería «nada» (la invitación ya está activa) y cerraría la sesión.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fb = vi.hoisted(() => ({
  signIn: vi.fn(),
  cerrar: vi.fn(async () => undefined),
  aviso: { actual: undefined as ((u: unknown) => void) | undefined },
}));
vi.mock('firebase/app', () => ({ initializeApp: () => ({}) }));
vi.mock('firebase/auth', () => ({
  browserLocalPersistence: {},
  indexedDBLocalPersistence: {},
  connectAuthEmulator: () => undefined,
  initializeAuth: () => ({ currentUser: null }),
  onAuthStateChanged: (_a: unknown, f: (u: unknown) => void) => {
    fb.aviso.actual = f;
  },
  sendEmailVerification: async () => undefined,
  sendPasswordResetEmail: async () => undefined,
  signInWithEmailAndPassword: fb.signIn,
  signOut: fb.cerrar,
}));
vi.mock('../api/firebase.js', () => ({ TransporteFirebase: class {} }));

const { SesionFirebase } = await import('./firebase.js');

const demora = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const conRol = { pl: { t: { demo: 'sup' }, v: 1 } };

describe('primer ingreso de una persona invitada', () => {
  beforeEach(() => vi.clearAllMocks());

  it('con el aviso de Auth y el inicio explícito a la vez, entra con su rol y no se cierra la sesión', async () => {
    // Servidor: la primera consulta activa la invitación; cualquier otra posterior ya no encuentra nada.
    let consultas = 0;
    let activa = false;
    const activador = vi.fn(async () => {
      const n = ++consultas;
      await demora(5);
      if (n === 1) {
        activa = true;
        return { activadas: 1 };
      }
      return { activadas: 0 };
    });
    const usuario = { uid: 'u1', email: 'ana@ejemplo.test', emailVerified: true, getIdTokenResult: vi.fn(async () => ({ claims: activa ? conRol : {} })) };
    fb.signIn.mockImplementation(async () => {
      fb.aviso.actual?.(usuario); // Firebase avisa del nuevo usuario mientras el inicio sigue en curso
      return { user: usuario };
    });
    const s = new SesionFirebase({ apiKey: 'x', authDomain: 'x', projectId: 'x' }, undefined, activador);
    const vistos: unknown[] = [];
    s.alCambiar((x) => vistos.push(x?.rol ?? null));

    const r = await s.iniciar('ana@ejemplo.test', 'clave');
    expect(r).toMatchObject({ tipo: 'ok', usuario: { rol: 'sup', tenantId: 'demo' } });
    expect(fb.cerrar).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(vistos).toEqual(['sup']));
    expect(s.actual()).toMatchObject({ rol: 'sup' });
    expect(activador).toHaveBeenCalledTimes(1);
  });

  it('si la invitación se activó entre la lectura del token y la consulta, relee el token antes de negar el acceso', async () => {
    let activa = false;
    const activador = vi.fn(async () => ({ activadas: 0 }));
    const usuario = {
      uid: 'u1', email: 'ana@ejemplo.test', emailVerified: true,
      getIdTokenResult: vi.fn(async () => {
        const claims = activa ? conRol : {};
        activa = true; // otra evaluación activó la invitación justo después de esta lectura
        return { claims };
      }),
    };
    fb.signIn.mockResolvedValue({ user: usuario });
    const s = new SesionFirebase({ apiKey: 'x', authDomain: 'x', projectId: 'x' }, undefined, activador);
    expect(await s.iniciar('ana@ejemplo.test', 'clave')).toMatchObject({ tipo: 'ok', usuario: { rol: 'sup' } });
    expect(fb.cerrar).not.toHaveBeenCalled();
  });
});
