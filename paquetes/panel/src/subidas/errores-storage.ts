import { ErrorApi } from '../api/errores.js';

/**
 * Traduce un error del SDK de Storage a un `ErrorApi` con causa y qué hacer. Usa el código `tipo-no-permitido`, que
 * `mensajeDeSubida` ya deja pasar con su texto, así que el usuario nunca ve el mensaje genérico.
 */
export function errorDeSubida(e: unknown, nombre?: string, contentType?: string): ErrorApi {
  if (e instanceof ErrorApi) return e;
  const codigo = typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : '';
  const archivo = nombre !== undefined && nombre !== '' ? `«${nombre}»` : 'el archivo';
  let texto: string;
  switch (codigo) {
    case 'storage/unauthorized':
      texto = `El servidor no aceptó ${archivo}. ${contentType?.startsWith('video/') === true ? 'Revise que sea un video MP4, MOV o WebM de hasta 200 MB' : 'Revise que sea una imagen en el formato y el tamaño permitidos (foto: JPG, PNG, WebP o HEIC de hasta 15 MB; logo: JPG, PNG o WebP de hasta 2 MB)'} y vuelva a elegirlo; si sigue igual, cierre sesión y vuelva a entrar.`;
      break;
    case 'storage/unauthenticated':
      texto = 'Su sesión venció. Cierre sesión, vuelva a entrar y suba el archivo de nuevo.';
      break;
    case 'storage/quota-exceeded':
      texto = 'El almacenamiento de la tienda está lleno. Elimine archivos que ya no use o avise al administrador, y vuelva a intentarlo.';
      break;
    case 'storage/canceled':
      texto = `La subida de ${archivo} se canceló. Vuelva a elegir el archivo.`;
      break;
    case 'storage/retry-limit-exceeded':
      texto = `La conexión es muy lenta o se cortó y la subida de ${archivo} no terminó. Revise su internet y vuelva a intentarlo.`;
      break;
    case 'storage/server-file-wrong-size':
      texto = `${archivo[0]?.toUpperCase() ?? ''}${archivo.slice(1)} no llegó completo al servidor. Vuelva a elegirlo y súbalo de nuevo.`;
      break;
    default:
      texto = `No se pudo subir ${archivo}. Revise su conexión a internet y vuelva a intentarlo; si sigue igual, pruebe con otro archivo.`;
  }
  return new ErrorApi('failed-precondition', texto, { codigo: 'tipo-no-permitido' });
}
