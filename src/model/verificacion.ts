// Verificación de email por invitación: token de un solo uso con caducidad.
// En "Email_verification_token" solo vive el SHA-256 del token; el token en claro
// solo sale hacia el email. Al activar, el invitado elige su contraseña y la
// cuenta queda verificada (hasta entonces su contraseña es aleatoria: no puede entrar).
import type { Sql } from './db.js';
import { buscarUsuarioPorEmail, invitarUsuario, type Rol, type UsuarioPublico } from './usuario.js';
import { registrarAuditoria } from './auditoria.js';
import { hashPassword, validarPassword } from './password.js';
import { esTokenValido, generarToken, hashToken } from './sesion-token.js';
import { CADUCIDAD_INVITACION_MS } from './verificacion-config.js';

export { CADUCIDAD_INVITACION_MS };

export class CuentaYaActivadaError extends Error {
  constructor() { super('La cuenta ya está activada'); this.name = 'CuentaYaActivadaError'; }
}
export class UsuarioNoEncontradoError extends Error {
  constructor() { super('No encontrado'); this.name = 'UsuarioNoEncontradoError'; }
}

const auditar = (tx: unknown, e: Parameters<typeof registrarAuditoria>[1]) => registrarAuditoria(tx as Sql, e);

/** Crea un enlace nuevo e invalida los anteriores sin usar (reenviar invitación). */
export async function crearTokenVerificacion(sql: Sql, actorId: string | null, userId: string, ahora = new Date()) {
  const token = generarToken();
  const expira = new Date(ahora.getTime() + CADUCIDAD_INVITACION_MS);
  await sql.begin(async (tx) => {
    // Bloquea la cuenta: si se activa a la vez, no queda un enlace válido para una cuenta ya activada.
    const [u] = await tx`select email_verified from "User" where id = ${userId} for update`;
    if (u?.email_verified) throw new CuentaYaActivadaError();
    const previos = await tx`
      delete from "Email_verification_token" where user_id = ${userId} and used_at is null
      returning id, user_id, expires_at`;
    for (const p of previos) {
      await auditar(tx, { idUsuario: actorId, tabla: 'Email_verification_token', idRegistro: p.id, operacion: 'DELETE', datosAnteriores: p });
    }
    const [t] = await tx`
      insert into "Email_verification_token" (user_id, token_sha256, expires_at)
      values (${userId}, ${hashToken(token)}, ${expira})
      returning id, user_id, expires_at, created_at`;
    await auditar(tx, { idUsuario: actorId, tabla: 'Email_verification_token', idRegistro: t.id, operacion: 'INSERT', datosNuevos: t });
  });
  return { token, expira };
}

/**
 * Consume el enlace: fija la contraseña elegida, marca email_verified y cierra las
 * sesiones abiertas de la cuenta. null si el enlace no existe, ya se usó o caducó.
 * Una contraseña no válida lanza DatosNoValidosError antes de tocar la BD (no gasta el enlace).
 */
export async function activarCuenta(sql: Sql, token: string, password: string, ahora = new Date()): Promise<UsuarioPublico | null> {
  if (!esTokenValido(token)) return null;
  validarPassword(password);

  // Enlace vigente de una cuenta aún sin verificar (no sirve para cambiar la contraseña
  // de una cuenta ya activa: eso sería un flujo de "reset" distinto).
  const vigente = (tx: Sql, bloquear: boolean) => tx`
    select t.id, t.user_id from "Email_verification_token" t
    join "User" u on u.id = t.user_id and u.email_verified = false
    where t.token_sha256 = ${hashToken(token)} and t.used_at is null and t.expires_at > ${ahora}
    ${bloquear ? tx`for update of t` : tx``}`;

  // Comprobación barata antes del Argon2id: un token falso no cuesta CPU.
  if ((await vigente(sql, false)).length === 0) return null;
  const passwordHash = await hashPassword(password);

  return sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const [t] = await vigente(tx, true); // se re-comprueba con bloqueo: uso único también en concurrencia
    if (!t) return null;

    await tx`update "Email_verification_token" set used_at = ${ahora} where id = ${t.id}`;
    await auditar(tx, {
      idUsuario: t.user_id, tabla: 'Email_verification_token', idRegistro: t.id, operacion: 'UPDATE',
      datosAnteriores: { user_id: t.user_id, used_at: null }, datosNuevos: { user_id: t.user_id, used_at: ahora },
    });

    const [antes] = await tx`select email_verified from "User" where id = ${t.user_id}`;
    const [u] = await tx<UsuarioPublico[]>`
      update "User" set password_hash = ${passwordHash}, email_verified = true where id = ${t.user_id}
      returning id, email, rol, email_verified, created_at`;
    await auditar(tx, {
      idUsuario: u.id, tabla: 'User', idRegistro: u.id, operacion: 'UPDATE',
      datosAnteriores: { email_verified: antes.email_verified },
      datosNuevos: { email_verified: true, contrasena_cambiada: true },
    });

    const sesiones = await tx`delete from "Session" where user_id = ${u.id} returning id, user_id, expires_at`;
    for (const s of sesiones) {
      await auditar(tx, { idUsuario: u.id, tabla: 'Session', idRegistro: s.id, operacion: 'DELETE', datosAnteriores: s });
    }
    return u;
  }) as Promise<UsuarioPublico | null>;
}


/** Alta por invitación + enlace de activación, en la misma transacción. */
export async function crearInvitacion(sql: Sql, actorId: string | null, datos: { email: string; rol: Rol }, ahora = new Date()) {
  return sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const usuario = await invitarUsuario(tx, actorId, datos);
    const { token, expira } = await crearTokenVerificacion(tx, actorId, usuario.id, ahora);
    return { usuario, token, expira };
  }) as Promise<{ usuario: UsuarioPublico; token: string; expira: Date }>;
}

/** Enlace nuevo para una cuenta aún sin activar (invalida el anterior). */
export async function reenviarInvitacion(sql: Sql, actorId: string | null, email: string, ahora = new Date()) {
  const usuario = await buscarUsuarioPorEmail(sql, email);
  if (!usuario) throw new UsuarioNoEncontradoError();
  if (usuario.email_verified) throw new CuentaYaActivadaError();
  const { token, expira } = await crearTokenVerificacion(sql, actorId, usuario.id, ahora);
  return { email: usuario.email, token, expira };
}
