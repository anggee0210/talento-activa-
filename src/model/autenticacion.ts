// Autenticación por email + contraseña con anti-enumeración.
// Exista o no el email se ejecuta exactamente un Argon2id (real o HASH_SEÑUELO),
// para que el coste temporal no revele si la cuenta existe.
import type { Sql } from './db.js';
import { buscarUsuarioPorEmail, type UsuarioConHash } from './usuario.js';
import { verificarPassword, HASH_SEÑUELO } from './password.js';

const EMAIL_MAX = 254;

export async function autenticar(sql: Sql, email: string, password: string): Promise<UsuarioConHash | null> {
  // Estos cortes dependen solo de la entrada, no de si el email existe.
  if (typeof email !== 'string' || typeof password !== 'string') return null;
  if (email.trim().length > EMAIL_MAX) return null;

  const usuario = await buscarUsuarioPorEmail(sql, email);
  const correcta = await verificarPassword(usuario?.password_hash ?? HASH_SEÑUELO, password);
  return usuario && correcta ? usuario : null;
}
