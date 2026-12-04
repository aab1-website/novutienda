import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { nuevoId } from '../../api/cliente.js';
import { ErrorApi } from '../../api/errores.js';
import { ID_PORTADA, type Medio } from '../../api/tipos.js';
import { useApp } from '../../ui/contexto.js';
import { esperarSubida, mensajeDeSubida } from './esperar.js';
import { validarArchivo } from './validar-archivo.js';

/**
 * Subida de fotos propias para el carrusel de portada (no son de ningún producto). Las fotos elegidas forman una cola FIFO y
 * se suben de una en una: cada una pasa por en cola, revisando, reservando, subiendo, procesando y listo (o error), con su
 * propio `subidaId`. Un error de una no frena las siguientes: queda visible con su motivo. Usa la subida de las fotos con el
 * destino fijo `_portada`; el cupo sale del plan y el servidor lo hace valer al reservar (su rechazo se muestra con su motivo).
 * «Reintentar» solo existe para fallas de red o de subida (mismo `subidaId`); lo demás se descarta o se reemplaza por otra foto.
 */

export type FasePortada = 'en-cola' | 'revisando' | 'reservando' | 'subiendo' | 'procesando' | 'listo' | 'error';

export interface ItemSubidaPortada {
  readonly id: string;
  readonly nombre: string;
  readonly fase: FasePortada;
  /** 0 a 100, en la fase `subiendo`. */
  readonly progreso: number;
  readonly motivo: string | undefined;
  readonly reintentable: boolean;
}

const EN_CURSO: readonly FasePortada[] = ['revisando', 'reservando', 'subiendo', 'procesando'];

function esReintentable(e: unknown, fase: FasePortada): boolean {
  if (fase === 'subiendo') return true;
  if (!(e instanceof ErrorApi)) return true;
  return e.codigoHttps === 'unavailable' || e.codigoHttps === 'deadline-exceeded' || e.detalle.codigo === 'no-disponible';
}

export interface SubidaPortada {
  readonly items: readonly ItemSubidaPortada[];
  /** Hay una foto subiéndose o esperando su turno. */
  readonly enCurso: boolean;
  /** Fotos que esperan su turno (sin contar la que se está subiendo). */
  readonly enCola: number;
  readonly elegir: (archivos: readonly File[]) => void;
  readonly reintentar: (id: string) => void;
  readonly descartar: (id: string) => void;
}

export function useSubidaPortada(alListo: (medio: Medio) => void): SubidaPortada {
  const { api, almacen } = useApp();
  const [items, setItems] = useState<readonly ItemSubidaPortada[]>([]);
  const ref = useRef<readonly ItemSubidaPortada[]>([]);
  const archivos = useRef(new Map<string, File>());
  const revisados = useRef(new Set<string>());
  const subidos = useRef(new Set<string>());
  const ocupado = useRef(false);
  const abandonado = useRef(false);
  const alListoRef = useRef(alListo);
  alListoRef.current = alListo;

  useEffect(
    () => () => {
      abandonado.current = true;
      archivos.current.clear();
    },
    [],
  );

  const poner = useCallback((f: (s: readonly ItemSubidaPortada[]) => readonly ItemSubidaPortada[]): void => {
    ref.current = f(ref.current);
    setItems(ref.current);
  }, []);
  const cambiar = useCallback((id: string, c: Partial<ItemSubidaPortada>): void => poner((s) => s.map((x) => (x.id === id ? { ...x, ...c } : x))), [poner]);

  const correr = useCallback(
    async (id: string): Promise<void> => {
      const a = archivos.current.get(id);
      if (a === undefined) return;
      let fase: FasePortada = 'revisando';
      const ir = (f: FasePortada, c: Partial<ItemSubidaPortada> = {}): void => {
        fase = f;
        cambiar(id, { fase: f, ...c });
      };
      try {
        if (!revisados.current.has(id)) {
          ir('revisando');
          const falla = await validarArchivo(a, 'foto');
          if (abandonado.current) return;
          if (falla !== undefined) {
            archivos.current.delete(id);
            ir('error', { motivo: falla, reintentable: false });
            return;
          }
          revisados.current.add(id);
        }
        if (!subidos.current.has(id)) {
          ir('reservando');
          const r = await api.llamar('reservarSubida', { subidaId: id, productoId: ID_PORTADA, tipo: 'portada', bytes: a.size });
          if (abandonado.current) return;
          ir('subiendo', { progreso: 0 });
          await almacen.subir(r.rutaOriginal, a, (p) => {
            if (!abandonado.current) cambiar(id, { progreso: p });
          });
          if (abandonado.current) return;
          subidos.current.add(id);
        }
        ir('procesando');
        const medio = await esperarSubida(api, id, {
          esperar: async (ms) => {
            if (abandonado.current) throw new Error('subida abandonada');
            await new Promise<void>((r) => setTimeout(r, ms));
          },
        });
        if (abandonado.current) return;
        archivos.current.delete(id);
        revisados.current.delete(id);
        subidos.current.delete(id);
        ir('listo', { motivo: undefined });
        alListoRef.current(medio);
      } catch (e) {
        if (abandonado.current) return;
        cambiar(id, { fase: 'error', motivo: mensajeDeSubida(e), reintentable: esReintentable(e, fase) });
      }
    },
    [api, almacen, cambiar],
  );

  /** Sube la primera foto «en cola» y, al terminar (bien o mal), la siguiente. Una sola corre a la vez. */
  const avanzar = useCallback(async (): Promise<void> => {
    if (ocupado.current) return;
    ocupado.current = true;
    try {
      for (;;) {
        if (abandonado.current) return;
        const siguiente = ref.current.find((x) => x.fase === 'en-cola');
        if (siguiente === undefined) return;
        await correr(siguiente.id);
      }
    } finally {
      ocupado.current = false;
    }
  }, [correr]);

  const elegir = useCallback(
    (nuevos: readonly File[]): void => {
      if (nuevos.length === 0) return;
      const creados = nuevos.map((a): ItemSubidaPortada => {
        const id = nuevoId();
        archivos.current.set(id, a);
        return { id, nombre: a.name, fase: 'en-cola', progreso: 0, motivo: undefined, reintentable: false };
      });
      // Las ya listas se quitan de la lista para que no se acumulen; las fallidas se conservan hasta que se descarten.
      poner((s) => [...s.filter((x) => x.fase !== 'listo'), ...creados]);
      void avanzar();
    },
    [avanzar, poner],
  );

  const reintentar = useCallback(
    (id: string): void => {
      const x = ref.current.find((i) => i.id === id);
      if (x === undefined || x.fase !== 'error' || !x.reintentable || !archivos.current.has(id)) return;
      cambiar(id, { fase: 'en-cola', motivo: undefined, reintentable: false });
      void avanzar();
    },
    [avanzar, cambiar],
  );

  const descartar = useCallback(
    (id: string): void => {
      const x = ref.current.find((i) => i.id === id);
      if (x !== undefined && EN_CURSO.includes(x.fase)) return;
      archivos.current.delete(id);
      revisados.current.delete(id);
      subidos.current.delete(id);
      poner((s) => s.filter((i) => i.id !== id));
    },
    [poner],
  );

  return {
    items,
    enCurso: items.some((x) => x.fase === 'en-cola' || EN_CURSO.includes(x.fase)),
    enCola: items.filter((x) => x.fase === 'en-cola').length,
    elegir,
    reintentar,
    descartar,
  };
}
