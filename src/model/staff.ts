// Alta del staff (ADMIN): operación aparte, nunca desde la API pública.
// La cuenta nace sin verificar y con una contraseña aleatoria que nadie conoce;
// el admin elige la suya con el enlace de activación (mismo flujo que las invitaciones),
// así ninguna contraseña pasa por la línea de comandos ni queda en el historial.
import { randomBytes } from 'node:crypto';
import type { Sql } from './db.js';
import { buscarUsuarioPorEmail, crearUsuario, EmailYaRegistradoError, normalizarEmail, type UsuarioPublico } from './usuario.js';
import { crearTokenVerificacion } from './verificacion.js';

export async function crearAdmin(
  sql: Sql,
  email: string,
  ahora = new Date(),
): Promise<{ usuario: UsuarioPublico; token: string; expira: Date }> {
  normalizarEmail(email); // falla antes de abrir la transacción
  const passwordAleatoria = randomBytes(32).toString('base64url');
  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const usuario = await crearUsuario(tx, null, { email, password: passwordAleatoria, rol: 'ADMIN' });
    const { token, expira } = await crearTokenVerificacion(tx, null, usuario.id, ahora);
    return { usuario, token, expira };
  }) as { usuario: UsuarioPublico; token: string; expira: Date };
}

/**
 * Para el script: crea el ADMIN o, si ya existe y aún no está activado, emite un
 * enlace nuevo (el anterior deja de valer). Así un email que no llegó no deja la
 * cuenta inservible. Si el email es de otra cuenta → EmailYaRegistradoError;
 * si el ADMIN ya está activado → CuentaYaActivadaError.
 */
export async function emitirEnlaceAdmin(
  sql: Sql,
  email: string,
  ahora = new Date(),
): Promise<{ usuario: UsuarioPublico; token: string; expira: Date; nuevo: boolean }> {
  normalizarEmail(email);
  const existente = await buscarUsuarioPorEmail(sql, email);
  if (!existente) return { ...(await crearAdmin(sql, email, ahora)), nuevo: true };
  if (existente.rol !== 'ADMIN') throw new EmailYaRegistradoError();
  const { token, expira } = await crearTokenVerificacion(sql, null, existente.id, ahora);
  const { id, email: e, rol, email_verified, created_at } = existente;
  return { usuario: { id, email: e, rol, email_verified, created_at }, token, expira, nuevo: false };
}
