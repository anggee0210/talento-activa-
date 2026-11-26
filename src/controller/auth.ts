// Controlador de autenticación: /api/auth/*
// Solo orquesta: lee el cuerpo, autoriza, llama al modelo, pone la cookie y responde.
import { Hono, type Context } from 'hono';
import type { Sql } from '../model/db.js';
import { DatosNoValidosError } from '../model/errores.js';
import { EmailYaRegistradoError, invitarUsuario, type Rol } from '../model/usuario.js';
import { autenticar } from '../model/autenticacion.js';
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
    const usuario = await autenticar(sql, email, password);
    if (!usuario) return c.json(ERROR_LOGIN, 401);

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
  rutas.post('/logout', async (c) => {
    const token = leerTokenSesion(c.req.header('cookie'));
    if (token) await borrarSesion(deps.sql(), token);
    c.header('Set-Cookie', cookieBorrado(seguro()));
    c.header('Cache-Control', 'no-store');
    return c.json({ ok: true });
  });

  // Alta por invitación (no hay registro público): solo ADMIN, solo email y rol.
  rutas.post('/register', cargarSesion(deps), requiereRol('ADMIN'), async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await leerObjeto(c);
    if (!body) return c.json(ERROR_DATOS, 400);
    try {
      const u = await invitarUsuario(deps.sql(), c.get('actor')!.id, { email: body.email as string, rol: body.rol as Rol });
      return c.json({ usuario: { id: u.id, email: u.email, rol: u.rol, email_verified: u.email_verified } }, 201);
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      if (e instanceof EmailYaRegistradoError) return c.json(ERROR_REGISTRO, 409);
      throw e;
    }
  });

  return rutas;
}
