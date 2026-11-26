// IP del cliente para el límite de intentos.
// Por defecto, la IP de la conexión TCP. Solo si CONFIAR_PROXY=1 (la app está detrás
// de un proxy propio que fija X-Forwarded-For) se usa esa cabecera: si no, cualquiera
// podría inventarse una IP nueva en cada intento y saltarse el límite.
import type { Context } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';

export function ipClientePorDefecto(c: Context): string {
  if (process.env.CONFIAR_PROXY === '1') {
    const reenviada = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (reenviada) return reenviada;
  }
  try {
    return getConnInfo(c).remote.address ?? 'desconocida';
  } catch {
    return 'desconocida'; // p. ej. peticiones internas de los tests (app.request)
  }
}
