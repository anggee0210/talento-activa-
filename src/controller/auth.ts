// Controlador de autenticación: /api/auth/*
// Solo orquesta: lee el cuerpo, autoriza, llama al modelo, pone la cookie y responde.
import { Hono, type Context } from 'hono';
import type { Sql } from '../model/db.js';
import { DatosNoValidosError } from '../model/errores.js';
import { EmailYaRegistradoError, type Rol } from '../model/usuario.js';
import {
  activarCuenta, crearInvitacion, reenviarInvitacion, CuentaYaActivadaError, UsuarioNoEncontradoError,
} from '../model/verificacion.js';
import { emailInvitacion, enviadorPorDefecto, urlBasePorDefecto, type EnviadorEmail } from '../model/email.js';
import { autenticar } from '../model/autenticacion.js';
import { borrarSesion, crearSesion } from '../model/sesion.js';
import { cookieBorrado, cookieSesion, esProduccion, leerTokenSesion } from './cookie-sesion.js';
import { cargarSesion, type EntornoSesion } from './sesion-mw.js';
import { requiereRol } from './autorizacion.js';
import { ipClientePorDefecto } from './ip-cliente.js';
import type { LimitesLogin } from '../model/limite-intentos.js';

export interface DepsAuth {
  sql: () => Sql;
  seguro?: boolean; // flag Secure de la cookie (por defecto según NODE_ENV)
  email?: EnviadorEmail; // por defecto Resend / consola / nulo según el entorno
  urlBase?: string; // base de los enlaces de los emails (por defecto APP_URL)
  limitesLogin?: LimitesLogin; // límite de intentos de login (la app real siempre lo lleva)
  ipCliente?: (c: Context) => string;
}

const ERROR_DATOS = { error: 'Datos no válidos' } as const;
// Mismo mensaje y estado exista o no el email (anti-enumeración).
const ERROR_LOGIN = { error: 'Email o contraseña incorrectos' } as const;
const ERROR_REGISTRO = { error: 'No se ha podido completar el registro' } as const;
const ERROR_LIMITE = { error: 'Demasiados intentos. Vuelve a intentarlo dentro de una hora.' } as const;
const ERROR_ENLACE = { error: 'Enlace no válido o caducado' } as const;
const ERROR_ENVIO = { error: 'Cuenta creada, pero no se pudo enviar la invitación' } as const;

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
  // Perezosos: el .env se carga después de importar la app.
  const email = () => deps.email ?? enviadorPorDefecto();
  const urlBase = () => deps.urlBase ?? urlBasePorDefecto();
  const enviarInvitacion = (para: string, token: string, expira: Date) =>
    email().enviar(emailInvitacion(para, token, urlBase(), expira));

  rutas.post('/login', async (c) => {
    const body = await leerObjeto(c);
    const email = body?.email;
    const password = body?.password;
    if (typeof email !== 'string' || typeof password !== 'string') return c.json(ERROR_DATOS, 400);

    // Límite de intentos: se comprueba antes del Argon2id (un bloqueado no cuesta CPU)
    // y cuenta igual exista o no el email.
    const limites = deps.limitesLogin;
    const ip = (deps.ipCliente ?? ipClientePorDefecto)(c);
    const ahora = Date.now();
    const hasta = limites?.bloqueadoHasta(email, ip, ahora);
    if (hasta) {
      c.header('Retry-After', String(Math.ceil((hasta - ahora) / 1000)));
      return c.json(ERROR_LIMITE, 429);
    }

    const sql = deps.sql();
    const usuario = await autenticar(sql, email, password);
    if (!usuario) {
      limites?.registrarFallo(email, ip, ahora);
      return c.json(ERROR_LOGIN, 401);
    }
    limites?.registrarAcierto(email, ip);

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
  // Crea la cuenta y su enlace de activación y envía el email de invitación.
  rutas.post('/register', cargarSesion(deps), requiereRol('ADMIN'), async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await leerObjeto(c);
    if (!body) return c.json(ERROR_DATOS, 400);
    let inv: Awaited<ReturnType<typeof crearInvitacion>>;
    try {
      inv = await crearInvitacion(deps.sql(), c.get('actor')!.id, { email: body.email as string, rol: body.rol as Rol });
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      if (e instanceof EmailYaRegistradoError) return c.json(ERROR_REGISTRO, 409);
      throw e;
    }
    try {
      await enviarInvitacion(inv.usuario.email, inv.token, inv.expira);
    } catch (e) {
      console.error('No se pudo enviar la invitación:', (e as Error).message);
      return c.json(ERROR_ENVIO, 502);
    }
    const u = inv.usuario;
    return c.json({ usuario: { id: u.id, email: u.email, rol: u.rol, email_verified: u.email_verified } }, 201);
  });

  // Reenvío de la invitación (enlace nuevo; el anterior deja de valer). Solo ADMIN.
  rutas.post('/invitaciones/reenviar', cargarSesion(deps), requiereRol('ADMIN'), async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await leerObjeto(c);
    if (typeof body?.email !== 'string') return c.json(ERROR_DATOS, 400);
    let inv: Awaited<ReturnType<typeof reenviarInvitacion>>;
    try {
      inv = await reenviarInvitacion(deps.sql(), c.get('actor')!.id, body.email);
    } catch (e) {
      if (e instanceof UsuarioNoEncontradoError) return c.json({ error: 'No encontrado' }, 404);
      if (e instanceof CuentaYaActivadaError) return c.json({ error: e.message }, 409);
      throw e;
    }
    try {
      await enviarInvitacion(inv.email, inv.token, inv.expira);
    } catch (e) {
      console.error('No se pudo reenviar la invitación:', (e as Error).message);
      return c.json({ error: 'No se pudo enviar la invitación' }, 502);
    }
    return c.json({ ok: true });
  });

  // Activación desde el enlace del email: el invitado elige su contraseña.
  // Público (lo autoriza el propio token de un solo uso).
  rutas.post('/activar', async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await leerObjeto(c);
    if (typeof body?.token !== 'string' || typeof body?.password !== 'string') return c.json(ERROR_DATOS, 400);
    try {
      const u = await activarCuenta(deps.sql(), body.token, body.password);
      if (!u) return c.json(ERROR_ENLACE, 400);
      return c.json({ ok: true });
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });

  return rutas;
}
