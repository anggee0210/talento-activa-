// Middleware de sesión: resuelve la cookie → c.var.actor (o undefined).
// Renovación deslizante: si el modelo extiende la caducidad, se repone la cookie.
// Cookie presente pero inválida/caducada → se limpia en el navegador.
import { createMiddleware } from 'hono/factory';
import type { Sql } from '../model/db.js';
import { resolverSesion, type Actor } from '../model/sesion.js';
import { NOMBRE_COOKIE, cookieBorrado, cookieSesion, esProduccion, leerTokenSesion } from './cookie-sesion.js';

export interface DepsSesion {
  sql: () => Sql;
  seguro?: boolean;
}

export type EntornoSesion = { Variables: { actor?: Actor } };

const COOKIE_PRESENTE = new RegExp(`(?:^|;)\\s*${NOMBRE_COOKIE}=`);

export function cargarSesion(deps: DepsSesion) {
  return createMiddleware<EntornoSesion>(async (c, next) => {
    const cabecera = c.req.header('cookie');
    const seguro = deps.seguro ?? esProduccion();
    const token = leerTokenSesion(cabecera);
    const sesion = token ? await resolverSesion(deps.sql(), token) : null;

    if (sesion) {
      c.set('actor', sesion.actor);
      if (sesion.renovada) c.header('Set-Cookie', cookieSesion(token!, sesion.expira, seguro), { append: true });
    } else if (cabecera && COOKIE_PRESENTE.test(cabecera)) {
      c.header('Set-Cookie', cookieBorrado(seguro), { append: true });
    }
    await next();
    // Una respuesta con Set-Cookie (y el token, si se renueva) nunca debe cachearse,
    // aunque el handler olvide la cabecera.
    if (c.res.headers.has('set-cookie')) c.header('Cache-Control', 'no-store');
  });
}
