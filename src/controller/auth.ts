// Controlador de autenticación: /api/auth/*
import { Hono } from 'hono';
import type { Sql } from '../model/db.js';
import { buscarUsuarioPorEmail } from '../model/usuario.js';
import { verificarPassword, HASH_SEÑUELO } from '../model/password.js';
import { borrarSesion, crearSesion } from '../model/sesion.js';
import { cookieSesion, esProduccion, leerTokenSesion } from './cookie-sesion.js';

export interface DepsAuth {
  sql: () => Sql;
  seguro?: boolean; // flag Secure de la cookie (por defecto según NODE_ENV)
}

const ERROR_DATOS = { error: 'Datos no válidos' } as const;
// Mismo mensaje y estado exista o no el email (anti-enumeración).
const ERROR_LOGIN = { error: 'Email o contraseña incorrectos' } as const;

export function rutasAuth(deps: DepsAuth) {
  const rutas = new Hono();

  rutas.post('/login', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(ERROR_DATOS, 400);
    }
    const { email, password } = (body ?? {}) as { email?: unknown; password?: unknown };
    if (typeof email !== 'string' || typeof password !== 'string') return c.json(ERROR_DATOS, 400);

    const sql = deps.sql();
    const usuario = await buscarUsuarioPorEmail(sql, email);
    // Siempre se verifica un Argon2id (real o señuelo) para igualar el coste temporal.
    const correcta = await verificarPassword(usuario?.password_hash ?? HASH_SEÑUELO, password);
    if (!usuario || !correcta) return c.json(ERROR_LOGIN, 401);

    // Sesión nueva siempre (evita fijación de sesión) e invalidación de la previa.
    const previa = leerTokenSesion(c.req.header('cookie'));
    if (previa) await borrarSesion(sql, previa);
    const { token, expira } = await crearSesion(sql, usuario.id);

    c.header('Set-Cookie', cookieSesion(token, expira, deps.seguro ?? esProduccion()));
    c.header('Cache-Control', 'no-store');
    const { id, email: e, rol, email_verified } = usuario;
    return c.json({ usuario: { id, email: e, rol, email_verified } });
  });

  return rutas;
}
