/** Tipos que `storage.rules` acepta para el original subido (fotos y video). */
const POR_EXTENSION: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heic',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

/** Variantes que el navegador declara y que las reglas no aceptan tal cual: se llevan al tipo admitido. */
const EQUIVALENTES: Readonly<Record<string, string>> = {
  'image/jpg': 'image/jpeg',
  'image/heif': 'image/heic',
  'video/x-m4v': 'video/mp4',
};

const ADMITIDOS: ReadonlySet<string> = new Set(Object.values(POR_EXTENSION));

/**
 * `contentType` con el que se sube el original. Chrome de escritorio entrega los `.HEIC` con `type === ''`; sin metadata
 * Storage guarda `application/octet-stream` y las reglas lo rechazan. Si el tipo declarado es admitido se usa; si falta o
 * es genérico se deduce de la extensión; si nada sirve, `undefined` (se sube sin tipo y el servidor decide).
 */
export function tipoDeContenido(nombre: string | undefined, tipo: string | undefined): string | undefined {
  const declarado = (tipo ?? '').trim().toLowerCase();
  const normal = EQUIVALENTES[declarado] ?? declarado;
  if (ADMITIDOS.has(normal)) return normal;
  const ext = nombre !== undefined && nombre.includes('.') ? (nombre.split('.').pop() ?? '').toLowerCase() : '';
  return POR_EXTENSION[ext];
}
