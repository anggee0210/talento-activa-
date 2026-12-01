// Cadena común de las rutas de negocio: sesión → rol → cuenta verificada, y
// respuestas sin caché (llevan datos personales).
import { createMiddleware } from 'hono/factory';
import type { Sql } from '../model/db.js';
import type { Rol } from '../model/usuario.js';
import { cargarSesion, type EntornoSesion } from './sesion-mw.js';
import { requiereRol } from './autorizacion.js';
import { requiereVerificado } from './verificado.js';

export function rutaNegocio(deps: { sql: () => Sql; seguro?: boolean }, ...roles: Rol[]) {
  const sinCache = createMiddleware<EntornoSesion>(async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  return [cargarSesion(deps), requiereRol(...roles), requiereVerificado(deps), sinCache] as const;
}
