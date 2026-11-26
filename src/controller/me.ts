// GET /api/me: usuario actual a partir de la cookie (proyección pública, sin hash).
import { Hono } from 'hono';
import { buscarUsuarioPorId } from '../model/usuario.js';
import { cargarSesion, type DepsSesion, type EntornoSesion } from './sesion-mw.js';

export function rutasMe(deps: DepsSesion) {
  const rutas = new Hono<EntornoSesion>();

  rutas.get('/', cargarSesion(deps), async (c) => {
    c.header('Cache-Control', 'no-store');
    const actor = c.get('actor');
    const usuario = actor ? await buscarUsuarioPorId(deps.sql(), actor.id) : null;
    if (!usuario) return c.json({ error: 'No autenticado' }, 401);
    const { id, email, rol, email_verified } = usuario;
    return c.json({ usuario: { id, email, rol, email_verified } });
  });

  return rutas;
}
