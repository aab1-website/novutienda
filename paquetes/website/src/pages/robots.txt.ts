import { contenido } from '../contenido/instancia.js';
import { textoRobots } from '../lib/indexacion.js';

export function GET(): Response {
  return new Response(textoRobots(process.env['APP_ENV'], contenido.config.origen), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
