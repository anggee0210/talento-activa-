// Autorización por ruta. Requiere que antes se haya ejecutado cargarSesion.
// 401 = no hay sesión válida; 403 = hay sesión pero el rol no está permitido.
import { createMiddleware } from 'hono/factory';
import type { Rol } from '../model/usuario.js';
import type { EntornoSesion } from './sesion-mw.js';

const ROLES: readonly Rol[] = ['ADMIN', 'SOCIO', 'ALUMNO'];

export function requiereSesion() {
  return createMiddleware<EntornoSesion>(async (c, next) => {
    if (!c.get('actor')) return c.json({ error: 'No autenticado' }, 401);
    await next();
  });
}

export function requiereRol(...permitidos: Rol[]) {
  // Fallo en cerrado: una ruta mal configurada no queda abierta.
  if (permitidos.length === 0) throw new Error('requiereRol necesita al menos un rol');
  for (const r of permitidos) if (!ROLES.includes(r)) throw new Error(`Rol desconocido: ${r}`);

  return createMiddleware<EntornoSesion>(async (c, next) => {
    const actor = c.get('actor');
    if (!actor) return c.json({ error: 'No autenticado' }, 401);
    if (!permitidos.includes(actor.rol)) return c.json({ error: 'No autorizado' }, 403);
    await next();
  });
}
