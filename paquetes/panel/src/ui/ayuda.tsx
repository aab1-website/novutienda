import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { TEXTOS_AYUDA, type TextoAyuda } from '../ayuda/textos.js';
import { useApp } from './contexto.js';
import { Dialogo } from './dialogo.js';

/**
 * Texto de ayuda de una pantalla: primero el de la pestaña (`pantalla/pestaña`), si no, el de la pantalla; `undefined` si no
 * hay ninguno (entonces no se muestra el botón: nunca un panel vacío).
 */
export function textoAyudaDe(pantalla: string, sub = '', textos: Readonly<Record<string, TextoAyuda>> = TEXTOS_AYUDA): TextoAyuda | undefined {
  if (pantalla === '') return undefined;
  const propio = sub === '' ? undefined : textos[`${pantalla}/${sub}`];
  return propio ?? textos[pantalla];
}

export interface PropsAyuda {
  /** Id de la pantalla del menú. */
  readonly pantalla: string;
  /** Pestaña actual, si la hay. */
  readonly sub?: string;
  /** Solo para pruebas: otra tabla de textos. */
  readonly textos?: Readonly<Record<string, TextoAyuda>>;
}

/**
 * Botón «?» de ayuda de la pantalla (D12: manual y ayuda en cada pantalla, en lugar de un asistente de IA). Abre un panel
 * lateral con el texto de la pantalla: para qué sirve, los pasos, qué hace cada botón, qué hacer si algo falla y un ejemplo. Lo monta el marco del panel encima de cada
 * pantalla; una pantalla no necesita hacer nada para tenerlo, solo que exista su texto en `ayuda/textos.ts`.
 */
export function BotonAyuda({ pantalla, sub = '', textos = TEXTOS_AYUDA }: PropsAyuda): JSX.Element | null {
  const [abierta, setAbierta] = useState(false);
  const { puedeVer } = useApp();
  const boton = useRef<HTMLButtonElement>(null);
  const t = textoAyudaDe(pantalla, sub, textos);
  if (t === undefined) return null;
  return (
    <>
      <button
        ref={boton}
        type="button"
        class="boton boton-secundario boton-chico boton-ayuda"
        aria-haspopup="dialog"
        aria-label={`Ayuda: ${t.titulo}`}
        title="Ayuda de esta pantalla"
        onClick={() => setAbierta(true)}
      >
        <span aria-hidden="true">?</span> Ayuda
      </button>
      {abierta && (
        <Dialogo titulo={`Ayuda: ${t.titulo}`} variante="lateral" foco="cerrar" onCerrar={() => setAbierta(false)} alCerrarEnfocar={() => boton.current}>
          <div class="ayuda-texto">
            {t.parrafos.map((p, i) => <p key={i}>{p}</p>)}
            {t.pasos !== undefined && t.pasos.length > 0 && (
              <>
                <h3>Cómo se hace</h3>
                <ol>{t.pasos.map((p, i) => <li key={i}>{p}</li>)}</ol>
              </>
            )}
            {t.botones !== undefined && t.botones.length > 0 && (
              <>
                <h3>Qué hace cada botón</h3>
                <dl class="ayuda-botones">
                  {t.botones.map((b) => (
                    <div key={b.nombre}>
                      <dt>{b.nombre}</dt>
                      <dd>{b.que}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            {t.siFalla !== undefined && t.siFalla.length > 0 && (
              <>
                <h3>Si algo no sale bien</h3>
                <dl class="ayuda-botones">
                  {t.siFalla.map((f) => (
                    <div key={f.problema}>
                      <dt>{f.problema}</dt>
                      <dd>{f.solucion}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            {t.ejemplo !== undefined && (
              <div class="ayuda-ejemplo">
                <strong>Ejemplo: </strong>
                {t.ejemplo}
              </div>
            )}
            {puedeVer('manual') && (
              <p class="ayuda-manual">
                {/* El capítulo de la pantalla en la página Manual (ancla acordada con el manual: id de la pantalla, sin pestaña). */}
                <a href={`#/manual/${pantalla}`} onClick={() => setAbierta(false)}>
                  Abrir el manual de esta pantalla
                </a>
              </p>
            )}
          </div>
        </Dialogo>
      )}
    </>
  );
}
