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

function longitudValida(password: unknown): password is string {
  if (typeof password !== 'string') return false;
  // Caracteres reales (code points), no unidades UTF-16.
  const n = [...password].length;
  return n >= LONGITUD_MIN && n <= LONGITUD_MAX;
}

/** Lanza DatosNoValidosError si no es texto de 12 a 256 caracteres. */
export function validarPassword(password: unknown): asserts password is string {
  if (!longitudValida(password)) {
    throw new DatosNoValidosError(
      `La contraseña debe tener entre ${LONGITUD_MIN} y ${LONGITUD_MAX} caracteres`,
    );
  }
}

export async function hashPassword(password: unknown): Promise<string> {
  validarPassword(password);
  return hash(password, OPCIONES);
}

/** true solo si coincide. Nunca lanza: hash corrupto o entrada inválida → false. */
export async function verificarPassword(hashGuardado: string, password: unknown): Promise<boolean> {
  if (!longitudValida(password)) return false;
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
