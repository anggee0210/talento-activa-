// Controlador de autenticación: /api/auth/*
import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import type { Sql } from '../model/db.js';
import { DatosNoValidosError } from '../model/errores.js';
import { buscarUsuarioPorEmail, crearUsuario, EmailYaRegistradoError, type Rol } from '../model/usuario.js';
import { verificarPassword, HASH_SEÑUELO } from '../model/password.js';
import { borrarSesion, crearSesion } from '../model/sesion.js';
import { cookieBorrado, cookieSesion, esProduccion, leerTokenSesion } from './cookie-sesion.js';
import { cargarSesion, type EntornoSesion } from './sesion-mw.js';
import { requiereRol } from './autorizacion.js';

export interface DepsAuth {
  sql: () => Sql;
  seguro?: boolean; // flag Secure de la cookie (por defecto según NODE_ENV)
}

const ERROR_DATOS = { error: 'Datos no válidos' } as const;
// Mismo mensaje y estado exista o no el email (anti-enumeración).
const ERROR_LOGIN = { error: 'Email o contraseña incorrectos' } as const;
const ERROR_REGISTRO = { error: 'No se ha podido completar el registro' } as const;
// Por invitación solo se dan de alta empresas y alumnos; el staff (ADMIN) va aparte.
const ROLES_INVITABLES: readonly Rol[] = ['SOCIO', 'ALUMNO'];

/** Cuerpo JSON como objeto, o null si no es JSON válido o no es un objeto. */
async function leerObjeto(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await c.req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function rutasAuth(deps: DepsAuth) {
  const rutas = new Hono<EntornoSesion>();
  const seguro = () => deps.seguro ?? esProduccion();

  rutas.post('/login', async (c) => {
    const body = await leerObjeto(c);
    const email = body?.email;
    const password = body?.password;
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

    c.header('Set-Cookie', cookieSesion(token, expira, seguro()));
    c.header('Cache-Control', 'no-store');
    const { id, email: e, rol, email_verified } = usuario;
    return c.json({ usuario: { id, email: e, rol, email_verified } });
  });

  // Idempotente: con o sin sesión válida responde 200 y limpia la cookie.
  // Solo POST (SameSite=Lax impide que otro sitio lo dispare con la cookie).
  rutas.post('/logout', async (c) => {
    const token = leerTokenSesion(c.req.header('cookie'));
    if (token) await borrarSesion(deps.sql(), token);
    c.header('Set-Cookie', cookieBorrado(seguro()));
    c.header('Cache-Control', 'no-store');
    return c.json({ ok: true });
  });

  // Alta por invitación (no hay registro público). El admin indica email y rol;
  // la contraseña la elegirá el invitado con el enlace de un solo uso (T11), así
  // que la cuenta nace con una aleatoria que nadie conoce.
  rutas.post('/register', cargarSesion(deps), requiereRol('ADMIN'), async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await leerObjeto(c);
    const email = body?.email;
    const rol = body?.rol;
    if (typeof email !== 'string' || !ROLES_INVITABLES.includes(rol as Rol)) return c.json(ERROR_DATOS, 400);

    try {
      const passwordAleatoria = randomBytes(32).toString('base64url');
      const u = await crearUsuario(deps.sql(), c.get('actor')!.id, { email, password: passwordAleatoria, rol: rol as Rol });
      return c.json({ usuario: { id: u.id, email: u.email, rol: u.rol, email_verified: u.email_verified } }, 201);
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      if (e instanceof EmailYaRegistradoError) return c.json(ERROR_REGISTRO, 409);
      throw e;
    }
  });

  return rutas;
}
