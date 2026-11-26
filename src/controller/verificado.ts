// Bloqueo hasta verificar: exige que la cuenta del actor tenga email_verified.
// Va detrás de cargarSesion + requiereRol/requiereSesion en TODAS las rutas de negocio.
// (No depender solo de que las cuentas invitadas nacen con contraseña aleatoria:
// una cuenta creada por otra vía con contraseña conocida también debe quedar bloqueada.)
import { createMiddleware } from 'hono/factory';
import type { Sql } from '../model/db.js';
import { buscarUsuarioPorId } from '../model/usuario.js';
import type { EntornoSesion } from './sesion-mw.js';

export function requiereVerificado(deps: { sql: () => Sql }) {
  return createMiddleware<EntornoSesion>(async (c, next) => {
    const actor = c.get('actor');
    if (!actor) return c.json({ error: 'No autenticado' }, 401);
    const usuario = await buscarUsuarioPorId(deps.sql(), actor.id);
    if (!usuario) return c.json({ error: 'No autenticado' }, 401);
    if (!usuario.email_verified) return c.json({ error: 'Cuenta sin verificar' }, 403);
    await next();
  });
}
