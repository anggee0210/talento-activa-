// Hashing de contraseñas: Argon2id m=19456 (KiB), t=2, p=1 (requisito del cliente).
import { randomBytes } from 'node:crypto';
import { hash, hashSync, verify, Algorithm } from '@node-rs/argon2';
import { DatosNoValidosError } from './errores.js';

const OPCIONES = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

export const LONGITUD_MIN = 12;
export const LONGITUD_MAX = 256;

// Solo ASCII imprimible (espacio a ~), decisión del responsable: las letras con
// tilde, ñ, ç… pueden codificarse de dos formas (NFC/NFD) según el teclado y
// entonces la contraseña no coincidiría al entrar.
const SOLO_ASCII_IMPRIMIBLE = /^[\x20-\x7E]*$/;

function longitudValida(password: unknown): password is string {
  return typeof password === 'string' && password.length >= LONGITUD_MIN && password.length <= LONGITUD_MAX;
}

function passwordValida(password: unknown): password is string {
  return longitudValida(password) && SOLO_ASCII_IMPRIMIBLE.test(password);
}

/** Lanza DatosNoValidosError si no es texto ASCII imprimible de 12 a 256 caracteres. */
export function validarPassword(password: unknown): asserts password is string {
  if (!longitudValida(password)) {
    throw new DatosNoValidosError(
      `La contraseña debe tener entre ${LONGITUD_MIN} y ${LONGITUD_MAX} caracteres`,
    );
  }
  if (!SOLO_ASCII_IMPRIMIBLE.test(password)) {
    throw new DatosNoValidosError(
      'La contraseña solo puede llevar caracteres ASCII: letras sin tildes ni ñ, números, espacios y símbolos del teclado',
    );
  }
}

export async function hashPassword(password: unknown): Promise<string> {
  validarPassword(password);
  return hash(password, OPCIONES);
}

/** true solo si coincide. Nunca lanza: hash corrupto o entrada inválida → false. */
export async function verificarPassword(hashGuardado: string, password: unknown): Promise<boolean> {
  if (!passwordValida(password)) return false;
  try {
    return await verify(hashGuardado, password);
  } catch {
    return false;
  }
}

/**
 * Hash señuelo para igualar el coste del login cuando el email no existe.
 * Mismos parámetros que los hashes reales; su contraseña es aleatoria y nadie la conoce.
 */
export const HASH_SEÑUELO: string = hashSync(randomBytes(32).toString('base64url'), OPCIONES);
